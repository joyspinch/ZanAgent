// Zan Harness Interaction Controller (Zan Native)
document.addEventListener("DOMContentLoaded", function () {
  // One accessible status region for native and browser-hosted workbenches.
  if (typeof window.showToast !== 'function') {
    const status = document.createElement('div');
    status.id = 'workbenchToast';
    status.setAttribute('role', 'status');
    status.hidden = true;
    document.body.appendChild(status);
    let dismiss;
    window.showToast = (message, level = 'info') => {
      clearTimeout(dismiss);
      status.dataset.level = level;
      status.textContent = message;
      status.hidden = false;
      dismiss = setTimeout(() => { status.hidden = true; }, level === 'error' ? 5000 : 2800);
    };
  }
  // Global State
  let currentFilter = "all";
  let activeTaskId = 0;
  let activeSessionId = "sess_1";
  let dashboardFlight, pendingRefresh, dashboardEpoch=0;
  const stagedAttachments = []; // Keep File handles until the user sends.
  let stagedPause = null;
  let attachmentReader = null, sendingMessage = false;
  let cachedProjects = [];
  let activeProjectId = "";
  let lastActiveProjectRoot = "";

  // DOM Elements - Header
  const projectSelect = document.getElementById("projectSelect");
  const projectDrawerTrigger = document.getElementById("projectDrawerTrigger");
  const projectDrawerPanel = document.getElementById("projectDrawerPanel");
  const currentProjectBadge = document.getElementById("currentProjectBadge");
  const projectCountTag = document.getElementById("projectCountTag");
  const projectSearchInput = document.getElementById("projectSearchInput");
  const drawerProjectList = document.getElementById("drawerProjectList");
  const btnDrawerAddProj = document.getElementById("btnDrawerAddProj");
  const topProjRoot = document.getElementById("topProjRoot");
  const topIoSaved = document.getElementById("topIoSaved");
  const btnRefresh = document.getElementById("btnRefresh");
  const btnOpenLlmModal = document.getElementById("btnOpenLlmModal");
  const btnToggleWorker = document.getElementById("btnToggleWorker");

  // DOM Elements - Left Sidebar
  const tabNavTasks = document.getElementById("tabNavTasks");
  const tabNavFiles = document.getElementById("tabNavFiles");
  const tabNavSessions = document.getElementById("tabNavSessions");
  const tabNavTopology = document.getElementById("tabNavTopology");
  const viewTasks = document.getElementById("viewTasks");
  const viewFiles = document.getElementById("viewFiles");
  const viewSessions = document.getElementById("viewSessions");
  const viewTopology = document.getElementById("viewTopology");
  const topologyContainer = document.getElementById("topologyContainer");
  const topologyCanvas = document.getElementById("topologyCanvas");
  const btnRefreshTopology = document.getElementById("btnRefreshTopology");
  const btnTopoModeArch = document.getElementById("btnTopoModeArch");
  const btnTopoModeDag = document.getElementById("btnTopoModeDag");
  const btnResetTopoZoom = document.getElementById("btnResetTopoZoom");
  const topoOverlayInfo = document.getElementById("topoOverlayInfo");
  const topoDetailTitle = document.getElementById("topoDetailTitle");
  const topoDetailBody = document.getElementById("topoDetailBody");
  const btnCloseTopoOverlay = document.getElementById("btnCloseTopoOverlay");
  const projectFilesList = document.getElementById("projectFilesList");
  const fileTreeSearch = document.getElementById("fileTreeSearch");
  const escapeHtml = window.ZanAppRenderers.escapeHtml;
  let topologyMod = null, renderersMod = null, projectsMod = null, llmHubMod = null;
  const fetchTopology = (...a) => topologyMod.fetchTopology(...a);
  const taskDisplay = (...a) => topologyMod.taskDisplay(...a);
  const formatMarkdown = (...a) => renderersMod.formatMarkdown(...a);
  const parseThoughtAndContent = (...a) => renderersMod.parseThoughtAndContent(...a);
  const renderToolCard = (...a) => renderersMod.renderToolCard(...a);
  const renderDiff = (...a) => renderersMod.renderDiff(...a);
  const renderDiffInternal = (...a) => renderersMod.renderDiffInternal(...a);
  const renderKernelLogs = (...a) => renderersMod.renderKernelLogs(...a);
  const fetchProjectFiles = (...a) => projectsMod.fetchProjectFiles(...a);
  const changeProject = (...a) => projectsMod.changeProject(...a);
  const requestProjectChange = (...a) => projectsMod.requestProjectChange(...a);
  const mountProjectDirectly = (...a) => projectsMod.mountProjectDirectly(...a);
  const openCreateProjWizard = (...a) => projectsMod.openCreateProjWizard(...a);
  const openTaskPlan = (...a) => projectsMod.openTaskPlan(...a);
  const renderTracking = (...a) => projectsMod.renderTracking(...a);
  const setDetectedProject = (...a) => projectsMod.setDetectedProject(...a);
  const loadLlmArchitectureData = (...a) => llmHubMod.loadLlmArchitectureData(...a);
  const switchLlmModalTab = (...a) => llmHubMod.switchLlmModalTab(...a);
  const btnRefreshFiles = document.getElementById("btnRefreshFiles");
  const filterChips = document.querySelectorAll(".filter-chip");
  const taskListContainer = document.getElementById("taskListContainer");
  const sessionListContainer = document.getElementById("sessionListContainer");
  const btnOpenNewTaskModal = document.getElementById("btnOpenNewTaskModal");
  const btnNewSession = document.getElementById("btnNewSession");

  // DOM Elements - Center Session Viewport
  const chatDropZone = document.getElementById("chatDropZone");
  const activeTaskIdTag = document.getElementById("activeTaskIdTag");
  const activeTaskTitle = document.getElementById("activeTaskTitle");
  const activeTaskPriBadge = document.getElementById("activeTaskPriBadge");
  const activeTaskStateBadge = document.getElementById("activeTaskStateBadge");
  const activeTaskProbeCmd = document.getElementById("activeTaskProbeCmd");
  const btnRunProbe = document.getElementById("btnRunProbe");
  const btnFinalizeTask = document.getElementById("btnFinalizeTask");
  const btnAbortTask = document.getElementById("btnAbortTask");
  const tokenUsageBadge = document.getElementById("tokenUsageBadge");
  const contextMessagesList = document.getElementById("contextMessagesList");

  // Composer & Model Switcher
  const taskFileInput = document.getElementById("taskFileInput");
  const btnAttachFile = document.getElementById("btnAttachFile");
  const attachmentPreviewBar = document.getElementById("attachmentPreviewBar");
  const attachmentChipList = document.getElementById("attachmentChipList");
  const btnClearAttachment = document.getElementById("btnClearAttachment");
  const taskMessageInput = document.getElementById("taskMessageInput");
  const btnSendTaskMsg = document.getElementById("btnSendTaskMsg");
  const contextModelSelect = document.getElementById("contextModelSelect");
  const visionStatusPill = document.getElementById("visionStatusPill");

  // DOM Elements - Right Inspector
  const inspectorTabs = document.querySelectorAll(".inspector-tab");
  const paneDiff = document.getElementById("paneDiff");
  const paneConsole = document.getElementById("paneConsole");
  const paneCode = document.getElementById("paneCode");
  const codeViewerFilePath = document.getElementById("codeViewerFilePath");
  const codeViewerBadge = document.getElementById("codeViewerBadge");
  const codeViewerLoading = document.getElementById("codeViewerLoading");
  const codeGutter = document.getElementById("codeGutter");
  const codeText = document.getElementById("codeText");
  const btnCopyCode = document.getElementById("btnCopyCode");
  const btnQuoteToChat = document.getElementById("btnQuoteToChat");
  const mentionPopup = document.getElementById("mentionPopup");
  const mentionList = document.getElementById("mentionList");
  let currentViewingFile = "";
  const vfsDirtyCount = document.getElementById("vfsDirtyCount");
  const dirtyFilesList = document.getElementById("dirtyFilesList");
  const unifiedDiffCode = document.getElementById("unifiedDiffCode");
  const btnRefreshDiff = document.getElementById("btnRefreshDiff");
  const kernelLogsList = document.getElementById("kernelLogsList");
  const btnClearConsole = document.getElementById("btnClearConsole");

  // Modals
  const modalNewTask = document.getElementById("modalNewTask");
  const btnCloseNewTaskModal = document.getElementById("btnCloseNewTaskModal");
  const btnCancelNewTask = document.getElementById("btnCancelNewTask");
  const btnSubmitNewTask = document.getElementById("btnSubmitNewTask");
  const newTaskPri = document.getElementById("newTaskPri");
  const newTaskProbe = document.getElementById("newTaskProbe");
  const newTaskDeps = document.getElementById("newTaskDeps");

  const modalAddProj = document.getElementById("modalAddProj");
  const btnCloseAddProjModal = document.getElementById("btnCloseAddProjModal");
  const btnCancelAddProj = document.getElementById("btnCancelAddProj");
  const btnSubmitAddProj = document.getElementById("btnSubmitAddProj");
  const newProjName = document.getElementById("newProjName");
  const newProjPath = document.getElementById("newProjPath");

  const modalLlmConfig = document.getElementById("modalLlmConfig");
  const btnCloseLlmModal = document.getElementById("btnCloseLlmModal");
  const btnCancelLlmConfig = document.getElementById("btnCancelLlmConfig");
  const btnSaveLlmConfig = document.getElementById("btnSaveLlmConfig");
  const btnFetchModels = document.getElementById("btnFetchModels");
  const fetchModelsStatus = document.getElementById("fetchModelsStatus");
  const llmModelDropdown = document.getElementById("llmModelDropdown");
  const llmVisionEnabled = document.getElementById("llmVisionEnabled");
  const llmVisionModel = document.getElementById("llmVisionModel");
  const visionModelInputRow = document.getElementById("visionModelInputRow");
  const llmProviderSelect = document.getElementById("llmProviderSelect");
  const llmBaseUrl = document.getElementById("llmBaseUrl");
  const llmApiKey = document.getElementById("llmApiKey");
  const llmModelName = document.getElementById("llmModelName");

  // Window Controls
  const btnMin = document.getElementById("btnMin");
  const btnMax = document.getElementById("btnMax");
  const btnClose = document.getElementById("btnClose");
  const svgWinMax = document.getElementById("svgWinMax");

  function setMaximizedIcon(isMax) {
    if (!btnMax) return;
    if (isMax) {
      btnMax.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10"><rect x="3" y="1" width="6" height="6" stroke="currentColor" stroke-width="1.2" fill="none" rx="1"/><path d="M1 3v6h6" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>`;
      btnMax.title = "还原窗口";
    } else {
      btnMax.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" stroke-width="1.2" fill="none" rx="1"/></svg>`;
      btnMax.title = "最大化";
    }
  }

  if (btnMin) btnMin.addEventListener("click", () => window.zan?.window?.minimize?.());
  if (btnMax) btnMax.addEventListener("click", () => window.zan?.window?.toggleMaximize?.());
  if (btnClose) btnClose.addEventListener("click", () => window.zan?.window?.close?.());
  const pendingMessage = () => ({
    text:taskMessageInput?.value || '', attachments:stagedAttachments.slice(), pause:stagedPause
  });
  if (window.zan?.window?.guardClose) {
    window.zan.window.guardClose(approve => {
      if (window.ZanEditor?.requestExit) window.ZanEditor.requestExit(approve,pendingMessage);
      else if (window.zan.window.canReload()) approve();
    });
    window.zan.window.canReload = () => !window.ZanEditor?.hasPendingEdits?.() &&
      !taskMessageInput?.value && !stagedAttachments.length && !stagedPause && !document.querySelector('dialog[open]');
  }

  // Session selection can also come from a task or a project switch. Invalidate
  // outstanding confirmations even if the user switches away and back.
  let scopeGeneration = 0, switchingScope = 0;
  function callNative(action, payload = "") {
    // manageHistory owns its scoped lock. Only a rendered session change advances
    // its generation, so an orphaned delete/temporary receipt cannot lock a new scope.
    const changesScope = action === "dispatchAction" &&
      /^(?:select_task|select_session|create_session|fork_session|remove_project):/.test(payload);
    if (!changesScope) return invokeNative(action, payload);
    ++switchingScope;
    const request = invokeNative(action, payload);
    return (payload.startsWith('select_session:') ? waitHistory(request, '切换会话') : request).finally(() => {
      --switchingScope;
      ++scopeGeneration;
    });
  }

  // The bridge owns title-bar gestures and chooses the transport before sending.
  // An error may arrive after a write succeeded. Never submit it a second time.
  async function invokeNative(action, payload) {
    if (typeof window.zan?.invoke === "function") {
      try {
        const res = await window.zan.invoke(action, payload);
        if (typeof res === "string") {
          try { return JSON.parse(res); } catch (e) { return res; }
        }
        return res;
      } catch (err) {
        console.error("RPC error for action:", action, err);
        return {ok:false,unknown:true,error:err.message || String(err)};
      }
    }

    // 2. 独立浏览器 / 内嵌标签页模式：走 HTTP RPC 统一网关 (/api/rpc)
    try {
      const pathname = window.location.pathname || "";
      const basePrefix = pathname.replace(/\/index\.html.*$/, "");
      const rpcUrl = (basePrefix ? basePrefix : "") + "/api/rpc";
      const resp = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: action, params: payload })
      });
      if (resp.ok) {
        const text = await resp.text();
        try {
          return JSON.parse(text);
        } catch (e) {
          return text;
        }
      }
    } catch (httpErr) {
      console.warn("HTTP RPC fallback failed for action:", action, httpErr);
    }
    return null;
  }

  // 人机协同授权确认决策处理入口
  window.resolveUserConfirm = async function (confirmId, approved) {
    if (!confirmId) return;
    try {
      const payload = JSON.stringify({ confirmId: confirmId, approved: approved });
      await callNative("dispatchAction", "resolve_user_confirm:" + payload);
      await fetchState();
    } catch (err) {
      console.error("resolveUserConfirm error:", err);
    }
  };

  // --- Main Mode Switching (Editor vs Workbench vs Full Topology Graph Stage) ---
  const btnModeEditor = document.getElementById("btnModeEditor");
  const btnModeDesigner = document.getElementById("btnModeDesigner");
  const btnModeWorkbench = document.getElementById("btnModeWorkbench");
  const btnModeTopology = document.getElementById("btnModeTopology");
  const editorWorkbenchStage = document.getElementById("editorWorkbenchStage");
  const designerWorkbenchStage = document.getElementById("designerWorkbenchStage");
  const sessionWorkbenchStage = document.getElementById("sessionWorkbenchStage");
  const topologyWorkbenchStage = document.getElementById("topologyWorkbenchStage");

  function switchMainMode(mode) {
    const isEditor = (mode === "editor");
    const isDesigner = (mode === "designer");
    const isTopo = (mode === "topology");
    const isChat = !isEditor && !isDesigner && !isTopo;
    if (btnModeEditor) btnModeEditor.classList.toggle("active", isEditor);
    if (btnModeDesigner) btnModeDesigner.classList.toggle("active", isDesigner);
    if (btnModeWorkbench) btnModeWorkbench.classList.toggle("active", isChat);
    if (btnModeTopology) btnModeTopology.classList.toggle("active", isTopo);
    if (editorWorkbenchStage) editorWorkbenchStage.style.display = isEditor ? "flex" : "none";
    if (designerWorkbenchStage) designerWorkbenchStage.style.display = isDesigner ? "flex" : "none";
    if (sessionWorkbenchStage) sessionWorkbenchStage.style.display = isChat ? "flex" : "none";
    if (topologyWorkbenchStage) topologyWorkbenchStage.style.display = isTopo ? "flex" : "none";

    const hideRightChrome = isEditor || isDesigner;
    if (btnToggleWorker) btnToggleWorker.style.display = hideRightChrome ? "none" : "";
    const btnRight = document.getElementById("btnToggleRightSidebar");
    if (btnRight) btnRight.style.display = hideRightChrome ? "none" : "";
    if (hideRightChrome && sidebarRight && !sidebarRight.classList.contains("collapsed")) {
      toggleRightSidebar();
    }

    if (isEditor && window.ZanEditor) {
      if (typeof window.ZanEditor.checkExternalChanges === "function") {
        window.ZanEditor.checkExternalChanges();
      }
      if (typeof window.ZanEditor.layout === "function") {
        requestAnimationFrame(() => window.ZanEditor.layout());
      }
    }
    if (isDesigner && window.ZanDesigner && typeof window.ZanDesigner.onShow === "function") {
      window.ZanDesigner.onShow();
    }

    if (isTopo) {
      fetchTopology();
    } else {
      topologyMod?.leaveTopology();
    }
  }
  window.switchMainMode = switchMainMode;
  window.openAiWithPrompt = function (promptText) {
    switchMainMode("workbench");
    if (taskMessageInput && typeof promptText === "string") {
      taskMessageInput.value = promptText;
      taskMessageInput.dispatchEvent(new Event("input"));
      taskMessageInput.focus();
    }
  };

  if (btnModeEditor) btnModeEditor.addEventListener("click", () => switchMainMode("editor"));
  if (btnModeDesigner) btnModeDesigner.addEventListener("click", () => switchMainMode("designer"));
  if (btnModeWorkbench) btnModeWorkbench.addEventListener("click", () => switchMainMode("workbench"));
  if (btnModeTopology) btnModeTopology.addEventListener("click", () => switchMainMode("topology"));

  // --- Left Sidebar Tab Switching (Tasks / Files / Sessions) ---
  function switchSidebarTab(tab,initial=false) {
    if (tabNavTasks) tabNavTasks.classList.toggle("active", tab === "tasks");
    if (tabNavFiles) tabNavFiles.classList.toggle("active", tab === "files");
    if (tabNavSessions) tabNavSessions.classList.toggle("active", tab === "sessions");

    if (viewTasks) viewTasks.style.display = tab === "tasks" ? "flex" : "none";
    if (viewFiles) viewFiles.style.display = tab === "files" ? "flex" : "none";
    if (viewSessions) viewSessions.style.display = tab === "sessions" ? "flex" : "none";

    if (tab === "files") {
      if (projectsMod?.getOpenFilesView() || (initial && window.ZanEditor)) return; // The editor supplies the initial listing.
      return fetchProjectFiles({follow:true});
    }
  }

  if (tabNavTasks) tabNavTasks.addEventListener("click", () => switchSidebarTab("tasks"));
  if (tabNavFiles) tabNavFiles.addEventListener("click", () => switchSidebarTab("files"));
  if (tabNavSessions) tabNavSessions.addEventListener("click", () => switchSidebarTab("sessions"));
  if (tabNavTopology) tabNavTopology.addEventListener("click", () => switchMainMode("topology"));
  if (btnRefreshTopology) btnRefreshTopology.addEventListener("click", () => fetchTopology(true));

  let cachedDirtyFiles = [], draftProject = "", draftRevision = -1;
  let draftView = null, renderedHistory = null, discardFlight = null, composerRevision = 0;
  let diffTicket = 0, reviewTicket = 0, draftFlight = null, needsReview = false;
  const draftReview = document.getElementById("draftReview");
  let cachedDashboardData = null, deferredDiff = null;
  window.taskRecheckRunning=()=>cachedDashboardData?.taskRecheck?.state==='running';
  topologyMod = window.ZanAppTopology.init({
    getActiveProjectId: () => activeProjectId,
    getActiveTaskId: () => activeTaskId,
    setActiveTaskId: (v) => { activeTaskId = v; },
    getCachedDashboardData: () => cachedDashboardData,
    getCachedDirtyFiles: () => cachedDirtyFiles,
    callNative: (...a) => callNative(...a),
    escapeHtml,
    fetchDiff: (...a) => fetchDiff(...a),
    fetchState: (...a) => fetchState(...a),
    formatTaskState: (...a) => formatTaskState(...a),
    openCodePreview: (...a) => openCodePreview(...a),
    switchMainMode: (...a) => switchMainMode(...a),
    switchSidebarTab: (...a) => switchSidebarTab(...a),
    taskMessageInput,
    topologyWorkbenchStage
  });
  // Filter Chips
  filterChips.forEach(chip => {
    chip.addEventListener("click", () => {
      filterChips.forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      currentFilter = chip.dataset.filter;
      fetchState();
    });
  });

  // --- Right Inspector Tab Switching ---
  inspectorTabs.forEach(tab => {
    tab.addEventListener("click", () => {
      inspectorTabs.forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const targetPane = tab.dataset.pane;
      if (paneDiff) paneDiff.style.display = targetPane === "diff" ? "flex" : "none";
      if (paneConsole) paneConsole.style.display = targetPane === "console" ? "flex" : "none";
      if (paneCode) paneCode.style.display = targetPane === "code" ? "flex" : "none";
    });
  });

  // --- Code Preview Drawer Controller ---
  async function openCodePreview(filePath) {
    if (!filePath) return;
    if (window.ZanEditor && typeof window.ZanEditor.openFile === "function") {
      await window.ZanEditor.openFile(filePath);
      return;
    }
    currentViewingFile = filePath;
    if (codeViewerFilePath) codeViewerFilePath.textContent = filePath;
    if (codeViewerBadge) {
      const extMatch = filePath.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";
      codeViewerBadge.textContent = ext ? ext.toUpperCase() : "FILE";
    }

    // 激活源码阅读 Tab
    inspectorTabs.forEach(t => t.classList.remove("active"));
    const codeTab = document.querySelector('.inspector-tab[data-pane="code"]');
    if (codeTab) codeTab.classList.add("active");
    if (paneDiff) paneDiff.style.display = "none";
    if (paneConsole) paneConsole.style.display = "none";
    if (paneCode) paneCode.style.display = "flex";

    if (codeViewerLoading) codeViewerLoading.style.display = "block";
    if (codeGutter) codeGutter.innerHTML = "";
    if (codeText) codeText.textContent = "";

    try {
      const res = await callNative("dispatchAction", "read_file_content:" + filePath);
      if (codeViewerLoading) codeViewerLoading.style.display = "none";
      if (res && res.ok && res.content !== undefined) {
        const lines = res.content.split("\n");
        if (codeGutter) {
          codeGutter.innerHTML = lines.map((_, i) => `<span>${i + 1}</span>`).join("");
        }
        if (codeText) {
          codeText.textContent = res.content;
        }
      } else {
        if (codeText) codeText.textContent = `// 无法读取源码: ${res ? (res.error || "文件不存在") : "未知错误"}`;
      }
    } catch (err) {
      if (codeViewerLoading) codeViewerLoading.style.display = "none";
      if (codeText) codeText.textContent = `// 读取发生异常: ${err.message || err}`;
    }
  }

  if (btnCopyCode) {
    btnCopyCode.addEventListener("click", () => {
      if (codeText && codeText.textContent) {
        navigator.clipboard.writeText(codeText.textContent).then(() => {
          const orig = btnCopyCode.textContent;
          btnCopyCode.textContent = "✓ 已复制";
          setTimeout(() => { btnCopyCode.textContent = orig; }, 1500);
        });
      }
    });
  }

  if (btnQuoteToChat) {
    btnQuoteToChat.addEventListener("click", () => {
      if (currentViewingFile && taskMessageInput) {
        const cur = taskMessageInput.value;
        taskMessageInput.value = (cur ? (cur + " @" + currentViewingFile) : ("@" + currentViewingFile + " "));
        taskMessageInput.focus();
      }
    });
  }

  if (btnClearConsole) {
    btnClearConsole.addEventListener("click", () => {
      kernelLogsList.innerHTML = "";
    });
  }

  let autoWorkerActive = false;
  const workerCount = document.getElementById("workerCount");
  const workerAuto = document.getElementById("workerAuto");
  let changingWorkers = false;
  function renderWorkerBudget(data) {
    const budget = data.workerBudget || {};
    const cap = data.workerCount || 2;
    workerCount.value = String(cap);
    workerAuto.checked = budget.automatic !== false;
    workerCount.disabled = workerAuto.disabled = !!(data.autoWorkerEnabled || data.autopilotDaemonRunning || data.isTaskRunning);
    const running = (data.tasks || []).filter(t => t.assignedWorker > 0 && t.state === 'RUNNING').length;
    document.getElementById('workerActivity').textContent = [running ? `${running} 执行中` : '',
      `下批最多 ${budget.limit || cap} 个`, budget.reason].filter(Boolean).join(' · ');
    document.getElementById('workerResources').textContent = [budget.cpu >= 0 ? `CPU ${budget.cpu}%` : 'CPU —',
      budget.memory >= 0 ? `内存 ${budget.memory}%` : '内存 —', budget.freeMb >= 0 ? `可用 ${(budget.freeMb / 1024).toFixed(1)} GiB` : ''].filter(Boolean).join(' · ');
    const commands = document.getElementById('workerCommands');
    const stats = data.commandStats;
    commands.hidden = !stats;
    if (stats) {
      commands.querySelector('summary').textContent = `命令统计 · ${stats.active} 运行中 · ${stats.finished} 已结束`;
      const size = stats.bytes < 1024 ? `${stats.bytes} B` : stats.bytes < 1048576 ? `${(stats.bytes / 1024).toFixed(1)} KiB` : `${(stats.bytes / 1048576).toFixed(1)} MiB`;
      document.getElementById('workerCommandTotals').textContent = [
        `失败 ${stats.failed} · 超时 ${stats.timeouts} · 取消 ${stats.cancelled}`,
        `并发峰值 ${stats.peak} · 累计 ${(stats.durationMs / 1000).toFixed(1)} 秒`,
        `已读取输出 ${size} · 本次会话`
      ].join('\n');
    }
  }
  async function changeWorkerBudget(event) {
    changingWorkers = workerAuto.disabled = workerCount.disabled = true;
    let update = {};
    try {
      const cmd = event.target === workerAuto ? 'set_worker_auto:' + workerAuto.checked : 'set_worker_count:' + workerCount.value;
      const raw = await callNative('dispatchAction', cmd);
      const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!result?.ok) throw new Error(result?.error || '未能修改并发设置');
      update = result;
    } catch (err) {
      window.showToast?.(err.message, 'warning');
    } finally {
      changingWorkers = false;
      renderWorkerBudget({...cachedDashboardData, ...update});
      fetchState();
    }
  }
  workerCount.addEventListener('change', changeWorkerBudget);
  workerAuto.addEventListener('change', changeWorkerBudget);

  function updateWorkerButton(enabled) {
    autoWorkerActive = !!enabled;
    if (btnToggleWorker) {
      if (autoWorkerActive) {
        btnToggleWorker.textContent = "AI 托管: 运行中";
        btnToggleWorker.classList.add("btn-primary");
        btnToggleWorker.classList.remove("btn-outline");
      } else {
        btnToggleWorker.textContent = "AI 托管: OFF";
        btnToggleWorker.classList.remove("btn-primary");
        btnToggleWorker.classList.add("btn-outline");
      }
    }
  }

  // --- State Fetching & Rendering ---
  // An independent loopback page cannot receive the host WebView's broadcasts.
  // Delay once outside the queue, then read the cache without starting another scan.
  let documentRead, lastDocumentRead;
  function cancelDocumentRead() {
    if(documentRead)clearTimeout(documentRead.timer);
    documentRead=null;
  }
  function currentDocumentRead(job,data) {
    return documentRead===job && data && !document.hidden && job.epoch===dashboardEpoch &&
      job.task===activeTaskId && job.task===data.activeTaskId &&
      job.project===activeProjectId && job.project===data.activeProjectId &&
      job.root===data.activeProjectRoot && job.workspace===data.taskWorkspace &&
      job.workspace===window.ZanEditor?.workspaceRoot() &&
      job.session===currentActiveSessionId && job.session===data.activeSessionId;
  }
  function scheduleDocumentRead(data,epoch) {
    const id=data.taskDocumentPending;
    if(!Number.isSafeInteger(id) || id<=0 || data.taskSyncNotice || document.hidden || location.hostname!=='127.0.0.1' ||
       window.chrome?.webview || window.webkit?.messageHandlers?.zan || window.zanNative) {
      if(documentRead)cancelDocumentRead();
      return;
    }
    if(documentRead?.id===id && currentDocumentRead(documentRead,data))return;
    cancelDocumentRead();
    if(lastDocumentRead?.id===id && lastDocumentRead.project===data.activeProjectId &&
       lastDocumentRead.workspace===data.taskWorkspace)return;
    const job=documentRead={id,epoch,project:data.activeProjectId,root:data.activeProjectRoot,
      workspace:data.taskWorkspace,session:data.activeSessionId,task:data.activeTaskId};
    job.timer=setTimeout(()=>{
      if(documentRead!==job)return;
      // A newer request already covers this snapshot. Let its response decide.
      if(dashboardFlight || !currentDocumentRead(job,cachedDashboardData)){cancelDocumentRead();return;}
      lastDocumentRead=job;
      fetchState('poll',job);
    },180);
  }
  // Coalesce concurrent refreshes without dropping a session switch or a page request.
  function fetchState(mode='',followup=null) {
    if(!pendingRefresh || mode)pendingRefresh={mode,epoch:dashboardEpoch,followup};
    if(!dashboardFlight)dashboardFlight=drainDashboard();
    return dashboardFlight;
  }
  async function drainDashboard(){
    try{
      while(pendingRefresh){
        const {mode,epoch,followup}=pendingRefresh;
        pendingRefresh=null;
        if(epoch===dashboardEpoch)await readDashboard(mode,epoch,followup);
      }
    }finally{dashboardFlight=null;}
  }
  async function readDashboard(mode,epoch,followup){
    // Scheduling belongs to the explicitly started native daemon. A refresh only reads.
    if(epoch!==dashboardEpoch)return;
    const cursor=followup ? {mode,project:followup.project,session:followup.session,taskDocumentFollowup:followup.id}
      : {...transcript.cursor(mode),project:activeProjectId,session:currentActiveSessionId};
    const data=await callNative('getDashboardState',cursor);
    if(epoch!==dashboardEpoch)return;
    if(followup) {
      const current=currentDocumentRead(followup,data);
      if(documentRead===followup)cancelDocumentRead();
      if(!current || !data.taskSyncNotice || !Array.isArray(data.tasks))return;
      // Only the task views need the notice. Leave the composer and history untouched.
      const updated=taskDisplay(data);
      cachedDashboardData={...cachedDashboardData,taskDocumentPending:undefined,taskSyncNotice:data.taskSyncNotice,
        tasks:updated.tasks,activeTask:updated.activeTask,taskRecheck:data.taskRecheck,
        system:{...cachedDashboardData.system,...updated.system}};
      renderTaskProgress(data,updated,false);
      return;
    }
    if(!data || data.error || !Array.isArray(data.context?.entries)){
      historyView = renderedHistory = null;
      if(mode)window.showToast?.('读取消息失败，请重试','warning');
      return;
    }
    renderDashboard(data);
    if(data.taskDocumentPending || documentRead)scheduleDocumentRead(data,epoch);
    if(typeof renderLiveFlowBar==='function')renderLiveFlowBar(data.liveFlow,data.teamRoles,data.isTaskRunning);
  }

  async function fetchDiff(targetFile = "") {
    const ticket = ++diffTicket, project = activeProjectId;
    const res = await callNative("dispatchAction", "get_diff:" + targetFile);
    if (ticket !== diffTicket || project !== activeProjectId) return false;
    deferredDiff=res?.busy?{project,targetFile,ticket}:null;
    if (res?.busy && targetFile) showToast(res.agentActive ?
      '工程文件暂时被占用，稍后自动刷新差异' : '正在复测，结束后自动刷新差异','warning');
    if (res?.diff === undefined) return false;
    if ((res.projectId && res.projectId !== project) || (res.revision != null && res.revision !== draftRevision)) return false;
    renderDiff(res.diff, targetFile);
    return true;
  }

  window.focusDiffInspector = async function(filePath) {
    if (!filePath) return;
    if (sidebarRight?.classList.contains("collapsed")) toggleRightSidebar();
    document.querySelector('.inspector-tab[data-pane="diff"]')?.click();
    if (!await fetchDiff(filePath)) return false;
    const targetHeader = document.getElementById("diffCurrentFile");
    if (targetHeader) {
      targetHeader.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    return true;
  };

  function renderTaskProgress(snapshot,data,changedProject) {
    renderTracking(snapshot);
    renderTaskList(data.tasks || []);
    topologyMod.syncDashboardTopology(data, changedProject);
    renderActiveTask(data.activeTask, data.activeSession);
  }

  function renderDashboard(snapshot) {
    historyView = null;
    const data=taskDisplay(snapshot);
    const changedProject=activeProjectId!==data.activeProjectId;
    const becameBusy=(data.isTaskRunning&&!cachedDashboardData?.isTaskRunning)||
      (data.taskRecheck?.state==='running'&&cachedDashboardData?.taskRecheck?.state!=='running');
    cachedDashboardData = data;
    if(deferredDiff&&!window.taskRecheckRunning()) {
      const {project,targetFile,ticket}=deferredDiff;
      deferredDiff=null;
      if(project===data.activeProjectId&&ticket===diffTicket)fetchDiff(targetFile);
    }
    if (becameBusy) scheduleDashboard();
    if (data.activeTaskId != null) {
      activeTaskId = data.activeTaskId;
    }

    // 1. Projects Dropdown & Drawer
    if (data.projects) {
      cachedProjects = data.projects;
      if (activeProjectId && activeProjectId!==data.activeProjectId) window.ZanLocalAgent?.reset();
      activeProjectId = data.activeProjectId;
      if (projectSelect) {
        projectSelect.innerHTML = "";
        data.projects.forEach(p => {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.name + " [" + p.rootPath + "]";
          if (p.id === data.activeProjectId) {
            opt.selected = true;
          }
          projectSelect.appendChild(opt);
        });
      }
      const headerProjectSelect = document.getElementById("headerProjectSelect");
      if (headerProjectSelect) {
        headerProjectSelect.innerHTML = "";
        data.projects.forEach(p => {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.name;
          opt.title = p.name + " [" + p.rootPath + "]";
          if (p.id === data.activeProjectId) {
            opt.selected = true;
          }
          headerProjectSelect.appendChild(opt);
        });
      }
      const curProj = data.projects.find(p => p.id === data.activeProjectId) || data.projects[0];
      if (currentProjectBadge && curProj) {
        currentProjectBadge.textContent = curProj.name;
        currentProjectBadge.title = curProj.name + " (" + curProj.rootPath + ")";
      }
      if (projectCountTag) {
        projectCountTag.textContent = data.projects.length;
      }
      renderProjectDrawerList();
    }

    // 2. Header Meta & Workspace Sync
    if (topProjRoot) topProjRoot.textContent = data.activeProjectRoot || "-";
    if (projectDrawerTrigger) projectDrawerTrigger.title = [data.activeProjectRoot, '切换工程、新建或挂载目录'].filter(Boolean).join('\n');
    if (topIoSaved) topIoSaved.textContent = data.vfs?.diskIoSaved || "0 MB";
    if (data.activeProjectRoot) {
      const normRoot = data.activeProjectRoot.replace(/\\/g, "/");
      const previous=lastActiveProjectRoot;
      lastActiveProjectRoot = normRoot;
      if (previous && previous.toLowerCase() !== normRoot.toLowerCase()) {
        if (window.ZanEditor && typeof window.ZanEditor.onWorkspaceChanged === "function") {
          window.ZanEditor.onWorkspaceChanged(normRoot);
        }
        else fetchProjectFiles();
      }
    }

    renderTaskProgress(snapshot,data,changedProject);
    if (!changingWorkers) renderWorkerBudget(data);
    if (data.autoWorkerEnabled !== undefined) {
      updateWorkerButton(data.autoWorkerEnabled);
    }

    // 5. Render Fluid Conversational Session Stream
    updateHistoryPanel(data);
    tokenUsageBadge.textContent='Tokens: '+(data.context?.tokensUsed || 0);
    // A page can be ignored by the transcript if its cursor no longer matches.
    // Never use such a page to authorize clearing the conversation.
    const {historyVersion, total, mode, offset, entries} = data.context;
    const boundary = transcript.cursor(mode).boundary;
    renderedHistory = null;
    transcript.render(data.context);
    if (typeof historyVersion === 'string' && historyVersion.trim() &&
        historyVersion === transcript.cursor().historyVersion && Number.isSafeInteger(total) && total <= 2147483647 &&
        Number.isSafeInteger(offset) && offset >= 0 && offset + entries.length <= total &&
        (!mode || mode === 'latest' || boundary === (mode === 'older' ? offset + entries.length : offset))) {
      renderedHistory = {historyVersion, total};
    }

    // 6. Render VFS Changes Inspector
    renderVfsPanel(data.vfs);
    updateTaskControls();

    // 7. Render Console Logs
    renderKernelLogs(data.logs || []);

    // 8. Render Sessions List
    renderSessionsList(data);
    historyView = {projectId:data.activeProjectId, sessionId:data.activeSessionId, generation:scopeGeneration,
      history:renderedHistory, title:data.activeSession?.title, storedBytes:data.activeSession?.storedBytes};
  }

  let cachedTasks = [];
  let taskSearchQuery = "";
  let cachedSessions = [];
  let sessionSearchQuery = "";
  let historyScope = "";
  let historyView = null, historyFlight = null;
  let reviewedQuote = null, quoteScope = '';
  const pauseQuestion = '请根据暂停现场分析可能的原因，指出还需要验证什么，并建议下一步断点或监视表达式。';
  function returnToDebug() {
    switchMainMode('editor');
    window.ZanEditor?.revealPause();
  }
  window.refreshPauseAttachment = () => {
    if (!stagedPause) return;
    const valid = window.ZanEditor?.pauseCurrent(stagedPause.snapshot);
    document.getElementById('pauseAttachmentTitle').textContent = valid ? '仅本次只读分析 · 不运行工具' : '现场已过期，请重新选择或移除';
    document.getElementById('pauseAttachmentText').textContent = valid ? stagedPause.snapshot.preview : '';
  };
  window.stagePauseAttachment = snapshot => {
    if (!snapshot && stagedPause?.prefilled && taskMessageInput.value === pauseQuestion) {
      taskMessageInput.value = '';
      taskMessageInput.dispatchEvent(new Event('input'));
    }
    stagedPause = snapshot ? {snapshot,scope:historyScope,prefilled:stagedPause?.prefilled} : null;
    document.getElementById('pauseAttachment').hidden = !snapshot;
    document.getElementById('pauseAttachmentText').textContent = '';
    if (!snapshot) return;
    window.refreshPauseAttachment();
    switchMainMode('workbench');
    if (!taskMessageInput.value.trim()) {
      stagedPause.prefilled = true;
      taskMessageInput.value = pauseQuestion;
      taskMessageInput.dispatchEvent(new Event('input'));
      taskMessageInput.select();
    }
    taskMessageInput.focus();
  };
  document.getElementById('removePause').onclick = () => { window.stagePauseAttachment(null); taskMessageInput.focus(); };
  document.getElementById('backToPause').onclick = returnToDebug;
  const historySize = (n=0) => n < 1024 ? `${n} B` : n < 1048576 ? `${+(n/1024).toFixed(1)} KiB` : `${+(n/1048576).toFixed(2)} MiB`;
  function useQuote(entry) {
    reviewedQuote = entry;
    quoteScope = entry ? historyScope : '';
    document.getElementById('historyQuote').hidden = !entry;
    document.getElementById('historyQuoteText').textContent = entry?.content || '';
    document.getElementById('historyQuoteTitle').textContent = entry ? `仅本次引用 · ${new Date(entry.timestampMs).toLocaleString()}` : '';
    if (entry) taskMessageInput.focus();
  }
  document.getElementById('cancelQuote').onclick = () => useQuote(null);
  document.getElementById('btnHistoryPanel').onclick = () => switchSidebarTab('sessions');
  function updateHistoryPanel(data) {
    const s = data.activeSession;
    const scope = `${data.activeProjectId}|${data.activeSessionId}`;
    if (scope !== historyScope) {
      const pending = historyBusy() ? historyFlight : null;
      ++scopeGeneration;
      // A poll may observe the automatic replacement of a deleted session before
      // its RPC returns. Keep unsent material visible, but never send it across scopes.
      const previous = currentActiveSessionId;
      const sameProject = historyScope === `${data.activeProjectId}|${previous}`;
      const removed = data.sessions?.length && !data.sessions.some(item => item.id === previous);
      const keep = sameProject && (removed || (pending?.temporary && s?.temporary && !pending.unchanged()));
      // A selected skill and its preview are always local to the old scope.
      composerMenu.reset();
      window.ZanLocalAgent?.resetContext();
      if (!keep) {
        if (historyScope) clearAttachments();
        window.stagePauseAttachment(null);
        useQuote(null);
      } else if (reviewedQuote || stagedAttachments.length || stagedPause) {
        showToast('会话已切换，原引用或附件已保留，请移除后重新选择', 'warning');
      }
      transcript.reset();
      historyScope = scope;
    }
    currentActiveSessionId = data.activeSessionId;
    if (!s) return;
    document.getElementById('historyUsage').textContent = `${historySize(data.historyBytes)} / ${historySize(data.historyBudget)}`;
    const meter = document.getElementById('historyMeter');
    meter.max = data.historyBudget || 1;
    meter.value = data.historyBytes || 0;
    document.getElementById('historyCurrent').textContent = s.temporary ? '当前会话仅保存在内存中' : `当前会话 ${historySize(s.storedBytes)} / ${historySize(data.sessionBudget)}`;
    const notice = document.getElementById('chatStorageNotice');
    notice.textContent = [s.temporary ? '临时会话 · 对话不落盘，工具操作与使用统计仍按工程设置执行' : '',
      s.storageNotice].filter(Boolean).join('。');
    notice.hidden = !notice.textContent;
    notice.classList.toggle('warning', !!s.storageNotice);
  }

  function historyBusy() {
    return historyFlight?.generation === scopeGeneration && historyFlight.scope === historyScope;
  }

  // Only bound the UI wait. Neither cancel nor retry a possibly committed write.
  async function waitHistory(request, phase, limit = 15000) {
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve({ok:false, unknown:true, error:`${phase}超时，结果未知`}), limit);
    });
    try { return await Promise.race([request, timeout]); }
    catch (err) { return {ok:false, unknown:true, error:err?.message || `${phase}异常`}; }
    finally { clearTimeout(timer); }
  }

  async function refreshHistory(mode, failure = '') {
    const generation = scopeGeneration;
    if (failure) {
      historyView = null;
      showToast(`${failure}。正在刷新会话，请核对后再操作`, 'warning');
    }
    const result = await waitHistory(fetchState(mode), '刷新会话');
    if (generation === scopeGeneration && (!historyView || result?.error)) {
      showToast([failure, result?.error || '刷新会话失败', '请手动刷新核对'].filter(Boolean).join('。'), 'warning');
      return false;
    }
    return !failure && !result?.error;
  }

  async function manageHistory(action, target, button) {
    if (historyBusy() || discardFlight) return;
    const view = historyView;
    const deleting = action === 'delete_session', clearing = action === 'clear_history';
    const temporary = action === 'temporary_session';
    const valid = value => typeof value === 'string' && value.trim().length > 0;
    function canConfirm() {
      if (switchingScope || selectingSession) {
        showToast('正在切换工程或会话，请稍后再确认', 'warning');
        return false;
      }
      if (!currentDraftScope(view) || view !== historyView || !valid(view.projectId) || !valid(view.sessionId) ||
          (clearing && (!view.history || view.history !== renderedHistory)) ||
          (deleting && (!button?.isConnected || !sessionListContainer.contains(button) ||
            !valid(target.id) || !valid(target.deleteVersion) || !cachedSessions.some(item =>
              item.id === target.id && item.deleteVersion === target.deleteVersion)))) {
        refreshHistory(transcript.cursor().mode, '工程、会话或记录版本未同步，请刷新后重新确认');
        return false;
      }
      if (draftBusy() || attachmentReader || btnSendTaskMsg.disabled || cachedDashboardData.isTaskRunning || window.taskRecheckRunning()) {
        showToast('请等待发送或任务结束后再操作会话', 'warning');
        return false;
      }
      return true;
    }
    if (!canConfirm()) return;
    const {projectId, sessionId, history} = view;
    const payload = deleting ? JSON.stringify({projectId, sessionId:target.id, deleteVersion:target.deleteVersion})
      : clearing ? JSON.stringify({projectId, sessionId, historyVersion:history.historyVersion, total:history.total})
      : historyScope;
    const question = deleting ? `永久删除会话「${target.title}」和 ${historySize(target.storedBytes)} 记录？`
      : clearing ? `清空「${view.title}」的全部对话和摘要？将释放 ${historySize(view.storedBytes)}。代码、任务和使用统计都会保留。此操作无法撤销。` : '';
    const revision = composerRevision, text = taskMessageInput.value, quote = reviewedQuote, pause = stagedPause;
    const files = stagedAttachments.slice(), skill = composerMenu.selected(), focus = document.activeElement;
    const unchanged = () => revision === composerRevision && text === taskMessageInput.value && quote === reviewedQuote &&
      pause === stagedPause && skill === composerMenu.selected() && files.length === stagedAttachments.length &&
      files.every((file, i) => file === stagedAttachments[i]);
    const flight = historyFlight = {temporary, scope:historyScope, generation:scopeGeneration, unchanged};
    try {
      if (question && (!confirm(question) || !canConfirm())) return;
      if (!unchanged()) return showToast('输入已变化，请核对后重新确认', 'warning');
      const result = await waitHistory(callNative('dispatchAction', `${action}:${payload}`), '等待会话操作回执');
      if (historyFlight !== flight || !currentDraftScope(view)) return;
      const failed = result?.ok !== true || result.error || result.busy;
      const detail = result?.error || (result?.busy ? '任务正在执行' : '未收到成功回执');
      const before = historyView;
      const mode = failed || deleting ? transcript.cursor().mode : 'latest';
      if (!await refreshHistory(mode, failed ? `会话操作未确认，${detail}` : '')) return;
      if (historyFlight !== flight || !currentDraftScope(historyView) || historyView.projectId !== projectId) return;
      const active = cachedDashboardData.activeSession;
      const moved = active.id !== sessionId;
      if (scopeGeneration !== view.generation + Number(moved) || !unchanged()) return;
      const unverified = () => showToast('已收到成功回执，但无法核对最新会话，请刷新检查', 'warning');
      if (historyView === before) return unverified();
      if (deleting) {
        if (moved !== (target.id === sessionId) || !cachedSessions.length || cachedSessions.some(item => item.id === target.id))
          unverified();
        return;
      }
      if (temporary) {
        if (!moved || active.temporary !== true) return unverified();
        if (document.activeElement === focus && document.hasFocus()) {
          switchMainMode('workbench');
          taskMessageInput.focus({preventScroll:true});
        }
        return;
      }
      if (moved) return;
      if (!renderedHistory || renderedHistory.historyVersion === history?.historyVersion) return unverified();
      // An empty transcript may still have the initial system message.
      const entries = cachedDashboardData.context.entries;
      if (clearing && (active.messageCount !== 0 || active.storedBytes !== 0 || renderedHistory.total !== entries.length ||
          entries.length > 1 || (entries.length && entries[0].role !== 'system'))) return unverified();
      if (quote) useQuote(null);
      showToast(clearing ? '当前会话记录已清空' : '后续请求将忽略上文，记录仍可查看', 'info');
    } finally {
      if (historyFlight === flight) historyFlight = null;
    }
  }
  for (const [id, action] of [['btnTemporary','temporary_session'], ['btnForget','forget_history'], ['btnClearHistory','clear_history']]) {
    const button = document.getElementById(id);
    button.addEventListener('mousedown', keepComposerFocus);
    button.onclick = () => manageHistory(action);
  }

  const taskSearchInput = document.getElementById("taskSearchInput");
  if (taskSearchInput) {
    taskSearchInput.addEventListener("input", () => {
      taskSearchQuery = taskSearchInput.value.trim().toLowerCase();
      renderTaskList(cachedTasks);
    });
  }

  const sessionSearchInput = document.getElementById("sessionSearchInput");
  if (sessionSearchInput) {
    sessionSearchInput.addEventListener("input", () => {
      sessionSearchQuery = sessionSearchInput.value.trim().toLowerCase();
      renderSessionsList({ sessions: cachedSessions, activeSessionId: currentActiveSessionId });
    });
  }

  if (btnNewSession) {
    btnNewSession.addEventListener("click", async () => {
      const title = prompt("请输入新会话主题（支持工程探索、架构咨询或自由讨论）：", "新探索会话");
      if (title !== null && title.trim().length > 0) {
        await callNative("dispatchAction", "create_session:" + title.trim() + "|0");
        await fetchState();
        switchSidebarTab("sessions");
      }
    });
  }

  function formatTaskPriority(pri) {
    if (typeof pri === "number") return "P" + pri;
    if (!pri) return "P1";
    const str = String(pri).trim().toUpperCase();
    return str.startsWith("P") ? str : ("P" + str);
  }

  function formatTaskState(state) {
    if (typeof state === "number") return topologyMod.taskStates[state] || "UNKNOWN";
    return String(state || 'UNKNOWN').trim().toUpperCase();
  }

  let taskCardSignature='';
  function renderTaskList(tasks) {
    cachedTasks = tasks || [];
    const signature=JSON.stringify([activeProjectId,activeTaskId,currentFilter,taskSearchQuery,cachedTasks.map(t=>[t.numericId,t.updatedAtMs,t.reviewVersion,t.review,t.state,t.phase,t.coverage,t.assignedWorker,t.title])]);
    if (signature===taskCardSignature) return;
    taskCardSignature=signature;
    taskListContainer.innerHTML = "";

    const filtered = cachedTasks.filter(t => {
      const pText = formatTaskPriority(t.priority).toLowerCase();
      if (currentFilter !== "all" && pText !== currentFilter.toLowerCase() && t.priority !== currentFilter) return false;
      if (taskSearchQuery) {
        const text = ((t.review?"待复核 "+t.review+" ":"") + t.id + " " + t.title + " " + (t.requirements || "") + " " + (t.writeFiles || "") + " " + t.probeCommand + " " + formatTaskState(t.state)).toLowerCase();
        if (!text.includes(taskSearchQuery)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      taskListContainer.innerHTML = '<div style="padding: 16px; color: var(--text-muted); text-align: center; font-size: 11px;">' +
        (cachedTasks.length ? '无匹配的任务，请调整筛选或搜索条件' : '暂无任务。点击“+ 任务”创建第一项，或直接开始写代码。') + '</div>';
      return;
    }

    filtered.forEach(t => {
      const card = document.createElement("div");
      card.className = "task-card" + (t.numericId === activeTaskId ? " active" : "");

      const priText = formatTaskPriority(t.priority);
      const priClass = "pri-" + priText.toLowerCase();
      const stateText = t.review ? "待复核" : formatTaskState(t.state);
      const statusClass = "status-" + stateText;

      let stepsDotsHtml = "";
      if (t.steps && t.steps.length > 0) {
        stepsDotsHtml = '<div class="task-steps-bar">';
        t.steps.forEach(s => {
          stepsDotsHtml += `<div class="task-step-dot ${s.status || 'pending'}" title="${escapeHtml(s.title)} (${s.status})"></div>`;
        });
        stepsDotsHtml += '</div>';
      } else {
        const p = t.progress || 0;
        stepsDotsHtml = `
          <div class="task-steps-bar">
            <div class="task-step-dot ${p >= 25 ? 'completed' : (stateText === 'RUNNING' ? 'in_progress' : 'pending')}" title="契约分析"></div>
            <div class="task-step-dot ${p >= 50 ? 'completed' : 'pending'}" title="门禁验证"></div>
            <div class="task-step-dot ${p >= 75 ? 'completed' : 'pending'}" title="内存置换"></div>
            <div class="task-step-dot ${stateText === 'COMPLETED' ? 'completed' : (stateText === 'FAILED' ? 'failed' : 'pending')}" title="客观裁决"></div>
          </div>
        `;
      }

      card.innerHTML = `
        <div class="task-card-header">
          <span class="task-seq">${escapeHtml(t.id || ('#T-' + t.numericId))}</span>
          <span class="priority-badge ${priClass}">${priText}</span>
        </div>
        <div class="task-card-title" title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</div>
        ${t.review?`<div class="task-review">${escapeHtml(t.review)} · 展开项目进度核对</div>`:stepsDotsHtml}
        ${t.state==='RUNNING'?`<div class="task-phase">W${t.assignedWorker} · ${escapeHtml(t.phase||'准备中')}${t.coverage?' · 已改 '+escapeHtml(t.coverage):''}</div>`:''}
        <div class="task-card-footer">
          <span class="task-probe-snippet" title="${escapeHtml(t.probeCommand || '-')}">${escapeHtml(t.probeCommand || '-')}</span>
          <div style="display:inline-flex;align-items:center;gap:4px;">
            ${stateText === 'FAILED' ? `<button class="btn-xs btn-outline btn-retry-task" data-tid="${t.numericId}" title="清除熔断状态并重新排入 DAG" style="padding:1px 6px;font-size:10px;">↻ 重试</button>` : ''}
            <span class="task-status-pill ${statusClass}">${stateText}</span>
          </div>
        </div>
      `;

      const retryBtn = card.querySelector(".btn-retry-task");
      if (retryBtn) {
        retryBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await callNative("dispatchAction", "retry_task:" + t.numericId);
          fetchState();
        });
      }

      card.addEventListener("click", async () => {
        activeTaskId = t.numericId;
        await callNative("dispatchAction", "select_task:" + t.numericId);
        fetchState();
        fetchDiff();
      });

      taskListContainer.appendChild(card);
    });
  }

  let currentActiveSessionId = "", selectingSession="";

  function formatSessionTime(epochMs) {
    if (!epochMs) return "刚刚";
    const diffSec = Math.floor((Date.now() - epochMs) / 1000);
    if (diffSec < 60) return "刚刚";
    if (diffSec < 3600) return Math.floor(diffSec / 60) + "分钟前";
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + "小时前";
    const d = new Date(epochMs);
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + d.getHours().toString().padStart(2, "0") + ":" + d.getMinutes().toString().padStart(2, "0");
  }

  function renderSessionsList(data) {
    if (!sessionListContainer) return;
    const sessions = data.sessions || [];
    cachedSessions = sessions;
    if (data.activeSessionId) {
      currentActiveSessionId = data.activeSessionId;
    }
    sessionListContainer.innerHTML = "";

    const filtered = sessions.filter(s => {
      if (!sessionSearchQuery) return true;
      const text = (`${s.id} ${s.title} ${s.summary || ""}`).toLowerCase();
      return text.includes(sessionSearchQuery);
    });

    if (filtered.length === 0) {
      sessionListContainer.innerHTML = '<div style="padding: 24px 16px; color: var(--text-muted); text-align: center; font-size: 11px;">无匹配的会话记录<br><span style="font-size: 10px; opacity: 0.7;">点击上方「+ 新会话」开启全新探索</span></div>';
      return;
    }

    filtered.forEach(s => {
      const isActive = (s.id === currentActiveSessionId);
      const card = document.createElement("div");
      card.className = "session-card" + (isActive ? " active" : "");
      card.dataset.sessionId = s.id;

      const timeStr = formatSessionTime(s.updatedAt || s.createdAt);
      const snippet = s.summary && s.summary.length > 0
        ? escapeHtml(s.summary)
        : s.temporary ? '仅保留在当前工作区的内存中' : '暂无提问';
      const tokenStr = s.temporary ? '临时' : historySize(s.storedBytes);
      const msgCount = s.messageCount || 0;

      const scopeTag = s.taskId > 0
        ? `<span class="session-tag task-bound" title="该会话绑定攻坚任务 #${s.taskId}">任务 #${s.taskId}</span>`
        : `<span class="session-tag free-bound" title="该会话为独立自由探索，不绑定门禁">自由探索</span>`;

      card.innerHTML = `
        <div class="session-card-header">
          <div class="session-title-wrap">
            <span class="session-status-dot ${isActive ? 'live' : ''}"></span>
            <span class="session-card-title font-mono" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
          </div>
          <div class="session-header-actions">
            <span class="session-time-text">${timeStr}</span>
            <button class="btn-fork-session" title="分叉此会话创建新分支 (COW 快照隔离)" data-id="${s.id}" aria-label="分叉此会话创建新分支 (COW 快照隔离)" data-wb-icon="git-branch"></button>
            <button class="btn-delete-session" title="归档/删除此会话" data-id="${s.id}">✕</button>
          </div>
        </div>
        <div class="session-card-snippet">${snippet}</div>
        <div class="session-card-footer">
          <div class="session-tags-wrap">${scopeTag}</div>
          <div class="session-meta-pills">
            <span class="session-pill">${msgCount} 条</span>
            <span class="session-pill font-mono">${tokenStr}</span>
          </div>
        </div>
      `;

      // 点击切入会话：切入工作台查看消息，停留在“会话历史”侧边栏，绝不跳去任务清单！
      card.addEventListener('mousedown', keepComposerFocus);
      card.addEventListener("click", async (e) => {
        if (e.target.closest(".btn-delete-session") || e.target.closest(".btn-fork-session")) return;
        switchMainMode("workbench");
        if (s.id !== (selectingSession || currentActiveSessionId)) {
          selectingSession=s.id;
          const epoch=++dashboardEpoch;
          const result=await callNative('dispatchAction','select_session:'+s.id);
          if(epoch!==dashboardEpoch)return;
          const failure = result?.ok === true && !result.error && !result.busy ? '' :
            `会话切换失败，${result?.error || (result?.busy ? '任务正在执行' : '未收到成功回执')}`;
          try {await refreshHistory('latest', failure);}
          finally {if(epoch===dashboardEpoch)selectingSession='';}
        }
      });

      const btnFork = card.querySelector(".btn-fork-session");
      if (btnFork) {
        btnFork.addEventListener("click", async (e) => {
          e.stopPropagation();
          const forkTitle = prompt(`请输入分叉会话的新名称:`, `${s.title} (分支)`);
          if (forkTitle) {
            await callNative("dispatchAction", `fork_session:${forkTitle.trim()}`);
            fetchState();
          }
        });
      }

      const btnDel = card.querySelector(".btn-delete-session");
      if (btnDel) {
        const {id, title, storedBytes, deleteVersion} = s;
        btnDel.addEventListener('click', e => {
          e.stopPropagation();
          return manageHistory('delete_session', {id, title, storedBytes, deleteVersion}, btnDel);
        });
      }

      sessionListContainer.appendChild(card);
    });
  }

  const renderTaskImpact = window.ZanTaskImpact.create(document.getElementById("taskRequirements"), openCodePreview);
  function renderActiveTask(task, session) {
    renderTaskImpact(task, session, activeProjectId);
    const activeTaskProbeBadge = document.getElementById("activeTaskProbeBadge");
    btnFinalizeTask.style.display = task && session?.taskId === task.numericId && !task.review &&
      formatTaskState(task.state) !== 'COMPLETED' ? 'flex' : 'none';

    if (session && session.taskId === 0) {
      activeTaskIdTag.textContent = "#FREE";
      activeTaskIdTag.style.background = "rgba(188, 140, 255, 0.2)";
      activeTaskIdTag.style.color = "var(--purple)";
      activeTaskIdTag.style.borderColor = "rgba(188, 140, 255, 0.4)";
      activeTaskTitle.textContent = session.title;
      activeTaskTitle.title = session.title;
      if (activeTaskProbeCmd) activeTaskProbeCmd.textContent = "";
      if (activeTaskProbeBadge) {
        activeTaskProbeBadge.style.display = "inline-flex";
        activeTaskProbeBadge.className = "meta-chip badge-purple";
        activeTaskProbeBadge.textContent = "自由探索模式";
        activeTaskProbeBadge.title = "自由交互会话，不受单一任务测试约束";
      }
      if (btnRunProbe) btnRunProbe.style.display = "none";
      activeTaskPriBadge.className = "meta-chip";
      activeTaskPriBadge.textContent = "FREE";
      activeTaskStateBadge.className = "meta-chip badge-blue";
      activeTaskStateBadge.textContent = "CHAT";
      const stepper = document.getElementById("sessionStepperBar");
      if (stepper) stepper.innerHTML = '<div style="font-size: 11px; color: var(--text-muted); padding: 4px 8px;">当前处于自由交互会话，可随时提问或探讨工程架构。</div>';
      return;
    }

    if (!task) {
      activeTaskIdTag.textContent = "#T-00";
      activeTaskTitle.textContent = "未选择任务";
      activeTaskTitle.title = "未选择任务";
      if (activeTaskProbeCmd) activeTaskProbeCmd.textContent = "";
      if (activeTaskProbeBadge) activeTaskProbeBadge.style.display = "none";
      if (btnRunProbe) btnRunProbe.style.display = "none";
      const stepper = document.getElementById("sessionStepperBar");
      if (stepper) stepper.innerHTML = "";
      return;
    }

    activeTaskIdTag.style.background = "";
    activeTaskIdTag.style.color = "";
    activeTaskIdTag.style.borderColor = "";
    activeTaskIdTag.textContent = task.id;
    activeTaskTitle.textContent = task.title;
    activeTaskTitle.title = task.title;

    if (activeTaskProbeCmd) activeTaskProbeCmd.textContent = task.probeCommand || "";
    if (activeTaskProbeBadge) {
      if (task.probeCommand && task.probeCommand.trim().length > 0 && task.probeCommand !== "-") {
        activeTaskProbeBadge.style.display = "inline-flex";
        activeTaskProbeBadge.className = "meta-chip probe-chip";
        activeTaskProbeBadge.textContent = "验收命令";
        activeTaskProbeBadge.title = "关联自动化测试命令:\n" + task.probeCommand;
        if (btnRunProbe) {
          btnRunProbe.style.display = "inline-flex";
          btnRunProbe.title = "暂存全部 Agent 草稿进行测试，不提交、不改变任务状态\n" + task.probeCommand;
        }
      } else {
        activeTaskProbeBadge.style.display = "none";
        if (btnRunProbe) btnRunProbe.style.display = "none";
      }
    }

    const priText = formatTaskPriority(task.priority);
    activeTaskPriBadge.className = "meta-chip priority-badge pri-" + priText.toLowerCase();
    activeTaskPriBadge.textContent = priText;

    const stateText = formatTaskState(task.state);
    activeTaskStateBadge.className = "meta-chip task-status-pill status-" + stateText;
    activeTaskStateBadge.textContent = task.review?'待复核':task.phase||stateText;
    if (task.review) {
      activeTaskStateBadge.className='meta-chip task-review';
      const stepper=document.getElementById('sessionStepperBar');
      if (stepper) stepper.textContent=task.review+' · 请在任务清单展开项目进度，核对现有实现和文档';
      return;
    }

    renderStepperBar(task);
  }

  function renderStepperBar(task) {
    const stepper = document.getElementById("sessionStepperBar");
    if (!stepper) return;

    let steps = task.steps;
    if (!steps?.length) {stepper.replaceChildren();return;}
    if (task.assignedWorker && task.state==='RUNNING') steps=[...steps].sort((a,b)=>[1,3,2,4].indexOf(a.stepId)-[1,3,2,4].indexOf(b.stepId));

    let html = "";
    steps.forEach((step, idx) => {
      const isCompleted = step.status === "completed";
      const isInProgress = step.status === "in_progress";
      const isFailed = step.status === "failed";
      const isBlocked = step.status === "blocked";
      const statusClass = "step-status-" + (step.status || "pending");

      const icon = isCompleted ? "✓" : (isFailed ? "✕" : (isInProgress ? "●" : (idx + 1)));

      html += `
        <div class="step-node-item ${step.status || 'pending'} ${isInProgress ? 'active' : ''}" data-step-id="${step.stepId}" title="${escapeHtml(step.summary||step.title)}">
          <div class="step-node-num">${icon}</div>
          <div class="step-node-info">
            <div class="step-node-title">${escapeHtml(step.title)}</div>
            <div class="step-node-meta">
              <span class="step-status-tag ${statusClass}">${step.status || 'pending'}</span>
              ${step.targetFile ? `<span class="font-mono text-muted">${escapeHtml(step.targetFile)}</span>` : ''}
            </div>
          </div>
        </div>
      `;

      if (idx < steps.length - 1) {
        html += `<span class="step-connector-arrow" data-wb-icon="arrow-right" aria-hidden="true"></span>`;
      }
    });

    stepper.innerHTML = html;
    if (task.state==='RUNNING' || task.state==='COMPLETED') return;

    stepper.querySelectorAll(".step-node-item").forEach((node, index) => {
      node.addEventListener("mousedown", keepComposerFocus);
      node.addEventListener("click", () => {
        if (!node.isConnected || task.numericId !== activeTaskId) return;
        return runDraftAction('step', {step:steps[index]});
      });
    });
  }

  // Global code copy helper
  renderersMod = window.ZanAppRenderers.init({
    fetchDiff: (...a) => fetchDiff(...a),
    kernelLogsList,
    unifiedDiffCode
  });
  const transcript=window.ZanTranscript.create(contextMessagesList,document.getElementById('chatLatest'),buildTurnElement,fetchState);

  function buildTurnElement(e) {
    const turnEl = document.createElement("div");
    turnEl.className = "turn-message turn-" + e.role;

    let timeStr = e.timestamp || (e.timestampMs ? new Date(e.timestampMs).toLocaleTimeString() : "");
    let msgText = e.content !== undefined ? e.content : (e.message || "");
    let toolSnippet = e.toolName || e.codeDiff || "";

    if (e.role === "user") {
      turnEl.innerHTML = `
        <div class="turn-author" style="justify-content: flex-end;">
          <span>${timeStr}</span>
          <strong>User</strong>
        </div>
        <div class="user-bubble">
          <div>${escapeHtml(msgText)}</div>
        </div>
      `;
      if(e.attachmentName && e.attachmentData){
        const box=document.createElement('div');
        if(e.attachmentType==='image'){
          box.className='attachment-view-img';
          const img=document.createElement('img');
          img.alt=e.attachmentName;img.title='点击查看原图';img.loading='lazy';img.decoding='async';
          img.src=e.attachmentData;img.onclick=()=>window.open(img.src);box.append(img);
        }else{
          box.className='attachment-view-file';
          const label=document.createElement('div'),text=document.createElement('pre');
          label.className='file-header-label';label.textContent='文件附件: '+e.attachmentName;
          text.textContent=e.attachmentData;box.append(label,text);
        }
        turnEl.querySelector('.user-bubble').append(box);
      }
    } else if (e.role === "agent" || e.role === "assistant") {
      const { thought, content } = parseThoughtAndContent(msgText);
      const suggestion = e.toolName==='pause_analysis' && !e.archived && e.pauseRef &&
        window.ZanEditor?.breakpointSuggestion(e.pauseRef,content);
      let thoughtHtml = "";
      if (thought) {
        thoughtHtml = `
          <details class="thought-container">
            <summary class="thought-summary">
              <div class="thought-title-group">
                <span class="thought-icon-dot"></span>
                <span>深度思考规划 (点击展开)</span>
              </div>
              <span class="thought-badge">思考完成</span>
            </summary>
            <div class="thought-body">${escapeHtml(thought)}</div>
          </details>
        `;
      }

      let contentHtml = "";
      if (content) {
        contentHtml = `<div class="agent-response-content">${formatMarkdown(content)}</div>`;
      } else if (!thought) {
        contentHtml = `<div class="agent-response-content">${formatMarkdown(msgText)}</div>`;
      }

      turnEl.innerHTML = `
        <div class="turn-author">
          <strong>Zan Agent</strong>
          <span>${timeStr}</span>
        </div>
        <div class="agent-container">
          ${thoughtHtml}
          ${contentHtml}
        </div>
      `;
      if (suggestion) turnEl.querySelector('.agent-container').append(suggestion);
    } else if (e.role === "tool") {
      if (e.archived) turnEl.textContent = `工具 · ${e.toolName || '未知'}`;
      else turnEl.innerHTML = renderToolCard(e);
    } else if (e.role === "system") {
      turnEl.innerHTML = `
        <div class="gate-result-card gate-card-success">
          <strong>系统通知:</strong>
          <div>${escapeHtml(msgText)}</div>
          ${toolSnippet ? `<code class="font-mono">${escapeHtml(toolSnippet)}</code>` : ""}
        </div>
      `;
    } else if (e.role === "error") {
      turnEl.innerHTML = `
        <div class="gate-result-card gate-card-fail">
          <strong>${e.toolName==='pause_analysis'?'暂停分析未完成':e.toolName==='llm_error'||e.toolName==='llm_exception'?'模型请求未完成':'自动化测试未通过 (已安全回滚修改)'}</strong>
          <div>${escapeHtml(msgText)}</div>
          ${toolSnippet ? `<code class="font-mono">${escapeHtml(toolSnippet)}</code>` : ""}
        </div>
      `;
    }
    if (e.toolName === 'pause_analysis' && !e.archived && e.role !== 'user') {
      const back = document.createElement('button');
      back.className = 'btn btn-xs btn-outline return-to-debug';
      back.textContent = '返回当前调试位置';
      back.onclick = returnToDebug;
      const author = turnEl.querySelector('.turn-author');
      if (author) author.append(' · 暂停现场只读分析 ', back);
      else turnEl.append(back);
    }
    if (e.archived && e.role !== 'system') {
      const label = document.createElement('div');
      label.className = 'archived-label';
      label.textContent = '历史记录 · 默认不发送';
      if (e.role === 'user' && e.timestampMs > 0 && !e.toolName && !e.attachmentData && e.content?.length && new TextEncoder().encode(e.content).length <= 1200 && !/^(\/|【人类授权)/.test(e.content)) {
        const button = document.createElement('button');
        button.className = 'btn btn-xs btn-outline';
        button.textContent = '引用原话';
        button.onclick = () => useQuote(e);
        label.appendChild(button);
      }
      turnEl.prepend(label);
    }
    return turnEl;
  }

  function currentDraftScope(view) {
    return view && !switchingScope && !selectingSession && view.generation === scopeGeneration &&
      view.projectId && view.projectId === activeProjectId && view.projectId === cachedDashboardData?.activeProjectId &&
      view.sessionId && view.sessionId === currentActiveSessionId && view.sessionId === cachedDashboardData?.activeSessionId &&
      view.sessionId === cachedDashboardData.activeSession?.id;
  }

  function currentDraftView(view) {
    const vfs = cachedDashboardData?.vfs;
    return currentDraftScope(view) && view === draftView && Number.isSafeInteger(view.revision) &&
      view.revision >= 0 && view.revision <= 2147483647 && view.revision === vfs?.revision && Array.isArray(vfs.dirtyFiles) &&
      vfs.dirtyCount === vfs.dirtyFiles.length;
  }

  function keepComposerFocus(event) {
    if (document.activeElement === taskMessageInput && event.button === 0) event.preventDefault();
  }

  // Capture the displayed list and transcript together, before the menu or
  // confirmation can outlive them. Appending a turn does not change historyVersion.
  function rollbackSnapshot() {
    return {all: true, view: draftView, history: renderedHistory};
  }

  async function discardDrafts({all = false, view, history, button, path, command}) {
    if (discardFlight || historyBusy()) return;
    const inputRevision = composerRevision, quote = reviewedQuote;
    const sameCommand = () => inputRevision === composerRevision && taskMessageInput.value === command;
    function canDiscard() {
      const matches = all
        ? history && renderedHistory && history.historyVersion === renderedHistory.historyVersion && history.total === renderedHistory.total
        : button?.isConnected && dirtyFilesList.contains(button) && cachedDirtyFiles.includes(path);
      if (!matches || !currentDraftView(view)) {
        showToast('工程、会话、消息或草稿版本未同步，请刷新后重新确认', 'warning');
        return false;
      }
      if (draftBusy() || attachmentReader || btnSendTaskMsg.disabled || btnRunProbe.disabled ||
          window.taskRecheckRunning() || cachedDashboardData.isTaskRunning || autoWorkerActive ||
          cachedDashboardData.autopilotDaemonRunning) {
        showToast('请先停止托管或等待当前操作结束，再放弃修改', 'warning');
        return false;
      }
      if (command !== undefined && (!sameCommand() || stagedAttachments.length || stagedPause || reviewedQuote || composerMenu.selected())) {
        showToast('输入已变化，请核对后重新确认', 'warning');
        return false;
      }
      return true;
    }
    if (!canDiscard()) return;
    const {projectId, sessionId, revision} = view;
    const request = {projectId, sessionId, revision, ...(all ? history : {path})};
    const question = all
      ? `放弃当前工程全部 ${cachedDirtyFiles.length} 个文件的 Agent 草稿，并永久清空当前会话「${cachedDashboardData.activeSession.title}」？此操作无法撤销。`
      : `确定放弃对文件 ${path} 的内存修改吗？`;
    discardFlight = view;
    try {
      if (!confirm(question) || !canDiscard()) return;
      updateReviewControls();
      const action = all ? 'rollback_and_reset:' : 'discard_dirty_file:';
      const result = await callNative('dispatchAction', action + JSON.stringify(request));
      if (!currentDraftScope(view)) return;
      if (result?.ok !== true || result.error || result.busy) {
        const detail = result?.error || (result?.busy ? '任务正在执行' : '未收到成功回执');
        return showToast(`未能确认放弃修改，${detail}。请刷新核对草稿和会话`, 'warning');
      }
      // A successful write can already have reached the dashboard via polling.
      // Reconcile once, without replaying the action or replacing a newer diff.
      await fetchState(all ? 'latest' : transcript.cursor().mode);
      if (!currentDraftScope(view)) return;
      const cleared = all
        ? !cachedDirtyFiles.length && renderedHistory && renderedHistory.historyVersion !== history.historyVersion &&
          cachedDashboardData.activeSession.messageCount === 0
        : !cachedDirtyFiles.includes(path);
      if (!cleared || !currentDraftView(draftView) || draftRevision <= revision) {
        return showToast('已收到成功回执，但无法核对最新状态，请刷新检查草稿和会话', 'warning');
      }
      if (all) {
        if (reviewedQuote === quote) useQuote(null);
        if (command !== undefined && sameCommand()) {
          taskMessageInput.value = '';
          taskMessageInput.dispatchEvent(new Event('input'));
        }
        showToast('已放弃全部 Agent 草稿并清空当前会话', 'success');
      } else showToast(`已放弃 ${path} 的 Agent 草稿`, 'success');
    } finally {
      if (discardFlight === view) {
        discardFlight = null;
        updateReviewControls();
      }
    }
  }

  function renderVfsPanel(vfs) {
    if (!vfs) return;
    if (discardFlight && discardFlight.generation !== scopeGeneration) discardFlight = null;
    vfsDirtyCount.textContent = vfs.dirtyCount || 0;

    const files = Array.isArray(vfs.dirtyFiles) ? vfs.dirtyFiles : [];
    const deleted = Array.isArray(vfs.deletedFiles) ? new Set(vfs.deletedFiles) : null;
    const sameProject = draftProject === activeProjectId;
    const revision = vfs.revision ?? -1;
    if (sameProject && draftView?.generation === scopeGeneration && draftView.sessionId === currentActiveSessionId &&
        revision === draftRevision && files.length === cachedDirtyFiles.length &&
        draftView.deleted?.size === deleted?.size && (!deleted || [...deleted].every(path => draftView.deleted.has(path))) &&
        files.every((file, i) => file === cachedDirtyFiles[i])) return;
    const previous = new Map();
    if (sameProject) {
      dirtyFilesList.querySelectorAll("input").forEach(box => previous.set(box.value, box.checked));
    }
    needsReview = sameProject && files.length > 0 && (needsReview || !draftReview.hidden);
    draftProject = activeProjectId;
    draftRevision = revision;
    const view = draftView = {projectId: draftProject, sessionId: currentActiveSessionId, revision, deleted, generation: scopeGeneration};
    cachedDirtyFiles = files;
    dirtyFilesList.replaceChildren();
    if (files.length === 0) {
      dirtyFilesList.innerHTML = '<li style="color: var(--text-muted); background: transparent;">(当前工作区纯净，无内存脏页)</li>';
    } else {
      files.forEach(f => {
        const li = document.createElement("li");
        li.style.display = "flex";
        li.style.alignItems = "center";
        li.style.justifyContent = "space-between";
        li.style.gap = "6px";
        li.style.padding = "4px 8px";
        li.innerHTML = `
          <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
            <input type="checkbox" class="vfs-dirty-checkbox" value="${escapeHtml(f)}" checked />
            ${deleted?.has(f) ? '<span style="color:var(--red)">删除</span>' : ''}
            <span class="vfs-dirty-filename" title="点击在审查面板中聚焦此文件: ${escapeHtml(f)}" style="text-decoration: underline dotted; text-underline-offset: 3px; cursor: pointer;">${escapeHtml(f)}</span>
          </label>
          <div style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
            <button class="btn btn-xs btn-ghost btn-inspect-file" data-path="${escapeHtml(f)}" title="在审查面板中聚焦此文件 Diff" style="color: var(--accent); padding: 1px 5px;">审查</button>
            <button class="btn btn-xs btn-ghost btn-discard-file" data-path="${escapeHtml(f)}" title="丢弃此文件的内存修改" style="color: var(--red); padding: 1px 5px;">丢弃</button>
          </div>
        `;
        li.querySelector("input").checked = previous.get(f) ?? !previous.size;
        const btnInspect = li.querySelector(".btn-inspect-file");
        if (btnInspect) {
          btnInspect.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.focusDiffInspector(f);
          });
        }
        const spanFilename = li.querySelector(".vfs-dirty-filename");
        if (spanFilename) {
          spanFilename.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.focusDiffInspector(f);
          });
        }
        const btnDiscard = li.querySelector(".btn-discard-file");
        if (btnDiscard) {
          btnDiscard.addEventListener("mousedown", keepComposerFocus);
          btnDiscard.addEventListener("click", async (e) => {
            e.preventDefault();
            e.stopPropagation();
            await discardDrafts({view, button: btnDiscard, path: f});
          });
        }
        dirtyFilesList.appendChild(li);
      });
    }
    selectionChanged();
    const target = sameProject && files.includes(renderersMod.getCurrentTargetFile()) ? renderersMod.getCurrentTargetFile() : "";
    ++diffTicket;
    renderDiff("", "");
    if (files.length) fetchDiff(target);
  }

  // --- Attachments & Drag-and-Drop ---
  if (btnAttachFile) {
    btnAttachFile.addEventListener("click", () => {
      taskFileInput.click();
    });
  }

  function processFiles(files,name) {
    const chips=document.createDocumentFragment();
    for (const file of files) {
      const att={scope:historyScope,name:name||file.name,type:file.type.startsWith('image/')?'image':'file',file};
      stagedAttachments.push(att);
      chips.append(attachmentChip(att));
    }
    attachmentChipList.append(chips);
    attachmentPreviewBar.style.display=stagedAttachments.length?'flex':'none';
  }

  function readAttachment(att) {
    return new Promise((resolve,reject)=>{
      const reader=attachmentReader=new FileReader();
      reader.onerror=()=>reject(reader.error);
      reader.onabort=()=>resolve(null);
      reader.onload=()=>resolve(reader.result);
      if(att.type==='image')reader.readAsDataURL(att.file);
      else reader.readAsText(att.file);
    });
  }

  if (taskFileInput) {
    taskFileInput.addEventListener("change", function () {
      processFiles(this.files);
      this.value = "";
    });
  }

  // Drag and drop onto chat viewport
  if (chatDropZone) {
    chatDropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      chatDropZone.style.background = "rgba(88, 166, 255, 0.04)";
    });

    chatDropZone.addEventListener("dragleave", () => {
      chatDropZone.style.background = "";
    });

    chatDropZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      chatDropZone.style.background = "";

      // 跨平台目录检测：利用 FileSystemEntry API 区分文件与目录
      let isFolder = false;
      let folderName = "";
      let folderPath = "";

      if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
        const item = e.dataTransfer.items[0];
        if (typeof item.webkitGetAsEntry === "function") {
          const entry = item.webkitGetAsEntry();
          if (entry && entry.isDirectory) {
            isFolder = true;
            folderName = entry.name;
          }
        }
      }

      if (!isFolder && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const f = e.dataTransfer.files[0];
        folderPath = f.path || "";
        folderName = f.name || "";
        if (!f.type && (f.size === 0 || f.size % 4096 === 0) && !f.name.includes(".")) {
          isFolder = true;
        }
      }

      if (isFolder) {
        // 释放文件夹时直接全自动挂载，跨平台无缝流转
        await mountProjectDirectly(folderPath || folderName, folderName);
        return;
      }

      // 普通文件/图片附件处理
      if (e.dataTransfer && e.dataTransfer.files) {
        processFiles(e.dataTransfer.files);
      }
    });
  }

  function attachmentChip(att) {
    const chip=document.createElement('div'),label=document.createElement('span'),remove=document.createElement('button');
    chip.className='composer-chip';
    label.textContent=(att.type==='image'?'[图片] ':'[文件] ')+att.name;
    remove.className='chip-close';remove.title='移除';remove.textContent='×';
    remove.onclick=()=>{
      const i=stagedAttachments.indexOf(att);
      if(i===0)attachmentReader?.abort();
      if(i>=0)stagedAttachments.splice(i,1);
      chip.remove();
      if(!stagedAttachments.length)attachmentPreviewBar.style.display='none';
    };
    chip.append(label,remove);return chip;
  }
  function clearAttachments(){
    attachmentReader?.abort();stagedAttachments.length=0;
    attachmentChipList.replaceChildren();attachmentPreviewBar.style.display='none';
  }
  btnClearAttachment?.addEventListener('click',clearAttachments);

  // --- Mention Context Controller (@ 智能联想) ---
  let mentionQuery = "";
  let mentionActiveIndex = 0;
  let mentionFilteredItems = [];
  let mentionCursorStart = -1;

  const localAgentCall = args => callNative('dispatchAction','local_agent:'+JSON.stringify(args));
  const composerMenu = window.ZanComposerMenu.attach({
    input:taskMessageInput, hideMention:hideMentionPopup,
    catalog:()=>localAgentCall({project:activeProjectId,op:'catalog'}),
    skillPreview:skillId=>localAgentCall({project:activeProjectId,session:currentActiveSessionId,op:'skillPreview',skillId}),
    tools:[
      ['附加文件','图片或源码',()=>btnAttachFile.click()],
      ['跨项目接口','跟踪请求与定义，核对影响范围',()=>window.ZanHttpPanel?.open()],
      ['跨层查找','从实体或表名收集改动清单',()=>{switchMainMode('editor');window.ZanEditor?.findChanges();}],
      ['项目架构','预览摘要和调用关系',()=>document.getElementById('taskArchitecturePreview').click()],
      ['本地工作流','录制、编排与导入',()=>window.ZanLocalAgent.show(false)],
      ['请求上下文','查看请求附带的资料来源',()=>window.ZanLocalAgent.show('contexts')],
      ['AI 与工具记录','用量和近期操作',()=>window.ZanLocalAgent.show(true)],
      ['对话记录与记忆','打开会话侧栏',()=>switchSidebarTab('sessions')],
      ['服务商与模型','配置模型连接',()=>document.getElementById('btnFooterLlmConfig').click()]
    ],
    preview:name=>window.ZanLocalAgent.show(false,name)
  });

  function hideMentionPopup() {
    if (mentionPopup) mentionPopup.style.display = "none";
    mentionFilteredItems = [];
    mentionActiveIndex = 0;
    mentionCursorStart = -1;
  }

  function showMentionPopup(query, cursorStart) {
    if (!mentionPopup || !mentionList) return;
    mentionQuery = query.toLowerCase();
    mentionCursorStart = cursorStart;

    const candidates = [];
    if (projectsMod.getCurrentTreeRoot()) {
      projectsMod.getCachedProjectFilesList().forEach(f => {
        const p = f.path || "";
        candidates.push({
          type: "file",
          title: p,
          label: p.split("/").pop(),
          sub: p,
          insertText: "@" + p + " "
        });
      });
    }

    if (Array.isArray(cachedTasks)) {
      cachedTasks.forEach(t => {
        candidates.push({
          type: "task",
          title: `#T-${t.id} ${t.title}`,
          label: `#T-${t.id} ${t.title}`,
          sub: `[${t.priority}] 状态: ${t.state}`,
          insertText: `[任务 #T-${t.id}: ${t.title}] `
        });
      });
    }

    mentionFilteredItems = candidates.filter(c => {
      if (!mentionQuery) return true;
      return c.title.toLowerCase().includes(mentionQuery) || c.sub.toLowerCase().includes(mentionQuery);
    }).slice(0, 8);

    if (mentionFilteredItems.length === 0) {
      hideMentionPopup();
      return;
    }

    mentionActiveIndex = 0;
    renderMentionList();
    mentionPopup.style.display = "flex";
  }

  function renderMentionList() {
    if (!mentionList) return;
    mentionList.innerHTML = "";
    mentionFilteredItems.forEach((item, idx) => {
      const li = document.createElement("li");
      li.className = "mention-item" + (idx === mentionActiveIndex ? " selected" : "");
      const isFile = item.type === "file";
      const badgeClass = isFile ? "badge-file" : "badge-task";
      const badgeText = isFile ? "FILE" : "TASK";

      li.innerHTML = `
        <span class="mention-item-badge ${badgeClass}">${badgeText}</span>
        <div style="flex: 1; overflow: hidden; display: flex; flex-direction: column;">
          <span class="mention-item-title">${escapeHtml(item.label)}</span>
          <span class="mention-item-sub" style="font-size: 9px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(item.sub)}</span>
        </div>
      `;

      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        applyMentionSelection(item);
      });

      mentionList.appendChild(li);
    });
  }

  function applyMentionSelection(item) {
    if (!taskMessageInput || mentionCursorStart < 0) return;
    const text = taskMessageInput.value;
    const before = text.substring(0, mentionCursorStart);
    const after = text.substring(taskMessageInput.selectionStart);
    taskMessageInput.value = before + item.insertText + after;
    const nextCursor = before.length + item.insertText.length;
    taskMessageInput.setSelectionRange(nextCursor, nextCursor);
    taskMessageInput.focus();
    hideMentionPopup();
  }

  document.addEventListener("click", (e) => {
    if (mentionPopup && !mentionPopup.contains(e.target) && e.target !== taskMessageInput) {
      hideMentionPopup();
    }
  });

  // --- Composer Interactions (Auto-resizing, Mentions, Slash Commands, Pasting & Shortcuts) ---
  if (taskMessageInput) {
    taskMessageInput.addEventListener("input", function () {
      ++composerRevision;
      this.style.height = "auto";
      this.style.height = Math.min(this.scrollHeight, 140) + "px";

      const cursorPos = this.selectionStart;
      const textBefore = this.value.substring(0, cursorPos);

      if (composerMenu.match(textBefore)) return;

      // 实时侦测光标前的 @ 触发词
      const match = textBefore.match(/@([a-zA-Z0-9_\-\./]*)$/);
      if (match) {
        showMentionPopup(match[1], match.index);
      } else {
        hideMentionPopup();
      }
    });

    taskMessageInput.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode===229) return;
      if (e.key === "Enter" && !e.shiftKey && /^\/(?:rollback|commit|test|check)/i.test(this.value.trim())) {
        e.preventDefault();
        if (!e.repeat) submitTaskMessage();
        return;
      }
      if (composerMenu.keydown(e)) return;

      // 2. 处理 Mention 浮层快捷导航
      if (mentionPopup && mentionPopup.style.display !== "none" && mentionFilteredItems.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          mentionActiveIndex = (mentionActiveIndex + 1) % mentionFilteredItems.length;
          renderMentionList();
          return;
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          mentionActiveIndex = (mentionActiveIndex - 1 + mentionFilteredItems.length) % mentionFilteredItems.length;
          renderMentionList();
          return;
        } else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          applyMentionSelection(mentionFilteredItems[mentionActiveIndex]);
          return;
        } else if (e.key === "Escape") {
          e.preventDefault();
          hideMentionPopup();
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        submitTaskMessage();
      }
    });

    // 剪贴板截图直接 Ctrl+V 转化为附件预览胶囊
    taskMessageInput.addEventListener("paste", function (e) {
      const items = (e.clipboardData || window.clipboardData)?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.indexOf("image") !== -1) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            processFiles([blob],"截图_"+new Date().toLocaleTimeString().replace(/:/g,'-')+'.png');
            break;
          }
        }
      }
    });
  }

  // --- 全局商业级生产力快捷键 ---
  window.addEventListener("keydown", (e) => {
    if (document.getElementById('tabCloseDialog')?.open) return;
    // Ctrl+L / Cmd+L: 无论焦点在哪，一键对焦输入框
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      if (taskMessageInput) taskMessageInput.focus();
    }
    // Ctrl+P / Cmd+P: 快速切换至文件树并聚焦搜索框
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
      e.preventDefault();
      switchSidebarTab("files");
      if (fileTreeSearch) {
        fileTreeSearch.focus();
        fileTreeSearch.select();
      }
    }
    // Esc: 关闭提及与快捷指令悬浮窗
    else if (e.key === "Escape") {
      hideMentionPopup();
      composerMenu.close();
    }
  });

  async function submitTaskMessage() {
    const originalDraft = taskMessageInput.value;
    const val = originalDraft.trim();
    if (val.startsWith('/rollback')) {
      taskMessageInput.focus({preventScroll:true});
      if (val !== '/rollback') return showToast('放弃全部草稿请单独输入 /rollback，不支持参数', 'warning');
    }
    if (historyBusy()) return showToast('正在核对会话操作，请稍后再发送', 'warning');
    if (discardFlight) return showToast('正在核对放弃结果，请稍后再发送', 'warning');
    if (draftBusy()) {
      const operation = {
        selected:'保存所选', commit:'保存全部草稿', review:'审查', test:'测试',
        check:'检查', finalize:'验证并完成任务', step:'执行任务步骤'
      }[draftFlight.kind] || '草稿操作';
      return showToast(`正在核对${operation}结果，请稍后再发送`, 'warning');
    }
    if ((reviewedQuote && quoteScope !== historyScope) || stagedAttachments.some(file => file.scope && file.scope !== historyScope))
      return showToast('请移除原会话的引用或附件，重新选择后再发送', 'warning');
    if (attachmentReader || btnSendTaskMsg.disabled) return;
    if(window.taskRecheckRunning())return showToast('请先停止或等待任务复测结束','warning');
    if (!val && stagedAttachments.length === 0) return;

    const skill = composerMenu.selected();
    const pause = stagedPause;
    if(skill && (pause || !val || (val.startsWith('/') && !/^\/code(?: |$)/.test(val))))
      return showToast('本次技能仅支持普通问题或 /code，请修改消息或移除技能','warning');
    if(/^\/api$/.test(val))return showToast('请在 /api 后填写符号名','warning');
    if (pause) {
      if (pause.scope !== `${activeProjectId}|${currentActiveSessionId}` || !window.ZanEditor?.pauseCurrent(pause.snapshot))
        return showToast('暂停现场已变化，请重新选择或移除', 'warning');
      if (!val || val.startsWith('/') || reviewedQuote || stagedAttachments.length)
        return showToast('暂停分析仅支持普通问题，请先移除其他附件或引用', 'warning');
    }
    if (reviewedQuote && (val.startsWith('/') || !val)) return showToast('引用原话时请填写普通消息，或先取消引用', 'warning');
    if (val === '/rollback') {
      if (stagedAttachments.length) return showToast('回滚不能携带附件，请先移除附件', 'warning');
      return discardDrafts({...rollbackSnapshot(), command: originalDraft});
    }
    if (/^\/(?:plan|spec)(?:\s|$)/.test(val)) {
      if (stagedAttachments.length) return showToast('规划仅使用需求文字，请先移除附件','warning');
      return openTaskPlan(val.slice(5).trim(),originalDraft);
    }
    const att=stagedAttachments[0], scope=historyScope, generation=scopeGeneration;
    const quote=reviewedQuote, inputRevision=composerRevision;
    const sameScope=()=>!switchingScope && !selectingSession && generation===scopeGeneration && scope===historyScope;
    if (!sameScope()) return showToast('正在切换工程或会话，请稍后再发送','warning');
    // Resolve commands before consuming any part of the composer.
    const lower = skill || quote || pause || att ? '' : val.toLowerCase();
    if (['运行测试','跑测试','测试一下','自动化测试'].includes(lower))
      return runDraftAction('test', {command:originalDraft});
    if (['保存所选','保存修改','保存代码','采纳修改','保存','落盘'].includes(lower))
      return runDraftAction('selected', {command:originalDraft});
    const slash = /^\/(?:commit|test|check)/i.test(val);
    if (slash) {
      if (!/^\/(?:commit|check|test(?: (?:ui|gui|web|webui))?)$/.test(val))
        return showToast('请单独发送 /commit、/check 或 /test。/test 仅支持 ui、gui、web、webui','warning');
      if (att) return showToast('保存或测试指令不能携带附件，请先移除附件','warning');
    }
    let data='';
    if(att){
      const draft=taskMessageInput.value;
      btnSendTaskMsg.disabled=true;btnSendTaskMsg.textContent='读取附件…';
      try {data=await readAttachment(att)}
      catch {return showToast('附件读取失败，请重新选择文件','warning')}
      finally {attachmentReader=null;btnSendTaskMsg.disabled=false;btnSendTaskMsg.textContent='发送'}
      if(data===null || !sameScope() || att!==stagedAttachments[0])return;
      if(draft!==taskMessageInput.value || inputRevision!==composerRevision || quote!==reviewedQuote ||
          stagedPause!==pause || skill!==composerMenu.selected())return showToast('输入已变化，请核对后重新发送','warning');
    }
    composerMenu.close();
    if (!slash) {
      taskMessageInput.value = "";
      taskMessageInput.style.height = "auto";
      btnSendTaskMsg.disabled = true;
      btnSendTaskMsg.textContent = "AI 思考中...";
    }

    if (lower === "查看改动" || lower === "查看修改" || lower === "diff" || lower === "看代码") {
      const sidebarRight = document.querySelector(".sidebar-right");
      if (sidebarRight && sidebarRight.classList.contains("collapsed")) {
        sidebarRight.classList.remove("collapsed");
      }
      switchInspectorTab("diff");
      if (window.showToast) window.showToast("已自动展开右侧代码变更面板");
      btnSendTaskMsg.disabled = false;
      btnSendTaskMsg.textContent = "发送";
      return;
    }

    // The current request protocol accepts one attachment. Keep the rest queued.
    if(att){
      stagedAttachments.shift();attachmentChipList.firstElementChild?.remove();
      if(!stagedAttachments.length)attachmentPreviewBar.style.display='none';
    }

    const personaEl = document.getElementById("personaSelect");
    const personaVal = personaEl ? personaEl.value : "fullstack";
    const devModelEl = document.getElementById("contextModelSelect");
    const devModelVal = devModelEl ? devModelEl.value : "deepseek-reasoner";
    const defaultVisionEl = document.getElementById("defaultVisionModelSelect");
    const visionModelVal = (att && att.type && att.type.startsWith("image/"))
      ? (defaultVisionEl ? defaultVisionEl.value : "gpt-4o")
      : (defaultVisionEl ? defaultVisionEl.value : "off");

    const payloadObj = {
      projectId: activeProjectId,
      sessionId: currentActiveSessionId,
      ...(skill ? {skillId:skill.id} : {}),
      ...(reviewedQuote ? { includeHistory:true, historyAt:reviewedQuote.timestampMs, historyText:reviewedQuote.content } : {}),
      taskId: activeTaskId,
      persona: personaVal,
      devModel: devModelVal,
      visionModel: visionModelVal,
      message: val || (att ? ("已附加: " + att.name) : ""),
      attachmentName: att ? att.name : "",
      attachmentType: att ? att.type : "",
      attachmentData: data,
      ...(pause ? {debugSnapshot:pause.snapshot} : !val.startsWith('/') || /^\/code(?:\s|$)/.test(val) ? window.ZanEditor?.architectureAttachment?.('task',val) : {})
    };

    if (slash) return runDraftAction(val.slice(1).split(' ')[0], {command:originalDraft, chat:payloadObj});
    sendingMessage = true;
    try {
      const sendRes = await callNative("dispatchAction", "send_task_message:" + JSON.stringify(payloadObj));
      if (!sameScope()) return;
      if (!sendRes?.ok || sendRes.error) {
        if (composerRevision===inputRevision && !taskMessageInput.value) {
          taskMessageInput.value = originalDraft;
          taskMessageInput.style.height = Math.min(taskMessageInput.scrollHeight,140)+'px';
        }
        if (att && scope===historyScope) { stagedAttachments.unshift(att); attachmentChipList.prepend(attachmentChip(att));attachmentPreviewBar.style.display='flex'; }
        showToast(sendRes?.error || '消息发送失败', 'warning');
        return;
      }
      if (composerRevision===inputRevision) {
        if (skill && skill===composerMenu.selected()) composerMenu.clearSkill();
        if (pause && stagedPause === pause) window.stagePauseAttachment(null);
        if (reviewedQuote===quote) useQuote(null);
      }
      if (sendRes.status === "ASYNC_STARTED" && btnAbortTask) {
        btnAbortTask.style.display = "inline-flex";
      }
      await fetchState(transcript.cursor().mode==='poll'?'poll':'latest');
      if (sameScope() && sendRes.status !== "ASYNC_STARTED") {
        await fetchDiff();
      }
    } finally {
      sendingMessage = false;
      btnSendTaskMsg.disabled = false;
      btnSendTaskMsg.textContent = "发送";
    }
  }

  btnSendTaskMsg.addEventListener("mousedown", keepComposerFocus);
  btnSendTaskMsg.addEventListener("click", submitTaskMessage);

  // --- Workspace Project Drawer Controller ---
  let lastProjectDrawerSig = "";
  function renderProjectDrawerList(force = false) {
    if (!drawerProjectList) return;
    const q = (projectSearchInput ? projectSearchInput.value.trim().toLowerCase() : "");
    const sig = q + "|" + activeProjectId + "|" + cachedProjects.map(p => `${p.id}:${p.name}:${p.rootPath}`).join("|");
    if (!force && sig === lastProjectDrawerSig && drawerProjectList.childElementCount > 0) return;
    lastProjectDrawerSig = sig;
    const filtered = cachedProjects.filter(p => {
      if (!q) return true;
      return (p.name && p.name.toLowerCase().includes(q)) || (p.rootPath && p.rootPath.toLowerCase().includes(q));
    });

    drawerProjectList.innerHTML = "";
    if (filtered.length === 0) {
      drawerProjectList.innerHTML = '<div style="color: var(--text-muted); font-size: 11px; text-align: center; padding: 12px;">未匹配到相关工程工作区</div>';
      return;
    }

    filtered.forEach(p => {
      const isActive = (p.id === activeProjectId);
      const card = document.createElement("div");
      card.className = "drawer-project-card" + (isActive ? " active" : "");
      card.innerHTML = `
        <div class="drawer-proj-info">
          <div class="drawer-proj-name">
            <span>${escapeHtml(p.name)}</span>
            ${isActive ? '<span class="meta-badge badge-green" style="font-size: 9px; padding: 1px 5px;">当前激活</span>' : ''}
          </div>
          <div class="drawer-proj-path" title="${escapeHtml(p.rootPath)}">${escapeHtml(p.rootPath)}</div>
        </div>
        <div class="drawer-proj-actions" data-no-drag>
          ${cachedProjects.length > 1 ? `<button class="btn-remove-proj" title="卸载并移除该工作区" data-proj-id="${escapeHtml(p.id)}">卸载</button>` : ''}
        </div>
      `;

      card.addEventListener("click", async (e) => {
        if (e.target.closest(".btn-remove-proj")) return;
        closeProjectDrawer();
        if (p.id !== activeProjectId) {
          await changeProject('dispatchAction', 'switch_project:' + p.id);
        }
      });

      const btnRemove = card.querySelector(".btn-remove-proj");
      if (btnRemove) {
        btnRemove.addEventListener("click", async (e) => {
          e.stopPropagation();
          const targetId = btnRemove.getAttribute("data-proj-id");
          if (confirm(`确定要从工作区卸载工程 [${p.name}] 吗？\n(这仅从工作区移除引用，不会删除磁盘上的源码文件)`)) {
            if (targetId === activeProjectId) {
              if (!await changeProject('dispatchAction', 'remove_project:' + targetId)) return;
            } else {
              const res = await callNative("dispatchAction", "remove_project:" + targetId);
              if (res && res.ok === false) {
                window.showToast && window.showToast(res.error || "卸载工作区失败", "warning");
                return;
              }
              await fetchState();
              await fetchDiff();
              if (viewTopology && viewTopology.style.display !== "none") fetchTopology();
            }
            window.showToast && window.showToast(`已卸载工程目录: ${p.name}`);
          }
        });
      }

      drawerProjectList.appendChild(card);
    });
  }

  function toggleProjectDrawer() {
    if (!projectDrawerPanel) return;
    const isVisible = (projectDrawerPanel.style.display !== "none");
    if (isVisible) {
      closeProjectDrawer();
    } else {
      openProjectDrawer();
    }
  }

  function openProjectDrawer() {
    if (!projectDrawerPanel) return;
    if (projectDrawerPanel.parentNode !== document.body) {
      document.body.appendChild(projectDrawerPanel);
    }
    if (projectDrawerTrigger) {
      const rect = projectDrawerTrigger.getBoundingClientRect();
      projectDrawerPanel.style.position = "fixed";
      projectDrawerPanel.style.top = Math.round(rect.bottom + 6) + "px";
      projectDrawerPanel.style.left = Math.max(8, Math.min(innerWidth - 368, Math.round(rect.left))) + "px";
      projectDrawerPanel.style.right = "auto";
    }
    projectDrawerPanel.style.display = "flex";
    if (projectDrawerTrigger) projectDrawerTrigger.classList.add("active");
    projectDrawerTrigger?.setAttribute('aria-expanded','true');
    if (projectSearchInput) {
      projectSearchInput.value = "";
      setTimeout(() => projectSearchInput.focus(), 50);
    }
    renderProjectDrawerList();
  }

  function closeProjectDrawer() {
    if (!projectDrawerPanel) return;
    projectDrawerPanel.style.display = "none";
    if (projectDrawerTrigger) projectDrawerTrigger.classList.remove("active");
    projectDrawerTrigger?.setAttribute('aria-expanded','false');
  }

  if (projectDrawerTrigger) {
    projectDrawerTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleProjectDrawer();
    });
  }

  if (projectSearchInput) {
    projectSearchInput.addEventListener("input", renderProjectDrawerList);
    projectSearchInput.addEventListener("click", (e) => e.stopPropagation());
  }

  if (btnDrawerAddProj) {
    btnDrawerAddProj.addEventListener("click", async () => {
      closeProjectDrawer();
      if (modalAddProj) modalAddProj.style.display = "none";
      await callNative("browse_folder");
    });
  }

  projectDrawerPanel?.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); closeProjectDrawer(); projectDrawerTrigger.focus(); }
  });

  window.addEventListener('resize',()=>{
      if (projectDrawerTrigger?.getAttribute('aria-expanded')==='true') closeProjectDrawer();
  });

  // 点击外部区域自动收起抽屉
  document.addEventListener("click", (e) => {
    if (projectDrawerPanel && projectDrawerPanel.style.display !== "none") {
      if (!e.target.closest(".project-drawer-panel") && !e.target.closest(".project-drawer-trigger")) {
        closeProjectDrawer();
      }
    }
  });

  // Switch Project (保留原有 select 监听兼容性)
  if (projectSelect) {
    projectSelect.addEventListener("change", async () => {
      if (!await changeProject('dispatchAction','switch_project:'+projectSelect.value)) projectSelect.value=activeProjectId;
    });
  }

  const headerProjectSelect = document.getElementById("headerProjectSelect");
  if (headerProjectSelect) {
    headerProjectSelect.addEventListener("change", async () => {
      if (!await changeProject('dispatchAction','switch_project:'+headerProjectSelect.value)) headerProjectSelect.value=activeProjectId;
    });
  }

  const btnOpenProjectFolder = document.getElementById("btnOpenProjectFolder");
  if (btnOpenProjectFolder) {
    btnOpenProjectFolder.addEventListener("click", async () => {
      if (modalAddProj) modalAddProj.style.display = "none";
      await callNative("browse_folder");
    });
  }

  const btnZanApiSearch = document.getElementById("btnZanApiSearch");
  if (btnZanApiSearch) {
    btnZanApiSearch.addEventListener("click", async () => {
      const q = prompt("请输入要查阅的 Zan 官方标准库或 SDK 符号名称 (例如 File.ReadAllText、HttpRouter、DesignDoc、Form、Worker 等):", "File.ReadAllText");
      if (!q) return;
      btnZanApiSearch.textContent = "检索中...";
      btnZanApiSearch.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_api:" + q.trim());
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`✓ 已在控制台输出符号 [${q}] 官方签名`, "success");
        } else {
          showToast(`未检索到符号: ${q}`, "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("API 查阅失败: " + err.message, "error");
      } finally {
        btnZanApiSearch.textContent = "API 查阅";
        btnZanApiSearch.disabled = false;
      }
    });
  }

  // --- Universal Portal Fixed Custom Select Dropdown Enhancer (彻底杜绝裁切与不显示，亮/暗色自适应) ---
  const activePortalMenus = new Set();

  function enhanceCustomSelect(selectEl) {
    if (!selectEl || !selectEl.parentNode || selectEl.dataset.customEnhanced) return;
    selectEl.dataset.customEnhanced = "true";
    selectEl.style.display = "none";

    const box = document.createElement("div");
    box.className = "custom-select-box";
    if (selectEl.classList.contains("form-control") || selectEl.classList.contains("team-role-select")) {
      box.classList.add("full-width");
    }
    if (selectEl.classList.contains("model-ctx-select") || selectEl.id === "quickModelCtx") {
      box.classList.add("compact-select");
    }
    if (selectEl.id) box.id = "custom_box_" + selectEl.id;

    const trigger = document.createElement("div");
    trigger.className = "custom-select-trigger";
    trigger.innerHTML = `
      <span class="custom-select-label"></span>
      <span class="custom-select-arrow">▼</span>
    `;

    const menu = document.createElement("div");
    menu.className = "custom-select-menu";
    menu.style.display = "none";

    box.appendChild(trigger);
    try {
      selectEl.parentNode.insertBefore(box, selectEl.nextSibling);
    } catch (err) {
      console.warn("enhanceCustomSelect insertBefore skipped:", err);
      return;
    }

    function updateOptions() {
      menu.innerHTML = "";
      const options = selectEl.options ? Array.from(selectEl.options) : [];
      if (options.length === 0) {
        const labelSpan = trigger.querySelector(".custom-select-label");
        if (labelSpan) labelSpan.textContent = selectEl.value || "(无选项)";
        return;
      }
      const selOpt = (selectEl.selectedIndex >= 0 && selectEl.options[selectEl.selectedIndex]) ? selectEl.options[selectEl.selectedIndex] : options[0];
      const labelSpan = trigger.querySelector(".custom-select-label");
      if (labelSpan && selOpt) {
        labelSpan.textContent = selOpt.textContent;
        trigger.title = selOpt.textContent;
      }

      options.forEach(opt => {
        const item = document.createElement("div");
        item.className = "custom-select-option" + (opt.value === selectEl.value ? " selected" : "");
        item.dataset.value = opt.value;
        item.innerHTML = `
          <span class="opt-label">${escapeHtml(opt.textContent)}</span>
          <span class="opt-check">✓</span>
        `;
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          selectEl.value = opt.value;
          selectEl.dispatchEvent(new Event("change"));
          updateOptions();
          closeMenu();
        });
        menu.appendChild(item);
      });
    }

    function positionPortalMenu() {
      const rect = trigger.getBoundingClientRect();
      const menuW = Math.max(Math.round(rect.width), 170);
      menu.style.minWidth = menuW + "px";
      menu.style.maxWidth = Math.min(420, window.innerWidth - 16) + "px";

      const estHeight = Math.min(280, Math.max(44, (selectEl.options ? selectEl.options.length : 1) * 32 + 12));
      const spaceBelow = window.innerHeight - rect.bottom;
      const preferTop = (selectEl.dataset.placement === "top") || !!box.closest(".composer-footer-hints");
      const openUp = (preferTop && rect.top > 120) || (spaceBelow < estHeight + 12 && rect.top > spaceBelow);

      let left = Math.round(rect.left);
      if (left + menuW > window.innerWidth - 10) {
        left = Math.max(8, window.innerWidth - menuW - 10);
      }
      menu.style.left = left + "px";

      if (openUp) {
        menu.style.top = "auto";
        menu.style.bottom = Math.max(8, Math.round(window.innerHeight - rect.top + 4)) + "px";
      } else {
        menu.style.bottom = "auto";
        menu.style.top = Math.round(rect.bottom + 4) + "px";
      }
    }

    function closeMenu() {
      box.classList.remove("open");
      menu.style.display = "none";
      if (menu.parentNode === document.body) {
        document.body.removeChild(menu);
      }
      activePortalMenus.delete(closeMenu);
    }

    function toggleMenu() {
      const isOpen = box.classList.contains("open");
      if (isOpen) {
        closeMenu();
      } else {
        closeAllCustomSelects();
        updateOptions();
        box.classList.add("open");
        document.body.appendChild(menu);
        positionPortalMenu();
        menu.style.display = "block";
        activePortalMenus.add(closeMenu);
      }
    }

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMenu();
    });

    menu.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    selectEl.addEventListener("change", () => {
      updateOptions();
    });

    selectEl._syncCustomSelect = updateOptions;
    updateOptions();
  }

  function closeAllCustomSelects() {
    Array.from(activePortalMenus).forEach(fn => {
      try { fn(); } catch (e) {}
    });
    activePortalMenus.clear();
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".custom-select-box") && !e.target.closest(".custom-select-menu")) {
      closeAllCustomSelects();
    }
  });
  window.addEventListener("resize", closeAllCustomSelects);
  window.addEventListener("scroll", (e) => {
    if (activePortalMenus.size > 0) {
      const t = e.target;
      if (!t || !t.closest || !t.closest(".custom-select-menu")) {
        closeAllCustomSelects();
      }
    }
  }, true);

  // 全量增强应用内所有可见下拉框 (Portal 浮层防裁切)
  try {
    [
      "personaSelect",
      "contextModelSelect",
      "quickModelCat",
      "quickModelCtx",
      "roleArchitectSelect",
      "roleCoderSelect",
      "roleTesterSelect",
      "roleAuditorSelect",
      "globalDevModelSelect",
      "defaultVisionModelSelect",
      "defaultImageModelSelect"
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) enhanceCustomSelect(el);
    });
    if (llmProviderSelect) enhanceCustomSelect(llmProviderSelect);
  } catch (err) {
    console.warn("enhanceCustomSelect safe wrapper:", err);
  }

  const btnFooterLlmConfig = document.getElementById("btnFooterLlmConfig");
  if (btnFooterLlmConfig && modalLlmConfig) {
    btnFooterLlmConfig.addEventListener("click", async () => {
      await loadLlmArchitectureData();
      modalLlmConfig.style.display = "flex";
    });
  }

  // --- In-Context Model Switcher ---
  if (contextModelSelect) {
    contextModelSelect.addEventListener("change", async () => {
      const selectedModel = contextModelSelect.value;
      await callNative("dispatchAction", "switch_model:" + selectedModel);
      if (llmModelName) llmModelName.value = selectedModel;
      if (kernelLogsList) {
        const li = document.createElement("li");
        li.className = "log-item log-info";
        li.textContent = `[LLM] 实时切换上下文推理模型: ${selectedModel}`;
        kernelLogsList.appendChild(li);
        kernelLogsList.scrollTop = kernelLogsList.scrollHeight;
      }
    });
  }

  // --- In-Context Vision Model Switcher ---
  const visionModelSelect = document.getElementById("visionModelSelect");
  if (visionModelSelect) {
    visionModelSelect.addEventListener("change", async () => {
      const vVal = visionModelSelect.value;
      const isVisionOn = (vVal !== "off");
      if (llmVisionEnabled) llmVisionEnabled.checked = isVisionOn;
      if (llmVisionModel && isVisionOn) llmVisionModel.value = vVal;

      const cfgObj = {
        provider: llmProviderSelect ? llmProviderSelect.value : "deepseek",
        baseUrl: llmBaseUrl ? llmBaseUrl.value.trim() : "https://api.deepseek.com/v1",
        apiKey: llmApiKey ? llmApiKey.value.trim() : "",
        modelName: contextModelSelect ? contextModelSelect.value : "deepseek-reasoner",
        visionEnabled: isVisionOn,
        visionModel: isVisionOn ? vVal : "gpt-4o"
      };
      await callNative("dispatchAction", "save_llm_config:" + JSON.stringify(cfgObj));
      if (kernelLogsList) {
        const li = document.createElement("li");
        li.className = "log-item log-info";
        li.textContent = `[Vision] 切换多模态识图模型: ${isVisionOn ? ('已开启 (' + vVal + ')') : '已关闭'}`;
        kernelLogsList.appendChild(li);
        kernelLogsList.scrollTop = kernelLogsList.scrollHeight;
      }
    });
  }

  // --- File Tree Real-time Filter ---
  if (fileTreeSearch) {
    fileTreeSearch.addEventListener("input", () => {
      if (projectsMod.getOpenFilesView()) return projectsMod.getOpenFilesView().filter(fileTreeSearch.value);
      const q = fileTreeSearch.value.trim().toLowerCase();
      if (typeof window.filterProjectFileTree === "function") {
        window.filterProjectFileTree(q);
      }
    });
  }

  function draftBusy() {
    return draftFlight?.view.generation === scopeGeneration;
  }

  function taskBusy() {
    return cachedDashboardData?.isTaskRunning || window.taskRecheckRunning() ||
      autoWorkerActive || cachedDashboardData?.autopilotDaemonRunning;
  }

  function updateTaskControls() {
    const flight = draftBusy() ? draftFlight : null;
    btnSendTaskMsg.disabled = !!(flight || attachmentReader || sendingMessage);
    btnRunProbe.disabled = !!(flight || discardFlight || taskBusy());
    btnRunProbe.textContent = flight?.kind === 'test' ? '正在测试…' : '运行测试';
    btnFinalizeTask.disabled = btnRunProbe.disabled || !!cachedDashboardData?.taskSyncNotice;
    btnCommitSelected.disabled = btnRunProbe.disabled || !Number(selectedCount.textContent) || needsReview;
    btnAbortTask.style.display = cachedDashboardData?.isTaskRunning || flight?.running ? 'inline-flex' : 'none';
    if (btnToggleWorker) btnToggleWorker.disabled = !!flight && !autoWorkerActive;
  }

  btnRunProbe.addEventListener('mousedown', keepComposerFocus);
  btnRunProbe.addEventListener('click', () => runDraftAction('test'));

  btnRefresh.addEventListener("click", () => {
    fetchState();
    fetchDiff();
  });

  btnRefreshDiff.addEventListener("click", async () => {
    const ticket = diffTicket;
    await fetchState();
    if (ticket === diffTicket) await fetchDiff(renderersMod.getCurrentTargetFile());
  });

  if (btnAbortTask) {
    btnAbortTask.addEventListener("click", async () => {
      btnAbortTask.textContent = "正在中止...";
      btnAbortTask.disabled = true;
      try {
        await callNative("dispatchAction", "abort_task");
        transcript.clearLive();
        await fetchState();
        await fetchDiff();
      } finally {
        btnAbortTask.textContent = "中止任务";
        btnAbortTask.disabled = false;
        updateTaskControls();
      }
    });
  }

  // --- 会话更多操作下拉菜单 (···) ---
  window.ZanLocalAgent?.connect(()=>activeProjectId,localAgentCall,()=>currentActiveSessionId);
  const btnSessionMore = document.getElementById("btnSessionMore");
  const sessionMoreMenu = document.getElementById("sessionMoreMenu");
  let menuRollback = null;
  btnFinalizeTask.addEventListener('mousedown', keepComposerFocus);
  btnFinalizeTask.addEventListener('click', () => {
    const view = menuRollback?.view ?? null;
    if (document.activeElement === btnFinalizeTask) btnSessionMore.focus({preventScroll:true});
    sessionMoreMenu.style.display = 'none';
    return runDraftAction('finalize', {view});
  });
  if (btnSessionMore && sessionMoreMenu) {
    btnSessionMore.addEventListener("mousedown", keepComposerFocus);
    btnSessionMore.addEventListener("click", (e) => {
      e.stopPropagation();
      sessionMoreMenu.style.display = sessionMoreMenu.style.display === "block" ? "none" : "block";
      menuRollback = sessionMoreMenu.style.display === "block" ? rollbackSnapshot() : null;
    });
    document.addEventListener("click", () => {
      menuRollback = null;
      if (sessionMoreMenu) sessionMoreMenu.style.display = "none";
    });
  }

  const btnForkSession = document.getElementById("btnForkSession");
  if (btnForkSession) {
    btnForkSession.addEventListener("click", async () => {
      if (sessionMoreMenu) sessionMoreMenu.style.display = "none";
      let title = prompt("请输入要分叉的新会话分支名称:", "探索分支-" + new Date().toLocaleTimeString().replace(/:/g, "-"));
      if (!title || !title.trim()) {
        title = "探索分支-" + new Date().toLocaleTimeString().replace(/:/g, "-");
      }
      btnForkSession.disabled = true;
      try {
        const res = await callNative("dispatchAction", "fork_session:" + title.trim());
        showToast("会话已成功分叉为独立分支: " + title.trim(), "success");
        await fetchState();
        await fetchDiff();
      } finally {
        btnForkSession.disabled = false;
      }
    });
  }

  const btnResetContext = document.getElementById("btnResetContext");
  if (btnResetContext) {
    btnResetContext.addEventListener("click", async () => {
      if (sessionMoreMenu) sessionMoreMenu.style.display = "none";
      btnResetContext.disabled = true;
      try {
        await manageHistory('forget_history');
      } finally {
        btnResetContext.disabled = false;
      }
    });
  }

  const btnRollbackReset = document.getElementById("btnRollbackReset");
  if (btnRollbackReset) {
    btnRollbackReset.addEventListener("mousedown", keepComposerFocus);
    btnRollbackReset.addEventListener("click", async () => {
      const snapshot = menuRollback;
      menuRollback = null;
      if (document.activeElement === btnRollbackReset) btnSessionMore.focus({preventScroll:true});
      if (sessionMoreMenu) sessionMoreMenu.style.display = "none";
      if (snapshot) await discardDrafts(snapshot);
    });
  }

  if (btnToggleWorker) {
    btnToggleWorker.addEventListener("click", async () => {
      const attachment = autoWorkerActive ? null : window.ZanEditor?.architectureAttachment?.('task', '');
      const action = attachment?.architecture ? 'toggle_auto_worker:' + JSON.stringify(attachment) : 'toggle_auto_worker';
      const res = await callNative("dispatchAction", action);
      if (res && res.autoWorkerEnabled !== undefined) {
        updateWorkerButton(res.autoWorkerEnabled);
      }
    });
  }

  // --- 界面弹性收放：工具底座抽屉与左右侧栏一键折叠 ---
  const btnTogglePipeline = document.getElementById("btnTogglePipeline");
  const zanPipelineToolbar = document.getElementById("zanPipelineToolbar");
  if (btnTogglePipeline && zanPipelineToolbar) {
    btnTogglePipeline.addEventListener("click", () => {
      const isHidden = (zanPipelineToolbar.style.display === "none");
      zanPipelineToolbar.style.display = isHidden ? "flex" : "none";
      if (isHidden) {
        btnTogglePipeline.classList.add("btn-primary-soft");
        btnTogglePipeline.textContent = "工具底座 ▴";
      } else {
        btnTogglePipeline.classList.remove("btn-primary-soft");
        btnTogglePipeline.textContent = "工具底座 ▾";
      }
    });
  }

  const btnToggleLeftSidebar = document.getElementById("btnToggleLeftSidebar");
  const sidebarLeft = document.querySelector(".sidebar-left");
  if (btnToggleLeftSidebar && sidebarLeft) {
    const narrowWorkbench = matchMedia('(max-width: 620px)');
    let wideCollapsed = sidebarLeft.classList.contains('collapsed');
    function setSidebarCollapsed(collapsed) {
      sidebarLeft.classList.toggle('collapsed', collapsed);
      btnToggleLeftSidebar.textContent = collapsed ? '◧ 侧栏' : '◨ 侧栏';
      btnToggleLeftSidebar.setAttribute('aria-expanded',String(!collapsed));
    }
    setSidebarCollapsed(narrowWorkbench.matches || wideCollapsed);
    narrowWorkbench.addEventListener('change',()=>setSidebarCollapsed(narrowWorkbench.matches || wideCollapsed));
    btnToggleLeftSidebar.addEventListener('click', () => {
      const collapsed = !sidebarLeft.classList.contains('collapsed');
      if (!narrowWorkbench.matches) wideCollapsed = collapsed;
      setSidebarCollapsed(collapsed);
      window.dispatchEvent(new Event('resize'));
    });
    document.addEventListener('pointerdown',e=>{
      if (narrowWorkbench.matches && !sidebarLeft.contains(e.target) && !btnToggleLeftSidebar.contains(e.target)) setSidebarCollapsed(true);
    });
  }

  const btnToggleRightSidebar = document.getElementById("btnToggleRightSidebar");
  const btnCloseInspector = document.getElementById("btnCloseInspector");
  const sidebarRight = document.querySelector(".sidebar-right");
  function toggleRightSidebar() {
    if (!sidebarRight) return;
    sidebarRight.classList.toggle("collapsed");
    const isCollapsed = sidebarRight.classList.contains("collapsed");
    if (btnToggleRightSidebar) {
      btnToggleRightSidebar.textContent = isCollapsed ? "◨ 变更" : "◧ 变更";
      if (isCollapsed) {
        btnToggleRightSidebar.classList.remove("btn-outline");
        btnToggleRightSidebar.classList.add("btn-ghost");
      } else {
        btnToggleRightSidebar.classList.remove("btn-ghost");
        btnToggleRightSidebar.classList.add("btn-outline");
      }
    }
    window.dispatchEvent(new Event("resize"));
  }
  if (btnToggleRightSidebar) btnToggleRightSidebar.addEventListener("click", toggleRightSidebar);
  if (btnCloseInspector) btnCloseInspector.addEventListener("click", toggleRightSidebar);

  // --- 审查断点：局部 Diff 采纳与时空快照控制 ---
  const btnSelectAllDiff = document.getElementById("btnSelectAllDiff");
  const btnCommitSelected = document.getElementById("btnCommitSelected");
  const btnCreateCheckpoint = document.getElementById("btnCreateCheckpoint");

  const btnReviewSelected = document.getElementById("btnReviewSelected");
  const saveLabel = btnCommitSelected.textContent, reviewLabel = btnReviewSelected.textContent;
  const selectedCount = document.getElementById("vfsSelectedCount");
  function selectedDrafts() {
    return Array.from(dirtyFilesList.querySelectorAll("input:checked"), box => box.value);
  }

  function updateReviewControls() {
    const count = selectedDrafts().length;
    const busy = draftBusy() || !!discardFlight;
    selectedCount.textContent = count;
    btnSelectAllDiff.textContent = count && count === cachedDirtyFiles.length ? "取消全选" : "全选";
    btnSelectAllDiff.disabled = busy || !cachedDirtyFiles.length;
    btnReviewSelected.disabled = busy || !count;
    btnCommitSelected.textContent = draftBusy() && draftFlight.kind === 'selected' ? '保存中…' : saveLabel;
    btnReviewSelected.textContent = draftBusy() && draftFlight.kind === 'review' ? '检查中…' : reviewLabel;
    if (btnRollbackReset) btnRollbackReset.disabled = busy;
    dirtyFilesList.querySelectorAll("input,.btn-discard-file").forEach(control => control.disabled = busy);
    updateTaskControls();
  }

  function selectionChanged() {
    ++reviewTicket;
    draftReview.hidden = !needsReview;
    draftReview.textContent = needsReview ? "草稿已更新，请重新检查所选文件。" : "";
    updateReviewControls();
  }

  dirtyFilesList.addEventListener("change", selectionChanged);
  btnSelectAllDiff.addEventListener("click", () => {
    const all = selectedDrafts().length === cachedDirtyFiles.length;
    dirtyFilesList.querySelectorAll("input").forEach(box => box.checked = !all);
    selectionChanged();
  });

  function showReview(report, ticket, scope = "所选文件") {
    draftReview.hidden = false;
    draftReview.textContent = `${scope} · ${report.blockCount} 处需修复 · ${report.warnCount} 处提醒`;
    const findings = [...report.findings].sort((a,b) => Number(b.severity === "BLOCK") - Number(a.severity === "BLOCK"));
    for (const f of findings) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.severity = f.severity;
      button.title = f.ruleId;
      button.textContent = `${f.severity === "BLOCK" ? "需修复" : "提醒"} · ${f.file}:${f.line} ${f.message}`;
      button.onclick = async () => {
        const loaded = await window.focusDiffInspector(f.file);
        if (ticket !== reviewTicket || !loaded || renderersMod.getCurrentTargetFile() !== f.file) return;
        if (renderersMod.getDiffViewMode() !== "sideBySide") renderersMod.btnDiffSideBySide.click();
        const row = renderersMod.diffTableWrapper.querySelector(`[data-new-line="${Number(f.line)}"]`);
        if (!row) return window.showToast(`第 ${f.line} 行不在当前差异片段中`);
        row.classList.add("review-location");
        row.scrollIntoView({block: "center"});
      };
      draftReview.appendChild(button);
    }
    draftReview.scrollTop = 0;
  }

  function draftConfirmation(paths, deleted, task) {
    const files = paths.map(path => (deleted.has(path) ? '【删除】' : '【写入】') + path);
    const action = task
      ? `验证并完成任务 ${task.id}「${task.title}」？\n验证通过后保存全部草稿，将任务从${topologyMod.taskStateLabels[topologyMod.taskStates.indexOf(formatTaskState(task.state))] || task.state}改为已完成，并同步 TASKS.md。`
      : '确认保存当前工程全部 Agent 草稿？不受勾选范围限制。';
    return `${action}\n全部 ${paths.length} 项，其中删除 ${deleted.size} 项。\n${files.join('\n')}`;
  }

  function conflictText(conflicts) {
    return conflicts?.map(({path, reason}) => `${path} ${reason}`).join('，');
  }

  // A ticket protects the original workspace even if the user leaves this conversation.
  // Only its owner may change controls or consume the command on receipt.
  async function runDraftAction(kind, {command, chat, step, view = draftView} = {}) {
    const review = kind === 'review', selected = review || kind === 'selected';
    const finalize = kind === 'finalize' || step?.actionType === 'commit';
    const saves = finalize || kind === 'selected' || kind === 'commit';
    const probe = kind === 'test' || kind === 'check' || finalize;
    const warn = message => showToast(message, 'warning');
    if (draftBusy() || discardFlight || historyBusy() || attachmentReader || btnSendTaskMsg.disabled ||
        (!review && taskBusy())) return warn('请等待当前操作结束或先暂停托管');
    if (!currentDraftView(view)) return warn('工程、会话或草稿版本未同步，请刷新后重新操作');
    const {projectId, sessionId, revision} = view;
    const {activeProjectRoot:root, activeTask:task, activeSession:session} = cachedDashboardData;
    const taskId = activeTaskId, inputRevision = composerRevision;
    const paths = selected ? selectedDrafts() : cachedDirtyFiles.slice();
    if (selected && !paths.length) return warn('请先勾选文件');
    if (kind === 'selected' && needsReview) return warn('草稿已更新，请重新检查所选文件');
    if (kind === 'commit' && !paths.length) return warn('没有待保存的 Agent 草稿');
    const known = new Set(cachedDirtyFiles);
    if (selected && paths.some(path => !known.has(path))) return warn('所选文件已变化，请刷新后重新选择');
    if ((step || finalize || (kind === 'test' && (!chat || chat.message === '/test'))) &&
        (!task || task.numericId !== taskId || session.taskId !== taskId))
      return warn('请先选择要验证的任务');
    if (finalize && (task.review || cachedDashboardData.taskSyncNotice)) return warn('请先复核任务并同步 TASKS.md');
    if (step && (!Number.isSafeInteger(step.stepId) || !['explore','verify','patch','commit'].includes(step.actionType)))
      return warn('无法确认任务步骤，请刷新后重试');

    const base = {projectId, sessionId, revision};
    const action = review ? 'review_changes' : selected ? 'commit_selected_files' :
      chat ? 'send_task_message' : step ? 'execute_task_step' : 'run_task_probe';
    const request = selected ? {...base, paths:paths.join('|')} : chat ? {...chat, revision} :
      step ? {...base, taskId, stepId:step.stepId} : {...base, taskId, finalize};
    const sameCommand = () => inputRevision === composerRevision && taskMessageInput.value === command &&
      !stagedAttachments.length && !stagedPause && !reviewedQuote && !composerMenu.selected();
    const editor = window.ZanEditor;
    let ticket, result, sync, outcome = 'rejected';
    const flight = draftFlight = {view, kind, running:false};
    const current = () => draftFlight === flight && currentDraftScope(view) &&
      root === cachedDashboardData.activeProjectRoot && taskId === activeTaskId;
    try {
      try {
        if (!review && step?.actionType !== 'explore') {
          if (!editor?.prepareAgentCommit || !editor.finishAgentCommit) return warn('编辑器未就绪，无法核对手动修改');
          const targets = finalize ? [...paths, 'TASKS.md'] : step?.actionType === 'patch'
            ? [...paths, step.targetFile || 'src/App.zan'] : paths;
          const prepared = editor.prepareAgentCommit(root, [...new Set(targets)]);
          if (!prepared?.ok || !prepared.ticket)
            return warn(conflictText(prepared?.conflicts) || prepared?.error || '无法核对手动修改');
          ticket = prepared.ticket;
        }
        if (finalize || kind === 'commit') {
          if (!view.deleted || [...view.deleted].some(path => !known.has(path)))
            return warn('无法核对删除清单，请刷新后重新确认');
          if (!confirm(draftConfirmation(paths, view.deleted, finalize && task))) return;
        }
        if (!current() || !currentDraftView(view) || (command !== undefined && !sameCommand()))
          return warn('会话、草稿或输入已变化，请重新核对');
        flight.running = probe || !!step;
        updateReviewControls();
        const reportTicket = ++reviewTicket;
        outcome = 'unknown';
        result = await waitHistory(callNative('dispatchAction', action + ':' + JSON.stringify(request)),
          '等待操作回执', step?.actionType === 'patch' ? 600000 : 120000);
        flight.running = false;
        const ok = result?.ok === true && !result.error && !result.busy && !result.unknown;
        if (result?.ok === false && !result.unknown && !result.committed && !result.finalized) outcome = 'rejected';
        const optionalExit = chat?.message.startsWith('/test ') && result?.exitCode === undefined;
        if (ok && (review || result.executed === true) && result.committed === (saves ? paths.length : 0) &&
            (review ? !result.finalized : result.finalized === saves) &&
            (!(probe || step?.actionType === 'verify') || result.exitCode === 0 || optionalExit)) {
          // A successful temporary probe has already restored the original bytes.
          outcome = saves ? 'committed' : 'rejected';
        }
        if (current() && reportTicket === reviewTicket && currentDraftView(view)) {
          if (result?.report && (review || result.blocked)) {
            if (selected) needsReview = false;
            showReview(result.report, reportTicket, selected ? '所选文件' : '全部草稿');
          } else if (outcome === 'committed') draftReview.hidden = true;
        }
      } finally {
        if (ticket) {
          try { sync = await editor.finishAgentCommit(ticket, outcome); }
          catch { sync = null; }
        }
      }
      if (!current()) return;
      const conflict = conflictText(sync?.conflicts);
      if (outcome === 'unknown' || result?.ok !== true) {
        const detail = result?.error || (result?.busy ? '任务正在执行' : '操作未确认');
        showToast([conflict, detail, result?.warning, outcome === 'unknown' && '结果待核对，请检查磁盘和草稿，勿重复提交']
          .filter(Boolean).join('。'), 'error');
        await waitHistory(fetchState('poll'), '刷新任务和草稿');
        return;
      }
      if (review) {
        if (result.warning) warn(result.warning);
        return;
      }
      if (command !== undefined && sameCommand()) {
        taskMessageInput.value = '';
        taskMessageInput.dispatchEvent(new Event('input'));
      }
      const refreshed = await waitHistory(fetchState('poll'), '刷新任务和草稿');
      if (!current()) return;
      const message = finalize ? `已保存 ${result.committed} 个文件并完成任务` :
        saves ? `已保存 ${result.committed} 个文件` : step ? `步骤 ${step.stepId} 已执行` :
        `${kind === 'check' ? '检查' : '测试'}通过，未提交，任务状态不变`;
      const notice = refreshed?.error || !currentDraftView(draftView) || (saves && paths.length && draftRevision <= revision)
        ? '请刷新核对最新状态' : '';
      const warning = ticket && !sync ? '编辑器同步失败，请核对磁盘' :
        outcome === 'committed' && sync?.skipped?.length ? `未同步 ${sync.skipped.join('、')}` : '';
      showToast([conflict, result.warning, message, result.report?.warnCount && `有 ${result.report.warnCount} 处提醒`, warning, notice]
        .filter(Boolean).join('，'), conflict || result.warning || warning || notice ? 'warning' : 'success');
    } catch (err) {
      if (current()) warn(err?.message || '操作未确认，请刷新核对');
    } finally {
      if (draftFlight === flight) {
        draftFlight = null;
        updateReviewControls();
      }
    }
  }

  for (const [button, kind] of [[btnReviewSelected,'review'], [btnCommitSelected,'selected']]) {
    button.addEventListener('mousedown', keepComposerFocus);
    button.addEventListener('click', () => runDraftAction(kind));
  }

  if (btnCreateCheckpoint) {
    btnCreateCheckpoint.addEventListener("click", async () => {
      const label = prompt("输入版本备份名称:", "开发节点备份_" + new Date().toLocaleTimeString());
      if (!label) return;
      await callNative("dispatchAction", "create_checkpoint:" + label);
      await fetchState();
      if (window.showToast) window.showToast("✓ 已创建版本备份: " + label);
    });
  }

  // Zan 官方全生命周期流水线快捷动作绑定
  const btnZanScaffold = document.getElementById("btnZanScaffold");
  const btnZanCheck = document.getElementById("btnZanCheck");
  const btnZanTest = document.getElementById("btnZanTest");
  const btnZanPack = document.getElementById("btnZanPack");
  const btnZanBuild = document.getElementById("btnZanBuild");

  function switchInspectorToConsole() {
    const consoleTab = document.querySelector('.inspector-tab[data-pane="console"]');
    if (consoleTab) consoleTab.click();
  }

  if (btnZanScaffold) btnZanScaffold.addEventListener("click", openCreateProjWizard);

  window.ZanPackagePanel.mount(callNative, () => activeProjectId);

  function showProbeNotStarted(name, reason) {
    const detail = reason || '请核对工程状态后重试';
    showToast(`${name}未启动。${detail.replace(/^临时验证未启动，/, '')}`, 'warning');
  }

  // 语法快检 (包含结构化编译器报错诊断与精准行号高亮)
  if (btnZanCheck) {
    btnZanCheck.addEventListener("click", async () => {
      btnZanCheck.textContent = "快检中...";
      btnZanCheck.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_check");
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (res?.executed === false) return showProbeNotStarted('语法快检', res.error);
        if(res?.busy)return showToast(res.error,'warning');
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`✓ Zan 语法与类型快速快检通过 (0 错误, 耗时 ${res.durationMs || 0}ms)`, "success");
        } else {
          showToast(`✗ 语法或类型检查未通过 (ExitCode ${res.exitCode})，请在控制台查看报错`, "error");
          // 解析编译器报错并输出结构化高亮
          if (res.stdout && consoleOutput) {
            const lines = res.stdout.split("\n");
            const errRegex = /^([^:\r\n]+):(\d+):(\d+)?:?\s*(error|warning)?\s*([A-Za-z0-9_]+)?:?\s*(.*)$/;
            let errorCount = 0;
            lines.forEach(line => {
              const m = line.match(errRegex);
              if (m) {
                errorCount++;
                const file = m[1].trim();
                const lineNum = m[2];
                const colNum = m[3] || "1";
                const errCode = m[5] || "";
                const msg = m[6] || "";
                const diagDiv = document.createElement("div");
                diagDiv.style.cssText = "margin: 4px 0; padding: 6px 10px; background: rgba(239, 68, 68, 0.12); border-left: 3px solid var(--red); border-radius: 2px; font-family: monospace; font-size: 11px;";
                const safeLine = Number(lineNum) || 0;
                const safeCol = Number(colNum) || 1;
                diagDiv.innerHTML = `
                  <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="meta-badge font-mono" style="background: var(--red); color: #fff; font-size: 9px; padding: 1px 4px;">${escapeHtml(errCode || "ERROR")}</span>
                    <a href="javascript:void(0)" style="color: var(--accent); text-decoration: underline;" data-ws-file="${escapeHtml(file)}" data-ws-line="${safeLine}" onclick="if(window.viewWorkspaceFile) window.viewWorkspaceFile(this.dataset.wsFile, Number(this.dataset.wsLine))">${escapeHtml(file)}:${safeLine}:${safeCol}</a>
                  </div>
                  <div style="color: var(--text-primary); margin-top: 2px;">${escapeHtml(msg)}</div>
                `;
                consoleOutput.appendChild(diagDiv);
                consoleOutput.scrollTop = consoleOutput.scrollHeight;
              }
            });
          }
        }
        await fetchState();
      } catch (err) {
        showToast("快检执行失败: " + err.message, "error");
      } finally {
        btnZanCheck.textContent = "语法快检";
        btnZanCheck.disabled = false;
      }
    });
  }

  if (btnZanTest) {
    btnZanTest.addEventListener("click", async () => {
      btnZanTest.textContent = "测试中...";
      btnZanTest.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_test");
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (res?.executed === false) return showProbeNotStarted('单元测试', res.error);
        if(res?.busy)return showToast(res.error,'warning');
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`✓ Zan 单元测试套件全部通过 (耗时 ${res.durationMs || 0}ms)`, "success");
        } else {
          showToast(`✗ 单元测试存在未通过用例 (ExitCode ${res.exitCode})`, "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("单元测试执行失败: " + err.message, "error");
      } finally {
        btnZanTest.textContent = "单元测试";
        btnZanTest.disabled = false;
      }
    });
  }

  const btnZanUiAccept = document.getElementById("btnZanUiAccept");
  if (btnZanUiAccept) {
    btnZanUiAccept.addEventListener("click", async () => {
      const mode = prompt("请选择验收模式:\n1: 原生 GUI 布局与无头交互验收 (UiDriver)\n2: 内嵌 Web 资产与服务端 HTTP 探活验收", "1");
      if (!mode) return;
      btnZanUiAccept.textContent = "验收中...";
      btnZanUiAccept.disabled = true;
      try {
        const action = mode.trim() === "2" ? "zan_web_test" : "zan_ui_test";
        const raw = await callNative("dispatchAction", action);
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`✓ 自动化验收通过！${action === "zan_ui_test" ? "UiDriver 控件树与命中区已核验" : "Web 资产与服务探针就绪"}`, "success");
        } else {
          showToast(`✗ 验收未通过: ${res.output || "未产生预期验收产物"}`, "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("自动化验收失败: " + err.message, "error");
      } finally {
        btnZanUiAccept.textContent = "自动化验收";
        btnZanUiAccept.disabled = false;
      }
    });
  }

  if (btnZanPack) {
    btnZanPack.addEventListener("click", async () => {
      btnZanPack.textContent = "打包中...";
      btnZanPack.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_pack_web");
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast("✓ 静态 Web 资源已成功打包至 src/WebAssets.zan", "success");
        } else {
          showToast("资源打包未通过，请检查 tools/PackWeb.zan 脚本", "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("资源打包失败: " + err.message, "error");
      } finally {
        btnZanPack.textContent = "资源打包";
        btnZanPack.disabled = false;
      }
    });
  }

  if (btnZanBuild) {
    btnZanBuild.addEventListener("click", async () => {
      btnZanBuild.textContent = "出包中...";
      btnZanBuild.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_build_release");
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`原生二进制发布出包成功！(耗时 ${res.durationMs || 0}ms)`, "success");
        } else {
          showToast(`出包构建失败 (ExitCode ${res.exitCode})，请在微内核终端查看构建诊断`, "error");
        }
        await fetchState();
      } catch (err) {
        showToast("发布出包执行失败: " + err.message, "error");
      } finally {
        btnZanBuild.textContent = "构建发布";
        btnZanBuild.disabled = false;
      }
    });
  }

  // --- Zan 语言服务 (LSP)、原生调试 (DAP/GDB) 与编译器深度工具链 ---
  const btnZanLsp = document.getElementById("btnZanLsp");
  if (btnZanLsp) {
    btnZanLsp.addEventListener("click", async () => {
      const sym = prompt("请输入要查阅的 Zan 官方标准库或工程符号名 (例如: Form.Create / SafeExec / MemVfs):", "Form.Create");
      if (!sym || !sym.trim()) return;
      btnZanLsp.textContent = "查询中...";
      btnZanLsp.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_lsp_hover:" + sym.trim());
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast(`✓ LSP 符号查阅成功: ${res.symbol}`, "success");
        } else {
          showToast(`LSP: ${res.error || "未找到符号定义"}`, "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("LSP 查询异常: " + err.message, "error");
      } finally {
        btnZanLsp.textContent = "LSP 符号";
        btnZanLsp.disabled = false;
      }
    });
  }

  const btnZanDebug = document.getElementById("btnZanDebug");
  if (btnZanDebug) {
    btnZanDebug.addEventListener("click", async () => {
      const exe = prompt("请输入要运行 GDB 源级回溯与调试分析的可执行文件路径:", "bin/test_runner.exe");
      if (!exe || !exe.trim()) return;
      btnZanDebug.textContent = "调试中...";
      btnZanDebug.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_gdb_bt:" + exe.trim());
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          const crashed = res.crashed ? "检测到崩溃信标并捕获栈帧" : "✓ 目标正常运行退出，无段错误";
          showToast(crashed + ` (捕获 ${res.frames ? res.frames.length : 0} 层栈帧)`, res.crashed ? "warning" : "success");
        } else {
          showToast("调试执行失败: " + (res.error || "未知原因"), "error");
        }
        await fetchState();
      } catch (err) {
        showToast("调试调用异常: " + err.message, "error");
      } finally {
        btnZanDebug.textContent = "GDB/DAP 调试";
        btnZanDebug.disabled = false;
      }
    });
  }

  const btnZanLeaks = document.getElementById("btnZanLeaks");
  if (btnZanLeaks) {
    btnZanLeaks.addEventListener("click", async () => {
      const entry = prompt("请输入要扫描 ARC 内存/对象泄漏的入口源码文件路径:", "tests/verify_harness.zan");
      if (!entry || !entry.trim()) return;
      btnZanLeaks.textContent = "检漏中...";
      btnZanLeaks.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_check_leaks:" + entry.trim());
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          if (res.hasLeak) {
            showToast("编译器检漏探针发现未释放对象，请在控制台查看 allocation 源码行号", "warning");
          } else {
            showToast("✓ ARC 内存健康：零泄漏 (0 unreleased objects)", "success");
          }
        } else {
          showToast("检漏执行失败: " + (res.error || "编译错误"), "error");
        }
        await fetchState();
      } catch (err) {
        showToast("检漏调用异常: " + err.message, "error");
      } finally {
        btnZanLeaks.textContent = "内存检漏";
        btnZanLeaks.disabled = false;
      }
    });
  }

  const btnZanIr = document.getElementById("btnZanIr");
  if (btnZanIr) {
    btnZanIr.addEventListener("click", async () => {
      const file = prompt("请输入要导出 LLVM IR 的 Zan 源文件路径:", "src/App.zan");
      if (!file || !file.trim()) return;
      btnZanIr.textContent = "生成 IR...";
      btnZanIr.disabled = true;
      try {
        const raw = await callNative("dispatchAction", "zan_emit_ir:" + file.trim());
        const res = typeof raw === "string" ? JSON.parse(raw) : raw;
        switchInspectorToConsole();
        if (res.ok) {
          showToast("✓ LLVM IR 导出完成，已输出至微内核终端", "success");
        } else {
          showToast("IR 导出未通过: " + (res.error || "语法错误"), "warning");
        }
        await fetchState();
      } catch (err) {
        showToast("IR 导出异常: " + err.message, "error");
      } finally {
        btnZanIr.textContent = "LLVM IR";
        btnZanIr.disabled = false;
      }
    });
  }

  if (window.zan && window.zan.on) {
    window.zan.on('llm_stream',data=>{
      if(!data?.chunk || (data.scope && data.scope!==historyScope))return;
      if(btnAbortTask)btnAbortTask.style.display='inline-flex';
      transcript.chunk(data);
    });

    window.zan.on("probe_stream", (data) => {
      if (!data || !data.chunk) return;
      if (btnAbortTask) btnAbortTask.style.display = "inline-flex";
      if (kernelLogsList) {
        const li = document.createElement("li");
        li.className = "log-item probe-chunk";
        li.textContent = data.chunk.replace(/\r/g, "");
        kernelLogsList.appendChild(li);
        kernelLogsList.scrollTop = kernelLogsList.scrollHeight;
      }
    });

    window.zan.on("task_aborted", () => {
      transcript.clearLive();
      if (btnAbortTask) btnAbortTask.style.display = "none";
      updateTaskControls();
      fetchState('poll');
    });

    window.zan.on("task_finished", async (ev) => {
      transcript.clearLive();
      if (btnAbortTask) btnAbortTask.style.display = "none";
      updateTaskControls();
      await fetchState('poll');
      await fetchDiff();
      if (window.ZanEditor && typeof window.ZanEditor.checkExternalChanges === "function") {
        window.ZanEditor.checkExternalChanges();
      }
      if (ev && ev.ok === false && ev.error && window.showToast) {
        window.showToast("" + ev.error);
      }
    });

    window.zan.on("worker_tick_finished", async () => {
      await fetchState();
      await fetchDiff();
      if (window.ZanEditor && typeof window.ZanEditor.checkExternalChanges === "function") {
        window.ZanEditor.checkExternalChanges();
      }
    });

    window.zan.on("folder_picked", async (data) => {
      let p = data;
      if (typeof data === "string") {
        try { p = JSON.parse(data); } catch (e) {}
      }
      if (p && p.path) {
        const createModalEl = document.getElementById("modalCreateProj");
        if (createModalEl && createModalEl.style.display !== "none") {
          const parentInput = document.getElementById("createProjParentDir");
          if (parentInput) {
            parentInput.value = p.path;
            parentInput.dispatchEvent(new Event("input"));
          }
          return;
        }
        if (modalAddProj && modalAddProj.style.display !== "none") {
          await setDetectedProject(p.path, p.name);
        } else {
          await mountProjectDirectly(p.path, p.name);
        }
      }
    });
  }

  // Modals
  projectsMod = window.ZanAppProjects.init({
    getActiveProjectId: () => activeProjectId,
    getCachedDashboardData: () => cachedDashboardData,
    getCachedTasks: () => cachedTasks,
    getCurrentActiveSessionId: () => currentActiveSessionId,
    getLastActiveProjectRoot: () => lastActiveProjectRoot,
    getScopeGeneration: () => scopeGeneration,
    incScopeGeneration: () => ++scopeGeneration,
    getSwitchingScope: () => switchingScope,
    incSwitchingScope: () => ++switchingScope,
    decSwitchingScope: () => --switchingScope,
    btnCancelAddProj,
    btnCancelNewTask,
    btnCloseAddProjModal,
    btnCloseNewTaskModal,
    btnOpenNewTaskModal,
    btnRefreshFiles,
    btnSubmitAddProj,
    btnSubmitNewTask,
    btnToggleLeftSidebar,
    callNative: (...a) => callNative(...a),
    cancelDocumentRead: (...a) => cancelDocumentRead(...a),
    closeProjectDrawer: (...a) => closeProjectDrawer(...a),
    editorWorkbenchStage,
    escapeHtml,
    fetchDiff: (...a) => fetchDiff(...a),
    fetchState: (...a) => fetchState(...a),
    fetchTopology: (...a) => fetchTopology(...a),
    fileTreeSearch,
    hideMentionPopup: (...a) => hideMentionPopup(...a),
    modalAddProj,
    modalNewTask,
    newProjName,
    newProjPath,
    newTaskDeps,
    newTaskPri,
    newTaskProbe,
    openCodePreview: (...a) => openCodePreview(...a),
    projectDrawerTrigger,
    projectFilesList,
    sidebarLeft,
    switchSidebarTab: (...a) => switchSidebarTab(...a),
    tabNavFiles,
    taskMessageInput,
    viewFiles,
    viewTopology
  });
  llmHubMod = window.ZanAppLlmHub.init({
    btnCancelLlmConfig,
    btnCloseLlmModal,
    btnOpenLlmModal,
    btnSaveLlmConfig,
    callNative: (...a) => callNative(...a),
    closeAllCustomSelects: (...a) => closeAllCustomSelects(...a),
    contextModelSelect,
    enhanceCustomSelect: (...a) => enhanceCustomSelect(...a),
    escapeHtml,
    fetchState: (...a) => fetchState(...a),
    modalLlmConfig
  });
  // --- 实时流动的 Agent 研发流水线渲染 ---
  const FLOW_STAGES_ORDER = ["architect", "coding", "testing", "auditing", "committing"];
  const FLOW_ROLE_LABELS = {
    architect: "架构师",
    coder: "开发员",
    tester: "测试员",
    auditor: "独立审计官",
    watchdog: "Watchdog",
    idle: "团队就绪"
  };

  function renderLiveFlowBar(flow, teamRoles, isRunning) {
    const bar = document.getElementById("agentFlowBar");
    const pill = document.getElementById("flowRolePill");
    const detail = document.getElementById("flowDetailText");
    if (!bar) return;

    const stage = (flow && flow.stage) ? flow.stage : (isRunning ? "coding" : "idle");
    const role = (flow && flow.role) ? flow.role : "idle";
    const model = (flow && flow.model) ? flow.model : "";
    const taskTitle = (flow && flow.taskTitle) ? flow.taskTitle : "";
    const detailMsg = (flow && flow.detail) ? flow.detail : "";
    bar.setAttribute("data-stage", stage);

    const activeIdx = FLOW_STAGES_ORDER.indexOf(stage);
    const steps = bar.querySelectorAll(".flow-step");
    steps.forEach((el, idx) => {
      el.classList.remove("done", "active", "blocked");
      if (stage === "blocked") {
        if (idx === 2) el.classList.add("blocked");
        else if (idx < 2) el.classList.add("done");
      } else if (activeIdx >= 0) {
        if (idx < activeIdx) el.classList.add("done");
        else if (idx === activeIdx) el.classList.add("active");
      }
    });

    const conns = bar.querySelectorAll(".flow-connector");
    conns.forEach((c, idx) => {
      c.classList.remove("done", "flowing");
      if (activeIdx > idx) c.classList.add("done");
      else if (activeIdx >= 0 && idx === activeIdx) c.classList.add("flowing");
      if (activeIdx === idx + 1) c.classList.add("flowing");
    });

    if (pill) {
      const rLabel = FLOW_ROLE_LABELS[role] || ("" + role);
      if (stage === "idle") {
        pill.textContent = "团队就绪";
      } else if (stage === "blocked") {
        pill.textContent = "阻断/待确认" + (model ? (" · " + model) : "");
      } else {
        pill.textContent = rLabel + (model ? (" · " + model) : "");
      }
    }

    if (pill) pill.title = pill.textContent;
    if (detail) {
      if (stage !== "idle" && (taskTitle || detailMsg)) {
        const prefix = taskTitle ? ("[" + taskTitle + "] ") : "";
        detail.textContent = prefix + detailMsg;
        detail.title = detail.textContent;
      } else if (teamRoles && teamRoles.roles) {
        const archM = teamRoles.roles.architect ? teamRoles.roles.architect.effectiveModel : "";
        const coderM = teamRoles.roles.coder ? teamRoles.roles.coder.effectiveModel : "";
        const auditOn = teamRoles.independentAuditEnabled !== false;
        const tail = detailMsg && detailMsg !== "研发团队待命中" ? (" · 最近: " + detailMsg) : "";
        detail.textContent = "架构师:" + (archM || "-") + " · 开发:" + (coderM || "-") + " · 独立审计:" + (auditOn ? "开启" : "关闭") + tail;
        detail.title = detail.textContent;
      }
    }
  }

  const flowStepsWrap = document.getElementById("flowPipelineSteps");
  if (flowStepsWrap) {
    flowStepsWrap.addEventListener("click", () => {
      if (typeof switchMainMode === "function") switchMainMode("topology");
    });
  }
  const btnFlowOpenTeam = document.getElementById("btnFlowOpenTeam");
  if (btnFlowOpenTeam && modalLlmConfig) {
    btnFlowOpenTeam.addEventListener("click", async () => {
      await loadLlmArchitectureData();
      switchLlmModalTab("team");
      modalLlmConfig.style.display = "flex";
    });
  }

  // 监听窗口最大化状态自适应切换图标 + 实时 Agent 研发环节流转事件
  if (window.zan && window.zan.on) {
    window.zan.on("window_state_changed", (data) => {
      if (data && typeof data.isMaximized === "boolean") {
        setMaximizedIcon(data.isMaximized);
      }
    });
    let phaseRefresh;
    const refreshProgress=()=>{
      if(document.hidden || phaseRefresh)return;
      phaseRefresh=setTimeout(()=>{phaseRefresh=null;fetchState('poll');},180);
    };
    window.zan.on('worker_task_completed',refreshProgress);
    window.zan.on('task_evidence_changed',refreshProgress);
    window.zan.on("agent_flow_stage", (data) => {
      let flow = data;
      if (typeof data === "string") {
        try { flow = JSON.parse(data); } catch (e) {}
      }
      if (flow) renderLiveFlowBar(flow, llmHubMod.getCachedRoleRouting(), flow.stage !== "idle");
      if (flow?.taskId) refreshProgress();
    });
  }

  // Auto polling every 1.5s
  switchMainMode("editor");
  switchSidebarTab("files",true);
  if (sidebarRight && !sidebarRight.classList.contains("collapsed")) {
    toggleRightSidebar();
  }
  fetchState();
  fetchDiff();
  loadLlmArchitectureData();
  // User actions still request immediate updates. Only the background fallback backs off.
  let dashboardTimer;
  function scheduleDashboard() {
    clearTimeout(dashboardTimer);
    const busy = autoWorkerActive || cachedDashboardData?.isTaskRunning || cachedDashboardData?.taskRecheck?.state==='running';
    const delay = document.hidden ? 30000 : busy ? 1500 : 8000;
    dashboardTimer = setTimeout(async () => {
      try { await fetchState(); } finally { scheduleDashboard(); }
    }, delay);
  }
  document.addEventListener('visibilitychange', () => {
    cancelDocumentRead();
    if (!document.hidden) fetchState();
    scheduleDashboard();
  });
  scheduleDashboard();
});
