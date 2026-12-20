/**
 * ZanOrchestratorMcp — Extracted MCP operations & DAG template import/export helpers
 * for ZanOrchestrator (web/app-orchestrator.js).
 */
(function (global) {
  "use strict";

  function createOps(ctx) {
    const { $, state, invokeOrch, setStatusHint, setOutput, toast, refresh, renderMcp, renderMcpTools, renderMcpResources, renderMcpPrompts } = ctx;

    async function loadImportFile(file) {
      if (!file) return false;
      const inp = $("orchPlanImportInput");
      if (!inp) return false;
      try {
        let text = "";
        if (typeof file.text === "function") {
          text = await file.text();
        } else if (typeof FileReader !== "undefined") {
          text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
            reader.readAsText(file, "utf-8");
          });
        }
        inp.value = text;
        setStatusHint(`已载入模板文件 ${file.name || "template.json"}，请确认选项后点击「确认导入」`, false);
        return true;
      } catch (err) {
        setStatusHint("读取模板文件失败: " + (err && err.message ? err.message : err), true);
        return false;
      }
    }

    async function exportPlan(includeState) {
      setStatusHint("正在导出跨仓 DAG 模板 JSON...", false);
      try {
        const res = await invokeOrch("orch_plan_export", { includeState: !!includeState });
        if (!res || !res.ok) {
          setOutput("导出 DAG 模板失败", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
          setStatusHint((res && res.error) || "导出模板失败", true);
          return res;
        }
        const formatted = JSON.stringify(res, null, 2);
        setOutput("跨仓 DAG 计划模板 JSON (可复制复用)", formatted);
        const inp = $("orchPlanImportInput");
        if (inp && !inp.value.trim()) inp.value = formatted;
        setStatusHint(`已导出 ${Number(res.totalNodes || 0)} 个节点模板`, false);
        return res;
      } catch (err) {
        setStatusHint("导出模板异常: " + (err && err.message ? err.message : err), true);
        return null;
      }
    }

    async function importPlan() {
      const inp = $("orchPlanImportInput");
      const repEl = $("orchPlanImportReplace");
      const rstEl = $("orchPlanImportReset");
      const raw = inp ? inp.value.trim() : "";
      if (!raw) {
        setStatusHint("请先粘贴要导入的 DAG 模板 JSON", true);
        if (inp) inp.focus();
        return null;
      }
      setStatusHint("正在校验并导入跨仓 DAG 模板...", false);
      try {
        const res = await invokeOrch("orch_plan_import", {
          planJson: raw,
          replace: !!(repEl && repEl.checked),
          resetState: rstEl ? !!rstEl.checked : true
        });
        if (!res || !res.ok) {
          setOutput("导入 DAG 模板失败", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
          setStatusHint((res && res.error) || "导入模板失败", true);
          return res;
        }
        const box = $("orchPlanImportBox");
        if (box) box.style.display = "none";
        toast(`模板导入成功：新增 ${Number(res.importedCount || 0)}，跳过 ${Number(res.skippedCount || 0)}`, "success");
        await refresh();
        return res;
      } catch (err) {
        setStatusHint("导入模板异常: " + (err && err.message ? err.message : err), true);
        return null;
      }
    }

    async function inspectMcpTools(serverName) {
      if (!serverName) return;
      state.selectedMcpServer = serverName;
      if (state.lastStatus) renderMcp(state.lastStatus);
      const titleEl = $("orchMcpPaneTitle");
      if (titleEl) titleEl.textContent = "工具列表";
      setStatusHint(`正在向 MCP 服务 ${serverName} 拉取 tools/list...`, false);
      try {
        const res = await invokeOrch("orch_mcp_tools", { server: serverName });
        if (!res || !res.ok) {
          setOutput(`MCP tools/list (${serverName})`, JSON.stringify(res, null, 2));
          setStatusHint((res && res.error) ? res.error : "拉取 MCP 工具失败", true);
          return;
        }
        const tools = (res.result && Array.isArray(res.result.tools)) ? res.result.tools : [];
        state.mcpToolsCache.set(serverName, tools);
        renderMcpTools(serverName, tools);
        setStatusHint(`已从 ${serverName} 加载 ${tools.length} 个工具`, false);
      } catch (err) {
        setStatusHint("拉取 MCP 工具异常: " + (err && err.message ? err.message : err), true);
      }
    }

    async function callMcpTool() {
      const server = state.selectedMcpServer;
      const toolEl = $("orchMcpToolSelect");
      const argsEl = $("orchMcpArgsInput");
      const tool = toolEl ? toolEl.value.trim() : "";
      if (!server || !tool) {
        setStatusHint("请先选择一个 MCP 服务并拉取工具列表", true);
        return;
      }
      let argsObj = {};
      const rawArgs = argsEl ? argsEl.value.trim() : "";
      if (rawArgs) {
        try {
          argsObj = JSON.parse(rawArgs);
        } catch (err) {
          setStatusHint("参数 JSON 格式无效: " + err.message, true);
          return;
        }
      }
      setStatusHint(`正在调用 ${server} -> ${tool}...`, false);
      try {
        const res = await invokeOrch("orch_mcp_call", { server, tool, arguments: argsObj });
        setOutput(`MCP tools/call — ${server}.${tool}`, JSON.stringify(res, null, 2));
        setStatusHint(res && res.ok ? `调用 ${tool} 完成` : "MCP 工具调用失败", !(res && res.ok));
      } catch (err) {
        setStatusHint("MCP 调用异常: " + (err && err.message ? err.message : err), true);
      }
    }

    async function inspectMcpResources(serverName) {
      if (!serverName) return;
      state.selectedMcpServer = serverName;
      if (state.lastStatus) renderMcp(state.lastStatus);
      setStatusHint(`正在向 MCP 服务 ${serverName} 拉取 resources/list...`, false);
      try {
        const res = await invokeOrch("orch_mcp_resources", { server: serverName });
        const resources = (res && res.result && Array.isArray(res.result.resources)) ? res.result.resources : [];
        if (res && res.ok) renderMcpResources(serverName, resources);
        else setOutput(`MCP resources/list — ${serverName}`, JSON.stringify(res, null, 2));
        setStatusHint(res && res.ok ? `已从 ${serverName} 加载 ${resources.length} 个资源` : ((res && res.error) || "拉取 MCP 资源失败"), !(res && res.ok));
      } catch (err) {
        setStatusHint("拉取 MCP 资源异常: " + (err && err.message ? err.message : err), true);
      }
    }

    async function readMcpResource(serverName, uri) {
      if (!serverName || !uri) return;
      setStatusHint(`正在读取 MCP 资源 ${uri}...`, false);
      try {
        const res = await invokeOrch("orch_mcp_read", { server: serverName, uri });
        setOutput(`MCP resources/read — ${serverName} (${uri})`, JSON.stringify(res, null, 2));
        setStatusHint(res && res.ok ? `读取资源 ${uri} 完成` : ((res && res.error) || "读取 MCP 资源失败"), !(res && res.ok));
      } catch (err) {
        setStatusHint("读取 MCP 资源异常: " + (err && err.message ? err.message : err), true);
      }
    }

    async function inspectMcpPrompts(serverName) {
      if (!serverName) return;
      state.selectedMcpServer = serverName;
      if (state.lastStatus) renderMcp(state.lastStatus);
      setStatusHint(`正在向 MCP 服务 ${serverName} 拉取 prompts/list...`, false);
      try {
        const res = await invokeOrch("orch_mcp_prompts", { server: serverName });
        const prompts = (res && res.result && Array.isArray(res.result.prompts)) ? res.result.prompts : [];
        if (res && res.ok) renderMcpPrompts(serverName, prompts);
        else setOutput(`MCP prompts/list — ${serverName}`, JSON.stringify(res, null, 2));
        setStatusHint(res && res.ok ? `已从 ${serverName} 加载 ${prompts.length} 个提示词` : ((res && res.error) || "拉取 MCP 提示词失败"), !(res && res.ok));
      } catch (err) {
        setStatusHint("拉取 MCP 提示词异常: " + (err && err.message ? err.message : err), true);
      }
    }

    async function getMcpPrompt(serverName, name, argsObj) {
      if (!serverName || !name) return null;
      setStatusHint(`正在获取 MCP 提示词 ${serverName}.${name}...`, false);
      try {
        const res = await invokeOrch("orch_mcp_prompt", { server: serverName, name, arguments: argsObj || {} });
        setOutput(`MCP prompts/get — ${serverName}.${name}`, JSON.stringify(res, null, 2));
        setStatusHint(res && res.ok ? `获取提示词 ${name} 完成` : ((res && res.error) || "获取 MCP 提示词失败"), !(res && res.ok));
        return res;
      } catch (err) {
        setStatusHint("获取 MCP 提示词异常: " + (err && err.message ? err.message : err), true);
        return null;
      }
    }

    return {
      loadImportFile,
      exportPlan,
      importPlan,
      inspectMcpTools,
      callMcpTool,
      inspectMcpResources,
      readMcpResource,
      inspectMcpPrompts,
      getMcpPrompt
    };
  }

  global.ZanOrchestratorMcp = { createOps };
})(typeof window !== "undefined" ? window : globalThis);
