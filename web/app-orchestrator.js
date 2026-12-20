/**
 * ZanOrchestrator — Cross-Repo Orchestration, Git Status & Local MCP Tool Panel.
 * Wires the Workbench UI modal (#modalOrchestrator) to backend `orch_*` RPCs:
 *   orch_status, orch_tick, orch_run, orch_git,
 *   orch_mcp_list, orch_mcp_tools, orch_mcp_call,
 *   orch_plan_status, orch_plan_add, orch_plan_state, orch_plan_clear.
 */
(function (global) {
  "use strict";

  const state = {
    activeTab: "repos",
    planFilter: "ALL",
    planQuery: "",
    lastStatus: null,
    selectedMcpServer: "",
    selectedNodeIds: {},
    mcpToolsCache: new Map(),
    busy: false
  };

  function $(id) {
    return typeof document !== "undefined" && document.getElementById
      ? document.getElementById(id)
      : null;
  }

  function escapeHtml(value) {
    return global.ZanOrchestratorView.escapeHtml(value);
  }

  function toast(message, type) {
    if (typeof global.showToast === "function") {
      global.showToast(message, type);
    }
  }

  function confirmAction(message) {
    if (typeof global.confirm === "function") {
      return !!global.confirm(message);
    }
    return true;
  }

  async function invokeOrch(action, payloadObj) {
    const payload = payloadObj === undefined || payloadObj === null
      ? ""
      : (typeof payloadObj === "string" ? payloadObj : JSON.stringify(payloadObj));
    const param = payload ? (action + ":" + payload) : action;
    let raw;
    if (global.zan && typeof global.zan.invoke === "function") {
      raw = await global.zan.invoke("dispatchAction", param);
    } else if (typeof global.callNative === "function") {
      raw = await global.callNative("dispatchAction", param);
    } else {
      throw new Error("未检测到原生桥接通道 (zan.invoke)");
    }
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch (_) {
        return { ok: false, error: raw };
      }
    }
    return raw || { ok: false, error: "空响应" };
  }

  function setStatusHint(text, isError) {
    const el = $("orchStatusHint");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = isError ? "var(--red)" : "var(--text-muted)";
  }

  function setOutput(title, text) {
    const box = $("orchOutputBox");
    const head = $("orchOutputTitle");
    const pre = $("orchOutputPre");
    if (!box || !pre) return;
    box.style.display = "block";
    if (head) head.textContent = title || "执行输出";
    pre.textContent = text == null ? "" : String(text);
  }

  function appendOutputLine(title, line) {
    const box = $("orchOutputBox");
    const head = $("orchOutputTitle");
    const pre = $("orchOutputPre");
    if (!box || !pre) return;
    box.style.display = "block";
    if (head && title) head.textContent = title;
    pre.textContent = pre.textContent ? (pre.textContent + "\n" + line) : line;
  }

  function handleOrchEvent(ev) {
    if (!ev || typeof ev !== "object") return;
    const t = ev.type || "";
    if (t === "node_start") {
      const line = `[Wave ${ev.wave}] ▶ 开始 ${ev.id} (${ev.repoId}) ${ev.title || ""}`.trim();
      appendOutputLine("跨仓波次实时执行流", line);
      setStatusHint(`执行中: Wave ${ev.wave} · ${ev.id} (${ev.repoId})`, false);
    } else if (t === "node_retry") {
      const line = `[Wave ${ev.wave}] ↻ 重试 ${ev.id} (${ev.repoId}) 第 ${ev.attempt}/${ev.maxAttempts} 次失败 (exit=${ev.exitCode})${ev.error ? " · " + ev.error : ""}`;
      appendOutputLine("跨仓波次实时执行流", line);
      setStatusHint(`重试中: ${ev.id} (${ev.attempt}/${ev.maxAttempts})`, false);
    } else if (t === "node_done") {
      const mark = ev.ok ? "✓" : "✗";
      const att = Number(ev.attempts || 1) > 1 ? `, ${ev.attempts}次尝试` : "";
      const extra = ev.error ? ` ${ev.error}${att}` : ` exit=${ev.exitCode}, ${ev.durationMs}ms${att}`;
      const line = `[Wave ${ev.wave}] ${mark} 完成 ${ev.id} (${ev.repoId}) -> ${ev.state} (${extra.trim()})`;
      appendOutputLine("跨仓波次实时执行流", line);
    } else if (t === "wave_done") {
      const mode = Number(ev.concurrency || 1) > 1 ? `并行 ${ev.concurrency} 仓` : "单仓";
      const line = `[Wave ${ev.wave}] ══ 波次汇总 (${mode}): 成功 ${ev.succeeded || 0} / 失败 ${ev.failed || 0}`;
      appendOutputLine("跨仓波次实时执行流", line);
    }
  }

  function stateBadgeStyle(nodeState) {
    return global.ZanOrchestratorView.stateBadgeStyle(nodeState);
  }

  function switchTab(tabName) {
    state.activeTab = tabName || "repos";
    const tabs = document.querySelectorAll ? document.querySelectorAll("[data-orch-tab]") : [];
    tabs.forEach(btn => {
      const active = btn.dataset && btn.dataset.orchTab === state.activeTab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const panes = {
      repos: $("orchPaneRepos"),
      plan: $("orchPanePlan"),
      mcp: $("orchPaneMcp")
    };
    Object.keys(panes).forEach(key => {
      if (panes[key]) panes[key].style.display = key === state.activeTab ? "flex" : "none";
    });
  }

  function renderSummary(data) {
    return global.ZanOrchestratorView.renderSummary(data);
  }

  function renderRepos(data) {
    return global.ZanOrchestratorView.renderRepos(data);
  }

  function matchesPlanFilter(node, filterKey) {
    return global.ZanOrchestratorView.matchesPlanFilter(node, filterKey);
  }

  function setPlanFilter(filterKey) {
    state.planFilter = filterKey || "ALL";
    if (state.lastStatus) renderPlan(state.lastStatus);
  }

  function setPlanQuery(query) {
    state.planQuery = String(query || "").trim().toLowerCase();
    if (state.lastStatus) renderPlan(state.lastStatus);
  }

  function renderPlan(data) {
    return global.ZanOrchestratorView.renderPlan(data, state);
  }

  function renderMcp(data) {
    return global.ZanOrchestratorView.renderMcp(data, state);
  }

  function renderMcpTools(serverName, tools) {
    return global.ZanOrchestratorView.renderMcpTools(serverName, tools);
  }

  function renderStatus(data) {
    state.lastStatus = data;
    renderSummary(data);
    renderRepos(data);
    renderPlan(data);
    renderMcp(data);
  }

  async function refresh() {
    if (state.busy) return null;
    state.busy = true;
    setStatusHint("正在刷新跨仓库状态与本地 MCP 服务...", false);
    try {
      const res = await invokeOrch("orch_status");
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "获取跨仓库状态失败", true);
        return res;
      }
      renderStatus(res);
      setStatusHint("状态已同步", false);
      return res;
    } catch (err) {
      setStatusHint("刷新失败: " + (err && err.message ? err.message : err), true);
      return null;
    } finally {
      state.busy = false;
    }
  }

  async function inspectGit(repoId, mode) {
    setStatusHint(`正在获取 ${repoId} 的 Git ${mode}...`, false);
    try {
      const res = await invokeOrch("orch_git", { mode, repoId, limit: 15 });
      if (!res || !res.ok) {
        setOutput(`Git ${mode} (${repoId})`, (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint("Git 查询返回错误", true);
        return;
      }
      if (mode === "diff") {
        const text = res.diff && res.diff.trim() ? res.diff : "(工作区无未暂存差异)";
        setOutput(`Git Diff — ${repoId}`, text);
      } else if (mode === "log") {
        const commits = Array.isArray(res.commits) ? res.commits : [];
        const lines = commits.length
          ? commits.map(c => `${c.hash || ""}  ${c.date || ""}  ${c.author || ""}  ${c.subject || ""}`).join("\n")
          : "(暂无提交记录)";
        setOutput(`Git Log — ${repoId}`, lines);
      } else {
        setOutput(`Git ${mode} — ${repoId}`, JSON.stringify(res, null, 2));
      }
      setStatusHint("Git 查询完成", false);
    } catch (err) {
      setStatusHint("Git 查询异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function inspectDiffReport(staged) {
    setStatusHint("正在生成跨仓 Git Diff 汇总报告...", false);
    try {
      const res = await invokeOrch("orch_diff_report", { staged: !!staged });
      if (!res || !res.ok) {
        setOutput("跨仓 Git Diff 汇总", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint("跨仓 Diff 汇总失败", true);
        return res;
      }
      const repos = Array.isArray(res.repos) ? res.repos : [];
      const lines = [
        `跨仓汇总 (${res.staged ? "staged" : "working-tree"}): 仓库 ${Number(res.totalRepos || 0)} (Git ${Number(res.gitRepos || 0)}) · 脏仓库 ${Number(res.dirtyRepos || 0)} · 变更文件 ${Number(res.totalChangedFiles || 0)}`,
        ""
      ];
      repos.forEach(r => {
        const tag = !r.isRepo ? "[非Git]" : (r.dirty ? "[脏]" : "[洁净]");
        lines.push(`${tag} ${r.projectName || r.name || r.projectId || r.id} (${r.branch || "-"}@${r.head || "-"})`);
        if (r.diffStat && String(r.diffStat).trim()) {
          lines.push("  " + String(r.diffStat).trim().replace(/\n/g, "\n  "));
        }
      });
      setOutput("跨仓 Git Diff 汇总报告", lines.join("\n"));
      setStatusHint(`跨仓 Diff 汇总完成：脏仓库 ${Number(res.dirtyRepos || 0)} / ${Number(res.gitRepos || 0)}`, false);
      return res;
    } catch (err) {
      setStatusHint("跨仓 Diff 汇总异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function runTick() {
    setStatusHint("正在预演跨仓调度波次 (orch_tick)...", false);
    try {
      const res = await invokeOrch("orch_tick");
      setOutput("跨仓波次预演 (orch_tick)", JSON.stringify(res, null, 2));
      setStatusHint(res && res.ok ? `预演完成：${Number(res.readyPlanNodeCount || 0)} 个 DAG 节点就绪` : "预演失败", !(res && res.ok));
    } catch (err) {
      setStatusHint("预演异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function runWave(runAll) {
    const label = runAll ? "全部波次" : "下一波次";
    setOutput(`跨仓波次实时执行流 (${label})`, "正在调度跨仓波次...");
    setStatusHint(`正在执行跨仓 DAG ${label} (orch_run)...`, false);
    try {
      const res = await invokeOrch("orch_run", { all: !!runAll });
      if (!res || !res.ok) {
        setOutput(`执行${label}失败`, JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) ? res.error : "执行失败", true);
        return;
      }
      const results = Array.isArray(res.results) ? res.results : [];
      const modeTag = res.parallelWaves ? `并行最大 ${Number(res.maxWaveConcurrency || 2)} 仓` : "顺序";
      const lines = [
        `执行波次: ${Number(res.wavesExecuted || 0)} (${modeTag}, 总耗时 ${Number(res.totalDurationMs || 0)}ms) · 节点: ${Number(res.executedCount || 0)} (成功 ${Number(res.succeededCount || 0)} / 失败 ${Number(res.failedCount || 0)})`,
        ""
      ];
      results.forEach(r => {
        lines.push(`[Wave ${r.wave}] ${r.id} (${r.repoId}) -> ${r.state} (exit=${r.exitCode}, ${r.durationMs}ms)`);
        if (r.output) lines.push("  " + String(r.output).trim().replace(/\n/g, "\n  "));
      });
      setOutput(`跨仓 DAG 执行结果 (${label})`, lines.join("\n"));
      toast(`跨仓波次执行完成：成功 ${Number(res.succeededCount || 0)}，失败 ${Number(res.failedCount || 0)}`, Number(res.failedCount || 0) > 0 ? "warning" : "success");
      await refresh();
    } catch (err) {
      setStatusHint("波次执行异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function addNode() {
    const idEl = $("orchNodeId");
    const repoEl = $("orchNodeRepoId");
    const titleEl = $("orchNodeTitle");
    const depsEl = $("orchNodeDeps");
    const probeEl = $("orchNodeProbe");
    const subdirEl = $("orchNodeSubdir");
    const timeoutEl = $("orchNodeTimeoutMs");
    const retriesEl = $("orchNodeRetries");
    const cleanEl = $("orchNodeCleanGit");
    const contEl = $("orchNodeContinueErr");
    const id = idEl ? idEl.value.trim() : "";
    const repoId = repoEl ? repoEl.value.trim() : "";
    const title = titleEl ? titleEl.value.trim() : "";
    const probeCommand = probeEl ? probeEl.value.trim() : "";
    const workingSubdir = subdirEl ? subdirEl.value.trim() : "";
    const timeoutMs = timeoutEl && timeoutEl.value.trim() ? Math.max(0, parseInt(timeoutEl.value.trim(), 10) || 0) : 0;
    const maxRetries = retriesEl && retriesEl.value.trim() ? Math.max(0, Math.min(5, parseInt(retriesEl.value.trim(), 10) || 0)) : 0;
    const requireCleanGit = !!(cleanEl && cleanEl.checked);
    const continueOnError = !!(contEl && contEl.checked);
    const depsRaw = depsEl ? depsEl.value.trim() : "";
    const dependsOn = depsRaw
      ? depsRaw.split(/[,，]/).map(s => s.trim()).filter(Boolean)
      : [];
    if (!id || !repoId) {
      setStatusHint("请填写节点 ID 并选择所属仓库", true);
      if (!id && idEl) idEl.focus();
      return;
    }
    setStatusHint("正在添加跨仓 DAG 节点...", false);
    try {
      const res = await invokeOrch("orch_plan_add", {
        id,
        repoId,
        taskId: 0,
        title: title || id,
        dependsOn,
        probeCommand,
        workingSubdir,
        timeoutMs,
        maxRetries,
        requireCleanGit,
        continueOnError
      });
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "添加节点失败", true);
        return;
      }
      if (idEl) idEl.value = "";
      if (titleEl) titleEl.value = "";
      if (depsEl) depsEl.value = "";
      if (probeEl) probeEl.value = "";
      if (subdirEl) subdirEl.value = "";
      if (timeoutEl) timeoutEl.value = "";
      if (retriesEl) retriesEl.value = "";
      if (cleanEl) cleanEl.checked = false;
      if (contEl) contEl.checked = false;
      toast(`已添加跨仓节点 ${id}`, "success");
      await refresh();
    } catch (err) {
      setStatusHint("添加节点异常: " + (err && err.message ? err.message : err), true);
    }
  }

  function getSelectedNodeIds() {
    const nodes = (state.lastStatus && state.lastStatus.plan && Array.isArray(state.lastStatus.plan.nodes))
      ? state.lastStatus.plan.nodes : [];
    const alive = new Set(nodes.map(n => n && n.id).filter(Boolean));
    return Object.keys(state.selectedNodeIds || {}).filter(id => state.selectedNodeIds[id] && alive.has(id));
  }

  function toggleNodeSelection(id, checked) {
    if (!id) return;
    if (checked) state.selectedNodeIds[id] = true;
    else delete state.selectedNodeIds[id];
    renderPlan(state.lastStatus);
  }

  function selectAllVisibleNodes() {
    const nodes = (state.lastStatus && state.lastStatus.plan && Array.isArray(state.lastStatus.plan.nodes))
      ? state.lastStatus.plan.nodes : [];
    const q = state.planQuery;
    nodes.filter(n => {
      if (!matchesPlanFilter(n, state.planFilter)) return false;
      if (!q) return true;
      const hay = [n.id, n.repoId, n.title, n.probeCommand, n.workingSubdir, Array.isArray(n.dependsOn) ? n.dependsOn.join(" ") : ""].join(" ").toLowerCase();
      return hay.includes(q);
    }).forEach(n => { if (n && n.id) state.selectedNodeIds[n.id] = true; });
    renderPlan(state.lastStatus);
  }

  function clearNodeSelection() {
    state.selectedNodeIds = {};
    renderPlan(state.lastStatus);
  }

  async function applyBatchState(nextState) {
    const ids = getSelectedNodeIds();
    if (!ids.length) {
      setStatusHint("请先勾选至少一个 DAG 节点", true);
      return { ok: false, error: "未选择节点" };
    }
    const res = await batchSetNodeState(ids, nextState);
    if (res && res.ok) state.selectedNodeIds = {};
    return res;
  }

  async function batchSetNodeState(ids, nextState) {
    const cleanIds = Array.isArray(ids) ? ids.map((s) => String(s || "").trim()).filter(Boolean) : [];
    if (!cleanIds.length) return { ok: false, error: "ids 不能为空" };
    setStatusHint(`正在批量更新 ${cleanIds.length} 个节点状态为 ${nextState}...`, false);
    try {
      const res = await invokeOrch("orch_plan_batch_state", { ids: cleanIds, state: nextState });
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "批量更新状态失败", true);
        return res || { ok: false };
      }
      setStatusHint(`已批量更新 ${res.updatedCount || 0} 个节点状态为 ${res.state || nextState}`, false);
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("批量更新状态异常: " + (err && err.message ? err.message : err), true);
      return { ok: false, error: String(err) };
    }
  }

  async function setNodeState(id, nextState) {
    if (!id) return;
    setStatusHint(`正在更新节点 ${id} 状态为 ${nextState}...`, false);
    try {
      const res = await invokeOrch("orch_plan_state", { id, state: nextState });
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "更新状态失败", true);
        return;
      }
      await refresh();
    } catch (err) {
      setStatusHint("更新状态异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function removeNode(id) {
    if (!id) return false;
    if (!confirmAction(`确定要删除跨仓 DAG 节点 "${id}" 吗？`)) {
      setStatusHint(`已取消删除节点 ${id}`, false);
      return false;
    }
    setStatusHint(`正在删除节点 ${id}...`, false);
    try {
      const res = await invokeOrch("orch_plan_remove", { id });
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "删除节点失败", true);
        return;
      }
      toast(`已删除节点 ${id}`, "success");
      await refresh();
    } catch (err) {
      setStatusHint("删除节点异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function retryFailed() {
    setStatusHint("正在重置失败/阻塞节点...", false);
    try {
      const res = await invokeOrch("orch_plan_retry");
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "重置失败节点出错", true);
        return;
      }
      const n = Number(res.resetCount || 0);
      toast(n > 0 ? `已重置 ${n} 个失败/阻塞节点为待执行` : "当前没有失败或阻塞节点", "success");
      await refresh();
    } catch (err) {
      setStatusHint("重置失败节点异常: " + (err && err.message ? err.message : err), true);
    }
  }

  async function rerunNode(id) {
    if (!id) return null;
    setOutput(`单节点重跑 — ${id}`, `正在重跑节点 ${id}...`);
    setStatusHint(`正在单独重跑节点 ${id}...`, false);
    try {
      const res = await invokeOrch("orch_plan_rerun", { id });
      if (!res || !res.ok) {
        setOutput(`单节点重跑失败 — ${id}`, JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) ? res.error : `节点 ${id} 重跑失败`, true);
        await refresh();
        return res;
      }
      const r = res.result || {};
      const lines = [
        `节点: ${r.id || id} (${r.repoId || "-"}) -> ${r.state || "COMPLETED"} (exit=${r.exitCode}, ${Number(r.durationMs || 0)}ms, attempts=${Number(r.attempts || 1)})`,
        res.runId ? `快照: ${res.runId}` : ""
      ].filter(Boolean);
      if (r.output) lines.push("\n[输出]\n" + r.output);
      setOutput(`单节点重跑完成 — ${id}`, lines.join("\n"));
      toast(`节点 ${id} 重跑成功`, "success");
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("单节点重跑异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function resumePlan(runAll) {
    const all = runAll === undefined ? true : !!runAll;
    setOutput("跨仓 DAG 断点续跑", "正在重置失败/阻塞节点并续跑剩余波次...");
    setStatusHint("正在执行断点续跑 (orch_plan_resume)...", false);
    try {
      const res = await invokeOrch("orch_plan_resume", { all });
      if (!res || !res.ok) {
        setOutput("断点续跑失败", JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) ? res.error : "断点续跑失败", true);
        await refresh();
        return res;
      }
      const resumed = Array.isArray(res.resumedNodeIds) ? res.resumedNodeIds : [];
      const lines = [
        `已恢复失败/阻塞节点: ${Number(res.resumedCount || 0)} (${resumed.join(", ") || "无"})`,
        `执行波次: ${Number(res.wavesExecuted || 0)} · 成功 ${Number(res.succeededCount || 0)} / 失败 ${Number(res.failedCount || 0)} · 总耗时 ${Number(res.totalDurationMs || 0)}ms`,
        res.runId ? `快照: ${res.runId}` : ""
      ].filter(Boolean);
      const results = Array.isArray(res.results) ? res.results : [];
      results.forEach(r => {
        lines.push(`[Wave ${r.wave}] ${r.id} (${r.repoId}) -> ${r.state} (exit=${r.exitCode}, ${r.durationMs}ms)`);
      });
      setOutput("跨仓 DAG 断点续跑结果", lines.join("\n"));
      toast(`断点续跑完成：恢复 ${Number(res.resumedCount || 0)} 个节点，成功 ${Number(res.succeededCount || 0)}`, "success");
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("断点续跑异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function runTarget(id) {
    if (!id) return null;
    setOutput(`子图定向执行 — ${id}`, `正在执行目标节点 ${id} 及其未完成前置依赖...`);
    setStatusHint(`正在执行目标子图 ${id}...`, false);
    try {
      const res = await invokeOrch("orch_plan_run_target", { id });
      if (!res || !res.ok) {
        setOutput(`子图定向执行失败 — ${id}`, JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) ? res.error : `目标子图 ${id} 执行失败`, true);
        await refresh();
        return res;
      }
      const closure = Array.isArray(res.closureNodeIds) ? res.closureNodeIds : [];
      const lines = [
        `目标节点: ${res.targetNodeId || id} · 依赖闭包: ${closure.join(", ") || id}`,
        `执行波次: ${Number(res.wavesExecuted || 0)} · 成功 ${Number(res.succeededCount || 0)} / 失败 ${Number(res.failedCount || 0)} · 总耗时 ${Number(res.totalDurationMs || 0)}ms`,
        res.runId ? `快照: ${res.runId}` : ""
      ].filter(Boolean);
      const results = Array.isArray(res.results) ? res.results : [];
      results.forEach(r => {
        lines.push(`[Wave ${r.wave}] ${r.id} (${r.repoId}) -> ${r.state} (exit=${r.exitCode}, ${r.durationMs}ms)`);
      });
      setOutput(`子图定向执行完成 — ${id}`, lines.join("\n"));
      toast(`目标 ${id} 子图执行完成`, "success");
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("子图定向执行异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function validatePlan() {
    setStatusHint("正在静态校验跨仓 DAG 计划...", false);
    try {
      const res = await invokeOrch("orch_plan_validate");
      if (!res || !res.ok) {
        setOutput("跨仓 DAG 计划校验失败", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) || "校验计划失败", true);
        return res;
      }
      const issues = Array.isArray(res.issues) ? res.issues : [];
      const lines = [
        `结论: ${res.valid ? "通过 (VALID)" : "存在错误 (INVALID)"} · 节点 ${Number(res.totalNodes || 0)} · 波次 ${Number(res.waveCount || 0)} · 错误 ${Number(res.errorCount || 0)} · 警告 ${Number(res.warningCount || 0)}`,
        ""
      ];
      issues.forEach(it => {
        lines.push(`[${String(it.severity || "info").toUpperCase()}] ${it.code || ""}${it.nodeId ? " (" + it.nodeId + ")" : ""}: ${it.message || ""}`);
      });
      if (!issues.length) lines.push("(未发现依赖环、缺失依赖、未挂载仓库或子目录异常)");
      setOutput("跨仓 DAG 计划校验报告", lines.join("\n"));
      toast(res.valid ? `计划校验通过 (警告 ${Number(res.warningCount || 0)})` : `计划存在 ${Number(res.errorCount || 0)} 个错误`, res.valid ? "success" : "warning");
      setStatusHint(res.valid ? "计划校验通过" : `发现 ${Number(res.errorCount || 0)} 个错误`, !res.valid);
      return res;
    } catch (err) {
      setStatusHint("校验计划异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function updateNode(id, patch) {
    if (!id) return null;
    setStatusHint(`正在原位更新节点 ${id}...`, false);
    try {
      const payload = Object.assign({}, patch || {}, { id });
      const res = await invokeOrch("orch_plan_update", payload);
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : `更新节点 ${id} 失败`, true);
        return res;
      }
      toast(`已更新节点 ${id}`, "success");
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("更新节点异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  function cloneNode(id) {
    if (!id || !state.lastStatus || !state.lastStatus.plan) return false;
    const nodes = Array.isArray(state.lastStatus.plan.nodes) ? state.lastStatus.plan.nodes : [];
    const node = nodes.find(n => n && n.id === id);
    if (!node) {
      setStatusHint(`未找到节点 ${id}`, true);
      return false;
    }
    const existingIds = new Set(nodes.map(n => n && n.id).filter(Boolean));
    let nextId = (node.id || id) + "-copy";
    let seq = 2;
    while (existingIds.has(nextId)) {
      nextId = `${node.id || id}-copy${seq}`;
      seq++;
    }
    const idEl = $("orchNodeId");
    const repoEl = $("orchNodeRepoId");
    const titleEl = $("orchNodeTitle");
    const subdirEl = $("orchNodeSubdir");
    const depsEl = $("orchNodeDeps");
    const probeEl = $("orchNodeProbe");
    const timeoutEl = $("orchNodeTimeoutMs");
    const retriesEl = $("orchNodeRetries");
    const cleanEl = $("orchNodeCleanGit");
    const contEl = $("orchNodeContinueErr");
    if (idEl) idEl.value = nextId;
    if (repoEl && node.repoId) repoEl.value = node.repoId;
    if (titleEl) titleEl.value = node.title ? `${node.title} (副本)` : nextId;
    if (subdirEl) subdirEl.value = node.workingSubdir || "";
    if (depsEl) depsEl.value = Array.isArray(node.dependsOn) ? node.dependsOn.join(", ") : "";
    if (probeEl) probeEl.value = node.probeCommand || "";
    if (timeoutEl) timeoutEl.value = Number(node.timeoutMs || 0) > 0 ? String(node.timeoutMs) : "";
    if (retriesEl) retriesEl.value = Number(node.maxRetries || 0) > 0 ? String(node.maxRetries) : "";
    if (cleanEl) cleanEl.checked = !!node.requireCleanGit;
    if (contEl) contEl.checked = !!node.continueOnError;
    if (idEl && typeof idEl.focus === "function") idEl.focus();
    setStatusHint(`已预填克隆节点 ${nextId}，请确认后点击「添加节点」`, false);
    return true;
  }

  function closeEditNode() {
    const box = $("orchNodeEditBox");
    if (box) box.style.display = "none";
  }

  function openEditNode(id) {
    if (!id || !state.lastStatus || !state.lastStatus.plan) return false;
    const nodes = Array.isArray(state.lastStatus.plan.nodes) ? state.lastStatus.plan.nodes : [];
    const node = nodes.find(n => n && n.id === id);
    const box = $("orchNodeEditBox");
    if (!node || !box) {
      setStatusHint(`未找到节点 ${id}`, true);
      return false;
    }
    const idEl = $("orchEditNodeId");
    const labelEl = $("orchEditNodeIdLabel");
    const repoEl = $("orchEditNodeRepoId");
    const titleEl = $("orchEditNodeTitle");
    const subdirEl = $("orchEditNodeSubdir");
    const depsEl = $("orchEditNodeDeps");
    const probeEl = $("orchEditNodeProbe");
    const timeoutEl = $("orchEditNodeTimeoutMs");
    const retriesEl = $("orchEditNodeRetries");
    const cleanEl = $("orchEditNodeCleanGit");
    const contEl = $("orchEditNodeContinueErr");
    if (idEl) idEl.value = node.id || id;
    if (labelEl) labelEl.textContent = node.id || id;
    if (repoEl) repoEl.value = node.repoId || "";
    if (titleEl) titleEl.value = node.title || "";
    if (subdirEl) subdirEl.value = node.workingSubdir || "";
    if (depsEl) depsEl.value = Array.isArray(node.dependsOn) ? node.dependsOn.join(", ") : "";
    if (probeEl) probeEl.value = node.probeCommand || "";
    if (timeoutEl) timeoutEl.value = Number(node.timeoutMs || 0) > 0 ? String(node.timeoutMs) : "";
    if (retriesEl) retriesEl.value = Number(node.maxRetries || 0) > 0 ? String(node.maxRetries) : "";
    if (cleanEl) cleanEl.checked = !!node.requireCleanGit;
    if (contEl) contEl.checked = !!node.continueOnError;
    const edgeAddEl = $("orchEdgeAddInput");
    const edgeRemEl = $("orchEdgeRemoveInput");
    if (edgeAddEl) edgeAddEl.value = "";
    if (edgeRemEl) edgeRemEl.value = "";
    box.style.display = "flex";
    if (titleEl && typeof titleEl.focus === "function") titleEl.focus();
    return true;
  }

  async function saveEditNode() {
    const idEl = $("orchEditNodeId");
    const id = idEl ? idEl.value.trim() : "";
    if (!id) return null;
    const repoEl = $("orchEditNodeRepoId");
    const titleEl = $("orchEditNodeTitle");
    const subdirEl = $("orchEditNodeSubdir");
    const depsEl = $("orchEditNodeDeps");
    const probeEl = $("orchEditNodeProbe");
    const timeoutEl = $("orchEditNodeTimeoutMs");
    const retriesEl = $("orchEditNodeRetries");
    const cleanEl = $("orchEditNodeCleanGit");
    const contEl = $("orchEditNodeContinueErr");
    const depsRaw = depsEl ? depsEl.value.trim() : "";
    const patch = {
      repoId: repoEl ? repoEl.value.trim() : "",
      title: titleEl ? titleEl.value.trim() : "",
      workingSubdir: subdirEl ? subdirEl.value.trim() : "",
      dependsOn: depsRaw ? depsRaw.split(/[,，]/).map(s => s.trim()).filter(Boolean) : [],
      probeCommand: probeEl ? probeEl.value.trim() : "",
      timeoutMs: timeoutEl && timeoutEl.value.trim() ? Math.max(0, parseInt(timeoutEl.value.trim(), 10) || 0) : 0,
      maxRetries: retriesEl && retriesEl.value.trim() ? Math.max(0, Math.min(5, parseInt(retriesEl.value.trim(), 10) || 0)) : 0,
      requireCleanGit: !!(cleanEl && cleanEl.checked),
      continueOnError: !!(contEl && contEl.checked)
    };
    const res = await updateNode(id, patch);
    if (res && res.ok) closeEditNode();
    return res;
  }

  async function editEdges(id, addIds, removeIds) {
    if (!id) return null;
    setStatusHint(`正在调整节点 ${id} 依赖边...`, false);
    try {
      const payload = { id };
      if (Array.isArray(addIds)) payload.add = addIds;
      if (Array.isArray(removeIds)) payload.remove = removeIds;
      const res = await invokeOrch("orch_plan_edges", payload);
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : `调整节点 ${id} 依赖边失败`, true);
        return res;
      }
      toast(`已更新节点 ${id} 依赖边`, "success");
      await refresh();
      return res;
    } catch (err) {
      setStatusHint("调整依赖边异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function applyEditEdges() {
    const idEl = $("orchEditNodeId");
    const id = idEl ? idEl.value.trim() : "";
    if (!id) return null;
    const addEl = $("orchEdgeAddInput");
    const remEl = $("orchEdgeRemoveInput");
    const addIds = addEl && addEl.value.trim() ? addEl.value.trim().split(/[,，]/).map(x => x.trim()).filter(Boolean) : [];
    const removeIds = remEl && remEl.value.trim() ? remEl.value.trim().split(/[,，]/).map(x => x.trim()).filter(Boolean) : [];
    if (!addIds.length && !removeIds.length) {
      setStatusHint("请填写要追加或移除的依赖节点 ID", true);
      return null;
    }
    const res = await editEdges(id, addIds, removeIds);
    if (res && res.ok) {
      if (addEl) addEl.value = "";
      if (remEl) remEl.value = "";
      const depsEl = $("orchEditNodeDeps");
      if (depsEl && Array.isArray(res.dependsOn)) depsEl.value = res.dependsOn.join(", ");
    }
    return res;
  }

  async function loadSummary() {
    setStatusHint("正在生成跨仓 DAG 执行摘要...", false);
    try {
      const res = await invokeOrch("orch_plan_summary");
      if (!res || !res.ok) {
        setOutput("跨仓 DAG 执行摘要失败", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) || "生成执行摘要失败", true);
        return res;
      }
      setOutput("跨仓 DAG 执行摘要报告", res.markdown || JSON.stringify(res, null, 2));
      setStatusHint(`摘要已生成：${Number(res.completedNodes || 0)}/${Number(res.totalNodes || 0)} 完成`, false);
      return res;
    } catch (err) {
      setStatusHint("生成执行摘要异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function copyOutput() {
    const pre = $("orchOutputPre");
    const content = pre ? String(pre.textContent || "") : "";
    if (!content.trim()) {
      setStatusHint("当前没有可复制的输出内容", true);
      return false;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(content);
        toast("已复制输出内容到剪贴板", "success");
        setStatusHint("已复制到剪贴板", false);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    setStatusHint("当前环境不支持自动剪贴板，请手动选择复制", true);
    return false;
  }

  function downloadOutput() {
    return global.ZanOrchestratorView.downloadOutput(setStatusHint, toast);
  }

  async function clearPlan() {
    if (!confirmAction("确定要清空当前全部跨仓 DAG 计划节点吗？此操作不可撤销。")) {
      setStatusHint("已取消清空计划", false);
      return false;
    }
    setStatusHint("正在清空跨仓 DAG 计划...", false);
    try {
      const res = await invokeOrch("orch_plan_clear");
      if (!res || !res.ok) {
        setStatusHint((res && res.error) ? res.error : "清空失败", true);
        return;
      }
      toast("已清空跨仓编排计划", "success");
      await refresh();
    } catch (err) {
      setStatusHint("清空计划异常: " + (err && err.message ? err.message : err), true);
    }
  }

  function renderHistory(runs) {
    return global.ZanOrchestratorView.renderHistory(runs);
  }

  async function loadHistory(limit) {
    setStatusHint("正在加载跨仓 DAG 运行历史...", false);
    try {
      const res = await invokeOrch("orch_plan_history", { limit: Number(limit || 20) });
      if (!res || !res.ok) {
        setStatusHint((res && res.error) || "加载运行历史失败", true);
        return res;
      }
      renderHistory(res.runs || []);
      setStatusHint(`已加载 ${Number(res.returnedCount || 0)} / ${Number(res.totalCount || 0)} 条运行历史`, false);
      return res;
    } catch (err) {
      setStatusHint("加载运行历史异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function compareRuns(runIdA, runIdB) {
    setStatusHint("正在对比跨仓 DAG 运行快照...", false);
    try {
      const payload = {};
      if (runIdA) payload.runIdA = runIdA;
      if (runIdB) payload.runIdB = runIdB;
      const res = await invokeOrch("orch_plan_compare", payload);
      if (!res || !res.ok) {
        setOutput("运行快照差异对比失败", (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) || "快照对比失败", true);
        return res;
      }
      const lines = [
        `对比: ${res.runIdB} (新) vs ${res.runIdA} (旧)`,
        `耗时变化: ${Number(res.durationDeltaMs || 0)}ms · 变更节点: ${Number(res.changedCount || 0)} · 回归: ${Number(res.regressedCount || 0)} · 修复: ${Number(res.recoveredCount || 0)}`,
        ""
      ];
      const diffs = Array.isArray(res.diffs) ? res.diffs : [];
      diffs.forEach(d => {
        lines.push(`[${d.change}] ${d.id}: ${d.stateA || "-"} -> ${d.stateB || "-"} (Δ${Number(d.durationDeltaMs || 0)}ms)`);
      });
      if (!diffs.length) lines.push("(两次运行的节点状态与耗时无差异)");
      setOutput(`快照对比 — ${res.runIdB} vs ${res.runIdA}`, lines.join("\n"));
      setStatusHint(`快照对比完成：变更 ${Number(res.changedCount || 0)} 个节点`, false);
      return res;
    } catch (err) {
      setStatusHint("快照对比异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function clearHistory() {
    if (!confirmAction("确定要清空全部跨仓 DAG 运行历史快照吗？")) {
      setStatusHint("已取消清空运行历史", false);
      return false;
    }
    setStatusHint("正在清空跨仓 DAG 运行历史...", false);
    try {
      const res = await invokeOrch("orch_plan_history_clear");
      if (!res || !res.ok) {
        setStatusHint((res && res.error) || "清空历史失败", true);
        return res;
      }
      renderHistory([]);
      toast("已清空跨仓运行历史快照", "success");
      setStatusHint("运行历史已清空", false);
      return res;
    } catch (err) {
      setStatusHint("清空历史异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function inspectNode(id) {
    if (!id) return null;
    setStatusHint(`正在获取节点 ${id} 详情...`, false);
    try {
      const res = await invokeOrch("orch_plan_inspect", { id });
      if (!res || !res.ok) {
        setOutput(`节点详情 — ${id}`, (res && res.error) ? res.error : JSON.stringify(res, null, 2));
        setStatusHint((res && res.error) || "节点详情查询失败", true);
        return res;
      }
      const n = res.node || {};
      const up = Array.isArray(res.upstream) && res.upstream.length
        ? res.upstream.map(u => `${u.id} [${u.state}]`).join(", ")
        : "无";
      const down = Array.isArray(res.downstream) && res.downstream.length
        ? res.downstream.map(d => `${d.id} [${d.state}]`).join(", ")
        : "无";
      const lines = [
        `节点: ${n.id || id} (${n.state || "PENDING"}) — ${n.title || ""}`,
        `仓库: ${n.repoId || "-"} (${res.repoMounted ? (res.repoPath || res.repoName) : "未挂载"})`,
        `策略: cwd=${n.workingSubdir || "."} | timeout=${Number(n.timeoutMs || 0)}ms | retries=${Number(n.maxRetries || 0)} | cleanGit=${!!n.requireCleanGit} | continueOnError=${!!n.continueOnError}`,
        `上游依赖: ${up}`,
        `下游节点: ${down}`,
        n.probeCommand ? `执行命令: ${n.probeCommand}` : "执行命令: (里程碑自动放行)",
        Number(n.lastRunAtMs || 0) > 0 ? `最近遥测: exit=${Number(n.lastExitCode)}, duration=${Number(n.lastDurationMs || 0)}ms, attempts=${Number(n.attemptCount || 0)}` : "最近遥测: 尚未执行"
      ];
      if (n.lastError) lines.push("\n[错误]\n" + n.lastError);
      if (n.lastOutput) lines.push("\n[输出]\n" + n.lastOutput);
      setOutput(`节点详情 — ${n.id || id}`, lines.join("\n"));
      setStatusHint(`已加载节点 ${id} 详情`, false);
      return res;
    } catch (err) {
      setStatusHint("节点详情查询异常: " + (err && err.message ? err.message : err), true);
      return null;
    }
  }

  async function exportPlan(includeState) {
    setStatusHint("正在导出跨仓 DAG 计划模板...", false);
    try {
      const res = await invokeOrch("orch_plan_export", { includeState: !!includeState });
      if (!res || !res.ok) {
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

  function renderMcpResources(serverName, resources) {
    return global.ZanOrchestratorView.renderMcpResources(serverName, resources);
  }

  function renderMcpPrompts(serverName, prompts) {
    return global.ZanOrchestratorView.renderMcpPrompts(serverName, prompts);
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

  function open(initialTab) {
    const modal = $("modalOrchestrator");
    if (!modal) return;
    modal.style.display = "flex";
    switchTab(initialTab || state.activeTab || "repos");
    refresh();
  }

  function close() {
    const modal = $("modalOrchestrator");
    if (modal) modal.style.display = "none";
  }

  function bindEvents() {
    const modal = $("modalOrchestrator");
    if (!modal || modal.__orchBound) return;
    modal.__orchBound = true;

    if (global.zan && typeof global.zan.on === "function" && !global.__zanOrchEventSubscribed) {
      global.__zanOrchEventSubscribed = true;
      global.zan.on("orch_event", handleOrchEvent);
    }

    const triggers = [$("btnOpenOrchModal"), $("btnDrawerOrchModal")].filter(Boolean);
    triggers.forEach(btn => btn.addEventListener("click", () => open("repos")));

    const closers = [$("btnCloseOrchModal"), $("btnOrchCloseFooter")].filter(Boolean);
    closers.forEach(btn => btn.addEventListener("click", close));

    modal.addEventListener("click", e => {
      if (e.target === modal) close();
    });

    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("keydown", e => {
        if (e.key === "Escape" && modal.style.display !== "none") close();
      });
    }

    const tabs = document.querySelectorAll ? document.querySelectorAll("[data-orch-tab]") : [];
    tabs.forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.orchTab));
    });

    $("btnOrchRefresh")?.addEventListener("click", refresh);
    $("orchPlanSearchInput")?.addEventListener("input", e => setPlanQuery(e && e.target ? e.target.value : ""));
    $("btnOrchDiffReport")?.addEventListener("click", () => {
      const stagedEl = $("orchDiffStaged");
      inspectDiffReport(!!(stagedEl && stagedEl.checked));
    });
    $("btnOrchTick")?.addEventListener("click", runTick);
    $("btnOrchRunNext")?.addEventListener("click", () => runWave(false));
    $("btnOrchRunAll")?.addEventListener("click", () => runWave(true));
    $("btnOrchRetryFailed")?.addEventListener("click", retryFailed);
    $("btnOrchResume")?.addEventListener("click", () => resumePlan(true));
    $("btnOrchValidate")?.addEventListener("click", validatePlan);
    $("btnOrchSummary")?.addEventListener("click", loadSummary);
    $("btnOrchExportPlan")?.addEventListener("click", () => exportPlan(false));
    $("btnOrchToggleImport")?.addEventListener("click", () => {
      const box = $("orchPlanImportBox");
      if (box) box.style.display = box.style.display === "none" ? "flex" : "none";
    });
    $("btnOrchCancelImport")?.addEventListener("click", () => {
      const box = $("orchPlanImportBox");
      if (box) box.style.display = "none";
    });
    $("btnOrchPickImportFile")?.addEventListener("click", () => {
      const f = $("orchPlanImportFile");
      if (f && typeof f.click === "function") f.click();
    });
    $("orchPlanImportFile")?.addEventListener("change", e => {
      const input = e && e.target ? e.target : null;
      const file = input && input.files && input.files[0] ? input.files[0] : null;
      if (file) loadImportFile(file);
      if (input) input.value = "";
    });
    $("btnOrchDoImport")?.addEventListener("click", importPlan);
    $("btnOrchToggleHistory")?.addEventListener("click", () => {
      const box = $("orchPlanHistoryBox");
      if (!box) return;
      const show = box.style.display === "none";
      box.style.display = show ? "flex" : "none";
      if (show) loadHistory(20);
    });
    $("btnOrchCompareLatest")?.addEventListener("click", () => compareRuns("", ""));
    $("btnOrchClearHistory")?.addEventListener("click", clearHistory);
    $("btnOrchClearPlan")?.addEventListener("click", clearPlan);
    $("btnOrchAddNode")?.addEventListener("click", addNode);
    $("btnOrchCancelEdit")?.addEventListener("click", closeEditNode);
    $("btnOrchSaveEdit")?.addEventListener("click", saveEditNode);
    $("btnOrchApplyEdges")?.addEventListener("click", applyEditEdges);
    $("btnOrchMcpCall")?.addEventListener("click", callMcpTool);
    $("btnOrchCopyOutput")?.addEventListener("click", copyOutput);
    $("btnOrchDownloadOutput")?.addEventListener("click", downloadOutput);
    $("btnOrchClearOutput")?.addEventListener("click", () => {
      const box = $("orchOutputBox");
      if (box) box.style.display = "none";
    });

    modal.addEventListener("click", e => {
      const chk = e.target && e.target.matches && e.target.matches("input[data-orch-node-select]") ? e.target : null;
      if (chk && chk.dataset) {
        toggleNodeSelection(chk.dataset.orchNodeSelect || "", !!chk.checked);
        return;
      }
      const target = e.target && e.target.closest ? e.target.closest("button") : null;
      if (!target || !target.dataset) return;
      if (target.dataset.orchBatchSelect === "all") {
        selectAllVisibleNodes();
      } else if (target.dataset.orchBatchSelect === "none") {
        clearNodeSelection();
      } else if (target.dataset.orchBatchState) {
        applyBatchState(target.dataset.orchBatchState);
      } else if (target.dataset.orchGit) {
        inspectGit(target.dataset.repoId || "", target.dataset.orchGit);
      } else if (target.dataset.orchFilter) {
        setPlanFilter(target.dataset.orchFilter);
      } else if (target.dataset.orchCompareA) {
        compareRuns(target.dataset.orchCompareA, target.dataset.orchCompareB || "");
      } else if (target.dataset.orchNodeInspect) {
        inspectNode(target.dataset.orchNodeInspect);
      } else if (target.dataset.orchNodeEdit) {
        openEditNode(target.dataset.orchNodeEdit);
      } else if (target.dataset.orchNodeClone) {
        cloneNode(target.dataset.orchNodeClone);
      } else if (target.dataset.orchNodeRerun) {
        rerunNode(target.dataset.orchNodeRerun);
      } else if (target.dataset.orchNodeTarget) {
        runTarget(target.dataset.orchNodeTarget);
      } else if (target.dataset.orchNodeState) {
        setNodeState(target.dataset.nodeId || "", target.dataset.orchNodeState);
      } else if (target.dataset.orchNodeRemove) {
        removeNode(target.dataset.orchNodeRemove);
      } else if (target.dataset.orchMcpTools) {
        inspectMcpTools(target.dataset.orchMcpTools);
      } else if (target.dataset.orchMcpResources) {
        inspectMcpResources(target.dataset.orchMcpResources);
      } else if (target.dataset.orchMcpPrompts) {
        inspectMcpPrompts(target.dataset.orchMcpPrompts);
      } else if (target.dataset.orchReadResource) {
        readMcpResource(state.selectedMcpServer, target.dataset.orchReadResource);
      } else if (target.dataset.orchGetPrompt) {
        let argsObj = {};
        const argsEl = $("orchMcpArgsInput");
        const rawArgs = argsEl ? argsEl.value.trim() : "";
        if (rawArgs) {
          try { argsObj = JSON.parse(rawArgs); } catch (_) { argsObj = {}; }
        }
        getMcpPrompt(state.selectedMcpServer, target.dataset.orchGetPrompt, argsObj);
      } else if (target.dataset.orchPickTool) {
        const sel = $("orchMcpToolSelect");
        if (sel) sel.value = target.dataset.orchPickTool;
      }
    });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindEvents);
    } else {
      bindEvents();
    }
  }

  global.ZanOrchestrator = {
    open,
    close,
    refresh,
    switchTab,
    setPlanFilter,
    setPlanQuery,
    inspectGit,
    inspectDiffReport,
    runTick,
    runWave,
    addNode,
    inspectNode,
    exportPlan,
    loadImportFile,
    importPlan,
    setNodeState,
    batchSetNodeState,
    getSelectedNodeIds,
    toggleNodeSelection,
    selectAllVisibleNodes,
    clearNodeSelection,
    applyBatchState,
    removeNode,
    retryFailed,
    rerunNode,
    resumePlan,
    runTarget,
    validatePlan,
    updateNode,
    openEditNode,
    cloneNode,
    closeEditNode,
    saveEditNode,
    editEdges,
    applyEditEdges,
    loadSummary,
    copyOutput,
    downloadOutput,
    clearPlan,
    loadHistory,
    compareRuns,
    clearHistory,
    inspectMcpTools,
    inspectMcpResources,
    readMcpResource,
    inspectMcpPrompts,
    getMcpPrompt,
    callMcpTool,
    renderStatus,
    handleOrchEvent,
    bindEvents
  };
})(typeof window !== "undefined" ? window : globalThis);
