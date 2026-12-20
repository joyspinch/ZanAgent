/**
 * ZanDevWorkbench — Frontend RPC client & lightweight panel for:
 *  - Persistent Workspace Terminal (wb_term_*)
 *  - Git Write & Blame Workflow (wb_git_*)
 *  - Cross-Session Project Memory (wb_memory_*)
 *  - Advanced DAP Debugging (wb_dap_*)
 */
(function (global) {
  "use strict";

  function invokeRpc(name, payload) {
    const arg = typeof payload === "string" ? payload : JSON.stringify(payload || {});
    if (typeof global.callNative === "function") {
      return global.callNative(name, arg);
    }
    if (global.ZanBridge && typeof global.ZanBridge.call === "function") {
      return global.ZanBridge.call(name, arg);
    }
    return Promise.reject(new Error("Native bridge unavailable for " + name));
  }

  function parseResult(res) {
    if (typeof res === "string") {
      try { return JSON.parse(res); } catch (_) { return { ok: false, raw: res }; }
    }
    return res || { ok: false };
  }

  const api = {
    // Persistent Terminal
    termExec: (command, timeoutMs) => invokeRpc("wb_term_exec", { command: String(command || ""), timeoutMs: timeoutMs || 30000 }).then(parseResult),
    termHistory: (limit) => invokeRpc("wb_term_history", { limit: limit || 50 }).then(parseResult),
    termStatus: () => invokeRpc("wb_term_status", {}).then(parseResult),
    termReset: () => invokeRpc("wb_term_reset", {}).then(parseResult),

    // Git Write & Blame
    gitBranches: () => invokeRpc("wb_git_branches", {}).then(parseResult),
    gitBlame: (path, startLine, endLine) => invokeRpc("wb_git_blame", { path, startLine: startLine || 1, endLine: endLine || 0 }).then(parseResult),
    gitStage: (paths) => invokeRpc("wb_git_stage", { paths: Array.isArray(paths) ? paths : [paths] }).then(parseResult),
    gitUnstage: (paths) => invokeRpc("wb_git_unstage", { paths: Array.isArray(paths) ? paths : [paths] }).then(parseResult),
    gitCommit: (message, stageAll) => invokeRpc("wb_git_commit", { message: String(message || ""), stageAll: !!stageAll }).then(parseResult),
    gitCheckout: (branch, create) => invokeRpc("wb_git_checkout", { branch: String(branch || ""), create: !!create }).then(parseResult),
    gitStash: (action, message) => invokeRpc("wb_git_stash", { action: action || "list", message: message || "" }).then(parseResult),

    // Cross-Session Project Memory
    memoryList: (category) => invokeRpc("wb_memory_list", { category: category || "" }).then(parseResult),
    memorySearch: (query) => invokeRpc("wb_memory_search", { query: String(query || "") }).then(parseResult),
    memorySave: (entry) => invokeRpc("wb_memory_save", entry || {}).then(parseResult),
    memoryDelete: (id) => invokeRpc("wb_memory_delete", { id: String(id || "") }).then(parseResult),

    // Advanced DAP Debugging
    dapAttach: (pid, program) => invokeRpc("wb_dap_attach", { pid: Number(pid) || 0, program: program || "" }).then(parseResult),
    dapThreads: () => invokeRpc("wb_dap_threads", {}).then(parseResult),
    dapSelectThread: (threadId) => invokeRpc("wb_dap_select_thread", { threadId: Number(threadId) || 1 }).then(parseResult),
    dapExceptionBreakpoints: (filters) => invokeRpc("wb_dap_exception_breakpoints", { filters: Array.isArray(filters) ? filters : [] }).then(parseResult),
    dapFunctionBreakpoints: (names) => invokeRpc("wb_dap_function_breakpoints", { names: Array.isArray(names) ? names : [] }).then(parseResult),
    dapDisassemble: (memoryReference, instructionCount) => invokeRpc("wb_dap_disassemble", { memoryReference: String(memoryReference || ""), instructionCount: instructionCount || 32 }).then(parseResult)
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  let modalEl = null;
  let activeTab = "term";

  function ensureModal() {
    if (typeof document === "undefined") return null;
    if (modalEl) return modalEl;

    const wrap = document.createElement("div");
    wrap.id = "modalDevWorkbench";
    wrap.className = "modal-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "研发工具箱");
    wrap.style.display = "none";

    wrap.innerHTML = `
      <div class="modal-dialog" style="width: 860px; max-width: 95vw; height: 620px; max-height: 90vh; display: flex; flex-direction: column;">
        <div class="modal-header" style="flex-shrink: 0;">
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <span style="font-size: 15px; font-weight: 600;">研发工具箱 (终端 · Git · 项目记忆 · 高级调试)</span>
            <div class="llm-modal-tabs" id="devWbTabs">
              <button type="button" class="llm-tab-btn active" data-dev-tab="term">持久终端</button>
              <button type="button" class="llm-tab-btn" data-dev-tab="git">Git 工作流</button>
              <button type="button" class="llm-tab-btn" data-dev-tab="memory">项目记忆</button>
              <button type="button" class="llm-tab-btn" data-dev-tab="dap">高级调试</button>
            </div>
          </div>
          <button type="button" class="btn-close-modal" id="btnCloseDevWb" aria-label="关闭">&times;</button>
        </div>
        <div class="modal-body" style="flex: 1; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; min-height: 0;">
          <section id="devWbPaneTerm" style="display: flex; flex-direction: column; gap: 8px; flex: 1;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
              <span id="devTermCwd" class="font-mono" style="font-size: 11px; color: var(--accent);">cwd: -</span>
              <div style="display: flex; gap: 6px;">
                <button type="button" id="btnDevTermHistory" class="btn btn-xs btn-outline">历史</button>
                <button type="button" id="btnDevTermReset" class="btn btn-xs btn-ghost">重置会话</button>
              </div>
            </div>
            <div style="display: flex; gap: 8px;">
              <input id="devTermInput" type="text" class="form-control font-mono" style="flex: 1;" placeholder="输入命令 (支持 cd 持久目录，例如: cd src && ls)..." />
              <button type="button" id="btnDevTermRun" class="btn btn-xs btn-primary">执行</button>
            </div>
            <pre id="devTermOut" class="font-mono" style="flex: 1; min-height: 300px; margin: 0; padding: 10px; background: var(--bg-panel-tint); border: 1px solid var(--border-subtle); border-radius: 6px; overflow: auto; font-size: 11.5px; white-space: pre-wrap;"></pre>
          </section>

          <section id="devWbPaneGit" style="display: none; flex-direction: column; gap: 10px;">
            <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center;">
              <button type="button" id="btnDevGitBranches" class="btn btn-xs btn-outline">刷新分支</button>
              <input id="devGitBranchInput" type="text" class="form-control font-mono" style="width: 180px;" placeholder="分支名" />
              <label style="font-size: 11px; display: flex; align-items: center; gap: 4px;"><input id="devGitBranchCreate" type="checkbox" /> 新建分支</label>
              <button type="button" id="btnDevGitCheckout" class="btn btn-xs btn-outline">切换</button>
              <button type="button" id="btnDevGitStashList" class="btn btn-xs btn-ghost">Stash 列表</button>
              <button type="button" id="btnDevGitStashPush" class="btn btn-xs btn-ghost">Stash 暂存</button>
              <button type="button" id="btnDevGitStashPop" class="btn btn-xs btn-ghost">Stash 弹出</button>
            </div>
            <div style="display: grid; grid-template-columns: 1fr auto auto; gap: 8px;">
              <input id="devGitPathsInput" type="text" class="form-control font-mono" placeholder="相对路径 (逗号分隔，留空为 .)" />
              <button type="button" id="btnDevGitStage" class="btn btn-xs btn-outline">暂存 (Stage)</button>
              <button type="button" id="btnDevGitUnstage" class="btn btn-xs btn-outline">取消暂存</button>
            </div>
            <div style="display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center;">
              <input id="devGitCommitMsg" type="text" class="form-control" placeholder="输入 Commit 提交信息..." />
              <label style="font-size: 11px; display: flex; align-items: center; gap: 4px;"><input id="devGitStageAll" type="checkbox" /> 含全部修改</label>
              <button type="button" id="btnDevGitCommit" class="btn btn-xs btn-primary">提交 (Commit)</button>
            </div>
            <div style="display: grid; grid-template-columns: 1fr auto; gap: 8px;">
              <input id="devGitBlamePath" type="text" class="form-control font-mono" placeholder="Blame 文件相对路径 (如 src/Main.zan)" />
              <button type="button" id="btnDevGitBlame" class="btn btn-xs btn-outline">查看 Blame</button>
            </div>
            <pre id="devGitOut" class="font-mono" style="min-height: 200px; max-height: 260px; margin: 0; padding: 10px; background: var(--bg-panel-tint); border: 1px solid var(--border-subtle); border-radius: 6px; overflow: auto; font-size: 11px; white-space: pre-wrap;"></pre>
          </section>

          <section id="devWbPaneMemory" style="display: none; flex-direction: column; gap: 10px;">
            <div style="display: flex; gap: 8px;">
              <input id="devMemQuery" type="search" class="form-control" style="flex: 1;" placeholder="搜索项目记忆标题、标签或正文..." />
              <button type="button" id="btnDevMemSearch" class="btn btn-xs btn-outline">搜索</button>
              <button type="button" id="btnDevMemRefresh" class="btn btn-xs btn-outline">全部</button>
            </div>
            <div style="display: grid; grid-template-columns: 120px 1fr 1fr; gap: 8px;">
              <select id="devMemCat" class="form-control">
                <option value="architecture">架构约定</option>
                <option value="convention">编码规范</option>
                <option value="pitfall">踩坑记录</option>
                <option value="decision">技术决策</option>
              </select>
              <input id="devMemTitle" type="text" class="form-control" placeholder="记忆标题 (必填)" />
              <input id="devMemTags" type="text" class="form-control font-mono" placeholder="标签 (逗号分隔，可选)" />
            </div>
            <div style="display: flex; gap: 8px;">
              <textarea id="devMemContent" rows="2" class="form-control" style="flex: 1;" placeholder="输入需跨会话持久保留的项目知识 (.zan/project-memory.json)..."></textarea>
              <button type="button" id="btnDevMemSave" class="btn btn-xs btn-primary" style="align-self: flex-end;">保存记忆</button>
            </div>
            <div id="devMemList" style="display: flex; flex-direction: column; gap: 6px; max-height: 240px; overflow-y: auto;"></div>
          </section>

          <section id="devWbPaneDap" style="display: none; flex-direction: column; gap: 10px;">
            <div style="display: grid; grid-template-columns: 140px 1fr auto; gap: 8px;">
              <input id="devDapPid" type="number" class="form-control font-mono" placeholder="目标进程 PID" />
              <input id="devDapProg" type="text" class="form-control font-mono" placeholder="可执行文件路径 (可选)" />
              <button type="button" id="btnDevDapAttach" class="btn btn-xs btn-primary">Attach 进程</button>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" id="btnDevDapThreads" class="btn btn-xs btn-outline">刷新线程列表</button>
              <input id="devDapExFilters" type="text" class="form-control font-mono" style="width: 180px;" placeholder="异常过滤器 (如 all,uncaught)" />
              <button type="button" id="btnDevDapExBp" class="btn btn-xs btn-outline">异常断点</button>
              <input id="devDapFuncBps" type="text" class="form-control font-mono" style="width: 180px;" placeholder="函数名 (逗号分隔)" />
              <button type="button" id="btnDevDapFuncBp" class="btn btn-xs btn-outline">函数断点</button>
            </div>
            <div style="display: grid; grid-template-columns: 1fr auto; gap: 8px;">
              <input id="devDapDisasmRef" type="text" class="form-control font-mono" placeholder="内存地址 / instructionPointerReference (如 0x100003f20)" />
              <button type="button" id="btnDevDapDisasm" class="btn btn-xs btn-outline">反汇编 (32 条)</button>
            </div>
            <pre id="devDapOut" class="font-mono" style="min-height: 210px; max-height: 260px; margin: 0; padding: 10px; background: var(--bg-panel-tint); border: 1px solid var(--border-subtle); border-radius: 6px; overflow: auto; font-size: 11px; white-space: pre-wrap;"></pre>
          </section>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    modalEl = wrap;

    const close = () => { wrap.style.display = "none"; };
    wrap.querySelector("#btnCloseDevWb").addEventListener("click", close);
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });

    wrap.querySelectorAll("#devWbTabs .llm-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.devTab));
    });

    // Terminal events
    const termIn = wrap.querySelector("#devTermInput");
    const termOut = wrap.querySelector("#devTermOut");
    const termCwd = wrap.querySelector("#devTermCwd");
    async function runTerm() {
      const cmd = termIn.value.trim();
      if (!cmd) return;
      termIn.value = "";
      termOut.textContent += "$ " + cmd + "\n";
      const res = await api.termExec(cmd).catch((e) => ({ ok: false, error: String(e) }));
      if (res.cwd) termCwd.textContent = "cwd: " + res.cwd;
      if (res.stdout) termOut.textContent += res.stdout + (res.stdout.endsWith("\n") ? "" : "\n");
      if (res.stderr) termOut.textContent += res.stderr + (res.stderr.endsWith("\n") ? "" : "\n");
      if (res.error) termOut.textContent += "[error] " + res.error + "\n";
      termOut.textContent += "[exit=" + (res.exitCode != null ? res.exitCode : "?") + "]\n";
      termOut.scrollTop = termOut.scrollHeight;
    }
    wrap.querySelector("#btnDevTermRun").addEventListener("click", runTerm);
    termIn.addEventListener("keydown", (e) => { if (e.key === "Enter") runTerm(); });
    wrap.querySelector("#btnDevTermHistory").addEventListener("click", async () => {
      const res = await api.termHistory(30).catch((e) => ({ ok: false, error: String(e) }));
      termOut.textContent = JSON.stringify(res, null, 2);
    });
    wrap.querySelector("#btnDevTermReset").addEventListener("click", async () => {
      const res = await api.termReset().catch((e) => ({ ok: false, error: String(e) }));
      if (res.cwd) termCwd.textContent = "cwd: " + res.cwd;
      termOut.textContent = "[会话已重置]\n";
    });

    // Git events
    const gitOut = wrap.querySelector("#devGitOut");
    const showGit = (res) => { gitOut.textContent = JSON.stringify(res, null, 2); };
    wrap.querySelector("#btnDevGitBranches").addEventListener("click", () => api.gitBranches().then(showGit).catch(showGit));
    wrap.querySelector("#btnDevGitCheckout").addEventListener("click", () => {
      const b = wrap.querySelector("#devGitBranchInput").value.trim();
      const c = wrap.querySelector("#devGitBranchCreate").checked;
      api.gitCheckout(b, c).then(showGit).catch(showGit);
    });
    wrap.querySelector("#btnDevGitStage").addEventListener("click", () => {
      const raw = wrap.querySelector("#devGitPathsInput").value.trim();
      const paths = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : ["."];
      api.gitStage(paths).then(showGit).catch(showGit);
    });
    wrap.querySelector("#btnDevGitUnstage").addEventListener("click", () => {
      const raw = wrap.querySelector("#devGitPathsInput").value.trim();
      const paths = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : ["."];
      api.gitUnstage(paths).then(showGit).catch(showGit);
    });
    wrap.querySelector("#btnDevGitCommit").addEventListener("click", () => {
      const msg = wrap.querySelector("#devGitCommitMsg").value.trim();
      const all = wrap.querySelector("#devGitStageAll").checked;
      api.gitCommit(msg, all).then(showGit).catch(showGit);
    });
    wrap.querySelector("#btnDevGitStashList").addEventListener("click", () => api.gitStash("list").then(showGit).catch(showGit));
    wrap.querySelector("#btnDevGitStashPush").addEventListener("click", () => api.gitStash("push", "wip").then(showGit).catch(showGit));
    wrap.querySelector("#btnDevGitStashPop").addEventListener("click", () => api.gitStash("pop").then(showGit).catch(showGit));
    wrap.querySelector("#btnDevGitBlame").addEventListener("click", () => {
      const p = wrap.querySelector("#devGitBlamePath").value.trim();
      api.gitBlame(p, 1, 200).then(showGit).catch(showGit);
    });

    // Memory events
    const memList = wrap.querySelector("#devMemList");
    function renderMemories(res) {
      const items = (res && Array.isArray(res.items)) ? res.items : [];
      if (items.length === 0) {
        memList.innerHTML = '<div class="drawer-empty">暂无项目记忆条目</div>';
        return;
      }
      memList.innerHTML = items.map((it) => `
        <div style="border: 1px solid var(--border-subtle); border-radius: 6px; padding: 8px 10px; background: var(--bg-panel-tint); display: flex; justify-content: space-between; gap: 8px;">
          <div style="min-width: 0;">
            <div style="font-size: 12px; font-weight: 600;">[${esc(it.category)}] ${esc(it.title)}</div>
            <div style="font-size: 11px; color: var(--text-secondary); margin-top: 3px; white-space: pre-wrap;">${esc(it.content)}</div>
          </div>
          <button type="button" class="btn btn-xs btn-ghost dev-mem-del" data-id="${esc(it.id)}" style="color: var(--red); flex-shrink: 0;">删除</button>
        </div>
      `).join("");
      memList.querySelectorAll(".dev-mem-del").forEach((b) => {
        b.addEventListener("click", async () => {
          await api.memoryDelete(b.dataset.id).catch(() => {});
          api.memoryList().then(renderMemories).catch(() => {});
        });
      });
    }
    wrap.querySelector("#btnDevMemRefresh").addEventListener("click", () => api.memoryList().then(renderMemories).catch(() => {}));
    wrap.querySelector("#btnDevMemSearch").addEventListener("click", () => {
      const q = wrap.querySelector("#devMemQuery").value.trim();
      (q ? api.memorySearch(q) : api.memoryList()).then(renderMemories).catch(() => {});
    });
    wrap.querySelector("#btnDevMemSave").addEventListener("click", async () => {
      const title = wrap.querySelector("#devMemTitle").value.trim();
      const content = wrap.querySelector("#devMemContent").value.trim();
      const category = wrap.querySelector("#devMemCat").value;
      const tagsRaw = wrap.querySelector("#devMemTags").value.trim();
      if (!title || !content) return;
      await api.memorySave({
        title,
        content,
        category,
        tags: tagsRaw ? tagsRaw.split(",").map((s) => s.trim()).filter(Boolean) : []
      }).catch(() => {});
      wrap.querySelector("#devMemTitle").value = "";
      wrap.querySelector("#devMemContent").value = "";
      api.memoryList().then(renderMemories).catch(() => {});
    });

    // DAP events
    const dapOut = wrap.querySelector("#devDapOut");
    const showDap = (res) => { dapOut.textContent = JSON.stringify(res, null, 2); };
    wrap.querySelector("#btnDevDapAttach").addEventListener("click", () => {
      api.dapAttach(wrap.querySelector("#devDapPid").value, wrap.querySelector("#devDapProg").value.trim()).then(showDap).catch(showDap);
    });
    wrap.querySelector("#btnDevDapThreads").addEventListener("click", () => api.dapThreads().then(showDap).catch(showDap));
    wrap.querySelector("#btnDevDapExBp").addEventListener("click", () => {
      const raw = wrap.querySelector("#devDapExFilters").value.trim();
      const filters = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
      api.dapExceptionBreakpoints(filters).then(showDap).catch(showDap);
    });
    wrap.querySelector("#btnDevDapFuncBp").addEventListener("click", () => {
      const raw = wrap.querySelector("#devDapFuncBps").value.trim();
      const names = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
      api.dapFunctionBreakpoints(names).then(showDap).catch(showDap);
    });
    wrap.querySelector("#btnDevDapDisasm").addEventListener("click", () => {
      api.dapDisassemble(wrap.querySelector("#devDapDisasmRef").value.trim(), 32).then(showDap).catch(showDap);
    });

    return wrap;
  }

  function switchTab(tab) {
    activeTab = tab || "term";
    const wrap = ensureModal();
    if (!wrap) return;
    wrap.querySelectorAll("#devWbTabs .llm-tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.devTab === activeTab);
    });
    const map = { term: "#devWbPaneTerm", git: "#devWbPaneGit", memory: "#devWbPaneMemory", dap: "#devWbPaneDap" };
    Object.keys(map).forEach((k) => {
      const el = wrap.querySelector(map[k]);
      if (el) el.style.display = k === activeTab ? "flex" : "none";
    });
    if (activeTab === "term") {
      api.termStatus().then((r) => {
        const el = wrap.querySelector("#devTermCwd");
        if (el && r && r.cwd) el.textContent = "cwd: " + r.cwd;
      }).catch(() => {});
    } else if (activeTab === "memory") {
      wrap.querySelector("#btnDevMemRefresh").click();
    }
  }

  function open(tab) {
    const wrap = ensureModal();
    if (!wrap) return;
    wrap.style.display = "flex";
    switchTab(tab || activeTab);
  }

  function mountTriggerButton() {
    if (typeof document === "undefined") return;
    const orchBtn = document.getElementById("btnOpenOrchModal");
    if (!orchBtn || document.getElementById("btnOpenDevWorkbench")) return;
    const btn = document.createElement("button");
    btn.id = "btnOpenDevWorkbench";
    btn.className = "btn btn-xs btn-outline";
    btn.textContent = "工具箱";
    btn.title = "打开持久终端、Git 写操作、项目记忆与高级调试面板";
    btn.addEventListener("click", () => open("term"));
    orchBtn.parentNode.insertBefore(btn, orchBtn.nextSibling);
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountTriggerButton);
    } else {
      mountTriggerButton();
    }
  }

  global.ZanDevWorkbench = Object.assign({ open, switchTab }, api);
})(typeof window !== "undefined" ? window : globalThis);
