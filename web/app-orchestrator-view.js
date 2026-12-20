/**
 * ZanOrchestratorView — Pure DOM rendering and output-export helpers for the
 * Cross-Repo Orchestration modal (#modalOrchestrator).
 */
(function (global) {
  "use strict";

  function $(id) {
    return typeof document !== "undefined" && document.getElementById
      ? document.getElementById(id)
      : null;
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stateBadgeStyle(nodeState) {
    const st = String(nodeState || "PENDING").toUpperCase();
    if (st === "COMPLETED") return "background: rgba(63,185,80,0.16); color: var(--green);";
    if (st === "RUNNING") return "background: rgba(210,153,34,0.18); color: var(--amber);";
    if (st === "READY") return "background: rgba(88,166,255,0.16); color: var(--accent);";
    if (st === "FAILED" || st === "BLOCKED") return "background: rgba(248,81,73,0.16); color: var(--red);";
    return "background: var(--border-subtle); color: var(--text-muted);";
  }

  function renderSummary(data) {
    const strip = $("orchSummaryStrip");
    if (!strip || !data) return;
    const plan = data.plan || {};
    const mcpCount = Array.isArray(data.mcpServers) ? data.mcpServers.length : 0;
    const availMcp = Array.isArray(data.mcpServers)
      ? data.mcpServers.filter(s => s && s.available).length
      : 0;
    const failedBadge = Number(plan.failedNodes || 0) > 0
      ? `<span class="meta-badge font-mono" style="background: rgba(248,81,73,0.16); color: var(--red);">失败节点: ${Number(plan.failedNodes)}</span>`
      : "";
    strip.innerHTML = [
      `<span class="meta-badge badge-blue font-mono">仓库: ${Number(data.repoCount || 0)}</span>`,
      `<span class="meta-badge font-mono" style="${Number(data.dirtyGitRepos || 0) > 0 ? "color: var(--amber);" : "color: var(--green);"}">Git 变更仓: ${Number(data.dirtyGitRepos || 0)}</span>`,
      `<span class="meta-badge font-mono">待办任务: ${Number(data.readyTasks || 0)} / ${Number(data.totalTasks || 0)}</span>`,
      `<span class="meta-badge font-mono">DAG 节点: ${Number(plan.completedNodes || 0)} / ${Number(plan.totalNodes || 0)} (就绪 ${Number(plan.readyCount || 0)})</span>`,
      failedBadge,
      `<span class="meta-badge font-mono">MCP 服务: ${availMcp} / ${mcpCount}</span>`
    ].filter(Boolean).join("");
  }

  function renderRepos(data) {
    const list = $("orchReposList");
    const repoSelect = $("orchNodeRepoId");
    if (!list) return;
    const repos = Array.isArray(data && data.repos) ? data.repos : [];

    [repoSelect, $("orchEditNodeRepoId")].filter(Boolean).forEach(sel => {
      const prev = sel.value;
      sel.innerHTML = repos.length
        ? repos.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)} (${escapeHtml(r.id)})</option>`).join("")
        : `<option value="">暂无已挂载仓库</option>`;
      if (prev && repos.some(r => r.id === prev)) sel.value = prev;
    });

    if (!repos.length) {
      list.innerHTML = `<div class="drawer-empty">尚未挂载工程目录，请先在左上角「工程」下拉面板挂载目录。</div>`;
      return;
    }

    list.innerHTML = repos.map(repo => {
      const g = repo.git || {};
      const isRepo = !!g.isRepo;
      const dirty = !!g.dirty;
      const branch = g.branch || "-";
      const head = g.head || "-";
      const aheadBehind = (g.ahead || g.behind) ? ` ↑${g.ahead || 0} ↓${g.behind || 0}` : "";
      const gitBadge = !isRepo
        ? `<span class="meta-badge font-mono">非 Git 目录</span>`
        : dirty
          ? `<span class="meta-badge font-mono" style="background: rgba(210,153,34,0.16); color: var(--amber);">脏工作区 (+${Number(g.staged || 0)}S / ${Number(g.unstaged || 0)}M / ${Number(g.untracked || 0)}U)</span>`
          : `<span class="meta-badge badge-green font-mono">工作区整洁</span>`;
      const changed = Array.isArray(g.changedFiles) ? g.changedFiles : [];
      const changedPreview = changed.length
        ? `<div class="font-mono" style="margin-top: 6px; font-size: 11px; color: var(--text-muted); white-space: pre-wrap;">变更文件: ${escapeHtml(changed.slice(0, 8).join(", "))}${changed.length > 8 ? ` 等共 ${changed.length} 个` : ""}</div>`
        : "";
      return `
        <div style="border: 1px solid var(--border-subtle); border-radius: 6px; padding: 10px 12px; background: var(--bg-panel-tint);">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <strong style="font-size: 13px; color: var(--text-primary);">${escapeHtml(repo.name || repo.id)}</strong>
              ${repo.active ? `<span class="meta-badge badge-blue">当前活跃</span>` : ""}
              ${gitBadge}
              <span class="meta-badge font-mono">${escapeHtml(branch)}@${escapeHtml(head)}${escapeHtml(aheadBehind)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
              <button type="button" class="btn btn-xs btn-outline font-mono" data-orch-git="diff" data-repo-id="${escapeHtml(repo.id)}">Git Diff</button>
              <button type="button" class="btn btn-xs btn-outline font-mono" data-orch-git="log" data-repo-id="${escapeHtml(repo.id)}">Git Log</button>
            </div>
          </div>
          <div class="font-mono" style="font-size: 11px; color: var(--text-muted); margin-top: 4px; word-break: break-all;">${escapeHtml(repo.rootPath || "")}</div>
          <div style="display: flex; gap: 12px; margin-top: 6px; font-size: 11px; color: var(--text-secondary);">
            <span>任务: ${Number(repo.completedTasks || 0)}/${Number(repo.totalTasks || 0)} (就绪 ${Number(repo.readyTasks || 0)})</span>
            <span>VFS 草稿: ${Number(repo.vfsDirtyFiles || 0)}</span>
          </div>
          ${changedPreview}
        </div>
      `;
    }).join("");
  }

  function matchesPlanFilter(node, filterKey) {
    const st = String((node && node.state) || "PENDING").toUpperCase();
    if (filterKey === "PENDING") return st === "PENDING" || st === "READY";
    if (filterKey === "RUNNING") return st === "RUNNING";
    if (filterKey === "COMPLETED") return st === "COMPLETED";
    if (filterKey === "FAILED") return st === "FAILED" || st === "BLOCKED";
    return true;
  }

  function renderPlan(data, state) {
    const wavesBox = $("orchPlanWaves");
    const filterBar = $("orchPlanFilterBar");
    const nodesBox = $("orchPlanNodes");
    if (!wavesBox || !nodesBox) return;
    const plan = (data && data.plan) ? data.plan : {};
    const waves = Array.isArray(plan.waves) ? plan.waves : [];
    const nodes = Array.isArray(plan.nodes) ? plan.nodes : [];

    if (!waves.length) {
      wavesBox.innerHTML = `<span style="font-size: 11px; color: var(--text-muted);">暂无波次拓扑（添加跨仓节点后自动按依赖分层）</span>`;
    } else {
      wavesBox.innerHTML = waves.map((waveIds, idx) => {
        const items = Array.isArray(waveIds) ? waveIds : [];
        return `<span class="meta-badge font-mono" style="background: var(--bg-panel-tint); border: 1px solid var(--border-subtle);">Wave ${idx + 1}: ${escapeHtml(items.join(", "))}</span>`;
      }).join(`<span style="color: var(--text-muted); font-size: 11px;">→</span>`);
    }

    if (filterBar) {
      const counts = {
        ALL: nodes.length,
        PENDING: nodes.filter(n => matchesPlanFilter(n, "PENDING")).length,
        RUNNING: nodes.filter(n => matchesPlanFilter(n, "RUNNING")).length,
        COMPLETED: nodes.filter(n => matchesPlanFilter(n, "COMPLETED")).length,
        FAILED: nodes.filter(n => matchesPlanFilter(n, "FAILED")).length
      };
      const defs = [
        ["ALL", "全部"],
        ["PENDING", "待执行/就绪"],
        ["RUNNING", "进行中"],
        ["COMPLETED", "已完成"],
        ["FAILED", "失败/阻塞"]
      ];
      filterBar.innerHTML = defs.map(([key, label]) => {
        const active = state.planFilter === key;
        return `<button type="button" class="btn btn-xs ${active ? "btn-primary" : "btn-ghost"}" data-orch-filter="${key}" aria-pressed="${active}">${label} (${counts[key]})</button>`;
      }).join("");
    }

    if (!nodes.length) {
      nodesBox.innerHTML = `<div class="drawer-empty">当前跨仓 DAG 计划为空。可在上方添加节点，指定所属仓库、依赖节点与验证命令（probeCommand），再点击「执行下一波」或「执行全部波次」。</div>`;
      return;
    }

    const q = state.planQuery;
    const visibleNodes = nodes.filter(n => {
      if (!matchesPlanFilter(n, state.planFilter)) return false;
      if (!q) return true;
      const hay = [n.id, n.repoId, n.title, n.probeCommand, n.workingSubdir, Array.isArray(n.dependsOn) ? n.dependsOn.join(" ") : ""].join(" ").toLowerCase();
      return hay.includes(q);
    });
    if (!visibleNodes.length) {
      nodesBox.innerHTML = `<div class="drawer-empty">当前筛选条件下暂无匹配节点（总节点 ${nodes.length} 个）。</div>`;
      return;
    }

    const selectedMap = (state && state.selectedNodeIds && typeof state.selectedNodeIds === "object") ? state.selectedNodeIds : {};
    const selectedAlive = Object.keys(selectedMap).filter(k => selectedMap[k] && nodes.some(n => n && n.id === k));
    const selCount = selectedAlive.length;
    const disAttr = selCount === 0 ? " disabled" : "";
    const batchBar = `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 8px; margin-bottom: 6px; border: 1px solid var(--border-subtle); border-radius: 6px; background: var(--bg-panel-tint); font-size: 11px;">
        <div style="display: flex; align-items: center; gap: 6px; color: var(--text-muted);">
          <span>已选 <strong class="font-mono" style="color: var(--text-primary);">${selCount}</strong> / ${visibleNodes.length}</span>
          <button type="button" class="btn btn-xs btn-ghost" data-orch-batch-select="all">全选当前</button>
          <button type="button" class="btn btn-xs btn-ghost" data-orch-batch-select="none"${disAttr}>清空</button>
        </div>
        <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
          <button type="button" class="btn btn-xs btn-outline" data-orch-batch-state="COMPLETED"${disAttr}>批量完成</button>
          <button type="button" class="btn btn-xs btn-ghost" data-orch-batch-state="READY"${disAttr}>批量就绪</button>
          <button type="button" class="btn btn-xs btn-ghost" style="color: var(--amber);" data-orch-batch-state="BLOCKED"${disAttr}>批量阻塞</button>
          <button type="button" class="btn btn-xs btn-ghost" style="color: var(--red);" data-orch-batch-remove="1"${disAttr}>批量删除</button>
        </div>
      </div>
    `;
    nodesBox.innerHTML = batchBar + visibleNodes.map(node => {
      const deps = Array.isArray(node.dependsOn) && node.dependsOn.length ? node.dependsOn.join(", ") : "无";
      const probe = node.probeCommand ? `<div class="font-mono" style="font-size: 11px; color: var(--accent); margin-top: 4px; word-break: break-all;">$ ${escapeHtml(node.probeCommand)}</div>` : "";
      const hasRun = Number(node.lastRunAtMs || 0) > 0;
      const attStr = Number(node.attemptCount || 0) > 1 ? ` · ${Number(node.attemptCount)}次` : "";
      const telemetryBadge = hasRun
        ? `<span class="meta-badge font-mono" style="${Number(node.lastExitCode) === 0 ? "color: var(--green);" : "color: var(--red);"}">exit=${Number(node.lastExitCode)} · ${Number(node.lastDurationMs || 0)}ms${attStr}</span>`
        : "";
      const policyBadges = [
        node.workingSubdir ? `<span class="meta-badge font-mono">cwd=${escapeHtml(node.workingSubdir)}</span>` : "",
        Number(node.timeoutMs || 0) > 0 ? `<span class="meta-badge font-mono">timeout=${Number(node.timeoutMs)}ms</span>` : "",
        Number(node.maxRetries || 0) > 0 ? `<span class="meta-badge font-mono">retries=${Number(node.maxRetries)}</span>` : "",
        node.requireCleanGit ? `<span class="meta-badge font-mono" style="color: var(--amber);">clean-git</span>` : "",
        node.continueOnError ? `<span class="meta-badge font-mono" style="color: var(--accent);">soft-fail</span>` : ""
      ].filter(Boolean).join("");
      const errLine = node.lastError
        ? `<div class="font-mono" style="font-size: 11px; color: var(--red); margin-top: 4px; word-break: break-word;">错误: ${escapeHtml(node.lastError)}</div>`
        : "";
      const outLine = node.lastOutput
        ? `<div class="font-mono" style="font-size: 10.5px; color: var(--text-muted); margin-top: 3px; white-space: pre-wrap; word-break: break-word;">${escapeHtml(String(node.lastOutput).slice(0, 200))}</div>`
        : "";
      return `
        <div style="border: 1px solid var(--border-subtle); border-radius: 6px; padding: 9px 11px; background: var(--bg-panel-tint); display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
          <div style="min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <input type="checkbox" data-orch-node-select="${escapeHtml(node.id)}"${selectedMap[node.id] ? " checked" : ""} style="cursor: pointer; margin: 0;" title="勾选以批量更新状态" />
              <code class="font-mono" style="font-size: 12px; font-weight: 600; color: var(--text-primary);">${escapeHtml(node.id)}</code>
              <span class="meta-badge font-mono" style="${stateBadgeStyle(node.state)}">${escapeHtml(node.state || "PENDING")}</span>
              <span class="meta-badge font-mono">repo: ${escapeHtml(node.repoId || "-")}</span>
              ${node.taskId ? `<span class="meta-badge font-mono">#${Number(node.taskId)}</span>` : ""}
              ${policyBadges}
              ${telemetryBadge}
            </div>
            <div style="font-size: 12px; color: var(--text-primary); margin-top: 4px;">${escapeHtml(node.title || "")}</div>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">前置依赖: <span class="font-mono">${escapeHtml(deps)}</span></div>
            ${probe}
            ${errLine}
            ${outLine}
          </div>
          <div style="display: flex; gap: 4px; flex-shrink: 0;">
            <button type="button" class="btn btn-xs btn-ghost" data-orch-node-inspect="${escapeHtml(node.id)}">详情</button>
            <button type="button" class="btn btn-xs btn-ghost" data-orch-node-edit="${escapeHtml(node.id)}">编辑</button>
            <button type="button" class="btn btn-xs btn-ghost" data-orch-node-clone="${escapeHtml(node.id)}">克隆</button>
            <button type="button" class="btn btn-xs btn-ghost" data-orch-node-rerun="${escapeHtml(node.id)}">重跑</button>
            <button type="button" class="btn btn-xs btn-ghost" data-orch-node-target="${escapeHtml(node.id)}">跑至此处</button>
            ${node.state !== "COMPLETED" ? `<button type="button" class="btn btn-xs btn-outline" data-orch-node-state="COMPLETED" data-node-id="${escapeHtml(node.id)}">标记完成</button>` : ""}
            ${node.state !== "READY" && node.state !== "PENDING" ? `<button type="button" class="btn btn-xs btn-ghost" data-orch-node-state="READY" data-node-id="${escapeHtml(node.id)}">重置就绪</button>` : ""}
            <button type="button" class="btn btn-xs btn-ghost" style="color: var(--red);" data-orch-node-remove="${escapeHtml(node.id)}">删除</button>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderMcp(data, state) {
    const list = $("orchMcpList");
    if (!list) return;
    const servers = Array.isArray(data && data.mcpServers) ? data.mcpServers : [];
    if (!servers.length) {
      list.innerHTML = `<div class="drawer-empty">未发现本地 MCP 服务。可在工程根目录配置 .mcp.json 或 .zan/mcp-servers.json，或确保 SDK zan-mcp 可用。</div>`;
      return;
    }

    list.innerHTML = servers.map(srv => {
      const args = Array.isArray(srv.args) ? srv.args.join(" ") : "";
      const cmdLine = [srv.command || "", args].filter(Boolean).join(" ");
      const availBadge = srv.available
        ? `<span class="meta-badge badge-green">可用</span>`
        : `<span class="meta-badge" style="background: rgba(248,81,73,0.16); color: var(--red);">不可用</span>`;
      const selected = state.selectedMcpServer === srv.name;
      return `
        <div style="border: 1px solid ${selected ? "var(--accent)" : "var(--border-subtle)"}; border-radius: 6px; padding: 9px 11px; background: var(--bg-panel-tint);">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <strong class="font-mono" style="font-size: 12.5px; color: var(--text-primary);">${escapeHtml(srv.name)}</strong>
              ${availBadge}
              <span class="meta-badge font-mono">${escapeHtml(srv.source || "config")}</span>
            </div>
            <div style="display: flex; gap: 4px; flex-wrap: wrap;">
              <button type="button" class="btn btn-xs btn-outline" data-orch-mcp-tools="${escapeHtml(srv.name)}" ${srv.available ? "" : "disabled"}>工具 (tools)</button>
              <button type="button" class="btn btn-xs btn-ghost" data-orch-mcp-resources="${escapeHtml(srv.name)}" ${srv.available ? "" : "disabled"}>资源 (resources)</button>
              <button type="button" class="btn btn-xs btn-ghost" data-orch-mcp-prompts="${escapeHtml(srv.name)}" ${srv.available ? "" : "disabled"}>提示词 (prompts)</button>
            </div>
          </div>
          <div class="font-mono" style="font-size: 11px; color: var(--text-muted); margin-top: 4px; word-break: break-all;">${escapeHtml(cmdLine)}</div>
        </div>
      `;
    }).join("");
  }

  function renderMcpTools(serverName, tools) {
    const box = $("orchMcpToolsBox");
    const select = $("orchMcpToolSelect");
    const srvLabel = $("orchMcpActiveServer");
    if (srvLabel) srvLabel.textContent = serverName || "-";
    if (!box || !select) return;
    const arr = Array.isArray(tools) ? tools : [];
    if (!arr.length) {
      box.innerHTML = `<div class="drawer-empty">该 MCP 服务未返回任何工具。</div>`;
      select.innerHTML = `<option value="">无可用工具</option>`;
      return;
    }
    select.innerHTML = arr.map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join("");
    box.innerHTML = arr.map(t => `
      <div style="border-bottom: 1px solid var(--border-subtle); padding: 6px 2px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <code class="font-mono" style="font-size: 12px; color: var(--accent);">${escapeHtml(t.name)}</code>
          <button type="button" class="btn btn-xs btn-ghost" data-orch-pick-tool="${escapeHtml(t.name)}">填入调用</button>
        </div>
        ${t.description ? `<div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(t.description)}</div>` : ""}
      </div>
    `).join("");
  }

  function renderHistory(runs) {
    const list = $("orchPlanHistoryList");
    if (!list) return;
    const arr = Array.isArray(runs) ? runs : [];
    if (!arr.length) {
      list.innerHTML = `<div class="drawer-empty">暂无运行历史快照。执行任意波次（orch_run）后自动记录。</div>`;
      return;
    }
    list.innerHTML = arr.map((r, idx) => {
      const runId = r.runId || "";
      const prevId = idx + 1 < arr.length ? (arr[idx + 1].runId || "") : "";
      const okBadge = r.ok
        ? `<span class="meta-badge badge-green font-mono">OK</span>`
        : `<span class="meta-badge font-mono" style="background: rgba(248,81,73,0.16); color: var(--red);">FAIL</span>`;
      const cmpBtn = prevId
        ? `<button type="button" class="btn btn-xs btn-ghost" data-orch-compare-a="${escapeHtml(runId)}" data-orch-compare-b="${escapeHtml(prevId)}">对比上次</button>`
        : "";
      return `
        <div style="border: 1px solid var(--border-subtle); border-radius: 5px; padding: 6px 9px; background: var(--bg-surface); display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <code class="font-mono" style="font-size: 11px; color: var(--text-primary);">${escapeHtml(runId)}</code>
            ${okBadge}
            <span class="font-mono" style="font-size: 11px; color: var(--text-secondary);">波次 ${Number(r.wavesExecuted || 0)} · 成功 ${Number(r.succeededCount || 0)} / 失败 ${Number(r.failedCount || 0)} · ${Number(r.totalDurationMs || 0)}ms</span>
          </div>
          <div style="display: flex; gap: 4px;">${cmpBtn}</div>
        </div>
      `;
    }).join("");
  }

  function renderMcpResources(serverName, resources) {
    const box = $("orchMcpToolsBox");
    const srvLabel = $("orchMcpActiveServer");
    const titleEl = $("orchMcpPaneTitle");
    if (titleEl) titleEl.textContent = "资源列表";
    if (srvLabel) srvLabel.textContent = serverName || "-";
    if (!box) return;
    const arr = Array.isArray(resources) ? resources : [];
    if (!arr.length) {
      box.innerHTML = `<div class="drawer-empty">该 MCP 服务未返回任何资源。</div>`;
      return;
    }
    box.innerHTML = arr.map(r => `
      <div style="border-bottom: 1px solid var(--border-subtle); padding: 6px 2px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <code class="font-mono" style="font-size: 11.5px; color: var(--accent); word-break: break-all;">${escapeHtml(r.uri || r.name || "")}</code>
          <button type="button" class="btn btn-xs btn-outline" data-orch-read-resource="${escapeHtml(r.uri || "")}">读取</button>
        </div>
        ${(r.name || r.mimeType) ? `<div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(r.name || "")}${r.mimeType ? ` · ${escapeHtml(r.mimeType)}` : ""}</div>` : ""}
      </div>
    `).join("");
  }

  function renderMcpPrompts(serverName, prompts) {
    const box = $("orchMcpToolsBox");
    const srvLabel = $("orchMcpActiveServer");
    const titleEl = $("orchMcpPaneTitle");
    if (titleEl) titleEl.textContent = "提示词列表";
    if (srvLabel) srvLabel.textContent = serverName || "-";
    if (!box) return;
    const arr = Array.isArray(prompts) ? prompts : [];
    if (!arr.length) {
      box.innerHTML = `<div class="drawer-empty">该 MCP 服务未返回任何提示词模板。</div>`;
      return;
    }
    box.innerHTML = arr.map(p => `
      <div style="border-bottom: 1px solid var(--border-subtle); padding: 6px 2px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <code class="font-mono" style="font-size: 12px; color: var(--accent);">${escapeHtml(p.name || "")}</code>
          <button type="button" class="btn btn-xs btn-outline" data-orch-get-prompt="${escapeHtml(p.name || "")}">获取</button>
        </div>
        ${p.description ? `<div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(p.description)}</div>` : ""}
      </div>
    `).join("");
  }

  function downloadOutput(setStatusHint, toast) {
    const pre = $("orchOutputPre");
    const head = $("orchOutputTitle");
    const content = pre ? String(pre.textContent || "") : "";
    if (!content.trim()) {
      setStatusHint("当前没有可下载的输出内容", true);
      return false;
    }
    const titleText = head ? String(head.textContent || "") : "orch-output";
    let ext = ".txt";
    let mime = "text/plain;charset=utf-8";
    const trimmed = content.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      ext = ".json";
      mime = "application/json;charset=utf-8";
    } else if (titleText.includes("摘要") || /^#\s+/m.test(trimmed)) {
      ext = ".md";
      mime = "text/markdown;charset=utf-8";
    }
    const base = titleText.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-").replace(/^-+|-+$/g, "") || "orch-output";
    const filename = base.slice(0, 48) + ext;
    if (typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof document !== "undefined" && document.createElement) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      if (document.body && typeof document.body.appendChild === "function") document.body.appendChild(a);
      if (typeof a.click === "function") a.click();
      if (a.parentNode && typeof a.parentNode.removeChild === "function") a.parentNode.removeChild(a);
      if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
      toast(`已下载 ${filename}`, "success");
      setStatusHint(`已下载 ${filename}`, false);
      return true;
    }
    setStatusHint("当前环境不支持自动下载，请点击「复制」手动保存", true);
    return false;
  }

  global.ZanOrchestratorView = {
    escapeHtml,
    stateBadgeStyle,
    matchesPlanFilter,
    renderSummary,
    renderRepos,
    renderPlan,
    renderMcp,
    renderMcpTools,
    renderHistory,
    renderMcpResources,
    renderMcpPrompts,
    downloadOutput
  };
})(typeof window !== "undefined" ? window : globalThis);
