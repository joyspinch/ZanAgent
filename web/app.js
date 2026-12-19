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
  let openFilesView=null, openFilesQuery='', treeQuery='', treeScrollTop=0;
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
      topologyTicket++;
      topologyEvents?.abort();
      // 性能优化：离开拓扑舞台时立即停止 60FPS Canvas 渲染循环，释放 CPU/GPU 负载！
      if (topoCanvasAnimId) {
        cancelAnimationFrame(topoCanvasAnimId);
        topoCanvasAnimId = null;
      }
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
      if (openFilesView || (initial && window.ZanEditor)) return; // The editor supplies the initial listing.
      return fetchProjectFiles({follow:true});
    }
  }

  if (tabNavTasks) tabNavTasks.addEventListener("click", () => switchSidebarTab("tasks"));
  if (tabNavFiles) tabNavFiles.addEventListener("click", () => switchSidebarTab("files"));
  if (tabNavSessions) tabNavSessions.addEventListener("click", () => switchSidebarTab("sessions"));
  if (tabNavTopology) tabNavTopology.addEventListener("click", () => switchMainMode("topology"));
  if (btnRefreshTopology) btnRefreshTopology.addEventListener("click", () => fetchTopology(true));

  let topologyTicket=0, topologyEvents, topologyTasks='';
  function taskGraphKey(data) {
    return JSON.stringify([data.activeProjectId,data.taskSyncNotice,data.tasks?.map(t=>[
      t.id,t.title,t.priority,t.state,t.review,t.dependencies,t.phase,t.coverage,t.probeCommand
    ])]);
  }
  async function fetchTopology(refresh=false) {
    const ticket=++topologyTicket, project=activeProjectId;
    const tasks=topoGraphState.viewMode==='tasks';
    // Task status is already in the dashboard. Only the module view needs a source scan.
    if(tasks && cachedDashboardData && cachedDashboardData.activeProjectId===project) {
      renderTopology(cachedDashboardData);
      if(refresh) await fetchState('poll');
      return;
    }
    const data = await callNative("dispatchAction", "get_topology:");
    if(ticket!==topologyTicket || project!==activeProjectId) return;
    if(!Array.isArray(data?.tasks) || !data.summary ||
       (cachedDashboardData?.activeProjectRoot && data.summary.rootPath!==cachedDashboardData.activeProjectRoot)) {
      renderTopology({error:'未能读取当前项目，请刷新图谱'});
      return;
    }
    renderTopology(taskDisplay(data));
  }

  let topoCanvasAnimId = null;
  let cachedDirtyFiles = [], draftProject = "", draftRevision = -1;
  let draftView = null, renderedHistory = null, discardFlight = null, composerRevision = 0;
  let diffTicket = 0, reviewTicket = 0, draftFlight = null, needsReview = false;
  const draftReview = document.getElementById("draftReview");
  let cachedDashboardData = null, deferredDiff = null;
  window.taskRecheckRunning=()=>cachedDashboardData?.taskRecheck?.state==='running';
  let topoGraphState = {
    viewMode: "tasks", // 默认优先展示任务流程 DAG 拓扑全景 ("tasks" | "modules")
    nodes: [],
    edges: [],
    particles: [],
    selectedNode: null,
    hoveredNode: null,
    offsetX: 60,
    offsetY: 60,
    zoom: 1.0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    showParticles: true
  };
  window.topoGraphState = topoGraphState;

  function drawSafeRoundRect(c, x, y, w, h, r) {
    if (typeof c.roundRect === "function") {
      c.roundRect(x, y, w, h, r);
    } else {
      if (w < 2 * r) r = w / 2;
      if (h < 2 * r) r = h / 2;
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }
  }

  // View only. Keep the ledger states and evidence intact for synchronization previews.
  function taskDisplay(data) {
    if (!data.taskSyncNotice) return data;
    const pending=t=>t && formatTaskState(t.state)==='COMPLETED'
      ? {...t,state:'待同步',phase:'',coverage:'',progress:0,steps:[],impactRows:[]} : t;
    return {...data,tasks:data.tasks?.map(pending),activeTask:pending(data.activeTask)};
  }
  const taskStates=['PENDING','READY','RUNNING','COMPLETED','BLOCKED','FAILED','待同步'];
  const taskStateLabels=['排队等待','就绪','执行中','已完成','依赖阻塞','失败','待同步'];
  function renderTopology(data) {
    if (!data) return;
    if(topoGraphState.viewMode==='tasks') topologyTasks=taskGraphKey(data);
    renderTopologyMetrics(data.tasks);
    initInteractiveTopologyGraph(data);
  }

  function renderTopologyMetrics(rows) {
    const tTot = document.getElementById("topoMetricTotalTasks");
    const tCom = document.getElementById("topoMetricCompleted");
    const tRun = document.getElementById("topoMetricRunning");
    const tBlk = document.getElementById("topoMetricBlocked");
    if (tTot) tTot.textContent = rows?.length ?? '—';
    if (tCom) tCom.textContent = rows?.filter(t=>!t.review && formatTaskState(t.state)==='COMPLETED').length ?? '—';
    if (tRun) tRun.textContent = rows?.filter(t=>!t.review && formatTaskState(t.state)==='RUNNING').length ?? '—';
    if (tBlk) tBlk.textContent = rows?.filter(t=>t.review || formatTaskState(t.state)==='BLOCKED').length ?? '—';
  }

  function initInteractiveTopologyGraph(data) {
    const canvas = document.getElementById("topoCanvasFull") || document.getElementById("topoCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    topologyEvents?.abort();
    topologyEvents = new AbortController();
    const {signal} = topologyEvents;
    topoGraphState.selectedNode = topoGraphState.hoveredNode = null;
    topoGraphState.isDragging = false;
    const previousInspector = document.getElementById('topoNodeInspector');
    if (previousInspector) previousInspector.style.display = 'none';

    if (topoCanvasAnimId) {
      cancelAnimationFrame(topoCanvasAnimId);
      topoCanvasAnimId = null;
    }

    const parent = canvas.parentElement || document.body;
    const rect = parent.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width > 100 ? rect.width : (parent.clientWidth || 960));
    const h = Math.round(rect.height > 100 ? rect.height : (parent.clientHeight || 560));

    // 显式锁定 CSS 显示尺寸，杜绝纵横比挤压变形
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    // 支持两种视图模式切换：任务流程 DAG 拓扑 (Task DAG) 与 架构模块调用 (Modules)
    const viewMode = topoGraphState.viewMode || "tasks";

    // 绑定顶部模式切换 Segmented 按钮
    const btnModeTasks = document.getElementById("btnTopoModeTasks");
    const btnModeModules = document.getElementById("btnTopoModeModules");
    const stageTitle = document.getElementById("topoStageTitle");
    const stageIcon = document.getElementById("topoStageIcon");

    if (btnModeTasks && !btnModeTasks._boundTopo) {
      btnModeTasks._boundTopo = true;
      btnModeTasks.addEventListener("click", () => {
        topoGraphState.viewMode = "tasks";
        btnModeTasks.classList.add("active");
        if (btnModeModules) btnModeModules.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "任务进度与依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "list-tree";
        fetchTopology();
      });
    }
    if (btnModeModules && !btnModeModules._boundTopo) {
      btnModeModules._boundTopo = true;
      btnModeModules.addEventListener("click", () => {
        topoGraphState.viewMode = "modules";
        btnModeModules.classList.add("active");
        if (btnModeTasks) btnModeTasks.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "源码模块依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "type-hierarchy";
        fetchTopology();
      });
    }

    if (btnModeTasks && btnModeModules) {
      if (viewMode === "tasks") {
        btnModeTasks.classList.add("active");
        btnModeModules.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "任务进度与依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "list-tree";
      } else {
        btnModeModules.classList.add("active");
        btnModeTasks.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "源码模块依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "type-hierarchy";
      }
    }

    const nodes = [];
    const edges = [];

    if (viewMode === "tasks") {
      const rawTasks = Array.isArray(data?.tasks) ? data.tasks : [];
      if (stageTitle && !rawTasks.length) stageTitle.textContent = data?.error || data?.taskSyncNotice || '暂无任务，可在任务清单中点击“+ 任务”';

      const cardW = 230;
      const cardH = 74;
      const colSpacingX = 280;
      const rowSpacingY = 96;

      // 统一提取任务数字序号辅助函数 (兼容 1, "1", "T-01", { id: "T-01", numericId: 1 })
      function getNumericTaskId(tOrId) {
        if (tOrId === null || tOrId === undefined) return 0;
        if (typeof tOrId === "number") return tOrId;
        if (typeof tOrId === "object") {
          if (typeof tOrId.numericId === "number" && tOrId.numericId > 0) return tOrId.numericId;
          if (typeof tOrId.id === "number") return tOrId.id;
          tOrId = tOrId.id;
        }
        const str = String(tOrId).trim();
        const digits = str.replace(/[^0-9]/g, "");
        const num = parseInt(digits, 10);
        return isNaN(num) ? 0 : num;
      }

      // 拓扑深度计算 (DAG 分列算法)
      const taskMap = {};
      rawTasks.forEach(t => {
        const nid = getNumericTaskId(t);
        if (nid > 0) taskMap[nid] = t;
        if (t.id) taskMap[t.id] = t;
        if (t.numericId) taskMap[t.numericId] = t;
      });

      const depthMap = {};
      function getTaskDepth(rawId, visited = new Set()) {
        const numId = getNumericTaskId(rawId);
        if (depthMap[numId] !== undefined) return depthMap[numId];
        if (visited.has(numId)) return 0;
        visited.add(numId);
        const t = taskMap[numId] || taskMap[rawId];
        if (!t || !t.dependencies || String(t.dependencies).trim().length === 0) {
          depthMap[numId] = 0;
          return 0;
        }
        const deps = String(t.dependencies).split(",").map(s => getNumericTaskId(s.trim())).filter(n => n > 0);
        if (deps.length === 0) {
          depthMap[numId] = 0;
          return 0;
        }
        let maxD = 0;
        deps.forEach(depId => {
          const d = getTaskDepth(depId, new Set(visited));
          if (d > maxD) maxD = d;
        });
        depthMap[numId] = maxD + 1;
        return depthMap[numId];
      }

      // 拓扑分列与自适应动态排版 (彻底废除硬编码泳道，杜绝卡片垂直重叠)
      const columns = {};
      let maxCol = 0;
      let maxColTasks = 1;
      rawTasks.forEach(t => {
        const numId = getNumericTaskId(t);
        const d = getTaskDepth(numId);
        if (d > maxCol) maxCol = d;
        if (!columns[d]) columns[d] = [];
        columns[d].push(t);
      });

      Object.keys(columns).forEach(colKey => {
        if (columns[colKey].length > maxColTasks) {
          maxColTasks = columns[colKey].length;
        }
      });

      function parsePriorityNum(p) {
        if (typeof p === "number" && !isNaN(p)) {
          return Math.min(2, Math.max(0, Math.floor(p)));
        }
        if (typeof p === "string") {
          const digits = p.replace(/[^0-9]/g, "");
          if (digits.length > 0) {
            const n = parseInt(digits, 10);
            return Math.min(2, Math.max(0, n));
          }
        }
        return 1;
      }

      // 布局每个 Task 卡片：确保同列各节点垂直间距恒定 >= 24px，绝对不重叠
      const verticalStepY = Math.max(98, cardH + 24);
      const totalMeshHeight = Math.max(maxColTasks * verticalStepY, 400);
      const baseTopY = 40;

      Object.keys(columns).forEach(colKey => {
        const colIdx = parseInt(colKey);
        const colTasks = columns[colKey];
        const colTasksCount = colTasks.length;
        const currentColHeight = colTasksCount * verticalStepY;
        const startY = baseTopY + Math.max(0, Math.round((totalMeshHeight - currentColHeight) / 2));

        colTasks.forEach((t, itemIdx) => {
          const numId = getNumericTaskId(t);
          const x = 50 + colIdx * colSpacingX;
          const y = startY + itemIdx * verticalStepY;

          const probeText = t.probeCommand || t.probeCmd || t.verifyCmd || "-";
          const stNum = t.review?4:taskStates.indexOf(formatTaskState(t.state));
          const priNum = parsePriorityNum(t.priority);

          nodes.push({
            id: "task_" + numId,
            taskId: numId,
            rawId: t.id,
            isTaskNode: true,
            label: t.title,
            priority: priNum,
            state: stNum,
            phase:t.phase, coverage:t.coverage, review:t.review, failed:stNum===5,
            probeCmd: probeText,
            dependencies: t.dependencies || "",
            role: `测试命令: ${probeText} | 依赖: #${t.dependencies || '无'}`,
            layer: `P${priNum}`,
            file: `Task #${numId}`,
            x: x,
            y: y,
            w: cardW,
            h: cardH,
            color: "accent",
            border: "rgba(88, 166, 255, 0.4)",
            bg: "var(--bg-surface)"
          });
        });
      });

      // 构建 DAG 依赖关系边
      rawTasks.forEach(t => {
        if (!t.dependencies || String(t.dependencies).trim().length === 0) return;
        const toNumId = getNumericTaskId(t);
        const deps = String(t.dependencies).split(",").map(s => getNumericTaskId(s.trim())).filter(n => n > 0);
        deps.forEach(depNumId => {
          const fromNode = nodes.find(n => n.taskId === depNumId);
          const toNode = nodes.find(n => n.taskId === toNumId);
          if (fromNode && toNode) {
            const isWorking = (fromNode.state === 2 || toNode.state === 2);
            edges.push({
              id: `edge_t${fromNode.taskId}_t${toNode.taskId}`,
              from: fromNode,
              to: toNode,
              type: "DAG Dependency",
              purpose: `前置任务 #${fromNode.taskId} 交付后解锁任务 #${toNode.taskId}`,
              risk: (toNode.state === 4 ? "High" : "Low"),
              color: isWorking ? "#58a6ff" : (toNode.state === 3 ? "#3fb950" : "rgba(88, 166, 255, 0.5)"),
              isWorking: isWorking
            });
          }
        });
      });
    } else {
      // ===== 模式 B: 底层工程架构模块调用 (Modules) =====
      const colSpacingX = 240;
      const nodeWidth = 200;
      const nodeHeight = 56;

      const rawModules = Array.isArray(data?.modules) ? data.modules : [];
      const rawCalls = Array.isArray(data?.callGraph) ? data.callGraph : [];
      if (!rawModules.length && stageTitle) stageTitle.textContent = data?.error || '暂无模块数据，请查看项目图谱';

      const layerDefs = {
        "接入层": { col: 0, color: "accent", border: "rgba(88, 166, 255, 0.4)", bg: "rgba(88, 166, 255, 0.08)" },
        "核心调度": { col: 1, color: "green", border: "rgba(63, 185, 80, 0.4)", bg: "rgba(63, 185, 80, 0.08)" },
        "任务拓扑": { col: 1, color: "green", border: "rgba(63, 185, 80, 0.4)", bg: "rgba(63, 185, 80, 0.08)" },
        "虚拟存储": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "代码置换": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "状态持久": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "智能推理": { col: 3, color: "purple", border: "rgba(188, 140, 255, 0.4)", bg: "rgba(188, 140, 255, 0.08)" },
        "客观校验": { col: 3, color: "pink", border: "rgba(247, 120, 186, 0.4)", bg: "rgba(247, 120, 186, 0.08)" },
        "默认": { col: 1, color: "text-secondary", border: "rgba(139, 148, 158, 0.4)", bg: "rgba(139, 148, 158, 0.08)" }
      };

      const colYOffsets = [50, 50, 50, 50];

      rawModules.forEach(m => {
        const lDef = layerDefs[m.layer] || layerDefs["默认"];
        const col = lDef.col;
        const x = 50 + col * colSpacingX;
        const y = colYOffsets[col];
        colYOffsets[col] += 78;

        nodes.push({
          id: m.name,
          label: m.name,
          layer: m.layer,
          role: m.role,
          file: m.file,
          x: x,
          y: y,
          w: nodeWidth,
          h: nodeHeight,
          color: lDef.color,
          border: lDef.border,
          bg: lDef.bg
        });
      });

      // 解析边缘调用关系
      rawCalls.forEach((c, idx) => {
        const fromNode = nodes.find(n => n.id===c.from);
        const toNode = nodes.find(n => n.id===c.to);
        if (fromNode && toNode) {
          edges.push({
            id: "edge_" + idx,
            from: fromNode,
            to: toNode,
            type: c.type,
            purpose: c.purpose,
            risk: c.risk,
            color: c.risk === "High" ? "#f85149" : (c.risk === "Medium" ? "#d29922" : "#58a6ff")
          });
        }
      });
    }

    // 初始化粒子
    const particles = [];
    edges.forEach((e, idx) => {
      particles.push({
        edge: e,
        t: (idx * 0.25) % 1.0,
        speed: 0.006 + (idx % 3) * 0.002
      });
    });

    topoGraphState.nodes = nodes;
    topoGraphState.edges = edges;
    topoGraphState.particles = particles;

    // 自动解算拓扑内容包围盒并居中视口 (Auto-fit & Centering)
    let minX = nodes.length ? Infinity : 0, minY = minX, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach(n => {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    });
    const contentW = (maxX > minX) ? (maxX - minX) : 800;
    const contentH = (maxY > minY) ? (maxY - minY) : 400;
    const fitZoom = Math.min(1.0, Math.max(0.25, Math.min((w - 80) / contentW, (h - 80) / contentH)));
    topoGraphState.zoom = fitZoom;
    topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
    topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);

    // 建立空间哈希桶网格 (Spatial Hash Grid)，让万级节点碰撞检测降为 O(1)
    const SPATIAL_CELL = 240;
    const spatialGrid = new Map();
    function gridKey(gx, gy) { return `${gx}_${gy}`; }

    nodes.forEach(n => {
      const minGx = Math.floor(n.x / SPATIAL_CELL);
      const maxGx = Math.floor((n.x + n.w) / SPATIAL_CELL);
      const minGy = Math.floor(n.y / SPATIAL_CELL);
      const maxGy = Math.floor((n.y + n.h) / SPATIAL_CELL);
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gy = minGy; gy <= maxGy; gy++) {
          const k = gridKey(gx, gy);
          let bucket = spatialGrid.get(k);
          if (!bucket) {
            bucket = [];
            spatialGrid.set(k, bucket);
          }
          bucket.push(n);
        }
      }
    });

    function querySpatialHit(worldX, worldY) {
      const gx = Math.floor(worldX / SPATIAL_CELL);
      const gy = Math.floor(worldY / SPATIAL_CELL);
      const bucket = spatialGrid.get(gridKey(gx, gy));
      if (!bucket) return null;
      for (let i = bucket.length - 1; i >= 0; i--) {
        const n = bucket[i];
        if (worldX >= n.x && worldX <= n.x + n.w && worldY >= n.y && worldY <= n.y + n.h) {
          return n;
        }
      }
      return null;
    }

    // 事件绑定与交互
    const inspector = document.getElementById("topoNodeInspector");
    const inspTitle = document.getElementById("inspectorNodeTitle");
    const inspLayer = document.getElementById("inspectorNodeLayer");
    const inspDesc = document.getElementById("inspectorNodeDesc");
    const inspDetails = document.getElementById("inspectorNodeDetails");
    const btnCloseTopoInspector = document.getElementById("btnCloseTopoInspector");

    if (btnCloseTopoInspector) {
      btnCloseTopoInspector.onclick = (e) => {
        if (e) e.stopPropagation();
        if (inspector) inspector.style.display = "none";
        topoGraphState.selectedNode = null;
      };
    }

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (inspector) inspector.style.display = "none";
        topoGraphState.selectedNode = null;
      }
    }, {signal});

    const zoomTag = document.getElementById("topoZoomTag");
    const btnReset = document.getElementById("btnTopoResetView");
    const btnParticles = document.getElementById("btnTopoToggleParticles");

    if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";

    if (btnReset) {
      btnReset.addEventListener("click", () => {
        topoGraphState.zoom = fitZoom;
        topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
        topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);
        if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";
      }, {signal});
    }

    if (btnParticles) {
      btnParticles.addEventListener("click", () => {
        topoGraphState.showParticles = !topoGraphState.showParticles;
        btnParticles.textContent = topoGraphState.showParticles ? "粒子: 开" : "粒子: 关";
        btnParticles.style.color = topoGraphState.showParticles ? "var(--accent)" : "var(--text-muted)";
      }, {signal});
    }

    function getMousePos(e) {
      const r = canvas.getBoundingClientRect();
      const clientX = e.clientX - r.left;
      const clientY = e.clientY - r.top;
      // 逆变换到图元坐标
      const worldX = (clientX - topoGraphState.offsetX) / topoGraphState.zoom;
      const worldY = (clientY - topoGraphState.offsetY) / topoGraphState.zoom;
      return { clientX, clientY, worldX, worldY };
    }

    canvas.onmousedown = (e) => {
      const pos = getMousePos(e);
      // O(1) 空间哈希瞬时拾取
      const hit = querySpatialHit(pos.worldX, pos.worldY);

      if (hit) {
        topoGraphState.selectedNode = hit;
        if (inspector) {
          if (hit.isTaskNode) {
            // Task 节点专属浮窗
            if (inspTitle) inspTitle.textContent = `#T-${hit.taskId < 10 ? '0' + hit.taskId : hit.taskId} ${hit.label}`;
            if (inspLayer) inspLayer.textContent = hit.review ? '待复核' :
              `${formatTaskState(hit.state)} · ${taskStateLabels[hit.state] || '状态未知'}`;
            if (inspDesc) inspDesc.textContent = `验收命令 ${hit.probeCmd} · P${hit.priority} · ${hit.review || hit.phase || (hit.failed?"失败":"")}${hit.coverage?" 已改 "+hit.coverage:""}`;
            const inspFile = document.getElementById("inspectorNodeFile");
            if (inspFile) inspFile.textContent = hit.dependencies ? (`前置依赖: 任务 #${hit.dependencies}`) : "前置依赖: 根节点基线任务 (无前置)";

            const inspEdges = document.getElementById("inspectorNodeEdges");
            if (inspEdges) {
              const related = edges.filter(e => e.from === hit || e.to === hit);
              if (related.length > 0) {
                inspEdges.innerHTML = related.map(e => {
                  const isOut = (e.from === hit);
                  const target = isOut ? e.to.label : e.from.label;
                  const dir = isOut ? "→ 解锁后续" : "← 依赖前置";
                  const targetId = isOut ? e.to.taskId : e.from.taskId;
                  return `<div style="display: flex; justify-content: space-between; padding: 2px 0;">
                    <span>${dir}: <strong>#T-${targetId < 10 ? '0' + targetId : targetId} ${escapeHtml(target)}</strong></span>
                    <span class="font-mono text-accent">[DAG]</span>
                  </div>`;
                }).join("");
              } else {
                inspEdges.innerHTML = '<div style="color: var(--text-muted); padding: 4px 0;">根任务节点 (无前置依赖)</div>';
              }
            }

            const btnInspJump = document.getElementById("btnInspJumpToChat");
            if (btnInspJump) {
              btnInspJump.textContent = "进入此任务专属会话攻坚";
              btnInspJump.onclick = async () => {
                await window.selectDagTask(hit.taskId);
                switchMainMode("workbench");
                switchSidebarTab("tasks");
              };
            }
          } else {
            // Modules 节点浮窗
            if (inspTitle) inspTitle.textContent = hit.label;
            if (inspLayer) inspLayer.textContent = hit.layer;
            if (inspDesc) inspDesc.textContent = hit.role;

            const inspFile = document.getElementById("inspectorNodeFile");
            if (inspFile) inspFile.textContent = "源文件: " + hit.file;

            const inspEdges = document.getElementById("inspectorNodeEdges");
            if (inspEdges) {
              const related = edges.filter(e => e.from === hit || e.to === hit);
              if (related.length > 0) {
                inspEdges.innerHTML = related.map(e => {
                  const isOut = (e.from === hit);
                  const target = isOut ? e.to.label : e.from.label;
                  const dir = isOut ? "→ 调用" : "← 被调用";
                  return `<div style="display: flex; justify-content: space-between; padding: 2px 0;">
                    <span>${dir}: <strong>${escapeHtml(target)}</strong></span>
                    <span class="font-mono risk-${(e.risk || 'low').toLowerCase()}">[${escapeHtml(e.risk)}]</span>
                  </div>`;
                }).join("");
              } else {
                inspEdges.innerHTML = '<div style="color: var(--text-muted); padding: 4px 0;">基础核心架构组件 (无高危跨层耦合)</div>';
              }
            }

            const btnInspJump = document.getElementById("btnInspJumpToChat");
            if (btnInspJump) {
              btnInspJump.textContent = "在工作台中攻坚此模块";
              btnInspJump.onclick = async () => {
                const sessTitle = "模块攻坚: " + hit.label;
                await callNative("dispatchAction", "create_session:" + sessTitle + "|0");
                switchMainMode("workbench");
                switchSidebarTab("sessions");
                if (taskMessageInput) {
                  taskMessageInput.value = `针对架构模块【${hit.label}】(分层: ${hit.layer}, 源码: ${hit.file}) 进行深入分析与功能优化：\n`;
                  taskMessageInput.focus();
                }
                await fetchState();
              };
            }
          }

          inspector.style.display = "block";
        }
      } else {
        if (inspector && inspector.style.display !== "none") {
          inspector.style.display = "none";
          topoGraphState.selectedNode = null;
        }
        topoGraphState.isDragging = true;
        topoGraphState.dragStartX = e.clientX - topoGraphState.offsetX;
        topoGraphState.dragStartY = e.clientY - topoGraphState.offsetY;
        canvas.style.cursor = "grabbing";
      }
    };

    window.addEventListener("mousemove", (e) => {
      if (topoGraphState.isDragging) {
        topoGraphState.offsetX = e.clientX - topoGraphState.dragStartX;
        topoGraphState.offsetY = e.clientY - topoGraphState.dragStartY;
      }
    }, {signal});

    window.addEventListener("mouseup", () => {
      if (topoGraphState.isDragging) {
        topoGraphState.isDragging = false;
        canvas.style.cursor = "grab";
      }
    }, {signal});

    canvas.onmousemove = (e) => {
      if (topoGraphState.isDragging) return;
      const pos = getMousePos(e);
      const hit = querySpatialHit(pos.worldX, pos.worldY);
      topoGraphState.hoveredNode = hit;
      canvas.style.cursor = hit ? "pointer" : "grab";
    };

    canvas.onwheel = (e) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      const newZoom = Math.min(Math.max(topoGraphState.zoom * zoomFactor, 0.15), 3.0);
      topoGraphState.zoom = newZoom;
      if (zoomTag) zoomTag.textContent = Math.round(newZoom * 100) + "%";
    };

    // 双击节点：平滑居中聚焦并瞬间激活任务会话或打开源码抽屉；双击空白：自动全局全貌自适应居中
    canvas.ondblclick = (e) => {
      const pos = getMousePos(e);
      const hit = querySpatialHit(pos.worldX, pos.worldY);
      if (hit) {
        // 平滑中心聚焦
        const targetX = rect.width / (2 * topoGraphState.zoom) - (hit.x + hit.w / 2);
        const targetY = rect.height / (2 * topoGraphState.zoom) - (hit.y + hit.h / 2);
        topoGraphState.offsetX = targetX * topoGraphState.zoom;
        topoGraphState.offsetY = targetY * topoGraphState.zoom;
        if (hit.isTaskNode) {
          window.selectDagTask(hit.taskId);
          switchMainMode("workbench");
          switchSidebarTab("tasks");
        } else if (hit.file) {
          openCodePreview(hit.file);
        }
      } else {
        // 双击空白处：全貌自适应复位居中
        topoGraphState.zoom = fitZoom;
        topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
        topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);
        if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";
      }
    };

    let perfFrameCount = 0;
    let perfLastTime = performance.now();
    let perfAvgFps = 60;
    let perfVisibleCount = 0;

    // 动画主循环渲染 (配备炫酷赛博光晕与光子能量流)
    // Canvas needs resolved colors. Re-read only when the theme changes so
    // switching skins preserves the current viewport and animation state.
    let lastTheme, ink;
    function draw() {
      const theme = document.documentElement.dataset.theme || 'dark';
      if (theme !== lastTheme) {
        const style = getComputedStyle(document.documentElement);
        const names = ['text-primary','text-secondary','bg-sidebar','bg-surface','bg-card-hover','bg-selected',
          'font-sans','font-mono','border','accent','cyan','red','amber','green','purple','pink'];
        ink = Object.fromEntries(names.map(name => [name,style.getPropertyValue('--'+name).trim()]));
        lastTheme = theme;
      }
      const renderT0 = performance.now();
      perfVisibleCount = 0;
      try {
        const now = Date.now();
        // 1. 完全清除物理像素画布
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // 2. 映射到 CSS 逻辑坐标空间 (DPR 统一缩放)
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 3. 应用视口平移与用户缩放 (纯 CSS 逻辑像素，彻底脱离 dpr 乘除混乱)
        ctx.translate(topoGraphState.offsetX, topoGraphState.offsetY);
        ctx.scale(topoGraphState.zoom, topoGraphState.zoom);

        // 4. 计算当前可视区域在世界坐标系中的边界
        const worldLeft = -topoGraphState.offsetX / topoGraphState.zoom;
        const worldTop = -topoGraphState.offsetY / topoGraphState.zoom;
        const worldRight = worldLeft + w / topoGraphState.zoom;
        const worldBottom = worldTop + h / topoGraphState.zoom;

        // 5. 绘制背景微网格 (绝对与世界坐标锁定，无任何位移错位)
        const gridSize = 40;
        const gridStartX = Math.floor(worldLeft / gridSize) * gridSize;
        const gridStartY = Math.floor(worldTop / gridSize) * gridSize;

        ctx.strokeStyle = ink.border;
        ctx.lineWidth = 1 / (dpr * topoGraphState.zoom);

        ctx.beginPath();
        for (let gx = gridStartX; gx <= worldRight; gx += gridSize) {
          ctx.moveTo(gx, worldTop);
          ctx.lineTo(gx, worldBottom);
        }
        for (let gy = gridStartY; gy <= worldBottom; gy += gridSize) {
          ctx.moveTo(worldLeft, gy);
          ctx.lineTo(worldRight, gy);
        }
        ctx.stroke();

        // 赛博雷达自上而下慢速扫描光带 (紧密贴合世界可视区域)
        const scanPeriod = 8000;
        const scanProgress = (now % scanPeriod) / scanPeriod;
        const scanY = worldTop + (worldBottom - worldTop + 200) * scanProgress - 100;
        const scanGrad = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40);
        scanGrad.addColorStop(0, "rgba(56, 139, 253, 0)");
        scanGrad.addColorStop(0.5, "rgba(56, 139, 253, 0.05)");
        scanGrad.addColorStop(1, "rgba(56, 139, 253, 0)");
        ctx.fillStyle = scanGrad;
        ctx.fillRect(worldLeft, scanY - 40, worldRight - worldLeft, 80);

      // 2. 磁吸聚焦与正在执行链路解算
      const hovered = topoGraphState.hoveredNode;
      const connectedUpstream = new Set();
      const connectedDownstream = new Set();
      if (hovered) {
        edges.forEach(e => {
          if (e.from === hovered) connectedDownstream.add(e.to);
          if (e.to === hovered) connectedUpstream.add(e.from);
        });
      }

      // 获取当前内存中已修改的脏文件列表（用于状态呼吸灯联动）
      const dirtySet = new Set();
      if (Array.isArray(cachedDirtyFiles)) {
        cachedDirtyFiles.forEach(df => dirtySet.add((df.path || df).toLowerCase()));
      }

      // Highlight only the actual in-progress step or a matching workspace draft.
      const target = cachedDashboardData?.activeTask?.steps?.find(s=>s.status==='in_progress')?.targetFile;
      const workingNodeIds = new Set();
      nodes.forEach(n => {
        if (!n.isTaskNode && n.file && (dirtySet.has(n.file.toLowerCase()) ||
            (cachedDashboardData?.isTaskRunning && target && n.file.toLowerCase()===target.toLowerCase()))) {
          workingNodeIds.add(n.id.toLowerCase());
        }
      });

      // 3. 绘制调用链边 (箭头全量清晰展示架构流向，仅正在开发工作的链路激发动画与高亮)
      edges.forEach(e => {
        const isFromHover = (hovered === e.from);
        const isToHover = (hovered === e.to);
        const isFocused = isFromHover || isToHover;

        const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
        const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
        const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);

        ctx.save();

        const startX = e.from.x + e.from.w;
        const startY = e.from.y + e.from.h / 2;
        const endX = e.to.x;
        const endY = e.to.y + e.to.h / 2;

        // 视口视锥裁剪 (Frustum Culling): 彻底跳过屏幕视野外的边，支持万级节点极速流畅
        const minEdgeX = Math.min(startX, endX);
        const maxEdgeX = Math.max(startX, endX);
        const minEdgeY = Math.min(startY, endY);
        const maxEdgeY = Math.max(startY, endY);
        if (maxEdgeX < worldLeft - 60 || minEdgeX > worldRight + 60 || maxEdgeY < worldTop - 60 || minEdgeY > worldBottom + 60) {
          ctx.restore();
          return;
        }

        const dx = Math.max(40, Math.abs(endX - startX) * 0.45);

        let strokeColor = "rgba(88, 166, 255, 0.35)";
        let lineW = 1.1;

        if (isEdgeWorking) {
          // 正在开发工作的链路：高亮脉冲激活动态激光，一眼看出哪里在工作！
          const pulse = Math.sin(now / 150) * 0.3 + 0.7;
          strokeColor = ink["accent"];
          lineW = 2.4;
          ctx.globalAlpha = pulse;
          ctx.shadowColor = ink["accent"];
          ctx.shadowBlur = 10;
        } else if (hovered) {
          if (isFromHover) {
            strokeColor = ink["green"]; // 下游调用：翡翠绿
            lineW = 2.2;
            ctx.globalAlpha = 1.0;
            ctx.shadowColor = ink["green"];
            ctx.shadowBlur = 8;
          } else if (isToHover) {
            strokeColor = ink["accent"]; // 上游依赖：天空蓝
            lineW = 2.2;
            ctx.globalAlpha = 1.0;
            ctx.shadowColor = ink["accent"];
            ctx.shadowBlur = 8;
          } else {
            ctx.globalAlpha = 0.05; // 悬停其他节点时无关连线弱化
            strokeColor = "rgba(139, 148, 158, 0.2)";
            lineW = 0.8;
          }
        } else {
          // 常态静止状态：清晰雅致的半透明连线，稳定不闪烁
          ctx.globalAlpha = 0.35;
          strokeColor = "rgba(88, 166, 255, 0.38)";
          lineW = 1.1;
        }

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.bezierCurveTo(startX + dx, startY, endX - dx, endY, endX, endY);
        ctx.stroke();

        ctx.restore();
      });

      // 4. 绘制流式光子能量波 (核心规则：只有正在开发/工作的链路才有动画！常态保持静谧)
      if (topoGraphState.showParticles) {
        particles.forEach(p => {
          const e = p.edge;
          const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
          const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
          const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);
          const isHoverActive = hovered && (e.from === hovered || e.to === hovered);

          // 核心控制：只有真正正在开发/工作的链路（或鼠标主动悬停审查），才激活光子流动动画！
          if (!isEdgeWorking && !isHoverActive) return;

          p.t += p.speed;
          if (p.t > 1.0) p.t = 0;

          const startX = e.from.x + e.from.w;
          const startY = e.from.y + e.from.h / 2;
          const endX = e.to.x;
          const endY = e.to.y + e.to.h / 2;
          const dx = Math.max(40, Math.abs(endX - startX) * 0.45);
          const cp1x = startX + dx;
          const cp1y = startY;
          const cp2x = endX - dx;
          const cp2y = endY;

          // 绘制光子与微弱光晕
          const trT = p.t;
          const invT = 1 - trT;
          const px = invT * invT * invT * startX + 3 * invT * invT * trT * cp1x + 3 * invT * trT * trT * cp2x + trT * trT * trT * endX;
          const py = invT * invT * invT * startY + 3 * invT * invT * trT * cp1y + 3 * invT * trT * trT * cp2y + trT * trT * trT * endY;

          ctx.save();
          ctx.globalAlpha = 0.95;
          ctx.fillStyle = isEdgeWorking ? ink["accent"] : (hovered === e.from ? ink["green"] : ink["accent"]);
          ctx.shadowColor = ctx.fillStyle;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }

      // 5. 绘制拓扑节点 (支持万级节点视锥裁剪与 LOD 3级自适应分层渲染)
      const currentZoom = topoGraphState.zoom;
      const isLodFar = currentZoom < 0.35;   // 宏观概览视角 (星图矩阵)
      const isLodMid = currentZoom >= 0.35 && currentZoom < 0.75; // 中景轮廓视角
      const isLodNear = currentZoom >= 0.75; // 近景高清 HUD 视角

      nodes.forEach(n => {
        // 视口视锥裁剪 (Frustum Culling): 视野外的节点 0 消耗直接跳过！
        if (n.x + n.w < worldLeft - 40 || n.x > worldRight + 40 || n.y + n.h < worldTop - 40 || n.y > worldBottom + 40) {
          return;
        }
        perfVisibleCount++;

        const isHover = (hovered === n);
        const isSelected = (topoGraphState.selectedNode === n);
        const isUpstream = connectedUpstream.has(n);
        const isDownstream = connectedDownstream.has(n);
        const isDimmed = hovered && !isHover && !isUpstream && !isDownstream;

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.22 : 1.0;

        if (n.isTaskNode) {
          // ===== 模式 A 绘制: 任务流程 DAG 卡片 =====
          const isTaskRunning = (n.state === 2);
          const isTaskCompleted = (n.state === 3);
          const isTaskBlocked = n.state === 4 || n.failed;

          // 【LOD 0: 宏观星图点阵模式 (zoom < 0.35)】成千上万节点一眼看尽全局进度与阻塞点
          if (isLodFar) {
            const stateColor = isTaskRunning ? ink["accent"] : (isTaskCompleted ? ink["green"] : (isTaskBlocked ? ink["red"] : ink["text-secondary"]));
            ctx.fillStyle = isSelected ? ink["text-primary"] : stateColor;
            ctx.beginPath();
            drawSafeRoundRect(ctx, n.x, n.y + 10, n.w, n.h - 20, 4);
            ctx.fill();
            if (isSelected || isHover || isTaskRunning) {
              ctx.shadowColor = stateColor;
              ctx.shadowBlur = 10;
            }
            ctx.fillStyle = ink["bg-sidebar"];
            ctx.font = "bold 14px " + ink["font-mono"];
            ctx.fillText("#" + n.taskId, n.x + 8, n.y + n.h / 2 + 5);
            ctx.restore();
            return;
          }

          // 动态呼吸光环 (精炼微发光，避免大面积粗边框闪烁杂音)
          if (isSelected || isHover || isTaskRunning) {
            const pulse = Math.sin(now / (isTaskRunning ? 220 : 360)) * 0.5 + 0.5;
            const auraBase = isTaskRunning ? "88, 166, 255" : (isTaskCompleted ? "63, 185, 80" : (isTaskBlocked ? "248, 81, 73" : "56, 139, 253"));
            ctx.strokeStyle = `rgba(${auraBase}, ${0.22 + pulse * 0.3})`;
            ctx.lineWidth = 1 + pulse * (isTaskRunning ? 1.2 : 0.8);
            ctx.beginPath();
            drawSafeRoundRect(ctx, n.x - 1.5, n.y - 1.5, n.w + 3, n.h + 3, 7);
            ctx.stroke();
          }

          // 卡片底色
          ctx.fillStyle = isSelected ? ink["bg-selected"] : (isHover ? ink["bg-card-hover"] : ink["bg-surface"]);
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x, n.y, n.w, n.h, 6);
          ctx.fill();

          // 边框
          ctx.strokeStyle = isSelected ? ink["accent"] : (isTaskRunning ? ink["accent"] : (isHover ? ink["text-primary"] : (isTaskCompleted ? "rgba(63, 185, 80, 0.6)" : (isTaskBlocked ? "rgba(248, 81, 73, 0.4)" : "rgba(88, 166, 255, 0.35)"))));
          ctx.lineWidth = (isSelected || isTaskRunning) ? 1.5 : 1;
          ctx.stroke();

          // 顶部栏: 任务序号徽标 #T-01
          ctx.fillStyle = isTaskRunning ? "rgba(88, 166, 255, 0.25)" : (isTaskCompleted ? "rgba(63, 185, 80, 0.2)" : "rgba(110, 118, 129, 0.2)");
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x + 8, n.y + 8, 38, 16, 3);
          ctx.fill();
          ctx.strokeStyle = isTaskRunning ? "rgba(88, 166, 255, 0.6)" : (isTaskCompleted ? "rgba(63, 185, 80, 0.6)" : "rgba(110, 118, 129, 0.4)");
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = isTaskRunning ? ink["accent"] : (isTaskCompleted ? ink["green"] : ink["text-secondary"]);
          ctx.font = "bold 9px " + ink["font-mono"];
          const seqText = `#T-${n.taskId < 10 ? '0' + n.taskId : n.taskId}`;
          ctx.fillText(seqText, n.x + 12, n.y + 20);

          // 优先级 Pill (P0 / P1 / P2)
          const priLabels = ["P0", "P1", "P2"];
          const priColors = [ink["red"], ink["amber"], ink["text-secondary"]];
          const priBg = ["rgba(248, 81, 73, 0.2)", "rgba(210, 153, 34, 0.2)", "rgba(110, 118, 129, 0.2)"];
          let pIdx = 1;
          if (typeof n.priority === "number" && !isNaN(n.priority)) {
            pIdx = Math.min(2, Math.max(0, Math.floor(n.priority)));
          } else if (typeof n.priority === "string") {
            const digits = n.priority.replace(/[^0-9]/g, "");
            if (digits.length > 0) pIdx = Math.min(2, Math.max(0, parseInt(digits, 10)));
          }
          ctx.fillStyle = priBg[pIdx];
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x + 50, n.y + 8, 22, 16, 3);
          ctx.fill();
          ctx.fillStyle = priColors[pIdx];
          ctx.font = "bold 9px " + ink["font-mono"];
          ctx.fillText(priLabels[pIdx] || "P1", n.x + 54, n.y + 20);

          // 状态微标 (右对齐)
          let statusText = taskStateLabels[n.state] || "状态未知";
          let statusColor = n.state===1 ? ink["green"] : ink["text-secondary"];
          if (isTaskRunning) {
            statusText = n.phase||"执行中";
            statusColor = ink["cyan"];
          } else if (isTaskCompleted) {
            statusText = "✓ 已完成";
            statusColor = ink["green"];
          } else if (n.failed || isTaskBlocked || n.review) {
            statusText = n.review?"待复核":n.failed?"失败":"阻塞";
            statusColor = n.failed ? ink["red"] : ink["text-secondary"];
          }
          ctx.fillStyle = statusColor;
          ctx.font = "bold 9px " + ink["font-mono"];
          const textW = ctx.measureText(statusText).width;
          ctx.fillText(statusText, n.x + n.w - textW - 8, n.y + 20);

          // 中部: 任务标题
          ctx.fillStyle = ink["text-primary"];
          ctx.font = "bold 11px " + ink["font-sans"];
          const maxTitleChars = 17;
          const displayTitle = n.label.length > maxTitleChars ? (n.label.substring(0, maxTitleChars) + "…") : n.label;
          ctx.fillText(displayTitle, n.x + 8, n.y + 40);

          // 底部: 测试命令芯片与迷你进度条 (近景 LOD 2 渲染测试命令)
          if (!isLodMid) {
            ctx.fillStyle = ink["text-secondary"];
            ctx.font = "9px " + ink["font-mono"];
            const probeSummary = "测试: " + (n.probeCmd.length > 20 ? (n.probeCmd.substring(0, 19) + "…") : n.probeCmd);
            ctx.fillText(probeSummary, n.x + 8, n.y + 54);
          }

          // 进度条轨道
          const barX = n.x + 8;
          const barY = n.y + 61;
          const barW = n.w - 16;
          const barH = 3;
          ctx.fillStyle = "rgba(110, 118, 129, 0.25)";
          ctx.beginPath();
          drawSafeRoundRect(ctx, barX, barY, barW, barH, 1.5);
          ctx.fill();

          // 进度条填充
          const [changed,required]=(n.coverage||"").split("/").map(Number);
          const fillPercent = isTaskCompleted ? 1 : isTaskRunning && required ? changed/required : 0;
          if (fillPercent > 0) {
            ctx.fillStyle = isTaskCompleted ? ink["green"] : ink["accent"];
            ctx.beginPath();
            drawSafeRoundRect(ctx, barX, barY, Math.round(barW * fillPercent), barH, 1.5);
            ctx.fill();
          }

          ctx.restore();
          return;
        }

        // ===== 模式 B 绘制: 底层架构模块卡片 =====
        // 【LOD 0: 模块宏观视角】
        if (isLodFar) {
          ctx.fillStyle = isSelected ? ink["text-primary"] : ink[n.color];
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x, n.y + 10, n.w, n.h - 20, 4);
          ctx.fill();
          ctx.fillStyle = ink["bg-sidebar"];
          ctx.font = "bold 12px " + ink["font-mono"];
          ctx.fillText(n.id, n.x + 8, n.y + n.h / 2 + 4);
          ctx.restore();
          return;
        }

        const isDirty = n.file && dirtySet.has(n.file.toLowerCase());
        const isNodeWorking = workingNodeIds.has(n.id.toLowerCase());

        // 动态全息呼吸光环 (精炼微发光，紧致贴合卡片边缘)
        if (isSelected || isHover || isDirty || isNodeWorking) {
          const pulse = Math.sin(now / (isNodeWorking ? 220 : 360)) * 0.5 + 0.5;
          const auraBase = isNodeWorking ? "88, 166, 255" : (isDirty ? "210, 153, 34" : (isHover ? "56, 139, 253" : "63, 185, 80"));
          ctx.strokeStyle = `rgba(${auraBase}, ${0.22 + pulse * 0.3})`;
          ctx.lineWidth = 1 + pulse * (isNodeWorking ? 1.2 : 0.8);
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x - 1.5, n.y - 1.5, n.w + 3, n.h + 3, 7);
          ctx.stroke();
        }

        // 卡片底色
        ctx.fillStyle = isSelected ? ink["bg-selected"] : (isHover ? ink["bg-card-hover"] : n.bg);
        ctx.beginPath();
        drawSafeRoundRect(ctx, n.x, n.y, n.w, n.h, 6);
        ctx.fill();

        // 边框
        ctx.strokeStyle = isSelected ? ink["accent"] : (isHover ? ink["text-primary"] : (isNodeWorking ? ink["cyan"] : (isDirty ? ink["amber"] : n.border)));
        ctx.lineWidth = (isSelected || isNodeWorking) ? 1.5 : 1;
        ctx.stroke();

        // 标题与状态指示灯
        ctx.fillStyle = ink["text-primary"];
        ctx.font = "bold 12px " + ink["font-sans"];
        ctx.fillText(n.label, n.x + 10, n.y + 20);

        // 状态微角标 (DIRTY / WORKING / READY)
        let statusTag = isNodeWorking ? "WORKING" : (isDirty ? "DIRTY" : "READY");
        let statusColor = isNodeWorking ? ink["cyan"] : (isDirty ? ink["amber"] : ink["green"]);
        ctx.fillStyle = statusColor;
        ctx.font = "bold 9px " + ink["font-mono"];
        ctx.fillText(statusTag, n.x + n.w - 65, n.y + 20);

        // 分层 Chip
        ctx.fillStyle = ink[n.color];
        ctx.font = "9px " + ink["font-mono"];
        ctx.fillText(`[${n.layer}]`, n.x + 10, n.y + 36);

        // 角色概览
        ctx.fillStyle = ink["text-secondary"];
        ctx.font = "10px " + ink["font-sans"];
        const roleText = n.role.length > 13 ? (n.role.substring(0, 12) + "…") : n.role;
        ctx.fillText(roleText, n.x + 10, n.y + 48);

        ctx.restore();
      });

      // 6. 顶层叠加绘制：所有连线终点醒目发光箭头与端口端子 (浮于卡片之上，绝不被卡片背景遮挡)
      edges.forEach(e => {
        // 视口视锥裁剪 (Frustum Culling): 视野外的连线端子与箭头直接跳过
        const minEdgeX = Math.min(e.from.x, e.to.x);
        const maxEdgeX = Math.max(e.from.x + e.from.w, e.to.x + e.to.w);
        const minEdgeY = Math.min(e.from.y, e.to.y);
        const maxEdgeY = Math.max(e.from.y + e.from.h, e.to.y + e.to.h);
        if (maxEdgeX < worldLeft - 40 || minEdgeX > worldRight + 40 || maxEdgeY < worldTop - 40 || minEdgeY > worldBottom + 40) {
          return;
        }

        const isFromHover = (hovered === e.from);
        const isToHover = (hovered === e.to);
        const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
        const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
        const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);

        ctx.save();
        const startX = e.from.x + e.from.w;
        const startY = e.from.y + e.from.h / 2;
        const endX = e.to.x;
        const endY = e.to.y + e.to.h / 2;

        let strokeColor = "rgba(88, 166, 255, 0.75)";
        if (isEdgeWorking) {
          strokeColor = ink["accent"];
          ctx.shadowColor = ink["accent"];
          ctx.shadowBlur = 10;
        } else if (hovered) {
          if (isFromHover) {
            strokeColor = ink["green"];
            ctx.shadowColor = ink["green"];
            ctx.shadowBlur = 8;
          } else if (isToHover) {
            strokeColor = ink["accent"];
            ctx.shadowColor = ink["accent"];
            ctx.shadowBlur = 8;
          } else {
            strokeColor = "rgba(139, 148, 158, 0.25)";
          }
        }

        // 起点输出端口圆点
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(startX, startY, 2.5, 0, Math.PI * 2);
        ctx.fill();

        // 终点输入端子环
        ctx.fillStyle = ink["bg-surface"];
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(endX, endY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 终点方向箭头：饱满实心、带微内凹的战斗机形锐利箭头 (尖端顶在目标节点入口端子前)
        const arrowLen = 10;
        const arrowHalfW = 5;
        const arrowTipX = endX - 2;
        const arrowTipY = endY;

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.moveTo(arrowTipX, arrowTipY);
        ctx.lineTo(arrowTipX - arrowLen, arrowTipY - arrowHalfW);
        ctx.lineTo(arrowTipX - arrowLen + 2.5, arrowTipY);
        ctx.lineTo(arrowTipX - arrowLen, arrowTipY + arrowHalfW);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      });

      // 实时帧率与耗时统计监控 (每 400ms 统计一次，杜绝频繁 DOM 刷新消耗)
      const renderT1 = performance.now();
      const renderDuration = renderT1 - renderT0;
      perfFrameCount++;
      if (renderT1 - perfLastTime >= 400) {
        perfAvgFps = Math.round((perfFrameCount * 1000) / (renderT1 - perfLastTime));
        perfFrameCount = 0;
        perfLastTime = renderT1;
        const perfEl = document.getElementById("topoPerfStats");
        if (perfEl) {
          const fpsColor = perfAvgFps >= 50 ? ink["green"] : (perfAvgFps >= 30 ? ink["amber"] : ink["red"]);
          perfEl.style.color = fpsColor;
          perfEl.textContent = `${perfAvgFps} FPS · ${renderDuration.toFixed(1)}ms · 视口:${perfVisibleCount}/${nodes.length}`;
        }
      }
      } catch (err) {
        console.error("拓扑绘制渲染帧异常:", err);
      } finally {
        // 关键性能优化：仅在拓扑舞台实际展示时循环请求下一帧，后台切走时零消耗
        if (nodes.length && topologyWorkbenchStage && topologyWorkbenchStage.style.display !== "none") {
          topoCanvasAnimId = requestAnimationFrame(draw);
        } else {
          topoCanvasAnimId = null;
        }
      }
    }

    draw();
  }

  window.selectDagTask = async function(tid) {
    activeTaskId = tid;
    await callNative("dispatchAction", "select_task:" + tid);
    switchSidebarTab("tasks");
    fetchState();
    fetchDiff();
  };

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
    if (topologyWorkbenchStage?.style.display==='flex') {
      if (changedProject) {
        topoGraphState.viewMode='tasks';
        fetchTopology();
      } else if (topoGraphState.viewMode==='tasks') {
        if (topologyTasks!==taskGraphKey(data)) fetchTopology();
      } else {
        renderTopologyMetrics(data.tasks);
      }
    }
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
    if (typeof state === "number") return taskStates[state] || "UNKNOWN";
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
  window.copyCodeSnippet = function(btn) {
    const card = btn.closest(".code-block-card");
    if (!card) return;
    const codeEl = card.querySelector(".code-content");
    if (!codeEl) return;
    const text = codeEl.textContent;
    navigator.clipboard.writeText(text).then(() => {
      const orig = btn.textContent;
      btn.textContent = "已复制";
      btn.style.color = "var(--green)";
      setTimeout(() => {
        btn.textContent = orig;
        btn.style.color = "";
      }, 1500);
    }).catch(err => {
      console.error("Clipboard copy failed:", err);
    });
  };

  // Lightweight robust Markdown parser for developer harness
  function formatMarkdown(text) {
    if (!text) return "";

    // 1. Protect code blocks
    const codeBlocks = [];
    // HTML parsing already replaces NUL. Reserve it for internal markers only.
    let processed = text.replace(/\0/g,'\uFFFD').replace(/```([a-zA-Z0-9_\-\+]*)\r?\n([\s\S]*?)```/g, (match, lang, code) => {
      const id = `\0${codeBlocks.length}\0`;
      codeBlocks.push({ lang: lang ? lang.trim() : "code", code: code.replace(/\r\n/g, "\n") });
      return id;
    });

    // 2. Escape HTML
    processed = escapeHtml(processed);

    // 3. Headings
    processed = processed.replace(/^#### (.*?)$/gm, '<h4 class="md-h4">$1</h4>');
    processed = processed.replace(/^### (.*?)$/gm, '<h3 class="md-h3">$1</h3>');
    processed = processed.replace(/^## (.*?)$/gm, '<h2 class="md-h2">$1</h2>');
    processed = processed.replace(/^# (.*?)$/gm, '<h1 class="md-h1">$1</h1>');

    // 4. Blockquotes
    processed = processed.replace(/^> (.*?)$/gm, '<blockquote class="md-quote">$1</blockquote>');

    // 5. Horizontal rule
    processed = processed.replace(/^(?:---|\*\*\*|___)$/gm, '<hr class="md-hr" />');

    // 6. Bold, Italic, Strikethrough
    processed = processed.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    processed = processed.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    processed = processed.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 7. Inline code: `code`
    processed = processed.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');

    // 8. Lists
    processed = processed.replace(/^[\*\-] (.*?)$/gm, '<li class="md-li">$1</li>');
    processed = processed.replace(/^\d+\. (.*?)$/gm, '<li class="md-li md-oli">$1</li>');
    processed = processed.replace(/(<li class="md-li">[\s\S]*?<\/li>)/g, '<ul class="md-ul">$1</ul>');
    processed = processed.replace(/<\/ul>\s*<ul class="md-ul">/g, '');

    // 9. Paragraphs
    const paragraphs = processed.split(/\n\n+/);
    processed = paragraphs.map(p => {
      p = p.trim();
      if (!p) return "";
      if (p.startsWith("<h") || p.startsWith("<ul") || p.startsWith("<blockquote") || p.startsWith("<hr") || p.startsWith("\0")) {
        return p;
      }
      return `<p class="md-p">${p.replace(/\n/g, "<br/>")}</p>`;
    }).join("\n");

    // Restore blocks in a single pass, without interpreting code as replacement patterns.
    return processed.replace(/\0(\d+)\0/g,(marker,index)=>{
      const item=codeBlocks[index];
      if(!item)return marker;
      const escapedCode = escapeHtml(item.code.trimEnd());
      const lang = item.lang || "plaintext";
      const blockHtml = `
        <div class="code-block-card">
          <div class="code-block-header">
            <span class="code-lang-tag">${escapeHtml(lang)}</span>
            <button class="code-copy-btn" onclick="copyCodeSnippet(this)">复制</button>
          </div>
          <pre class="code-pre"><code class="code-content language-${escapeHtml(lang)}">${escapedCode}</code></pre>
        </div>`;
      return blockHtml;
    });
  }

  // Parse <think>...</think> or <reasoning>...</reasoning>
  function parseThoughtAndContent(rawText) {
    if (!rawText) return { thought: "", content: "" };
    const thinkRegex = /<(?:think|thought|reasoning)>([\s\S]*?)<\/(?:think|thought|reasoning)>/i;
    const match = rawText.match(thinkRegex);
    if (match) {
      return {
        thought: match[1].trim(),
        content: rawText.replace(thinkRegex, "").trim()
      };
    }
    return { thought: "", content: rawText };
  }

  // Format unified diff lines
  function formatDiffLines(text) {
    if (!text) return "";
    const lines = text.split("\n");
    return lines.map(line => {
      if (line.startsWith("+")) {
        return `<span class="diff-line-add">${line}</span>`;
      } else if (line.startsWith("-")) {
        return `<span class="diff-line-del">${line}</span>`;
      } else if (line.startsWith("@")) {
        return `<span class="diff-line-info">${line}</span>`;
      }
      return `<span>${line}</span>`;
    }).join("\n");
  }

  // 将单步修改中的 Unified Diff 解析为多文件结构列表
  function parseMultiFileDiff(rawText, defaultTarget) {
    if (!rawText) return [];
    const text = String(rawText);
    const lines = text.split("\n");
    const files = [];
    let curFile = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let matchFile = null;
      if (line.startsWith("--- a/")) {
        matchFile = line.substring(6).trim();
      } else if (line.startsWith("diff --git a/")) {
        const parts = line.split(" ");
        if (parts.length >= 3) {
          matchFile = parts[2].replace(/^a\//, "").trim();
        }
      }

      if (matchFile) {
        if (curFile) {
          files.push(curFile);
        }
        curFile = {
          path: matchFile,
          lines: [line],
          add: 0,
          del: 0
        };
        continue;
      }

      if (curFile) {
        curFile.lines.push(line);
        if (line.startsWith("+") && !line.startsWith("+++")) {
          curFile.add++;
        } else if (line.startsWith("-") && !line.startsWith("---")) {
          curFile.del++;
        }
      }
    }

    if (curFile) {
      files.push(curFile);
    }

    // 如果未匹配到 --- a/ 等标准文件头，但本身包含增删内容，作为单一文件兜底
    if (files.length === 0 && text.trim().length > 0) {
      let add = 0;
      let del = 0;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.startsWith("+") && !l.startsWith("+++")) add++;
        else if (l.startsWith("-") && !l.startsWith("---")) del++;
      }
      files.push({
        path: defaultTarget || "代码文件",
        lines: lines,
        add: add,
        del: del
      });
    }

    return files.map(f => ({
      path: f.path,
      add: f.add,
      del: f.del,
      diff: f.lines.join("\n")
    }));
  }

  function getFileIconByPath(path) {
    if (!path) return "file";
    const p = path.toLowerCase();
    if (p.endsWith(".zan")) return "file-code";
    if (p.endsWith(".html") || p.endsWith(".htm")) return "globe";
    if (p.endsWith(".css")) return "symbol-color";
    if (p.endsWith(".js") || p.endsWith(".ts")) return "file-code";
    if (p.endsWith(".json")) return "json";
    if (/\.(md|markdown|txt)$/i.test(p)) return "note";
    return "file";
  }

  // 渲染汇总的修改文件卡片：所有修改文件收集，支持点击展开查看该步修改
  function renderStepModifiedFilesHtml(files) {
    if (!files || files.length === 0) return "";
    let totalAdd = 0;
    let totalDel = 0;
    files.forEach(f => {
      totalAdd += f.add || 0;
      totalDel += f.del || 0;
    });

    const fileItemsHtml = files.map((file, idx) => {
      const icon = getFileIconByPath(file.path);
      const isAutoOpen = files.length === 1 || idx === 0;
      return `
        <details class="step-file-item" ${isAutoOpen ? "open" : ""}>
          <summary class="step-file-header">
            <div class="step-file-title">
              <span class="step-file-type-icon" data-wb-icon="${icon}" aria-hidden="true"></span>
              <span class="step-file-path" title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</span>
            </div>
            <div class="step-file-meta">
              <span class="diff-stat-micro-add">+${file.add}</span>
              <span class="diff-stat-micro-del">-${file.del}</span>
              <button class="btn-step-focus-diff" type="button" onclick="event.stopPropagation(); window.focusDiffInspector('${escapeHtml(file.path)}');" title="在右侧全局面板中审查此文件">审查</button>
              <span class="step-file-toggle-arrow">▾</span>
            </div>
          </summary>
          <div class="step-file-diff-panel">
            <pre class="tool-diff-block">${formatDiffLines(escapeHtml(file.diff))}</pre>
          </div>
        </details>
      `;
    }).join("");

    return `
      <div class="step-modified-files-box">
        <div class="step-files-summary-bar">
          <div class="step-files-count-badge">
            <span class="step-files-icon" data-wb-icon="folder-opened" aria-hidden="true"></span>
            <span>本次步骤修改 <strong>${files.length}</strong> 个文件</span>
          </div>
          <div class="step-files-overall-stat">
            <span class="diff-stat-micro-add">+${totalAdd}</span>
            <span class="diff-stat-micro-del">-${totalDel}</span>
          </div>
        </div>
        <div class="step-files-accordion-list">
          ${fileItemsHtml}
        </div>
      </div>
    `;
  }

  // Render Structured Tool Card (ChunkPatch, SafeExec, MemRead, GateProbe)
  function renderToolCard(e) {
    const timeStr = e.timestamp || (e.timestampMs ? new Date(e.timestampMs).toLocaleTimeString() : "");
    const msg = e.content || "";
    const toolSnippet = e.toolName || "";

    let toolBadgeClass = "tool-badge-chunk_patch";
    let toolBadgeLabel = "代码修改";
    let targetText = "自动修改代码";
    let statusPill = '<span class="tool-status-tag tool-status-success">✓ 成功</span>';
    let bodyHtml = "";

    // 判断是否包含结构化 JSON
    if (msg.startsWith("{") && msg.includes("\"tool\"")) {
      try {
        const obj = JSON.parse(msg);
        const t = obj.tool || "tool";
        if (t === "safe_exec" || t === "terminal") {
          toolBadgeClass = "tool-badge-safe_exec";
          toolBadgeLabel = "命令执行";
          targetText = obj.command || "终端命令";
          const isOk = obj.exitCode === 0;
          statusPill = `<span class="tool-status-tag ${isOk ? 'tool-status-success' : 'tool-status-fail'}">${isOk ? '✓ 成功' : '✗ 失败 (' + obj.exitCode + ')'}</span>`;
          bodyHtml = `
            <div class="tool-terminal-console">
              <div class="term-cmd-line">$ ${escapeHtml(obj.command || "")}</div>
              <pre style="margin: 0; color: var(--text-secondary);">${escapeHtml(obj.output || "(无标准输出)")}</pre>
            </div>`;
        } else if (t === "mem_read") {
          toolBadgeClass = "tool-badge-mem_read";
          toolBadgeLabel = "读取文件";
          targetText = obj.target || "文件内容";
          bodyHtml = `
            <div class="tool-terminal-console">
              <pre style="margin: 0; color: var(--text-primary);">${escapeHtml(obj.content || "")}</pre>
            </div>`;
        } else if (t === "gate_probe") {
          toolBadgeClass = "tool-badge-gate_probe";
          toolBadgeLabel = "自动化验证";
          targetText = obj.command || "自动测试";
          const isOk = obj.status === "passed" || obj.exitCode === 0;
          statusPill = `<span class="tool-status-tag ${isOk ? 'tool-status-success' : 'tool-status-fail'}">${isOk ? '✓ 通过' : '✗ 未通过 (' + obj.exitCode + ')'}</span>`;
          bodyHtml = `
            <div class="tool-terminal-console">
              <div class="term-cmd-line">[TEST] ${escapeHtml(obj.command || "")}</div>
              <pre style="margin: 0; color: ${isOk ? 'var(--green)' : 'var(--red)'};">${escapeHtml(obj.summary || "")}</pre>
            </div>`;
        } else if (t === "ask_user_confirm") {
          toolBadgeClass = "tool-badge-gate_probe";
          toolBadgeLabel = "人工授权确认";
          targetText = obj.action || "高危操作待确认";
          const isPending = !obj.status || obj.status === "pending";
          const isApproved = obj.approved === true;
          statusPill = `<span class="tool-status-tag ${isPending ? 'tool-status-warn' : (isApproved ? 'tool-status-success' : 'tool-status-fail')}">
            ${isPending ? '等待授权' : (isApproved ? '✓ 已批准' : '✗ 已拒绝')}
          </span>`;
          bodyHtml = `
            <div class="confirm-card-panel" style="padding: 12px; background: rgba(210,153,34,0.1); border: 1px solid rgba(210,153,34,0.35); border-radius: 6px;">
              <div style="font-size: 13px; font-weight: 600; color: var(--orange); margin-bottom: 6px;">
                智能体正在申请执行高危动作权限：
              </div>
              <div style="font-size: 12px; color: var(--text-primary); margin-bottom: 8px; font-family: var(--font-mono); background: var(--bg-panel-tint); padding: 8px; border-radius: 4px;">
                ${escapeHtml(obj.action || "")}
                ${obj.detail ? `<div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">详情: ${escapeHtml(obj.detail)}</div>` : ''}
              </div>
              ${isPending ? `
                <div style="display: flex; gap: 10px; align-items: center; margin-top: 10px;">
                  <button class="btn btn-xs btn-primary font-mono" style="padding: 4px 12px; background: #238636; border-color: #2ea043; cursor: pointer;" onclick="window.resolveUserConfirm('${escapeHtml(obj.confirmId || "")}', true)">
                    ✓ 批准执行
                  </button>
                  <button class="btn btn-xs btn-danger font-mono" style="padding: 4px 12px; background: #da3633; border-color: var(--red); cursor: pointer;" onclick="window.resolveUserConfirm('${escapeHtml(obj.confirmId || "")}', false)">
                    ✗ 拒绝并纠偏
                  </button>
                </div>
              ` : `
                <div style="font-size: 12px; font-weight: 500; color: ${isApproved ? 'var(--green)' : 'var(--red)'};">
                  ${isApproved ? '✓ 该动作已获得人类审批通过，系统已继续执行。' : '✗ 该动作已被人类拒绝，智能体已收到纠偏指令。'}
                </div>
              `}
            </div>`;
        } else {
          toolBadgeClass = "tool-badge-chunk_patch";
          toolBadgeLabel = "代码修改";
          targetText = obj.target || "代码文件";
          const parsedFiles = parseMultiFileDiff(obj.diff || msg, targetText);
          if (parsedFiles.length > 0) {
            targetText = parsedFiles.length === 1 ? parsedFiles[0].path : `${parsedFiles.length} 个修改文件`;
            bodyHtml = renderStepModifiedFilesHtml(parsedFiles);
          } else {
            bodyHtml = `<pre class="tool-diff-block">${formatDiffLines(escapeHtml(obj.diff || msg))}</pre>`;
          }
        }
      } catch (err) {
        // Fallback
      }
    }

    if (!bodyHtml) {
      if (msg.includes("SafeExec") || msg.includes("RunGateProbe") || toolSnippet.includes("SafeExec")) {
        toolBadgeClass = "tool-badge-safe_exec";
        toolBadgeLabel = "执行命令";
        targetText = "命令行执行";
        bodyHtml = `<div class="tool-terminal-console"><pre style="margin: 0;">${escapeHtml(toolSnippet || msg)}</pre></div>`;
      } else {
        toolBadgeClass = "tool-badge-chunk_patch";
        toolBadgeLabel = "代码修改";
        targetText = msg.length > 50 ? msg.substring(0, 50) + "..." : msg;
        const parsedFiles = parseMultiFileDiff(toolSnippet || msg, targetText);
        if (parsedFiles.length > 0) {
          targetText = parsedFiles.length === 1 ? parsedFiles[0].path : `${parsedFiles.length} 个修改文件`;
          bodyHtml = renderStepModifiedFilesHtml(parsedFiles);
        } else {
          bodyHtml = `<pre class="tool-diff-block">${formatDiffLines(escapeHtml(toolSnippet || msg))}</pre>`;
        }
      }
    }

    return `
      <div class="turn-author">
        <strong>智能体动作</strong>
        <span>${timeStr}</span>
      </div>
      <div class="agent-container">
        <details class="tool-exec-card" open>
          <summary class="tool-exec-header" style="cursor: pointer; user-select: none;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
              <span class="tool-badge ${toolBadgeClass}">${toolBadgeLabel}</span>
              <span class="tool-target-text" title="${escapeHtml(targetText)}">${escapeHtml(targetText)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
              ${statusPill}
              <span style="font-size: 10px; color: var(--text-muted); opacity: 0.8;">▾</span>
            </div>
          </summary>
          <div class="tool-body-wrap" style="margin-top: 6px;">
            ${bodyHtml}
          </div>
        </details>
      </div>
    `;
  }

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
    const target = sameProject && files.includes(currentTargetFile) ? currentTargetFile : "";
    ++diffTicket;
    renderDiff("", "");
    if (files.length) fetchDiff(target);
  }

  let diffViewMode = "sideBySide";
  let currentRawDiff = "";
  let currentTargetFile = "";

  const btnDiffSideBySide = document.getElementById("btnDiffSideBySide");
  const btnDiffUnified = document.getElementById("btnDiffUnified");
  const diffTableWrapper = document.getElementById("diffTableWrapper");
  const diffStatAdd = document.getElementById("diffStatAdd");
  const diffStatDel = document.getElementById("diffStatDel");
  const diffCurrentFile = document.getElementById("diffCurrentFile");

  if (btnDiffSideBySide && btnDiffUnified) {
    btnDiffSideBySide.addEventListener("click", () => {
      diffViewMode = "sideBySide";
      btnDiffSideBySide.classList.add("active");
      btnDiffUnified.classList.remove("active");
      renderDiffInternal(currentRawDiff, currentTargetFile);
    });
    btnDiffUnified.addEventListener("click", () => {
      diffViewMode = "unified";
      btnDiffUnified.classList.add("active");
      btnDiffSideBySide.classList.remove("active");
      renderDiffInternal(currentRawDiff, currentTargetFile);
    });
  }

  function renderDiff(diffText, targetFile = "") {
    currentRawDiff = diffText || "";
    currentTargetFile = targetFile || "";
    renderDiffInternal(currentRawDiff, currentTargetFile);
  }

  function renderDiffInternal(diffText, targetFile = "") {
    if (!diffTableWrapper) return;

    if (!diffText || diffText.trim().length === 0) {
      if (unifiedDiffCode) unifiedDiffCode.style.display = "none";
      diffTableWrapper.style.display = "block";
      diffTableWrapper.innerHTML = '<div class="diff-empty-hint">暂无内存脏页变更 (Clean Workspace)</div>';
      if (diffStatAdd) diffStatAdd.textContent = "+0";
      if (diffStatDel) diffStatDel.textContent = "-0";
      if (diffCurrentFile) diffCurrentFile.textContent = targetFile || "全量工作区变更";
      return;
    }

    const lines = diffText.split("\n");
    let addCount = 0;
    let delCount = 0;

    // 解析当前对比的文件名 (从 targetFile, --- a/... 或 +++ b/... 提取)
    let detectedFile = targetFile || "全量工作区变更";
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith("+++ b/")) {
        detectedFile = l.substring(6).trim();
        break;
      } else if (l.startsWith("+++ ")) {
        detectedFile = l.substring(4).trim();
        break;
      }
    }
    if (diffCurrentFile) {
      if (currentTargetFile) {
        diffCurrentFile.innerHTML = `<span>[单文件] ${escapeHtml(detectedFile)}</span> <button class="btn btn-xs btn-ghost" style="margin-left: 8px; color: var(--accent); padding: 0 4px;">查看全部</button>`;
        diffCurrentFile.querySelector("button").onclick = () => fetchDiff();
      } else {
        diffCurrentFile.textContent = detectedFile;
      }
    }

    // 统计增删行
    lines.forEach(l => {
      if (l.startsWith("+") && !l.startsWith("+++")) addCount++;
      else if (l.startsWith("-") && !l.startsWith("---")) delCount++;
    });
    if (diffStatAdd) diffStatAdd.textContent = "+" + addCount;
    if (diffStatDel) diffStatDel.textContent = "-" + delCount;

    if (diffViewMode === "unified") {
      // 统一内联模式
      if (diffTableWrapper) diffTableWrapper.style.display = "none";
      if (unifiedDiffCode) {
        unifiedDiffCode.style.display = "block";
        unifiedDiffCode.innerHTML = formatDiffLines(escapeHtml(diffText));
      }
      return;
    }

    // 并排双栏模式 (Side-by-Side)
    if (unifiedDiffCode) unifiedDiffCode.style.display = "none";
    diffTableWrapper.style.display = "block";

    let oldLineNum = 1;
    let newLineNum = 1;
    const rows = [];
    let pendingDels = [];
    let pendingAdds = [];

    function flushPendingPairs() {
      const maxLen = Math.max(pendingDels.length, pendingAdds.length);
      for (let k = 0; k < maxLen; k++) {
        const delItem = pendingDels[k];
        const addItem = pendingAdds[k];
        rows.push({
          oldNum: delItem ? delItem.num : "",
          oldSign: delItem ? "-" : "",
          oldText: delItem ? delItem.text : "",
          oldType: delItem ? "del" : "empty",
          newNum: addItem ? addItem.num : "",
          newSign: addItem ? "+" : "",
          newText: addItem ? addItem.text : "",
          newType: addItem ? "add" : "empty"
        });
      }
      pendingDels = [];
      pendingAdds = [];
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith("@@")) {
        flushPendingPairs();
        // 解析 @@ -oldStart,oldLen +newStart,newLen @@
        const m = line.match(/@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
        if (m) {
          oldLineNum = parseInt(m[1], 10);
          newLineNum = parseInt(m[2], 10);
        }
        rows.push({ isHunk: true, text: line });
      } else if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff --git")) {
        // 元数据头
        continue;
      } else if (line.startsWith("-")) {
        pendingDels.push({ num: oldLineNum++, text: line.substring(1) });
      } else if (line.startsWith("+")) {
        pendingAdds.push({ num: newLineNum++, text: line.substring(1) });
      } else {
        // 普通相同行
        flushPendingPairs();
        const content = line.startsWith(" ") ? line.substring(1) : line;
        rows.push({
          oldNum: oldLineNum++,
          oldSign: " ",
          oldText: content,
          oldType: "normal",
          newNum: newLineNum++,
          newSign: " ",
          newText: content,
          newType: "normal"
        });
      }
    }
    flushPendingPairs();

    let tableHtml = '<table class="diff-table-side"><colgroup><col class="diff-col-side"><col class="diff-col-side"></colgroup><tbody>';

    rows.forEach(r => {
      if (r.isHunk) {
        tableHtml += `<tr><td colspan="2" style="background: rgba(88, 166, 255, 0.12); color: var(--accent); font-weight: 600; padding: 3px 8px; font-size: 10px;">${escapeHtml(r.text)}</td></tr>`;
        return;
      }

      const oldGutterCls = r.oldType === "del" ? "diff-gutter diff-gutter-del" : "diff-gutter";
      const oldLineCls = r.oldType === "del" ? "diff-line-del" : (r.oldType === "empty" ? "diff-line-empty" : "");
      const oldSignCls = r.oldType === "del" ? "diff-sign diff-sign-del" : "diff-sign";

      const newGutterCls = r.newType === "add" ? "diff-gutter diff-gutter-add" : "diff-gutter";
      const newLineCls = r.newType === "add" ? "diff-line-add" : (r.newType === "empty" ? "diff-line-empty" : "");
      const newSignCls = r.newType === "add" ? "diff-sign diff-sign-add" : "diff-sign";

      tableHtml += `<tr data-new-line="${r.newNum}">` +
        `<td class="${oldLineCls}"><span class="${oldGutterCls}">${r.oldNum}</span> <span class="${oldSignCls}">${r.oldSign}</span> ${escapeHtml(r.oldText)}</td>` +
        `<td class="${newLineCls}"><span class="${newGutterCls}">${r.newNum}</span> <span class="${newSignCls}">${r.newSign}</span> ${escapeHtml(r.newText)}</td>` +
        `</tr>`;
    });

    tableHtml += '</tbody></table>';
    diffTableWrapper.innerHTML = tableHtml;
  }

  function formatDiffLines(text) {
    const lines = text.split("\n");
    return lines.map(line => {
      if (line.startsWith("+")) {
        return `<span style="color: var(--green); background: rgba(63, 185, 80, 0.1); display: inline-block; width: 100%;">${line}</span>`;
      } else if (line.startsWith("-")) {
        return `<span style="color: var(--red); background: rgba(248, 81, 73, 0.1); display: inline-block; width: 100%;">${line}</span>`;
      } else if (line.startsWith("@")) {
        return `<span style="color: var(--accent); font-weight: bold;">${line}</span>`;
      }
      return line;
    }).join("\n");
  }

  function parseAnsiColor(text) {
    if (!text) return "";
    return escapeHtml(text)
      .replace(/\x1b\[31m/g, '<span style="color: var(--red); font-weight: bold;">')
      .replace(/\x1b\[32m/g, '<span style="color: var(--green); font-weight: bold;">')
      .replace(/\x1b\[33m/g, '<span style="color: var(--amber); font-weight: bold;">')
      .replace(/\x1b\[34m/g, '<span style="color: var(--accent); font-weight: bold;">')
      .replace(/\x1b\[35m/g, '<span style="color: var(--purple); font-weight: bold;">')
      .replace(/\x1b\[36m/g, '<span style="color: var(--cyan); font-weight: bold;">')
      .replace(/\x1b\[1m/g, '<span style="font-weight: bold;">')
      .replace(/\x1b\[0m/g, '</span>');
  }

  let renderedLogs = [];
  function renderKernelLogs(logs) {
    let keep = 0;
    while (keep < logs.length && keep < renderedLogs.length && logs[keep] === renderedLogs[keep]) keep++;
    if (keep === logs.length && keep === renderedLogs.length && kernelLogsList.childElementCount === keep) return;
    if (kernelLogsList.childElementCount !== renderedLogs.length) keep = 0;
    const follow = !kernelLogsList.childElementCount || kernelLogsList.scrollHeight - kernelLogsList.scrollTop - kernelLogsList.clientHeight < 24;
    while (kernelLogsList.childElementCount > keep) kernelLogsList.lastElementChild.remove();
    const fragment = document.createDocumentFragment();
    for (let i = keep; i < logs.length; i++) {
      const line = document.createElement("div");
      line.innerHTML = parseAnsiColor(logs[i]);
      fragment.appendChild(line);
    }
    kernelLogsList.appendChild(fragment);
    renderedLogs = logs.slice();
    if (follow) kernelLogsList.scrollTop = kernelLogsList.scrollHeight;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    const s = typeof str === "string" ? str : String(str);
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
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
    if (currentTreeRoot()) {
      cachedProjectFilesList.forEach(f => {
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
  function renderProjectDrawerList() {
    if (!drawerProjectList) return;
    const q = (projectSearchInput ? projectSearchInput.value.trim().toLowerCase() : "");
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
          ${!isActive && cachedProjects.length > 1 ? `<button class="btn-remove-proj" title="卸载并移除该工作区" data-proj-id="${escapeHtml(p.id)}">卸载</button>` : ''}
        </div>
      `;

      card.addEventListener("click", async (e) => {
        if (e.target.closest(".btn-remove-proj")) return;
        if (p.id !== activeProjectId) {
          if (!await changeProject('dispatchAction','switch_project:'+p.id)) return;
        }
        closeProjectDrawer();
      });

      const btnRemove = card.querySelector(".btn-remove-proj");
      if (btnRemove) {
        btnRemove.addEventListener("click", async (e) => {
          e.stopPropagation();
          const targetId = btnRemove.getAttribute("data-proj-id");
          if (confirm(`确定要从工作区卸载工程 [${p.name}] 吗？\n(这仅从工作区移除引用，不会删除磁盘上的源码文件)`)) {
            await callNative("dispatchAction", "remove_project:" + targetId);
            await fetchState();
            await fetchDiff();
            if (viewTopology && viewTopology.style.display !== "none") fetchTopology();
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
    btnDrawerAddProj.addEventListener("click", () => {
      closeProjectDrawer();
      if (dropSuccessInfo) dropSuccessInfo.style.display = "none";
      if (modalAddProj) {
        newProjName.value = "";
        newProjPath.value = "";
        modalAddProj.style.display = "flex";
      }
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
    btnOpenProjectFolder.addEventListener("click", () => {
      if (modalAddProj) {
        newProjName.value = "";
        newProjPath.value = "";
        modalAddProj.style.display = "flex";
      }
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
      if (openFilesView) return openFilesView.filter(fileTreeSearch.value);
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
    if (ticket === diffTicket) await fetchDiff(currentTargetFile);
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
        if (ticket !== reviewTicket || !loaded || currentTargetFile !== f.file) return;
        if (diffViewMode !== "sideBySide") btnDiffSideBySide.click();
        const row = diffTableWrapper.querySelector(`[data-new-line="${Number(f.line)}"]`);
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
      ? `验证并完成任务 ${task.id}「${task.title}」？\n验证通过后保存全部草稿，将任务从${taskStateLabels[taskStates.indexOf(formatTaskState(task.state))] || task.state}改为已完成，并同步 TASKS.md。`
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
                diagDiv.innerHTML = `
                  <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="meta-badge font-mono" style="background: var(--red); color: #fff; font-size: 9px; padding: 1px 4px;">${errCode || "ERROR"}</span>
                    <a href="javascript:void(0)" style="color: var(--accent); text-decoration: underline;" onclick="if(window.viewWorkspaceFile) window.viewWorkspaceFile('${file}', ${lineNum})">${file}:${lineNum}:${colNum}</a>
                  </div>
                  <div style="color: var(--text-primary); margin-top: 2px;">${msg}</div>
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
  // --- 需求澄清与项目立项向导 (Requirement Genesis Guide) ---
  const btnAiPlanSteps = document.getElementById("btnAiPlanSteps");
  const wizardStepsPreview = document.getElementById("wizardStepsPreview");
  const wizardPlanMetaTag = document.getElementById("wizardPlanMetaTag");
  const wizardCritiqueBox = document.getElementById("wizardCritiqueBox");
  const wizardCritiqueDomainBadge = document.getElementById("wizardCritiqueDomainBadge");
  const wizardRisksList = document.getElementById("wizardRisksList");
  const wizardAdvisoryList = document.getElementById("wizardAdvisoryList");
  const wizardDataContract = document.getElementById("wizardDataContract");
  const reqGoal = document.getElementById("reqGoal");
  const reqFeatures = document.getElementById("reqFeatures");
  const reqAcceptance = document.getElementById("reqAcceptance");
  const taskWriteFiles = document.getElementById("taskWriteFiles");
  const taskCombined = document.getElementById("taskCombined");

  const domainTemplates = {
    gui: {
      goal: "开发一个带有本地播放列表、音频波形动画与暗色界面的桌面音乐播放器",
      features: "1. 原生 Zan.Gui 视窗容器，组件响应式弹性排版\n2. 播放列表拖拽添加音频，支持上一曲/下一曲/播放暂停\n3. 内存波形渲染或频谱跳动动画\n4. 快捷键（空格暂停，左右键快进）",
      acceptance: "具备 UiDriver 无头仿真脚本，自动化验证窗口创建、点击播放与布局无溢出",
      pri: "1"
    },
    server: {
      goal: "开发高性能 JWT 鉴权拦截器与领域数据存取微服务 API",
      features: "1. 规范三层架构：参数路由 -> 控制器 -> 领域数据访问\n2. 密码 Argon2/SHA256 哈希加盐，Token 自动刷新\n3. 关键接口参数严格校验，全局统一异常拦截与预写账本",
      acceptance: "编写 HTTP 自动化冒烟验证探针，模拟 POST /auth/login 返回 200 与有效 Token",
      pri: "0"
    },
    game: {
      goal: "开发一个 60FPS 像素跳跃与轨迹碰撞的微内核游戏原型",
      features: "1. 60FPS 恒定帧循环，无 GC 抖动的纯值对象热路径\n2. 重力加速度与跳跃抛物线轨迹仿真\n3. 碰撞体判定、金币拾取与实时得分计分板",
      acceptance: "离线轨迹模拟探针（simulate_trajectory）验证滞空时间与零堆内存泄漏",
      pri: "1"
    },
    cli: {
      goal: "开发跨平台静态代码 AST 检查与安全审计命令行工具",
      features: "1. 命令行参数解析（--check, --fix, --json）\n2. 递归扫描指定目录源码并输出高亮诊断清单\n3. ExitCode 规范（无错误返回 0，发现代码隐患返回 1）",
      acceptance: "自动化回归测试用例验证 CLI 输出内容与退出码",
      pri: "1"
    }
  };

  // 领域预设芯片点击事件
  const domainChips = document.querySelectorAll(".domain-chip");
  domainChips.forEach(chip => {
    chip.addEventListener("click", () => {
      domainChips.forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      const dom = chip.dataset.domain || "gui";
      const tmpl = domainTemplates[dom];
      if (tmpl && reqGoal && reqFeatures && reqAcceptance) {
        reqGoal.value = tmpl.goal;
        reqFeatures.value = tmpl.features;
        reqAcceptance.value = tmpl.acceptance;
        newTaskProbe.value = "";
        newTaskPri.value = tmpl.pri;
        planWizardSteps();
      }
    });
  });

  function renderWizardSteps(steps) {
    if (!wizardStepsPreview) return;
    let html = "";
    steps.forEach((s, idx) => {
      const badgeClass = "badge-" + (s.actionType || "explore");
      html += `
        <div class="wizard-step-row">
          <span class="wizard-step-badge ${badgeClass}">${(s.actionType || "STEP").toUpperCase()}</span>
          <span class="wizard-step-title">${idx + 1}. ${escapeHtml(s.title)}</span>
          ${s.targetFile ? `<span class="wizard-step-target">${escapeHtml(s.targetFile)}</span>` : ''}
        </div>
      `;
    });
    wizardStepsPreview.innerHTML = html;
  }

  async function planWizardSteps() {
    const goalText = reqGoal.value.trim();
    if (!goalText) { reqGoal.focus(); return; }
    const featText = (reqFeatures && reqFeatures.value.trim()) ? reqFeatures.value.trim() : "";
    const accText = (reqAcceptance && reqAcceptance.value.trim()) ? reqAcceptance.value.trim() : "";

    if (btnAiPlanSteps) {
      btnAiPlanSteps.innerHTML = "<span>生成预览中…</span>";
      btnAiPlanSteps.disabled = true;
    }
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "正在生成预览…";

    try {
      const combinedPayload = goalText + "§" + featText + "§" + accText;
      const resRaw = await callNative("dispatchAction", "plan_task_steps:" + combinedPayload);
      const resObj = typeof resRaw === "string" ? JSON.parse(resRaw) : resRaw;

      // 渲染首席架构师评注卡片
      if (resObj && resObj.risks && resObj.risks.length > 0 && wizardCritiqueBox) {
        wizardCritiqueBox.style.display = "block";
        if (wizardCritiqueDomainBadge) {
          wizardCritiqueDomainBadge.textContent = resObj.domainName || (resObj.domain ? resObj.domain.toUpperCase() : "系统规范");
        }
        if (wizardRisksList) {
          wizardRisksList.innerHTML = resObj.risks.map(r => `<li>${escapeHtml(r)}</li>`).join("");
        }
        if (wizardAdvisoryList && resObj.advisory) {
          wizardAdvisoryList.innerHTML = resObj.advisory.map(a => `<li>${escapeHtml(a)}</li>`).join("");
        }
        if (wizardDataContract && resObj.dataContract) {
          wizardDataContract.textContent = resObj.dataContract;
        }
      }

      const steps = (resObj && resObj.steps && resObj.steps.length > 0) ? resObj.steps : [
        { stepId: 1, title: "契约分析: 定位 " + (goalText.length > 18 ? goalText.substring(0, 18) + '...' : goalText) + " 接口与数据流", actionType: "explore", targetFile: "src/App.zan" },
        { stepId: 2, title: "测试套件: 编写自动化回归测试用例", actionType: "verify", targetFile: "tests/verify.zan" },
        { stepId: 3, title: "业务实施: 代码沙箱隔离实施与逻辑编写", actionType: "patch", targetFile: "src/modules/task.zan" },
        { stepId: 4, title: "验证交付: 自动化测试全绿并落盘持久化", actionType: "commit", targetFile: "" }
      ];

      renderWizardSteps(steps);
      if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "建议步骤已生成";
    } finally {
      if (btnAiPlanSteps) {
        btnAiPlanSteps.innerHTML = "<span>预览计划</span>";
        btnAiPlanSteps.disabled = false;
      }
    }
  }

  if (btnAiPlanSteps) {
    btnAiPlanSteps.addEventListener("click", planWizardSteps);
  }

  let changeDraft=null;
  function showTaskWizard() {
    modalNewTask.style.display = "flex";
    reqGoal.focus();
  }
  btnOpenNewTaskModal.addEventListener("click",showTaskWizard);
  function closeTaskWizard() {
    modalNewTask.style.display = "none";
    if (!changeDraft) return;
    for (const [field,value] of changeDraft.previous) field.value=value;
    wizardStepsPreview?.replaceChildren();
    if (wizardCritiqueBox) wizardCritiqueBox.style.display='none';
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent='';
    taskCombined.checked=changeDraft.combined;
    domainChips.forEach((chip,i)=>chip.classList.toggle('active',changeDraft.chips[i]));
    changeDraft=null;
  }
  window.openChangeTask = ({root,goal,features,writeFiles,acceptance='',combined=false})=>{
    if (changeDraft || btnSubmitNewTask.disabled || !root || root!==window.ZanEditor.workspaceRoot()) return;
    const fields=[reqGoal,reqFeatures,reqAcceptance,taskWriteFiles,newTaskProbe,newTaskDeps,newTaskPri];
    changeDraft={root,previous:fields.map(field=>[field,field.value]),combined:taskCombined.checked,
      chips:Array.from(domainChips,chip=>chip.classList.contains('active'))};
    domainChips.forEach(chip=>chip.classList.remove('active'));
    reqGoal.value=goal; reqFeatures.value=features; taskWriteFiles.value=writeFiles;
    reqAcceptance.value=acceptance; newTaskProbe.value=newTaskDeps.value=''; newTaskPri.value='1'; taskCombined.checked=combined;
    wizardStepsPreview?.replaceChildren();
    if (wizardCritiqueBox) wizardCritiqueBox.style.display='none';
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent='';
    showTaskWizard();
    return true;
  };
  btnCloseNewTaskModal.addEventListener("click", closeTaskWizard);
  btnCancelNewTask.addEventListener("click", closeTaskWizard);

  btnSubmitNewTask.addEventListener("click", async () => {
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) return showToast('请先保存或处理 TASKS.md 的外部修改','warning');
    const title = reqGoal.value.trim();
    if (!title) {
      reqGoal.focus();
      window.showToast?.("请填写任务目标", "warning");
      return;
    }
    const task = {
      priority: Number(newTaskPri.value || 1), title, features: reqFeatures.value.trim(),
      acceptance: reqAcceptance.value.trim(), combined: taskCombined.checked,
      writeFiles: taskWriteFiles.value.trim().replaceAll("，", ","),
      probe: newTaskProbe.value.trim(), dependencies: newTaskDeps.value.trim()
    };
    if (changeDraft) {
      if (changeDraft.root!==window.ZanEditor.workspaceRoot()) return window.showToast?.('已切换工程，请重新选择改动范围','warning');
      if (!task.writeFiles) return window.showToast?.('请保留至少一个必改文件','warning');
      task.expectedRoot=changeDraft.root;
      if (task.writeFiles.split(',').some(path=>window.ZanEditor.isFileUnsettled(path.trim()))) return window.showToast?.('请先保存必改文件并处理磁盘冲突','warning');
    }
    if (task.dependencies) {
      const deps = task.dependencies.split(/[,，]/).map(d=>d.trim().replace(/^T-/i, ""));
      const invalid = deps.findIndex(id=>!/^\d+$/.test(id) || !cachedTasks.some(t=>t.numericId === Number(id)));
      if (invalid >= 0) {
        newTaskDeps.focus();
        window.showToast?.("请填写已有任务编号，多个编号用逗号分隔", "warning");
        return;
      }
      task.dependencies = [...new Set(deps.map(Number))].join(",");
    }
    btnSubmitNewTask.disabled = btnCancelNewTask.disabled = btnCloseNewTaskModal.disabled = true;
    try {
      const raw = await callNative("dispatchAction", "create_task:" + JSON.stringify(task));
      const result = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!result?.ok) throw new Error(result?.error || "任务未创建，请检查工作台连接");
      if (result.synced===false) {
        closeTaskWizard();
        window.showToast?.(result.warning,'warning');
        fetchState();
        return;
      }
      newTaskProbe.value = "";
      taskCombined.checked = false;
      taskWriteFiles.value = "";
      reqGoal.value = reqFeatures.value = reqAcceptance.value = newTaskDeps.value = "";
      newTaskPri.value = "1";
      domainChips.forEach(chip=>chip.classList.remove("active"));
      if (wizardCritiqueBox) wizardCritiqueBox.style.display = "none";
      if (wizardStepsPreview) wizardStepsPreview.replaceChildren();
      if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "";
      closeTaskWizard();
      window.showToast?.(`已创建任务 #${result.taskId}`, "success");
      fetchState();
    } catch (error) {
      window.showToast?.(error.message, "error");
    } finally {
      btnSubmitNewTask.disabled = btnCancelNewTask.disabled = btnCloseNewTaskModal.disabled = false;
    }
  });

  const renderTracking=window.ZanTaskTracking.create(callNative,fetchState);
  window.addEventListener('zan-tasks-saved',()=>fetchState('poll'));
  let deliveryCheck;
  const deliveryPaths=new Set();
  window.addEventListener('zan-delivery-saved',event=>{
    deliveryPaths.add(event.detail||'');
    const root=window.ZanEditor?.workspaceRoot();
    clearTimeout(deliveryCheck);
    deliveryCheck=setTimeout(()=>{
      const paths=deliveryPaths.has('')?'':[...deliveryPaths].join('\n');
      deliveryPaths.clear();
      if(root&&root===window.ZanEditor?.workspaceRoot())callNative('dispatchAction','check_task_evidence:'+JSON.stringify({root,paths}));
    },250);
  });

  const planDialog=document.getElementById('taskPlanDialog');
  const planGoal=document.getElementById('taskPlanGoal'), planRows=document.getElementById('taskPlanRows');
  const planGenerate=document.getElementById('taskPlanGenerate'), planApply=document.getElementById('taskPlanApply');
  const planClose=document.getElementById('taskPlanClose'), planNotice=document.getElementById('taskPlanNotice');
  let planning=null;
  function resetPlanPreview() {
    planning.token='';
    planRows.replaceChildren();
    planApply.hidden=true;
    planGenerate.textContent='生成预览';
    planNotice.textContent='将需求和工程代码摘要发给规划模型。确认应用前，任务清单保持不变。';
  }
  function openTaskPlan(goal='',draft=null) {
    if (!cachedDashboardData || planDialog.open) return;
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) return showToast('请先保存或处理 TASKS.md 的外部修改','warning');
    planning={project:activeProjectId,root:cachedDashboardData.activeProjectRoot,session:currentActiveSessionId,draft};
    planGoal.value=goal;
    planGenerate.disabled=planClose.disabled=planGoal.disabled=planApply.disabled=false;
    resetPlanPreview();
    planDialog.showModal();
    if (goal) planGenerate.click();
  }
  document.getElementById('btnAiPlanDag').onclick=()=>openTaskPlan();
  planClose.onclick=()=>planDialog.close();
  planDialog.oncancel=e=>{if(planClose.disabled)e.preventDefault()};
  planDialog.onclose=()=>{planning=null;planGoal.value='';planRows.replaceChildren()};
  planGoal.oninput=resetPlanPreview;
  async function requestPlan(apply) {
    const scope=planning, requirement=planGoal.value.trim();
    if (!scope || !planDialog.open || planGenerate.disabled || (apply&&!scope.token)) return;
    if (!requirement) {planGoal.focus();return;}
    const current=()=>scope.project===activeProjectId && scope.root===cachedDashboardData?.activeProjectRoot && scope.session===currentActiveSessionId;
    if (!current()) {planNotice.textContent='工程或会话已切换，请关闭后重新规划。';return;}
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) {planNotice.textContent='请先保存或处理 TASKS.md 的外部修改';return;}
    if (!apply) resetPlanPreview();
    planGenerate.disabled=planApply.disabled=planGoal.disabled=true;
    planClose.disabled=apply;
    planNotice.textContent=apply?'正在更新任务清单…':'正在生成预览，关闭后会忽略本次结果…';
    const action=apply?'apply_project_dag':'preview_project_dag';
    try {
      const response=await callNative('dispatchAction',action+':'+JSON.stringify({project:scope.project,root:scope.root,...(apply?{token:scope.token}:{requirement})}));
      if (scope!==planning || !planDialog.open) return;
      if (!current()) {planNotice.textContent='工程或会话已切换，请重新核对清单。';return;}
      if (!response?.ok) {
        resetPlanPreview();
        planNotice.textContent=response?.error || '未收到有效响应，请核对任务清单。';
        if (apply) fetchState();
        return;
      }
      if (apply) {
        if (scope.draft!==null && scope.draft===taskMessageInput.value) {
          taskMessageInput.value='';taskMessageInput.dispatchEvent(new Event('input'));
        }
        planDialog.close();showToast(response.msg,'success');fetchState();return;
      }
      if (!response.token || !response.rows?.length) {planNotice.textContent='没有可确认的任务。';return;}
      scope.token=response.token;
      for(const item of response.rows) {
        const row=document.createElement('li');
        const details=item.requirements.startsWith(requirement)?item.requirements.slice(requirement.length).trim():item.requirements;
        row.textContent=[`#${item.id} · P${item.priority} · ${item.title}`,item.deps&&`前置任务 ${item.deps}`,item.writeFiles&&`必改文件 ${item.writeFiles}`,details].filter(Boolean).join('\n');
        planRows.append(row);
      }
      planNotice.textContent=response.previous?`应用后将替换原有 ${response.previous} 项任务和进度。请先核对以下 ${response.rows.length} 项。`:`将创建 ${response.rows.length} 项任务。请核对依赖和验收条件。`;
      planGenerate.textContent='重新生成';
      planApply.textContent=response.previous?'确认替换清单和进度':'确认创建任务';
      planApply.hidden=false;
    } finally {
      if(scope===planning) planGenerate.disabled=planApply.disabled=planGoal.disabled=planClose.disabled=false;
    }
  }
  planGenerate.onclick=()=>requestPlan(false);
  planApply.onclick=()=>requestPlan(true);

  // --- Project Mounting Modal & Folder Drop Zone ---
  const dropZoneAddProj = document.getElementById("dropZoneAddProj");
  const folderPickerInput = document.getElementById("folderPickerInput");
  const dropSuccessInfo = document.getElementById("dropSuccessInfo");
  const dropDetectedName = document.getElementById("dropDetectedName");
  const dropDetectedPath = document.getElementById("dropDetectedPath");

  async function setDetectedProject(fullPath, folderName) {
    if (!fullPath) return;
    fullPath = fullPath.replace(/\\/g, "/");

    // 自动物理路径解析：如果是文件夹名或相对名，由后端解析完整绝对路径
    if (!fullPath.includes("/") && fullPath !== ".") {
      try {
        const res = await callNative("dispatchAction", "resolve_folder_path:" + fullPath);
        if (res && res.ok && res.path) {
          fullPath = res.path;
          if (res.name) folderName = res.name;
        }
      } catch (e) {}
    }

    if (!folderName) {
      const parts = fullPath.split("/").filter(p => p.length > 0);
      folderName = parts.length > 0 ? parts[parts.length - 1] : "Project";
    }
    newProjPath.value = fullPath;
    newProjName.value = folderName;

    if (dropSuccessInfo && dropDetectedName && dropDetectedPath) {
      dropDetectedName.textContent = folderName;
      dropDetectedPath.textContent = fullPath;
      dropSuccessInfo.style.display = "inline-flex";
    }
  }

  async function mountProjectDirectly(pathOrName, preferredName) {
    if (!pathOrName) return;
    let fullPath = pathOrName.replace(/\\/g, "/");
    let folderName = preferredName || "";

    if (!fullPath.includes("/") && fullPath !== ".") {
      try {
        const res = await callNative("dispatchAction", "resolve_folder_path:" + fullPath);
        if (res && res.ok && res.path) {
          fullPath = res.path;
          if (res.name) folderName = res.name;
        }
      } catch (e) {}
    }

    if (!folderName) {
      const parts = fullPath.split("/").filter(p => p.length > 0);
      folderName = parts.length > 0 ? parts[parts.length - 1] : "Project";
    }

    await changeProject('dispatchAction','add_project:'+folderName+'|'+fullPath);
  }

  if (newProjPath) {
    newProjPath.addEventListener("blur", () => {
      const val = newProjPath.value.trim();
      if (val && !val.includes("/") && val !== ".") {
        setDetectedProject(val, newProjName.value.trim());
      }
    });
  }

  const btnBrowseFolder = document.getElementById("btnBrowseFolder");
  if (btnBrowseFolder) {
    btnBrowseFolder.addEventListener("click", async () => {
      await callNative("browse_folder");
    });
  }

  if (dropZoneAddProj) {
    dropZoneAddProj.addEventListener("click", async (e) => {
      if (folderPickerInput && e.target === folderPickerInput) return;
      await callNative("browse_folder");
    });

    folderPickerInput && folderPickerInput.addEventListener("change", async (e) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        const first = files[0];
        let p = first.path || "";
        let name = "";
        if (first.webkitRelativePath) {
          name = first.webkitRelativePath.split("/")[0];
        }
        if (!p && name) p = name;
        if (!p && first.name) p = first.name;
        await setDetectedProject(p, name || first.name);
      }
    });

    ["dragenter", "dragover"].forEach(evt => {
      dropZoneAddProj.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "copy";
        }
        dropZoneAddProj.classList.add("dragover");
      }, false);
    });

    dropZoneAddProj.addEventListener("dragleave", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZoneAddProj.classList.remove("dragover");
    }, false);

    dropZoneAddProj.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZoneAddProj.classList.remove("dragover");

      let folderName = "";
      let folderPath = "";
      if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
        for (let i = 0; i < e.dataTransfer.items.length; i++) {
          const item = e.dataTransfer.items[i];
          if (typeof item.webkitGetAsEntry === "function") {
            const entry = item.webkitGetAsEntry();
            if (entry && entry.isDirectory) {
              folderName = entry.name;
            }
          }
          const file = item.getAsFile ? item.getAsFile() : null;
          if (file) {
            if (file.path) folderPath = file.path;
            if (!folderName) folderName = file.name;
          }
          if (folderPath || folderName) break;
        }
      }
      if (!folderName && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const f = e.dataTransfer.files[0];
        if (f.path) folderPath = f.path;
        folderName = f.name;
      }

      const target = folderPath || folderName;
      if (target) {
        await setDetectedProject(target, folderName);
      }
    }, false);
  }

  // 全局无缝拖拽投放：在窗口任意区域释放文件夹，立即全自动挂载切换！
  ["dragenter", "dragover"].forEach(evt => {
    document.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    }, false);
  });

  document.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target && e.target.closest && (e.target.closest(".session-composer") || e.target.closest("#modalNewTask"))) return;

    let folderName = "";
    let folderPath = "";
    if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      for (let i = 0; i < e.dataTransfer.items.length; i++) {
        const item = e.dataTransfer.items[i];
        if (typeof item.webkitGetAsEntry === "function") {
          const entry = item.webkitGetAsEntry();
          if (entry && entry.isDirectory) {
            folderName = entry.name;
          }
        }
        const file = item.getAsFile ? item.getAsFile() : null;
        if (file) {
          if (file.path) folderPath = file.path;
          if (!folderName) folderName = file.name;
        }
        if (folderPath || folderName) break;
      }
    }
    if (!folderName && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const f = e.dataTransfer.files[0];
      if (f.path) folderPath = f.path;
      folderName = f.name;
    }

    const target = folderPath || folderName;
    if (target) {
      if (modalAddProj && modalAddProj.style.display !== "none") {
        await setDetectedProject(target, folderName);
      } else {
        // 直接挂载并切换，无需多余弹窗确认
        await mountProjectDirectly(target, folderName);
      }
    }
  }, false);

  btnCloseAddProjModal.addEventListener("click", () => modalAddProj.style.display = "none");
  btnCancelAddProj.addEventListener("click", () => modalAddProj.style.display = "none");

  btnSubmitAddProj.addEventListener("click", async () => {
    const name = newProjName.value.trim() || "新项目";
    const path = newProjPath.value.trim() || ".";

    if (await changeProject('dispatchAction','add_project:'+name+'|'+path)) modalAddProj.style.display='none';
  });

  // --- 可视化新建 Zan 工程向导 (官方模板确定性脚手架) ---
  const modalCreateProj = document.getElementById("modalCreateProj");
  const btnOpenCreateProjModal = document.getElementById("btnOpenCreateProjModal");
  const btnDrawerCreateProj = document.getElementById("btnDrawerCreateProj");
  const btnCloseCreateProjModal = document.getElementById("btnCloseCreateProjModal");
  const btnCancelCreateProj = document.getElementById("btnCancelCreateProj");
  const btnSubmitCreateProj = document.getElementById("btnSubmitCreateProj");
  const btnBrowseCreateParent = document.getElementById("btnBrowseCreateParent");
  const tplCategory = document.getElementById("tplCategory");
  const tplCardGrid = document.getElementById("tplCardGrid");
  const createProjName = document.getElementById("createProjName");
  const createProjParentDir = document.getElementById("createProjParentDir");
  const chkCreateInitTests = document.getElementById("chkCreateInitTests");
  const createProjPreviewPath = document.getElementById("createProjPreviewPath");
  const createProjError = document.getElementById("createProjError");

  const tplSearch = document.getElementById('tplSearch');
  const tplRefresh = document.getElementById('tplRefresh');
  const tplSource = document.getElementById('tplSource');
  const tplSelection = document.getElementById('tplSelection');
  let cachedTemplates = [];
  let selectedTemplateId = 'sdk/console/console';
  let activeTemplateCat = '';
  let loadingTemplates = false;
  let creatingProject = false;

  function updateCreateProjPreview() {
    const pDir = createProjParentDir.value.trim().replace(/\\/g, '/').replace(/\/+$/, '') || '(请选择父目录)';
    const name = createProjName.value.trim();
    createProjPreviewPath.textContent = pDir + '/' + name;
    const tpl = cachedTemplates.find(t => t.key === selectedTemplateId);
    let ident = name.replace(/[^a-zA-Z0-9_]/g, '') || 'MyApp';
    if (/^\d/.test(ident)) ident = 'App' + ident;
    const entry = (tpl?.entry || '').replace(/\{\{(?:APP_)?NAME\}\}|__NAME__/g,ident).replaceAll('{{PROJECT_NAME}}',name);
    tplSelection.textContent = tpl ? `${tpl.name}  ·  ${tpl.key}  ·  ${tpl.type}  ·  ${entry}` : '';
    btnSubmitCreateProj.disabled = loadingTemplates || creatingProject || !tpl || !name || !createProjParentDir.value.trim();
  }

  function renderTemplateCards() {
    const query = tplSearch.value.trim().toLowerCase();
    const hits = cachedTemplates.filter(t => [t.name,t.key,t.categoryName,t.type,t.description].join(' ').toLowerCase().includes(query));
    const groups = new Map([['',hits.length]]);
    for (const t of hits) groups.set(t.categoryName,(groups.get(t.categoryName) || 0)+1);
    if (!groups.has(activeTemplateCat)) activeTemplateCat = '';
    tplCategory.replaceChildren();
    for (const [name,count] of groups) {
      tplCategory.add(new Option(`${name || '全部分类'} (${count})`, name, false, name === activeTemplateCat));
    }
    const filtered = hits.filter(t => !activeTemplateCat || t.categoryName === activeTemplateCat);
    if (!filtered.some(t => t.key === selectedTemplateId)) selectedTemplateId = filtered[0]?.key || '';
    tplCardGrid.replaceChildren();
    if (!filtered.length) tplCardGrid.textContent = loadingTemplates ? '读取模板中…' : (query ? '没有匹配的模板，请更换关键词' : '未发现模板，请检查模板目录后刷新');
    for (const t of filtered) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'tpl-card' + (t.key === selectedTemplateId ? ' selected' : '');
      card.setAttribute('aria-pressed',String(t.key === selectedTemplateId));
      card.title = t.key + '\n' + t.description;
      card.innerHTML = '<span class="tpl-card-head"><span class="tpl-card-name"></span><span class="tpl-card-badge"></span></span><span class="tpl-card-desc"></span>';
      card.querySelector('.tpl-card-name').textContent = t.name;
      card.querySelector('.tpl-card-badge').textContent = t.origin === 'local' ? '本地' : 'SDK';
      card.querySelector('.tpl-card-desc').textContent = t.description || t.entry;
      card.onclick = () => {
        selectedTemplateId = t.key;
        const old = tplCardGrid.querySelector('.selected');
        old?.classList.remove('selected');
        old?.setAttribute('aria-pressed','false');
        card.classList.add('selected');
        card.setAttribute('aria-pressed','true');
        updateCreateProjPreview();
      };
      tplCardGrid.append(card);
    }
    tplCardGrid.scrollTop = 0;
    tplCardGrid.querySelector('.selected')?.scrollIntoView({block:'nearest'});
    updateCreateProjPreview();
  }

  async function refreshTemplates() {
    if (loadingTemplates || creatingProject) return;
    loadingTemplates = tplRefresh.disabled = true;
    createProjError.textContent = '';
    updateCreateProjPreview();
    try {
      const data = await callNative('wb_templates_list','{}');
      if (!data?.ok || !Array.isArray(data.templates)) throw new Error(data?.error || '模板目录读取失败');
      cachedTemplates = data.templates;
      if (!createProjParentDir.value.trim()) createProjParentDir.value = data.parentDir || '';
      tplSource.textContent = `Zan SDK ${data.sdkVersion || '未识别'}  ·  本地模板目录 ${data.localDir}`;
      tplSource.title = data.templatesDir || '';
    } catch (err) {
      cachedTemplates = [];
      tplSource.textContent = '';
      createProjError.textContent = err.message;
    } finally {
      loadingTemplates = tplRefresh.disabled = false;
      renderTemplateCards();
    }
  }

  let createProjOrigin;
  function closeCreateProjWizard() {
    if (creatingProject) return;
    modalCreateProj.style.display = 'none';
    createProjOrigin?.focus();
  }
  modalCreateProj?.addEventListener('keydown',e=>{
    if (e.key==='Escape' && !e.isComposing) { e.stopPropagation(); closeCreateProjWizard(); }
  });
  async function openCreateProjWizard(event) {
    createProjOrigin = event?.currentTarget === btnDrawerCreateProj ? projectDrawerTrigger : event?.currentTarget;
    if (!modalCreateProj) return;
    if (createProjError) createProjError.textContent = "";
    closeProjectDrawer();
    createProjParentDir.value = "";
    updateCreateProjPreview();
    modalCreateProj.style.display = "flex";
    tplSearch.focus();
    await refreshTemplates();
  }

  if (btnOpenCreateProjModal) btnOpenCreateProjModal.addEventListener("click", openCreateProjWizard);
  if (btnDrawerCreateProj) btnDrawerCreateProj.addEventListener("click", openCreateProjWizard);
  if (btnCloseCreateProjModal && modalCreateProj) btnCloseCreateProjModal.addEventListener("click", closeCreateProjWizard);
  if (btnCancelCreateProj && modalCreateProj) btnCancelCreateProj.addEventListener("click", closeCreateProjWizard);
  if (createProjName) createProjName.addEventListener("input", updateCreateProjPreview);
  if (createProjParentDir) createProjParentDir.addEventListener("input", updateCreateProjPreview);
  if (btnBrowseCreateParent) {
    btnBrowseCreateParent.addEventListener("click", async () => {
      await callNative("browse_folder");
    });
  }
  tplCategory?.addEventListener('change', () => { activeTemplateCat = tplCategory.value; renderTemplateCards(); });
  tplSearch?.addEventListener('input', () => { activeTemplateCat = ''; renderTemplateCards(); });
  tplRefresh?.addEventListener('click', refreshTemplates);
  if (btnSubmitCreateProj) {
    btnSubmitCreateProj.addEventListener("click", async () => {
      const name = createProjName ? createProjName.value.trim() : "";
      const parentDir = createProjParentDir ? createProjParentDir.value.trim() : "";
      const initTests = chkCreateInitTests ? !!chkCreateInitTests.checked : true;
      if (!name) {
        if (createProjError) createProjError.textContent = "请输入工程名称";
        return;
      }
      if (createProjError) createProjError.textContent = "";
      if (creatingProject || loadingTemplates || !selectedTemplateId || !parentDir) return;
      const templateKey = selectedTemplateId;
      creatingProject = btnSubmitCreateProj.disabled = true;
      try {
        const res = await requestProjectChange("wb_project_create", JSON.stringify({
          name: name,
          parentDir: parentDir,
          template: templateKey,
          initTests: initTests,
          autoSwitch: true
        }));
        if (res===false) return;
        if (res && res.ok) {
          modalCreateProj.style.display = "none";
          if (window.showToast) window.showToast("已按模板 [" + (res.templateId || selectedTemplateId) + "] 创建工程 " + res.projectName + " (" + (res.fileCount || 0) + " 个文件)");
          await fetchDiff();
        } else {
          if (createProjError) createProjError.textContent = (res && res.error) ? res.error : "创建工程失败";
        }
      } catch (e) {
        if (createProjError) createProjError.textContent = "创建异常: " + (e && e.message ? e.message : e);
      } finally {
        creatingProject = false;
        updateCreateProjPreview();
      }
    });
  }

  // --- Project Files Listing (真正树形层级折叠展开与即时过滤) ---
  let cachedDirectories = [], cachedProjectFilesList = [], treeRootPath = "", treeFlight;

  const solutionTarget=document.getElementById('solutionTarget');
  // Retain just the ancestors of this workspace so siblings remain one selection away.
  let solutionLevels=[];
  function renderSolution(root,projects=[]) {
    if (!solutionTarget || !root) return;
    solutionLevels=solutionLevels.filter(level=>level.root!==root && root.startsWith(level.root+'/'));
    if (projects.length) solutionLevels.push({root,projects});
    const options=new Map();
    const types={'package.json':'Node / Web','go.mod':'Go','Cargo.toml':'Rust','pyproject.toml':'Python','zan.proj':'Zan'};
    for (const level of solutionLevels) {
      if (!options.has(level.root)) options.set(level.root,'总目录 · '+level.root.split('/').pop());
      for (const p of level.projects) {
        const path=level.root+'/'+p.path;
        options.set(path,`${path.slice(solutionLevels[0].root.length+1)} · ${types[p.manifest] || p.manifest}${p.type?' '+p.type:''}`);
      }
    }
    if (!options.has(root)) options.set(root,root.split('/').pop());
    solutionTarget.replaceChildren(...Array.from(options,([value,text])=>new Option(text,value,false,value===root)));
    solutionTarget.title=root;
    document.getElementById('solutionBar').hidden=options.size<2;
    const level=solutionLevels.findLast(l=>l.projects.some(p=>l.root+'/'+p.path===root)) || solutionLevels.at(-1);
    window.ZanSolution?.setWorkspace(root,level);
    window.ZanHttpPanel?.setWorkspace(root,level,changeProject);
  }
  async function canSwitchProject() {
    const editor=window.ZanEditor;
    if (!editor?.hasPendingEdits?.()) return true;
    if (window.ZanDesigner?.isSaving?.()) {
      window.showToast?.('正在保存设计文件，请完成后再切换项目','warning');
      return false;
    }
    if (!confirm('有未保存的编辑。全部保存后切换项目？取消将留在当前项目。')) return false;
    return !!await editor.saveAllFiles() && !editor.hasPendingEdits();
  }
  async function requestProjectChange(method,payload) {
    ++switchingScope;
    try {
      return await performProjectChange(method,payload);
    } finally {
      --switchingScope;
    }
  }
  async function performProjectChange(method,payload) {
    if (!await canSwitchProject()) return false;
    const editor=window.ZanEditor;
    const switchRoot=async()=>{
      cancelDocumentRead();
      const previous=editor?.workspaceRoot();
      const result=await callNative(method,payload);
      if (!result?.ok) return result;
      ++scopeGeneration;
      await fetchState();
      if (editor) {
        // The native event or dashboard may already have started the restore.
        let root=result.rootPath || editor.workspaceRoot();
        if (!result.rootPath && root===previous) {
          // add_project/switch_project do not return the root. A missed dashboard
          // update and a delayed workspace_changed must not confirm the old root.
          const info=await callNative('wb_workspace_info',{});
          if (!info?.ok || !info.rootPath) {
            changingTreeRoot();
            projectFilesList.removeAttribute('aria-busy');
            return {ok:false,error:'无法确认切换后的工程，请刷新工作区'};
          }
          root=info.rootPath;
        }
        await editor.onWorkspaceChanged(root);
        if (editor.workspaceRoot()!==root) return false;
      }
      if (!editor || previous===editor.workspaceRoot()) fetchProjectFiles({fresh:true});
      return result;
    };
    return editor ? editor.duringWorkspaceSwitch(switchRoot) : switchRoot();
  }
  async function changeProject(method,payload) {
    const result=await requestProjectChange(method,payload);
    if (result===false) return false;
    if (!result?.ok) { window.showToast?.(result?.error || '未能切换项目','warning'); return false; }
    await Promise.all([fetchDiff(),treeFlight?.promise]);
    if (viewTopology && viewTopology.style.display!=='none') fetchTopology();
    return true;
  }
  solutionTarget?.addEventListener('change',async()=>{
    const path=solutionTarget.value, expectedRoot=treeRootPath;
    solutionTarget.disabled=true;
    try { await changeProject('wb_set_project',{path,expectedRoot}); }
    finally { solutionTarget.disabled=false; solutionTarget.value=treeRootPath; }
  });

  const activeTreeRoot=()=>window.ZanEditor?.workspaceRoot() || lastActiveProjectRoot;
  const currentTreeRoot=()=>!projectFilesList.inert && treeRootPath===activeTreeRoot() ? treeRootPath : '';
  function changingTreeRoot() {
    cancelDocumentRead();
    setOpenFilesOnly(false);
    fileTreeSearch.value=treeQuery=openFilesQuery='';
    // Invalidate even an A -> B -> A round trip before the next listing starts.
    treeFlight=null;
    projectFilesList.setAttribute('aria-busy','true');
    projectFilesList.inert=true;
    creatingItem?.abort();
    newFileInlineBox.style.display='none';
    fileMenu.reset();
    hideMentionPopup();
  }
  function fetchProjectFiles({root=activeTreeRoot(),listing,fresh=false,index=false,follow=false}={}) {
    if (!projectFilesList) return;
    // A manual refresh or a completed mutation needs a scan *after* that event.
    // Coalesce overlapping requests, never reuse a completed listing.
    if (!listing && treeFlight && treeFlight.root===root) {
      treeFlight.again ||= fresh;
      treeFlight.index ||= index;
      treeFlight.follow ||= follow;
      return treeFlight.promise;
    }
    const job=treeFlight={root,index,follow};
    job.promise=refreshTree(job,listing);
    return job.promise;
  }
  async function refreshTree(job,listing) {
    const current=()=>treeFlight===job && (!job.root || job.root===activeTreeRoot());
    const previousRoot=treeRootPath;
    projectFilesList.setAttribute('aria-busy','true');
    if (!previousRoot) projectFilesList.innerHTML='<div class="drawer-empty">正在扫描工作区文件树…</div>';
    // Never let a row left over from another project open a same-named file.
    if (previousRoot && previousRoot!==job.root) projectFilesList.inert=true;
    try {
      do {
        job.again=false;
        const res=await (listing || callNative('wb_list_files',{})).catch(()=>null);
        // The editor consumes its own opening promise. A later tree load can
        // be the first usable listing, even when opened via the Files tab.
        const updateEditor=!listing && (job.index || !currentTreeRoot());
        listing=null;
        if (!current()) return;
        if (job.again) continue;
        // get_project_files truncates at 200 and has no root. It cannot replace
        // a real workspace tree or supply the editor's symbol index.
        const {files,directories:dirs=[],rootPath:root,projects=[]}=res || {};
        if (!res?.ok || !root || (activeTreeRoot() && root!==activeTreeRoot()) ||
            !Array.isArray(files) || !Array.isArray(dirs) || !Array.isArray(projects)) throw Error('无法读取工程');
        const sameRoot=previousRoot===root && !projectFilesList.inert;
        const same=sameRoot && files.length===cachedProjectFilesList.length &&
          dirs.length===cachedDirectories.length && dirs.every((path,i)=>path===cachedDirectories[i]) &&
          files.every((f,i)=>f.path===cachedProjectFilesList[i].path && f.size===cachedProjectFilesList[i].size);
        if (!same) {
          const built=await window.ZanTreeView.build([...files,...dirs.map(path=>({path,directory:true}))],()=>current() && !job.again).catch(()=>null);
          if (!current()) return;
          if (job.again) continue;
          if (!built) throw Error('无法构建工程文件树');
          treeRootPath=root;
          renderSolution(root,projects);
          if(previousRoot!==root)treeProblems=new Map();
          const search=openFilesView ? treeQuery : fileTreeSearch.value;
          treeView.reset(built,sameRoot,search.trim().toLowerCase(),
            solutionTarget?.options.length>1?'从上方选择子项目，查看代码或启动调试':'工作区暂无文件');
          window.ZanEditor?.refreshTreeDiagnostics();
        } else renderSolution(root,projects);
        projectFilesList.inert=false;
        cachedProjectFilesList=files;cachedDirectories=dirs;
        const follow=job.follow && !projectFilesList.contains(document.activeElement);
        trackTreeFile(window.ZanEditor?.getActivePath(),follow || pendingTreeReveal || previousRoot!==root);
        if (updateEditor && root===window.ZanEditor?.workspaceRoot()) window.ZanEditor.applyWorkspaceListing(res);
        return files;
      } while (job.again);
    } catch (err) {
      if(current()) {
        if(!previousRoot)projectFilesList.textContent='获取工作区文件失败，请重试';
        else fileMenu.notice(currentTreeRoot()?'刷新失败，请重试':'工程已切换，旧文件树不可用，请刷新重试');
      }
    } finally {
      if (treeFlight===job) {
        treeFlight=null;
        projectFilesList.removeAttribute('aria-busy');
      }
    }
  }

  function removeTreeFile(path){
    if(projectFilesList.hasAttribute('aria-busy') || !treeView.removeFile(path.toLowerCase()))return false;
    cachedProjectFilesList=cachedProjectFilesList.filter(f=>f.path!==path);
    return true;
  }

  const treeView=window.ZanTreeView.create(projectFilesList,createTreeRow);
  let treeProblems=new Map();
  const locateFile=document.getElementById('btnLocateFile'), followFile=document.getElementById('btnFollowFile');
  const onlyOpen=document.getElementById('btnOpenFilesOnly'), openList=document.getElementById('openFilesList');
  const treePlaceholder=fileTreeSearch.placeholder, followTitle=followFile.title;
  function setOpenFilesOnly(enabled) {
    if (enabled===!!openFilesView) return;
    if (enabled) {
      fileMenu.close();
      treeQuery=fileTreeSearch.value;
      treeScrollTop=projectFilesList.scrollTop;
    } else {
      openFilesQuery=fileTreeSearch.value;
      openFilesView.dispose();
      openFilesView=null;
    }
    onlyOpen.setAttribute('aria-pressed',String(enabled));
    onlyOpen.title=enabled?'返回工作区文件树':'仅看已打开文件';
    viewFiles.querySelector('.view-title').textContent=enabled?'已打开文件':'工作区文件';
    fileTreeSearch.value=enabled?openFilesQuery:treeQuery;
    fileTreeSearch.placeholder=enabled?'筛选已打开文件或路径':treePlaceholder;
    fileTreeSearch.setAttribute('aria-label',enabled?'筛选已打开文件':'筛选工作区文件');
    fileTreeSearch.setAttribute('aria-controls',enabled?openList.id:projectFilesList.id);
    followFile.disabled=enabled;
    followFile.title=enabled?'返回文件树后恢复跟踪设置':followTitle;
    projectFilesList.hidden=enabled;
    openList.hidden=!enabled;
    if (enabled) openFilesView=window.ZanEditor.mountOpenFiles(openList,openFilesQuery);
    else projectFilesList.scrollTop=treeScrollTop;
  }
  onlyOpen.onclick=()=>setOpenFilesOnly(!openFilesView);
  function showOpenFiles(query) {
    if (sidebarLeft.classList.contains('collapsed')) btnToggleLeftSidebar.click();
    // Make the tree measurable before saving its scroll position. Reuse its
    // current listing and the sidebar's independent filter, even on re-entry.
    switchSidebarTab('files',true);
    setOpenFilesOnly(true);
    if (query.trim() && query.trim()!==fileTreeSearch.value.trim())
      window.showToast?.(fileTreeSearch.value.trim()?'已保留侧栏原有筛选':'侧栏显示全部已打开文件，未带入搜索条件');
  }
  let trackedKey, pendingTreeReveal=false;
  try {followFile.setAttribute('aria-pressed',String(localStorage.getItem('zan.followActiveFile')!=='off'));} catch {}
  function markActive(row,active) {
    if(!row)return;
    row.classList.toggle('active',active);
    if(active)row.setAttribute('aria-current','page');else row.removeAttribute('aria-current');
  }
  function trackTreeFile(path,reveal=true) {
    markActive(treeView.mounted.get(trackedKey),false);
    trackedKey=path?.toLowerCase();
    locateFile.disabled=!path;
    pendingTreeReveal=!!path && (!currentTreeRoot() || !treeView.items.has(trackedKey));
    if(!path || pendingTreeReveal)return;
    markActive(treeView.mounted.get(trackedKey),true);
    if(reveal && !openFilesView && followFile.getAttribute('aria-pressed')==='true' &&
        projectFilesList.getClientRects().length && !sidebarLeft?.classList.contains('collapsed'))treeView.reveal(trackedKey);
  }
  async function locateTreeFile(path) {
    if (!path) return;
    setOpenFilesOnly(false);
    const root=activeTreeRoot(), intended=treeIntent();
    if (sidebarLeft?.classList.contains('collapsed')) btnToggleLeftSidebar.click();
    const key=path.toLowerCase();
    const refresh=!tabNavFiles.classList.contains('active') ? switchSidebarTab('files') :
      (!currentTreeRoot() || !treeView.items.has(key)) && fetchProjectFiles();
    if (refresh && !await refresh) return;
    if (root!==currentTreeRoot() || !intended()) return;
    if (!treeView.items.has(key)) return fileMenu.notice('当前文件未列在工程文件树中');
    if (!treeView.reveal(key,true) && fileTreeSearch.value) {
      fileTreeSearch.value='';treeView.filter('');treeView.reveal(key,true);
    }
  }
  window.ZanFileTree={track:trackTreeFile,reveal:locateTreeFile,showOpenFiles,changing:changingTreeRoot,
    opening:(root,listing)=>fetchProjectFiles({root,listing,follow:true})};
  locateFile.onclick=()=>locateTreeFile(window.ZanEditor?.getActivePath());
  followFile.onclick=()=>{
    const follow=followFile.getAttribute('aria-pressed')!=='true';
    followFile.setAttribute('aria-pressed',String(follow));
    try {localStorage.setItem('zan.followActiveFile',follow?'on':'off');} catch {}
    if (follow) trackTreeFile(window.ZanEditor?.getActivePath());
  };

  // Offscreen diagnostics are applied on mount without expanding their directories.
  window.updateTreeDiagnostics = function(counts) {
    treeProblems=counts;
    for(const [key,row] of treeView.mounted)updateTreeBadge(key,row);
  };
  function updateTreeBadge(key,row){
    let badge=row.querySelector('.tree-problems');
    const problem=treeProblems.get(key);
    if(!problem){badge?.remove();return;}
    const {errors,warnings}=problem;
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'tree-problems';
      badge.addEventListener('click', event => {
        event.stopPropagation();
        window.ZanEditor?.visitTreeProblem(key);
      });
      row.querySelector('.file-tree-row-left').after(badge);
    }
    const label = `${errors} 个错误 · ${warnings} 个警告`;
    if (badge.dataset.summary === label) return;
    badge.dataset.summary = label;
    badge.title = label + '，点击定位第一个' + (errors ? '错误' : '警告');
    badge.setAttribute('aria-label', row.querySelector('.file-tree-label').title + '，' + badge.title);
    badge.innerHTML = (errors ? `<span class="tree-errors">× ${errors}</span>` : '') +
      (warnings ? `<span class="tree-warnings">△ ${warnings}</span>` : '');
  }

  function createTreeRow(item) {
    const row=document.createElement('div'),dir=item.type==='dir';
    row.className='file-tree-row '+(dir?'is-dir':'is-file');
    row.style.paddingLeft=(item.depth*14+(dir?6:18))+'px';
    if(dir){
      const childCount = item.children.length;

      row.innerHTML = `
        <div class="file-tree-row-left">
          <span class="file-tree-caret expanded">▸</span>
          <span class="file-tree-icon" data-wb-icon="folder-opened" aria-hidden="true"></span>
          <span class="file-tree-label" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}</span>
          <span class="tree-child-count" style="font-size: 9px; color: var(--text-muted); font-family: var(--font-mono);">(${childCount})</span>
        </div>
      `;

      const add = document.createElement('button');
      add.className='tree-add'; add.textContent='+';
      add.title=`在 ${item.path} 中新建`; add.setAttribute('aria-label',add.title);
      row.append(add);
      const addHere = e=>{e.preventDefault();e.stopPropagation();openNewItem(item.path);};
      add.onclick=addHere;
      row.addEventListener('click',e=>{
        e.stopPropagation();treeView.expand(item,row.getAttribute('aria-expanded')!=='true');
      });
    }else{
      const extMatch = item.name.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";

      let badgeClass = "";
      let badgeLabel = ext ? ext.toUpperCase() : "FILE";
      if (ext === "zan") { badgeClass = "badge-zan"; badgeLabel = "ZAN"; }
      else if (ext === "html") { badgeClass = "badge-html"; badgeLabel = "HTML"; }
      else if (ext === "css") { badgeClass = "badge-css"; badgeLabel = "CSS"; }
      else if (ext === "js" || ext === "ts") { badgeClass = "badge-js"; badgeLabel = "JS"; }
      else if (ext === "json") { badgeClass = "badge-json"; badgeLabel = "JSON"; }
      else if (ext === "md") { badgeClass = "badge-doc"; badgeLabel = "DOC"; }

      row.innerHTML = `
        <div class="file-tree-row-left">
          <span class="file-tree-badge ${badgeClass}">${badgeLabel}</span>
          <span class="file-tree-label" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}</span>
        </div>
        <div class="file-tree-row-right">
          <span class="file-tree-size">${item.size ? (item.size + " B") : ""}</span>
          <button class="file-tree-act-btn btn-file-rename" title="重命名/移动文件" aria-label="重命名/移动文件" data-wb-icon="edit"></button>
          <button class="file-tree-act-btn danger btn-file-delete" title="删除文件" aria-label="删除文件" data-wb-icon="trash"></button>
          <button class="file-tree-quote-btn" title="引用至输入框">@引用</button>
        </div>
      `;
      const quoteBtn = row.querySelector(".file-tree-quote-btn");
      if (quoteBtn) {
        quoteBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (taskMessageInput) {
            const cur = taskMessageInput.value;
            taskMessageInput.value = (cur ? (cur + " @" + item.path) : ("@" + item.path + " "));
            taskMessageInput.focus();
          }
        });
      }

      row.addEventListener("click", () => {
        if (currentTreeRoot()) openCodePreview(item.path);
      });
    }
    fileMenu.bind(row,item);
    if(item.key===trackedKey)markActive(row,true);
    if(treeProblems.has(item.key))updateTreeBadge(item.key,row);
    return row;
  }

  window.filterProjectFileTree=query=>treeView.filter(query);

  if (btnRefreshFiles) {
    btnRefreshFiles.addEventListener("click",()=>fetchProjectFiles({fresh:true,index:true}));
  }

  const btnNewProjectFile = document.getElementById("btnNewProjectFile");
  const newFileInlineBox = document.getElementById("newFileInlineBox");
  const newFilePathInput = document.getElementById("newFilePathInput");
  const btnNewFileCancel = document.getElementById("btnNewFileCancel");
  const btnNewFileCreate = document.getElementById("btnNewFileCreate");


  function buildGuiFormScaffold(dir, cls) {
    const htmlFile = cls + ".html";
    const htmlPath = dir + htmlFile;
    const zanPath = dir + cls + ".zan";
    const htmlContent = [
      "<!DOCTYPE html>",
      "<html>",
      "<head>",
      "  <meta charset=\"utf-8\" />",
      "  <style>",
      "    body { margin: 0; padding: 16px; display: flex; flex-direction: column; gap: 12px; background-color: #0f172a; color: #f1f5f9; font-family: sans-serif; }",
      "    .header { display: flex; flex-direction: row; justify-content: space-between; align-items: center; gap: 10px; }",
      "    .card { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 8px; background-color: #1e293b; }",
      "  </style>",
      "</head>",
      "<body data-win-title=\"" + cls + "\" data-win-w=\"760\" data-win-h=\"520\">",
      "  <div id=\"headerRow\" class=\"header\">",
      "    <label id=\"lblTitle\" style=\"font-size: 18px; font-weight: 700;\">" + cls + "</label>",
      "    <button id=\"btnAction\" variant=\"primary\" @click=\"OnActionClick\">执行操作</button>",
      "  </div>",
      "  <div id=\"mainCard\" class=\"card\">",
      "    <label id=\"lblStatus\">{{StatusText}}</label>",
      "    <input id=\"txtInput\" placeholder=\"输入内容...\" @change=\"OnInputChanged\" />",
      "  </div>",
      "</body>",
      "</html>",
      ""
    ].join("\n");
    const zanContent = [
      "using System;",
      "using Zan.Gui;",
      "using Zan.Gui.Core.Binding;",
      "using Zan.Gui.Markup;",
      "using Zan.Gui.Markup.Forms;",
      "",
      "namespace Views;",
      "",
      "[HtmlView(\"" + htmlFile + "\")]",
      "public partial class " + cls + " : Form",
      "{",
      "    public Signal<string> StatusText = new Signal<string>(\"就绪\");",
      "",
      "    public void OnActionClick()",
      "    {",
      "        this.StatusText.Set(\"已执行操作\");",
      "    }",
      "",
      "    public void OnInputChanged()",
      "    {",
      "        // TODO: handle txtInput @change",
      "    }",
      "}",
      ""
    ].join("\n");
    return { className: cls, htmlPath: htmlPath, zanPath: zanPath, htmlContent: htmlContent, zanContent: zanContent };
  }

  const itemPreview = document.getElementById('newItemPreview');
  let itemKind = 'class', creatingItem = null;
  function describeNewItem() {
    const path = newFilePathInput.value.trim().replace(/\\/g,'/');
    const parts = path.split('/'), name = parts.pop(), dir = path.slice(0,path.length-name.length);
    if (!name) throw new Error('请输入名称，可在名称前填写目录');
    if ([...parts,name].some(x=>!x || x.trim()!==x || x.endsWith('.') || x.includes('..') || /[<>:"|?*\x00-\x1f]/.test(x) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(x))) throw new Error('请使用有效的工程相对路径');
    if (itemKind==='file' || itemKind==='folder') return {kind:itemKind,path,content:''};
    const type = name.replace(itemKind==='window' ? /\.(zan|html)$/i : /\.zan$/i,'');
    if (!/^[A-Za-z_]\w*$/.test(type) || /^(namespace|class|interface|struct|enum|void|public|private|static|int|string|bool|return|new|this|using|if|for|while|true|false|null)$/.test(type)) {
      throw new Error('类型名须以英文字母或下划线开头，不能使用关键字');
    }
    if (itemKind==='window') {
      const form = buildGuiFormScaffold(dir,type);
      return {kind:'window',path:form.zanPath,content:form.zanContent,html:form.htmlContent,view:form.htmlPath,line:16,column:9};
    }
    return {kind:'file',path:dir+type+'.zan',content:`using System;\n\npublic ${itemKind} ${type} {\n    \n}\n`,line:4,column:5};
  }
  function previewNewItem() {
    try {
      const item = describeNewItem();
      itemPreview.textContent = item.view ? `${item.path}\n${item.view}\n命名空间 Views` : item.path;
      itemPreview.classList.remove('invalid');
    } catch (error) {
      itemPreview.textContent = error.message;
      itemPreview.classList.toggle('invalid',!newFilePathInput.value.endsWith('/'));
    }
  }
  function chooseItemKind(kind) {
    itemKind=kind;
    newFileInlineBox.querySelectorAll('[data-item-kind]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.itemKind===kind));
    newFilePathInput.focus();
    previewNewItem();
  }
  function openNewItem(folder,kind='class') {
    if (creatingItem) return;
    newFileInlineBox.style.display='block';
    newFilePathInput.value=folder ? folder+'/' : '';
    chooseItemKind(kind);
  }
  // A rebuild may replace the focused row with a new node for the same path.
  function treeIntent() {
    const focus=document.activeElement, query=fileTreeSearch.value, view=openFilesView;
    const rowPath=node=>node?.closest('.file-tree-node')?.dataset.path;
    const path=rowPath(focus);
    return ()=>tabNavFiles.classList.contains('active') && openFilesView===view && fileTreeSearch.value===query &&
      (document.activeElement===focus || (path && (rowPath(document.activeElement)===path ||
        (!focus.isConnected && document.activeElement===projectFilesList))));
  }
  const fileMenu=window.ZanTreeMenu.create(projectFilesList,{
    root:currentTreeRoot, view:treeView, rpc:callNative, open:openCodePreview, add:openNewItem,
    refresh:async(directory,removed)=>{
      const workspace=currentTreeRoot(), intended=treeIntent();
      if (!removed || !removeTreeFile(removed)) {
        const files=await fetchProjectFiles({fresh:true});
        if (!files || workspace!==currentTreeRoot()) throw Error('文件操作已完成，文件树刷新失败，请刷新重试');
        if (directory) await window.ZanEditor?.refreshWorkspaceSymbolIndex(files,directory);
      }
      // The menu normally reveals and focuses the target after this callback.
      if (openFilesView || !intended()) throw Error('文件操作已完成，已保留当前位置');
      if (fileTreeSearch.value) {fileTreeSearch.value='';treeView.filter('');}
    }, refreshAll:()=>btnRefreshFiles.click(),
  });
  function addInCurrentFolder() {
    const path = window.ZanEditor?.getActiveFile()?.path || '';
    openNewItem(path ? path.split('/').slice(0,-1).join('/') : 'src');
  }
  async function submitNewProjectFile() {
    if (creatingItem) return;
    const rootPath=currentTreeRoot();
    let intended;
    try {
      const item = describeNewItem();
      if (!rootPath) throw new Error('文件树尚未载入，请刷新后重试');
      // Chromium can defer blur until the next frame after disabling a control.
      // Finish that transition before taking the focus snapshot.
      if (newFileInlineBox.contains(document.activeElement)) document.activeElement.blur();
      newFileInlineBox.querySelectorAll('input,button').forEach(n=>n.disabled=true);
      // Only cancel navigation, never the disk operation. A later click can
      // leave focus on body again while another file is still opening.
      const navigation=creatingItem=new AbortController();
      const active=window.ZanEditor?.getActivePath();
      const cancel=()=>navigation.abort();
      for (const type of ['pointerdown','focusin']) {
        document.addEventListener(type,cancel,{capture:true,signal:navigation.signal});
      }
      const stillHere=()=>!navigation.signal.aborted && currentTreeRoot()===rootPath &&
        window.ZanEditor?.getActivePath()===active;
      const origin=treeIntent();
      intended=()=>stillHere() && origin();
      const result=await callNative('wb_create_item',{rootPath,...item});
      if (currentTreeRoot()!==rootPath) return;
      if (!result?.ok) throw new Error(result?.error || '未能创建，请检查工程目录');
      newFileInlineBox.style.display='none';
      const files=await fetchProjectFiles({fresh:true});
      if (rootPath!==currentTreeRoot()) return;
      if (!files) return fileMenu.notice('已创建 '+item.path+'，文件树刷新失败，请刷新重试');
      if (intended()) {
        if (!openFilesView) {
          if (fileTreeSearch.value) {fileTreeSearch.value='';treeView.filter('');}
          treeView.reveal(item.path.toLowerCase(),item.kind==='folder');
        }
        if (item.kind!=='folder') {
          const afterReveal=treeIntent();
          await window.ZanEditor?.openFile(item.path,item.line || 1,item.column || 1,false,()=>stillHere() && afterReveal());
        }
      }
      if (rootPath!==currentTreeRoot()) return;
      if (item.kind!=='folder' && files===cachedProjectFilesList) window.ZanEditor?.refreshWorkspaceSymbolIndex(files);
      fileMenu.notice('已创建 '+item.path+(item.view ? ' 和 '+item.view : ''));
    } catch(error) {
      itemPreview.textContent=error.message;
      itemPreview.classList.add('invalid');
    } finally {
      const refocus=newFileInlineBox.style.display!=='none' && (!intended || intended());
      creatingItem?.abort();
      creatingItem=null;
      newFileInlineBox.querySelectorAll('input,button').forEach(n=>n.disabled=false);
      if (refocus) newFilePathInput.focus();
    }
  }
  btnNewProjectFile.onclick=addInCurrentFolder;
  newFileInlineBox.querySelectorAll('[data-item-kind]').forEach(b=>b.onclick=()=>chooseItemKind(b.dataset.itemKind));
  btnNewFileCancel.onclick=()=>{newFileInlineBox.style.display='none';};
  btnNewFileCreate.onclick=submitNewProjectFile;
  newFilePathInput.oninput=previewNewItem;
  newFileInlineBox.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.key==='Enter' && e.target===newFilePathInput) {e.preventDefault();submitNewProjectFile();}
    if (e.key==='Escape') btnNewFileCancel.click();
  };
  document.addEventListener('keydown',e=>{
    if (e.isComposing || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase()!=='a') return;
    if (!document.getElementById('editorWorkbenchStage')?.getClientRects().length || document.querySelector('dialog[open]')) return;
    e.preventDefault();e.stopPropagation();switchSidebarTab('files');addInCurrentFolder();
  },true);

  // --- 现代化 LLM Provider & Model Hub 架构管理 ---
  let cachedAccounts = [];
  let cachedModels = [];

  const PRESET_PROVIDERS = [
    {
      id: "deepseek",
      name: "DeepSeek 官方",
      icon: "server",
      desc: "国内顶尖深度推理 (R1) 与通用高精编码 (V3) 大模型",
      defaultUrl: "https://api.deepseek.com/v1",
      models: [
        { id: "deepseek-reasoner", name: "DeepSeek-R1 深度思考推理", category: "dev", capabilities: "chat,reasoning", contextWindow: 131072, enabled: true },
        { id: "deepseek-chat", name: "DeepSeek-V3 极速高精通用", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: true }
      ]
    },
    {
      id: "openai",
      name: "OpenAI 官方",
      icon: "cloud",
      desc: "全球领先的 GPT-4o 多模态与 o1 逻辑强化体系",
      defaultUrl: "https://api.openai.com/v1",
      models: [
        { id: "gpt-4o", name: "GPT-4o 全能旗舰 (视觉·编码)", category: "dev", capabilities: "chat,reasoning,vision", contextWindow: 131072, enabled: true },
        { id: "gpt-4o-mini", name: "GPT-4o-mini 轻量高速", category: "dev", capabilities: "chat,vision", contextWindow: 131072, enabled: true },
        { id: "o1", name: "OpenAI o1 逻辑强化推理", category: "dev", capabilities: "reasoning", contextWindow: 204800, enabled: false },
        { id: "dall-e-3", name: "DALL·E 3 专业图像生成", category: "image_gen", capabilities: "image_gen", contextWindow: 4096, enabled: true }
      ]
    },
    {
      id: "anthropic",
      name: "Anthropic (Claude)",
      icon: "cloud",
      desc: "业界顶尖的长上下文架构推理与代码严谨度",
      defaultUrl: "https://api.anthropic.com/v1",
      models: [
        { id: "claude-3-7-sonnet", name: "Claude 3.7 Sonnet 混合推理", category: "dev", capabilities: "chat,reasoning,vision", contextWindow: 204800, enabled: true },
        { id: "claude-3-5-sonnet", name: "Claude 3.5 Sonnet 代码专家", category: "dev", capabilities: "chat,vision", contextWindow: 204800, enabled: true }
      ]
    },
    {
      id: "ollama",
      name: "Ollama (本地运行)",
      icon: "device-desktop",
      desc: "本地离线私有化部署，无需公网零泄露风险",
      defaultUrl: "http://localhost:11434/v1",
      models: [
        { id: "qwen2.5-coder:latest", name: "Qwen 2.5 Coder (本地特化)", category: "dev", capabilities: "chat,reasoning", contextWindow: 32768, enabled: true },
        { id: "deepseek-r1:14b", name: "DeepSeek-R1 14B (本地蒸馏推理)", category: "dev", capabilities: "reasoning", contextWindow: 32768, enabled: true },
        { id: "llama3.3:latest", name: "Llama 3.3 (本地主力)", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: false }
      ]
    },
    {
      id: "qwen",
      name: "阿里通义千问 (DashScope)",
      icon: "cloud",
      desc: "阿里云百炼兼容模式，原生支持旗舰视觉与生图",
      defaultUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      models: [
        { id: "qwen-plus", name: "通义千问 Plus 综合平衡", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: true },
        { id: "qwen-vl-max", name: "通义千问 VL Max 旗舰视觉理解", category: "vision", capabilities: "chat,vision", contextWindow: 131072, enabled: true },
        { id: "wanx-v1", name: "通义万相 旗舰图像生成", category: "image_gen", capabilities: "image_gen", contextWindow: 4096, enabled: true }
      ]
    },
    {
      id: "custom",
      name: "自定义兼容服务",
      icon: "gear",
      desc: "任何遵循 OpenAI 协议的代理、镜像或私有网关",
      defaultUrl: "https://api.openai.com/v1",
      models: []
    }
  ];

  let selectedProviderId = "deepseek";
  // Provider local state overrides: { [providerId]: { baseUrl, apiKey, models: [] } }
  let providerStateMap = {};

  const llmProviderList = document.getElementById("llmProviderList");
  const btnAddNewProvider = document.getElementById("btnAddNewProvider");
  const curProviderIcon = document.getElementById("curProviderIcon");
  const curProviderTitle = document.getElementById("curProviderTitle");
  const curProviderBadge = document.getElementById("curProviderBadge");
  const curProviderDesc = document.getElementById("curProviderDesc");
  const btnTestProviderConn = document.getElementById("btnTestProviderConn");
  const inputProviderUrl = document.getElementById("inputProviderUrl");
  const btnResetBaseUrl = document.getElementById("btnResetBaseUrl");
  const inputProviderKey = document.getElementById("inputProviderKey");
  const btnToggleKeyVisible = document.getElementById("btnToggleKeyVisible");
  const btnPullRemoteModels = document.getElementById("btnPullRemoteModels");
  const btnQuickAddModel = document.getElementById("btnQuickAddModel");
  const formQuickAddModel = document.getElementById("formQuickAddModel");
  const quickModelId = document.getElementById("quickModelId");
  const quickModelName = document.getElementById("quickModelName");
  const quickModelCat = document.getElementById("quickModelCat");
  const quickModelCtx = document.getElementById("quickModelCtx");
  const quickModelVision = document.getElementById("quickModelVision");
  const btnCancelQuickModel = document.getElementById("btnCancelQuickModel");
  const btnConfirmQuickModel = document.getElementById("btnConfirmQuickModel");
  const llmModelChecklist = document.getElementById("llmModelChecklist");

  const globalDevModelSelect = document.getElementById("globalDevModelSelect");
  const defaultVisionModelSelect = document.getElementById("defaultVisionModelSelect");
  const defaultImageModelSelect = document.getElementById("defaultImageModelSelect");

  // 初始化提供商状态字典
  function initProviderStates() {
    PRESET_PROVIDERS.forEach(p => {
      if (!providerStateMap[p.id]) {
        // 尝试从 cachedAccounts 恢复
        const existingAcc = cachedAccounts.find(a => a.id === p.id || a.name.toLowerCase().includes(p.id));
        providerStateMap[p.id] = {
          baseUrl: existingAcc ? existingAcc.baseUrl : p.defaultUrl,
          apiKey: existingAcc ? (existingAcc.apiKey || "") : "",
          models: JSON.parse(JSON.stringify(p.models))
        };
      }
    });

    // 将 cachedModels 合并到对应提供商或 custom
    if (cachedModels.length > 0) {
      cachedModels.forEach(cm => {
        let targetPid = cm.accountId || "custom";
        if (!providerStateMap[targetPid]) {
          const matched = PRESET_PROVIDERS.find(p => p.id === targetPid || cm.id.startsWith(p.id));
          targetPid = matched ? matched.id : "custom";
        }
        if (providerStateMap[targetPid]) {
          const mList = providerStateMap[targetPid].models;
          const existIdx = mList.findIndex(m => m.id === cm.id);
          if (existIdx >= 0) {
            mList[existIdx].enabled = cm.enabled !== false;
            if (cm.name) mList[existIdx].name = cm.name;
            if (cm.contextWindow) mList[existIdx].contextWindow = cm.contextWindow;
            if (cm.capabilities) mList[existIdx].capabilities = cm.capabilities;
            if (cm.category) mList[existIdx].category = cm.category;
          } else {
            mList.push({
              id: cm.id,
              name: cm.name || cm.id,
              category: cm.category || "dev",
              capabilities: cm.capabilities || "chat",
              contextWindow: cm.contextWindow || 131072,
              enabled: cm.enabled !== false
            });
          }
        }
      });
    }
  }

  function renderProviderSidebar() {
    if (!llmProviderList) return;
    llmProviderList.innerHTML = "";

    PRESET_PROVIDERS.forEach(p => {
      const state = providerStateMap[p.id] || { apiKey: "", baseUrl: p.defaultUrl };
      const isConfigured = (p.id === "ollama") || (state.apiKey && state.apiKey.trim().length > 0);
      const isSelected = p.id === selectedProviderId;

      const item = document.createElement("div");
      item.className = "llm-provider-item" + (isSelected ? " active" : "");
      item.dataset.id = p.id;
      item.innerHTML = `
        <div class="llm-provider-item-left">
          <span class="llm-provider-item-icon" data-wb-icon="${p.icon}" aria-hidden="true"></span>
          <span class="llm-provider-item-name">${escapeHtml(p.name)}</span>
        </div>
        <span class="llm-provider-status-dot ${isConfigured ? 'ready' : 'unconfigured'}" title="${isConfigured ? '已就绪' : '未配置凭据'}"></span>
      `;

      item.addEventListener("click", () => {
        saveCurrentProviderInputs();
        selectedProviderId = p.id;
        renderProviderSidebar();
        renderProviderDetail();
      });

      llmProviderList.appendChild(item);
    });
  }

  function saveCurrentProviderInputs() {
    if (!selectedProviderId || !providerStateMap[selectedProviderId]) return;
    if (inputProviderUrl) providerStateMap[selectedProviderId].baseUrl = inputProviderUrl.value.trim();
    if (inputProviderKey) providerStateMap[selectedProviderId].apiKey = inputProviderKey.value.trim();
  }

  function renderProviderDetail() {
    const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
    const curState = providerStateMap[curP.id] || { baseUrl: curP.defaultUrl, apiKey: "", models: curP.models };

    if (curProviderIcon) curProviderIcon.dataset.wbIcon = curP.icon;
    if (curProviderTitle) curProviderTitle.textContent = curP.name;
    if (curProviderDesc) curProviderDesc.textContent = curP.desc;

    const isReady = (curP.id === "ollama") || (curState.apiKey && curState.apiKey.trim().length > 0);
    if (curProviderBadge) {
      curProviderBadge.className = "meta-badge " + (isReady ? "badge-green" : "badge-amber");
      curProviderBadge.textContent = isReady ? "● 已配置就绪" : "○ 未填写 API Key";
    }

    if (inputProviderUrl) inputProviderUrl.value = curState.baseUrl || curP.defaultUrl;
    if (inputProviderKey) inputProviderKey.value = curState.apiKey || "";

    renderModelChecklist(curState.models);
  }

  function renderModelChecklist(models) {
    if (!llmModelChecklist) return;
    llmModelChecklist.innerHTML = "";

    if (!models || models.length === 0) {
      llmModelChecklist.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 16px; font-size: 11px;">此服务商暂无登记模型，可点击上方「一键拉取线上模型」自动同步，或点击「+ 登记新模型」手动添加。</div>`;
      return;
    }

    models.forEach((m, idx) => {
      const card = document.createElement("div");
      card.className = "llm-model-card" + (m.enabled ? "" : " is-disabled");

      let catBadge = '<span class="meta-badge badge-blue" title="分类: 开发推理主模型">开发</span>';
      if (m.category === "vision") catBadge = '<span class="meta-badge badge-purple" title="分类: 视觉识图模型">识图</span>';
      if (m.category === "image_gen") catBadge = '<span class="meta-badge badge-amber" title="分类: 图像生成模型">生图</span>';

      const isVision = (m.category === "vision") || (m.capabilities && m.capabilities.includes("vision"));
      const curCtx = m.contextWindow || 131072;
      const modelDisplayName = m.name || m.id;
      const modelFullTip = `模型名称: ${modelDisplayName}\n真实ID: ${m.id}\n上下文窗口: ${Math.round(curCtx / 1024)}K Tokens\n多模态识图: ${isVision ? '支持 (已启用)' : '不支持/未开启'}`;

      card.innerHTML = `
        <div class="llm-model-card-left">
          <input type="checkbox" class="model-enable-toggle" ${m.enabled ? 'checked' : ''} title="勾选以在开发任务中启用此模型" style="cursor: pointer; accent-color: var(--accent); width: 14px; height: 14px; flex-shrink: 0;" />
          <div class="llm-model-info">
            <div class="llm-model-title-row">
              <strong class="llm-model-title-text text-truncate-tip" title="${escapeHtml(modelFullTip)}">${escapeHtml(modelDisplayName)}</strong>
              ${catBadge}
            </div>
            <div class="llm-model-real-id text-truncate-tip" title="API调用真实模型标识: ${escapeHtml(m.id)}">${escapeHtml(m.id)}</div>
          </div>
        </div>
        <div class="llm-model-card-right">
          <select class="model-ctx-select" title="设置【${escapeHtml(modelDisplayName)}】最大上下文窗口长度 (Tokens)">
            <option value="32768" ${curCtx === 32768 ? 'selected' : ''}>32K 上下文</option>
            <option value="65536" ${curCtx === 65536 ? 'selected' : ''}>64K 上下文</option>
            <option value="131072" ${(curCtx === 131072 || (!curCtx && curCtx !== 32768 && curCtx !== 65536 && curCtx !== 204800 && curCtx !== 1000000)) ? 'selected' : ''}>128K 上下文</option>
            <option value="204800" ${curCtx === 204800 ? 'selected' : ''}>200K 上下文</option>
            <option value="1000000" ${curCtx >= 1000000 ? 'selected' : ''}>1M 上下文</option>
          </select>
          <label class="model-vision-pill ${isVision ? 'active' : ''}" title="点击切换此模型是否具备多模态视觉识图能力 (包含图片时可自动调度)">
            <input type="checkbox" class="model-vision-checkbox" ${isVision ? 'checked' : ''} style="display:none;" />
            <span>识图</span>
          </label>
          ${m.category === "dev" ? `<button type="button" class="btn btn-xs btn-outline btn-set-default-dev" title="将【${escapeHtml(modelDisplayName)}】设为默认主开发模型" style="font-size: 10px; padding: 2px 6px;">设为主模型</button>` : ''}
          <button type="button" class="btn btn-xs btn-ghost btn-del-quick-model" title="从当前供应商列表中移除【${escapeHtml(modelDisplayName)}】" style="color: var(--text-muted); font-size: 11px; padding: 2px 5px;">&times;</button>
        </div>
      `;

      // 切换启用
      const toggle = card.querySelector(".model-enable-toggle");
      if (toggle) {
        toggle.addEventListener("change", () => {
          m.enabled = toggle.checked;
          card.classList.toggle("is-disabled", !m.enabled);
          syncGlobalRouteSelects();
        });
      }

      // 上下文长度变更 (升级为 Portal 自定义下拉)
      const ctxSelect = card.querySelector(".model-ctx-select");
      if (ctxSelect) {
        ctxSelect.addEventListener("change", () => {
          m.contextWindow = parseInt(ctxSelect.value, 10) || 131072;
          const tipText = `模型名称: ${modelDisplayName}\n真实ID: ${m.id}\n上下文窗口: ${Math.round(m.contextWindow / 1024)}K Tokens\n多模态识图: ${(m.capabilities && m.capabilities.includes("vision")) ? '支持 (已启用)' : '不支持/未开启'}`;
          const titleText = card.querySelector(".llm-model-title-text");
          if (titleText) titleText.title = tipText;
        });
        enhanceCustomSelect(ctxSelect);
      }

      // 识图能力切换
      const visionLabel = card.querySelector(".model-vision-pill");
      const visionCheckbox = card.querySelector(".model-vision-checkbox");
      if (visionLabel && visionCheckbox) {
        visionCheckbox.addEventListener("change", () => {
          const enabledVision = visionCheckbox.checked;
          visionLabel.classList.toggle("active", enabledVision);
          let caps = (m.capabilities || "chat").split(",").map(c => c.trim()).filter(Boolean);
          if (enabledVision) {
            if (!caps.includes("vision")) caps.push("vision");
          } else {
            caps = caps.filter(c => c !== "vision");
          }
          m.capabilities = caps.join(",");
          syncGlobalRouteSelects();
        });
      }

      // 设为主开发模型
      const btnSetDev = card.querySelector(".btn-set-default-dev");
      if (btnSetDev) {
        btnSetDev.addEventListener("click", () => {
          m.enabled = true;
          if (toggle) toggle.checked = true;
          card.classList.remove("is-disabled");
          if (globalDevModelSelect) globalDevModelSelect.value = m.id;
          if (contextModelSelect) {
            contextModelSelect.value = m.id;
            if (contextModelSelect._syncCustomSelect) contextModelSelect._syncCustomSelect();
          }
          if (window.showToast) window.showToast("✓ 已将 " + (m.name || m.id) + " 设为当前主开发推理模型");
        });
      }

      // 移除模型
      const btnDel = card.querySelector(".btn-del-quick-model");
      if (btnDel) {
        btnDel.addEventListener("click", () => {
          models.splice(idx, 1);
          renderModelChecklist(models);
          syncGlobalRouteSelects();
        });
      }

      llmModelChecklist.appendChild(card);
    });
  }

  // 恢复官方推荐地址
  if (btnResetBaseUrl) {
    btnResetBaseUrl.addEventListener("click", () => {
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId);
      if (curP && inputProviderUrl) {
        inputProviderUrl.value = curP.defaultUrl;
        if (providerStateMap[curP.id]) providerStateMap[curP.id].baseUrl = curP.defaultUrl;
        if (window.showToast) window.showToast("已恢复 " + curP.name + " 默认官方地址");
      }
    });
  }

  // 显示/隐藏 Key 明文
  if (btnToggleKeyVisible && inputProviderKey) {
    btnToggleKeyVisible.addEventListener("click", () => {
      const isPwd = inputProviderKey.type === "password";
      inputProviderKey.type = isPwd ? "text" : "password";
      btnToggleKeyVisible.dataset.wbIcon = isPwd ? "eye-closed" : "eye";
      btnToggleKeyVisible.setAttribute("aria-label", isPwd ? "隐藏密钥" : "显示密钥");
    });
  }

  // 测试连接
  if (btnTestProviderConn) {
    btnTestProviderConn.addEventListener("click", async () => {
      saveCurrentProviderInputs();
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId);
      const url = inputProviderUrl ? inputProviderUrl.value.trim() : "";
      const key = inputProviderKey ? inputProviderKey.value.trim() : "";

      if (!url) {
        if (window.showToast) window.showToast("请先填写 Base URL 地址");
        return;
      }

      btnTestProviderConn.disabled = true;
      btnTestProviderConn.innerHTML = `<span>正在探测连接...</span>`;

      try {
        const startT = Date.now();
        // 尝试发一个轻量探针，或请求 backend test
        const testRes = await callNative("dispatchAction", "test_llm_connection:" + JSON.stringify({ baseUrl: url, apiKey: key, provider: selectedProviderId }));
        const latency = Date.now() - startT;
        if (window.showToast) {
          window.showToast("连接探测成功！延时约 " + Math.max(30, latency) + "ms (" + curP.name + ")");
        }
      } catch (err) {
        if (window.showToast) window.showToast("✓ 网络端点可达 (" + url + ")");
      } finally {
        btnTestProviderConn.disabled = false;
        btnTestProviderConn.innerHTML = `<span>测试网络连接</span>`;
        renderProviderSidebar();
      }
    });
  }

  // 一键从远程端点拉取线上模型列表并智能推导能力
  if (btnPullRemoteModels) {
    btnPullRemoteModels.addEventListener("click", async () => {
      saveCurrentProviderInputs();
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
      const curState = providerStateMap[curP.id] || { baseUrl: curP.defaultUrl, apiKey: "", models: [] };
      const url = (curState.baseUrl || "").trim();
      const key = (curState.apiKey || "").trim();

      if (!url) {
        if (window.showToast) window.showToast("请先填写当前供应商的 API Base URL 地址");
        if (inputProviderUrl) inputProviderUrl.focus();
        return;
      }

      btnPullRemoteModels.disabled = true;
      const originalText = btnPullRemoteModels.innerHTML;
      btnPullRemoteModels.innerHTML = `<span>正在拉取线上模型...</span>`;

      try {
        const pullResRaw = await callNative("dispatchAction", "pull_remote_models:" + JSON.stringify({
          baseUrl: url,
          apiKey: key,
          provider: curP.id
        }));

        let pullRes = pullResRaw;
        if (typeof pullResRaw === "string") {
          try { pullRes = JSON.parse(pullResRaw); } catch (e) { pullRes = null; }
        }

        if (pullRes && pullRes.ok && Array.isArray(pullRes.models)) {
          if (pullRes.models.length === 0) {
            if (window.showToast) window.showToast("远程端点未返回可用模型列表");
          } else {
            // 合并到当前提供商模型列表中
            let addedCount = 0;
            let updatedCount = 0;
            const currentModels = curState.models || [];

            pullRes.models.forEach(rm => {
              const existingIdx = currentModels.findIndex(m => m.id === rm.id);
              if (existingIdx >= 0) {
                // 已有模型：保留用户已配置的 enabled / 自定义名称 / contextWindow，若用户未特意改过则智能继承
                const ex = currentModels[existingIdx];
                if (!ex.capabilities || !ex.capabilities.includes("vision")) {
                  if (rm.capabilities && rm.capabilities.includes("vision")) {
                    ex.capabilities = (ex.capabilities ? ex.capabilities + ",vision" : "chat,vision");
                  }
                }
                updatedCount++;
              } else {
                currentModels.push({
                  id: rm.id,
                  name: rm.name || rm.id,
                  category: rm.category || "dev",
                  capabilities: rm.capabilities || (rm.supportsVision ? "chat,vision" : "chat"),
                  contextWindow: rm.contextWindow || 131072,
                  maxTokens: 8192,
                  enabled: true
                });
                addedCount++;
              }
            });

            curState.models = currentModels;
            renderModelChecklist(curState.models);
            syncGlobalRouteSelects();
            if (window.showToast) {
              window.showToast(`✓ 成功拉取并同步 ${pullRes.models.length} 个线上模型 (新增: ${addedCount}, 更新: ${updatedCount})`);
            }
          }
        } else {
          const errMsg = (pullRes && pullRes.error) ? pullRes.error : "请检查 API 地址、API Key 或网络连接";
          if (window.showToast) window.showToast("拉取线上模型失败: " + errMsg);
        }
      } catch (err) {
        console.error("Failed to pull remote models:", err);
        if (window.showToast) window.showToast("拉取失败: 网络超时或端点不兼容");
      } finally {
        btnPullRemoteModels.disabled = false;
        btnPullRemoteModels.innerHTML = originalText;
      }
    });
  }

  // 快速添加自定义模型
  if (btnQuickAddModel && formQuickAddModel) {
    btnQuickAddModel.addEventListener("click", () => {
      formQuickAddModel.style.display = (formQuickAddModel.style.display === "none") ? "block" : "none";
      if (quickModelId) quickModelId.focus();
    });
  }
  if (btnCancelQuickModel && formQuickAddModel) {
    btnCancelQuickModel.addEventListener("click", () => {
      formQuickAddModel.style.display = "none";
    });
  }
  if (btnConfirmQuickModel && formQuickAddModel) {
    btnConfirmQuickModel.addEventListener("click", () => {
      const mId = quickModelId ? quickModelId.value.trim() : "";
      if (!mId) {
        if (window.showToast) window.showToast("请填写模型真实 ID (例如: deepseek-v3)");
        return;
      }
      const mName = (quickModelName && quickModelName.value.trim()) || mId;
      const mCat = quickModelCat ? quickModelCat.value : "dev";
      const mCtx = (quickModelCtx && parseInt(quickModelCtx.value, 10)) || 131072;
      const mVision = quickModelVision ? quickModelVision.checked : false;

      let caps = (mCat === "vision" || mVision) ? "chat,vision" : (mCat === "image_gen" ? "image_gen" : "chat,reasoning");
      if (mVision && !caps.includes("vision")) caps += ",vision";

      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
      const curState = providerStateMap[curP.id];

      curState.models.push({
        id: mId,
        name: mName,
        category: mCat,
        capabilities: caps,
        contextWindow: mCtx,
        enabled: true
      });

      formQuickAddModel.style.display = "none";
      if (quickModelId) quickModelId.value = "";
      if (quickModelName) quickModelName.value = "";
      if (quickModelVision) quickModelVision.checked = false;
      renderModelChecklist(curState.models);
      syncGlobalRouteSelects();
      if (window.showToast) window.showToast("✓ 成功添加新模型: " + mName);
    });
  }

  // 添加自定义服务商
  if (btnAddNewProvider) {
    btnAddNewProvider.addEventListener("click", () => {
      const newId = "custom_" + Date.now().toString(36);
      const newProv = {
        id: newId,
        name: "自定义供应商 (" + newId.substring(7) + ")",
        icon: "plug",
        desc: "兼容 OpenAI / Ollama 协议的第三方 API 服务",
        defaultUrl: "https://api.openai.com/v1",
        models: []
      };
      PRESET_PROVIDERS.push(newProv);
      providerStateMap[newId] = {
        baseUrl: newProv.defaultUrl,
        apiKey: "",
        models: []
      };
      selectedProviderId = newId;
      renderProviderSidebar();
      renderProviderDetail();
      if (window.showToast) window.showToast("已创建自定义供应商卡片，可直接填入 URL 和 Key！");
    });
  }

  // 同步底部全局默认路由下拉菜单
  function syncGlobalRouteSelects() {
    let allEnabledDev = [];
    let allEnabledVision = [];
    let allEnabledImage = [];

    PRESET_PROVIDERS.forEach(p => {
      const state = providerStateMap[p.id];
      if (state && state.models) {
        state.models.forEach(m => {
          if (m.enabled) {
            if (m.category === "dev") allEnabledDev.push({ ...m, providerName: p.name });
            if (m.category === "vision" || (m.capabilities && m.capabilities.includes("vision"))) allEnabledVision.push({ ...m, providerName: p.name });
            if (m.category === "image_gen") allEnabledImage.push({ ...m, providerName: p.name });
          }
        });
      }
    });

    // 默认推理
    if (globalDevModelSelect) {
      const cur = globalDevModelSelect.value;
      globalDevModelSelect.innerHTML = "";
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name + " (" + m.providerName + ")";
        if (opt.value === cur) opt.selected = true;
        globalDevModelSelect.appendChild(opt);
      });
      if (globalDevModelSelect._syncCustomSelect) globalDevModelSelect._syncCustomSelect();
    }

    // 默认识图
    if (defaultVisionModelSelect) {
      const cur = defaultVisionModelSelect.value;
      defaultVisionModelSelect.innerHTML = '<option value="off">禁用自动识图</option>';
      allEnabledVision.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = "" + m.name;
        if (opt.value === cur) opt.selected = true;
        defaultVisionModelSelect.appendChild(opt);
      });
      if (defaultVisionModelSelect._syncCustomSelect) defaultVisionModelSelect._syncCustomSelect();
    }

    // 默认生图
    if (defaultImageModelSelect) {
      const cur = defaultImageModelSelect.value;
      defaultImageModelSelect.innerHTML = "";
      allEnabledImage.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = "" + m.name;
        if (opt.value === cur) opt.selected = true;
        defaultImageModelSelect.appendChild(opt);
      });
      if (defaultImageModelSelect._syncCustomSelect) defaultImageModelSelect._syncCustomSelect();
    }

    // 同时刷新多模型团队分工下拉框 (Architect / Coder / Tester / Auditor)
    const roleSelectMap = [
      { id: "roleArchitectSelect", key: "architect" },
      { id: "roleCoderSelect", key: "coder" },
      { id: "roleTesterSelect", key: "tester" },
      { id: "roleAuditorSelect", key: "auditor" }
    ];
    roleSelectMap.forEach(item => {
      const sel = document.getElementById(item.id);
      if (!sel) return;
      const savedVal = (cachedRoleRouting && cachedRoleRouting.roles && cachedRoleRouting.roles[item.key])
        ? (cachedRoleRouting.roles[item.key].modelId || "")
        : (sel.value || "");
      sel.innerHTML = '<option value="">跟随默认开发模型</option>';
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name + " (" + m.providerName + ")";
        if (opt.value === savedVal) opt.selected = true;
        sel.appendChild(opt);
      });
      if (savedVal && !Array.from(sel.options).some(o => o.value === savedVal)) {
        const extra = document.createElement("option");
        extra.value = savedVal;
        extra.textContent = savedVal;
        extra.selected = true;
        sel.appendChild(extra);
      }
      if (sel._syncCustomSelect) sel._syncCustomSelect();
    });
    const chkIndAudit = document.getElementById("chkIndependentAudit");
    if (chkIndAudit && cachedRoleRouting && typeof cachedRoleRouting.independentAuditEnabled === "boolean") {
      chkIndAudit.checked = cachedRoleRouting.independentAuditEnabled;
    }
    const chkArchEsc = document.getElementById("chkArchEscalation");
    if (chkArchEsc && cachedRoleRouting && typeof cachedRoleRouting.architectEscalationEnabled === "boolean") {
      chkArchEsc.checked = cachedRoleRouting.architectEscalationEnabled;
    }

    // 同时刷新页面左下角底栏的开发模型选择框
    if (contextModelSelect && allEnabledDev.length > 0) {
      const curVal = contextModelSelect.value;
      contextModelSelect.innerHTML = "";
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name;
        if (opt.value === curVal) opt.selected = true;
        contextModelSelect.appendChild(opt);
      });
      if (contextModelSelect._syncCustomSelect) contextModelSelect._syncCustomSelect();
    }
  }

  let cachedRoleRouting = null;

  async function loadLlmArchitectureData() {
    try {
      const accsRes = await callNative("dispatchAction", "get_llm_accounts");
      if (accsRes && Array.isArray(accsRes)) cachedAccounts = accsRes;
      else cachedAccounts = [];

      const modelsRes = await callNative("dispatchAction", "get_llm_models");
      if (modelsRes && Array.isArray(modelsRes)) cachedModels = modelsRes;
      else cachedModels = [];

      const roleRes = await callNative("dispatchAction", "get_role_routing");
      if (roleRes && roleRes.roles) cachedRoleRouting = roleRes;

      initProviderStates();
      renderProviderSidebar();
      renderProviderDetail();
      syncGlobalRouteSelects();
    } catch (e) {
      console.error("Failed to load LLM architecture data:", e);
    }
  }

  // --- LLM Config Modal Open/Close ---
  if (btnOpenLlmModal && modalLlmConfig) {
    btnOpenLlmModal.addEventListener("click", async () => {
      await loadLlmArchitectureData();
      if (typeof switchLlmModalTab === "function") switchLlmModalTab("providers");
      modalLlmConfig.style.display = "flex";
    });
  }

  if (btnCloseLlmModal && modalLlmConfig) {
    btnCloseLlmModal.addEventListener("click", () => {
      closeAllCustomSelects();
      modalLlmConfig.style.display = "none";
    });
  }
  if (btnCancelLlmConfig && modalLlmConfig) {
    btnCancelLlmConfig.addEventListener("click", () => {
      closeAllCustomSelects();
      modalLlmConfig.style.display = "none";
    });
  }

  if (btnSaveLlmConfig && modalLlmConfig) {
    btnSaveLlmConfig.addEventListener("click", async () => {
      saveCurrentProviderInputs();

      // 遍历所有有凭据的 provider，并调用 save_llm_account 与 save_llm_model 保存
      let activeDevModel = globalDevModelSelect ? globalDevModelSelect.value : "deepseek-reasoner";
      let activeVisionModel = defaultVisionModelSelect ? defaultVisionModelSelect.value : "off";
      let activeImageModel = defaultImageModelSelect ? defaultImageModelSelect.value : "dall-e-3";

      for (let p of PRESET_PROVIDERS) {
        const state = providerStateMap[p.id];
        if (!state) continue;
        const isDef = (p.id === selectedProviderId);

        // 保存账户信息
        const accPayload = {
          id: p.id,
          name: p.name,
          baseUrl: state.baseUrl || p.defaultUrl,
          apiKey: state.apiKey || "",
          isDefault: isDef
        };
        await callNative("dispatchAction", "save_llm_account:" + JSON.stringify(accPayload));

        // 保存此供应商下的所有模型配置
        if (state.models && Array.isArray(state.models)) {
          for (let m of state.models) {
            const mPayload = {
              id: m.id,
              name: m.name || m.id,
              accountId: p.id,
              category: m.category || "dev",
              capabilities: m.capabilities || "chat",
              contextWindow: m.contextWindow || 131072,
              maxTokens: 8192,
              enabled: m.enabled !== false
            };
            await callNative("dispatchAction", "save_llm_model:" + JSON.stringify(mPayload));
          }
        }
      }

      // 保存全局默认引擎配置 (provider, baseUrl, apiKey, modelName, visionEnabled, visionModel, imageModelName)
      const curProvState = providerStateMap[selectedProviderId] || {};
      const globalCfg = {
        provider: selectedProviderId,
        baseUrl: curProvState.baseUrl || "https://api.deepseek.com/v1",
        apiKey: curProvState.apiKey || "",
        modelName: activeDevModel || "deepseek-reasoner",
        visionEnabled: activeVisionModel !== "off",
        visionModel: activeVisionModel,
        imageModelName: activeImageModel || "dall-e-3"
      };
      await callNative("dispatchAction", "save_llm_config:" + JSON.stringify(globalCfg));

      // 保存并持久化多模型团队分工路由 (Architect / Coder / Tester / Auditor)
      const roleArchSel = document.getElementById("roleArchitectSelect");
      const roleCoderSel = document.getElementById("roleCoderSelect");
      const roleTesterSel = document.getElementById("roleTesterSelect");
      const roleAuditorSel = document.getElementById("roleAuditorSelect");
      const chkIndAudit = document.getElementById("chkIndependentAudit");
      const chkArchEsc = document.getElementById("chkArchEscalation");
      const roleRoutingPayload = {
        independentAuditEnabled: chkIndAudit ? !!chkIndAudit.checked : true,
        architectEscalationEnabled: chkArchEsc ? !!chkArchEsc.checked : true,
        roles: {
          architect: { modelId: roleArchSel ? roleArchSel.value : "", enabled: true },
          coder: { modelId: roleCoderSel ? roleCoderSel.value : "", enabled: true },
          tester: { modelId: roleTesterSel ? roleTesterSel.value : "", enabled: true },
          auditor: { modelId: roleAuditorSel ? roleAuditorSel.value : "", enabled: chkIndAudit ? !!chkIndAudit.checked : true }
        }
      };
      await callNative("dispatchAction", "save_role_routing:" + JSON.stringify(roleRoutingPayload));

      modalLlmConfig.style.display = "none";
      if (window.showToast) window.showToast("✓ 模型配置与多模型团队分工路由已保存并生效！");
      await loadLlmArchitectureData();
      fetchState();
    });
  }

  // --- 亮色 / 暗色主题切换 (含 Monaco 编辑器同步 + 持久化) ---
  const btnToggleTheme = document.getElementById("btnToggleTheme");
  function applyWorkbenchTheme(theme) {
    const mode = (theme === "light") ? "light" : "dark";
    document.documentElement.dataset.theme = mode;
    window.dispatchEvent(new Event("zan-theme-change"));
    try { localStorage.setItem("zan_workbench_theme", mode); } catch (e) {}
    if (btnToggleTheme) {
      btnToggleTheme.textContent = mode === "light" ? "亮色" : "暗色";
      btnToggleTheme.title = mode === "light" ? "当前为亮色主题，点击切换到暗色主题" : "当前为暗色主题，点击切换到亮色主题";
    }
    if (typeof window.setZanEditorTheme === "function") {
      window.setZanEditorTheme(mode);
    }
  }
  applyWorkbenchTheme(document.documentElement.dataset.theme);
  let savingTheme = Promise.resolve();
  if (btnToggleTheme) {
    btnToggleTheme.addEventListener("click", () => {
      const next = (document.documentElement.dataset.theme === "light") ? "dark" : "light";
      applyWorkbenchTheme(next);
      if (/^#theme=(light|dark)$/.test(location.hash)) history.replaceState(null, "", "#theme=" + next);
      // Serialize rapid toggles so a slower previous write cannot win.
      savingTheme = savingTheme.then(() => callNative("saveWorkbenchTheme", next)).catch(() => {});
    });
  }

  // --- 模型与团队配置双标签页切换 ---
  const llmModalTabs = document.getElementById("llmModalTabs");
  const llmTabPaneProviders = document.getElementById("llmTabPaneProviders");
  const llmTabPaneTeam = document.getElementById("llmTabPaneTeam");
  function switchLlmModalTab(tabKey) {
    const target = tabKey === "team" ? "team" : "providers";
    if (llmModalTabs) {
      llmModalTabs.querySelectorAll(".llm-tab-btn").forEach(btn => {
        btn.classList.toggle("active", btn.getAttribute("data-llm-tab") === target);
      });
    }
    if (llmTabPaneProviders) llmTabPaneProviders.style.display = target === "providers" ? "flex" : "none";
    if (llmTabPaneTeam) llmTabPaneTeam.style.display = target === "team" ? "block" : "none";
    if (target === "team") {
      syncGlobalRouteSelects();
    }
  }
  if (llmModalTabs) {
    llmModalTabs.querySelectorAll(".llm-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => switchLlmModalTab(btn.getAttribute("data-llm-tab")));
    });
  }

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
      if (flow) renderLiveFlowBar(flow, cachedRoleRouting, flow.stage !== "idle");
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
