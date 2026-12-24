/* ============================================================================
   Zan.Gui 流式布局窗口设计器 (Flow / Flex / Grid WYSIWYG Designer)
   - 基于真实嵌套容器树 (Column / Row / Grid / Card / Panel / SplitPanel / Tabs / FormGroup / ScrollArea)
   - 零绝对定位 (Zero position: absolute)，所见即所得流式/弹性/网格布局
   - 自动生成可被 zanc AOT [HtmlView] 零报错编译的 .html + .zan 代码
   - 支持一键“原生运行预览” (wb_designer_preview) 实时拉起原生 Zan.Gui 窗口
   ============================================================================ */
(function (global) {
  "use strict";

  const STORAGE_KEY = "zan_gui_flow_designer_v2";

  if (typeof require === "function") {
    if (!global.ZanDesignerCatalog) require("./designer-catalog.js");
    if (!global.ZanDesignerRender) require("./designer-render.js");
  }
  const {
    WIDGET_CATEGORIES,
    WIDGET_MAP,
    nextId,
    cloneDeep,
    escHtml,
    sanitizeIdent,
    createNode,
    buildTemplate,
    findNodeAndParent,
    isDescendant,
    collectAllIds,
    ensureUniqueIds,
    collectUsedPackages,
    collectEventHandlers,
    nodeInlineStyle,
    renderHtmlNode,
    generateCode
  } = global.ZanDesignerCatalog;

  // ==========================================================================
  // 6. 原生 RPC 封装 (支持 WebView2 / macOS WKWebView / HTTP Fallback)
  // ==========================================================================
  async function invokeRpc(action, payloadObj) {
    if (global.zan && typeof global.zan.invoke === "function") {
      try {
        const res = await global.zan.invoke(action, payloadObj || {});
        return typeof res === "string" ? JSON.parse(res) : res;
      } catch (e) {
        return { ok: false, transportError: true, error: String(e) };
      }
    }
    try {
      const resp = await fetch("/api/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action, payload: JSON.stringify(payloadObj || {}) })
      });
      if (!resp.ok) throw Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (e) {
      return { ok: false, transportError: true, error: String(e) };
    }
  }

  // ==========================================================================
  // 7. 主设计器控制器
  // ==========================================================================
  const state = {
    mounted: false,
    doc: null,
    selectedId: "root",
    source: null,
    saving: false,
    zoomMode: "auto",
    showGuides: true,
    codeTab: "html",
    generatedHtml: "",
    showCodeDrawer: false,
    paletteFilter: "",
    outlineFilter: "",
    history: [],
    future: [],
    dragPayload: null,
    previewStatus: { phase: "idle", message: "", output: "" },
    nativePreview: null
  };

  const workspaceRoot = () => global.ZanEditor?.workspaceRoot?.() || "";
  const newSource = () => ({root: workspaceRoot(), htmlDigest: "missing", zanDigest: "missing"});
  // Undo entries share a source. Compare the actual canvas, including property
  // edits that do not push history. Keep the extra baseline in memory only.
  const cleanDesigns = new WeakMap();
  const uncertainDesigns = new WeakMap();
  let writingDesign = null;
  const diskWarnings = new Map();
  function renderDiskWarnings() {
    const note = document.getElementById("dsDiskWarning");
    if (!note) return;
    note.hidden = !diskWarnings.size;
    note.textContent = [...diskWarnings.values()].map(w=>w.message).join("；");
    note.title = note.textContent;
  }
  function notifyEdits() {
    if (diskWarnings.size) {
      const paths = getCompanionPaths(state.doc);
      const dirty = designChanged(state.doc, state.source);
      const count = diskWarnings.size;
      for (const [kind, warning] of diskWarnings) {
        if (!dirty || warning.doc !== state.doc || warning.source !== state.source ||
            warning.path !== paths[kind + "Path"]) diskWarnings.delete(kind);
      }
      if (count !== diskWarnings.size) renderDiskWarnings();
    }
    global.ZanEditor?.designerEditsChanged?.();
  }
  function designChanged(doc, source) {
    return doc.htmlDraft != null || JSON.stringify(doc) !== (cleanDesigns.get(source) ?? source.importedDoc);
  }

  function getPendingPaths(root, track) {
    const {doc, source} = state;
    const paths = writingDesign?.root === root ? [writingDesign.htmlPath, writingDesign.zanPath] : [];
    const uncertain = source?.root === root && uncertainDesigns.get(source);
    if (uncertain) paths.push(uncertain.htmlPath, uncertain.zanPath);
    if (doc && source?.root === root && designChanged(doc, source)) {
      const {htmlPath, zanPath} = getCompanionPaths(doc);
      paths.push(htmlPath, zanPath);
      if (!state.saving && track) {
        track(htmlPath, doc);
        track(zanPath, doc);
      }
    }
    return [...new Set(paths)];
  }

  // A writer may have finished before registration. Never advance the pair's
  // save baselines or replace the canvas with the result of a background read.
  function checkPendingDisk(root, path, disk) {
    const {doc, source} = state;
    if (!doc || source?.root !== root || !designChanged(doc, source)) return;
    const paths = getCompanionPaths(doc);
    const key = p => p.replace(/\\/g, "/").toLowerCase();
    const kind = ["html", "zan"].find(k => key(paths[k + "Path"]) === key(path));
    if (!kind) return;
    const digest = source[kind + "Digest"], raw = source[kind + "RawDigest"];
    const warning = {doc, source, path:paths[kind + "Path"]};
    if (disk === undefined || (disk && raw && raw !== "missing" && !disk.rawDigest)) {
      warning.message = "写入前请核对 " + path;
    } else if (!disk ? digest !== "missing" : disk.digest !== digest || (raw !== undefined && disk.rawDigest !== raw)) {
      warning.message = "磁盘已变化，请核对 " + path;
      global.showToast?.(`磁盘上的 ${path} 已变化，已保留画布，请核对设计文件`, "warning");
    }
    if (warning.message) diskWarnings.set(kind, warning);
    else diskWarnings.delete(kind);
    renderDiskWarnings();
  }

  function loadInitialDoc() {
    state.source = newSource();
    try {
      const raw = state.source.root && localStorage.getItem(STORAGE_KEY + ":" + state.source.root);
      if (raw) {
        const {doc, source, pending} = JSON.parse(raw);
        if (doc?.root && doc.window && source?.root === state.source.root) {
          state.source = source;
          if (!pending && !source.importedDoc) cleanDesigns.set(source, JSON.stringify(doc));
          return doc;
        }
      }
    } catch (_) {}
    const doc = buildTemplate("blank");
    cleanDesigns.set(state.source, JSON.stringify(doc));
    return doc;
  }

  function saveDocToStorage() {
    try {
      const {doc, source} = state;
      if (source?.root) localStorage.setItem(STORAGE_KEY + ":" + source.root, JSON.stringify({doc, source, pending:designChanged(doc, source)}));
    } catch (_) {}
  }

  function pushHistory() {
    // Edits to the same design share its last successful disk version, even after undo.
    state.history.push({doc: cloneDeep(state.doc), source: state.source});
    if (state.history.length > 40) state.history.shift();
    state.future = [];
    saveDocToStorage();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push({doc: state.doc, source: state.source});
    Object.assign(state, state.history.pop());
    if (!findNodeAndParent(state.doc.root, state.selectedId)) state.selectedId = "root";
    saveDocToStorage();
    renderAll();
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push({doc: state.doc, source: state.source});
    Object.assign(state, state.future.pop());
    if (!findNodeAndParent(state.doc.root, state.selectedId)) state.selectedId = "root";
    saveDocToStorage();
    renderAll();
  }

  // ==========================================================================
  // 8. 节点增删改与容器包裹操作
  // ==========================================================================
  function insertWidgetIntoTarget(widgetType, targetId, position) {
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const newNode = createNode(widgetType);
    ensureUniqueIds(newNode, existing);

    const found = findNodeAndParent(state.doc.root, targetId || state.selectedId);
    if (!found) {
      state.doc.root.children.push(newNode);
    } else if (position === "before" && found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(Math.max(0, idx), 0, newNode);
    } else if (position === "after" && found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(idx + 1, 0, newNode);
    } else if (found.node.isContainer) {
      found.node.children.push(newNode);
    } else if (found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(idx + 1, 0, newNode);
    } else {
      state.doc.root.children.push(newNode);
    }
    state.selectedId = newNode.id;
    renderAll();
  }

  function moveExistingNode(sourceId, targetId, position) {
    if (!sourceId || sourceId === "root" || sourceId === targetId) return;
    const srcInfo = findNodeAndParent(state.doc.root, sourceId);
    const dstInfo = findNodeAndParent(state.doc.root, targetId);
    if (!srcInfo || !srcInfo.parent || !dstInfo) return;
    if (isDescendant(srcInfo.node, targetId)) return;

    pushHistory();
    const oldIdx = srcInfo.parent.children.indexOf(srcInfo.node);
    if (oldIdx >= 0) srcInfo.parent.children.splice(oldIdx, 1);

    if (position === "inside" && dstInfo.node.isContainer) {
      dstInfo.node.children.push(srcInfo.node);
    } else if (dstInfo.parent) {
      const dstIdx = dstInfo.parent.children.indexOf(dstInfo.node);
      const insertAt = position === "before" ? dstIdx : dstIdx + 1;
      dstInfo.parent.children.splice(Math.max(0, insertAt), 0, srcInfo.node);
    } else {
      state.doc.root.children.push(srcInfo.node);
    }
    state.selectedId = sourceId;
    renderAll();
  }

  function moveSibling(nodeId, delta) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    const arr = info.parent.children;
    const idx = arr.indexOf(info.node);
    const next = idx + delta;
    if (next < 0 || next >= arr.length) return;
    pushHistory();
    arr.splice(idx, 1);
    arr.splice(next, 0, info.node);
    renderAll();
  }

  function wrapNodeInContainer(nodeId, containerType) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const wrapper = createNode(containerType);
    ensureUniqueIds(wrapper, existing);
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx, 1, wrapper);
    wrapper.children.push(info.node);
    state.selectedId = wrapper.id;
    renderAll();
  }

  function duplicateNode(nodeId) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const copy = cloneDeep(info.node);
    ensureUniqueIds(copy, existing);
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx + 1, 0, copy);
    state.selectedId = copy.id;
    renderAll();
  }

  function deleteNode(nodeId) {
    if (!nodeId || nodeId === "root") return;
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx, 1);
    state.selectedId = info.parent.id;
    renderAll();
  }

  const {
    renderLeafPreview,
    buildCanvasNodeEl,
    clearDropIndicators,
    renderPalette,
    countTreeNodes,
    filterOutlineTree,
    renderOutline,
    applyLayoutPreset,
    renderInspector,
    computeCanvasScale
  } = global.ZanDesignerRender.createRenderer({
    state,
    defaultEventMethodName: (...a) => defaultEventMethodName(...a),
    deleteNode: (...a) => deleteNode(...a),
    duplicateNode: (...a) => duplicateNode(...a),
    insertWidgetIntoTarget: (...a) => insertWidgetIntoTarget(...a),
    jumpOrCreateEventHandler: (...a) => jumpOrCreateEventHandler(...a),
    moveExistingNode: (...a) => moveExistingNode(...a),
    moveSibling: (...a) => moveSibling(...a),
    pushHistory: (...a) => pushHistory(...a),
    renderAll: (...a) => renderAll(...a),
    renderCanvasAndCode: (...a) => renderCanvasAndCode(...a),
    saveDocToStorage: (...a) => saveDocToStorage(...a),
    wrapNodeInContainer: (...a) => wrapNodeInContainer(...a)
  });

  function renderCanvasAndCode() {
    notifyEdits();
    const winFrame = document.getElementById("dsWinFrame");
    const winBody = document.getElementById("dsWinBody");
    const winTitle = document.getElementById("dsWinTitle");
    const winDim = document.getElementById("dsWinDim");
    const canvasStage = document.getElementById("dsCanvasStage");
    if (!winFrame || !winBody) return;

    const win = state.doc.window;
    const w = Math.max(360, parseInt(win.width, 10) || 960);
    const h = Math.max(260, parseInt(win.height, 10) || 640);
    const scale = computeCanvasScale(w, h, canvasStage ? canvasStage.clientWidth : 0, canvasStage ? canvasStage.clientHeight : 0, state.zoomMode);
    winFrame.style.width = w + "px";
    winFrame.style.height = h + "px";
    winFrame.style.transform = scale === 1 ? "" : ("scale(" + scale + ")");
    winFrame.style.marginBottom = scale < 1 ? (Math.round(h * (scale - 1)) + "px") : "";
    winFrame.classList.toggle("theme-light", win.theme === "light");
    const comp = getCompanionPaths(state.doc);
    if (winTitle) winTitle.textContent = (win.title || win.className) + " — " + comp.htmlPath;
    if (winDim) winDim.textContent = w + " × " + h + (scale !== 1 ? (" · " + Math.round(scale * 100) + "%") : "");

    const undoBtn = document.getElementById("dsBtnUndo");
    const redoBtn = document.getElementById("dsBtnRedo");
    if (undoBtn) {
      undoBtn.disabled = state.history.length === 0;
      undoBtn.title = state.history.length ? ("撤销 (" + state.history.length + " 步) (Cmd+Z)") : "无可撤销操作 (Cmd+Z)";
    }
    if (redoBtn) {
      redoBtn.disabled = state.future.length === 0;
      redoBtn.title = state.future.length ? ("重做 (" + state.future.length + " 步) (Cmd+Shift+Z)") : "无可重做操作 (Cmd+Shift+Z)";
    }

    winBody.innerHTML = "";
    winBody.appendChild(buildCanvasNodeEl(state.doc.root, true));

    // 更新容器层级面包屑导航 (root › parent › current)
    const crumbBar = document.getElementById("dsBreadcrumbBar");
    if (crumbBar) {
      const trail = [];
      function buildTrail(cur, targetId, acc) {
        if (!cur) return false;
        acc.push(cur);
        if (cur.id === targetId) return true;
        if (Array.isArray(cur.children)) {
          for (let i = 0; i < cur.children.length; i++) {
            if (buildTrail(cur.children[i], targetId, acc)) return true;
          }
        }
        acc.pop();
        return false;
      }
      buildTrail(state.doc.root, state.selectedId, trail);
      crumbBar.innerHTML = trail.map((n, idx) =>
        (idx > 0 ? '<span class="ds-cb-sep">›</span>' : "") +
        '<button type="button" class="ds-cb-item' + (idx === trail.length - 1 ? " active" : "") + '" data-cid="' + escHtml(n.id) + '">' + escHtml(n.type) + "#" + escHtml(n.id) + "</button>"
      ).join("");
      crumbBar.querySelectorAll(".ds-cb-item").forEach(btn => {
        btn.addEventListener("click", () => {
          state.selectedId = btn.dataset.cid;
          renderAll();
        });
      });
    }

    // 更新代码抽屉
    const codeArea = document.getElementById("dsCodeArea");
    const applyBtn = document.getElementById("dsBtnApplyCode");
    if (codeArea && state.showCodeDrawer) {
      const gen = generateCode(state.doc);
      state.generatedHtml = gen.html;
      const text = state.codeTab === "zan" ? gen.zan : state.doc.htmlDraft ?? gen.html;
      if (codeArea.value !== text) codeArea.value = text;
      codeArea.readOnly = state.codeTab !== "html";
      if (applyBtn) applyBtn.style.display = state.codeTab === "html" ? "inline-flex" : "none";
    }
  }

  function renderPreviewStatusBar() {
    const pill = document.getElementById("dsPreviewPill");
    const runBtn = document.getElementById("dsBtnRunPreview");
    const stopBtn = document.getElementById("dsBtnStopPreview");
    const logBox = document.getElementById("dsPreviewLogBox");
    const logPre = document.getElementById("dsPreviewLogPre");
    const current = state.nativePreview;
    const st = state.previewStatus.phase === "idle" && current ? current : state.previewStatus;

    if (pill) {
      if (st.phase === "idle") {
        pill.style.display = "none";
      } else {
        pill.style.display = "inline-flex";
        pill.className = "ds-preview-pill phase-" + st.phase;
        pill.textContent = st.message || st.phase;
        pill.title = pill.textContent;
      }
    }
    runBtn.disabled = !!current;
    runBtn.style.display = current ? "none" : "";
    stopBtn.style.display = current ? "inline-flex" : "none";
    stopBtn.disabled = current?.phase === "stopping";
    stopBtn.textContent = stopBtn.disabled ? "正在停止…" : "■ 停止预览";
    stopBtn.title = current?.message || "";
    if (logBox && logPre) {
      if (st.phase === "error" && st.output) {
        logBox.style.display = "flex";
        logPre.textContent = st.output;
      } else {
        logBox.style.display = "none";
      }
    }
  }

  function renderAll() {
    if (!state.mounted) return;
    renderCanvasAndCode();
    const outlineBox = document.getElementById("dsOutlineBox");
    if (outlineBox) renderOutline(outlineBox);
    const inspBox = document.getElementById("dsInspectorBody");
    if (inspBox) renderInspector(inspBox);
    renderPreviewStatusBar();
  }

  // ==========================================================================
  // 13. 原生运行预览 & 写入工作区
  // ==========================================================================
  let previewTimer, previewGeneration = 0;
  function updatePreview(evt) {
    const current = state.nativePreview;
    if (!current || evt?.ticket !== current.ticket || evt.root !== current.root || evt.root !== workspaceRoot()) return;
    const busy = ["building", "running", "stopping"].includes(evt.phase);
    if (busy && current.phase === "stopping" && evt.phase !== "stopping") return;
    if (evt.phase === "building" && current.phase === "running") return;
    state.nativePreview = busy ? evt : null;
    // A lost response can still be confirmed by a push or status poll. Keep
    // the retry warning if the host still reports an active, unstopped job.
    const shown = state.previewStatus;
    const confirmed = shown.ticket === evt.ticket && (shown.unconfirmed === "start" ||
      (shown.unconfirmed === "stop" && (!busy || evt.phase === "stopping")));
    if (shown === current || shown.phase === "idle" || evt.phase === "error" || confirmed) {
      state.previewStatus = evt;
    }
    clearTimeout(previewTimer);
    if (busy) previewTimer = setTimeout(refreshPreview, 3000);
    renderPreviewStatusBar();
  }

  // Reattach after WebView reload and recover a dropped terminal notification.
  async function refreshPreview() {
    const current = state.nativePreview, generation = previewGeneration;
    const evt = await invokeRpc("wb_designer_preview_status", {});
    if (generation !== previewGeneration || current !== state.nativePreview) return;
    if (evt?.phase === "idle" || (evt?.ticket && evt.root === workspaceRoot() &&
      ["building","running","stopping","cancelled","exited","error"].includes(evt.phase))) {
      if (current && current.ticket !== evt.ticket) {
        clearTimeout(previewTimer);
        state.nativePreview = null;
        if (state.previewStatus === current ||
          (state.previewStatus.unconfirmed && state.previewStatus.ticket === current.ticket)) {
          state.previewStatus = {phase:"idle"};
        }
        renderPreviewStatusBar();
      }
      // Unlike a delayed push, this poll was ordered after the stop request.
      if (current?.phase === "stopping" && current.ticket === evt.ticket && ["building","running"].includes(evt.phase)) {
        state.nativePreview = evt;
        if (state.previewStatus === current) {
          state.previewStatus = {ticket:evt.ticket,unconfirmed:"stop",phase:"error",message:"未确认停止，请重试"};
        }
      }
      if (!state.nativePreview && ["building","running","stopping"].includes(evt.phase)) state.nativePreview = evt;
      updatePreview(evt);
    } else if (current) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreview, 3000);
    }
  }

  async function runNativePreview() {
    if (state.nativePreview) return;
    const root = workspaceRoot();
    if (state.doc.htmlDraft != null) {
      state.previewStatus = {phase:"error", message:"无法预览", output:"HTML 修改尚未同步，请先点击“同步回画布”"};
      renderPreviewStatusBar();
      return;
    }
    if (!state.source || (!state.source.paths && state.source.root !== root)) {
      state.source = { ...(state.source || newSource()), root };
    } else if (state.source.root !== root) {
      state.previewStatus = {phase:"error", message:"无法预览", output:"工程已切换，请重新导入"};
      renderPreviewStatusBar();
      return;
    }
    const gen = generateCode(state.doc);
    const ticket = crypto.randomUUID();
    previewGeneration++;
    const pending = {ticket, root, phase:"building", message:"正在准备原生预览…"};
    state.nativePreview = state.previewStatus = pending;
    renderPreviewStatusBar();

    const res = await invokeRpc("wb_designer_preview", {
      ticket, expectedRoot:root,
      className: gen.className,
      html: gen.html,
      zan: gen.zan
    });
    if (state.nativePreview?.ticket !== ticket || workspaceRoot() !== root) return;
    if (res?.cancelled && res.ticket === ticket) {
      updatePreview({ticket, root, phase:"cancelled", message:"已取消预览启动"});
      return;
    }
    // A rejected start response does not prove the worker never started.
    // Once stop is pending, only its outcome or a host event can unlock retry.
    if (state.nativePreview !== pending) return;
    if (!res?.ok) {
      const rejected = res?.ok === false && !res.transportError;
      if (rejected) state.nativePreview = null;
      state.previewStatus = {
        phase: "error", ticket, unconfirmed:rejected ? null : "start",
        message: rejected ? "预览启动失败" : "未确认预览启动，正在核对状态…",
        output: (res && (res.error || res.message)) || "无法连接原生预览服务，请确认 ZanAgent 原生后端正在运行。"
      };
      renderPreviewStatusBar();
    }
    refreshPreview();
  }

  async function stopNativePreview() {
    const current = state.nativePreview;
    if (!current || current.phase === "stopping" || current.root !== workspaceRoot()) return;
    previewGeneration++;
    if (state.previewStatus.phase === "error" && state.previewStatus.ticket === current.ticket) {
      state.previewStatus = current;
    }
    updatePreview({...current, phase:"stopping", message:"正在停止原生预览…"});
    const res = await invokeRpc("wb_designer_preview_stop", {ticket:current.ticket, expectedRoot:current.root});
    if (state.nativePreview?.ticket !== current.ticket || workspaceRoot() !== current.root) return;
    if (res?.cancelled && res.ticket === current.ticket) {
      updatePreview({...current, phase:"cancelled", message:"已取消预览启动"});
    } else if (!res?.ok) {
      state.nativePreview = current;
      state.previewStatus = {ticket:current.ticket,unconfirmed:"stop",phase:"error",message:"未确认停止，请重试",output:res?.error};
      renderPreviewStatusBar();
      refreshPreview();
    }
  }

  // ==========================================================================
  // 13.5 伴生 .html/.zan 路径解析、非破坏性事件桩注入与双向跳转
  // ==========================================================================
  function defaultEventMethodName(node, eventType) {
    const rawId = sanitizeIdent(node && node.id ? node.id : (node && node.type ? node.type : "Control"), "Control");
    const pascal = rawId.charAt(0).toUpperCase() + rawId.slice(1);
    const suffix = eventType === "change" ? "Changed" : "Click";
    return "On" + pascal + suffix;
  }

  function deriveCompanionPaths(filePath, className) {
    const cleanCls = sanitizeIdent(className || "MainForm", "MainForm");
    const fp = String(filePath || "").trim();
    if (fp) {
      if (/\.html$/i.test(fp)) {
        return { htmlPath: fp, zanPath: fp.replace(/\.html$/i, ".zan") };
      }
      if (/\.zan$/i.test(fp)) {
        return { htmlPath: fp.replace(/\.zan$/i, ".html"), zanPath: fp };
      }
    }
    return { htmlPath: "src/" + cleanCls + ".html", zanPath: "src/" + cleanCls + ".zan" };
  }

  function getCompanionPaths(doc) {
    const cls = sanitizeIdent((doc && doc.window && doc.window.className) || "MainForm", "MainForm");
    const paths = state.source?.paths;
    if (!paths) return deriveCompanionPaths("", cls);
    const relative = global.ZanEditor?.relativePath;
    if (!relative || state.source.root !== workspaceRoot()) return paths;
    return {htmlPath:relative(paths.htmlPath), zanPath:relative(paths.zanPath)};
  }

  // collectEventHandlers 已在模块顶部统一定义为同时包含 { name, method, eventType, nodeId }

  function designClass(code, className) {
    const types = global.ZanRelations.parseDeclarations("", code).types.filter(t =>
      t.kind === "class" && (!className || t.name === className));
    return types.length === 1 && types[0].close ? types[0] : null;
  }

  function findHandlerLineInZan(code, methodName, className) {
    const type = designClass(code, className);
    const matches = type?.methods.filter(m => !m.ctor && m.name === methodName) || [];
    return matches.length === 1 ? matches[0].line : -1;
  }

  function injectEventStubsIntoZan(existingZan, className, handlers) {
    const src = String(existingZan || "");
    const list = Array.isArray(handlers) ? handlers : [];
    if (!list.length) return {code:src, added:[]};
    const type = designClass(src, className);
    if (!type) return {code:src, added:[], error:"无法唯一定位完整的 " + className + " 类，未生成事件方法"};
    const missing = [];
    for (const handler of list) {
      const matches = type.methods.filter(m => m.name === handler.name);
      if (matches.length > 1 || handler.name === className || type.fields.has(handler.name)) {
        return {code:src, added:[], error:"事件名 " + handler.name + " 存在歧义，请先核对代码"};
      }
      if (!matches.length) missing.push(handler);
    }
    if (!missing.length) return { code: src, added: [] };
    const insertAt = type.close.offset;
    const before = src.slice(0, insertAt);
    const after = src.slice(insertAt);
    const lineStart = before.lastIndexOf("\n") + 1;
    const closeIndent = before.slice(lineStart).match(/^[ \t]*$/)?.[0] || "";
    const memberIndent = closeIndent + "    ";
    const bodyIndent = memberIndent + "    ";
    const stubs = missing.map(h => {
      const tag = h.nodeId ? (h.nodeId + " @" + (h.eventType || "click")) : ("@" + (h.eventType || "click"));
      return memberIndent + "public void " + h.name + "()\n" +
        memberIndent + "{\n" +
        bodyIndent + "// TODO: handle " + tag + "\n" +
        memberIndent + "}";
    }).join("\n\n");
    const prefix = before.slice(0, before.length - closeIndent.length);
    const block = (prefix.endsWith("\n") ? "\n" : "\n\n") + stubs + "\n";
    const merged = prefix + (src.includes("\r\n") ? block.replaceAll("\n", "\r\n") : block) + closeIndent + after;
    return { code: merged, added: missing.map(h => h.name) };
  }

  function validDesignRead(result, path) {
    if (result?.ok !== true || (result.path !== undefined && result.path !== path) ||
        typeof result.content !== "string" || typeof result.digest !== "string" || !result.digest) return false;
    const {digest, rawDigest, bom} = result;
    if (rawDigest === undefined && bom === undefined) return true;
    const sha = /^[a-f0-9]{64}$/i;
    return typeof rawDigest === "string" && sha.test(digest) && sha.test(rawDigest) &&
      bom === (digest.toLowerCase() !== rawDigest.toLowerCase());
  }

  async function syncDesignFilesToWorkspace(extraHandler) {
    if (state.saving) return {ok:false, busy:true};
    const {source, doc} = state;
    const paths = getCompanionPaths(doc);
    const written = [];
    const validate = () => {
      if (!source.root || source.root !== workspaceRoot()) throw Error("工程已切换，请返回原工程或重新导入");
      if (source !== state.source || doc !== state.doc) throw Error("画布已切换，请核对当前设计");
      for (const path of [paths.htmlPath, paths.zanPath]) {
        if (global.ZanEditor.isFileUnsettled(path)) throw Error(path + " 有未保存编辑或磁盘冲突，请先处理");
      }
    };
    state.saving = true;
    writingDesign = {root:source.root, ...paths};
    notifyEdits();
    const buttons = ["dsBtnWrite","dsBtnOpenZan"].map(id => document.getElementById(id));
    buttons.forEach(btn => btn.disabled = true);
    state.previewStatus = {phase:"saving", message:"正在核对并保存设计文件…"};
    renderPreviewStatusBar();
    try {
      validate();
      const snapshot = JSON.stringify(doc);
      const gen = generateCode(doc);
      if (state.doc.htmlDraft != null) {
        throw Error("HTML 修改尚未同步，请先点击“同步回画布”");
      }
      const handlers = collectEventHandlers(doc.root);
      if (extraHandler && extraHandler.name && !handlers.some(h => h.name === extraHandler.name)) handlers.push(extraHandler);
      const read = async (path, expected, raw) => {
        const result = await invokeRpc("wb_read_file", {path, withDigest:true, expectedRoot:source.root});
        validate();
        if (result?.ok === false && result.missing === true) {
          if (expected === "missing" && (raw === undefined || raw === "missing")) return null;
          throw Error(path + " 已被删除，请核对后重新导入");
        }
        if (!validDesignRead(result, path)) {
          throw Error(path + " 读取失败，" + (result?.error || "无法确认文件版本"));
        }
        if (expected === "missing") throw Error(path + " 已存在，请先导入，或为新窗口更名");
        if (result.digest !== expected || (raw !== undefined && result.rawDigest !== raw))
          throw Error(path + " 已被外部修改，请核对后重新导入");
        return result;
      };
      const layout = await read(paths.htmlPath, source.htmlDigest, source.htmlRawDigest);
      const companion = await read(paths.zanPath, source.zanDigest, source.zanRawDigest);
      if (JSON.stringify(doc) !== snapshot) throw Error("核对期间画布有新编辑，请再次保存");
      // Upgrade a legacy canvas only after both originals match. Keep the pair pinned even on retry.
      if (layout?.rawDigest || companion?.rawDigest) {
        if ((layout && !layout.rawDigest) || (companion && !companion.rawDigest))
          throw Error("无法确认设计文件的原始版本，请重新导入");
        if (source.htmlRawDigest === undefined || source.zanRawDigest === undefined) {
          source.htmlRawDigest = layout?.rawDigest ?? "missing";
          source.zanRawDigest = companion?.rawDigest ?? "missing";
          saveDocToStorage();
        }
      }
      const html = layout?.content ?? null, zan = companion?.content ?? null;
      const merged = zan === null ? {code:gen.zan, added:[]} : injectEventStubsIntoZan(zan, gen.className, handlers);
      if (merged.error) throw Error(paths.zanPath + " " + merged.error);
      const changes = [];
      // A parsed layout may omit custom markup. Opening its code must not reserialize that markup.
      if (snapshot !== source.importedDoc && html !== gen.html)
        changes.push({path:paths.htmlPath, key:"htmlDigest", rawKey:"htmlRawDigest", content:gen.html});
      if (zan !== merged.code) changes.push({path:paths.zanPath, key:"zanDigest", rawKey:"zanRawDigest", content:merged.code});
      if (changes.length) {
        validate();
        const files = changes.map(({path,content,key,rawKey})=>({
          path, content, expectedDigest:source[key], ...(source[rawKey] !== undefined && {expectedRaw:source[rawKey]})
        }));
        const rows = await global.ZanEditor.commitFiles(source.root,files);
        for (const [i,{path,key,rawKey}] of changes.entries()) {
          written.push(path);
          source[key] = rows[i].digest;
          source[rawKey] = rows[i].rawDigest;
          if (key === "htmlDigest") delete source.importedDoc;
        }
        source.paths = paths;
      }
      uncertainDesigns.delete(source);
      cleanDesigns.set(source, snapshot);
      if (state.source === source) saveDocToStorage();
      validate();
      if (written.length) {
        try { await global.ZanEditor.checkExternalChanges(written); } catch (_) {}
        validate();
      }
      if (JSON.stringify(doc) !== snapshot) throw Error("保存期间画布有新编辑，请再次保存");
      return {ok:true, paths, written, className:gen.className, zanCode:merged.code, addedStubs:merged.added, createdZan:zan === null};
    } catch (error) {
      // Even an untouched template may have been written before losing its
      // receipt. Keep the submitted pair until verified or explicitly replaced.
      if (error.saveUncertain) uncertainDesigns.set(source, paths);
      if (written.length && source.root === workspaceRoot()) {
        try { await global.ZanEditor.checkExternalChanges(written); } catch (_) {}
      }
      return {ok:false, error:error.message, written, stale:source !== state.source};
    } finally {
      writingDesign = null;
      state.saving = false;
      notifyEdits();
      buttons.forEach(btn => btn.disabled = false);
    }
  }

  function showSaveFailure(sync) {
    if (sync.busy) return;
    const prefix = sync.written.length ? "已保存 " + sync.written.join("、") + "，" : "";
    if (sync.stale) return global.showToast?.(prefix + sync.error);
    state.previewStatus = {phase:"error", message:"同步未完成，画布已保留", output:prefix + sync.error};
    renderPreviewStatusBar();
  }

  async function jumpOrCreateEventHandler(node, eventType) {
    if (!node || state.saving) return;
    const propKey = eventType === "change" ? "onChange" : "onClick";
    if (!node.props) node.props = {};
    let methodName = String(node.props[propKey] || "").trim();
    if (methodName) methodName = sanitizeIdent(methodName, "");
    if (!methodName) {
      pushHistory();
      methodName = defaultEventMethodName(node, eventType);
      node.props[propKey] = methodName;
      saveDocToStorage();
      renderAll();
    }
    const sync = await syncDesignFilesToWorkspace({ name: methodName, eventType: eventType, nodeId: node.id || node.type });
    if (!sync.ok) return showSaveFailure(sync);
    const targetLine = findHandlerLineInZan(sync.zanCode, methodName, sync.className);
    if (targetLine < 1) return showSaveFailure({written:sync.written, error:"无法唯一定位事件方法 " + methodName});
    const msg = sync.addedStubs.length
      ? "已自动生成事件桩 " + methodName + "() 并跳转到 " + sync.paths.zanPath + ":" + targetLine
      : "已跳转到 " + sync.paths.zanPath + ":" + targetLine + " (" + methodName + ")";
    state.previewStatus = { phase: "saved", message: msg, output: "" };
    renderPreviewStatusBar();
    const btnEditor = document.getElementById("btnModeEditor");
    if (btnEditor) btnEditor.click();
    if (global.ZanEditor && typeof global.ZanEditor.openFile === "function") {
      await global.ZanEditor.openFile(sync.paths.zanPath, targetLine, 1);
    }
  }

  async function writeDesignToWorkspace() {
    const sync = await syncDesignFilesToWorkspace(null);
    if (sync.ok) {
      let msg = sync.written.includes(sync.paths.htmlPath) ? "已写入 " + sync.paths.htmlPath : "已保留 " + sync.paths.htmlPath;
      if (sync.createdZan) {
        msg += " 并新建 " + sync.paths.zanPath;
      } else if (sync.addedStubs.length > 0) {
        msg += "，并向 " + sync.paths.zanPath + " 增量补充 " + sync.addedStubs.length + " 个事件桩";
      } else {
        msg += "（已保留 " + sync.paths.zanPath + " 现有业务逻辑）";
      }
      state.previewStatus = { phase: "saved", message: msg, output: "" };
    } else {
      return showSaveFailure(sync);
    }
    renderPreviewStatusBar();
  }

  // ==========================================================================
  // 14. 主界面挂载 & 交互式窗口缩放手柄
  // ==========================================================================
  function editHtml(text) {
    if (state.codeTab !== "html") return;
    const pending = state.doc.htmlDraft != null;
    if (text === state.generatedHtml) delete state.doc.htmlDraft;
    else state.doc.htmlDraft = text;
    if (pending !== (state.doc.htmlDraft != null)) notifyEdits();
  }

  function mount() {
    const stage = document.getElementById("designerWorkbenchStage");
    if (!stage || state.mounted) return;
    state.mounted = true;
    state.doc = loadInitialDoc();

    stage.innerHTML = [
      '<div class="ds-shell">',
      '  <div class="ds-toolbar">',
      '    <div class="ds-tb-group">',
      '      <span class="ds-tb-brand">Zan.Gui 流式窗口设计器</span>',
      '      <select id="dsTplSelect" class="ds-tb-select" title="切换响应式流式模板">',
      '        <option value="">切换布局模板...</option>',
      '        <option value="dashboard">数据仪表盘 (Grid + Split)</option>',
      '        <option value="sidebar">侧边栏工作台 (Sidebar)</option>',
      '        <option value="login">居中登录框 (Flex Center)</option>',
      '        <option value="settings">分组设置页 (FormGroup)</option>',
      '        <option value="blank">空白流式画布 (Blank)</option>',
      '      </select>',
      '      <select id="dsViewportSelect" class="ds-tb-select" title="快速切换窗口视口尺寸测试流式响应">',
      '        <option value="">视口尺寸...</option>',
      '        <option value="1280x800">宽屏桌面 (1280×800)</option>',
      '        <option value="960x640">标准窗口 (960×640)</option>',
      '        <option value="720x520">紧凑面板 (720×520)</option>',
      '        <option value="480x420">小弹窗 (480×420)</option>',
      '      </select>',
      '      <select id="dsZoomSelect" class="ds-tb-select" title="画布缩放比例">',
      '        <option value="auto" selected>缩放: 自适应</option>',
      '        <option value="1">100%</option>',
      '        <option value="0.75">75%</option>',
      '        <option value="0.5">50%</option>',
      '        <option value="1.25">125%</option>',
      '      </select>',
      '      <button type="button" id="dsBtnUndo" class="ds-tb-btn" title="撤销 (Cmd+Z)">↶ 撤销</button>',
      '      <button type="button" id="dsBtnRedo" class="ds-tb-btn" title="重做 (Cmd+Shift+Z)">↷ 重做</button>',
      '      <button type="button" id="dsBtnGuides" class="ds-tb-btn active" title="显示/隐藏流式容器辅助框">⊞ 布局辅助线</button>',
      '    </div>',
      '    <div class="ds-tb-group">',
      '      <span id="dsPreviewPill" class="ds-preview-pill" role="status" style="display:none;"></span>',
      '      <span id="dsDiskWarning" class="ds-preview-pill phase-error" role="status" hidden></span>',
      '      <button type="button" id="dsBtnOpenZan" class="ds-tb-btn" title="打开伴生 .zan 逻辑代码">↗ 伴生 .zan</button>',
      '      <button type="button" id="dsBtnCode" class="ds-tb-btn">⟨/⟩ 查看代码</button>',
      '      <button type="button" id="dsBtnWrite" class="ds-tb-btn" title="同步写入 .html 并增量保留 .zan 业务代码 (Cmd+S)">💾 写入项目</button>',
      '      <button type="button" id="dsBtnStopPreview" class="ds-tb-btn ds-btn-danger" style="display:none;">■ 停止预览</button>',
      '      <button type="button" id="dsBtnRunPreview" class="ds-tb-btn ds-btn-primary">▶ 原生运行预览</button>',
      '    </div>',
      '  </div>',
      '  <div id="dsPreviewLogBox" class="ds-preview-log" style="display:none;">',
      '    <div class="ds-preview-log-hdr"><span>设计器消息</span><button type="button" id="dsBtnCloseLog">✕</button></div>',
      '    <pre id="dsPreviewLogPre"></pre>',
      '  </div>',
      '  <div class="ds-workspace">',
      '    <aside class="ds-left-pane">',
      '      <div class="ds-pane-tabs">',
      '        <button type="button" class="ds-pane-tab active" data-ltab="palette">控件库</button>',
      '        <button type="button" class="ds-pane-tab" data-ltab="outline">层级大纲</button>',
      '      </div>',
      '      <div id="dsPalettePane" class="ds-pane-body">',
      '        <input id="dsPalSearch" class="ds-pal-search" type="text" placeholder="搜索流式容器或 Zan.Gui 控件..." />',
      '        <div id="dsPaletteList" class="ds-pal-list"></div>',
      '      </div>',
      '      <div id="dsOutlinePane" class="ds-pane-body" style="display:none;">',
      '        <div class="ds-outline-head">',
      '          <input id="dsOutlineSearch" class="ds-pal-search" type="text" placeholder="过滤 ID / 类型 / 事件名..." />',
      '          <div id="dsOutlineCount" class="ds-outline-count"></div>',
      '        </div>',
      '        <div id="dsOutlineBox" class="ds-outline-tree"></div>',
      '      </div>',
      '    </aside>',
      '    <main class="ds-canvas-stage" id="dsCanvasStage">',
      '      <div class="ds-breadcrumb-bar" id="dsBreadcrumbBar"></div>',
      '      <div class="ds-win-frame" id="dsWinFrame">',
      '        <div class="ds-win-chrome">',
      '          <div class="ds-win-dots"><span class="d-r"></span><span class="d-y"></span><span class="d-g"></span></div>',
      '          <div class="ds-win-title" id="dsWinTitle">MainForm</div>',
      '          <div class="ds-win-dim" id="dsWinDim">960 × 640</div>',
      '        </div>',
      '        <div class="ds-win-body" id="dsWinBody"></div>',
      '        <div class="ds-win-resize-handle" id="dsWinResizeHandle" title="拖拽调整窗口尺寸，实时预览流式布局响应">◢</div>',
      '      </div>',
      '      <div class="ds-code-drawer" id="dsCodeDrawer" style="display:none;">',
      '        <div class="ds-code-hdr">',
      '          <div class="ds-code-tabs">',
      '            <button type="button" class="ds-code-tab active" data-ctab="html">.html (Zan.Gui.Markup)</button>',
      '            <button type="button" class="ds-code-tab" data-ctab="zan">.zan (Code-Behind)</button>',
      '          </div>',
      '          <div class="ds-tb-group">',
      '            <button type="button" id="dsBtnApplyCode" class="ds-tb-btn ds-btn-primary">↻ 同步回画布</button>',
      '            <button type="button" id="dsBtnCopyCode" class="ds-tb-btn">复制代码</button>',
      '          </div>',
      '        </div>',
      '        <textarea id="dsCodeArea" class="ds-code-pre" spellcheck="false"></textarea>',
      '      </div>',
      '    </main>',
      '    <aside class="ds-right-pane">',
      '      <div class="ds-right-hdr">流式布局 & 属性检查器</div>',
      '      <div id="dsInspectorBody" class="ds-inspector-body"></div>',
      '    </aside>',
      '  </div>',
      '</div>'
    ].join("\n");

    window.ZanLayout?.designer();
    // 绑定工具栏事件
    document.getElementById("dsTplSelect").addEventListener("change", (ev) => {
      const val = ev.target.value;
      if (!val) return;
      ev.target.value = "";
      global.ZanDesigner.loadTemplate(val);
    });
    document.getElementById("dsBtnUndo").addEventListener("click", undo);
    document.getElementById("dsBtnRedo").addEventListener("click", redo);
    document.getElementById("dsBtnGuides").addEventListener("click", (ev) => {
      state.showGuides = !state.showGuides;
      ev.currentTarget.classList.toggle("active", state.showGuides);
      renderCanvasAndCode();
    });
    document.getElementById("dsBtnCode").addEventListener("click", (ev) => {
      state.showCodeDrawer = !state.showCodeDrawer;
      ev.currentTarget.classList.toggle("active", state.showCodeDrawer);
      document.getElementById("dsCodeDrawer").style.display = state.showCodeDrawer ? "flex" : "none";
      renderCanvasAndCode();
    });
    document.getElementById("dsBtnOpenZan").addEventListener("click", async () => {
      const sync = await syncDesignFilesToWorkspace(null);
      if (!sync.ok) return showSaveFailure(sync);
      state.previewStatus = {phase:"idle"};
      renderPreviewStatusBar();
      const paths = sync.paths;
      const btnEditor = document.getElementById("btnModeEditor");
      if (btnEditor) btnEditor.click();
      if (global.ZanEditor && typeof global.ZanEditor.openFile === "function") {
        await global.ZanEditor.openFile(paths.zanPath, 1, 1);
      }
    });
    document.getElementById("dsBtnWrite").addEventListener("click", writeDesignToWorkspace);
    document.getElementById("dsBtnRunPreview").addEventListener("click", runNativePreview);
    document.getElementById("dsBtnStopPreview").addEventListener("click", stopNativePreview);
    document.getElementById("dsBtnCloseLog").addEventListener("click", () => {
      document.getElementById("dsPreviewLogBox").style.display = "none";
    });

    // 代码抽屉 Tab & 复制
    stage.querySelectorAll(".ds-code-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        state.codeTab = btn.dataset.ctab;
        stage.querySelectorAll(".ds-code-tab").forEach(b => b.classList.toggle("active", b === btn));
        renderCanvasAndCode();
      });
    });
    document.getElementById("dsViewportSelect").addEventListener("change", (ev) => {
      const v = ev.target.value;
      if (!v) return;
      const parts = v.split("x");
      if (parts.length === 2) {
        pushHistory();
        state.doc.window.width = parseInt(parts[0], 10) || 960;
        state.doc.window.height = parseInt(parts[1], 10) || 640;
        saveDocToStorage();
        renderAll();
      }
      ev.target.value = "";
    });
    document.getElementById("dsZoomSelect").addEventListener("change", (ev) => {
      state.zoomMode = ev.target.value || "auto";
      renderCanvasAndCode();
    });
    window.addEventListener("resize", () => {
      if (state.mounted && state.zoomMode === "auto") renderCanvasAndCode();
    });
    document.getElementById("dsCodeArea").addEventListener("input", ev => editHtml(ev.target.value));
    window.addEventListener("pagehide", saveDocToStorage);
    document.getElementById("dsBtnApplyCode").addEventListener("click", () => {
      const area = document.getElementById("dsCodeArea");
      if (area && state.codeTab === "html") {
        const comp = getCompanionPaths(state.doc);
        const ok = importFromSource(area.value, comp.htmlPath, state.source);
        state.previewStatus = ok
          ? { phase: "saved", message: "已将 HTML 修改同步回流式画布", output: "" }
          : { phase: "error", message: "HTML 解析失败，请检查标签闭合", output: "" };
        renderPreviewStatusBar();
      }
    });
    document.getElementById("dsBtnCopyCode").addEventListener("click", () => {
      const area = document.getElementById("dsCodeArea");
      if (area && navigator.clipboard) {
        navigator.clipboard.writeText(area.value || "").catch(() => {});
      }
    });

    // 左侧 Tab 切换 (控件库 / 层级大纲)
    stage.querySelectorAll(".ds-pane-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.ltab;
        stage.querySelectorAll(".ds-pane-tab").forEach(t => t.classList.toggle("active", t === tab));
        document.getElementById("dsPalettePane").style.display = target === "palette" ? "flex" : "none";
        document.getElementById("dsOutlinePane").style.display = target === "outline" ? "flex" : "none";
      });
    });

    // 控件库搜索
    document.getElementById("dsPalSearch").addEventListener("input", (ev) => {
      state.paletteFilter = ev.target.value || "";
      renderPalette(document.getElementById("dsPaletteList"));
    });

    // 层级大纲实时过滤
    const outlineSearch = document.getElementById("dsOutlineSearch");
    if (outlineSearch) {
      outlineSearch.addEventListener("input", (ev) => {
        state.outlineFilter = ev.target.value || "";
        renderOutline(document.getElementById("dsOutlineBox"));
      });
    }

    // 点击画布空白处选中根节点
    document.getElementById("dsCanvasStage").addEventListener("click", (ev) => {
      if (ev.target.id === "dsCanvasStage") {
        state.selectedId = "root";
        renderAll();
      }
    });

    // 窗口右下角拖拽缩放（实时验证流式布局自适应）
    const resizeHandle = document.getElementById("dsWinResizeHandle");
    if (resizeHandle) {
      resizeHandle.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const startW = parseInt(state.doc.window.width, 10) || 960;
        const startH = parseInt(state.doc.window.height, 10) || 640;
        const onMove = (mv) => {
          state.doc.window.width = Math.max(380, Math.min(1600, Math.round(startW + (mv.clientX - startX))));
          state.doc.window.height = Math.max(280, Math.min(1100, Math.round(startH + (mv.clientY - startY))));
          renderCanvasAndCode();
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
          saveDocToStorage();
          if (state.selectedId === "root") renderInspector(document.getElementById("dsInspectorBody"));
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
    }

    // 键盘快捷键 (仅当设计器可见时生效)
    document.addEventListener("keydown", (ev) => {
      const stg = document.getElementById("designerWorkbenchStage");
      if (!stg || stg.style.display === "none") return;
      const mod = ev.metaKey || ev.ctrlKey;
      const keyLower = (ev.key || "").toLowerCase();
      if (mod && keyLower === "s") {
        ev.preventDefault();
        writeDesignToWorkspace();
        return;
      }
      const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (mod && keyLower === "z") {
        ev.preventDefault();
        if (ev.shiftKey) redo(); else undo();
      } else if (mod && keyLower === "d") {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          duplicateNode(state.selectedId);
        }
      } else if (ev.key === "Escape") {
        if (state.selectedId && state.selectedId !== "root") {
          const info = findNodeAndParent(state.doc.root, state.selectedId);
          state.selectedId = (info && info.parent) ? info.parent.id : "root";
          renderAll();
        }
      } else if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          moveSibling(state.selectedId, ev.key === "ArrowUp" ? -1 : 1);
        }
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          deleteNode(state.selectedId);
        }
      }
    });

    // 订阅后端推送的原生预览状态事件
    if (global.zan && typeof global.zan.on === "function") {
      global.zan.on("designer_preview_status", updatePreview);
    }

    renderPalette(document.getElementById("dsPaletteList"));
    renderAll();
    refreshPreview();
  }

  // ==========================================================================
  // 15. 从现有 .html / .zan 源码导入到流式树
  // ==========================================================================
  function importFromSource(code, filePath, source) {
    if (!state.mounted) mount();
    const raw = String(code || "");
    if (!raw.trim()) return false;
    const baseName = filePath ? String(filePath).split(/[\\/]/).pop().replace(/\.(html?|zan)$/i, "") : "ImportedForm";
    if (!/<body|<div|<card|<button|<label|<input|<table|<chart/i.test(raw)) {
      return false;
    }
    try {
      const parser = new DOMParser();
      const dom = parser.parseFromString(raw, "text/html");
      const body = dom.body;
      if (!body) return false;
      const title = body.getAttribute("data-win-title") || baseName;
      const w = parseInt(body.getAttribute("data-win-w"), 10) || 960;
      const h = parseInt(body.getAttribute("data-win-h"), 10) || 640;

      // 解析 <style> 中的类规则，便于准确还原外部 HTML 的 Flex / Grid / 按钮变体等样式
      const classCssMap = {};
      const styleBlocks = raw.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || [];
      styleBlocks.forEach(blk => {
        const inner = blk.replace(/<\/?style[^>]*>/gi, "");
        const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
        let rm;
        while ((rm = ruleRe.exec(inner)) !== null) {
          const selectors = rm[1].split(",");
          const decls = rm[2].trim();
          selectors.forEach(sel => {
            const cm = sel.trim().match(/\.([A-Za-z0-9_-]+)$/);
            if (cm) {
              classCssMap[cm[1]] = (classCssMap[cm[1]] ? classCssMap[cm[1]] + "; " : "") + decls;
            }
          });
        }
      });

      function mergedStyleFor(el) {
        const clsList = String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
        let merged = "";
        clsList.forEach(c => {
          if (classCssMap[c]) merged += classCssMap[c] + "; ";
        });
        const inline = el.getAttribute("style") || "";
        if (inline) merged += inline;
        return merged;
      }

      function cssNum(st, prop) {
        const m = st.match(new RegExp(prop + "\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)", "i"));
        return m ? Number(m[1]) : undefined;
      }
      function cssVal(st, prop) {
        const m = st.match(new RegExp(prop + "\\s*:\\s*([^;]+)", "i"));
        return m ? m[1].trim() : undefined;
      }

      function domToNode(el) {
        const tag = (el.tagName || "").toLowerCase();
        const id = el.getAttribute("id") || undefined;
        const cls = String(el.getAttribute("class") || "");
        const st = mergedStyleFor(el);
        const isRow = /flex-direction\s*:\s*row/i.test(st);
        const isGrid = /display\s*:\s*grid/i.test(st);
        const gridColsMatch = st.match(/grid-template-columns\s*:\s*repeat\(\s*(\d+)/i);
        const gridCols = gridColsMatch ? parseInt(gridColsMatch[1], 10) : undefined;
        const gap = cssNum(st, "gap");
        const padding = cssNum(st, "padding");
        const flexGrow = cssNum(st, "flex-grow");
        const alignItems = cssVal(st, "align-items");
        const justifyContent = cssVal(st, "justify-content");
        const fontSize = cssNum(st, "font-size");
        const fontWeight = cssVal(st, "font-weight");
        const click = el.getAttribute("@click") || el.getAttribute("data-on-click") || "";
        const change = el.getAttribute("@change") || el.getAttribute("data-on-change") || "";

        const layoutProps = { id: id };
        if (gap !== undefined) layoutProps.gap = gap;
        if (padding !== undefined) layoutProps.padding = padding;
        if (flexGrow !== undefined && flexGrow > 0) layoutProps.flexGrow = flexGrow;
        if (alignItems) layoutProps.alignItems = alignItems;
        if (justifyContent) layoutProps.justifyContent = justifyContent;

        if (tag === "card") {
          const kids = Array.from(el.children).map(domToNode).filter(Boolean);
          layoutProps.title = el.getAttribute("title") || "";
          return createNode("Card", layoutProps, kids);
        }
        if (tag === "tabs") {
          const tabTitles = Array.from(el.children).map(c => c.getAttribute("title") || "Tab").join("|");
          return createNode("Tabs", { id: id, options: tabTitles || "标签一|标签二" }, []);
        }
        if (tag === "div" || tag === "section" || tag === "main" || tag === "header") {
          const kids = Array.from(el.children).map(domToNode).filter(Boolean);
          if (!kids.length && !el.textContent.trim()) return createNode("Spacer", { id: id });
          if (isGrid) {
            layoutProps.gridColumns = gridCols || Math.max(2, Math.min(4, kids.length || 3));
            return createNode("Grid", layoutProps, kids);
          }
          const ctype = isRow ? "Row" : "Column";
          layoutProps.direction = isRow ? "row" : "column";
          return createNode(ctype, layoutProps, kids);
        }
        if (tag === "button") {
          const variant = /danger/i.test(cls) ? "danger" : /secondary/i.test(cls) ? "secondary" : /ghost/i.test(cls) ? "ghost" : "primary";
          return createNode("Button", { id: id, text: el.textContent.trim() || "按钮", variant: variant, onClick: click });
        }
        if (tag === "label" || tag === "span" || tag === "p") {
          const isHeading = (fontSize && fontSize >= 16) || /title|heading/i.test(cls);
          const lblProps = { id: id, text: el.textContent.trim() || "文本" };
          if (fontSize) lblProps.fontSize = fontSize;
          if (fontWeight) lblProps.fontWeight = fontWeight;
          return createNode(isHeading ? "Heading" : "Label", lblProps);
        }
        if (tag === "h1" || tag === "h2" || tag === "h3") return createNode("Heading", { id: id, text: el.textContent.trim() || "标题" });
        if (tag === "input") {
          const tp = (el.getAttribute("type") || "text").toLowerCase();
          const inProps = { id: id, placeholder: el.getAttribute("placeholder") || "", value: el.getAttribute("value") || "", onChange: change };
          if (flexGrow !== undefined && flexGrow > 0) inProps.flexGrow = flexGrow;
          if (tp === "password") return createNode("PasswordInput", inProps);
          if (tp === "checkbox") return createNode("Checkbox", { id: id, text: el.getAttribute("data-label") || "复选框", checked: el.hasAttribute("checked") });
          if (tp === "range") return createNode("Slider", { id: id, value: el.getAttribute("value") || "50" });
          if (tp === "number") return createNode("InputNumber", { id: id, value: el.getAttribute("value") || "0" });
          return createNode("Input", inProps);
        }
        if (tag === "textarea") return createNode("TextArea", { id: id, value: el.textContent || "", placeholder: el.getAttribute("placeholder") || "" });
        if (tag === "select") {
          const opts = Array.from(el.querySelectorAll("option")).map(o => o.textContent.trim()).join("|");
          return createNode("SelectBox", { id: id, options: opts || "选项一|选项二", onChange: change });
        }
        if (tag === "switch") return createNode("Switch", { id: id, text: el.getAttribute("data-label") || "开关", checked: el.getAttribute("checked") !== "false", onChange: change });
        if (tag === "progress") return createNode("Progress", { id: id, value: el.getAttribute("value") || "50", max: el.getAttribute("max") || 100 });
        if (tag === "table") return createNode("DataGrid", { id: id });
        if (tag === "chart") return createNode("ChartHost", { id: id, chartType: el.getAttribute("type") || "line", title: el.getAttribute("title") || "图表" });
        if (tag === "qrcode") return createNode("QrCode", { id: id, value: el.getAttribute("value") || "Zan.Gui" });
        if (tag === "img") return createNode("Image", { id: id, src: el.getAttribute("src") || "", alt: el.getAttribute("alt") || "图片" });
        if (tag === "datepicker") return createNode("DatePicker", { id: id, value: el.getAttribute("value") || "2026-12-12" });
        return null;
      }

      const rootChildren = Array.from(body.children).map(domToNode).filter(Boolean);
      const rootSt = mergedStyleFor(body);
      const rootGap = cssNum(rootSt, "gap");
      const rootPad = cssNum(rootSt, "padding");
      pushHistory();
      const clsName = sanitizeIdent(source?.className || baseName, "MainForm");
      const fromDisk = source?.paths && source !== state.source;
      const hasCustomMarkup = /@keyframes|\bdata-for\s*=|\bdata-bind\s*=|<script\b|<link\b/i.test(raw);
      state.source = source || newSource();
      state.previewStatus = (fromDisk && hasCustomMarkup)
        ? { phase: "saved", message: "含自定义样式/指令：未改动控件时不重写原 HTML", output: "" }
        : { phase: "idle" };
      state.doc = {
        window: { className: clsName, title: title, width: w, height: h, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: rootGap != null ? rootGap : 12, padding: rootPad != null ? rootPad : 16, alignItems: "stretch" }, rootChildren)
      };
      const ids = new Set();
      ensureUniqueIds(state.doc.root, ids);
      state.doc.root.id = "root";
      if (fromDisk) state.source.importedDoc = JSON.stringify(state.doc);
      state.selectedId = "root";
      saveDocToStorage();
      renderAll();
      return true;
    } catch (_) {
      return false;
    }
  }

  function findNodeByEventOrId(root, targetName) {
    const target = String(targetName || "").trim();
    if (!root || !target) return null;
    const lower = target.toLowerCase();
    let byEventExact = null;
    let byEventCi = null;
    let byIdExact = null;
    let byIdCi = null;
    function walk(n) {
      if (!n) return;
      const p = n.props || {};
      const oc = String(p.onClick || "").trim();
      const ch = String(p.onChange || "").trim();
      if (!byEventExact && (oc === target || ch === target)) byEventExact = n;
      if (!byEventCi && (oc.toLowerCase() === lower || ch.toLowerCase() === lower)) byEventCi = n;
      if (!byIdExact && n.id === target) byIdExact = n;
      if (!byIdCi && n.id && n.id.toLowerCase() === lower) byIdCi = n;
      if (Array.isArray(n.children)) n.children.forEach(walk);
    }
    walk(root);
    return byEventExact || byIdExact || byEventCi || byIdCi || null;
  }

  function focusNodeByEventOrId(targetName) {
    if (!state.mounted) mount();
    if (!state.doc || !state.doc.root) return { ok: false };
    const match = findNodeByEventOrId(state.doc.root, targetName);
    if (!match) return { ok: false };
    state.selectedId = match.id;
    renderAll();
    const winBody = document.getElementById("dsWinBody");
    if (winBody) {
      const nodes = winBody.querySelectorAll("[data-node-id]");
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].dataset.nodeId === match.id) {
          const domNode = nodes[i];
          if (typeof domNode.scrollIntoView === "function") {
            domNode.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
          }
          domNode.classList.remove("ds-node-flash");
          void domNode.offsetWidth;
          domNode.classList.add("ds-node-flash");
          setTimeout(() => domNode.classList.remove("ds-node-flash"), 1400);
          break;
        }
      }
    }
    state.previewStatus = { phase: "saved", message: "已定位控件 #" + match.id + " (" + match.type + ")", output: "" };
    renderPreviewStatusBar();
    return { ok: true, id: match.id, type: match.type };
  }

  // 暴露全局接口供 app.js / editor.js 调用
  global.ZanDesigner = {
    onWorkspaceChanged() {
      if (!state.doc || state.source?.root === workspaceRoot()) return;
      previewGeneration++;
      clearTimeout(previewTimer);
      state.nativePreview = null;
      saveDocToStorage();
      state.history = [];
      state.future = [];
      state.selectedId = "root";
      state.previewStatus = {phase:"idle"};
      state.doc = loadInitialDoc();
      if (!state.mounted) return notifyEdits();
      renderAll();
      refreshPreview();
    },
    onShow: function () {
      if (!state.mounted) mount();
      else renderAll();
    },
    importFromSource: importFromSource,
    getPendingPaths,
    checkPendingDisk,
    isSaving: () => state.saving,
    isDirty: () => !!(state.doc && state.source && designChanged(state.doc, state.source)),
    hasBoundSource: () => !!(state.source && state.source.paths && state.source.paths.htmlPath),
    getBoundHtmlPath: () => (state.source?.paths?.htmlPath ? getCompanionPaths(state.doc).htmlPath : ""),
    focusNodeByEventOrId: focusNodeByEventOrId,
    getGeneratedCode: function () {
      if (!state.doc) {
        state.doc = loadInitialDoc();
        notifyEdits();
      }
      return generateCode(state.doc);
    },
    loadTemplate: function (name) {
      if (!state.mounted) mount();
      pushHistory();
      state.doc = buildTemplate(name);
      state.selectedId = "root";
      state.source = newSource();
      cleanDesigns.set(state.source, JSON.stringify(state.doc));
      state.previewStatus = {phase:"idle"};
      saveDocToStorage();
      renderAll();
    },
    _testHelpers: {
      defaultEventMethodName: defaultEventMethodName,
      deriveCompanionPaths: deriveCompanionPaths,
      findHandlerLineInZan: findHandlerLineInZan,
      findClassClosingBraceOffset: (code, name) => designClass(code, name)?.close.offset ?? -1,
      injectEventStubsIntoZan: injectEventStubsIntoZan,
      findNodeByEventOrId: findNodeByEventOrId,
      computeCanvasScale: computeCanvasScale,
      applyLayoutPreset: applyLayoutPreset,
      filterOutlineTree: filterOutlineTree
    }
  };
})(window);
