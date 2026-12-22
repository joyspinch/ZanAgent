/**
 * editor.js
 * ZanAgent 编码、Monaco + zan-lsp 智能工作台、DAP 调试台与 PublishStudio 发布中心前端引擎
 */
(function (global) {
  "use strict";

  const MONACO_BASE = new URL("assets/monaco/vs/", global.location.href).href;
  global.MonacoEnvironment = {
    getWorkerUrl: function () {
      const code =
        "self.MonacoEnvironment={baseUrl:'" + new URL("../", MONACO_BASE).href + "'};" +
        "importScripts('" + MONACO_BASE + "base/worker/workerMain.js');";
      return URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    }
  };

  // LSP CompletionItemKind -> Monaco CompletionItemKind (Method = 0, avoid falsy || traps)

  const tools=global.ZanWorkspace;
  const presentationListeners=new Set();
  const presentationChanged=()=>presentationListeners.forEach(listener=>listener());
  const watchPresentation=listener=>{
    presentationListeners.add(listener);
    return {dispose:()=>presentationListeners.delete(listener)};
  };

  const state = {
    workspaceRoot: "",
    tabs: [], // { path, fullPath, name, content, savedContent, dirty, mtime, diskChanged, viewState }
    activePath: "",
    diagnosticsByPath: {},
    breakpointsByPath: {},
    breakpointRawPaths: {},
    bpOptions: {},
    watches: [],
    lspStatus: { running: false, initialized: false, warming: false, warmed: false, lastError: "" },
    dapStatus: { compiling: false, running: false, paused: false, stopReason: "", frames: [], locals: [], frameId: 0, lastError: "" },
    runStatus: { building: false, running: false, publishing: false, checking: false, mode: "", progressPct: 0, outputExe: "", publishDir: "", artifacts: [], exitCode: 0, lastError: "" },
    debugPath: "",
    debugLine: 0,
    logSeq: 0,
    quickOpenFiles: [],
    indexing: false,
    bottomTab: "problems",
    bottomCollapsed: false,
    monaco: null,
    editor: null,
    modelsByKey: {},
    decorations: [],
    suppressModelSync: false,
    pubConfig: null,
    pubTargetSelections: {}
  };

  const slowGateMap = {};
  function slowGate(name, minGapMs) {
    const now = Date.now();
    const g = slowGateMap[name] || (slowGateMap[name] = { pending: false, last: 0 });
    if (g.pending || (now - g.last) < (minGapMs || 220)) return false;
    g.pending = true;
    g.last = now;
    return true;
  }
  function slowRelease(name) {
    if (slowGateMap[name]) slowGateMap[name].pending = false;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function normPath(p) {
    return (p || "").replace(/\\/g, "/").replace(/^\.\//, "");
  }

  function pathKey(p) {
    return normPath(p).toLowerCase();
  }

  // A search hit is editable even when it belongs to another project. Only
  // the active listing owns language services. Match directories, not names
  // (apps/store is independent of apps/storefront), without scanning all roots.
  let projectDirs=null;
  let changes;
  function outsideProject(path, dirs=projectDirs) {
    if (dirs?.size===0) return false;
    let key=pathKey(path);
    if (/^(?:[a-z]:)?\//.test(key)) key=pathKey(relPathFromAny(key));
    // A direct child of this root cannot belong to a nested project. Until
    // discovery succeeds keep only paths with unknown ancestors out of LSP.
    if (!dirs) return !key || /[/:]/.test(key) || key==='..';
    if (key.includes('//') || key.includes('/.') || key.startsWith('./') || key.startsWith('../')) {
      const parts=key.split('/');
      if (parts.includes('..')) return true;
      key=parts.filter(part=>part && part!=='.').join('/');
    }
    for (let end=key.indexOf('/');end>=0;end=key.indexOf('/',end+1)) {
      if (dirs.has(key.slice(0,end))) return true;
    }
    return false;
  }

  function outsideModel(model) {
    return projectDirs?.size!==0 && outsideProject(findTabByModel(model)?.path || model.uri?.fsPath);
  }

  function requireProject(path) {
    if (!outsideProject(path)) return true;
    global.showToast?.(projectDirs ? '请先切换到该文件所属的子项目' : '请先刷新工程文件树');
    return false;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getActiveTab() {
    return state.tabs.find(t => pathKey(t.path) === pathKey(state.activePath)) || null;
  }

  function langForFile(path) {
    const lo = (path || "").toLowerCase();
    const dot = lo.lastIndexOf(".");
    const ext = dot >= 0 ? lo.slice(dot + 1) : "";
    const map = {
      zan: "zan",
      json: "json",
      md: "markdown", markdown: "markdown",
      html: "html",
      htm: "html",
      css: "css",
      js: "javascript",
      mjs: "javascript",
      ps1: "powershell",
      sh: "shell",
      py: "python",
      c: "cpp",
      cpp: "cpp",
      h: "cpp",
      hpp: "cpp",
      cs: "csharp",
      xml: "xml",
      yaml: "yaml",
      yml: "yaml",
      sql: "sql"
    };
    return map[ext] || "plaintext";
  }

  async function rpcInvoke(method, params, options) {
    if (global.zan && typeof global.zan.invoke === "function") {
      try {
        const res = await global.zan.invoke(method, params || {}, options);
        if (typeof res === "string") {
          try { return JSON.parse(res); } catch (e) { return { ok: true, data: res }; }
        }
        return res;
      } catch (err) {
        return { ok: false, error: (err && err.message) ? err.message : String(err || "IPC 调用失败") };
      }
    }
    try {
      const pathname = global.location ? (global.location.pathname || "") : "";
      const basePrefix = pathname.replace(/\/index\.html.*$/, "");
      const rpcUrl = (basePrefix ? basePrefix : "") + "/api/rpc";
      const resp = await fetch(rpcUrl, {
        method: "POST",
        signal: options?.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, params: params || {} })
      });
      if (resp.ok) {
        const text = await resp.text();
        try { return JSON.parse(text); } catch (e) { return { ok: false, error: text }; }
      }
      return { ok: false, error: "HTTP " + resp.status };
    } catch (e) {
      return { ok: false, error: (e && e.message) ? e.message : "ZanBridge 未就绪" };
    }
  }

  function storageKeyForWorkspace(root) {
    return "zan_wb_state_v1::" + (normPath(root || "default").toLowerCase());
  }

  function collectBreakpointsMap() {
    const out = {};
    Object.keys(state.breakpointsByPath).forEach(k => {
      const lines = Array.from(state.breakpointsByPath[k]).sort((a, b) => a - b);
      if (lines.length > 0) {
        const raw = state.breakpointRawPaths[k] || k;
        out[raw] = lines;
      }
    });
    return out;
  }

  let tabRestore;
  function tabHistory(saved) {
    const paths=Array.isArray(saved?.tabs)?saved.tabs.filter(p=>typeof p==='string' && p):[];
    const pins=Array.isArray(saved?.pinned)?saved.pinned.filter(p=>typeof p==='string'):[];
    const pending=new Map(paths.map(p=>[pathKey(p),p]));
    return {pending,pins:new Set(pins.map(pathKey)),
      positions:new Map([...pending.keys()].map((key,i)=>[key,i])),
      activeKey:typeof saved?.activePath==='string' ? pathKey(saved.activePath) : ''};
  }

  function beginTabRestore(saved,revision) {
    return tabRestore={revision,root:state.workspaceRoot,intent:openIntent,...tabHistory(saved),
      local:saved ? JSON.stringify(saved) : null,hasLocalTabs:Array.isArray(saved?.tabs),
      closed:new Set(),reads:new Map(),choice:0,running:true};
  }

  const currentHistory=s=>s===tabRestore && s.revision===workspaceRevision && s.root===state.workspaceRoot;
  async function waitForTabs(job) {
    let timer;
    try {
      return await Promise.race([job,new Promise(resolve=>{timer=setTimeout(resolve,1500);})]);
    } finally { clearTimeout(timer); }
  }

  // The host accepts only project-relative paths. Keep debug expressions,
  // breakpoints and the full, unbounded tab list in this origin alone.
  function portableTabs({tabs,pinned,activePath}) {
    const paths=new Map();
    for (const path of tabs) {
      if (typeof path!=='string' || /[\\:\x00-\x1f<>"|?*]/.test(path) || path.includes('..') ||
          path.split('/').some(p=>!p || p.trim()!==p || p.endsWith('.'))) continue;
      const key=pathKey(path);
      if (!paths.has(key)) paths.set(key,path);
    }
    const active=paths.get(pathKey(activePath)) || '';
    const pins=new Set(pinned.filter(p=>typeof p==='string').map(pathKey));
    // WorkspaceTabs stores a 64-byte root key. Reserve the JSON envelope
    // and account for repeated paths in pinned and activePath as UTF-8.
    const encoder=new TextEncoder(), keep=new Set();
    let budget=131072-160;
    function take(path) {
      if (!path || keep.size>=256 || keep.has(path)) return;
      const bytes=encoder.encode(path).length;
      const cost=(bytes+3)*(1+Number(pins.has(pathKey(path)))+Number(path===active));
      if (bytes>1024 || cost>budget) return;
      budget-=cost;
      keep.add(path);
    }
    take(active);
    for (const [key,path] of paths) if (pins.has(key)) take(path);
    for (const path of paths.values()) take(path);
    const ordered=[...paths.values()].filter(p=>keep.has(p));
    return {tabs:ordered,pinned:ordered.filter(p=>pins.has(pathKey(p))),activePath:keep.has(active)?active:''};
  }

  // One outstanding write per workspace generation. Never issue a queued
  // snapshot after the user has switched roots, even on an A -> B -> A trip.
  function flushWorkspaceTabs(session=tabRestore) {
    if (!session || !currentHistory(session)) return;
    if (session.loading && session.edited) return session.loading.then(()=>flushWorkspaceTabs(session));
    if (session.storing) return session.storing.then(()=>flushWorkspaceTabs(session));
    if (session.timer) { clearTimeout(session.timer); session.timer=null; }
    if (session.writing || !session.next) return session.writing;
    async function send() {
      while (currentHistory(session) && session.next && !session.storing) {
        const snapshot=session.next;
        session.next=null;
        const data=portableTabs(snapshot);
        if (data.tabs.length<snapshot.tabs.length && !session.warned) {
          session.warned=true;
          global.showToast?.(`跨端口仅保留 ${data.tabs.length} 个符合路径和容量限制的标签，优先活动页和固定页。`,'warning');
        }
        if (!data.tabs.length && snapshot.tabs.length) continue;
        const key=JSON.stringify(data);
        if (session.sent===key) continue;
        const request={expectedRoot:session.root,action:'save',...data};
        if (session.version!==undefined) request.expectedVersion=session.version;
        const result=await rpcInvoke('wb_workspace_tabs',request);
        if (!currentHistory(session)) return;
        if (result?.changed===true) {
          // Do not let this page's optimistic local write mask the winning
          // version on reload. Keep local debug settings and all live buffers.
          stopTabWrites(session);
          await storeWorkspaceState(session,null);
          return;
        }
        if (result?.ok===true && (session.version===undefined ||
            (typeof result.version==='string' && result.version))) {
          session.sent=key;
          if (session.version!==undefined) session.version=result.version;
        } else if (!session.warned) {
          session.warned=true;
          global.showToast?.(result?.error || '未能保存跨端口标签设置','warning');
        }
      }
    }
    return session.writing=send().finally(()=>{
      session.writing=null;
      if (session.next) return flushWorkspaceTabs(session);
    });
  }

  function queueWorkspaceTabs(session,snapshot) {
    if (!session?.native || session.stale || !currentHistory(session)) return;
    const key=JSON.stringify(snapshot);
    if (session.latest===key) return;
    session.latest=key;
    // A restored local list can be older than another window's native list.
    // Only a user action may supersede an existing row, never initialization.
    if (!session.edited && (!state.tabs.length || (session.running && session.found))) return;
    session.next=snapshot;
    if (session.writing) return;
    clearTimeout(session.timer);
    session.timer=setTimeout(()=>flushWorkspaceTabs(session),200);
  }

  function stopTabWrites(session) {
    if (session.stale) return;
    session.stale=true;
    session.next=null;
    clearTimeout(session.timer);
    global.showToast?.('其他页面的标签记录已变化，当前页面已停止更新记录。请先保存编辑，再重新加载。','warning');
  }

  // Serialize only the local compare-and-set, never an RPC. On older hosts
  // without Web Locks still check the exact snapshot this page last observed.
  function storeWorkspaceState(session,payload) {
    const key=storageKeyForWorkspace(session.root);
    // A burst of activations while waiting for the lock needs just its last
    // snapshot. A conflict can supersede that snapshot with invalidation.
    session.localNext=payload;
    if (session.storing) return session.storing;
    function store() {
      let value=session.localNext;
      if (value===undefined) return;
      session.localNext=undefined;
      if (!currentHistory(session) || (value && session.stale)) return;
      try {
        const storage=global.localStorage;
        if (!storage) return;
        const current=storage.getItem(key);
        if (current!==session.local && current!==value) return stopTabWrites(session);
        if (!value) {
          if (!session.wroteLocal || !current) return;
          const {breakpoints,bpOptions,watches}=JSON.parse(current);
          value=JSON.stringify({breakpoints,bpOptions,watches});
        }
        if (current!==value) {
          storage.setItem(key,value);
          session.wroteLocal=true;
        }
        session.local=value;
      } catch {} // A blocked origin store must not disable native history.
    }
    const locks=global.navigator?.locks;
    if (!locks?.request) return store();
    const job=locks.request(key,store).catch(store).finally(()=>{
      session.storing=null;
      if (session.localNext!==undefined && currentHistory(session))
        return storeWorkspaceState(session,session.localNext);
    });
    return session.storing=job;
  }

  function persistWorkspaceState() {
    if (!state.workspaceRoot) return;
    try {
      let tabs=state.tabs.map(t=>t.path), pinned=state.tabs.filter(t=>t.pinned).map(t=>t.path);
      let activePath=state.activePath || '';
      // A foreground open/close can persist before the remaining reads finish.
      // Leave gaps in the saved order for deferred reads, including pinned tabs.
      const session=tabRestore;
      if (session?.revision===workspaceRevision && session.pending.size) {
        for (const path of tabs) session.pending.delete(pathKey(path));
        const open=tabs, pins=new Set(pinned);
        tabs=[];
        let i=0;
        for (const [key,path] of session.pending) {
          const position=session.positions.get(key);
          while (i<open.length && session.positions.get(pathKey(open[i]))<position) tabs.push(open[i++]);
          tabs.push(path);
          if (session.pins.has(key)) pins.add(path);
        }
        tabs=tabs.concat(open.slice(i));
        pinned=tabs.filter(path=>pins.has(path));
        if (activePath && activePath!==session.fallback) session.activeKey='';
        activePath=session.pending.get(session.activeKey) || activePath;
      }
      if (!session || !currentHistory(session) || session.stale) return;
      const payload = {
        breakpoints: collectBreakpointsMap(),
        bpOptions: state.bpOptions,
        watches: state.watches
      };
      // Unknown is not an empty native history. A temporary home page and
      // unrelated watch/breakpoint changes must not become a local tab hit.
      if (session.native || session.hasLocalTabs || session.edited || pinned.length) {
        session.hasLocalTabs=true;
        const snapshot={tabs,pinned,activePath};
        Object.assign(payload,snapshot);
        queueWorkspaceTabs(session,snapshot);
      }
      storeWorkspaceState(session,JSON.stringify(payload));
    } catch (e) {}
  }

  function loadPersistedWorkspaceState(root) {
    if (!root) return null;
    try {
      const raw = global.localStorage?.getItem(storageKeyForWorkspace(root));
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function toMonacoRange(r) {
    const m = state.monaco;
    const s = (r && r.start) || { line: 0, character: 0 };
    const e = (r && r.end) || s;
    return new m.Range(
      Math.max(1, (s.line || 0) + 1),
      Math.max(1, (s.character || 0) + 1),
      Math.max(1, (e.line || 0) + 1),
      Math.max(1, (e.character || 0) + 1)
    );
  }

  function lspPosFromMonaco(model, position) {
    const tab = findTabByModel(model);
    if (!tab || outsideProject(tab.path)) return null;
    return {
      path: tab.path,
      line: Math.max(0, position.lineNumber - 1),
      character: Math.max(0, position.column - 1)
    };
  }

  function findTabByModel(model) {
    if (!model) return null;
    const u = model.uri ? model.uri.toString().toLowerCase() : "";
    for (let i = 0; i < state.tabs.length; i++) {
      const t = state.tabs[i];
      const tm = state.modelsByKey[pathKey(t.path)];
      if (tm && (tm === model || (tm.uri && tm.uri.toString().toLowerCase() === u))) {
        return t;
      }
    }
    return null;
  }

  function fullPathForRel(relOrAbs) {
    const norm = normPath(relOrAbs);
    if (!norm) return "";
    if (norm.startsWith("zan-builtin:/") || norm.startsWith("/") || /^[A-Za-z]:\//.test(norm)) return norm;
    const root = normPath(state.workspaceRoot || "").replace(/\/+$/, "");
    return root ? (root + "/" + norm) : norm;
  }

  function relPathFromAny(anyPath) {
    const norm = normPath(anyPath);
    const root = normPath(state.workspaceRoot || "").replace(/\/+$/, "");
    if (root && norm.toLowerCase().startsWith(root.toLowerCase() + "/")) {
      return norm.slice(root.length + 1);
    }
    return norm;
  }

  function modelUriForTab(tab) {
    const m = state.monaco;
    const fp = fullPathForRel(tab.fullPath || tab.path);
    return fp.startsWith("zan-builtin:/") ? m.Uri.parse(fp) : m.Uri.file(fp);
  }

  // Keep the buffer, index and language document alive independently of Monaco.
  // Map order is last use. Never sacrifice edits or undo history to meet the budget.
  const modelBudget=128, residentModels=new Map();
  let trimQueued=false, peekTabs=new WeakSet();
  function scheduleModelTrim() {
    if (residentModels.size<=modelBudget || trimQueued) return;
    trimQueued=true;
    // A navigation capture isn't in the history stack until activation returns.
    // Synchronous grouped edits must also finish before any model is detached.
    queueMicrotask(()=>{
      trimQueued=false;
      const active=state.editor?.getModel();
      for (const [model,tab] of residentModels) {
        if (residentModels.size<=modelBudget) break;
        const key=pathKey(tab.path);
        if (model===active || tab.path===state.activePath || model===relationsMod.getReferenceQuery()?.model ||
            tab.modelHolds || peekTabs.has(tab) || protectsEdit(tab) || tab.recoveryPoint || tab.agentReadPending ||
            tab.changeTimer!=null || tab.completion || agentWriting(tab.path) ||
            state.modelsByKey[key]!==model || model.isDisposed() || model.isAttachedToEditor() ||
            model.getVersionId()!==1 || model.canUndo() || model.canRedo()) continue;
        disposeEditorModel(model);
        delete state.modelsByKey[key];
      }
    });
  }

  function holdModels(tabs) {
    for (const tab of tabs) tab.modelHolds=(tab.modelHolds || 0)+1;
    return ()=>{
      if (!tabs) return;
      for (const tab of tabs) tab.modelHolds--;
      tabs=null;
      scheduleModelTrim();
    };
  }

  async function withModelHolds(tabs,action) {
    const release=holdModels(tabs);
    try { return await action(); }
    finally { release(); }
  }

  let editorInputIntentBound=false, inputIntent=null;
  function releaseInputIntent(intent,notify=true) {
    if (!intent || intent!==inputIntent) return;
    clearTimeout(intent.timer);
    inputIntent=intent.tab.editIntent=null;
    if (notify) syncEditorEdits();
  }

  function expireInputIntent(intent) {
    clearTimeout(intent.timer);
    // A microtask can precede the default edit. A live IME can run for
    // longer, so bound only its inactivity when the final event is lost.
    intent.timer=setTimeout(()=>releaseInputIntent(intent),intent.composing?30000:0);
  }

  function armEditorInputIntent(event,composing,deleteKey) {
    const {target,timeStamp}=event, editor=state.editor;
    if (switchingWorkspace || document.hidden || event.defaultPrevented || target!==document.activeElement ||
        !target?.matches?.('textarea.inputarea') || target.readOnly || target.disabled) return;
    const model=editor?.getModel(), tab=residentModels.get(model);
    if (!tab || pendingSave(tab) || tab.readOnly || tab.diskChanged || tab.saveUncertain || tab.recoveryBase ||
        pathKey(tab.path)!==pathKey(state.activePath) || state.modelsByKey[pathKey(tab.path)]!==model || model.isDisposed() ||
        !editor.hasTextFocus() || editor.getRawOptions().readOnly || document.hasFocus?.()===false ||
        !target.closest('#monacoEditorContainer') || target.closest('.monaco-editor')!==editor.getDomNode() ||
        target.closest('.find-widget,.replace-input,.rename-box,.peekview-widget,.suggest-widget')) return;
    // Only compositionstart may open an IME session. A late update after a
    // blur or switch must not acquire a lease for the next model.
    if (!composing && (event.isComposing || /Composition/.test(event.inputType || ''))) return;
    if (inputIntent && !composing) return;
    if (deleteKey) {
      // Monaco deletes on keydown without beforeinput. Check only cursor
      // geometry, including a selection or a line break at any cursor.
      if (!editor.getSelections()?.some(s=>!s.isEmpty() || (deleteKey==='Backspace'
        ? s.positionLineNumber>1 || s.positionColumn>1
        : s.positionLineNumber<model.getLineCount() || s.positionColumn<model.getLineMaxColumn(s.positionLineNumber)))) return;
      if (target.classList?.contains('ime-input') || tabDialogOpen() ||
          document.querySelector('[role="menu"]:not([hidden]), #openTabsMenu:not([hidden]), #editorMore:not([hidden]), '+
            '#monacoEditorContainer .suggest-widget.visible, #monacoEditorContainer .find-widget.visible')) return;
    }
    releaseInputIntent(inputIntent,false);
    const intent=inputIntent=tab.editIntent={tab,model,target,version:model.getVersionId(),composing,timeStamp};
    tab.diskCheck=null;
    syncEditorEdits();
    expireInputIntent(intent);
  }

  function bindEditorInputIntent() {
    if (editorInputIntentBound) return;
    if (global!==global.top || global.location.hostname!=='127.0.0.1' ||
        typeof global.chrome?.webview?.postMessage!=='function') return;
    editorInputIntentBound=true;
    document.addEventListener('keydown',e=>{
      if ((e.key!=='Backspace' && e.key!=='Delete') || e.repeat || e.keyCode===229 ||
          e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.getModifierState?.('AltGraph')) return;
      armEditorInputIntent(e,false,e.key);
    },true);
    document.addEventListener('compositionstart',e=>armEditorInputIntent(e,true),true);
    document.addEventListener('beforeinput',e=>armEditorInputIntent(e,false),true);
    const current=e=>inputIntent?.composing && inputIntent.target===e.target && !(e.timeStamp<inputIntent.timeStamp);
    document.addEventListener('compositionupdate',e=>{if (current(e)) expireInputIntent(inputIntent);},true);
    document.addEventListener('compositionend',e=>{if (current(e)) releaseInputIntent(inputIntent);},true);
    const cancel=()=>releaseInputIntent(inputIntent);
    document.addEventListener('focusout',e=>{if (inputIntent?.target===e.target) cancel();},true);
    document.addEventListener('visibilitychange',()=>{if (document.hidden) cancel();});
    global.addEventListener('blur',cancel);
    global.addEventListener('pagehide',cancel);
  }

  function getOrCreateModel(tab) {
    const m = state.monaco;
    if (!m || !tab) return null;
    const key = pathKey(tab.path);
    const existing=state.modelsByKey[key];
    if (existing && !existing.isDisposed()) {
      residentModels.delete(existing);
      residentModels.set(existing,tab);
      scheduleModelTrim();
      return existing;
    }
    if (existing) residentModels.delete(existing);
    const uri = modelUriForTab(tab);
    let model = m.editor.getModel(uri);
    const lang = langForFile(tab.path);
    if (!model) {
      model = m.editor.createModel(tab.content || "", lang, uri);
    } else {
      m.editor.setModelLanguage(model, lang);
      if (model.getValue() !== (tab.content || "")) {
        state.suppressModelSync = true;
        model.setValue(tab.content || "");
        state.suppressModelSync = false;
      }
    }
    model.onDidChangeContent((ev) => {
      if (state.suppressModelSync) return;
      const curTab = state.tabs.find(t => pathKey(t.path) === key);
      if (!curTab) return;
      // Undo can restore the exact original text while a tree read is pending.
      if (curTab.path===state.activePath) cancelPendingOpen();
      const wasDirty=curTab.dirty;
      curTab.content = model.getValue();
      const intent=curTab.editIntent;
      const intentChanged=intent?.model===model && model.getVersionId()!==intent.version;
      if (intentChanged) releaseInputIntent(intent,false);
      if (curTab.recoveryPoint) syncRecoveryBaseline(curTab,model,ev.isUndoing || ev.isRedoing);
      curTab.dirty = !!curTab.saveUncertain || curTab.diskChanged || curTab.content !== curTab.savedContent;
      if (wasDirty!==curTab.dirty || intentChanged) {
        if (!curTab.dirty) {
          // Undo can retire a reader before admission or while queued behind
          // another file. An earlier focus check can't verify that interval.
          const reader=editReaders.get(pathKey(relPathFromAny(curTab.path)));
          if (reader?.tab===curTab && (!reader.deadline || editQueue.has(reader))) {
            curTab.diskCheck=null;
            curTab.agentReadPending=true;
          }
        }
        syncEditorEdits();
      }
      recovery?.edited(curTab);
      changes?.edited(curTab.path);
      invalidateDiagnostics(curTab);
      if (/\.html?$/i.test(curTab.path)) indexTab(curTab);
      if (ev.isFlush) navigation.removeIf(p=>p.model===model);
      else navigation.edited(curTab.path,model,ev.changes);
      shiftBreakpointsOnModelChanges(curTab, ev.changes || []);
      renderTabs();
      updateStatusBar();
      scheduleLspChange(curTab);
    });
    previewModels.delete(model);
    model.updateOptions(tools.indent());
    global.ZanIntelliSense.bindModelPath(model,tab.path);
    state.modelsByKey[key] = model;
    residentModels.set(model,tab);
    // An Agent read can span the first activation of a restored tab. Capture
    // its initial version now, before even an edit followed by undo is possible.
    for (const plan of agentCommits.values()) {
      const entry=plan.entries.get(key);
      if (entry?.tab===tab && !entry.model) {
        entry.model=model;
        entry.version=model.getVersionId();
      }
    }
    scheduleModelTrim();
    navigation.bind(tab.path,model);
    tab.diagNotes=[];
    applyDiagnosticsToModel(tab.path);
    return model;
  }

  // Monaco resolves peek locations by URI. Keep temporary models separate from
  // open buffers so that preview cannot overwrite unsaved edits or create a tab.
  // The SDK is fixed for this process. Keep one snapshot across project switches.
  let sdkLoading, sdkViewer;
  async function loadSdkSources() {
    const status=el('editorStatusSdk');
    status.hidden=false;
    try {
      const {index,total}=await global.ZanPackages.readSourceIndex(rpcInvoke,global.ZanIntelliSense,'',()=>true,
        (offset,total)=>{status.textContent=`SDK ${offset}/${total}`});
      const stats=index.publish();
      status.textContent=stats.files===total ? `SDK ${stats.types} 类型` : `SDK ${stats.files}/${total} 文件`;
      status.title=`本机标准库 · ${stats.files} 个文件 · ${stats.types} 个公开类型 · ${stats.members} 个公开成员及构造函数。F12 查看源码，Alt+F12 预览`;
      status.dataset.files=stats.files;
    } catch (error) {
      status.textContent='SDK 基础提示';
      status.title=`${error.message}，使用内置提示`;
    }
  }

  let packageWatcher, lspPackageTimer, requestedLspPackages;
  function scheduleLspPackages() {
    clearTimeout(lspPackageTimer);
    const rootPath=state.workspaceRoot, watcher=packageWatcher;
    if (!watcher || !requestedLspPackages || !state.lspStatus.warmed) return;
    const packages=requestedLspPackages;
    const current=state.lspStatus.packages || [];
    if (current.length===packages.length && packages.every(name=>current.includes(name))) return;
    lspPackageTimer=setTimeout(async()=>{
      if (!state.lspStatus.warmed || state.indexing || watcher!==packageWatcher) return;
      const st=await rpcInvoke('wb_lsp_start',{rootPath,packages});
      if (watcher!==packageWatcher || pathKey(rootPath)!==pathKey(st?.workspaceRoot)) return;
      if (acceptLspStatus(st) && st.warming) startLspStatusPoll();
    },400);
  }
  function stopPackages() {
    clearTimeout(lspPackageTimer);
    requestedLspPackages=null;
    packageWatcher?.dispose();
    packageWatcher=null;
    const status=el('editorStatusPackages');
    if (!status) return;
    status.hidden=true;
    status.textContent='';
    status.title='';
  }
  function refreshPackages() {
    stopPackages();
    const status=el('editorStatusPackages');
    packageWatcher=global.ZanPackages.watch(rpcInvoke,global.ZanIntelliSense,state.workspaceRoot,({loaded,failures,wanted})=>{
      requestedLspPackages=[...wanted].sort();
      scheduleLspPackages();
      status.hidden=!wanted.size;
      status.textContent=loaded.size===wanted.size ? `依赖包 ${loaded.size}` : `依赖包 ${loaded.size}/${wanted.size}`;
      status.title=Array.from(wanted,name=>{
        const stats=loaded.get(name)?.stats;
        return name+' · '+(stats ? `${stats.files} 个文件 · ${stats.types} 个类型 · ${stats.members} 个成员` :
          failures.has(name) ? '读取不完整，可刷新文件树重试' : '正在加载');
      }).join('\n');
    });
    const watcher=packageWatcher;
    return watcher.start().catch(()=>{
      if (packageWatcher!==watcher) return;
      status.hidden=false;
      status.textContent='依赖包不可用';
      status.title='无法获取依赖包清单，可刷新文件树重试';
    });
  }

  function showSdkFile(file,line,column) {
    const dialog=el('sdkPreview'), m=state.monaco;
    const model=m.editor.getModel(modelUriForTab(file));
    if (!model) return false;
    el('sdkTitle').textContent=file.builtin ? file.path.split('/').pop().replace('.zan',' · 公开签名') : file.path.split('/').pop();
    el('sdkOrigin').textContent=(file.packageName || 'SDK')+' 只读';
    el('sdkLocation').textContent=(file.builtin ? 'BuiltinPrelude.zan · 签名视图，省略实现' : file.path)+'  ·  第 '+line+' 行';
    if (!dialog.open) dialog.showModal();
    sdkViewer ||= m.editor.create(el('sdkSource'),{
      model:null, readOnly:true,domReadOnly:true,automaticLayout:true,scrollBeyondLastLine:false,
      occurrencesHighlight:'off',selectionHighlight:false,
      fontFamily:state.editor.getOption(m.editor.EditorOption.fontFamily),fontSize:14,lineHeight:22,
      minimap:{enabled:false},codeLens:false,renderValidationDecorations:'off',stickyScroll:{enabled:false}
    });
    sdkViewer.setModel(model);
    sdkViewer.layout();
    const pos=model.validatePosition({lineNumber:line,column});
    const word=model.getWordAtPosition(pos);
    if (word) sdkViewer.setSelection(new m.Range(pos.lineNumber,word.startColumn,pos.lineNumber,word.endColumn));
    else sdkViewer.setPosition(pos);
    sdkViewer.revealPositionInCenter(pos);
    sdkViewer.focus();
    return true;
  }

  const previewModels = new Set();
  async function ensureModelsForPaths(paths, token) {
    const m = state.monaco, root = state.workspaceRoot;
    const unavailable = new Set();
    const unique = new Map(paths.filter(Boolean).map(p=>[pathKey(relPathFromAny(p)),p]));
    // Monaco looks up the returned URIs after the provider has resolved. Keep
    // the last peek group until another request or a tab switch takes over.
    if (token?.isCancellationRequested) return unavailable;
    peekTabs=new WeakSet();
    scheduleModelTrim();
    let opened;
    function openModel(key) {
      const model=state.modelsByKey[key];
      let tab=residentModels.get(model);
      if (!model && residentModels.size<state.tabs.length) {
        opened ||= new Map(state.tabs.map(t=>[pathKey(t.path),t]));
        tab=opened.get(key);
      }
      if (tab) peekTabs.add(tab);
      return model || getOrCreateModel(tab);
    }
    for (const [key,p] of unique) {
      if (root !== state.workspaceRoot || token?.isCancellationRequested) return unavailable;
      if (outsideProject(key)) { unavailable.add(key); continue; }
      if (openModel(key)) continue;
      const rel = relPathFromAny(p), uri = modelUriForTab({path:p});
      let content = global.ZanIntelliSense.sdkFile(fullPathForRel(p))?.source ?? global.ZanRelations.sourceOf(rel);
      if (content == null && p.startsWith('zan-builtin:/')) continue;
      if (content == null) {
        const rd = await rpcInvoke('wb_read_file', {path:rel});
        if (root !== state.workspaceRoot || token?.isCancellationRequested) return unavailable;
        opened=null;
        if (openModel(key)) continue;
        if (!rd?.ok) { unavailable.add(key); continue; }
        content = rd.content || '';
      }
      const model = m.editor.getModel(uri);
      if (!model) previewModels.add(m.editor.createModel(content,langForFile(rel),uri));
      else if (previewModels.has(model) && model.getValue() !== content) model.setValue(content);
    }
    return unavailable;
  }

  function breakpointSpecs(path, lines) {
    const opts = state.bpOptions[pathKey(path)] || {};
    return [...lines].sort((a,b)=>a-b).filter(n=>!opts[n]?.disabled)
      .map(line=>({line,condition:opts[line]?.condition || '',logMessage:opts[line]?.logMessage || ''}));
  }

  function debugBreakpointMap() {
    return Object.fromEntries(Object.entries(collectBreakpointsMap()).filter(([path])=>!outsideProject(path))
      .map(([path,lines])=>[path,breakpointSpecs(path,lines)]));
  }

  const editedDuringDebug = new Set();
  let compileEdits = null;
  const deferredBreakpoints = new Set();
  function breakpointInfo(path,line) {
    const key = pathKey(path), st = state.dapStatus;
    const {condition='',logMessage='',disabled=false} = state.bpOptions[key]?.[line] || {};
    const answers = st.breakpointResults || {};
    const result = answers[Object.keys(answers).find(p=>pathKey(p)===key)]?.find(r=>r.line===line && r.condition===condition && (r.logMessage||'')===logMessage);
    const frame = st.paused && st.frames?.[0];
    let text = '', kind = '';
    if (disabled) { text='已禁用'; kind='disabled'; }
    else if ((st.running || st.compiling) && (editedDuringDebug.has(key) || deferredBreakpoints.has(key))) text='需重新调试';
    else if (result && !result.verified) { text='未确认 · '+(result.message || '调试器拒绝'); kind='failed'; }
    else if (frame && pathKey(frame.path)===key && frame.line===line) text='当前暂停行';
    else if (st.running && result) text=result.live ? '调试器已确认' : '已受理';
    else if (st.running || st.compiling) text='待确认';
    if (result?.verified && result.resolvedLine && result.resolvedLine!==line && st.running && !disabled) text+=` → 第 ${result.resolvedLine} 行`;
    return {condition,logMessage,disabled,kind:kind || (logMessage?'logpoint':''),text};
  }

  function updateBreakpoints(path, lines, confirmed=false) {
    const key = pathKey(path);
    state.breakpointRawPaths[key] = path;
    state.breakpointsByPath[key] = lines;
    const options = state.bpOptions[key] || {};
    for (const n of Object.keys(options)) if (!lines.has(+n)) delete options[n];
    const st = state.dapStatus;
    if (confirmed) deferredBreakpoints.delete(key);
    else if (!outsideProject(path) && (st.running || st.compiling)) {
      if (!st.paused || st.compiling || editedDuringDebug.has(key)) {
        if (!deferredBreakpoints.has(key)) global.showToast?.('本文件的断点更改将在重新调试后生效');
        deferredBreakpoints.add(key);
      } else {
        deferredBreakpoints.delete(key);
        rpcInvoke('wb_dap_breakpoints',{path,lines:breakpointSpecs(path,lines)}).then(async res=>{
          if (!res || res.queued || res.ok===false || res.success===false || res.body?.breakpoints?.some(bp=>!bp.verified)) {
            global.showToast?.('断点更改未全部确认，请查看断点列表');
          }
          acceptDebugStatus(await rpcInvoke('wb_dap_status',{}));
        });
      }
    }
    updateEditorDecorations();
    updateStatusBar();
    persistWorkspaceState();
    if (state.bottomTab==='breakpoints') renderBreakpoints();
    refreshBreakpointSuggestions();
  }

  function toggleBreakpoint(line) {
    const tab = getActiveTab();
    if (!tab || !/\.zan$/i.test(tab.path) || !line || !requireProject(tab.path)) return;
    const lines = new Set(state.breakpointsByPath[pathKey(tab.path)]);
    if (!lines.delete(line)) lines.add(line);
    updateBreakpoints(tab.path,lines);
  }

  function renderBreakpoints() {
    const panel = el('editorBreakpointPanel');
    const files = Object.entries(collectBreakpointsMap()).sort(([a],[b])=>a.localeCompare(b));
    panel.innerHTML = files.length ? '<div class="bp-help">F9 切换断点　·　启动时“已受理”表示通过源码检查，实际暂停以调用栈为准</div>' :
      '<div class="drawer-empty">在 Zan 源码行按 F9 或单击行号左侧设置断点</div>';
    for (const [path,lines] of files) {
      const key = pathKey(path);
      const code = (state.modelsByKey[key]?.getValue() ?? global.ZanRelations.sourceOf(path))?.split(/\r?\n/);
      for (const line of lines) {
        const {condition,logMessage,disabled,kind,text} = breakpointInfo(path,line);
        const row = document.createElement('div');
        row.className = 'bp-row '+kind;
        const save = (condition,disabled,message=logMessage)=>{
          (state.bpOptions[key] ||= {})[line] = {condition,disabled,logMessage:message};
          updateBreakpoints(path,new Set(lines));
        };
        const link = document.createElement('button'), remove = document.createElement('button');
        link.textContent = `${path}:${line}　${code?.[line-1]?.trim() || ''}`;
        link.title = link.textContent;
        link.onclick = ()=>openFile(path,line,1);
        const status = document.createElement('span');
        status.className = 'bp-status';
        status.title = status.textContent = text;
        const enable = document.createElement('button');
        enable.textContent = disabled ? '启用' : '禁用';
        enable.onclick = ()=>save(condition,!disabled);
        const edit = document.createElement('button');
        edit.className = 'bp-edit';
        edit.textContent = condition ? '条件　'+condition : '条件…';
        edit.title = condition || '设置条件断点';
        const log = document.createElement('button');
        log.className='bp-log';
        log.textContent=logMessage ? '日志　'+logMessage : '日志…';
        log.title=logMessage || '命中时输出变量并自动继续，不修改源码';
        const editPoint = logging=>{
          const form = document.createElement('form');
          form.className = 'bp-form';
          form.innerHTML = '<label>条件为真时中断 <input class="font-mono" maxlength="512" placeholder="例如 quantity > 2，留空取消条件"></label><button>应用</button><button type="button">取消</button>';
          const label=form.querySelector('label');
          label.firstChild.textContent=`${path}:${line}　${logging ? '输出后继续' : '条件为真时中断'} `;
          const input = form.querySelector('input');
          if (logging) {
            input.placeholder='数量={quantity}，留空恢复普通断点';
            input.maxLength=256;
          }
          input.value = logging ? logMessage : condition;
          input.oninput = ()=>input.setCustomValidity('');
          form.onsubmit = e=>{
            e.preventDefault();
            const value=input.value.trim();
            if (!logging) return save(value,disabled);
            if (/[{}]/.test(value.replace(/\{[A-Za-z_]\w*\}/g,''))) {
              input.setCustomValidity('花括号内只能填写局部变量名，例如 {quantity}');
              input.reportValidity(); return;
            }
            save(condition,disabled,value);
          };
          form.lastElementChild.onclick = renderBreakpoints;
          input.onkeydown = e=>{if (e.key==='Escape') {e.stopPropagation();renderBreakpoints()}};
          row.replaceChildren(form); input.focus(); input.select();
        };
        edit.onclick=()=>editPoint(false);
        log.onclick=()=>editPoint(true);
        remove.textContent = '移除';
        remove.onclick = ()=>updateBreakpoints(path,new Set(lines.filter(n=>n!==line)));
        row.append(link,status,edit,log,enable,remove); panel.append(row);
      }
    }
  }

  function shiftBreakpointsOnModelChanges(tab, changes) {
    if (outsideProject(tab.path)) return;
    const key = pathKey(tab.path);
    if (compileEdits && /\.zan$/i.test(tab.path)) compileEdits.add(key);
    if ((state.dapStatus.running || state.dapStatus.compiling) && /\.zan$/i.test(tab.path) && !editedDuringDebug.has(key)) {
      editedDuringDebug.add(key);
      presentationChanged();
      debugMod.clearDebugContext();
      renderDebugPanel();
    }
    let lines = state.breakpointsByPath[key];
    if (!lines?.size) return;
    // Monaco reports all ranges in pre-edit coordinates. Apply bottom-up, including insertions at column one.
    for (const change of [...changes].sort((a,b)=>b.rangeOffset-a.rangeOffset)) {
      const {startLineNumber:start,startColumn,endLineNumber:end} = change.range;
      const delta = (change.text.match(/\n/g) || []).length - (end-start);
      if (!delta) continue;
      const next = new Set(), moved = {};
      for (const line of lines) {
        let n;
        if (line<start || (line===start && startColumn>1)) n=line;
        else if (line>=end) n=line+delta;
        else if (line===start && change.text.length) n=start;
        else continue;
        next.add(n);
        if (state.bpOptions[key]?.[line]) moved[n]=state.bpOptions[key][line];
      }
      state.bpOptions[key]=moved;
      lines = next;
    }
    if (lines!==state.breakpointsByPath[pathKey(tab.path)]) updateBreakpoints(tab.path,lines);
    else if (state.bottomTab==='breakpoints') renderBreakpoints();
  }

  const ZAN_BUILTIN_STRING_METHODS = new Set([
    "Contains", "IndexOf", "LastIndexOf", "Substring", "Trim", "TrimStart", "TrimEnd",
    "Split", "Replace", "StartsWith", "EndsWith", "ToLower", "ToUpper",
    "PadLeft", "PadRight", "Equals", "CompareTo", "Length", "ToCharArray"
  ]);
  const ZAN_FORM_INHERITED_METHODS = new Set([
    "Show", "Close", "Hide", "SetTitle", "SetSize", "Center", "Focus", "Refresh", "Invalidate"
  ]);
  const ZAN_KNOWN_STD_TYPES = {
    Console: "System", Convert: "System", Environment: "System", Math: "System", Exception: "System",
    Span: "System", Action: "System", Func: "System", StringBuilder: "System.Text", Encoding: "System.Text",
    List: "System.Collections.Generic", Dictionary: "System.Collections.Generic", HashSet: "System.Collections.Generic",
    Queue: "System.Collections.Generic", Stack: "System.Collections.Generic",
    File: "System.IO", Directory: "System.IO", Path: "System.IO",
    Thread: "System.Threading", Mutex: "System.Threading", CancellationToken: "System.Threading",
    Process: "System.Diagnostics", ProcessSpawn: "System.Diagnostics", Stopwatch: "System.Diagnostics",
    JsonValue: "Zan.Json", JsonParser: "Zan.Json",
    HttpClient: "Zan.Net", HttpServer: "Zan.Net", WebSocket: "Zan.Net",
    Form: "Zan.Gui", App: "Zan.Gui", Control: "Zan.Gui", Element: "Zan.Gui", StyleBox: "Zan.Gui",
    WebViewBox: "Zan.Gui.WebView", Html: "Zan.Gui.Markup", HtmlView: "Zan.Gui.Markup", Signal: "Zan.Gui",
    Button: "Zan.Gui", Label: "Zan.Gui", Input: "Zan.Gui", Card: "Zan.Gui", Tabs: "Zan.Gui", Switch: "Zan.Gui",
    DataGrid: "Zan.Gui.DataTable", ChartHost: "Zan.Gui.Charts", QrCode: "Zan.Gui.Barcode"
  };

  function isKnownLspFalsePositive(d, modelText) {
    if (!d || (d.source && d.source !== "zan-lsp" && d.source !== "zanc")) return false;
    const msg = String(d.message || "");
    const code = String(d.code || "");
    const text = String(modelText || "");
    // 1. zan-lsp 独立分析器未加载 System.Extensions.StringExtensions 导致的 string 方法误报
    if (code === "E2085" || msg.includes("'string' has no method")) {
      const m = msg.match(/'string' has no method '([A-Za-z0-9_]+)'/);
      if (m && ZAN_BUILTIN_STRING_METHODS.has(m[1])) return true;
    }
    // 2. 文件已正确 using 对应命名空间，但 zan-lsp 未走完外部包图导致的已知类型/基类误报
    const tm = msg.match(/(?:undefined base type|undefined type|undeclared identifier)\s+'([A-Za-z0-9_]+)'/);
    if (tm && ZAN_KNOWN_STD_TYPES[tm[1]]) {
      const needPrefix = ZAN_KNOWN_STD_TYPES[tm[1]];
      if (needPrefix === "System" && /\busing\s+System\b/.test(text)) return true;
      const re = new RegExp("\\busing\\s+" + needPrefix.replace(/\./g, "\\.") + "(?:\\.|\\s*;)");
      if (re.test(text)) return true;
    }
    // 3. [HtmlView("...")] AOT 自动生成的 partial 控件字段（zan-lsp 不执行 HtmlView 源生成）
    if ((code === "S0108" || msg.includes("has no member")) && /\[\s*HtmlView\s*\(/.test(text)) {
      return true;
    }
    // 4. Form 基类未在 zan-lsp 解析导致继承方法（Show/Close 等）报 S0114
    if ((code === "S0114" || msg.includes("no matching overload for")) && /\busing\s+Zan\.Gui\b/.test(text)) {
      const mm = msg.match(/no matching overload for '([A-Za-z0-9_]+)'/);
      if (mm && ZAN_FORM_INHERITED_METHODS.has(mm[1])) return true;
    }
    return false;
  }

  function getModelTextForPath(p) {
    const k = pathKey(p);
    const model = state.modelsByKey[k];
    if (model && !model.isDisposed()) return model.getValue() || "";
    const tab = state.tabs.find(t => pathKey(t.path) === k);
    return tab ? (tab.content || "") : "";
  }

  function getDiagsForPath(p,openTab) {
    const raw = state.diagnosticsByPath[pathKey(p)] || [];
    if(!state.lspStatus.warmed && !state.indexing && !raw.length){
      const tab=openTab || state.tabs.find(t=>pathKey(t.path)===pathKey(p));
      if(tab?.localNotes && tab.localNotes.source===tab.content && !projectResult?.groups.has(pathKey(p))) return tab.localNotes.items;
    }
    if (raw.length === 0) return raw;
    const text = getModelTextForPath(p);
    if (!text) return raw;
    return raw.filter(d => !isKnownLspFalsePositive(d, text));
  }

  function applyDiagnosticsToModel(relOrFullPath) {
    const m = state.monaco;
    if (!m) return;
    const rel = relPathFromAny(relOrFullPath);
    const k = pathKey(rel);
    const tab = state.tabs.find(t => pathKey(t.path) === k);
    const model = state.modelsByKey[k] || (tab ? m.editor.getModel(modelUriForTab(tab)) : null);
    if (!model || model.isDisposed()) return;

    const diags = getDiagsForPath(rel);
    const markers = diags.map(d => {
      const sev = d.severity === 1 ? m.MarkerSeverity.Error
        : (d.severity === 2 ? m.MarkerSeverity.Warning
        : (d.severity === 3 ? m.MarkerSeverity.Info : m.MarkerSeverity.Hint));
      const rng = toMonacoRange(d.range);
      return {
        severity: sev,
        startLineNumber: rng.startLineNumber,
        startColumn: rng.startColumn,
        endLineNumber: rng.endLineNumber,
        endColumn: rng.endColumn,
        message: d.message || "",
        code: d.code != null ? String(d.code) : undefined,
        source: d.source || "zan-lsp"
      };
    });
    m.editor.setModelMarkers(model, "zan-lsp", markers);
    // Inject display-only text. The source, selections and copy/paste stay unchanged.
    if (!tab) return;
    const seen = new Set(), notes = [];
    if (el('problemInline')?.checked) for (const d of diags) {
      const line = d.range.start.line + 1;
      if (d.severity !== 1 || seen.has(line) || line > model.getLineCount()) continue;
      seen.add(line);
      const column = model.getLineMaxColumn(line);
      const text = (d.summary || d.message || '').split(/\r?\n/)[0];
      notes.push({range:new m.Range(line, column, line, column), options:{
        showIfCollapsed:true, after:{content:'    ' + (text.length > 72 ? text.slice(0,69) + '…' : text),
          inlineClassName:'zan-inline-diagnostic', cursorStops:m.editor.InjectedTextCursorStops?.None}
      }});
    }
    tab.diagNotes = model.deltaDecorations(tab.diagNotes || [], notes);
  }

  function updateEditorDecorations() {
    const ed = state.editor;
    const m = state.monaco;
    if (!ed || !m || !ed.getModel()) return;
    const tab = getActiveTab();
    if (!tab) {
      state.decorations = ed.deltaDecorations(state.decorations, []);
      return;
    }
    const nextDecs = [];
    const bps = state.breakpointsByPath[pathKey(tab.path)] || new Set();
    bps.forEach(ln => {
      if (ln > 0 && ln <= ed.getModel().getLineCount()) {
        const info = breakpointInfo(tab.path,ln);
        nextDecs.push({
          range: new m.Range(ln, 1, ln, 1),
          options: {
            isWholeLine: false,
            glyphMarginClassName: `monaco-bp-glyph ${info.kind} ${info.condition?'conditional':''}`,
            glyphMarginHoverMessage: { value: [info.logMessage ? `日志点 (L${ln}) ${info.logMessage}` : `断点 (L${ln})`,info.text,info.condition && '条件　'+info.condition,'点击取消'].filter(Boolean).join(' · ') }
          }
        });
      }
    });
    const st = state.dapStatus;
    if (st.paused && !editedDuringDebug.has(pathKey(tab.path))) {
      for (const [idx,f] of (st.frames || []).entries()) {
        if (idx!==0 && f.id!==st.frameId) continue;
        if (pathKey(f.path)!==pathKey(tab.path) || f.line<1 || f.line>ed.getModel().getLineCount()) continue;
        if (idx && f.line===st.frames[0].line && pathKey(f.path)===pathKey(st.frames[0].path)) continue;
        nextDecs.push({range:new m.Range(f.line,1,f.line,1),options:{
          isWholeLine:true,
          className:idx ? 'monaco-dbg-caller' : 'monaco-dbg-line',
          glyphMarginClassName:idx ? 'monaco-dbg-glyph caller' : 'monaco-dbg-glyph',
          glyphMarginHoverMessage:{value:idx ? '正在查看调用者' : '程序实际暂停行'}
        }});
      }
    }
    state.decorations = ed.deltaDecorations(state.decorations, nextDecs);
  }

  // Reuse the indexed declaration ranges. Cursor movement only changes the
  // selection, except when entering a different type or a new snapshot.
  let navOutline = null, navType = null;
  function enclosingDeclaration(items, offset, isType = false) {
    let lo = 0, hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((isType ? items[mid].type : items[mid]).begin <= offset) lo = mid + 1;
      else hi = mid;
    }
    if (!lo) return -1;
    return offset < (isType ? items[lo-1].type : items[lo-1]).end ? lo - 1 : -1;
  }

  function syncNavigation() {
    const bar = el('zanNavigation'), tab = getActiveTab(), model = state.editor?.getModel();
    if (!bar) return;
    const file = tab && model?.getLanguageId() === 'zan' && model === state.modelsByKey[pathKey(tab.path)]
      ? global.ZanRelations.outline(tab.path) : null;
    if (bar.hidden !== !file?.types.length) bar.hidden = !file?.types.length;
    if (bar.hidden) { navOutline = navType = null; return; }
    const types = el('zanTypeSelect'), members = el('zanMemberSelect');
    const offset = model.getOffsetAt(state.editor.getPosition());
    const ti = enclosingDeclaration(file.types, offset, true);
    const current = file.types[Math.max(0, ti)];
    if (navOutline !== file) {
      navOutline = file;
      types.replaceChildren(new Option('转到类型', ''), ...file.types.map(({type}, i) => {
        const args = type.parameters.length ? '<' + type.parameters.join(', ') + '>' : '';
        return new Option(`${type.kind} ${file.namespace ? file.namespace + '.' : ''}${type.name}${args}`, i);
      }));
      const hasMembers = file.types.some(t => t.members.length);
      el('zanPrevMember').disabled = el('zanNextMember').disabled = !hasMembers;
    }
    if (navType !== current) {
      navType = current;
      members.replaceChildren(new Option(current.members.length ? '转到成员' : '无成员', ''), ...current.members.map((m,i) => {
        return new Option(global.ZanRelations.memberLabel(m), i);
      }));
      members.disabled = !current.members.length;
    }
    const mi = enclosingDeclaration(current.members, offset);
    if (types.selectedIndex !== ti + 1) types.selectedIndex = ti + 1;
    if (members.selectedIndex !== mi + 1) members.selectedIndex = mi + 1;
    if (types.title !== types.options[ti+1].text) types.title = types.options[ti+1].text;
    if (members.title !== members.options[mi+1].text) members.title = members.options[mi+1].text;
  }

  function navigateDeclaration(target, direction = 0) {
    const tab = getActiveTab(), model = state.editor.getModel();
    if (!tab || model?.getLanguageId() !== 'zan') return;
    if (global.ZanRelations.sourceOf(tab.path) !== tab.content) indexTab(tab);
    syncNavigation();
    if (!navOutline) return;
    const all = navOutline.types.flatMap(t => t.members);
    if (direction) {
      const offset = model.getOffsetAt(state.editor.getPosition());
      const active = enclosingDeclaration(all, offset);
      if (!all.length) return;
      if (active >= 0) target = all[(active + direction + all.length) % all.length];
      else target = direction > 0 ? all.find(m => m.offset > offset) || all[0] : all.findLast(m => m.offset < offset) || all.at(-1);
    } else if (!all.includes(target) && !navOutline.types.some(t => t.type === target)) return;
    const previous=navigation.capture();
    jumpToCursor(target.line, target.column);
    navigation.commit(previous);
  }

  // Monaco cancels the word-highlighting timer on setModel and when disposing
  // the attached model. Observe only that timer and leave other errors visible.
  function observeHighlightCancellation() {
    const pending=state.editor?.getContribution('editor.contrib.wordHighlighter')?.wordHighlighter?.runDelayer?.completionPromise;
    pending?.catch(error=>{if (error?.name!=='Canceled') throw error;});
  }

  function saveTabViewState() {
    const view=state.editor.saveViewState();
    // On a tab switch or rename, setModel schedules fresh highlights. Restoring
    // the previous model's highlighter would cancel that pending cursor task.
    delete view?.contributionsState?.['editor.contrib.wordHighlighter'];
    return view;
  }

  function disposeEditorModel(model) {
    if (model && inputIntent?.model===model) releaseInputIntent(inputIntent,false);
    residentModels.delete(model);
    if (!model || model.isDisposed()) return;
    navigation.detach(model);
    if (state.editor?.getModel()===model) observeHighlightCancellation();
    model.dispose();
  }

  const markdown=global.ZanMarkdown.create({el,editor:()=>state.editor,openFile,rpcInvoke,
    root:()=>state.workspaceRoot,files:()=>state.quickOpenFiles,saveActiveFile,closeTab});

  function renderEditorSurface() {
    const tab = getActiveTab();
    const emptyState = el("editorEmptyState");
    const surfaceWrap = el("editorSurfaceWrap");
    markdown.activate(tab);
    if (!tab) {
      if (emptyState) emptyState.style.display = "flex";
      if (surfaceWrap) surfaceWrap.style.display = "none";
      syncNavigation();
      updateStatusBar();
      return;
    }
    if (emptyState) emptyState.style.display = "none";
    if (surfaceWrap) surfaceWrap.style.display = "flex";
    if (state.editor && state.monaco) {
      const model = getOrCreateModel(tab);
      if (model && state.editor.getModel() !== model) {
        state.editor.trigger("zan", "hideSuggestWidget", {});
        observeHighlightCancellation();
        state.editor.setModel(model);
        if (tab.viewState) {
          try { state.editor.restoreViewState(tab.viewState); } catch (e) {}
        }
      }
      syncNavigation();
      state.editor.layout();
      updateEditorDecorations();
    }
    updateStatusBar();
  }

  let tabActions, openTabs, refreshOpenFiles, focusOpenFile, recovery;
  const openTabsShortcut='Ctrl+Alt+T';
  let followActiveTab=true, lastTabMarkup='';
  function tabInView(bar,active) {
    const tab=active.getBoundingClientRect(), box=bar.getBoundingClientRect();
    const left=box.left+bar.clientLeft, top=box.top+bar.clientTop;
    return tab.left>=left-1 && tab.right<=left+bar.clientWidth+1 &&
      tab.top>=top-1 && tab.bottom<=top+bar.clientHeight+1;
  }

  function revealActiveTab(layoutOnly=false) {
    const bar=el('editorTabsBar');
    const active=bar?.querySelector('.editor-tab.active');
    if (layoutOnly) {
      if (!active || !followActiveTab || el('tabMenu')?.hidden===false) return;
      if (bar.contains(document.activeElement) && !active.contains(document.activeElement)) return;
      // Avoid snapping an already visible second row to the top on diagnostics.
      if (tabInView(bar,active)) return;
    } else {
      followActiveTab=true;
    }
    active?.scrollIntoView({inline:'nearest',block:'nearest',container:'nearest'});
    if (!layoutOnly) global.ZanFileTree?.track(state.activePath);
  }

  function watchTabLayout(bar) {
    // A user can scroll away to inspect or right-click a background tab.
    // Only keep following on reflow if the active title was still in view.
    let width, height;
    bar.addEventListener('scroll',()=>{
      const active=bar.querySelector('.editor-tab.active');
      // A layout change can clamp the old scroll offset before ResizeObserver.
      if (!active || !width || width!==bar.clientWidth || height!==bar.clientHeight) return;
      followActiveTab=tabInView(bar,active);
    },{passive:true});
    new ResizeObserver(()=>{
      width=bar.clientWidth;
      height=bar.clientHeight;
      if (width) {
        revealActiveTab(true);
        openTabs?.position();
      } else openTabs?.hide();
    }).observe(bar);
  }

  // Compare whole directory segments within each set of equal file names.
  // Use the complete open set even when a search hides one of the duplicates.
  function tabDirectoryHints() {
    const groups=new Map(), hints=new Map(), sidebarDirs=new Map(), splits=new Map();
    for (const tab of state.tabs) {
      const name=tab.name.toLowerCase();
      if (!groups.has(name)) groups.set(name,[]);
      groups.get(name).push(tab);
    }
    for (const group of groups.values()) {
      if (group.length<2) continue;
      const counts=new Map(), paths=new Map();
      for (const tab of group) {
        const dirs=normPath(tab.path).split('/').slice(0,-1);
        paths.set(tab,dirs);
        for (let i=dirs.length-1;i>=0;i--) {
          const suffix=dirs.slice(i).join('/').toLowerCase();
          counts.set(suffix,(counts.get(suffix)||0)+1);
        }
      }
      for (const [tab,dirs] of paths) {
        let i=dirs.length-1;
        while (i>0 && counts.get(dirs.slice(i).join('/').toLowerCase())>1) i--;
        hints.set(tab,dirs.slice(i).join('/') || '.');
        // The sidebar can wrap whole segments. Only compact the strip and popup.
        sidebarDirs.set(tab,hints.get(tab));
      }
      shortenTabHints(group,hints);
    }
    // Only split names with a long shared prefix. Short titles and isolated
    // long names keep their original layout. No font or DOM reads on edits.
    const long=text=>text.replace(/[^\x00-\x7f]/gu,'xx').length>=16;
    const names=[];
    for (const [key,tabs] of groups) if (long(key)) names.push({key,tabs});
    for (const {tabs,diff} of tabDifferences(names)) {
      const chars=Array.from(tabs[0].name);
      if (!long(chars.slice(0,diff).join(''))) continue;
      const start=Math.min(diff,chars.length-1);
      const cut=start-Number(/[._-]/.test(chars[start-1]));
      for (const tab of tabs) splits.set(tab,chars.slice(0,cut).join('').length);
    }
    return {dirs:hints,sidebarDirs,splits};
  }

  function tabNameMarkup(tab,hints,cls) {
    const cut=hints.splits.get(tab), name=escapeHtml(tab.name);
    if (!cut) return `<span class="${cls}">${name}</span>`;
    // Flex children otherwise insert a space in the accessible file name.
    return `<span class="${cls}" role="group" aria-label="${name}"><span class="tab-name-start" aria-hidden="true">${escapeHtml(tab.name.slice(0,cut))}</span><span class="tab-name-end" aria-hidden="true">${escapeHtml(tab.name.slice(cut))}</span></span>`;
  }

  // Only the two sorted neighbors can share the longest prefix with a label.
  function tabDifferences(items) {
    items.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    let previous=[];
    for (const [i,item] of items.entries()) {
      const chars=Array.from(item.key);
      let n=0;
      while (n<chars.length && chars[n]===previous[n]) n++;
      if (i) items[i-1].diff=Math.max(items[i-1].diff,n);
      item.diff=n;
      previous=chars;
    }
    return items;
  }

  function shortenTabHints(group,hints) {
    const long=text=>text.replace(/[^\x00-\x7f]/gu,'xx').length>12;
    if (!group.some(t=>long(hints.get(t)))) return;
    const sorted=tabDifferences(group.map(tab=>({tab,text:hints.get(tab),key:hints.get(tab).toLowerCase()})));
    const used=new Set(sorted.map(item=>item.key)), candidates=new Map();
    for (const item of sorted) {
      const {text,diff}=item;
      if (!long(text)) continue;
      const chars=Array.from(text);
      const size=/[^\x00-\x7f]/u.test(text)?5:10;
      const start=Math.max(0,Math.min(diff,chars.length-size));
      const slash=chars.indexOf('/',diff+1);
      const end=slash<0?start+size:Math.min(start+size,slash+1);
      const short=(start?'…':'')+chars.slice(start,end).join('')+(end<chars.length?'…':'');
      item.short=short;
      const key=short.toLowerCase();
      if (!candidates.has(key)) candidates.set(key,[]);
      candidates.get(key).push(item);
    }
    // Several branches can all abbreviate to “…east/…”. Keep the branch
    // difference as well, instead of letting CSS hide the shared suffix.
    for (const [key,items] of candidates) {
      const collision=items.length>1 || used.has(key);
      if (collision) tabDifferences(items);
      for (const {tab,text,short,diff} of items) {
        const prefix=collision?Array.from(text).slice(diff,diff+2).join(''):'';
        const label=prefix+short;
        if (used.has(label.toLowerCase())) continue;
        used.add(label.toLowerCase());
        hints.set(tab,label);
      }
    }
  }

  function tabDiagnostics(tab) {
    const diags=getDiagsForPath(tab.path,tab);
    const errors=diags.filter(d=>(d.severity || 1)===1).length;
    if (errors) return `<span class="tab-diag-err" aria-label="${errors} 个错误">${errors}</span>`;
    return diags.length ? `<span class="tab-diag-warn" aria-label="${diags.length} 个警告">${diags.length}</span>` : '';
  }

  function tabDialogOpen() {
    return document.querySelector('dialog[open]') || el('quickOpenModal')?.getClientRects().length ||
      [...document.querySelectorAll('.modal-backdrop')].some(node=>node.getClientRects().length);
  }

  function focusedTitlePath() {
    const node=document.activeElement;
    return node?.matches('#editorTabsBar > .editor-tab') ? node.dataset.path : null;
  }

  function activateFromTabBar(path) {
    const titlePath=focusedTitlePath();
    const tab=getActiveTab(), model=state.modelsByKey[pathKey(path)];
    if (tab?.path===path && model && residentModels.get(model)===tab && !model.isDisposed() && state.editor?.getModel()===model &&
        !switchingWorkspace && !tabRestore?.running) {
      // A title click on the displayed buffer is a focus request. It still
      // supersedes a delayed open and can confirm a restored fallback.
      const remember=tabRestore && (!tabRestore.edited || tabRestore.activeKey);
      markTabChoice();
      revealActiveTab();
      markdown.focus();
      if (remember) persistWorkspaceState();

      const reader=editReaders.get(pathKey(relPathFromAny(path)));
      const pending=reader?.tab===tab && (!reader.deadline || editQueue.has(reader) || reader.timer!=null);
      if (!tab.diskCheck?.reading && !(reader?.tab===tab && reader.checking) && (pending || tab.agentReadPending ||
          tab.diskCheck?.retry || tab.diskChanged || tab.saveUncertain || tab.recoveryBase))
        checkTabExternalChange(tab,true).catch(error=>showDiskWarning(error));
      if (/\.zan$/i.test(path) && canSync(tab) && (!tab.sync || tab.sync.closed || tab.diagUnavailable))
        syncLspOpen(tab,true);
    } else {
      const previous=navigation.capture();
      activateTab(path);
      navigation.commit(previous);
    }

    // In a hidden WebView Monaco's first focus() can just clear stale text
    // focus. Only correct a stranded title, even if renderTabs rebuilt it.
    if (!titlePath || focusedTitlePath()!==titlePath) return;
    const editor=state.editor, view=el('editorPanes')?.dataset.view;
    if (!editor || getActiveTab()?.path!==path || view==='preview' || view==='note' ||
        el('tabMenu')?.hidden===false || el('openTabsMenu')?.hidden===false || tabDialogOpen()) return;
    const current=state.modelsByKey[pathKey(path)], root=editor.getDomNode();
    if (current && !current.isDisposed() && editor.getModel()===current &&
        root && !root.contains(document.activeElement) && root.getClientRects().length) editor.focus();
  }

  function bindOpenTabs() {
    // Keep the search field outside the rebuilt strip. A searchable listbox
    // keeps focus in the input, unlike the tab's context menu.
    const toggle=el('btnOpenTabs'), count=el('openTabsCount'), menu=el('openTabsMenu');
    if (!toggle || !count || !menu) return;
    toggle.setAttribute('aria-keyshortcuts','Control+Alt+T');
    menu.innerHTML=`
      <div class="quick-open-input-wrap">
        <input id="openTabsSearch" class="quick-open-input" placeholder="搜索文件名或路径" aria-label="搜索打开的文件"
          role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="openTabsList" autocomplete="off" spellcheck="false">
        <button type="button" id="openTabsSidebar" aria-controls="openFilesList" title="显示已打开文件，保留侧栏自己的筛选">在侧栏显示</button>
      </div>
      <div id="openTabsList" class="quick-open-list" role="listbox" aria-label="打开的文件"></div>
      <div id="openTabsPath" class="editor-tabs-path" role="status"></div>`;
    const input=el('openTabsSearch'), list=el('openTabsList'), detail=el('openTabsPath'), sidebar=el('openTabsSidebar');
    let matches=[], selected=null, origin, commandOrigin;
    const native=global===global.top && global.location.hostname==='127.0.0.1' &&
      typeof global.chrome?.webview?.postMessage==='function';
    let recent=[], recentRoot, recentRevision, cycle=null, composing=false;
    // The command hub focuses Monaco between closing its dialog and running
    // a command. Capture the previous control before showModal moves focus.
    const hub=el('ideHub'), bar=el('editorTabsBar');
    function captureOrigin(control) {
      const row=control?.closest('.editor-tab');
      return row?{tab:state.tabs.find(t=>t.path===row.dataset.path)}:{control};
    }
    hub?.addEventListener('beforetoggle',e=>{
      if (e.newState==='open') commandOrigin=captureOrigin(document.activeElement);
    });
    hub?.addEventListener('close',()=>{commandOrigin=null;});
    function hide(restore=false) {
      if (cycle) {
        cycle=null;
        delete menu.dataset.mode;
        input.parentElement.style.display='';
      }
      if (menu.hidden) return;
      menu.hidden=true;
      toggle.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
      input.value=detail.textContent='';
      list.replaceChildren();
      matches=[];
      selected=null;
      const target=origin?.tab && state.tabs.includes(origin.tab)
        ? [...bar.children].find(row=>row.dataset.path===origin.tab.path) : origin?.control;
      origin=null;
      if (!restore) return;
      if (target!==document.body && target?.isConnected && target.getClientRects().length && !target.disabled) {
        if (target.parentElement?.id==='openFilesList') focusOpenFile?.(target,true);
        else target.focus({preventScroll:true});
      } else markdown.focus();
    }
    function highlight(tab,reveal=true) {
      const prior=list.querySelector('[aria-selected="true"]');
      prior?.classList.remove('active');
      prior?.setAttribute('aria-selected','false');
      selected=tab;
      const path=tab ? tab.fullPath || tab.path : '没有匹配的文件';
      if (detail.textContent!==path) {
        detail.textContent=path;
        detail.scrollTop=0;
      }
      if (!tab) return input.removeAttribute('aria-activedescendant');
      const row=list.children[matches.indexOf(tab)];
      row.classList.add('active');
      row.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',row.id);
      if (reveal) row.scrollIntoView({block:'nearest',inline:'nearest',container:'nearest'});
    }
    function filter(hints=tabDirectoryHints(),refresh=false) {
      const query=pathKey(input.value.trim()), active=getActiveTab();
      const scroll=refresh ? list.scrollTop : 0;
      matches=cycle?.order ?? state.tabs.filter(t=>matchesTabPath(t,query));
      list.innerHTML=matches.map((t,i)=>{
        const dir=hints.dirs.get(t);
        const status=tabSaveStatus(t);
        return `<div class="quick-open-item editor-tabs-option" id="openTabOption${i}" role="option" aria-selected="false"
            aria-current="${t===active?'page':'false'}" data-path="${escapeHtml(t.path)}" title="${escapeHtml(t.fullPath || t.path)}">
          ${t===active?'<span aria-label="当前文件">✓</span>':''}
          ${t.pinned?'<span class="tab-pin" data-wb-icon="pinned" aria-label="已固定" title="已固定"></span>':''}
          ${tabNameMarkup(t,hints,'quick-open-name')}
          ${dir?`<small class="editor-tab-dir">${escapeHtml(dir)}</small>`:''}
          ${status?`<span class="editor-tabs-status">${status}</span>`:''}${tabDiagnostics(t)}
        </div>`;
      }).join('');
      const keep=matches.includes(selected);
      highlight(keep?selected:matches.includes(active)?active:matches[0],!refresh || !keep);
      if (refresh && keep) list.scrollTop=scroll;
    }
    // Only a real activation promotes a tab. Pinning and background restores
    // can reorder the strip, and a reopened path is a different tab object.
    function rememberActive() {
      if (recentRevision!==workspaceRevision || recentRoot!==state.workspaceRoot) {
        recentRevision=workspaceRevision;
        recentRoot=state.workspaceRoot;
        recent=[];
        if (cycle) hide();
      }
      const active=getActiveTab(), live=new Set(state.tabs);
      recent=recent.filter(tab=>tab!==active && live.has(tab));
      if (active) recent.unshift(active);
      if (cycle) {
        if (cycle.source!==active || !live.has(selected) || switchingWorkspace) hide();
        else cycle.order=cycle.order.filter(tab=>live.has(tab));
      }
      return active;
    }
    function update(hints) {
      if (native) rememberActive();
      const size=state.tabs.length;
      toggle.disabled=!size;
      if (count.textContent!==String(size)) {
        count.textContent=String(size);
        toggle.title=`所有打开的文件 (${size}) · ${openTabsShortcut}`;
        toggle.setAttribute('aria-description',`共 ${size} 个文件`);
      }
      if (!size) hide();
      else if (!menu.hidden) filter(hints,true);
    }
    function position() {
      if (menu.hidden) return;
      const rect=toggle.getBoundingClientRect();
      const width=menu.offsetWidth;
      menu.style.left=Math.max(6,Math.min(rect.right-width,innerWidth-width-6))+'px';
      menu.style.top=(rect.bottom+4)+'px';
      menu.style.maxHeight=Math.min(440,Math.max(60,innerHeight-rect.bottom-10))+'px';
    }
    function revealMenu() {
      toggle.setAttribute('aria-expanded','true');
      menu.hidden=false;
      position();
      filter();
    }
    function show(from={control:toggle}) {
      if (toggle.disabled || !menu.hidden || !toggle.getClientRects().length || tabDialogOpen()) return false;
      origin=from;
      revealMenu();
      input.focus({preventScroll:true});
      return true;
    }
    function sameFocus(target) {
      // A strip redraw can replace the focused title with its new node.
      return cycle.focus.control===target || (cycle.focus.tab && cycle.focus.tab===captureOrigin(target).tab);
    }
    function canCycle(e) {
      if (composing || e.isComposing || e.keyCode===229 || e.defaultPrevented || e.altKey || e.metaKey ||
          e.getModifierState?.('AltGraph') || switchingWorkspace || !state.workspaceRoot ||
          !toggle.getClientRects().length || tabDialogOpen() ||
          document.querySelector('[role="menu"]:not([hidden]), #editorMore:not([hidden]), '+
            '#monacoEditorContainer .suggest-widget.visible, #monacoEditorContainer .find-widget.visible')) return false;
      const target=document.activeElement;
      // Keyup can follow a blur without focusin, or an object replacement
      // whose strip markup was identical, so check again before committing.
      if (cycle && (!sameFocus(target) || recentRevision!==workspaceRevision || recentRoot!==state.workspaceRoot ||
          cycle.source!==getActiveTab() || !state.tabs.includes(selected))) return false;
      if (target===document.body) return true;
      if (!target?.closest('#editorWorkbenchStage, #projectFilesList, #openFilesList')) return false;
      if (target.matches('textarea.inputarea') && target.closest('#monacoEditorContainer')) return true;
      return !target.isContentEditable && !target.closest('input, textarea, select, [role="textbox"]');
    }
    function cycleKey(e) {
      if (!cycle && (e.key!=='Tab' || !e.ctrlKey || e.repeat || !menu.hidden)) return;
      if (cycle && (e.key==='Shift' || (e.key==='Control' && e.repeat))) return;
      if (!canCycle(e)) {
        if (cycle) hide();
        return;
      }
      if (cycle && e.key==='Escape') hide();
      else if (e.key==='Tab' && e.ctrlKey) {
        if (!cycle) {
          const source=rememberActive();
          if (!source || state.tabs.length<2) return;
          // Keep focus and selections in the editor. Unvisited tabs follow
          // the visited ones in strip order until the next gesture.
          const order=[...new Set([...recent,...state.tabs])];
          cycle={source,order,focus:captureOrigin(document.activeElement)};
          selected=e.shiftKey?order.at(-1):order[1];
          menu.dataset.mode='recent';
          input.parentElement.style.display='none';
          revealMenu();
        } else {
          const n=matches.length;
          highlight(matches[(matches.indexOf(selected)+(e.shiftKey?-1:1)+n)%n]);
        }
      } else {
        hide();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    }
    if (native) {
      const cancel=()=>{if (cycle) hide();};
      document.addEventListener('keydown',cycleKey,true);
      document.addEventListener('keyup',e=>{
        if (!cycle || e.key!=='Control' || e.ctrlKey) return;
        if (canCycle(e) && selected!==cycle.source) choose(selected);
        else hide();
      },true);
      document.addEventListener('compositionstart',()=>{composing=true;cancel();},true);
      document.addEventListener('compositionend',()=>{composing=false;},true);
      document.addEventListener('beforeinput',cancel,true);
      document.addEventListener('visibilitychange',()=>{if (document.hidden) cancel();});
      global.addEventListener('pagehide',cancel);
    }
    document.addEventListener('keydown',e=>{
      // Ctrl+Alt+Down belongs to Monaco. A physical KeyT can also produce
      // another character on AltGr layouts or be handled by an IME.
      if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey || e.repeat || e.defaultPrevented ||
          e.isComposing || e.keyCode===229 || e.getModifierState?.('AltGraph') ||
          (e.key!=='t' && e.key!=='T') || (e.code && e.code!=='KeyT')) return;
      const target=e.target;
      if (target!==document.body && !target.closest?.('#editorWorkbenchStage, #projectFilesList, #openFilesList')) return;
      if ((target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]')) &&
          !(target.closest('#monacoEditorContainer') && state.editor?.hasTextFocus())) return;
      if (!show(captureOrigin(target))) return;
      e.preventDefault();
      e.stopPropagation();
    },true);
    function choose(tab) {
      if (!tab || !state.tabs.includes(tab)) return;
      hide();
      activateFromTabBar(tab.path);
    }
    toggle.onclick=()=>menu.hidden?show():hide();
    toggle.onkeydown=e=>{
      if (e.key==='ArrowDown' && !e.isComposing && e.keyCode!==229 && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();show();
      }
    };
    // The search header is already hidden during Ctrl+Tab. Showing the
    // sidebar must not activate the highlighted search result.
    sidebar?.addEventListener('click',()=>{
      if (menu.hidden || cycle || switchingWorkspace || tabDialogOpen() || !global.ZanFileTree?.showOpenFiles) return;
      const query=input.value, focused=document.activeElement, tab=getActiveTab();
      const stillHere=()=>document.activeElement===focused && getActiveTab()===tab &&
        !switchingWorkspace && !tabDialogOpen();
      if (document.body.classList.contains('zan-focus')) commandHub?.focusMode();
      global.ZanFileTree.showOpenFiles(query);
      // A panel switch may already have moved focus. Never undo that choice.
      if (menu.hidden || !menu.contains(focused) || !stillHere()) return hide();
      if (origin?.control===toggle) origin=null; // Same fallback as a now-hidden tree.
      hide(true);
      // A hidden WebView's first focus() can just clear Monaco's stale text focus.
      if (stillHere()) markdown.focus();
    });
    sidebar?.addEventListener('keydown',e=>{
      if (e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key==='Escape') hide(true);
      else if (e.key==='Tab' && !e.shiftKey) {hide();toggle.focus({preventScroll:true});return;}
      else return;
      e.preventDefault();e.stopPropagation();
    });
    input.oninput=()=>filter();
    input.onkeydown=e=>{
      if (e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key==='Tab') {
        if (!e.shiftKey && sidebar) return;
        hide();toggle.focus({preventScroll:true});return;
      }
      if (e.shiftKey) return;
      if (e.key==='Escape') hide(true);
      else if (e.key==='Enter') choose(selected);
      else if (!input.value && (e.key==='Home' || e.key==='End')) highlight(e.key==='Home'?matches[0]:matches.at(-1));
      else if (e.key==='ArrowDown' || e.key==='ArrowUp') {
        const n=matches.length;
        if (n) highlight(matches[(matches.indexOf(selected)+(e.key==='ArrowDown'?1:-1)+n)%n]);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    list.onmousedown=e=>{if (e.target.closest('[role="option"]')) e.preventDefault();};
    list.onclick=e=>{
      if (cycle) return;
      const row=e.target.closest('[role="option"]');
      if (row) choose(matches.find(t=>t.path===row.dataset.path));
    };
    for (const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
      if (cycle) {
        if (event==='focusin' && sameFocus(e.target)) return;
        return hide();
      }
      if (!menu.hidden && !menu.contains(e.target) && !toggle.contains(e.target)) hide();
    },true);
    global.addEventListener('blur',()=>{composing=false;hide();});
    global.addEventListener('resize',position);
    update();
    return {update,hide,position,fromCommand:()=>show(commandOrigin || captureOrigin(document.activeElement))};
  }

  function matchesTabPath(tab,query) {
    return !query || pathKey(tab.path).includes(query) || pathKey(tab.fullPath).includes(query);
  }

  function tabSaveStatus(tab) {
    return tab.saving?'正在保存':tab.saveUncertain?'保存待确认':tab.dirty?'未保存':'';
  }

  // The sidebar owns its query. Keep rows keyed by the actual tabs, including
  // filtered ones, only while the open-files view is mounted.
  function mountOpenFiles(list,initialQuery) {
    const rows=new Map(), empty=document.createElement('div');
    empty.className='drawer-empty';
    empty.setAttribute('role','status');
    list.append(empty);
    const visible=[];
    let query=pathKey(initialQuery.trim()), current, stop;
    function setStop(row) {
      if (stop===row) return;
      if (stop) stop.tabIndex=-1;
      stop=row;
      if (stop) stop.tabIndex=0;
    }
    function focusRow(row,preventScroll=false) {
      if (switchingWorkspace || list.hidden || row.hidden || row.parentElement!==list) return false;
      if (document.activeElement!==row) row.focus({preventScroll});
      // A background WebView2 can change activeElement without firing focus.
      // Dialog close can also have restored this row already.
      if (document.activeElement!==row) return false;
      setStop(row);
      return true;
    }
    function filter() {
      visible.length=0;
      for (const tab of state.tabs) {
        const row=rows.get(tab)?.row;
        if (!row) continue; // Background restore publishes its tabs together.
        const match=matchesTabPath(tab,query);
        if (row.hidden===match) row.hidden=!match;
        if (match) visible.push(row);
      }
      setStop(visible.includes(document.activeElement) ? document.activeElement :
        current && !current.hidden ? current : visible[0]);
      if (empty.hidden!==!!visible.length) empty.hidden=!!visible.length;
      if (!visible.length) empty.textContent=rows.size?'没有匹配的文件':'暂无已打开的文件';
    }
    // Roving focus only. Native button activation handles Enter and Space.
    list.onkeydown=e=>{
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          !['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
      const i=visible.indexOf(e.target);
      if (i<0) return;
      e.preventDefault();e.stopPropagation();
      const next=e.key==='Home'?0:e.key==='End'?visible.length-1:i+(e.key==='ArrowDown'?1:-1);
      focusRow(visible[Math.max(0,Math.min(next,visible.length-1))]);
    };
    function update(hints=tabDirectoryHints()) {
      const active=getActiveTab(), live=new Set(state.tabs);
      const focused=document.activeElement;
      let fallback=-1;
      for (const [tab,{row,revision}] of rows) if (!live.has(tab)) {
        if (row===focused && revision===workspaceRevision && !switchingWorkspace)
          fallback=visible.indexOf(row);
        row.remove();
        rows.delete(tab);
      }
      let next=list.firstElementChild;
      for (const tab of state.tabs) {
        let entry=rows.get(tab);
        if (!entry) {
          const row=document.createElement('button');
          row.type='button';
          row.tabIndex=-1;
          row.setAttribute('aria-haspopup','menu');
          const revision=workspaceRevision;
          const valid=()=>revision===workspaceRevision && !switchingWorkspace && !list.hidden &&
            row.parentElement===list && !row.hidden && row.dataset.path===tab.path && state.tabs.includes(tab);
          row.onfocus=()=>setStop(row);
          row.onclick=()=>{if (valid()) activateFromTabBar(tab.path);};
          tabActions.bindOpenFile(list,row,tab,valid,focusRow);
          entry={row,revision};
          rows.set(tab,entry);
        }
        const {row}=entry;
        if (row!==next) list.insertBefore(row,next);
        next=row.nextElementSibling;
        const dir=hints.sidebarDirs.get(tab), cut=hints.splits.get(tab), status=tabSaveStatus(tab);
        if (entry.path!==tab.path || entry.fullPath!==tab.fullPath) {
          row.dataset.path=entry.path=tab.path;
          entry.fullPath=tab.fullPath;
          row.title=tab.fullPath || tab.path;
        }
        if (entry.name===tab.name && entry.dir===dir && entry.cut===cut &&
            entry.pinned===tab.pinned && entry.status===status) continue;
        Object.assign(entry,{name:tab.name,dir,cut,pinned:tab.pinned,status});
        row.innerHTML=`<span class="open-file-label">${tabNameMarkup(tab,hints,'editor-tab-name')}${dir?`<small class="editor-tab-dir">${escapeHtml(dir)}</small>`:''}</span>
          ${tab.pinned?'<span class="tab-pin" data-wb-icon="pinned" aria-label="已固定" title="已固定"></span>':''}
          ${status?`<span class="editor-tab-dirty" title="${status}" aria-label="${status}">${tab.saving?'…':'●'}</span>`:''}`;
      }
      const previous=current;
      current=rows.get(active)?.row;
      if (previous!==current) {
        previous?.removeAttribute('aria-current');
        current?.setAttribute('aria-current','page');
      }
      filter();
      if (fallback>=0 && document.activeElement===document.body && !list.hidden) {
        const next=visible[Math.min(fallback,visible.length-1)];
        if (next) focusRow(next);
        else el('fileTreeSearch').focus({preventScroll:true});
      } else if (current && previous!==current && !current.hidden && !list.contains(document.activeElement))
        current.scrollIntoView({block:'nearest',container:'nearest'});
    }
    update();
    refreshOpenFiles=update;
    focusOpenFile=focusRow;
    list.onscroll=()=>tabActions.dismissOpenFiles(list,true);
    return {
      filter(value) {
        tabActions.dismissOpenFiles(list);
        query=pathKey(value.trim()); filter(); list.scrollTop=0;
      },
      dispose() {
        tabActions.dismissOpenFiles(list);
        refreshOpenFiles=focusOpenFile=null; list.onkeydown=list.onscroll=null; list.replaceChildren();
      }
    };
  }

  function renderTabs() {
    markdown.changed(getActiveTab());
    const bar = el("editorTabsBar");
    const btnComp = el("btnSwitchCompanion");
    if (!bar) return;
    if (state.tabs.length === 0) {
      lastTabMarkup='';
      openTabs?.update();
      refreshOpenFiles?.();
      bar.innerHTML = '<div class="editor-tabs-placeholder">从左侧文件树选择文件开始编码</div>';
      if (btnComp) btnComp.style.display = "none";
      tabActions?.rendered();
      global.ZanFileTree?.track('');
      return;
    }
    if (btnComp) {
      const activeTab = getActiveTab();
      const ap = activeTab ? String(activeTab.path || "").toLowerCase() : "";
      if (ap.endsWith(".zan")) {
        btnComp.style.display = "inline-flex";
        btnComp.textContent = "⇄ .html";
      } else if (ap.endsWith(".html") || ap.endsWith(".htm")) {
        btnComp.style.display = "inline-flex";
        btnComp.textContent = "⇄ .zan";
      } else {
        btnComp.style.display = "none";
      }
    }
    const hints=tabDirectoryHints();
    const activeKey=pathKey(state.activePath);
    const markup=state.tabs.map(t => {
      const active = pathKey(t.path) === activeKey;
      const dir=hints.dirs.get(t);
      const dirtyHint=t.saveUncertain?'未能确认保存结果，请单独保存核对':
        t.diskChanged?'磁盘文件已变化，请核对后单独保存':
        t.agentReadPending?'未确认磁盘版本，请核对后保存':'未保存修改';
      return `
        <div class="editor-tab${active ? " active" : ""}${t.pinned?' pinned':''}" data-path="${escapeHtml(t.path)}" title="${escapeHtml(t.fullPath || t.path)}" tabindex="${active?0:-1}" aria-haspopup="menu" aria-current="${active?'page':'false'}">
          ${t.pinned?'<span class="tab-pin" data-wb-icon="pinned" aria-label="已固定" title="已固定"></span>':''}
          ${tabNameMarkup(t,hints,'editor-tab-name')}
          ${dir?`<small class="editor-tab-dir">${escapeHtml(dir)}</small>`:''}
          ${t.saving ? '<span class="editor-tab-dirty editor-tab-saving" title="正在保存" aria-label="正在保存">…</span>' :
            t.dirty ? `<span class="editor-tab-dirty" title="${dirtyHint}">●</span>` : ""}
          ${tabDiagnostics(t)}
          <button class="editor-tab-close" tabindex="-1" data-close="${escapeHtml(t.path)}" aria-label="关闭 ${escapeHtml(t.path)}" title="关闭标签">&times;</button>
        </div>
      `;
    }).join("");
    // Model changes also call renderTabs. Leave live buttons, keyboard focus
    // and the user's scroll position alone when no visible metadata changed.
    if (lastTabMarkup===markup) return;
    lastTabMarkup=markup;
    const focused=bar.contains(document.activeElement) && document.activeElement;
    const focusPath=focused && focused.closest('.editor-tab')?.dataset.path;
    bar.innerHTML=markup;
    openTabs?.update(hints);
    refreshOpenFiles?.(hints);
    tabActions?.rendered();
    if (focusPath) {
      const row=[...bar.children].find(node=>node.dataset.path===focusPath);
      (focused.matches('.editor-tab-close')?row?.querySelector('.editor-tab-close'):row)?.focus({preventScroll:true});
    }
    revealActiveTab(true);
  }

  function getCursorLineCol() {
    if (state.editor) {
      const pos = state.editor.getPosition();
      if (pos) return { line: Math.max(0, pos.lineNumber - 1), character: Math.max(0, pos.column - 1) };
    }
    return { line: 0, character: 0 };
  }

  function updateStatusBar() {
    const tab = getActiveTab();
    const posEl = el("editorStatusCursor");
    const langEl = el("editorStatusLang");
    const diagEl = el("editorStatusDiags");
    const bpEl = el("editorStatusBps");

    if (!tab) {
      if (posEl) posEl.textContent = "Ln -, Col -";
      if (langEl) langEl.textContent = "Zan";
      if (diagEl) diagEl.textContent = "错误 0 · 警告 0";
      if (bpEl) bpEl.textContent = "● 0 断点";
      return;
    }

    const pos = getCursorLineCol();
    if (posEl) posEl.textContent = `Ln ${pos.line + 1}, Col ${pos.character + 1}`;
    const ext = (tab.name.split(".").pop() || "txt").toUpperCase();
    if (langEl) langEl.textContent = ext === "ZAN" ? "Zan" : ext;

    const diags = getDiagsForPath(tab.path);
    const errs = diags.filter(d => (d.severity || 1) === 1).length;
    const warns = diags.filter(d => d.severity === 2).length;
    if (diagEl) diagEl.textContent = ext==='ZAN' && outsideProject(tab.path) ?
      (projectDirs ? '切换到子项目后可用代码导航' : '等待工程文件树') :
      tab.diagPending ? '正在检查…' : tab.diagUnavailable ? '等待诊断' : `错误 ${errs} · 警告 ${warns}`;

    let bpTotal = 0;
    Object.values(state.breakpointsByPath).forEach(s => { bpTotal += s.size; });
    if (bpEl) bpEl.textContent = `● ${bpTotal} 断点`;
  }

  let lastPresentationMode;
  function renderLspStatus() {
    scheduleLspPackages();
    const badge = el("lspStatusBadge");
    if (!badge) return;
    const st = state.lspStatus || {};
    if(lastPresentationMode!==!!st.warmed || (relationsMod.getReferenceQuery() && relationsMod.getReferenceQuery().warmed!==!!st.warmed)) {
      lastPresentationMode=!!st.warmed;relationChanged();
    }
    badge.classList.remove("lsp-ready", "lsp-warming", "lsp-off");
    if (st.warming) {
      badge.classList.add("lsp-warming");
      badge.textContent = "LSP 索引预热中...";
      badge.title = "zan-lsp 正在后台加载标准库与生态包索引，完成后自动激活补全/诊断";
    } else if (st.initialized && st.running && st.warmed) {
      badge.classList.add("lsp-ready");
      badge.textContent = "LSP 就绪";
      badge.title = "zan-lsp 已连接 (" + (st.lspPath || "zan-lsp") + ")，点击可重新预热";
    } else if (st.lastError) {
      badge.classList.add("lsp-off");
      badge.textContent = "LSP 异常";
      badge.title = st.lastError + "（点击重试）";
    } else {
      badge.classList.add("lsp-off");
      badge.textContent = "LSP 未启动";
      badge.title = "点击启动 zan-lsp";
    }
  }

  // Project diagnostics come from a single compiler pass over the saved target.
  // New saves invalidate both timers and outstanding RPCs, including a poll in flight.
  let projectEpoch = 0, projectTimer, projectResult = null, projectStatus = '', projectDetail = '';
  function resetProjectCheck() {
    clearTimeout(projectTimer);
    ++projectEpoch;
    projectResult = null;
    projectStatus = projectDetail = '';
  }

  function queueProjectCheck(delay = 900) {
    resetProjectCheck();
    const root = state.workspaceRoot, epoch = projectEpoch;
    if (!root || !el('problemProject')?.checked || state.indexing) return renderProblemsPanel();
    const deadline = Date.now() + 190000;
    projectStatus = '等待检查';
    renderProblemsPanel();
    async function poll(ticket = 0) {
      if (epoch !== projectEpoch || root !== state.workspaceRoot) return;
      if (!ticket && projectStatus !== '正在检查工程…') {
        projectStatus = '正在检查工程…';
        renderProblemsPanel();
      }
      const packet = await rpcInvoke('wb_project_diagnostics', {ticket});
      if (epoch !== projectEpoch || root !== state.workspaceRoot) return;
      try {
        if (Date.now() > deadline) throw new Error('等待工程检查超时');
        if (packet?.busy || (packet?.pending && packet.ticket > 0)) {
          projectTimer = setTimeout(() => poll(packet.busy ? 0 : packet.ticket), packet.busy ? 600 : 350);
          return;
        }
        projectResult = global.ZanDiagnostics.projectSnapshot(root, packet, path => {
          if (outsideProject(path)) return;
          const open = state.tabs.find(t => pathKey(t.path) === pathKey(path));
          return open ? open.savedContent : global.ZanRelations.sourceOf(path);
        });
        projectStatus = '工程已检查';
        projectDetail = '工程诊断使用已保存的源文件，实时诊断使用编辑器中的内容';
      } catch (error) {
        projectStatus = '工程检查失败';
        projectDetail = error.message;
      }
      renderProblemsPanel();
    }
    projectTimer = setTimeout(poll, delay);
  }

  function collectProblems() {
    const rows = [];
    const opened = new Map(state.tabs.map(t => [pathKey(t.path), t]));
    for (const tab of state.tabs) {
      for (const diag of getDiagsForPath(tab.path)) {
        rows.push({tab, diag});
      }
    }
    if (projectResult) {
      for (const [key, group] of projectResult.groups) {
        const tab = opened.get(key);
        if (tab && (tab.dirty || tab.content !== group.source)) continue;
        // Prefer the language server's ranges and fixes for shared diagnostics.
        const live = tab ? getDiagsForPath(tab.path) : [];
        for (const diag of group.diagnostics) {
          if (live.some(d => d.code === diag.code && d.range.start.line === diag.range.start.line &&
              (d.range.start.character === diag.range.start.character || d.message === diag.message))) continue;
          rows.push({tab:tab || {path:group.path}, diag, group});
        }
      }
      rows.sort((a,b) => pathKey(a.tab.path).localeCompare(pathKey(b.tab.path)) ||
        a.diag.range.start.line - b.diag.range.start.line || a.diag.range.start.character - b.diag.range.start.character);
    }
    return rows;
  }

  function visibleProblems(rows = collectProblems()) {
    const currentOnly = el('problemCurrentOnly')?.checked, errorsOnly = el('problemErrorsOnly')?.checked;
    return rows.filter(({tab,diag}) => (!currentOnly || tab === getActiveTab()) && (!errorsOnly || diag.severity === 1));
  }

  function refreshTreeDiagnostics(rows) {
    if (global.updateTreeDiagnostics) global.updateTreeDiagnostics(global.ZanDiagnostics.treeCounts(rows || collectProblems()));
  }

  function visitTreeProblem(key) {
    const item = global.ZanDiagnostics.treeCounts(collectProblems()).get(key)?.first;
    if (!item) return;
    if (item.diag.severity === 2) el('problemErrorsOnly').checked = false;
    return visitProblem(item);
  }

  // Compiler output can include SDK files and diagnostics without source positions.
  // Keep these readable without treating external paths as workspace navigation targets.
  function renderOtherDiagnostics() {
    const box = el('problemExtra'), errorsOnly = el('problemErrorsOnly').checked;
    const entries = projectResult?.extra;
    global.ZanPackagePanel?.projectDiagnostics?.(box,el('problemCurrentOnly').checked ? null : entries);
    if (!entries?.length || el('problemCurrentOnly').checked) {
      box.hidden = true;
      box.querySelector('div').replaceChildren();
      return 0;
    }
    const rows = errorsOnly ? entries.filter(d => d.severity === 1) : entries;
    box.hidden = !rows.length;
    const outside = rows.filter(d => d.outside).length;
    const errors = rows.filter(d => d.severity === 1).length;
    const summary = box.querySelector('summary');
    summary.textContent = [outside && `工程外 ${outside} 条`, rows.length > outside && `无可用位置 ${rows.length-outside} 条`,
      errors && `含 ${errors} 个错误`].filter(Boolean).join(' · ');
    summary.classList.toggle('has-errors', errors > 0);
    // Avoid building a large SDK warning list on every editor update while collapsed.
    if (box.open) box.querySelector('div').innerHTML = rows.map(d => {
      const loc = [d.file,d.line,d.col].filter(Boolean).join(':');
      const label = ['','错误','警告','信息','提示'][d.severity] || '提示';
      const copyText = [label, d.code, d.message, loc].filter(Boolean).join(' ');
      return `<div><div class="problem-extra-body"><span class="problem-sev sev-${d.severity}">${label} ${escapeHtml(d.code)}</span> ${escapeHtml(d.message)}${loc ? `<br><span class="problem-loc font-mono">${escapeHtml(loc)}</span>` : ''}</div><button type="button" class="problem-copy" data-copy="${escapeHtml(copyText)}" title="复制报错信息">复制</button></div>`;
    }).join('');
    return rows.length;
  }

  let selectedProblem = null;
  function renderProblemsPanel() {
    const box = el('problemRows');
    if (!box) return;
    const all = collectProblems();
    refreshTreeDiagnostics(all);
    const rows = visibleProblems(all);
    const status = el('problemProjectState'), enabled = el('problemProject').checked;
    status.textContent = enabled && state.indexing ? '正在索引工程…' : projectResult && state.tabs.some(t => t.dirty) ? '工程按保存版本检查' : projectStatus;
    status.title = projectDetail;
    status.classList.toggle('problem-incomplete', !!projectDetail && !projectResult);
    el('problemRecheck').disabled = !enabled || state.indexing || projectStatus === '正在检查工程…';
    const filtered = el('problemCurrentOnly').checked || el('problemErrorsOnly').checked;
    const unavailable = state.tabs.some(t => t.diagUnavailable && (!el('problemCurrentOnly').checked || t === getActiveTab()));
    const checking = state.tabs.some(t => t.diagPending && (!el('problemCurrentOnly').checked || t === getActiveTab()));
    const extra = renderOtherDiagnostics();
    el('editorProblemsCount').textContent = String(rows.length + extra);
    el('problemPrev').disabled = el('problemNext').disabled = !rows.length;
    el('problemSummary').textContent = checking ? '正在检查…' : !state.lspStatus.warmed && !projectResult ? (rows.length?`${rows.length} 条本地建议`:'本地索引') : unavailable && !rows.length ? '部分诊断尚未返回' :
      `${extra ? '可跳转 · ' : ''}${rows.filter(r => r.diag.severity === 1).length} 个错误 · ${rows.filter(r => r.diag.severity === 2).length} 个警告`;
    if (!rows.some(r => r.diag === selectedProblem)) selectedProblem = null;
    if (!rows.length) {
      if (extra) { box.replaceChildren(); return; }
      const empty = enabled && projectDetail && !projectResult ? escapeHtml(projectDetail) :
        checking ? '正在检查最新代码…' : projectResult && !filtered && !unavailable ? '当前没有可定位的问题' :
        !state.lspStatus.warmed ? '暂无本地建议，启用工程诊断可检查已保存的源码' :
        unavailable ? '尚未收到最新诊断，重新切换文件可重试' : filtered ? '当前筛选条件下没有问题' : '已打开的文件中没有诊断问题';
      box.innerHTML = `<div class="drawer-empty">${empty}</div>`;
      return;
    }
    box.innerHTML = rows.map(({tab, diag:d, group}, i) => {
      const line = d.range.start.line + 1, column = d.range.start.character + 1;
      const label = ['','错误','警告','信息','提示'][d.severity] || '提示';
      const code = escapeHtml(d.code == null ? '' : String(d.code));
      const path = escapeHtml(tab.path), message = escapeHtml(d.message);
      const copyText = `${label} ${d.code || ''} ${d.message || ''} (${tab.path}:${line}:${column})`.trim();
      const fix = d.fix ? `<button class="problem-fix" title="${escapeHtml(d.fix.title)}">${escapeHtml(d.fix.title)}</button>` : '';
      return `<div class="problem-item${selectedProblem === d ? ' selected' : ''}" data-row="${i}" data-path="${path}" data-line="${line}" data-col="${column}">
        <button class="problem-jump" title="${message} · ${path}:${line}:${column}">
          <span class="problem-sev sev-${d.severity}">${label} ${code}</span>
          <span class="problem-msg">${escapeHtml(d.summary || d.message)}</span>
          <span class="problem-loc font-mono">${group ? `工程 · ${path}` : escapeHtml(tab.name)}:${line}:${column}</span>
        </button>${fix}<button type="button" class="problem-copy" data-copy="${escapeHtml(copyText)}" title="复制报错信息">复制</button></div>`;
    }).join('');
  }

  async function visitProblem(item, fix = false) {
    if (!item) return;
    const {tab, diag} = item;
    if (getActiveTab() !== tab && !await openFile(tab.path, diag.range.start.line + 1, diag.range.start.character + 1)) return;
    const editor = state.editor, model = editor.getModel();
    if (item.group) {
      if (projectResult?.groups.get(pathKey(tab.path)) !== item.group || !model || pathKey(getActiveTab()?.path) !== pathKey(tab.path)) return;
      if (getActiveTab().content !== item.group.source) {
        queueProjectCheck();
        return;
      }
    } else if (getActiveTab() !== tab || !model || !getDiagsForPath(tab.path).includes(diag) || (diag.source==='Zan 本地索引' ? tab.localNotes?.source : tab.sync?.text) !== model.getValue()) return;
    switchBottomTab('problems');
    selectedProblem = diag;
    const range = toMonacoRange(diag.range);
    editor.setPosition(range.getStartPosition());
    editor.revealRangeInCenterIfOutsideViewport(range);
    editor.focus();
    renderProblemsPanel();
    el('problemRows').querySelector('.selected')?.scrollIntoView({block:'nearest'});
    if (!item.group && fix && diag.fix) {
      editor.pushUndoStop();
      editor.executeEdits('zan.diagnostic', [{range:toMonacoRange(diag.fix.range), text:diag.fix.text}]);
      editor.pushUndoStop();
    }
  }

  function navigateProblem(direction) {
    const rows = visibleProblems();
    switchBottomTab('problems');
    if (!rows.length) return renderProblemsPanel();
    const tab = getActiveTab(), pos = state.editor.getPosition();
    if (!tab || !pos) return visitProblem(direction > 0 ? rows[0] : rows.at(-1));
    const compare = row => (projectResult ? pathKey(row.tab.path).localeCompare(pathKey(tab?.path)) :
      state.tabs.indexOf(row.tab) - state.tabs.indexOf(tab)) ||
      row.diag.range.start.line + 1 - pos.lineNumber || row.diag.range.start.character + 1 - pos.column;
    const index = rows.findIndex(row => row.diag === selectedProblem && !compare(row));
    if (index >= 0) return visitProblem(rows[(index + direction + rows.length) % rows.length]);
    return visitProblem(direction > 0 ? rows.find(row => compare(row) > 0) || rows[0] :
      rows.slice().reverse().find(row => compare(row) < 0) || rows.at(-1));
  }


  let classMode = false, classRows = [], selectedClass = null;
  const collapsedNamespaces = new Set();
  const classKind = { class:'类', interface:'接口', struct:'结构体', field:'字段', property:'属性', method:'方法' };

  function renderClassMembers() {
    const box = el('classMembers'), entry = classRows.find(row => row.id === selectedClass);
    box.scrollTop = 0;
    if (!entry) { box.replaceChildren(); return; }
    const {type, label, members} = entry;
    const parents = type.bases.map(b=>b.name + (b.args.length ? `<${b.args.join(', ')}>` : ''));
    const heading = label + (parents.length ? ' : ' + parents.join(', ') : '');
    const button = (symbol, name, kind) => {
      const location = `${symbol.path}:${symbol.line}`;
      return `<button data-path="${escapeHtml(symbol.path)}" data-line="${symbol.line}" data-col="${symbol.column}"
        title="${escapeHtml(name + ' · ' + location)}"><span class="class-kind">${kind}</span>
        <span class="class-label font-mono">${escapeHtml(name)}</span><span class="symbol-loc">${symbol === type ? escapeHtml(location) : ':' + symbol.line}</span></button>`;
    };
    box.innerHTML = button(type,heading,'定义') + members.map(({symbol,label}) =>
      button(symbol,label,symbol.ctor ? '构造' : classKind[symbol.kind])).join('') +
      (members.length ? '' : '<div class="drawer-empty">此类型暂无已索引成员</div>');
  }

  function renderClassView(locate = false) {
    const box = el('classTypes'), filter = el('classFilter');
    if (locate) filter.value = '';
    const query = filter.value.trim();
    classRows = global.ZanRelations.browseTypes(query);
    const groups = new Map();
    let selected = classRows.findIndex(r=>r.id === selectedClass);
    if (locate || selected < 0) {
      const active = classRows.findIndex(r=>r.type === navType?.type);
      selected = Math.max(0,active);
    }
    selectedClass = classRows[selected]?.id;
    if (locate && selectedClass) collapsedNamespaces.delete(classRows[selected].type.namespace);
    classRows.forEach(({type,label},i)=>{
      if (!groups.has(type.namespace)) groups.set(type.namespace,[]);
      groups.get(type.namespace).push(`<button data-type="${i}" aria-pressed="${i===selected}" title="${escapeHtml(type.path)}:${type.line} · 双击转到定义">
        <span class="class-kind">${classKind[type.kind]}</span><span class="class-label font-mono">${escapeHtml(label)}</span>
        <span class="symbol-loc">${escapeHtml(type.path.split('/').pop())}</span></button>`);
    });
    el('classCount').textContent = (state.indexing ? '索引中 · ' : '') + `${groups.size} 个命名空间 · ${classRows.length} 个类型`;
    const focused = box.contains(document.activeElement);
    const memberFocus = el('classMembers').contains(document.activeElement) ? document.activeElement.dataset.line : null;
    box.innerHTML = [...groups].map(([ns,rows])=>`<details data-namespace="${escapeHtml(ns)}" ${query || !collapsedNamespaces.has(ns) ? 'open' : ''}>
      <summary>${escapeHtml(ns || '全局命名空间')} <span>${rows.length}</span></summary>${rows.join('')}</details>`).join('') ||
      `<div class="drawer-empty">${query ? '没有匹配的类型或成员' : state.indexing ? '正在索引工程…' : '工程中暂无已索引类型'}</div>`;
    const current = box.querySelector('[aria-pressed=true]');
    if (locate || document.activeElement === filter) current?.scrollIntoView({block:'nearest'});
    if (focused) current?.focus({preventScroll:true});
    renderClassMembers();
    if (memberFocus) el('classMembers').querySelector(`[data-line="${memberFocus}"]`)?.focus();
  }

  function showClassView() {
    flushPendingIndexEdits();
    classMode = true;
    switchBottomTab('symbols');
    el('classFilter').focus();
    el('classFilter').select();
  }

  function bindClassView() {
    const types = el('classTypes'), members = el('classMembers'), filter = el('classFilter');
    el('symbolProject').onclick = () => showClassView();
    el('symbolFile').onclick = () => { classMode = false; renderSymbolsPanel(); };
    el('classLocate').onclick = () => { flushPendingIndexEdits(); renderClassView(true); };
    filter.oninput = () => renderClassView();
    types.addEventListener('toggle', e=>{
      if (!e.target.isConnected || filter.value.trim()) return;
      const ns = e.target.dataset.namespace;
      if (e.target.open) collapsedNamespaces.delete(ns); else collapsedNamespaces.add(ns);
    },true);
    types.onclick = e=>{
      const button = e.target.closest('button');
      if (!button) return;
      types.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      selectedClass = classRows[button.dataset.type].id;
      renderClassMembers();
    };
    types.ondblclick = e=>{ if (e.target.closest('button')) members.querySelector('button')?.click(); };
    members.onclick = e=>{
      const row = e.target.closest('button')?.dataset;
      if (row) openFile(row.path,Number(row.line),Number(row.col));
    };
    el('editorSymbolsPanel').onkeydown = e=>{
      if (!classMode || e.isComposing) return;
      const target = e.target, list = members.contains(target) ? members : types;
      const selected = types.querySelector('[aria-pressed=true]');
      if (e.key === 'Escape') state.editor.focus();
      else if (target === filter && e.key === 'Enter') {
        const entry = classRows.find(r=>r.id===selectedClass);
        const isMember = entry && !entry.search.includes(filter.value.trim().toLowerCase());
        members.querySelectorAll('button')[isMember ? 1 : 0]?.click();
      } else if (target.matches('summary')) return;
      else if (target.matches('[data-type]') && e.key === 'Enter') {
        target.click();
        members.querySelector('button')?.click();
      } else if (target !== filter && list === types && e.key === 'ArrowRight') members.querySelector('button')?.focus();
      else if (list === members && e.key === 'ArrowLeft') selected?.focus();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const rows = [...list.querySelectorAll('button')].filter(b=>b.getClientRects().length);
        const i = rows.indexOf(target), next = i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1);
        const row = rows[Math.max(0,Math.min(rows.length-1,next))];
        row?.focus();
        if (list === types) row?.click();
      } else return;
      e.preventDefault();
    };
  }

  function renderSymbolsPanel() {
    if (state.bottomTab !== 'symbols' || state.bottomCollapsed) return;
    const box = el('editorSymbolsList'), tab = getActiveTab();
    el('symbolProject').setAttribute('aria-pressed',classMode);
    el('symbolFile').setAttribute('aria-pressed',!classMode);
    box.hidden = classMode;
    for (const id of ['classFilter','classCount','classLocate','classView']) el(id).hidden = !classMode;
    if (classMode) return renderClassView(selectedClass == null && !el('classFilter').value);
    const flat = [];
    function walk(list, depth) {
      list.forEach(sym => {
        if (!sym) return;
        const rng = sym.selectionRange || sym.range || (sym.location && sym.location.range);
        const ln = rng && rng.start ? rng.start.line + 1 : 1;
        const ch = rng && rng.start ? rng.start.character + 1 : 1;
        flat.push({ name: sym.name || "?", detail: sym.detail || "", kind: sym.kind || 0, depth, line: ln, col: ch });
        if (Array.isArray(sym.children) && sym.children.length > 0) walk(sym.children, depth + 1);
      });
    }
    if (tab?.symbolText === tab?.content && tab?.symbols?.length) walk(tab.symbols,0);
    else if (tab) for (const {type,members} of global.ZanRelations.outline(tab.path)?.types || []) {
      flat.push({name:type.name,detail:type.namespace,kind:({class:5,struct:23,interface:11})[type.kind],depth:0,line:type.line,col:type.column});
      for (const m of members) flat.push({name:global.ZanRelations.memberLabel(m),detail:'',
        kind:m.ctor ? 9 : ({method:6,field:8,property:7})[m.kind], depth:1,line:m.line,col:m.column});
    }
    if (!flat.length) { box.innerHTML = '<div class="drawer-empty">当前文件暂无可用符号</div>'; return; }

    box.innerHTML = flat.map(s => `
      <div class="symbol-item" style="padding-left: ${10 + s.depth * 14}px" data-line="${s.line}" data-col="${s.col}">
        <span class="symbol-kind">${symbolKindTag(s.kind)}</span>
        <span class="symbol-name font-mono">${escapeHtml(s.name)}</span>
        <span class="symbol-detail font-mono">${escapeHtml(s.detail)}</span>
        <span class="symbol-loc font-mono">:${s.line}</span>
      </div>
    `).join("");
  }

  function symbolKindTag(kind) {
    if (kind === 11) return "IFC";
    if (kind === 5) return "CLS";
    if (kind === 23) return "STR";
    if (kind === 6 || kind === 12) return "FN";
    if (kind === 8) return "FLD";
    if (kind === 7) return "PRP";
    if (kind === 10) return "ENM";
    if (kind === 9) return "NEW";
    return "SYM";
  }

  // --- File Operations & Navigation ---
  let updateHistory;
  const navigation=global.ZanHistory.create({key:pathKey,editor:()=>state.editor,active:getActiveTab,
    open:(p,guard,arrive)=>openFile(p.path,p.line,p.column,true,guard,arrive),
    changed:(...args)=>updateHistory?.(...args)});
  function currentLocation() {
    const tab = getActiveTab(), pos = state.editor?.getPosition();
    return tab && pos ? { path: tab.path, line: pos.lineNumber, column: pos.column } : null;
  }

  function navigateHistory(forward) {
    return navigation.go(forward?'forward':'back');
  }

  function tabFromRead(path, res) {
    return {
      path: res.path || path, fullPath: res.fullPath || fullPathForRel(path),
      name: path.split('/').pop() || path, content: res.content || '', savedContent: res.content || '',
      digest: res.digest, rawDigest: res.rawDigest, bom: res.bom,
      mtime: res.mtime || 0, diskChanged: false, dirty: false, viewState: null
    };
  }

  async function readFileTab(norm,root,revision,wanted) {
    const current=()=>revision===workspaceRevision && root===state.workspaceRoot && (!wanted || wanted());
    const read=()=>rpcInvoke('wb_read_file',{path:norm,withDigest:true,expectedRoot:root});
    let res=await read();
    // Retry only a dropped read, never a reported file error or a stale workspace.
    if (res==null && current()) res=await read();
    if (!current()) return null;
    if (!validFileRead(res,norm)) {
      const errMsg = res && res.error ? res.error : "无法读取";
      appendRunOutput(`[打开失败] ${norm}: ${errMsg}`);
      if (diskBlocked(res)) showDiskWarning(res);
      else global.showToast?.(`无法打开文件 ${norm}: ${errMsg}`, 'warning');
      return null;
    }
    return tabFromRead(norm,res);
  }

  // Only ordinary foreground reads compete for focus. History and pickers have
  // their own guards, and restoreListedTabs reads background buffers directly.
  let openIntent=0;
  let openingPathKey='';
  let openingPromise=null;
  function cancelPendingOpen(event) {
    if (event?.type==='keydown' && /^(Control|Shift|Alt|Meta)$/.test(event.key)) return;
    if (event?.type==='pointerdown' && openingPathKey) {
      const node = event.target?.closest?.('.file-tree-node[data-path]');
      if (node && pathKey(relPathFromAny(node.dataset.path)) === openingPathKey) return;
    }
    openIntent++;
  }
  for (const type of ['pointerdown','input','keydown']) {
    document.addEventListener(type,cancelPendingOpen,true);
  }

  async function openFile(filePath, targetLine, targetCol, fromHistory = false, canNavigate = null, onActivated = null) {
    const norm = relPathFromAny(filePath);
    if (!norm) return false;
    const normKey = pathKey(norm);

    if (typeof global.switchMainMode === "function") {
      global.switchMainMode("editor");
    }

    // Deduplicate rapid click + click + dblclick on the same file so the second
    // click or dblclick does not cancel the in-flight open request.
    if (openingPromise && openingPathKey === normKey && !targetLine && !targetCol && !canNavigate && !onActivated) {
      return await openingPromise;
    }

    const intent=++openIntent, revision=workspaceRevision;
    openingPathKey = normKey;
    const run = (async () => {
    try {
    if (!state.monaco || !state.editor) {
      // Keep the original intent and callbacks instead of replaying an old
      // request as a fresh user choice after Monaco starts.
      await editorReady;
      if (intent!==openIntent || revision!==workspaceRevision) return false;
    }

    const wanted=()=>fromHistory || !!canNavigate || intent===openIntent;
    const sdk=global.ZanIntelliSense.sdkFile(fullPathForRel(norm));
    if (sdk) {
      await ensureModelsForPaths([sdk.path]);
      if (revision!==workspaceRevision || !wanted()) return false;
      return showSdkFile(sdk,targetLine || 1,targetCol || 1);
    }
    if (norm.startsWith('zan-builtin:/')) return false;
    let existing = state.tabs.find(t => pathKey(t.path) === pathKey(norm));
    if (!existing) {
      const root = state.workspaceRoot;
      const restore=tabRestore?.running && tabRestore.revision===revision ? tabRestore : null;
      const choice=restore && ++restore.choice;
      const read=readFileTab(norm,root,revision,wanted);
      restore?.reads.set(read,pathKey(norm));
      let tab;
      try { tab=await read; } finally { restore?.reads.delete(read); }
      if (!tab || !wanted() || root!==state.workspaceRoot || revision!==workspaceRevision) return false;
      if (restore && choice!==restore.choice) return false;
      if (tabRestore?.pending.has(pathKey(norm))) tab.pinned=tabRestore.pins.has(pathKey(norm));
      existing = state.tabs.find(t => pathKey(t.path) === pathKey(norm)) || tab;
      indexTab(existing);
    }
    if (canNavigate) {
      const verified=canNavigate(existing);
      if (!verified) return false;
      // A symbol may have moved since the picker rendered the indexed version.
      if (verified.line && verified.column) {targetLine=verified.line;targetCol=verified.column;}
    }
    if (!state.tabs.includes(existing)) {
      state.tabs.push(existing);
    }

    const previous=fromHistory ? null : navigation.capture();
    activateTab(existing.path, targetLine, targetCol);
    if (!fromHistory) global.ZanLocalAgent?.capture({op:'open',path:existing.path,line:targetLine||1,column:targetCol||1});
    if (onActivated) onActivated();
    else navigation.commit(previous);
    return true;
    } finally {
      if (openingPathKey === normKey && intent === openIntent) {
        openingPathKey = '';
        openingPromise = null;
      }
    }
    })();
    openingPromise = run;
    return await run;
  }

  function fileReplyMatches(reply,path) {
    return reply?.path===undefined || (typeof reply.path==='string' && pathKey(reply.path)===pathKey(path));
  }

  function diskBlocked(reply) {
    return reply?.agentActive===true || reply?.pendingSave===true || reply?.retry===true;
  }

  let lastDiskWarning;
  function showDiskWarning(reply) {
    const message=reply.error || '无法核对文件，请稍后重试';
    const now=performance.now();
    if (lastDiskWarning?.revision===workspaceRevision && lastDiskWarning.message===message && now-lastDiskWarning.time<3000) return;
    lastDiskWarning={revision:workspaceRevision,message,time:now};
    global.showToast?.(message,'warning');
  }

  const isSha=value=>typeof value==='string' && /^[a-f0-9]{64}$/i.test(value);
  const sameSha=(a,b)=>isSha(a) && isSha(b) && a.toLowerCase()===b.toLowerCase();

  // Legacy hosts return just the text digest. Never downgrade a known byte
  // baseline when reconciling a save or refreshing a tab.
  function validByteVersion(reply,required=false) {
    if (reply.rawDigest===undefined && reply.bom===undefined) return !required;
    return isSha(reply.digest) && isSha(reply.rawDigest) && reply.bom===(!sameSha(reply.digest,reply.rawDigest));
  }

  function sameDisk(tab,reply) {
    return tab.savedContent===reply.content && (!tab.rawDigest || sameSha(tab.rawDigest,reply.rawDigest));
  }

  function rememberDisk(tab,reply) {
    tab.agentReadPending=false;
    tab.digest=reply.digest;
    tab.rawDigest=reply.rawDigest;
    tab.bom=reply.bom;
  }

  function syncRecoveryBaseline(tab,model,history) {
    const point=tab.recoveryPoint;
    // Only a new edit from before the restore cuts off its redo branch.
    // Typing the disk text also looks clean, but can still undo to the draft.
    if (point.modelId!==model.id || (!history && point.before)) {
      tab.recoveryPoint=null;
      return;
    }
    // Monaco restores the alternative version before notifying undo/redo.
    const version=model.getAlternativeVersionId();
    point.before=version<point.version;
    // A BOM-only conflict can have identical text at the restore point.
    if (tab.savedContent===null || version===point.version ||
        (version>point.version && tab.content!==tab.savedContent)) {
      tab.recoveryBase=point.base;
      tab.recoveryRawBase=point.rawBase;
      tab.diskChanged=true;
    } else if (tab.recoveryBase) {
      tab.recoveryBase=tab.recoveryRawBase=null;
      tab.diskChanged=false;
    }
  }

  function saveBaseline(tab) {
    const expectedDigest=tab.recoveryBase || tab.digest;
    const expectedRaw=tab.recoveryBase ? tab.recoveryRawBase : tab.rawDigest;
    return expectedRaw ? {expectedDigest,expectedRaw} : {expectedDigest};
  }

  function validFileRead(reply,path,requireDigest=false) {
    return reply?.ok===true && !diskBlocked(reply) && fileReplyMatches(reply,path) && typeof reply.content==='string' &&
      (!reply.digest && reply.rawDigest===undefined || validByteVersion(reply)) &&
      (!requireDigest || (!!reply.path && typeof reply.digest==='string' && !!reply.digest));
  }

  async function restoreDraft(doc,valid,claimRestore) {
    if (!valid() || switchingWorkspace || doc.root!==state.workspaceRoot) throw Error('文件或工程已变化，请重新检查。');
    const prior=state.tabs.find(t=>pathKey(t.path)===pathKey(doc.path));
    return withModelHolds(prior?[prior]:[],()=>applyDraft(doc,valid,claimRestore,prior));
  }

  async function applyDraft(doc,valid,claimRestore,prior) {
    const path=doc.path, key=pathKey(path);
    const find=()=>state.tabs.find(t=>pathKey(t.path)===key);
    if (isFileUnsettled(path)) throw Error('该文件已有修改，请先保存或处理当前编辑。');
    const priorModel=prior && getOrCreateModel(prior);
    const priorModelVersion=priorModel?.getVersionId();
    const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:doc.root,withDigest:true});
    if (!valid() || switchingWorkspace || doc.root!==state.workspaceRoot || prior!==find() || isFileUnsettled(path))
      throw Error('文件或工程已变化，请重新检查。');
    if (diskBlocked(disk)) throw Error(disk.error);
    const missing=disk?.ok===false && disk.missing===true;
    if (!missing && !validFileRead(disk,path,true)) throw Error('无法确认原文件，请稍后再试。');
    if (prior && (missing || !sameDisk(prior,disk))) {
      await checkTabExternalChange(prior,true);
      throw Error('磁盘文件已变化，请核对后再次恢复。');
    }
    if (!missing && doc.rawBase && !disk.rawDigest) throw Error('当前版本无法核对草稿的原始文件，请保留草稿并升级后重试。');
    const changedBom=doc.rawBase && disk.bom!==(!sameSha(doc.base,doc.rawBase));
    if (!missing && doc.content===disk.content && !changedBom)
      throw Error('草稿已与磁盘一致，可删除此副本。');
    const conflict=missing || !sameSha(disk.digest,doc.base) || (doc.rawBase && !sameSha(doc.rawBase,disk.rawDigest));
    if (conflict && !global.confirm(missing?'源文件已删除。仅恢复到编辑器，保存时再确认是否重建？':
      '磁盘上的源码已经变化。仅恢复到编辑器，保存时再确认是否覆盖？')) throw Error('已取消，草稿仍保留。');
    let lease=null, tab, adopted=false, modelTouched=false;
    try {
      lease=claimRestore ? await claimRestore() : null;
      if (!valid() || switchingWorkspace || doc.root!==state.workspaceRoot || prior!==find() ||
          isFileUnsettled(path) ||
          (prior && (state.modelsByKey[key]!==priorModel ||
            state.modelsByKey[key]?.getVersionId()!==priorModelVersion)))
        throw Error('文件或工程已变化，请重新检查。');
      // The claim is deliberately acquired after all disk/conflict prompts and
      // immediately before the buffer is allowed to change.
      tab=prior || tabFromRead(path,missing?{content:'',digest:doc.base}:disk);
      if (!prior) state.tabs.push(tab);
      activateTab(tab.path);
      tab.diskCheck=null;
      const model=getOrCreateModel(tab);
      if (missing) tab.savedContent=null;
      else rememberDisk(tab,disk);
      recovery.adopt(tab,doc,lease);
      adopted=true;
      if (model.getValue()!==doc.content) {
        model.pushStackElement();
        model.pushEditOperations(null,[{range:model.getFullModelRange(),text:doc.content}],()=>null);
        model.pushStackElement();
        modelTouched=true;
      }
      tab.content=model.getValue();
      tab.recoveryPoint=null;
      if (conflict) {
        tab.recoveryPoint={modelId:model.id,version:model.getAlternativeVersionId(),before:false,
          base:doc.base.toLowerCase(),rawBase:doc.rawBase?.toLowerCase()};
        syncRecoveryBaseline(tab,model,true);
      }
      tab.dirty=!!conflict || tab.content!==tab.savedContent;
      syncEditorEdits();
      recovery.edited(tab);
      indexTab(tab);
      renderTabs();
      changes?.notify();
      global.showToast?.(conflict?'草稿已恢复，磁盘版本不同，请核对后单独保存':'已恢复到编辑器，可撤销，尚未保存');
    } catch (error) {
      if (lease) {
        if (modelTouched && tab) recovery.edited(tab);
        else if (adopted && tab) recovery.cancelAdopt(tab);
        else await recovery.release(lease);
      }
      throw error;
    }
  }

  async function checkTabExternalChange(tab,checkText=false) {
    if (!tab || tab.editIntent || tab.saving || switchingWorkspace || resolvingDisk() || agentWriting(tab.path)) return;
    const key=pathKey(relPathFromAny(tab.path)), reader=editReaders.get(key);
    if (reader?.tab!==tab || !reader.deadline) return readTabExternalChange(tab,checkText);
    // An explicit check must observe the disk after the request. Join any
    // older transport first, but never wait for backoff or an unrelated file.
    if (reader.checking) {
      await reader.checking;
      if (!liveEditReader(reader) || switchingWorkspace || tab.saving || resolvingDisk() || agentWriting(tab.path)) return;
    }
    if (reader.external) return reader.external;
    const scheduled=editQueue.delete(reader) || reader.timer!=null;
    if (scheduled) {
      clearTimeout(reader.timer);
      reader.timer=null;
      pendingEditReads.set(key,reader);
      tab.agentReadPending=true;
    }
    reader.external=readTabExternalChange(tab,true,reader);
    try { await reader.external; }
    finally {
      reader.external=null;
      // If the foreground check also failed, resume only the remaining
      // admission budget. A successful comparison has retired the entry.
      if (scheduled && liveEditReader(reader) && pendingEditReads.get(key)===reader)
        scheduleEditRetry(reader);
    }
  }

  async function readTabExternalChange(tab,checkText,reader) {
    checkText ||= !!tab.diskCheck?.retry;
    const path=tab.path, root=state.workspaceRoot, revision=workspaceRevision, ticket=tab.diskCheck={};
    const key=pathKey(relPathFromAny(path));
    const current=()=>tab.diskCheck===ticket && !tab.saving && !switchingWorkspace && !resolvingDisk() && state.tabs.includes(tab) &&
      revision===workspaceRevision && root===state.workspaceRoot && tab.path===path && (!reader || liveEditReader(reader));
    async function read(method,params) {
      ticket.reading=true;
      try { return await rpcInvoke(method,params); }
      catch (error) {
        if (!current()) return;
        ticket.retry=true;
        throw error;
      } finally { ticket.reading=false; }
    }
    const st = await read("wb_stat_file", {path,expectedRoot:root});
    if (!current()) return;
    if (diskBlocked(st) || !st?.ok || !fileReplyMatches(st,path) || typeof st.exists!=='boolean') {
      ticket.retry=true;
      if (diskBlocked(st)) showDiskWarning(st);
      return;
    }
    if (!st.exists) {
      if (reader?.design) global.ZanDesigner.checkPendingDisk(root,path,null);
      if (!tab.dirty) {
        disposeTabs([tab],true,{deleted:true});
        rememberRemovedSource(pathKey(path));
        global.ZanIntelliSense.removeWorkspaceFile(path);
      } else {
        tab.agentReadPending=false;
        tab.diskChanged=true;
        pendingEditReads.delete(key);
        renderTabs();
        changes?.notify();
      }
      return;
    }
    if (!checkText && !tab.agentReadPending && !(tab.dirty && tab.rawDigest) && !tab.diskChanged && !tab.saveUncertain && (!st.mtime || !tab.mtime || String(st.mtime)===String(tab.mtime))) {
      if (!tab.mtime && st.mtime) tab.mtime=st.mtime;
      return;
    }
    const rd = await read('wb_read_file',{path,withDigest:true,expectedRoot:root});
    if (!current()) return;
    if (diskBlocked(rd) || !validFileRead(rd,path,!!tab.digest) || (tab.rawDigest && !rd.rawDigest)) {
      ticket.retry=true;
      if (diskBlocked(rd)) showDiskWarning(rd);
      return;
    }
    if (tab.recoveryBase) return;
    if (reader?.design) global.ZanDesigner.checkPendingDisk(root,path,rd);
    if (sameDisk(tab,rd)) {
      const pending=tab.agentReadPending;
      tab.mtime=rd.mtime||st.mtime;
      rememberDisk(tab,rd);
      if (tab.diskChanged || tab.saveUncertain) {
        tab.diskChanged=tab.saveUncertain=false;
        tab.dirty=tab.content!==tab.savedContent;
        syncEditorEdits();
        recovery?.edited(tab);
        changes?.notify();
        renderTabs();
      } else if (pending) renderTabs();
      pendingEditReads.delete(key);
      return;
    }
    if (tab.dirty) {
      if (!tab.diskChanged) global.showToast?.(`磁盘上的 ${tab.name} 已被外部修改，保存时将提示确认`);
      tab.agentReadPending=false;
      tab.diskChanged=true;
      renderTabs();
      changes?.notify();
      pendingEditReads.delete(key);
      return;
    }
    applyDiskRead(tab,rd,st.mtime);
    pendingEditReads.delete(key);
    global.showToast?.('↻ 已自动同步磁盘外部变更: '+tab.name);
  }

  function applyDiskRead(tab,rd,mtime) {
    const path=tab.path;
    changes?.edited(path);
    tab.content=tab.savedContent=rd.content;
    rememberDisk(tab,rd);
    tab.mtime=rd.mtime||mtime||0;
    queueProjectCheck();
    invalidateDiagnostics(tab);
    indexTab(tab);
    const model = state.modelsByKey[pathKey(path)];
    if (model && !model.isDisposed() && model.getValue()!==tab.content) {
      state.suppressModelSync=true;
      try {
        navigation.detach(model);
        model.setValue(tab.content);
        tab.recoveryPoint=null;
        navigation.bind(path,model);
      } finally { state.suppressModelSync=false; }
    }
    renderTabs();
    updateStatusBar();
    if (/\.zan$/i.test(path)) syncLspOpen(tab);
  }

  function jumpToCursor(line1Based, col1Based) {
    markdown.revealSource();
    if (!state.editor) return;
    const pos = { lineNumber: Math.max(1, line1Based || 1), column: Math.max(1, col1Based || 1) };
    state.editor.focus();
    state.editor.setPosition(pos);
    state.editor.revealPositionInCenter(pos);
    updateStatusBar();
  }

  function markTabChoice() {
    peekTabs=new WeakSet();
    cancelPendingOpen();
    if (tabRestore?.running) {
      tabRestore.choice++;
      if (!tabRestore.fallback) tabRestore.edited=true;
    }
    else if (tabRestore) {
      tabRestore.edited=true;
      tabRestore.activeKey=''; // Explicitly selecting even the fallback wins.
    }
  }

  function activateTab(filePath, targetLine, targetCol, focus=true) {
    markTabChoice();
    const prev = getActiveTab();
    if (prev && state.editor) {
      if (prev.path !== filePath) prev.completion = null;
      if (prev.path !== filePath) releaseInputIntent(prev.editIntent);
      prev.viewState=saveTabViewState();
    }
    if (prev?.sync?.target?.targetSeq && pathKey(prev.path)!==pathKey(filePath)) releaseDocument(prev);

    state.activePath = filePath;
    const cur = getActiveTab();
    if (cur && targetLine>=1 && /\.(md|markdown)$/i.test(cur.path) && cur.mdView!=='split') cur.mdView='source';
    renderProblemsPanel();
    renderTabs();
    renderEditorSurface();
    revealActiveTab();
    if (cur && targetLine && targetLine >= 1) {
      jumpToCursor(targetLine, targetCol || 1);
    } else if (state.editor && focus) {
      markdown.focus();
    }
    persistWorkspaceState();

    if (cur) {
      Promise.resolve(checkTabExternalChange(cur)).catch(error=>showDiskWarning(error));
      if (cur.path.toLowerCase().endsWith(".zan")) {
        syncLspOpen(cur,true);
      }
    }
    if (!classMode) renderSymbolsPanel();
  }

  function closeTab(filePath, force) {
    const tab=state.tabs.find(t=>pathKey(t.path)===pathKey(filePath));
    if (!tab) return;
    if (tab.saving) return global.showToast?.('文件正在保存，请稍后再试');
    if (!force && tab.dirty) return tabActions.requestClose([tab]);
    disposeTabs([tab]);
  }

  function disposeTabs(group,focus=true,{deleted=false}={}) {
    const closing=new Set(group), current=getActiveTab();
    const focusedPath=document.activeElement?.closest('#editorTabsBar .editor-tab')?.dataset.path;
    const losesFocus=focusedPath && group.some(t=>t.path===focusedPath);
    if (tabRestore?.running && closing.has(current)) tabRestore.choice++;
    const remaining=state.tabs.filter(t=>!closing.has(t));
    if (inputIntent && closing.has(inputIntent.tab)) releaseInputIntent(inputIntent,false);
    if (closing.has(current)) {
      cancelPendingOpen();
      const next=state.tabs.slice(state.tabs.indexOf(current)+1).find(t=>!closing.has(t)) || remaining.at(-1);
      state.activePath=next?.path || '';
    }
    for (const tab of group) {
      recovery?.clear(tab);
      const pendingIndex=tab.changeTimer!=null;
      detachDocument(tab,true);
      if (tab.dirty) {
        navigation.removeIf(p=>pathKey(p.path)===pathKey(tab.path));
        if (tab.diskChanged || tab.saveUncertain) {
          // Discard the draft, but never put a known stale baseline back into F12.
          global.ZanIntelliSense.removeWorkspaceFile(tab.path);
          indexTransferredFile(tab.path);
        } else indexTab(tab,tab.savedContent);
      } else if (pendingIndex && !deleted && /\.zan$/i.test(tab.path) &&
          tab.content===tab.savedContent && global.ZanRelations.sourceOf(tab.path)!==tab.savedContent) {
        // Undo can clear dirty before the debounced index catches up with the saved text.
        indexTab(tab,tab.savedContent);
      }
      const key=pathKey(tab.path), model=state.modelsByKey[key];
      tabRestore?.pending.delete(key);
      if (tabRestore?.running) tabRestore.closed.add(key);
      if (tabRestore) tabRestore.edited=true;
      disposeEditorModel(model);
      delete state.modelsByKey[key];
    }
    state.tabs=remaining;
    syncEditorEdits();
    changes?.notify();
    renderTabs();
    if (focus || closing.has(current)) renderEditorSurface();
    renderProblemsPanel();
    if (closing.has(current)) {
      const next=getActiveTab();
      if (next && standaloneTarget(next.path)) syncLspOpen(next,true);
      revealActiveTab();
      if (focus) {
        if (remaining.length) markdown.focus();
        else el('ideLauncher')?.focus({preventScroll:true});
      }
    } else if (losesFocus && document.activeElement===document.body) {
      const row=el('editorTabsBar').querySelector('.editor-tab.active');
      row?.focus({preventScroll:true});
      revealActiveTab();
    }
    if (!classMode) renderSymbolsPanel();
    persistWorkspaceState();
  }

  function toggleLineComment() {
    if (state.editor) {
      state.editor.focus();
      state.editor.trigger("toolbar", "editor.action.commentLine", null);
    }
  }

  function openFindBar(prefill, showReplace) {
    markdown.revealSource();
    if (!state.editor) return;
    state.editor.focus();
    const act = showReplace ? "editor.action.startFindReplaceAction" : "actions.find";
    const action = state.editor.getAction(act);
    if (action) action.run();
  }

  function openGotoLine() {
    markdown.revealSource();
    if (!state.editor) return;
    state.editor.focus();
    const action = state.editor.getAction("editor.action.gotoLine");
    if (action) action.run();
  }

  function saveActiveFile() {
    return saveTab(getActiveTab(), false);
  }

  // Undo can temporarily restore the previous disk text while a different
  // snapshot is still being written. It is unsafe to move or build it yet.
  const pendingSave=tab=>tab.dirty || !!tab.saving;
  let resolution=null;
  const resolvingDisk=()=>resolution?.revision===workspaceRevision && resolution.writing;
  const hasPendingEdits=()=>state.tabs.some(pendingSave) || !!global.ZanDesigner?.isSaving?.() || resolvingDisk();

  // A tree dialog may wait for a known save, never for an unsaved sibling.
  function treeFileState(path,directory=false) {
    const revision=workspaceRevision, key=pathKey(path), saving=[];
    if (switchingWorkspace || resolvingDisk()) return {revision,blocked:'busy'};
    if (agentWriting(path,directory)) return {revision,blocked:'agent'};
    for (const tab of state.tabs) {
      if (!protectsEdit(tab)) continue;
      const file=pathKey(tab.path);
      if (directory ? !file.startsWith(key+'/') : file!==key) continue;
      if (!tab.saving) return {revision,blocked:'dirty'};
      saving.push(file);
    }
    return {revision,saving};
  }

  function notifySaveFinished(revision,paths,ok) {
    if (revision!==workspaceRevision) return;
    global.dispatchEvent?.(new global.CustomEvent('zan-editor-save-finished',{
      detail:{revision,paths:paths.map(pathKey),ok}
    }));
  }

  // The native window owns one complete set, across root changes. Never send a
  // trailing clear for a previous root, or use the Agent's own tickets as edits.
  let wantedEdits=null, registeredEdits=null, sendingEdits=null, editsUnsupported=false, editRetry;
  const protectsEdit=tab=>pendingSave(tab) || !!tab.editIntent ||
    tab.saveUncertain || tab.diskChanged || tab.recoveryBase;
  // A lease belongs to a path. A disk comparison belongs to the particular
  // buffer and canvas currently editing it, even if the lease never changed.
  let editReaders=new Map();
  const pendingEditReads=new Map();
  function liveEditReader(reader) {
    const {key,root,revision,tab}=reader;
    return root===state.workspaceRoot && revision===workspaceRevision && editReaders.get(key)===reader &&
      (!tab || (state.tabs.includes(tab) && pathKey(relPathFromAny(tab.path))===key && protectsEdit(tab)));
  }
  function pendingEditReadKeys() {
    const keys=new Set();
    for (const [key,reader] of pendingEditReads) {
      if (liveEditReader(reader)) keys.add(key);
      else pendingEditReads.delete(key);
    }
    return keys;
  }

  function retryPendingEditReads(active) {
    const force=pendingEditReadKeys();
    if (active) {
      const key=pathKey(relPathFromAny(active.path));
      if (pendingEditReads.get(key)?.tab===active) force.delete(key);
    }
    if (force.size) checkRegisteredEdits(force);
  }

  function sameEdits(a,b) {
    return a?.revision===b.revision && a.root===b.root && a.paths.size===b.paths.size &&
      [...b.paths.keys()].every(key=>a.paths.has(key));
  }

  function editStatus(text='') {
    let status=el('editorStatusEdits');
    if (!status) {
      const cursor=el('editorStatusCursor');
      if (!text || !cursor?.before) return;
      status=document.createElement('span');
      status.id='editorStatusEdits';
      status.role='status';
      cursor.before(status);
    }
    if (status.textContent!==text) status.textContent=text;
    status.hidden=!text;
  }

  function syncEditorEdits() {
    const root=state.workspaceRoot;
    // Same boundary as the native bridge. In particular a browser using the
    // loopback HTTP server, a child frame or a WKWebView owns no edit lease.
    if (!root || global!==global.top || global.location.hostname!=='127.0.0.1' ||
        typeof global.chrome?.webview?.postMessage!=='function') return;
    const paths=new Map(), readers=new Map();
    const add=(name,tab,design)=>{
      const path=relPathFromAny(name);
      const key=pathKey(path);
      if (!paths.has(key)) paths.set(key,path);
      if (tab || design) readers.set(key,{key,root,revision:workspaceRevision,path:paths.get(key),
        tab:tab || readers.get(key)?.tab,design});
    };
    // Reserve before input, but only compare disk bytes when the editor has
    // an actual buffer to protect. A cancelled IME must not make it dirty.
    for (const tab of state.tabs) if (protectsEdit(tab)) add(tab.path,tab.editIntent ? null : tab);
    const designs=global.ZanDesigner?.getPendingPaths?.(root,(path,doc)=>add(path,null,doc));
    for (const path of designs || []) add(path);
    let added=readers.size;
    for (const [key,prior] of editReaders) {
      const now=readers.get(key);
      if (now && prior.revision===workspaceRevision && prior.root===root &&
          prior.tab===now.tab && prior.design===now.design && prior.path===now.path) {
        readers.set(key,prior);
        added--;
      } else {
        clearTimeout(prior.timer);
        editQueue.delete(prior);
        pendingEditReads.delete(key);
      }
    }
    editReaders=readers;
    const next={root,revision:workspaceRevision,paths};
    if (sameEdits(wantedEdits,next)) {
      if (added && sameEdits(registeredEdits,next)) checkRegisteredEdits();
      return;
    }
    if (!paths.size && !sendingEdits && (!wantedEdits || registeredEdits?.paths.size===0)) {
      wantedEdits=registeredEdits=null;
      editStatus();
      return;
    }
    wantedEdits=next;
    editStatus(paths.size?'跨窗口编辑保护待确认':'正在释放编辑保护');
    if (!sendingEdits) sendEditorEdits();
  }

  function sendEditorEdits(retry=false) {
    clearTimeout(editRetry);
    const sent=wantedEdits;
    sendingEdits=registerEditorEdits(sent,retry).finally(()=>{
      sendingEdits=null;
      if (!sameEdits(sent,wantedEdits)) return sendEditorEdits();
    });
    return sendingEdits;
  }

  async function registerEditorEdits(sent,retry) {
    const {root,revision,paths}=sent;
    let reply;
    try {
      reply=await global.zan?.updateEditorEdits?.(root,[...paths.values()]);
    } catch (error) {
      reply={error:error?.message || String(error)};
    }
    if (revision!==workspaceRevision || root!==state.workspaceRoot) return;
    if (reply?.unsupported===true || !global.zan?.updateEditorEdits) {
      if (!editsUnsupported) showDiskWarning({error:'当前窗口未连接原生编辑保护，请在提交前核对未保存的文件'});
      registeredEdits=null;
      editsUnsupported=true;
      if (sameEdits(sent,wantedEdits)) editStatus(paths.size?'跨窗口编辑保护不可用':'');
      return;
    }
    editsUnsupported=false;
    const conflicts=reply?.conflicts;
    const registered=reply?.registered===true && Array.isArray(conflicts) &&
      conflicts.every(p=>typeof p==='string' && paths.has(pathKey(p))) &&
      (reply.ok===true || conflicts.length>0);
    const previous=registeredEdits;
    registeredEdits=registered ? sent : null;
    if (sameEdits(sent,wantedEdits))
      editStatus(registered?'':paths.size?'跨窗口编辑保护未确认':'编辑保护释放未确认');
    if (!registered) {
      showDiskWarning({error:'无法确认未保存文件的跨窗口保护，请核对后再提交。'+(reply?.error || '请检查原生宿主版本')});
      // One bounded retry, including a lost final clear. Later focus or a
      // changed set can repair a longer outage without retrying on each key.
      if (sameEdits(sent,wantedEdits) && !retry) editRetry=setTimeout(()=>sendEditorEdits(true),1000);
    } else {
      if (conflicts.length) showDiskWarning({error:reply.error || 'Agent 正在提交文件，请保留编辑并核对磁盘版本'});
      // A writer may already have finished between first input and admission.
      // Recheck additions only, plus overlaps reported for previously held paths.
      const check=new Set(conflicts.map(pathKey));
      for (const key of paths.keys()) if (previous?.revision!==revision || !previous.paths.has(key)) check.add(key);
      for (const key of pendingEditReadKeys()) check.add(key);
      checkRegisteredEdits(check);
    }
  }

  // Serialize reads, not the backoff. A busy file must not hold up its
  // companion. The original deadline includes file-lane queueing and retries.
  const editQueue=new Set(), editBackoff=[200,600,1600,4000];
  let readingEdits=false;
  function checkRegisteredEdits(force) {
    if (registeredEdits?.revision!==workspaceRevision || registeredEdits.root!==state.workspaceRoot) return;
    const deadline=performance.now()+12000;
    for (const [key,reader] of editReaders) {
      if (!registeredEdits.paths.has(key) || (reader.deadline && !force?.has(key)) ||
          reader.checking || reader.external || reader.timer || editQueue.has(reader)) continue;
      // Only the initial comparison owns the backoff budget. Later user or
      // task events get one attempt, never another chain of timed retries.
      reader.attempt=pendingEditReads.get(key)===reader ? editBackoff.length : 0;
      reader.deadline=deadline;
      editQueue.add(reader);
    }
    if (editQueue.size) drainEditChecks();
  }

  async function drainEditChecks() {
    if (readingEdits) return;
    readingEdits=true;
    try {
      for (const reader of editQueue) {
        editQueue.delete(reader);
        reader.checking=recheckEditorEdit(reader).catch(()=>{
          if (liveEditReader(reader)) {
            pendingEditReads.set(reader.key,reader);
            if (reader.tab) reader.tab.agentReadPending=true;
            showDiskWarning({error:`无法核对 ${reader.path}，请保留编辑并检查磁盘版本`});
          }
        });
        try { await reader.checking; }
        finally { reader.checking=null; }
      }
    } finally { readingEdits=false; }
  }

  function scheduleEditRetry(reader) {
    const delay=editBackoff[reader.attempt++];
    if (delay===undefined || performance.now()+delay>=reader.deadline) return false;
    reader.timer=setTimeout(()=>{
      reader.timer=null;
      if (!liveEditReader(reader) || pendingEditReads.get(reader.key)!==reader) return;
      editQueue.add(reader);
      drainEditChecks();
    },delay);
    return true;
  }

  async function recheckEditorEdit(reader) {
    const {key,path,root,tab,design,deadline}=reader;
    if (!liveEditReader(reader)) return;
    const busy=()=>tab?.saving || agentWriting(path) || resolvingDisk();
    const ticket={};
    let disk;
    if (!busy()) {
      if (tab) {
        // Even an undo before the reply must leave the next activation able
        // to detect a same-time disk change without keeping the edit lease.
        tab.agentReadPending=true;
        tab.diskCheck=ticket;
      }
      disk=await readAfterAgentCommit(root,path,deadline);
      if (!liveEditReader(reader)) return;
      if (busy() || (tab && tab.diskCheck!==ticket)) disk=null;
    }
    const missing=disk?.ok===false && disk.missing===true && fileReplyMatches(disk,path) && !diskBlocked(disk);
    if (!missing && (!validFileRead(disk,path,true) || (tab?.rawDigest && !disk.rawDigest))) {
      pendingEditReads.set(key,reader);
      if (tab) tab.agentReadPending=true;
      if (disk?.pendingSave || !scheduleEditRetry(reader)) {
        showDiskWarning({error:disk?.pendingSave ? disk.error : `无法核对 ${path}，请保留编辑，在保存前检查磁盘版本`});
        if (tab) renderTabs();
        if (design) global.ZanDesigner.checkPendingDisk(root,path,undefined);
      }
      return;
    }
    pendingEditReads.delete(key);
    if (tab) {
      tab.agentReadPending=false;
      if (missing || !sameDisk(tab,disk)) {
        tab.diskChanged=tab.dirty=true;
        recovery?.edited(tab);
        changes?.notify();
        showDiskWarning({error:`磁盘上的 ${path} 已变化，已保留编辑，请在保存前核对`});
      }
      renderTabs();
    }
    if (design) global.ZanDesigner.checkPendingDisk(root,path,missing ? null : disk);
  }

  // Agent writes own paths, not editor buffers. Leave typing and undo enabled.
  const agentCommits=new Map();
  const pendingDesigns=()=>new Set((global.ZanDesigner?.getPendingPaths?.(state.workspaceRoot) || []).map(p=>pathKey(relPathFromAny(p))));
  function agentWriting(path,directory=false) {
    if (!agentCommits.size) return false;
    const key=pathKey(relPathFromAny(path)).replace(/\/+$/,'');
    for (const {entries} of agentCommits.values()) {
      if (entries.has(key)) return true;
      if (directory) for (const name of entries.keys()) if (name.startsWith(key+'/')) return true;
    }
    return false;
  }

  function prepareAgentCommit(root,paths) {
    const conflicts=[], fail=error=>({ok:false,conflicts,ticket:null,error});
    if (switchingWorkspace || !state.workspaceRoot || typeof root!=='string' ||
        pathKey(root).replace(/\/+$/,'')!==pathKey(state.workspaceRoot).replace(/\/+$/,''))
      return fail('工程已切换，请刷新后重新选择');
    if (!Array.isArray(paths)) return fail('无法确认所选文件');
    const ticket={};
    if (!paths.length) return {ok:true,conflicts,ticket};
    const entries=new Map(), tabs=new Map(state.tabs.map(t=>[pathKey(t.path),t])), designs=pendingDesigns();
    for (const name of paths) {
      const path=typeof name==='string' && relPathFromAny(name);
      if (!path || path.trim()!==path || /[:|\0]/.test(path) || path.split('/').some(s=>!s || s==='.' || s==='..'))
        return fail('请选择当前工程内的有效文件路径');
      const key=pathKey(path);
      if (entries.has(key)) continue;
      const tab=tabs.get(key), model=state.modelsByKey[key];
      const reason=agentWriting(path) ? 'Agent 正在提交该文件' :
        resolvingDisk() ? '正在处理未完成的保存' :
        tab?.saving ? '编辑器正在保存' :
        tab?.saveUncertain ? '上次保存结果待确认' :
        tab?.diskChanged || tab?.recoveryBase ? '磁盘冲突待处理' :
        tab?.dirty || tab?.editIntent ? '编辑器有未保存的修改' :
        designs.has(key) ? '设计器有未写入或正在保存的修改' : '';
      if (reason) conflicts.push({path,reason});
      entries.set(key,{path,tab,model,version:model?.getVersionId()});
    }
    if (conflicts.length) return fail(`${conflicts[0].path} ${conflicts[0].reason}，请先处理或取消勾选`);
    for (const {tab} of entries.values()) if (tab) tab.diskCheck=null;
    agentCommits.set(ticket,{root:state.workspaceRoot,revision:workspaceRevision,entries});
    return {ok:true,conflicts,ticket};
  }

  // Include queue time. Older bridges may ignore cancellation, so never apply
  // a response from a read that outlived its own deadline or the batch.
  async function readAfterAgentCommit(root,path,deadline) {
    const now=performance.now(), end=Math.min(now+5000,deadline);
    if (end<=now) return null;
    const controller=new AbortController();
    let timer;
    try {
      const expired=new Promise(resolve=>{
        timer=setTimeout(()=>{controller.abort();resolve(null);},end-now);
      });
      const disk=await Promise.race([expired,
        rpcInvoke('wb_read_file',{path,withDigest:true,expectedRoot:root},{signal:controller.signal})]);
      return performance.now()<end ? disk : null;
    } finally { clearTimeout(timer); }
  }

  async function finishAgentCommit(ticket,outcome) {
    const result={updated:[],conflicts:[],deleted:[],skipped:[]};
    const plan=agentCommits.get(ticket);
    if (!plan || plan.finishing) return result;
    plan.finishing=true;
    const current=()=>plan.revision===workspaceRevision && plan.root===state.workspaceRoot &&
      !switchingWorkspace && !resolvingDisk();
    try {
      const deadline=performance.now()+12000;
      for (const [key,entry] of plan.entries) {
        const {path,tab}=entry;
        // A lost receipt permits a read, never a second write. A reopened or
        // renamed tab belongs to a different operation even at the same path.
        const matches=()=>current() && state.tabs.find(t=>pathKey(t.path)===key)===tab &&
          !tab?.saving && (!tab || (state.modelsByKey[key]===entry.model && !entry.model?.isDisposed()));
        if ((outcome!=='committed' && outcome!=='unknown') || !matches()) {
          result.skipped.push(path);
          continue;
        }
        // Closed non-source files have neither a buffer nor a local index to refresh.
        if (!tab && (outsideProject(path) || !/\.(zan|html?)$/i.test(path))) continue;
        const disk=await readAfterAgentCommit(plan.root,path,deadline);
        const missing=disk?.ok===false && disk.missing===true && fileReplyMatches(disk,path) && !diskBlocked(disk);
        if (!matches()) {
          result.skipped.push(path);
          continue;
        }
        const edited=tab && (tab.dirty || tab.diskChanged || tab.saveUncertain || entry.model?.getVersionId()!==entry.version);
        if (!missing && (!validFileRead(disk,path,true) || (tab?.rawDigest && !disk.rawDigest))) {
          if (tab) tab.agentReadPending=true;
          if (edited) result.conflicts.push({path,reason:'未能核对磁盘版本，已保留提交期间的编辑'});
          result.skipped.push(path);
          continue;
        }
        if (tab) tab.agentReadPending=false;
        if (state.indexing) invalidIndexPaths.add(key);
        const changed=tab && (missing || !sameDisk(tab,disk));
        if (edited) {
          if (missing) {
            tab.dirty=true;
            onFileDeleted(path,true);
          } else if (changed) {
            tab.diskChanged=tab.dirty=true;
            syncEditorEdits();
            recovery?.edited(tab);
            changes?.notify();
            renderTabs();
          }
          result.conflicts.push({path,reason:missing?'文件已删除，已保留新编辑':'已保留提交期间的编辑，请核对磁盘版本'});
        } else if (missing) {
          onFileDeleted(path,true);
          result.deleted.push(path);
        } else if (!tab || changed) {
          if (!tab) indexTab({path,content:disk.content});
          else applyDiskRead(tab,disk);
          result.updated.push(path);
        }
      }
      if (current() && (outcome==='committed' || outcome==='unknown')) {
        for (const key of pendingDesigns()) {
          const entry=plan.entries.get(key);
          if (entry && !result.conflicts.some(c=>pathKey(c.path)===key))
            result.conflicts.push({path:entry.path,reason:'提交期间设计器有新编辑，已保留画布，请核对磁盘版本'});
        }
      }
      return result;
    } finally {
      agentCommits.delete(ticket);
      scheduleModelTrim();
    }
  }

  async function saveTab(tab, batch) {
    if (!tab) return;
    if (agentWriting(tab.path)) {
      global.showToast?.('Agent 正在提交该文件，请稍后再保存');
      return false;
    }
    if (resolvingDisk()) {
      global.showToast?.('正在处理保存记录，请稍后再保存');
      return false;
    }
    if (switchingWorkspace) {
      global.showToast?.('正在切换工程，请稍后再保存');
      return false;
    }
    const requested=tab.content, path=tab.path;
    while (tab.saving) {
      if (!await tab.saving || !state.tabs.includes(tab) || tab.path!==path || tab.content!==requested) return false;
      if (!tab.dirty) return true;
    }
    const revision=workspaceRevision;
    let saved=false;
    tab.diskCheck=null;
    tab.saving=writeTab(tab,false,batch);
    syncEditorEdits();
    renderTabs();
    changes?.notify();
    try {
      saved=!!await tab.saving;
      return saved && !tab.dirty;
    }
    finally {
      tab.saving=null;
      if (state.tabs.includes(tab)) {
        syncEditorEdits();
        recovery?.edited(tab);
        renderTabs();
        changes?.notify();
        notifySaveFinished(revision,[path],saved && tab.path===path);
      }
    }
  }

  // A BOM is the only difference between the two hashes of a disk snapshot.
  // A recreated file is new and must not inherit a deleted file's BOM.
  function savedVersion(reply,{expectedDigest,expectedRaw}) {
    if (!validByteVersion(reply,!!expectedRaw)) return false;
    if (!expectedRaw) return true;
    const bom=expectedRaw!=='missing' && !sameSha(expectedDigest,expectedRaw);
    return reply.bom===bom;
  }

  async function utf8Digest(text) {
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  }

  // Only on a lost receipt. The requested text and inherited encoding must
  // identify exactly the file we read back, even if the user has typed since.
  async function matchesSavedFile(disk,content,baseline) {
    if (disk.content!==content || !savedVersion(disk,baseline)) return false;
    if (!disk.rawDigest || !global.crypto?.subtle) return true;
    try {
      return sameSha(await utf8Digest(content),disk.digest) &&
        (!disk.bom || sameSha(await utf8Digest('\uFEFF'+content),disk.rawDigest));
    } catch { return false; }
  }

  function confirmedConflict(res,disk,readable,{expectedDigest,expectedRaw},path) {
    if (res?.conflict!==true || !fileReplyMatches(res,path) || diskBlocked(disk)) return false;
    if (res.missing) {
      return disk?.ok===false && fileReplyMatches(disk,path) &&
        (disk.missing===true || (disk.missing===undefined && !disk.error && res.diskDigest==='missing')) &&
        (!expectedDigest || res.diskDigest==='missing') &&
        ((!expectedRaw && res.diskRawDigest===undefined) || (res.diskRawDigest==='missing' && res.diskBom===false));
    }
    if (!readable || (expectedDigest && disk.digest!==res.diskDigest && !sameSha(disk.digest,res.diskDigest))) return false;
    if (!expectedRaw && !disk.rawDigest && res.diskRawDigest===undefined) return true;
    return sameSha(disk.rawDigest,res.diskRawDigest) && disk.bom===res.diskBom;
  }

  // Both grouped saves and detached single files use wb_lsp_save_batch.
  // An ordinary error (including an incomplete rollback) proves nothing
  // about disk state unless the host explicitly confirms rejection.
  function batchRefusal(reply,files) {
    const blocked=diskBlocked(reply);
    if (!blocked && !reply?.conflict && !reply?.saveRejected) return;
    const conflictPath=reply.conflict===true && files.find(f=>f.path===reply.path)?.path;
    if (reply.ok!==false || reply.items!==undefined || reply.pending===true ||
        (reply.conflict && !conflictPath) || (!blocked && !conflictPath && reply.saveRejected!==true))
      return Object.assign(Error('保存回执不一致，请核对磁盘内容'),{saveUncertain:true});
    return Object.assign(Error(reply.error || (conflictPath ? `${conflictPath} 已在磁盘上变化` : '暂时无法保存，请核对后重试')),
      {saveRejected:true,conflictPath});
  }

  async function writeTab(tab, force, batch, baseline=saveBaseline(tab), recovered=tab.recoveryBase && tab.recoveryPoint) {
    const {expectedDigest}=baseline;
    const path = tab.path;
    const root=state.workspaceRoot;
    const content = tab.content;
    const deletion=tab.deletion;
    const current=()=>root===state.workspaceRoot && state.tabs.includes(tab) && path===tab.path && deletion===tab.deletion;
    if (shouldSyncBeforeSave(tab)) await ensureDocument(tab);
    if (!current()) return false;
    // Older hosts have no digest. Keep their batch and task-document preflight.
    if (!expectedDigest && (batch || (!force && /^tasks\.md$/i.test(path)))) {
      const disk = await rpcInvoke('wb_read_file', {path,expectedRoot:root});
      if (!current()) return false;
      const readable=validFileRead(disk,path);
      if (!readable || disk.content !== tab.savedContent) {
        tab.diskChanged = tab.dirty = true;
        changes?.notify();
        if (!batch && readable && getActiveTab()===tab && tab.content===content &&
            global.confirm?.('TASKS.md 的磁盘内容已变化。确定用当前编辑器内容覆盖吗？') &&
            current() && getActiveTab()===tab && tab.content===content) return writeTab(tab,true,false);
        appendRunOutput(`[保存冲突] ${path} 已变化或不可读，请检查后单独保存`);
        return false;
      }
    }
    if ((batch || force) && tab.content!==content) return false;
    // wb_lsp_save implicitly opens an unknown Zan document via DidChange.
    // The journaled one-file transaction has the same raw conflict contract
    // and, with editor=false, never notifies the parent language server.
    const detached=/\.zan$/i.test(path) && outsideProject(path);
    let res;
    if (detached) {
      // A failed listing cannot establish batch capability. A single explicit
      // save can still request the guarded transaction with a pinned root and
      // both hashes. Never fall back to an implicit LSP open on failure.
      const cold=!projectDirs && saveMode==='unknown' && root && !batch &&
        ((isSha(expectedDigest) && isSha(baseline.expectedRaw)) ||
         (force && expectedDigest==='missing' && baseline.expectedRaw==='missing'));
      if ((!cold && saveMode!=='batch') || !expectedDigest) {
        global.showToast?.('无法确认文件保存基线，请刷新工程文件树后重试','warning');
        return false;
      }
      const files=[{path,content,...baseline}];
      const reply=await rpcInvoke('wb_lsp_save_batch',{op:'save',editor:false,expectedRoot:root,files});
      if (!current()) return false;
      const refusal=batchRefusal(reply,files);
      if (refusal && !refusal.conflictPath) {
        if (refusal.saveUncertain) tab.saveUncertain=tab.dirty=true;
        appendRunOutput(`[保存暂停] ${path}　${refusal.message}`);
        global.showToast?.(refusal.message,'warning');
        return false;
      }
      res=reply?.ok && !reply.conflict && !diskBlocked(reply) && reply.items?.length===1
        ? {...reply.items[0],ok:true} : reply;
    } else {
      res = await rpcInvoke("wb_lsp_save", {
        path, content, expectedRoot:root, ...baseline,
        ...saveDocumentVersion(tab,content,0),
        expectedMtime: tab.mtime || 0,
        force: !!force
      });
    }
    if (!current()) return false;
    // A rejected write is definitive. Even identical text may be the probe's
    // temporary copy. Never reconcile it as a lost acknowledgement.
    if (diskBlocked(res)) {
      appendRunOutput(`[保存暂停] ${path}　${res.error}`);
      global.showToast?.(res.error,'warning');
      return false;
    }
    // A dropped reply can mean either side of the atomic replacement. Never
    // replay a write. Reconcile against the requested snapshot, not live text.
    if (res?.ok!==true || res.conflict || !fileReplyMatches(res,path) || res.data!==undefined ||
        !savedVersion(res,baseline) ||
        (expectedDigest && (!res.path || typeof res.digest!=='string' || !res.digest))) {
      const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:root,withDigest:true});
      if (!current()) return false;
      const readable=validFileRead(disk,path,!!expectedDigest) && (!baseline.expectedRaw || !!disk.rawDigest);
      const matched=readable && !(res?.conflict && (force || baseline.expectedRaw)) &&
        await matchesSavedFile(disk,content,baseline);
      if (!current()) return false;
      if (matched) {
        if (detached) {
          const check=await rpcInvoke('wb_lsp_save_batch',{op:'inspect',expectedRoot:root});
          if (!current()) return false;
          if (!check?.ok || diskBlocked(check) || check.pending!==false) {
            tab.saveUncertain=tab.dirty=true;
            global.showToast?.(check?.error || '请按 Ctrl+Q 处理未完成的保存','warning');
            return false;
          }
        }
        res=disk;
      } else {
        if (!readable) {
          tab.saveUncertain=tab.dirty=true;
        } else if (!sameDisk(tab,disk)) {
          tab.diskChanged=tab.dirty=true;
        }
        if (!confirmedConflict(res,disk,readable,baseline,path)) {
          const reason=diskBlocked(disk) ? disk.error : res?.conflict ? '磁盘文件再次变化或无法核对，请重新检查' :
            !readable ? '未能确认磁盘内容，请检查文件后重新保存' : res?.error || '磁盘内容与保存请求不一致';
          appendRunOutput(`[保存失败] ${path}: ${reason}`);
          if (!batch) global.showToast?.(`保存失败，已保留编辑。${reason}`,'error');
          return false;
        }
      }
    }
    if (res?.conflict) {
      tab.diskChanged = tab.dirty = true;
      changes?.notify();
      if (batch || force) {
        appendRunOutput(`[保存冲突] ${path} 已在磁盘上修改，请单独检查后保存`);
        if (!batch) global.showToast?.('文件再次变化，未覆盖磁盘内容，请重新检查','warning');
        return false;
      }
      if (getActiveTab()!==tab || tab.content!==content) return false;
      const question=res.missing ? `「${tab.name}」已被删除，确定用编辑器内容重新创建吗？` :
        `磁盘上的「${tab.name}」已被外部修改，确定用当前编辑器内容覆盖磁盘文件吗？`;
      if (global.confirm?.(question) && current() && getActiveTab()===tab && tab.content===content) {
        const confirmed={expectedDigest:res.diskDigest};
        if (res.diskRawDigest) confirmed.expectedRaw=res.diskRawDigest;
        return writeTab(tab,true,false,confirmed,recovered);
      }
      return;
    }
    return acceptSave(tab,path,content,res,batch,recovered,force);
  }

  function acceptSave(tab,path,content,res,batch,recovered,force=false) {
    // Saving a version before the restore does not approve the redo branch.
    // Redo can also reactivate that branch while the receipt is in flight.
    const unchanged=tab.recoveryPoint && !force && content===tab.savedContent &&
      sameSha(tab.digest,res.digest) && (!tab.rawDigest || sameSha(tab.rawDigest,res.rawDigest));
    tab.savedContent = content;
    if (!tab.recoveryPoint || (tab.recoveryPoint===recovered && !unchanged))
      tab.recoveryPoint=tab.recoveryBase=tab.recoveryRawBase=null;
    rememberDisk(tab,res);
    tab.saveUncertain=false;
    tab.diskChanged=!!tab.recoveryBase;
    tab.dirty=tab.diskChanged || tab.content!==content;
    if (res.mtime) tab.mtime = res.mtime;
    if (/^tasks\.md$/i.test(path)) global.dispatchEvent(new Event('zan-tasks-saved'));
    else if (/^(src|tests|web)\//i.test(path)) global.dispatchEvent(new CustomEvent('zan-delivery-saved',{detail:path}));
    if (/\.(zan|proj|html?)$/i.test(path)) {
      if (batch) { resetProjectCheck(); renderProblemsPanel(); }
      else queueProjectCheck();
    }
    if (!batch) global.showToast?.(tab.dirty ? `${tab.name} 仍有新修改未保存` : "✓ 已保存 " + tab.name);
    indexTab(tab);
    if (tab === getActiveTab() && !outsideProject(tab.path)) refreshSymbols(tab);
    return true;
  }

  // Unknown until this workspace supplies a listing. Only a successful
  // unscoped, standalone editor listing uses the old per-file save path.
  let savingAll = false, saveMode = 'unknown';
  const needsSaveGroup=entries=>entries.length>1 && saveMode!=='standalone';
  async function commitFiles(root,files,editor=false) {
    if (resolvingDisk()) throw Error('正在处理保存记录，请稍后再保存');
    if (files.some(f=>agentWriting(f.path))) throw Error('Agent 正在提交关联文件，请稍后再保存');
    if (saveMode!=='batch' || root!==state.workspaceRoot) throw Error('工程已切换或当前版本不支持关联保存');
    const revision=workspaceRevision;
    const reply=await rpcInvoke('wb_lsp_save_batch',{op:'save',expectedRoot:root,files,editor});
    if (root!==state.workspaceRoot || revision!==workspaceRevision) throw Error('工程已切换，请核对原工程');
    const refusal=batchRefusal(reply,files);
    if (refusal) throw refusal;
    if (reply?.ok===true && Array.isArray(reply.items) && reply.items.length===files.length &&
        files.every((file,i)=>reply.items[i]?.path===file.path && isSha(reply.items[i].digest) &&
          savedVersion(reply.items[i],file))) return reply.items;
    // A transport failure is not evidence that the write failed. Do not retry.
    const uncertain=message=>Object.assign(Error(message),{saveUncertain:true});
    const rows=[];
    for (const file of files) {
      const {path,content}=file;
      const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:root,withDigest:true});
      if (diskBlocked(disk)) throw uncertain(disk.error);
      if (!validFileRead(disk,path,true) || !await matchesSavedFile(disk,content,file) ||
          root!==state.workspaceRoot || revision!==workspaceRevision)
        throw uncertain(reply?.error || `无法确认 ${path} 的保存结果，请核对磁盘内容`);
      rows.push(disk);
    }
    const check=await rpcInvoke('wb_lsp_save_batch',{op:'inspect',expectedRoot:root});
    if (root!==state.workspaceRoot || revision!==workspaceRevision) throw Error('工程已切换，请核对原工程');
    if (!check?.ok || diskBlocked(check) || check.pending!==false) throw uncertain(check?.error || '请按 Ctrl+Q 处理未完成的保存');
    return rows;
  }

  async function saveGroup(entries,report) {
    if (saveMode!=='batch') {
      const message='尚未确认工程的关联保存能力，未写入任何文件。请刷新文件树后再试。';
      appendRunOutput(message);
      global.showToast?.(message,'warning');
      return false;
    }
    const root=state.workspaceRoot, revision=workspaceRevision;
    const current=()=>root===state.workspaceRoot && revision===workspaceRevision;
    const snapshots=entries.map(({tab})=>({deletion:tab.deletion,recovered:tab.recoveryBase && tab.recoveryPoint}));
    const valid=()=>current() && !switchingWorkspace && !resolvingDisk() && !global.ZanDesigner?.isSaving?.() &&
      entries.every(({tab,path,content},i)=>state.tabs.includes(tab) && tab.path===path && tab.content===content &&
        tab.deletion===snapshots[i].deletion);
    if (!valid() || entries.some(({tab})=>tab.saving || agentWriting(tab.path))) {
      global.showToast?.('有文件正在保存或已变化，请核对后再保存');
      return false;
    }
    const run=async()=>{
      let submitted=false;
      try {
        for (const {tab} of entries) {
          if (shouldSyncBeforeSave(tab)) await ensureDocument(tab);
        }
        if (!valid() || entries.some(({tab},i)=>(tab.recoveryBase && tab.recoveryPoint)!==snapshots[i].recovered))
          throw Error('保存前编辑内容已变化，请重新保存');
        const files=entries.map(({tab,path,content})=>({path,content,...saveBaseline(tab),
          ...saveDocumentVersion(tab,content,-1)}));
        submitted=true;
        const rows=await commitFiles(root,files,true);
        if (!current()) return false;
        for (const [i,{tab,path,content}] of entries.entries()) {
          if (state.tabs.includes(tab) && tab.path===path && tab.deletion===snapshots[i].deletion)
            acceptSave(tab,path,content,rows[i],true,snapshots[i].recovered);
        }
        return true;
      } catch (error) {
        if (!current()) return false;
        appendRunOutput(`[关联保存失败] ${error.message}`);
        global.showToast?.(error.message,'error');
        // A native conflict rejects the whole transaction. Only an unknown
        // outcome requires keeping every path protected, even after undo.
        for (const {tab,path} of entries) {
          if (!state.tabs.includes(tab) || tab.path!==path) continue;
          if (path===error.conflictPath) tab.diskChanged=tab.dirty=true;
          else if (submitted && !error.saveRejected) tab.saveUncertain=tab.dirty=true;
        }
        report?.(error.conflictPath ? `${error.conflictPath} 已在磁盘上变化，本组未保存。请取消后核对并单独保存。` : error.message);
        return false;
      }
    };
    const job=Promise.resolve().then(run);
    let saved=false;
    for (const {tab} of entries) {tab.diskCheck=null;tab.saving=job;}
    syncEditorEdits();
    renderTabs();changes?.notify();
    try {
      saved=await job;
      if (!saved) return false;
      if (valid() && entries.every(({tab})=>!tab.dirty)) return true;
      const changed=entries.filter(({tab})=>tab.dirty).map(({path})=>path);
      appendRunOutput(`[仍有新编辑] ${changed.join('、')}`);
      global.showToast?.('已保存提交时的内容，后续编辑仍未保存','warning');
      report?.('已保存提交时的内容，仍有新编辑或文件状态已变化。请取消后核对。');
      return false;
    }
    finally {
      for (const {tab} of entries) {
        if (tab.saving===job) tab.saving=null;
        if (state.tabs.includes(tab)) recovery?.edited(tab);
      }
      syncEditorEdits();
      renderTabs();changes?.notify();queueProjectCheck();
      notifySaveFinished(revision,entries.map(e=>e.path),saved);
    }
  }

  function savePreview(plan) {
    const kind=plan.kind ?? 'editor';
    const titles={probe:'Agent 临时验证暂存',commit:'Agent 正式提交',editor:'编辑器关联保存'};
    if (!Object.hasOwn(titles,kind) || !Array.isArray(plan.items) || !plan.items.length ||
        typeof plan.version!=='string' || !plan.version || plan.items.some(f=>!f || typeof f.path!=='string' ||
          !f.path || !['external','original','saved'].includes(f.state))) return null;
    const conflict=plan.conflict || plan.items.some(f=>f.state==='external');
    const lines=plan.items.map(({path,state,created,deleted})=>{
      const action=deleted?'删除':created?'新增':'修改';
      const status=state==='external'?'外部修改，不能还原':state==='original'?'未变更':
        deleted?'已删除，还原将恢复原文件':created?'已创建，还原将删除新文件':'已写入，还原将撤销修改';
      return `${action}　${path}　${status}`;
    });
    const deleted=plan.items.filter(f=>f.deleted && f.state==='saved').length;
    const created=plan.items.filter(f=>f.created && f.state==='saved').length;
    const heading=`${titles[kind]}中断 · 共 ${lines.length} 个文件`;
    const risk=[
      kind==='probe'?'磁盘上可能有仅供验证的临时内容，保留会让这些内容留在工程中。':
        kind==='commit'?'正式提交可能只完成了一部分，保留可能导致文件版本不一致。':'这组编辑可能只保存了一部分。',
      deleted && `已删除 ${deleted} 个文件。还原将恢复原件，保留将维持删除。`,
      created && `已新增 ${created} 个文件。还原将删除这些新文件。`,
      conflict && '存在外部修改，已禁止整组还原。'
    ].filter(Boolean).join('\n');
    return {heading,risk,lines,conflict};
  }

  async function resolveSave(op='restore') {
    const root=state.workspaceRoot, revision=workspaceRevision;
    if (switchingWorkspace || resolution?.revision===revision) return global.showToast?.('正在切换工程或核对保存记录，请稍后重试');
    const ticket=resolution={revision,writing:false};
    const current=()=>ticket===resolution && revision===workspaceRevision && root===state.workspaceRoot && !switchingWorkspace;
    const invoke=(action,version)=>rpcInvoke('wb_lsp_save_batch',{op:action,version,expectedRoot:root});
    const warn=message=>global.showToast?.(message,'warning');
    try {
      const plan=await invoke('inspect');
      if (!current()) return;
      if (plan?.ok!==true || diskBlocked(plan)) return warn(plan?.error || '无法核对保存记录，请稍后重试');
      if (plan.pending===false) return global.showToast?.('没有未完成的保存');
      const view=plan.pending===true && savePreview(plan);
      if (!view) return warn('保存记录不完整，未执行操作');
      const {heading,risk,lines,conflict}=view;
      appendRunOutput(`[${heading}] ${root}\n${risk}\n${lines.join('\n')}`);
      const keep=op==='keep';
      const paths=new Set(plan.items.map(f=>pathKey(f.path)));
      const related=()=>state.tabs.filter(t=>paths.has(pathKey(t.path)));
      const relatedDesigns=()=>[...pendingDesigns()].filter(key=>paths.has(key));
      const busy=()=>savingAll || global.ZanDesigner?.isSaving?.() || related().some(t=>t.saving) ||
        plan.items.some(f=>agentWriting(f.path));
      const unsettled=()=>related().some(t=>t.dirty || t.diskChanged || t.saveUncertain);
      if (op==='inspect' || (!keep && conflict)) {
        switchBottomTab('output');
        return global.showToast?.(conflict?'有外部修改，请核对输出和磁盘文件后再决定是否保留':'完整清单见输出。按 Ctrl+Q 选择还原或保留。',conflict?'warning':'info');
      }
      if (busy()) return warn('文件正在保存，请稍后重新核对');
      if (!keep && relatedDesigns().length) return warn('设计器有相关文件尚未写入，请先核对并处理画布，再还原');
      if (!keep && unsettled()) return warn('相关文件有未保存的编辑或冲突，请先备份并处理编辑，再还原');
      const question=keep?'保留当前磁盘版本并永久清除这组备份？此后无法用此记录还原。':
        '将整组文件还原至操作前？已写入的内容将被撤销，成功后将清除备份。';
      const message=[heading,root,risk,question,keep && unsettled() && '未保存的编辑将留在编辑器中，不会写入磁盘。',
        keep && relatedDesigns().length>0 && '设计器画布将保留，未保存的修改不会写入磁盘，请先核对关联文件。',
        '请先关闭其他正在编辑本工程的窗口。',...lines.slice(0,12),
        lines.length>12 && '其余文件见输出。可取消后先核对完整清单。'].filter(Boolean).join('\n');
      if (!global.confirm?.(message) || !current()) return;
      if (!keep && relatedDesigns().length) return warn('确认期间设计器有新编辑，未还原，请先核对画布');
      if (busy() || (!keep && unsettled())) return warn('文件状态已变化，请重新核对');
      ticket.writing=true;
      for (const tab of related()) tab.diskCheck=null;
      const result=await invoke(op,plan.version);
      if (!current()) return;
      if (result?.ok!==true || result.resolved!==true) return warn(result?.error || '未能确认处理结果，请重新检查保存记录');
      ticket.writing=false;
      // Recheck both outcomes. A buffer edited during the RPC stays dirty and
      // keeps its old digest, so saving still requires a fresh conflict check.
      el('btnRefreshFiles')?.click();
      await checkExternalChanges(related().map(t=>t.path));
      if (!current()) return;
      const designs=relatedDesigns();
      if (designs.length) checkRegisteredEdits(new Set(designs));
      global.showToast?.(keep?'已保留磁盘版本并清除保存记录':'已还原这组文件');
    } finally {
      if (ticket===resolution) resolution=null;
    }
  }

  async function saveAllFiles() {
    if (savingAll || resolvingDisk() || global.ZanDesigner?.isSaving?.()) {
      global.showToast?.('正在保存文件，请稍后再试');
      return false;
    }
    const pending = state.tabs.filter(pendingSave).map(tab=>({tab,path:tab.path,content:tab.content}));
    if (!pending.length) {global.showToast?.('所有文件均已保存');return true;}
    savingAll = true;
    const root = state.workspaceRoot;
    try {
      if (needsSaveGroup(pending)) {
        if (!await saveGroup(pending)) return false;
        if (hasPendingEdits()) {
          global.showToast?.('保存期间出现新编辑，请再次保存','warning');
          return false;
        }
        global.showToast?.(`已保存 ${pending.length} 个文件`);
        return true;
      }
      const failed=new Set(), saved=new Set(), skipped=new Set();
      for (const {tab,path,content} of pending) {
        if (root!==state.workspaceRoot) return false;
        if (!state.tabs.includes(tab) || tab.path!==path || tab.content!==content || !pendingSave(tab)) {
          appendRunOutput(`[跳过保存] ${path} 已关闭或内容、路径已变化，请重新检查`);
          skipped.add(tab);
          continue;
        }
        if (await saveTab(tab, true)) saved.add(tab);
        else {
          if (tab.content!==content) appendRunOutput(`[未保存] ${path} 保存期间内容已变化`);
          failed.add(tab);
        }
      }
      if (root!==state.workspaceRoot) return false;
      for (const tab of state.tabs) if (pendingSave(tab)) {
        saved.delete(tab);
        if (!skipped.delete(tab) && !failed.has(tab)) appendRunOutput(`[未保存] ${tab.path} 尚有修改或保存未完成`);
        failed.add(tab);
      }
      const summary=[`已保存 ${saved.size} 个文件`];
      if (failed.size) summary.push(`${failed.size} 个未保存`);
      if (skipped.size) summary.push(`${skipped.size} 个已跳过`);
      if (failed.size || skipped.size) summary.push('请查看输出');
      global.showToast?.(summary.join('，'));
      return !failed.size && !skipped.size && !hasPendingEdits();
    } finally {
      savingAll = false;
      if (root === state.workspaceRoot && pending.some(({path}) => /\.(zan|proj|html?)$/i.test(path))) queueProjectCheck();
    }
  }

  async function prepareBuild() {
    if (switchingWorkspace) return false;
    if(global.taskRecheckRunning?.()) {
      global.showToast?.('请先停止或等待任务复测结束','warning');
      return false;
    }
    if (!hasPendingEdits()) return true;
    if (await saveAllFiles() && !hasPendingEdits()) return true;
    switchBottomTab('output');
    global.showToast?.('存在未保存的修改，已取消本次构建');
    return false;
  }

  async function formatActiveFile() {
    if (state.editor) {
      state.editor.focus();
      const act = state.editor.getAction("editor.action.formatDocument");
      const tab = getActiveTab();
      if (act && tab && act.isSupported()) {
        await act.run();
        if (tab!==getActiveTab()) return false;
        global.ZanLocalAgent?.capture({op:'format',path:tab.path});
        return true;
      }
    }
  }



  // This Monaco build defers automatic lightbulb results by 500 ms after
  // Ctrl+. and can then cancel a newer manual request, even across models.
  // Its public provider API has no way to reject a delayed state transition.
  function guardAutomaticCodeActions(editor) {
    const controller = editor.getContribution('editor.contrib.codeActionController');
    const model = controller?._model;
    if (typeof model?.setState !== 'function') return;
    const setState = model.setState;
    const triggers = state.monaco.languages.CodeActionTriggerType;
    let pending = null;
    model.setState = function(next, ...args) {
      if (next?.trigger?.type === triggers.Auto && next.actions &&
          (pending || !editor.getSelection()?.getStartPosition().equals(next.position))) {
        next.actions.then(actions => actions.dispose(), () => {});
        return;
      }
      pending = next?.trigger?.type === triggers.Invoke ? next : null;
      if (pending) {
        const done = () => { if (pending === next) pending = null; };
        next.actions.then(done, done);
      }
      return setState.call(this, next, ...args);
    };
  }

  let markEditorReady;
  const editorReady=new Promise(resolve=>{markEditorReady=resolve;});
  let commandHub;
  function setupCommands(editor){
    const click=id=>()=>el(id)?.click();
    const action=id=>()=>editor.getAction(id)?.run();
    const pane=name=>()=>switchBottomTab(name);
    const commands=[
      ['导航','转到工程符号','Ctrl+T',()=>openQuickOpen(true),'symbol'],
      ['导航','打开文件或跳转行号','Ctrl+P',()=>openQuickOpen(),'file'],
      ['导航','所有打开的文件',openTabsShortcut,()=>openTabs?.fromCommand(),'tabs 打开的标签页'],
      ['导航','转到定义','F12',triggerDefinition,'definition'],
      ['导航','原地预览定义','Alt+F12',action('editor.action.peekDefinition')],
      ['导航','转到实现','Ctrl+F12',action('editor.action.goToImplementation')],
      ['导航','查找所有引用','Shift+F12',()=>triggerReferences(),'references'],
      ['导航','原地预览引用','Alt+Shift+F12',action('zan.peekReferences')],
      ['导航','回到上次编辑位置','Ctrl+Shift+Backspace',()=>navigation.go('edit')],
      ['分析','代码关系与调用层次','Alt+Shift+H',()=>showRelations()],
      ['分析','查看影响范围','Alt+Shift+I',()=>showRelations(currentLocation(),true)],
      ['分析','打开改动清单','',pane('changes')],
      ['分析','将光标处的影响范围加入改动清单','',()=>collectImpact()],
      ['编辑','Markdown 切换源码与预览','Ctrl+Shift+V',markdown.toggle],
      ['分析','跨项目 HTTP 接口','Alt+Shift+J',()=>global.ZanHttpPanel.open(currentLocation())],
      ['分析','项目图谱与代码热点','Alt+Shift+G',()=>openProjectMap(currentLocation())],
      ['分析','工程类视图','Ctrl+Alt+C',()=>showClassView()],
      ['分析','打开问题诊断','Ctrl+Shift+M',pane('problems')],
      ['分析','下一个问题','F8',()=>navigateProblem(1)],['分析','上一个问题','Shift+F8',()=>navigateProblem(-1)],
      ['编辑','重命名符号','F2',previewRename,'rename'],
      ['编辑','快速修复和重构','Ctrl+.',action('editor.action.quickFix')],
      ['编辑','提取方法','Ctrl+Alt+M',()=>previewExtraction('method')],
      ['编辑','提取局部变量','Ctrl+Alt+V',()=>previewExtraction('local')],
      ['编辑','格式化当前文件','Ctrl+K Ctrl+D',formatActiveFile],
      ['编辑','工程全文搜索','Ctrl+Shift+F',()=>openProjectSearch()],
      ['编辑','全部保存','Ctrl+Shift+S',saveAllFiles],
      ['编辑','本地代码草稿与恢复','',()=>recovery ? recovery.show() : global.showToast?.('草稿恢复尚未启用，请刷新文件树后再试')],
      ['编辑','处理未完成的保存 · 还原整组文件','',()=>resolveSave('restore'),'Agent 验证暂存 正式提交'],
      ['编辑','预览未完成的保存 · 查看文件清单','',()=>resolveSave('inspect'),'处理未完成的保存 Agent 验证暂存 正式提交'],
      ['编辑','保留磁盘版本并清除保存记录','',()=>resolveSave('keep'),'处理未完成的保存 Agent 验证暂存 正式提交'],
      ['工程','新建目录、代码或窗口','Ctrl+Shift+A',click('btnNewProjectFile')],
      ['工程','检查工程','',click('btnBuildCheck')],['工程','工程配置与签名','',click('btnProjectConfig')],
      ['工程','发布工作室','',click('btnPublishProject'),'publish'],
      ['运行','构建并运行','Ctrl+F5',click('btnRunProject')],
      ['调试','启动或继续调试','F5',()=>el(state.dapStatus.paused?'btnDbgContinue':'btnDebugProject').click()],
      ['调试','分析暂停现场','',click('btnDbgAnalyze')],
      ['调试','保存并重启调试','Ctrl+Shift+F5',click('btnDbgRestart')],
      ['调试','停止调试','Shift+F5',click('btnDbgStop')],
      ['调试','切换当前行断点','F9',action('zan.toggleBreakpoint')],
      ['调试','所有断点','Ctrl+Alt+B',pane('breakpoints')],['调试','调用栈与变量','',pane('debug')],
      ['调试','添加到监视','',action('zan.addWatch')],['调试','运行与调试输出','',pane('output')],
      ['视图','切换伴生视图','Ctrl+Alt+O',click('btnSwitchCompanion')],
      ['视图','在窗口设计器中打开','Ctrl+Alt+Shift+D',click('btnOpenInDesigner')],
      ['视图','切换亮色和暗色主题','',click('btnToggleTheme')],['视图','展开或收起底部面板','',click('btnToggleEditorDrawer')]
    ];
    return tools.setup({el,editor,commands,rpc:rpcInvoke,location:currentLocation,refresh:presentationChanged,models:()=>Object.values(state.modelsByKey),
      indexing:()=>state.indexing,root:()=>state.workspaceRoot,flush:flushPendingIndexEdits,
      read:prepareWorkspaceEdits,preview:renderRenamePreview,apply:files=>{
        for(const file of files){
          const tab=state.tabs.find(t=>pathKey(t.path)===pathKey(file.path));
          if(tab!==file.tab || (tab?.content ?? global.ZanRelations.sourceOf(file.path))!==file.source ||
             (tab && tab.savedContent!==file.disk.content)) throw Error(`${file.path} 已变化，请重新预览`);
        }
        commitRename(files);
        if(!files.some(f=>f.tab===getActiveTab())) activateTab(files[0].path);
      }});
  }

  function createMonacoInstance(monaco) {
    state.monaco = monaco;
    registerZanMonacoLanguage(monaco);

    const container = el("monacoEditorContainer");
    if (!container) return;

    const initTheme = (document.documentElement.dataset.theme === "light") ? "zan-light" : "zan-dark";
    const ed = monaco.editor.create(container, {
      value: "",
      language: "zan",
      theme: initTheme,
      automaticLayout: true,
      fixedOverflowWidgets: true,
      glyphMargin: true,
      folding: true,
      minimap: { enabled: true },
      fontSize: 13,
      lineHeight: 20,
      fontFamily: "Consolas, 'Cascadia Code', 'JetBrains Mono', 'Courier New', monospace",
      tabSize: 4,
      insertSpaces: true,
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      bracketPairColorization: { enabled: false },
      inlayHints: { enabled: "on" },
      "semanticHighlighting.enabled": true,
      quickSuggestions: { other: true, comments: false, strings: false },
      quickSuggestionsDelay: 40,
      suggestOnTriggerCharacters: true,
      acceptSuggestionOnCommitCharacter: true,
      acceptSuggestionOnEnter: "on",
      tabCompletion: "on",
      wordBasedSuggestions: "off",
      parameterHints: { enabled: true, cycle: true },
      suggest: {
        preview: true,
        showInlineDetails: true,
        snippetsPreventQuickSuggestions: false,
        filterGraceful: true,
        localityBonus: true
      },
      autoClosingBrackets: "always",
      autoClosingQuotes: "always",
      formatOnType: true
    });
    state.editor = ed;
    markdown.bind();
    commandHub=setupCommands(ed);
    const ctrl=monaco.KeyMod.CtrlCmd, keys=monaco.KeyCode;
    ed.addCommand(monaco.KeyMod.chord(ctrl|keys.KeyK,ctrl|keys.KeyD),formatActiveFile);
    ed.addCommand(monaco.KeyMod.chord(ctrl|keys.KeyR,ctrl|keys.KeyR),previewRename,'editorLangId == zan');
    ed.addAction({id:'zan.appendParameter',label:'新增方法参数并更新调用处',contextMenuGroupId:'1_modification',contextMenuOrder:1.3,
      precondition:'editorLangId == zan',keybindings:[monaco.KeyMod.chord(ctrl|keys.KeyR,ctrl|keys.KeyO)],run:()=>commandHub.show('signature')});
    ed.addAction({id:'zan.replaceInProject',label:'在工程中替换',contextMenuGroupId:'1_modification',contextMenuOrder:1.4,run:()=>commandHub.show('replace')});
    ed.onDidChangeModel(()=>ed.updateOptions({wordBasedSuggestions:ed.getModel()?.getLanguageId()==='zan' ? 'off' : 'currentDocument'}));
    relationsMod.setReferenceMark(ed.createDecorationsCollection());
    ed.onDidChangeCursorPosition(()=>relationsMod.getReferenceMark()?.clear());
    ed.onDidChangeModelContent(()=>relationsMod.getReferenceMark()?.clear());
    guardAutomaticCodeActions(ed);
    global.ZanEditorLanguage?.attachPunctuationConverter?.(monaco, ed, state);
    // Embedded editors inherit the main editor's writable option. Only the
    // normal tab has dirty-state tracking and save/undo controls.
    monaco.editor.onDidCreateEditor(child=>{
      const listener = child.onDidChangeModel(()=>{
        listener.dispose();
        if (child.getDomNode()?.closest('.peekview-widget')) {
          child.updateOptions({readOnly:true,domReadOnly:true,codeLens:false,occurrencesHighlight:"off"});
          // This Monaco version disposes the preview before the tree. Closing
          // immediately after selection cancels an unobserved zero-delay task.
          const widget = ed.getContribution('editor.contrib.referencesController')?._widget;
          const tasks = widget?._tree?.tree?.disposables?._toDispose;
          if (tasks instanceof Set) child.onDidDispose(()=>{
            for (const task of tasks) if (task.defaultDelay === 0) {
              task.completionPromise?.catch(error=>{ if (error?.name !== 'Canceled') throw error; });
            }
          });
        }
      });
    });

    ed.onDidChangeCursorPosition(() => { updateStatusBar(); syncNavigation(); });
    el('zanTypeSelect').onchange = e => navigateDeclaration(navOutline?.types[e.target.selectedIndex - 1]?.type);
    el('zanMemberSelect').onchange = e => navigateDeclaration(navType?.members[e.target.selectedIndex - 1]);
    for (const [direction, id, key, label] of [[-1,'zanPrevMember',monaco.KeyCode.PageUp,'上一个成员'],[1,'zanNextMember',monaco.KeyCode.PageDown,'下一个成员']]) {
      const run = () => navigateDeclaration(null, direction);
      el(id).onclick = run;
      ed.addAction({ id: 'zan.' + id, label, precondition: 'editorLangId == zan',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | key], run });
    }

    ed.onMouseDown((e) => {
      if (!e || !e.target) return;
      const t = e.target.type;
      if (t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || t === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) {
        const ln = e.target.position ? e.target.position.lineNumber : 0;
        if (e.event.leftButton) toggleBreakpoint(ln);
      }
    });

    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveActiveFile());
    ed.addAction({ id: 'zan.problems', label: '打开问题诊断',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyM], run: () => switchBottomTab('problems') });
    for (const [direction, key, label] of [[1,monaco.KeyCode.F8,'下一个问题'],[-1,monaco.KeyMod.Shift | monaco.KeyCode.F8,'上一个问题']]) {
      ed.addAction({ id: 'zan.problem.' + direction, label, keybindings: [key], run: () => navigateProblem(direction) });
    }
    ed.addAction({ id: 'zan.saveAll', label: '全部保存',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS], run: saveAllFiles });
    ed.addAction({ id: 'zan.rename', label: '重命名符号', precondition: 'editorLangId == zan && !editorReadonly',
      keybindings: [monaco.KeyCode.F2], contextMenuGroupId: '1_modification', contextMenuOrder: 1, run: previewRename });
    ed.addAction({
      id: "zan.callHierarchy", label: "查看代码关系与调用层次",
      keybindings: [monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyH],
      contextMenuGroupId: "navigation", contextMenuOrder: 1.3,
      precondition: "editorLangId == zan", run: () => showRelations()
    });
    ed.addAction({ id:'zan.httpReferences', label:'跨项目 HTTP 接口',
      keybindings:[monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyJ],
      contextMenuGroupId:'navigation',contextMenuOrder:1.36,run:()=>global.ZanHttpPanel.open(currentLocation()) });
    ed.addAction({ id:'zan.projectMap', label:'项目图谱与代码热点',
      keybindings:[monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyG],
      contextMenuGroupId:'navigation', contextMenuOrder:1.35, run:()=>openProjectMap(currentLocation()) });
    ed.addAction({ id:'zan.impact', label:'查看影响范围',
      keybindings:[monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyI],
      contextMenuGroupId:'navigation', contextMenuOrder:1.4, precondition:'editorLangId == zan',
      run:() => showRelations(currentLocation(), true) });
    ed.addAction({ id:'zan.collectImpact', label:'将影响范围加入改动清单',
      contextMenuGroupId:'navigation', contextMenuOrder:1.41, precondition:'editorLangId == zan',
      run:()=>collectImpact() });
    for (const [kind, label, key] of [['local', '提取局部变量', monaco.KeyCode.KeyV], ['method', '提取方法', monaco.KeyCode.KeyM]]) {
      ed.addAction({ id: 'zan.extract.' + kind, label, precondition: 'editorLangId == zan && editorHasSelection && !editorReadonly',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | key], contextMenuGroupId: '1_modification',
        contextMenuOrder: kind === 'local' ? 1.1 : 1.2, run: () => previewExtraction(kind) });
    }
    ed.addAction({ id:'zan.classView', label:'打开工程类视图', contextMenuGroupId:'navigation', contextMenuOrder:1.5,
      keybindings:[monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyC], run:()=>showClassView() });
    ed.addAction({ id: "zan.workspaceSymbols", label: "转到工作区符号", run: () => openQuickOpen(true) });
    ed.addAction({id:'zan.lastEdit',label:'转到上次编辑位置',run:()=>navigation.go('edit')});
    ed.addAction({ id: "zan.goBack", label: "返回上一位置", run: () => navigateHistory(false) });
    ed.addAction({ id: "zan.goForward", label: "前进到下一位置", run: () => navigateHistory(true) });
    ed.addAction({
      id: "zan.openInDesignerAtCursor",
      label: "在窗口设计器中定位控件 (Designer)",
      keybindings: [monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyD],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.5,
      run: () => openActiveInDesigner(true)
    });
    ed.addAction({
      id: "zan.switchCompanionFile",
      label: "切换伴生视图 (.zan ↔ .html / .css)",
      keybindings: [monaco.KeyCode.F7, monaco.KeyMod.Alt | monaco.KeyCode.KeyO],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.6,
      run: () => switchCompanionViewFile()
    });
    ed.addAction({
      id: "zan.openCompanionCss",
      label: "打开伴生样式表 (.css)",
      keybindings: [monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyC],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.65,
      run: () => aiMod?.openCompanionCssFile?.()
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyW, () => {
      const tab = getActiveTab();
      if (tab) closeTab(tab.path);
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => openProjectSearch());
    ed.addAction({id:'zan.toggleBreakpoint',label:'切换断点',precondition:'editorLangId == zan',
      keybindings:[monaco.KeyCode.F9],run:()=>toggleBreakpoint(ed.getPosition()?.lineNumber)});
    ed.addAction({id:'zan.addWatch',label:'添加到监视',precondition:'editorLangId == zan',
      contextMenuGroupId:'navigation',contextMenuOrder:1.6,run:()=>{
        const model=ed.getModel();
        const position=ed.getPosition(), selected=model.getValueInRange(ed.getSelection()).trim();
        const hit=global.ZanDebug.pathAt(model.getLineContent(position.lineNumber),position.column);
        addWatch(selected || hit?.expression || '');
      }});
    ed.addAction({id:'zan.showBreakpoints',label:'查看所有断点',
      keybindings:[monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyB],run:()=>switchBottomTab('breakpoints')});
    ed.addCommand(monaco.KeyCode.F5, () => {
      if (state.dapStatus.paused) el('btnDbgContinue').click();
      else if (!state.dapStatus.running && !state.dapStatus.compiling) el('btnDebugProject').click();
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.F5,()=>el('btnDbgRestart').click());
    ed.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F5,()=>{
      if (state.solutionBusy || state.dapStatus.compiling || state.dapStatus.running || state.dapStatus.paused) el('btnDbgStop').click();
      else if (runBusy()) stopExecution();
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.F5,()=>{
      if (!state.runStatus.running && !state.runStatus.building) el('btnRunProject').click();
    });
    ed.addCommand(monaco.KeyCode.F10, () => {
      if (state.dapStatus && state.dapStatus.paused) rpcInvoke("wb_dap_next", {});
    });
    ed.addCommand(monaco.KeyCode.F11, () => {
      if (state.dapStatus && state.dapStatus.paused) rpcInvoke("wb_dap_step_in", {});
    });
    ed.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F11, () => {
      if (state.dapStatus && state.dapStatus.paused) rpcInvoke("wb_dap_step_out", {});
    });
    ed.addAction({ id:'zan.findReferences', label:'查找所有引用', precondition:'editorLangId == zan',
      contextMenuGroupId:'navigation', contextMenuOrder:1.2,
      keybindings:[monaco.KeyMod.Shift | monaco.KeyCode.F12], run:()=>triggerReferences() });
    ed.addAction({id:'zan.peekReferences',label:'原地预览引用',precondition:'editorLangId == zan',
      keybindings:[monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.F12],
      contextMenuGroupId:'navigation', contextMenuOrder:1.2, run:()=>peekSymbol(true)});

    markEditorReady();
    renderEditorSurface();
  }




  function bindEvents() {
    updateHistory=global.ZanHistory.bindMenu(navigation,el,()=>state.editor?.focus());
    const sdkDialog=el('sdkPreview');
    el('sdkClose').onclick=()=>sdkDialog.close();
    sdkDialog.addEventListener('keydown',event=>{
      if (event.key==='Escape' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='s')) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key==='Escape') sdkDialog.close();
      }
    },true);
    sdkDialog.addEventListener('keydown',event=>event.stopPropagation());
    sdkDialog.addEventListener('close',()=>{
      // A queued close event can arrive after F12 has reopened the same dialog.
      if (sdkDialog.open) return;
      sdkViewer?.dispose();
      sdkViewer=null;
      if (!el('projectMap')?.open) state.editor?.focus();
    });
    changes=global.ZanChanges.create({el,escapeHtml,pathKey,rpc:rpcInvoke,active:getActiveTab,root:()=>state.workspaceRoot,
      tabFor:key=>state.tabs.find(t=>pathKey(t.path)===key),collect:collectImpact,flush:flushPendingIndexEdits,
      show:()=>switchBottomTab('changes'),open:async(path,site,valid)=>{
        flushPendingIndexEdits();
        const ok=await openFile(path,site?.line,site?.column,false,tab=>{
          if (!valid()) return false;
          if (!site) return true;
          if (site.candidate) {
            const line=tab.content.split(/\r\n|\r|\n/,site.line)[site.line-1];
            return !tab.diskChanged && line?.slice(site.column-1,site.column-1+site.name.length)===site.name;
          }
          return global.ZanRelations.sourceOf(path)===tab.content;
        });
        if (ok && site?.name && valid()) relationsMod.getReferenceMark().set([{range:siteRange(site),options:{className:'reference-location'}}]);
        return ok;
      }});
    el('referenceCollect').onclick=collectReferences;
    relationsMod.setReferenceView(global.ZanReferences.create({el,escapeHtml,jump:jumpToReference,refresh:refreshReferences,
      focusEditor:()=>state.editor?.focus()}));
    watchTabLayout(el('editorTabsBar'));
    openTabs=bindOpenTabs();
    bindEditorInputIntent();
    tabActions=global.ZanTabs.create({
      dialogOpen:tabDialogOpen,
      saveGroup:(entries,report)=>needsSaveGroup(entries) ? saveGroup(entries,report) : null,
      bar:el('editorTabsBar'),tabs:()=>state.tabs,active:getActiveTab,inView:tabInView,
      activate:activateFromTabBar,
      save:async tab=>{
        try {return await saveTab(tab,true);}
        finally {if (state.tabs.includes(tab)) queueProjectCheck();}
      },
      dispose:disposeTabs,redraw:()=>{renderTabs();persistWorkspaceState();},
      notify:msg=>global.showToast?.(msg),
      copyPath:async path=>{
        try {await navigator.clipboard.writeText(path);global.showToast?.('已复制 '+path);}
        catch {global.showToast?.('无法写入剪贴板，请检查剪贴板权限');}
      }
    });

    el('editorStatusDiags')?.addEventListener('click', () => switchBottomTab('problems'));
    const inline = el('problemInline');
    if (inline) {
      try { inline.checked = global.localStorage.getItem('zan.inlineDiagnostics') !== 'off'; } catch {}
      inline.addEventListener('change', () => {
        try { global.localStorage.setItem('zan.inlineDiagnostics', inline.checked ? 'on' : 'off'); } catch {}
        for (const tab of state.tabs) applyDiagnosticsToModel(tab.path);
      });
    }
    el('problemExtra').addEventListener('toggle', renderOtherDiagnostics);
    const project = el('problemProject');
    try { project.checked = global.localStorage.getItem('zan.projectDiagnostics') !== 'off'; } catch {}
    project.addEventListener('change', () => {
      try { global.localStorage.setItem('zan.projectDiagnostics', project.checked ? 'on' : 'off'); } catch {}
      queueProjectCheck(0);
    });
    el('btnProjectMap').onclick=()=>openProjectMap();
    el('btnTopoProjectMap').onclick=()=>openProjectMap();
    el('problemRecheck').addEventListener('click', () => refreshWorkspaceSymbolIndex());
    el('problemNext')?.addEventListener('click', () => navigateProblem(1));
    el('problemPrev')?.addEventListener('click', () => navigateProblem(-1));
    for (const id of ['problemErrorsOnly','problemCurrentOnly']) el(id)?.addEventListener('change', renderProblemsPanel);
    const copyDiag = async (text) => {
      if (!text) return;
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else throw new Error('fallback');
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } catch {}
        ta.remove();
      }
      global.showToast?.('已复制诊断信息');
    };
    el('problemRows')?.addEventListener('click', e => {
      const copyBtn = e.target.closest('.problem-copy');
      if (copyBtn) { e.stopPropagation(); copyDiag(copyBtn.dataset.copy); return; }
      if (global.getSelection?.()?.toString()) return;
      const row = e.target.closest('.problem-item');
      if (row) visitProblem(visibleProblems()[Number(row.dataset.row)], !!e.target.closest('.problem-fix'));
    });
    el('problemExtra')?.addEventListener('click', e => {
      const copyBtn = e.target.closest('.problem-copy');
      if (copyBtn) { e.stopPropagation(); copyDiag(copyBtn.dataset.copy); }
    });

    bindClassView();
    const symList = el("editorSymbolsList");
    if (symList) {
      symList.addEventListener("click", (e) => {
        const row = e.target.closest(".symbol-item");
        if (!row) return;
        openFile(state.activePath, parseInt(row.dataset.line || "1", 10), parseInt(row.dataset.col || "1", 10));
      });
    }

    document.querySelectorAll(".editor-drawer-tab").forEach(btn => {
      btn.addEventListener("click", () => btn.dataset.dtab === "relations" ? showRelations() : switchBottomTab(btn.dataset.dtab));
    });

    el("btnEditorSaveAll")?.addEventListener("click", saveAllFiles);
    const btnSave = el("btnEditorSave");
    if (btnSave) btnSave.addEventListener("click", () => saveActiveFile());

    const btnFormat = el("btnEditorFormat");
    if (btnFormat) btnFormat.addEventListener("click", () => formatActiveFile());

    const btnDef = el("btnEditorDefinition");
    if (btnDef) btnDef.addEventListener("click", e => e.altKey ? peekSymbol(false) : triggerDefinition());

    const btnRef = el("btnEditorReferences");
    if (btnRef) btnRef.addEventListener("click", e => e.altKey ? peekSymbol(true) : triggerReferences());

    el('editorStatusBps').onclick=()=>switchBottomTab('breakpoints');
    const statusCursor = el("editorStatusCursor");
    if (statusCursor) statusCursor.addEventListener("click", openGotoLine);

    const searchBtn = el("btnProjectSearchRun");
    if (searchBtn) searchBtn.addEventListener("click", () => runProjectSearch());
    const searchInp = el("editorProjectSearchInput");
    if (searchInp) {
      searchInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); runProjectSearch(); }
      });
    }
    const searchResBox = el("editorSearchResults");
    if (searchResBox) {
      searchResBox.addEventListener("click", (e) => {
        const row = e.target.closest(".search-hit-item");
        if (!row) return;
        openFile(row.dataset.path, parseInt(row.dataset.line || "1", 10), parseInt(row.dataset.col || "1", 10));
      });
    }

    const lspBadge = el("lspStatusBadge");
    if (lspBadge) {
      lspBadge.addEventListener("click", () => {
        const tab = getActiveTab(), revision=workspaceRevision;
        rpcInvoke("wb_lsp_start", { rootPath:state.workspaceRoot,warmFile: tab && !outsideProject(tab.path) ? tab.path : "" }).then(st => {
          if (revision!==workspaceRevision || !acceptLspStatus(st)) return;
          if (st.warming) startLspStatusPoll();
          else if (tab && getActiveTab()===tab && !tab.sync?.version) syncLspOpen(tab,true);
        });
      });
    }

    const btnToggleDrawer = el("btnToggleEditorDrawer");
    if (btnToggleDrawer) {
      btnToggleDrawer.addEventListener("click", () => {
        state.bottomCollapsed = !state.bottomCollapsed;
        const body = el("editorDrawerBody");
        if (body) body.style.display = state.bottomCollapsed ? "none" : "flex";
        if (!state.bottomCollapsed) renderSymbolsPanel();
        if (!state.bottomCollapsed && state.bottomTab==='references' && relationsMod.getReferenceQuery()?.stale) refreshReferences();
        btnToggleDrawer.textContent = state.bottomCollapsed ? "▴ 展开" : "▾ 收起";
      });
    }

    // Build Check
    const btnCheck = el("btnBuildCheck");
    if (btnCheck) {
      btnCheck.addEventListener("click", () => startExecution("check",getActiveTab()?.path || ""));
    }

    // Run
    const btnRun = el("btnRunProject");
    if (btnRun) {
      btnRun.addEventListener("click", async () => {
        if (state.solutionBusy) return global.ZanSolution.stop();
        if (runBusy()) return stopExecution();
        return startExecution("run",getActiveTab()?.path || "");
      });
    }

    // Debug
    const btnDebug = el("btnDebugProject");
    if (btnDebug) {
      btnDebug.addEventListener("click", async () => {
        const tab = getActiveTab(), revision=workspaceRevision;
        if (!await prepareBuild() || revision!==workspaceRevision || hasPendingEdits()) return;
        switchBottomTab("debug");
        const outBox = el("editorRunOutput");
        if (outBox) outBox.innerHTML = "";
        resetDebugInspection();
        editedDuringDebug.clear();
        deferredBreakpoints.clear();
        compileEdits = new Set();
        const res = await rpcInvoke("wb_dap_start", {
          entry: tab ? tab.path : "",
          stopOnEntry: false,
          breakpoints: debugBreakpointMap()
        });
        if (!res || res.error) {
          compileEdits=null;
          return global.showToast?.(res?.error || '未能启动调试','error');
        }
        acceptDebugStatus(res);
        startExecPoll();
      });
    }

    el('btnDbgAnalyze').addEventListener('click',previewPause);
    el('btnDbgRestart').addEventListener('click', async () => {
      const paused = state.dapStatus, root = state.workspaceRoot;
      if (!paused.paused || paused.compiling || !await prepareBuild()) return;
      if (root !== state.workspaceRoot || hasPendingEdits() || paused.stopId !== state.dapStatus.stopId || !state.dapStatus.paused) return;
      compileEdits = new Set();
      const result = await rpcInvoke('wb_dap_start', {
        restartStop: paused.stopId, workspaceRoot: root, breakpoints: debugBreakpointMap()
      });
      if (root !== state.workspaceRoot) return;
      if (!result || result.error) {
        compileEdits=null;
        return global.showToast?.(result?.error || '未能重新调试','error');
      }
      acceptDebugStatus(result);
      switchBottomTab('debug');
      startExecPoll();
    });

    // Publish Studio & Config modal triggers
    const btnPub = el("btnPublishProject");
    if (btnPub) btnPub.addEventListener("click", openPublishStudio);

    const btnCfg = el("btnProjectConfig");
    if (btnCfg) btnCfg.addEventListener("click", openProjectConfigModal);

    const btnComp = el("btnSwitchCompanion");
    if (btnComp) {
      btnComp.addEventListener("click", () => switchCompanionViewFile());
    }

    const btnDesign = el("btnOpenInDesigner");
    if (btnDesign) {
      btnDesign.addEventListener("click", () => openActiveInDesigner(true));
    }

    // Publish Studio Modal bindings
    const closePubModal = () => { const m = el("modalPublishStudio"); if (m) m.style.display = "none"; };
    if (el("btnClosePubModal")) el("btnClosePubModal").addEventListener("click", closePubModal);
    if (el("btnPubCloseFooter")) el("btnPubCloseFooter").addEventListener("click", closePubModal);
    if (el("btnPubOpenConfig")) el("btnPubOpenConfig").addEventListener("click", openProjectConfigModal);
    if (el("btnPubOpenOutDir")) {
      el("btnPubOpenOutDir").addEventListener("click", () => {
        rpcInvoke("wb_publish_open_output", { path: (state.pubConfig && state.pubConfig.publishDir) || "" });
      });
    }
    el('btnPubStartNow').addEventListener('click',async event=>{
      if (runBusy() || state.solutionBusy || debugMod.getStartingExecution()) return;
      const button = event.currentTarget;
      button.disabled=true;
      debugMod.setStartingExecution(true);
      renderRunControls();
      try { await startPublishFromStudio(); }
      finally {
        debugMod.setStartingExecution(false);
        button.disabled=false;
        // Keep any preflight failure visible in the dialog.
        renderRunControls(false);
      }
    });
    if (el("btnPubStop")) {
      el("btnPubStop").addEventListener("click", () => {
        if (state.runStatus.publishing) return stopExecution();
      });
    }
    const pubGrid = el("pubTargetsGrid");
    if (pubGrid) {
      pubGrid.addEventListener("change", (e) => {
        const cb = e.target.closest(".pub-target-cb");
        if (cb) state.pubTargetSelections[cb.dataset.tid] = cb.checked;
      });
    }
    document.querySelectorAll(".pub-preset-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const preset = btn.dataset.preset;
        const cfg = state.pubConfig;
        if (!cfg || !Array.isArray(cfg.targets)) return;
        const hostId = cfg.hostTarget || "windows-x64";
        cfg.targets.forEach(t => {
          const id = t.id;
          if (preset === "host") state.pubTargetSelections[id] = (id === hostId);
          else if (preset === "desktop") state.pubTargetSelections[id] = id.startsWith("windows-") || id.startsWith("macos-") || id.startsWith("linux-");
          else if (preset === "mobile") state.pubTargetSelections[id] = id.startsWith("android-") || id.startsWith("ohos-") || id.startsWith("ios-");
          else if (preset === "all") state.pubTargetSelections[id] = true;
        });
        renderPublishTargets(cfg);
      });
    });
    const pubArtList = el("pubArtifactsList");
    if (pubArtList) {
      pubArtList.addEventListener("click", (e) => {
        const btn = e.target.closest(".pub-reveal-btn");
        if (btn && btn.dataset.path) rpcInvoke("wb_publish_open_output", { path: btn.dataset.path });
      });
    }

    // Project Config Modal bindings
    const closeCfgModal = () => { const m = el("modalProjectConfig"); if (m) m.style.display = "none"; };
    if (el("btnCloseCfgModal")) el("btnCloseCfgModal").addEventListener("click", closeCfgModal);
    if (el("btnCfgClose")) el("btnCfgClose").addEventListener("click", closeCfgModal);
    if (el("btnCfgSave")) el("btnCfgSave").addEventListener("click", saveProjectConfigModal);

    document.querySelectorAll(".cfg-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.cfgtab;
        document.querySelectorAll(".cfg-tab-btn").forEach(b => b.classList.toggle("active", b === btn));
        const map = { basic: "cfgPaneBasic", assets: "cfgPaneAssets", security: "cfgPaneSecurity", signing: "cfgPaneSigning" };
        Object.keys(map).forEach(k => {
          const pane = el(map[k]);
          if (pane) pane.style.display = k === t ? "block" : "none";
        });
      });
    });

    if (el("btnPickIconFile")) {
      el("btnPickIconFile").addEventListener("click", () => {
        rpcInvoke("wb_pick_project_file", { purpose: "icon", ext: "ico", title: "选择应用图标 (.ico)" });
      });
    }
    document.querySelectorAll(".cfg-pick-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        rpcInvoke("wb_pick_project_file", {
          purpose: btn.dataset.purpose || "file",
          ext: btn.dataset.ext || "",
          title: btn.dataset.title || "选择文件"
        });
      });
    });

    // DAP controls
    if (el("btnDbgContinue")) el("btnDbgContinue").addEventListener("click", () => rpcInvoke("wb_dap_continue", {}));
    if (el("btnDbgNext")) el("btnDbgNext").addEventListener("click", () => rpcInvoke("wb_dap_next", {}));
    if (el("btnDbgStepIn")) el("btnDbgStepIn").addEventListener("click", () => rpcInvoke("wb_dap_step_in", {}));
    if (el("btnDbgStepOut")) el("btnDbgStepOut").addEventListener("click", () => rpcInvoke("wb_dap_step_out", {}));
    if (el("btnDbgPause")) el("btnDbgPause").addEventListener("click", () => rpcInvoke("wb_dap_pause", {}));
    if (el("btnDbgStop")) {
      el("btnDbgStop").addEventListener("click", async () => {
        if (state.solutionBusy) return global.ZanSolution.stop();
        const res = await rpcInvoke("wb_dap_stop", {});
        acceptDebugStatus(res);
      });
    }

    const framesBox = el("debugFramesList");
    if (framesBox) {
      framesBox.addEventListener('click', async e=>{
        const row = e.target.closest('.debug-frame-item');
        if (!row || !state.dapStatus.paused) return;
        const frameId = +row.dataset.id, {stopId} = state.dapStatus;
        if (frameId===state.dapStatus.frameId && row.dataset.path && !editedDuringDebug.has(pathKey(row.dataset.path)) && !/^(?:[A-Za-z]:|\/)/.test(row.dataset.path)) {
          return openFile(row.dataset.path,+row.dataset.line,+row.dataset.col);
        }
        const res = await rpcInvoke('wb_dap_frame',{frameId,stopId});
        if (res?.error) global.showToast?.(res.error);
        else if (acceptDebugStatus(res) && state.dapStatus.frameId===frameId && row.dataset.path && !/^(?:[A-Za-z]:|\/)/.test(row.dataset.path)) {
          if (pathKey(getActiveTab()?.path)===pathKey(row.dataset.path)) state.editor.focus();
        }
      });
    }
    el('btnDebugWatch').onclick = ()=>addWatch(el('debugEvalInput').value.trim());

    async function doDebugEval() {
      const inp = el("debugEvalInput");
      const out = el("debugEvalResult");
      if (!inp || !out) return;
      const expr = inp.value.trim();
      if (!expr || !debugMod.getDebugInspector()) return;
      const request = debugMod.nextEvalEpoch();
      const res = await debugMod.getDebugInspector().evaluate(expr);
      if (request!==debugMod.getEvalEpoch()) return;
      if (res && res.ok) out.textContent = `${expr} = ${res.result || ""}`;
      else out.textContent = `[求值失败] ${(res && res.error) || "未知错误"}`;
    }
    if (el("btnDebugEval")) el("btnDebugEval").addEventListener("click", doDebugEval);
    if (el("debugEvalInput")) {
      el("debugEvalInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); if (e.ctrlKey) el("btnDebugWatch").click(); else doDebugEval(); }
      });
    }

    for (const channel of ['assist','task']) {
      const box=el(channel+'Architecture'), lookup=el(channel+'GraphLookup');
      if (box && lookup) {
        box.onchange=()=>{lookup.disabled=!box.checked;if (!box.checked) lookup.checked=false};
        lookup.onchange=()=>{if (lookup.checked) global.showToast?.('本次提问允许追加最多 4 轮模型请求，查询方法签名、路径和调用位置')};
      }
      const btn=el(channel+'ArchitecturePreview');
      if (btn) btn.onclick=()=>previewArchitecture(channel);
    }
    const preview=el('architecturePreview');
    if (preview) {
      el('architectureClose').onclick=()=>preview.close();
      preview.addEventListener('keydown',e=>e.stopPropagation());
      preview.onclose=()=>{
        if (preview.open) return;
        relationsMod.resetGraphInspector();
        el('architectureText').textContent='';
        el('architectureCopy').onclick=el('architectureUse').onclick=null;
      };
    }

    // AI Assist drawer
    if (el("btnToggleAiAssist")) el("btnToggleAiAssist").addEventListener("click", () => toggleAiDrawer());
    if (el("btnCloseAiDrawer")) el("btnCloseAiDrawer").addEventListener("click", () => toggleAiDrawer(false));

    document.querySelectorAll(".ai-quick-btn").forEach(btn => {
      btn.addEventListener("click", () => runAiAssist(btn.dataset.action || "ask", ""));
    });

    if (el("btnAiKnowledgeSearch")) {
      el("btnAiKnowledgeSearch").addEventListener("click", () => {
        const inp = el("aiKnowledgeInput");
        runKnowledgeSearch(inp ? inp.value : "");
      });
    }
    if (el("aiKnowledgeInput")) {
      el("aiKnowledgeInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          runKnowledgeSearch(el("aiKnowledgeInput").value);
        }
      });
    }
    if (el("aiKnowledgeResults")) {
      el("aiKnowledgeResults").addEventListener("click", (e) => {
        const card = e.target.closest(".kb-hit-card");
        if (!card) return;
        const insertText = card.dataset.insert || "";
        if (insertText && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(insertText).catch(() => {});
        }
        if (typeof global.showToast === "function") global.showToast("已复制参考项: " + insertText);
      });
    }
    if (el("btnAiAssistSend")) {
      el("btnAiAssistSend").addEventListener("click", () => {
        const inp = el("aiAssistPrompt");
        const q = inp ? inp.value.trim() : "";
        if (!q) return;
        if (inp) inp.value = "";
        runAiAssist("ask", q);
      });
    }
    if (el("aiAssistPrompt")) {
      el("aiAssistPrompt").addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const inp = el("aiAssistPrompt");
          const q = inp.value.trim();
          if (!q) return;
          inp.value = "";
          runAiAssist("ask", q);
        }
      });
    }
    if (el("btnAiOpenConfig")) {
      el("btnAiOpenConfig").addEventListener("click", () => {
        const openBtn = el("btnOpenLlmModal");
        if (openBtn) openBtn.click();
      });
    }

    el("btnWorkspaceSymbols")?.addEventListener("click", () => openQuickOpen(true));
    // Quick Open (Ctrl+P / Ctrl+T)
    quickOpen=global.ZanQuickOpen.create({el,escapeHtml,editor:()=>state.editor,
      files:()=>state.quickOpenFiles,indexing:()=>state.indexing,flush:flushPendingIndexEdits,
      loadFiles:async current=>{
        const root=state.workspaceRoot, res=await rpcInvoke('wb_list_files',{});
        if (root===state.workspaceRoot && current() && res?.ok && Array.isArray(res.files) &&
            (!res.rootPath || res.rootPath===root)) {
          state.quickOpenFiles=res.files;
          if (updateProjectDirs(res) && !res.pendingSave && !res.agentActive) refreshWorkspaceSymbolIndex(res.files);
        }
      },
      open:async(item,symbols,current)=>{
        const opened=state.tabs.find(t=>pathKey(t.path)===pathKey(item.path));
        if (opened && !opened.dirty && item.line!=null) await checkTabExternalChange(opened);
        if (!current()) return false;
        return openFile(item.path,item.line,item.column,false,tab=>{
          if (!current() || pathKey(item.path)!==pathKey(tab.path)) return false;
          if (symbols) {
            if (outsideProject(tab.path)) return false;
            if (global.ZanRelations.sourceOf(tab.path)!==tab.content) indexTab(tab);
            return global.ZanIntelliSense.resolveSearchSymbol(item);
          }
          if (item.line==null) return true;
          const line=tab.content.split(/\r\n|\r|\n/)[item.line-1];
          return line!=null && item.column>=1 && item.column<=line.length+1;
        });
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.isComposing || el('tabCloseDialog')?.open || el('extractDialog')?.open || el('sdkPreview')?.open) return;
      if (e.key.toLowerCase()==='f' && e.shiftKey && (e.ctrlKey || e.metaKey) && !e.altKey &&
          el('editorReferencePanel').contains(e.target)) {
        e.preventDefault();
        openProjectSearch();
        return;
      }
      if (e.key==='F4' && !e.altKey && !e.ctrlKey && !e.metaKey && state.bottomTab==='changes' &&
          !state.bottomCollapsed && (state.editor?.hasTextFocus() || el('changePanel').contains(e.target))) {
        e.preventDefault(); e.stopPropagation(); changes.step(e.shiftKey); return;
      }
      if (e.key==='F4' && !e.altKey && !e.ctrlKey && !e.metaKey && state.bottomTab==='references' &&
          !state.bottomCollapsed && (state.editor?.hasTextFocus() || el('editorReferencePanel').contains(e.target))) {
        e.preventDefault();
        e.stopPropagation();
        relationsMod.getReferenceView().step(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.shiftKey && (e.ctrlKey || e.metaKey) && !e.altKey && e.key==='Backspace' && state.editor?.hasTextFocus()) {
        e.preventDefault();e.stopPropagation();navigation.go('edit');return;
      }
      if (e.shiftKey) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "p" || key === "t")) {
        e.preventDefault();
        e.stopPropagation();
        openQuickOpen(key === "t");
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && state.editor?.hasTextFocus() &&
                 (key === "arrowleft" || key === "arrowright")) {
        e.preventDefault();
        e.stopPropagation();
        navigateHistory(key === "arrowright");
      }
    }, true);

    global.addEventListener('pagehide',()=>flushWorkspaceTabs());
    bindEditorWindowFocus();
  }

  function bindEditorWindowFocus() {
    global.addEventListener("focus", () => {
      if (wantedEdits && !registeredEdits && !sendingEdits && (!editsUnsupported || wantedEdits.paths.size)) sendEditorEdits(true);
      checkExternalChanges();
    });
  }

  let quickOpen;
  function openQuickOpen(symbols=false) {
    return quickOpen.show(symbols);
  }

  async function checkExternalChanges(paths) {
    if (Array.isArray(paths)) {
      const root = state.workspaceRoot, revision=workspaceRevision;
      for (const path of paths) {
        if (root !== state.workspaceRoot || revision!==workspaceRevision) return;
        const tab = state.tabs.find(t => pathKey(t.path) === pathKey(path));
        if (tab) await checkTabExternalChange(tab, true);
        else await indexTransferredFile(path);
      }
      return;
    }
    const cur = getActiveTab();
    retryPendingEditReads(cur);
    if (cur) {
      try { await checkTabExternalChange(cur); }
      catch (error) { showDiskWarning(error); }
    }
  }

  async function indexTransferredFile(path) {
    if (!/\.(zan|html?)$/i.test(path) || outsideProject(path)) return;
    const seq = _wsIndexSeq, root=state.workspaceRoot, revision=global.ZanRelations.revisionOf(path);
    const rd = await rpcInvoke('wb_read_file',{path,expectedRoot:root});
    if (seq !== _wsIndexSeq || root!==state.workspaceRoot || revision!==global.ZanRelations.revisionOf(path) ||
        !validFileRead(rd,path)) return;
    indexTab(state.tabs.find(t => pathKey(t.path) === pathKey(path)) || {path, content:rd.content});
  }

  async function onFileCopied(path) {
    await indexTransferredFile(path);
    global.ZanProjectMap?.changed();
    relationChanged();
    if (/\.(zan|proj|html?)$/i.test(path)) queueProjectCheck();
  }

  // Remap a whole subtree in one pass, including closed files with saved breakpoints.
  async function onFileRenamed(oldPath, newPath, directory=false) {
    const oldNorm=normPath(oldPath), newNorm=normPath(newPath), oldKey=pathKey(oldNorm);
    if (!oldNorm || !newNorm || oldKey===pathKey(newNorm)) return;
    const matches=path=>directory ? pathKey(path).startsWith(oldKey+'/') : pathKey(path)===oldKey;
    const moved=path=>newNorm+normPath(path).slice(oldNorm.length);
    if (directory) {
      // The tree sends just the changed directory and file list on a move.
      if (projectDirs?.size) projectDirs=new Set([...projectDirs].map(dir=>
        dir===oldKey || matches(dir) ? pathKey(moved(dir)) : dir));
      for (const entry of state.quickOpenFiles) {
        const path=entry.path || entry;
        if (matches(path)) rememberRemovedSource(pathKey(path));
      }
    } else rememberRemovedSource(oldKey);
    changes?.renamed(matches,moved);
    navigation.rename(matches,moved);
    for (const point of [...relationTrail,relationsMod.getRelationRoot()].filter(Boolean)) {
      if (matches(point.path)) point.path=moved(point.path);
    }
    for (const key of Object.keys(state.diagnosticsByPath)) if (matches(key)) delete state.diagnosticsByPath[key];
    for (const key of Object.keys(state.breakpointsByPath).filter(matches)) {
      const path=moved(state.breakpointRawPaths[key] || key), next=pathKey(path);
      state.breakpointsByPath[next]=state.breakpointsByPath[key];
      state.breakpointRawPaths[next]=path;
      state.bpOptions[next]=state.bpOptions[key] || {};
      delete state.bpOptions[key];delete state.breakpointsByPath[key];delete state.breakpointRawPaths[key];
    }
    const tabs=state.tabs.filter(tab=>matches(tab.path));
    for (const tab of tabs) {
      const key=pathKey(tab.path), model=state.modelsByKey[key];
      const rq=relationsMod.getReferenceQuery();
      const query=model && rq?.model===model ? rq : null;
      const anchor=query && !model.isDisposed() && model.getDecorationRange(query.anchor);
      if (model && state.editor?.getModel()===model) tab.viewState=saveTabViewState();
      detachDocument(tab,true);
      disposeEditorModel(model);
      delete state.modelsByKey[key];
      tab.path=moved(tab.path);
      recovery?.edited(tab);
      tab.fullPath=fullPathForRel(tab.path);
      tab.name=tab.path.split('/').pop();
      if (anchor) {
        query.request++;
        query.model=getOrCreateModel(tab);
        [query.anchor]=query.model.deltaDecorations([],[{range:anchor,options:{stickiness:state.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges}}]);
      }
    }
    if (matches(state.activePath)) state.activePath=moved(state.activePath);
    if (!directory) {
      if (state.indexing) invalidIndexPaths.add(oldKey);
      global.ZanIntelliSense.removeWorkspaceFile(oldNorm);
      if (!tabs.length) await indexTransferredFile(newNorm);
    }
    if (tabs.length) {
      syncEditorEdits();
      renderTabs();renderEditorSurface();revealActiveTab();
      for (const tab of tabs) {
        indexTab(tab);
        if (/\.zan$/i.test(tab.path)) syncLspOpen(tab,true);
      }
    }
    if (state.bottomTab==='breakpoints') renderBreakpoints();
    persistWorkspaceState();
    if (!directory) {
      packageWatcher?.changed();global.ZanProjectMap?.changed();relationChanged();queueProjectCheck();
    }
  }

  function onFileDeleted(filePath,background=false) {
    state.quickOpenFiles=state.quickOpenFiles.filter(f=>pathKey(f.path)!==pathKey(filePath));
    queueProjectCheck();
    const norm = normPath(filePath);
    const k = pathKey(norm);
    if (state.indexing) invalidIndexPaths.add(k);
    const tab=state.tabs.find(t=>pathKey(t.path)===k);
    if (tab && pendingSave(tab)) {
      // The delete request may have started while this buffer was clean.
      tab.deletion={};
      tab.diskCheck=null;
      tab.diskChanged=tab.dirty=true;
      syncEditorEdits();
      recovery?.edited(tab);
      indexTab(tab);
      renderTabs();
      changes?.notify();
      appendRunOutput(`[文件已删除] ${norm} 的编辑仍保留，请单独保存或放弃更改`);
      return;
    }
    changes?.deleted(filePath);
    delete state.diagnosticsByPath[k];
    delete state.breakpointsByPath[k];
    delete state.breakpointRawPaths[k];
    delete state.bpOptions[k];
    persistWorkspaceState();
    if (tab) disposeTabs([tab],!background,{deleted:true});
    if (state.bottomTab==='breakpoints') renderBreakpoints();
    updateStatusBar();
    persistWorkspaceState();
    rememberRemovedSource(k);
    global.ZanIntelliSense.removeWorkspaceFile(norm);
    packageWatcher?.changed();
    if (relationsMod.getRelationRoot() && pathKey(relationsMod.getRelationRoot().path) === k) relationsMod.setRelationRoot(null);
    navigation.removeIf(p=>pathKey(p.path)===k);
    for (let i=relationTrail.length-1;i>=0;i--) if (pathKey(relationTrail[i].path)===k) relationTrail.splice(i,1);
    renderProblemsPanel();
  }

  // A manifest can appear/disappear with dirty tabs still open. Retire the
  // old semantic state without replacing those models or their undo stacks.
  function updateProjectDirs(listing) {
    const {projects,agentActive,pendingSave}=listing;
    // Quick Open or a symbol refresh can supply the first valid listing too.
    const root=state.workspaceRoot;
    if (root && listing.rootPath===root) {
      saveMode=listing.saveBatch===true ? 'batch' : 'unknown';
      if (!recovery && listing.editorRecovery===true) {
        recovery=global.ZanRecovery.create({el,root,rpc:rpcInvoke,tabs:()=>state.tabs,restore:restoreDraft,focus:()=>state.editor?.focus()});
      }
    }
    const prior=projectDirs;
    // A probe may temporarily remove a manifest. Don't admit its buffers
    // into the parent until a clean listing confirms the new boundary.
    const blocked=agentActive || pendingSave;
    if ((!prior && blocked) || ((prior || global.ZanFileTree) && !Array.isArray(projects))) return false;
    const next=new Set(blocked ? prior : []);
    if (Array.isArray(projects)) for (const project of projects) {
      const dir=pathKey(project?.path).replace(/\/+$/,'');
      if (dir) next.add(dir);
    }
    if (prior && next.size===prior.size && [...next].every(p=>prior.has(p))) return false;
    projectDirs=next;
    if (prior) {
      ++_wsIndexSeq;
      state.indexing=false;
      global.ZanIntelliSense.retainWorkspaceFiles([...state.quickOpenFiles.map(f=>f.path || f),
        ...state.tabs.map(t=>t.path)].filter(path=>!outsideProject(path)));
      if (relationsMod.getReferenceQuery() && outsideModel(relationsMod.getReferenceQuery().model)) {
        clearReferences();
        relationsMod.getReferenceView().start();
      }
    }
    for (const tab of state.tabs) {
      tab.completion=null;
      if (outsideProject(tab.path)===outsideProject(tab.path,prior)) continue;
      detachDocument(tab,true);
      if (!outsideProject(tab.path)) syncLspOpen(tab,true);
    }
    if (state.tabs.length) {
      syncNavigation();
      updateStatusBar();
    }
    return true;
  }

  // A refresh can be the first successful listing. Enable services for the
  // live buffers without replaying persisted tabs, navigation or focus.
  function applyWorkspaceListing(listRes) {
    const root=state.workspaceRoot;
    if (!root || listRes?.ok!==true || !Array.isArray(listRes.files)) return false;
    if (listRes.rootPath===root) {
      if (listRes.pendingSave && !listRes.agentActive) {
        const message='检测到未完成的保存。按 Ctrl+Q 搜索“处理未完成的保存”，可预览清单、还原或保留磁盘版本。';
        appendRunOutput(message);showDiskWarning({error:message});
      }
    } else if (!global.ZanFileTree && listRes.rootPath===undefined && listRes.saveBatch===undefined) {
      saveMode='standalone';
    } else return false;
    state.quickOpenFiles=listRes.files;
    updateProjectDirs(listRes);
    batchIndex=!!listRes.indexSources;
    if (listRes.sdkSources) sdkLoading ||= loadSdkSources();
    if (listRes.packageSources) refreshPackages();
    if (listRes.agentActive) {
      showDiskWarning({error:'工程文件暂时被占用，请稍后刷新文件树'});
      return false;
    }
    if (!listRes.pendingSave) global.ZanEditor.refreshWorkspaceSymbolIndex(listRes.files);
    return true;
  }

  // Keep positions in this window only. A different revision of the file must
  // start with a fresh view, even when its path and timestamp are unchanged.
  const workspaceViews=new Map();
  function rememberWorkspaceViews() {
    const root=pathKey(state.workspaceRoot);
    if (!root) return;
    markdown.activate(null); // capture the visible block before removing the preview
    const current=getActiveTab(), views=new Map();
    for (const tab of state.tabs) {
      if (!tab.digest || tab.dirty) continue;
      const view=tab===current && state.editor ? saveTabViewState() : tab.viewState;
      if (view || tab.mdScroll) views.set(pathKey(tab.path),{
        digest:tab.digest,mdScroll:tab.mdScroll,mdAnchor:tab.mdAnchor,
        viewState:view && {cursorState:view.cursorState,viewState:view.viewState,contributionsState:{}}
      });
    }
    // The bounded switch wait can expire before Web Locks grants the local
    // write. Never let that callback write from a retired workspace. Keep the
    // explicit choice here instead, subject to both stores' original baselines.
    const session=tabRestore;
    let unwritten;
    if (session?.root===state.workspaceRoot && session.edited && !session.stale &&
        !session.running && !session.writing && session.storing && session.localNext) {
      const {tabs,pinned,activePath}=JSON.parse(session.localNext);
      unwritten={tabs,pinned,activePath,local:session.local,native:session.native,
        version:session.version,sent:session.sent};
    }
    workspaceViews.delete(root);
    if (views.size || unwritten) workspaceViews.set(root,{views,unwritten});
    if (workspaceViews.size>8) workspaceViews.delete(workspaceViews.keys().next().value);
  }

  async function openInitialOrPersistedFiles(root,revision=workspaceRevision,snapshot) {
    // A failed LSP startup can omit the root. Establish the workspace before
    // reading its persisted tabs or deciding whether recovery is supported.
    if (!root) {
      const info=await rpcInvoke('wb_workspace_info',{});
      if (revision!==workspaceRevision || state.workspaceRoot) return;
      if (!info?.ok || !info.rootPath) return showDiskWarning({error:'无法确认工程目录，请重新打开工作区'});
      root=state.workspaceRoot=normPath(info.rootPath);
      global.ZanDesigner?.onWorkspaceChanged?.();
    }
    const saved = snapshot===undefined ? loadPersistedWorkspaceState(root) : snapshot;
    const restore=tabRestore?.revision===revision ? tabRestore : beginTabRestore(saved,revision);
    try {
      await restoreListedTabs(root,revision,saved,restore);
    } finally {
      restore.running=false;
      restore.closed.clear();
      if (!restore.pending.size) restore.positions.clear();
    }
  }

  // History may contain arbitrary strings. Match a literal directory from this
  // listing before asking the host to verify the actual file and its ancestors.
  function restoreChildProject(path,dirs) {
    if (/[\\:\x00-\x1f<>"|?*]/.test(path) || path.includes('..')) return;
    const parts=path.split('/');
    if (parts.length<2 || parts.length>9 ||
        parts.some(p=>!p || p.trim()!==p || p.startsWith('.') || p.endsWith('.'))) return;
    // The native restore endpoint owns the editable file types and size checks.
    if (/^webassets\.zan$/i.test(parts.pop())) return;
    let dir='', child;
    for (const part of parts) {
      if (/^(bin|build|dist|node_modules|_scratch|target|obj)$/i.test(part)) return;
      dir=dir ? dir+'/'+part : part;
      if (dirs.has(dir)) child=dir;
    }
    return child;
  }

  function planChildTabs(listRes,root,remaining,session) {
    if (diskBlocked(listRes) || (listRes.restoreChildTabs===true && !Array.isArray(listRes.projects))) return [];
    const dirs=new Set(Array.isArray(listRes.projects) ? listRes.projects.map(p=>p?.path) : []);
    const enabled=listRes.restoreChildTabs===true && listRes.rootPath===root;
    const priority=[], others=[];
    for (const [key,path] of session.pending) {
      if (remaining.has(key)) continue;
      const child=restoreChildProject(path,dirs);
      if (!child) { session.pending.delete(key); continue; }
      if (!enabled) continue;
      if (key===session.activeKey) priority.unshift([key,child]);
      else if (session.pins.has(key)) priority.push([key,child]);
      else others.push([key,child]);
    }
    return priority.concat(others);
  }

  async function restoreListedTabs(root,revision,saved,session) {
    if (Array.isArray(saved?.watches)) state.watches = saved.watches.filter(validWatch);
    renderWatches();
    if (saved && saved.breakpoints && typeof saved.breakpoints === "object") {
      Object.keys(saved.breakpoints).forEach(rawP => {
        const arr = Array.isArray(saved.breakpoints[rawP]) ? saved.breakpoints[rawP] : [];
        if (arr.length > 0) {
          const k = pathKey(rawP);
          state.breakpointsByPath[k] = new Set(arr.filter(n => typeof n === "number" && n > 0));
          state.breakpointRawPaths[k] = rawP;
          state.bpOptions[k] = saved.bpOptions?.[k] || {};
        }
      });
    }

    // Share this restore's RPC, not a cached list. The tree builds independently
    // so opening the first editor buffer never waits for sorting or painting.
    // Even a local hit needs a load to establish the host's write baseline.
    // Start both requests together and keep the foreground session intact.
    const load=waitForTabs(rpcInvoke('wb_workspace_tabs',{expectedRoot:root,action:'load'}));
    const listing = rpcInvoke("wb_list_files", {});
    global.ZanFileTree?.opening?.(root,listing);
    session.loading=Promise.all([listing,load]);
    const [listRes,row]=await session.loading;
    session.loading=null;
    if (!currentHistory(session)) return;
    if (row?.ok===true && typeof row.found==='boolean' &&
        (row.version===undefined || (typeof row.version==='string' && !!row.version===row.found)) && (!row.found ||
        (Array.isArray(row.tabs) && Array.isArray(row.pinned) && typeof row.activePath==='string'))) {
      session.native=true;
      session.version=row.version;
      session.found=row.found;
      if (row.found) {
        const native=portableTabs(row);
        session.sent=JSON.stringify(native);
        if (!Array.isArray(saved?.tabs)) {
          saved=native;
          Object.assign(session,tabHistory(saved));
          for (const key of session.closed) session.pending.delete(key);
        }
      }
    }
    if (!applyWorkspaceListing(listRes)) return;
    const {views,unwritten}=workspaceViews.get(pathKey(root)) || {};
    if (unwritten && !session.edited && !session.choice && !diskBlocked(listRes) &&
        unwritten.local===session.local && unwritten.native===session.native &&
        unwritten.version===session.version && unwritten.sent===session.sent) {
      saved=unwritten;
      Object.assign(session,tabHistory(saved));
    }
    const files = listRes.files;
    const remaining = new Map(files.map(f => [pathKey(f.path),f.path]));
    const children=planChildTabs(listRes,root,remaining,session);
    // A switch or exit can be waiting for a choice made before load returned.
    // Merge it with still-pending paths before yielding to the first file read.
    if (session.edited && !diskBlocked(listRes)) persistWorkspaceState();
    // Restore the full buffer order before selecting the active editor. Large
    // workspaces keep the remaining background buffers without a Monaco model.
    await editorReady;
    if (revision!==workspaceRevision || root!==state.workspaceRoot) return;

    // Build background buffers without attaching them to the visible editor.
    // A foreground open can finish (and be edited) during any disk read.
    const current=()=>revision===workspaceRevision && root===state.workspaceRoot;
    const restored=[];
    // Only extra reads count. Measure UTF-16 code units and keep the last file whole.
    const childLimit=256, textLimit=8*1024*1024;
    let childReads=0, childText=0;
    async function restore(path,child) {
      const key=pathKey(path);
      const listed=child ? session.pending.get(key) : remaining.get(key);
      if (!listed) return;
      remaining.delete(key);
      const taken=()=>session.closed.has(key) || state.tabs.some(t=>pathKey(t.path)===key);
      if (taken()) return;
      let tab;
      const stillChild=()=>session.pending.get(key)===listed && projectDirs?.has(pathKey(child));
      if (child) {
        if (!stillChild()) return;
        childReads++;
        const reply=await rpcInvoke('wb_read_file',{path:listed,withDigest:true,expectedRoot:root,restoreChild:child});
        if (!current() || taken() || !stillChild() || diskBlocked(reply)) return;
        if (reply?.path!==undefined && reply.path!==listed) return;
        if (reply?.ok===false && (reply.restoreExcluded===true || reply.missing===true)) {
          // A newer foreground open may still need the saved pin.
          if (![...session.reads.values()].includes(key)) session.pending.delete(key);
          return;
        }
        if (reply?.restoredChild!==true || !validFileRead(reply,listed,true) ||
            (reply.fullPath!==undefined && reply.fullPath!==fullPathForRel(listed))) return;
        childText+=reply.content.length;
        tab=tabFromRead(listed,reply);
      } else tab=await readFileTab(listed,root,revision);
      if (!tab || !current() || taken()) return;
      // The foreground request may have read a newer disk version. Never
      // install the older buffer while the explicit open is still in flight.
      for (const [read,path] of session.reads) {
        if (path!==key) continue;
        await read;
        if (!current() || taken()) return;
      }
      if (child && !stillChild()) return;
      const view=views?.get(key);
      if (view && view.digest===tab.digest) {
        tab.viewState=view.viewState;
        tab.mdScroll=view.mdScroll;
        tab.mdAnchor=view.mdAnchor;
      }
      tab.pinned=session.pins.has(key);
      // Read priority must not change the order within either pin group.
      const before=child || (tab.pinned && session.choice) ? state.tabs.findIndex(t=>!!t.pinned===tab.pinned &&
        session.positions.get(pathKey(t.path))>session.positions.get(key)) : -1;
      if (before<0) state.tabs.push(tab);
      else state.tabs.splice(before,0,tab);
      restored.push(tab);
      indexTab(tab);
      if (residentModels.size<modelBudget) getOrCreateModel(tab);
    }
    for (const path of Array.isArray(saved?.tabs)?saved.tabs:[]) {
      if (typeof path!=='string' || !remaining.has(pathKey(path))) continue;
      await restore(path);
      if (!current()) return;
    }
    let attempted=0;
    for (const [key,child] of children) {
      if (childReads>=childLimit || childText>=textLimit) break;
      if (attempted && attempted%16===0) {
        await new Promise(resolve=>setTimeout(resolve,0));
        if (!current()) return;
      }
      attempted++;
      const path=session.pending.get(key);
      if (!path) continue;
      await restore(path,child);
      if (!current()) return;
    }
    if (!state.tabs.length && files.length && !session.closed.size) {
      const zanFiles = files.filter(f => f.isZan);
      const preferred = zanFiles.find(f => /(^|\/)(Main|App)\.zan$/i.test(f.path)) || zanFiles[0] || files[0];
      await restore(preferred.path);
      if (!current()) return;
    }
    // A tree click may still be awaiting its own read. Let it select the
    // editor first, falling back to the saved selection if the open fails.
    while (!getActiveTab() && session.reads.size) {
      await Promise.race(session.reads.keys());
      if (!current()) return;
    }
    state.tabs.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
    if (!getActiveTab() && state.tabs.length) {
      const key=typeof saved?.activePath==='string' && pathKey(saved.activePath);
      const tab=state.tabs.find(t=>pathKey(t.path)===key) || state.tabs.at(-1);
      if (unwritten && saved===unwritten && restored.includes(tab)) session.edited=true;
      session.fallback=tab.path;
      activateTab(tab.path,undefined,undefined,session.intent===openIntent && document.activeElement===document.body);
    } else {
      if (restored.length) renderTabs();
      if (!listRes.pendingSave && (restored.length || saved?.tabs?.length || session.edited)) persistWorkspaceState();
    }
    if (children.length && session.pending.size) {
      let deferred=0, unavailable=0;
      children.forEach(([key],i)=>{
        if (!session.pending.has(key)) return;
        if (i>=attempted) deferred++;
        else unavailable++;
      });
      const reasons=[];
      if (deferred) reasons.push(`${deferred} 个因${childReads>=childLimit?'自动打开数量':'文本总量'}达到上限而跳过`);
      if (unavailable) reasons.push(`${unavailable} 个暂时无法核对或读取`);
      if (reasons.length) global.showToast?.(`子项目标签中有 ${reasons.join('，')}。已保留恢复记录，可从搜索结果手动打开。`,'warning');
    }
    for (const tab of restored) if (tab!==getActiveTab() && state.tabs.includes(tab)) syncLspOpen(tab);
    updateStatusBar();
  }

  let _wsIndexSeq = 0, batchIndex = false;
  const invalidIndexPaths = new Set();
  async function refreshWorkspaceSymbolIndex(files, changedDirectory) {
    // A full refresh already in progress may not have visited every unaffected file yet.
    const prefix=changedDirectory && !state.indexing ? pathKey(changedDirectory)+'/' : '';
    let seq = ++_wsIndexSeq;
    invalidIndexPaths.clear();
    state.indexing = true;
    global.ZanProjectMap?.changed();
    resetProjectCheck();
    renderProblemsPanel();
    const update = () => {
      quickOpen?.refreshSymbols();
    };
    try {
      if (!files) {
        const listing=await rpcInvoke("wb_list_files", {});
        if (seq!==_wsIndexSeq || !listing?.ok || !Array.isArray(listing.files) ||
            (listing.rootPath && listing.rootPath!==state.workspaceRoot)) return;
        files=listing.files;
        if (updateProjectDirs(listing)) {
          seq=_wsIndexSeq;
          state.indexing=true;
        }
        if (listing.pendingSave || listing.agentActive) return;
      }
      if (seq !== _wsIndexSeq || !Array.isArray(files)) return;
      const index = global.ZanIntelliSense;
      const paths = files.map(f => typeof f === 'string' ? f : f.path)
        .filter(p => /\.(zan|html?|css)$/i.test(p) && !outsideProject(p) && !/(^|\/)(\.zan-packages|\.zanbuild|build)\//.test(p));
      state.quickOpenFiles = files;
      for (const path of paths) removedSourcePaths.delete(pathKey(path));
      index.retainWorkspaceFiles([...paths, ...state.tabs.filter(t=>!outsideProject(t.path)).map(t => t.path)]);
      // Finish views before their classes. Recheck live tabs after every await:
      // the user may open, edit or rename a file while a batch is in flight.
      const changed=prefix ? paths.filter(path=>pathKey(path).startsWith(prefix)) : paths;
      const views = changed.filter(p => !/\.zan$/i.test(p));
      const sources = changed.filter(p => /\.zan$/i.test(p));
      const rootPath = state.workspaceRoot;
      const findOpen = key => state.tabs.find(tab => pathKey(tab.path) === key);
      const yieldUI = () => new Promise(resolve => setTimeout(resolve, 0));
      let lastUpdate = performance.now();
      for (const batch of [views, sources]) {
        let offset = 0;
        while (offset < batch.length && seq === _wsIndexSeq) {
          const pending = [], positions = [];
          while (offset < batch.length && pending.length < (batchIndex ? 32 : 1)) {
            const path = batch[offset++], key = pathKey(path);
            if (invalidIndexPaths.has(key)) continue;
            const opened = findOpen(key);
            if (opened) { opened.completion = null; indexTab(opened); }
            else { positions.push(offset-1); pending.push({path, digest:index.indexedDigest(path)}); }
          }
          if (!pending.length) break;
          let items;
          if (batchIndex) {
            const result = await rpcInvoke('wb_index_sources', {rootPath,files:pending});
            if (seq !== _wsIndexSeq) return;
            items = result?.items;
            if (!result?.ok || !Array.isArray(items) || !items.length || items.length > pending.length ||
                items.some((item,i)=>item?.path !== pending[i].path)) {
              global.showToast?.(result?.error || '工程索引未完成，请刷新文件树重试','warning');
              return;
            }
          } else items = [{path:pending[0].path,large:true}];
          // The byte budget may have stopped the response before the last file.
          if (items.length < pending.length) offset = positions[items.length];
          let slice = performance.now();
          for (let i=0; i<items.length; i++) {
            if (seq !== _wsIndexSeq) return;
            const {path} = pending[i], key = pathKey(path);
            if (invalidIndexPaths.has(key) || outsideProject(path)) continue;
            let item = items[i];
            let content = item.content ?? index.matchingSource(path,item.digest);
            if (!findOpen(key) && (item.large || (item.ok && content === undefined))) {
              item = await rpcInvoke('wb_read_file',{path,expectedRoot:rootPath});
              if (seq !== _wsIndexSeq) return;
              if (diskBlocked(item)) return showDiskWarning(item);
              if (invalidIndexPaths.has(key) || outsideProject(path)) continue;
              content = item?.content;
            }
            const current = findOpen(key);
            if (current) indexTab(current);
            else if (item?.ok && typeof content === 'string') index.indexWorkspaceFile(path,content,item.digest);
            else index.removeWorkspaceFile(path);
            if (performance.now()-slice >= 6) { await yieldUI(); slice = performance.now(); }
          }
          if (seq !== _wsIndexSeq) return;
          if (performance.now()-lastUpdate >= 120) { update(); lastUpdate = performance.now(); }
        }
      }
      if (seq === _wsIndexSeq) state.tabs.forEach(t => indexTab(t));
    } finally {
      if (seq === _wsIndexSeq) {
        state.indexing = false;
        // Closed-file breakpoint previews read from the index, which now contains the new paths.
        if (changedDirectory && state.bottomTab==='breakpoints') renderBreakpoints();
        packageWatcher?.changed();scheduleLspPackages();global.ZanProjectMap?.changed();update();relationChanged();queueProjectCheck();
      }
    }
  }

  // Between a clean preflight and the native switch reply the old models are
  // still visible. Leave selection and copying available, but reject edits.
  let switchingWorkspace=false;
  async function duringWorkspaceSwitch(action) {
    if (switchingWorkspace || hasPendingEdits()) {
      global.showToast?.(switchingWorkspace?'正在切换工程':'编辑内容已变化，请重新确认切换','warning');
      return false;
    }
    const ed=state.editor;
    const {readOnly=false,readOnlyMessage}=ed?.getRawOptions() || {};
    const revision=workspaceRevision;
    switchingWorkspace=true;
    try {
      releaseInputIntent(inputIntent);
      for (const tab of state.tabs) tab.diskCheck=null;
      ed?.updateOptions({readOnly:true,readOnlyMessage:{value:'正在切换工程，暂时只读'}});
      if (recovery && !await recovery.settle()) return false;
      // A save can finish before its last native release. Do not ask the host
      // to switch with an outstanding lease, or drop edits to make it switch.
      if (sendingEdits) await sendingEdits;
      else if (wantedEdits && !registeredEdits && !editsUnsupported) await sendEditorEdits(true);
      const writing=flushWorkspaceTabs();
      if (writing) await waitForTabs(writing);
      if (revision!==workspaceRevision) return false;
      if (wantedEdits && !editsUnsupported && (wantedEdits.paths.size || !registeredEdits || sendingEdits)) {
        global.showToast?.(wantedEdits.paths.size ? '请先保存或撤销编辑器和设计器中的修改，再切换工程' :
          '未能确认编辑保护已释放，请稍后再切换工程','warning');
        return false;
      }
      if (hasPendingEdits()) return false;
      return await action();
    } finally {
      switchingWorkspace=false;
      ed?.updateOptions({readOnly,readOnlyMessage});
    }
  }

  // The bridge event, dashboard and explicit switch can all report the same
  // change. Join the in-flight restore before navigating to an explicit target.
  let workspaceReady=Promise.resolve(), workspaceRevision=0;
  function onWorkspaceChanged(newRoot) {
    const next=normPath(newRoot || '');
    if (!next || pathKey(next)===pathKey(state.workspaceRoot)) return workspaceReady;
    workspaceReady=restoreWorkspace(next,++workspaceRevision);
    return workspaceReady;
  }
  async function restoreWorkspace(normNew,revision) {
    releaseInputIntent(inputIntent,false);
    agentCommits.clear();
    const saved=loadPersistedWorkspaceState(normNew);
    rememberWorkspaceViews();
    recovery?.dispose();
    recovery=null;
    saveMode='unknown';
    commandHub?.reset();
    global.ZanLocalAgent?.reset();
    openTabs?.hide();
    tabActions?.reset();
    stopPackages();
    if (el('sdkPreview')?.open) el('sdkPreview').close();
    if (el('architecturePreview')?.open) el('architecturePreview').close();
    for (const channel of ['assist','task']) {
      const box=el(channel+'Architecture'), lookup=el(channel+'GraphLookup');
      if (box) box.checked=false;
      if (lookup) {lookup.checked=false;lookup.disabled=true}
    }
    global.ZanProjectMap?.reset();
    state.tabs.forEach(tab=>detachDocument(tab,true));
    for (const model of previewModels) model.dispose();
    previewModels.clear();
    Object.values(state.modelsByKey).forEach(disposeEditorModel);

    relationsMod.setRelationRoot(null);
    relationTrail.length = 0;
    navigation.reset();
    state.quickOpenFiles = [];
    projectDirs=null;
    removedSourcePaths.clear();
    quickOpen?.reset();
    global.ZanIntelliSense.clearWorkspaceIndex();
    state.lspStatus = { warmed: false };
    el('modalPublishStudio').style.display='none';
    el('modalProjectConfig').style.display='none';
    el('pubStudioLog').textContent='';
    state.pubTargetSelections = {};
    state.pubConfig = null;
    changes?.reset();
    state.workspaceRoot = normNew;
    state.tabs = [];
    state.activePath = "";
    state.modelsByKey = {};
    global.ZanFileTree?.changing?.();
    global.ZanDesigner?.onWorkspaceChanged?.();
    syncEditorEdits();
    beginTabRestore(saved,revision);
    resetProjectCheck();
    state.diagnosticsByPath = {};
    state.breakpointsByPath = {};
    state.breakpointRawPaths = {};
    state.bpOptions = {};
    compileEdits=null;
    state.watches = [];
    resetDebugInspection();
    editedDuringDebug.clear();
    deferredBreakpoints.clear();
    classRows = [];
    selectedClass = null;
    collapsedNamespaces.clear();
    el('classFilter').value = '';
    state.debugPath = "";
    state.debugLine = 0;
    state.logSeq = 0;
    state.dapStatus = { compiling: false, running: false, paused: false, stopReason: "", frames: [], locals: [], frameId: 0, lastError: "" };
    state.runStatus = { building: false, running: false, publishing: false, checking: false, mode: "", progressPct: 0, outputExe: "", publishDir: "", artifacts: [], exitCode: 0, lastError: "" };

    const outBox = el("editorRunOutput");
    if (outBox) outBox.innerHTML = "";
    clearReferences();
    relationsMod.getReferenceView().start();
    renderBreakpoints();
    relationsMod.bumpSearchRequest();
    renderSearchHits([], '按 Ctrl+Shift+F 进行全局文本搜索');

    renderTabs();
    renderEditorSurface();
    renderProblemsPanel();
    renderSymbolsPanel();
    renderDebugPanel();
    renderRunControls();
    ++_wsIndexSeq;
    batchIndex = false;
    state.indexing = false;

    const st = await rpcInvoke("wb_lsp_start", {});
    if (revision!==workspaceRevision) return;
    if (st && typeof st === "object") {
      if (!state.workspaceRoot && st.workspaceRoot) state.workspaceRoot = normPath(st.workspaceRoot);
      if (acceptLspStatus(st) && st.warming) startLspStatusPoll();
    }

    await openInitialOrPersistedFiles(normNew,revision,saved);
    if (revision===workspaceRevision) navigation.reset();
  }

  // Schedule from completion. A slow backend must never accumulate status
  // requests, and a response from an earlier workspace must not update this one.
  function statusPoll(delay, read) {
    let timer, generation = 0;
    return function start() {
      clearTimeout(timer);
      const ticket = ++generation, revision = workspaceRevision;
      const current = () => generation === ticket && revision === workspaceRevision;
      async function tick() {
        if (!current()) return;
        const again = await read(current);
        if (again && current()) timer = setTimeout(tick,delay);
      }
      timer = setTimeout(tick,delay);
    };
  }

  const startExecPoll = statusPoll(400,async current => {
    const events=!!(global.chrome?.webview || global.webkit?.messageHandlers?.zan);
    const [ds,rs] = await Promise.all([
      state.solutionBusy && events ? null : rpcInvoke('wb_dap_status',{}),
      state.solutionBusy ? null : rpcInvoke('wb_run_status',{})
    ]);
    if (!current()) return false;
    if (ds) acceptDebugStatus(ds);
    acceptRunStatus(rs);
    // The native view receives output events. In browsers, read the log AFTER
    // status so the final logpoint can't be missed when execution ends mid-poll.
    if (!events) {
      const logs=await rpcInvoke('wb_run_logs',{since:state.logSeq});
      if (!current()) return false;
      if (Array.isArray(logs?.lines) && logs.lines.length) {
        state.logSeq = logs.seq || (state.logSeq + logs.lines.length);
        for (const line of logs.lines) appendRunOutput(line.replace(/\r?\n$/, ''));
      }
    }
    const run = state.runStatus;
    return state.solutionBusy || state.dapStatus.finishing || state.dapStatus.compiling || state.dapStatus.running ||
      run.building || run.running || run.publishing || run.checking;
  });

  const startLspStatusPoll = statusPoll(1500,async current => {
    const st = await rpcInvoke('wb_lsp_status',{});
    if (!current() || !st || st.error) return false;
    acceptLspStatus(st);
    return state.lspStatus.warming;
  });


  async function init() {
    bindEvents();

    const aiOutEl = el("aiAssistOutput");
    if (aiOutEl) {
      aiOutEl.addEventListener("click", (e) => {
        const btn = e.target.closest(".ai-code-btn");
        if (!btn) return;
        const idx = parseInt(btn.dataset.codeIdx || "-1", 10);
        if (idx >= 0) handleAiCodeAction(btn.dataset.aiAct || "", idx);
      });
    }

    if (global.zan && typeof global.zan.on === "function") {
      global.zan.on("solution_sources_retry", notice=>{
        if (notice?.root===state.workspaceRoot && el('httpPanel')?.open)
          showDiskWarning(notice);
      });
      global.zan.on("lsp_status", (st) => {
        if (state.workspaceRoot && acceptLspStatus(st) && st.warming) startLspStatusPoll();
      });

      global.zan.on("lsp_diagnostics", (evt) => {
        if (!evt) return;
        const path = relPathFromAny(evt.fullPath || evt.path || '');
        const tab = state.tabs.find(t => pathKey(t.path) === pathKey(path));
        receiveDiagnostics(tab, evt);
      });

      global.zan.on("ai_assist_chunk", (evt) => {
        if (!evt || evt.isThinking) return;
        const out = el("aiAssistOutput");
        if (!out) return;
        state.aiStreamRaw = (state.aiStreamRaw || "") + (evt.chunk || "");
        let ans = out.querySelector(".ai-assist-answer");
        if (!ans) {
          out.innerHTML = '<div class="ai-assist-answer font-mono"></div>';
          ans = out.querySelector(".ai-assist-answer");
        }
        if (ans) {
          ans.textContent = state.aiStreamRaw;
          out.scrollTop = out.scrollHeight;
        }
      });

      global.zan.on("ai_assist_done", (st) => {
        if (st) renderAiStatus(st);
      });

      global.zan.on("dap_status", (st) => {
        acceptDebugStatus(st);
      });

      global.zan.on("dap_stopped", (st) => {
        if (acceptDebugStatus(st)) switchBottomTab("debug");
      });

      global.zan.on("dap_terminated", (evt) => {
        rpcInvoke('wb_dap_status',{}).then(acceptDebugStatus);
        appendRunOutput(`[调试结束] exitCode=${evt && evt.exitCode != null ? evt.exitCode : 0}`);
      });

      global.zan.on("dap_output", (evt) => {
        if (evt && evt.text) appendRunOutput(evt.text.replace(/\r?\n$/, ""));
      });

      global.zan.on("run_output", (evt) => {
        if (evt && evt.text) appendRunOutput(evt.text.replace(/\r?\n$/, ""));
      });

      global.zan.on("run_status", acceptRunStatus);

      global.zan.on("workspace_changed", (evt) => {
        const root = (evt && (evt.rootPath || evt.workspaceRoot)) ? (evt.rootPath || evt.workspaceRoot) : "";
        onWorkspaceChanged(root);
      });

      global.zan.on("file_picked", handleFilePickedEvent);
    }

    // Boot offline Monaco AMD
    if (typeof global.require === "function") {
      global.require.config({
        paths: { vs: "assets/monaco/vs" },
        "vs/nls": { availableLanguages: { "*": "zh-cn" } }
      });
      global.require(["vs/editor/editor.main"], function (monacoMod) {
        try {
          createMonacoInstance(monacoMod || global.monaco);
        } catch (err) {
          console.error('[ZanEditor] createMonacoInstance failed:', err);
          global.showToast?.('代码编辑器初始化失败: ' + (err?.message || err), 'warning');
          markEditorReady?.();
        }
      }, function (err) {
        console.error('[ZanEditor] Monaco load failed:', err);
        global.showToast?.('代码编辑器资源加载失败: ' + (err?.message || err), 'warning');
        markEditorReady?.();
      });
    }

    const st = await rpcInvoke("wb_lsp_start", {});
    if (workspaceRevision) return;
    if (st && typeof st === "object") {
      if (st.workspaceRoot) {
        state.workspaceRoot = normPath(st.workspaceRoot);
        global.ZanDesigner?.onWorkspaceChanged?.();
      }
      if (acceptLspStatus(st) && st.warming) startLspStatusPoll();
    }

    rpcInvoke('wb_run_status',{}).then(rs=>{
      if (!workspaceRevision && acceptRunStatus(rs) && runBusy()) startExecPoll();
    });
    await openInitialOrPersistedFiles(state.workspaceRoot);
    navigation.reset();
  }


  function isFileUnsettled(path) {
    return resolvingDisk() || agentWriting(path) ||
      state.tabs.some(t => (t.dirty || t.diskChanged || t.saving || t.saveUncertain) && pathKey(t.path) === pathKey(path));
  }


  // --- Extracted Domain Modules (T-24 Phase 4) ---
  let publishMod, lspMod, languageMod, relationsMod, debugMod, aiMod;

  publishMod = global.ZanEditorPublish.init({
    state, el, escapeHtml, rpcInvoke, hasPendingEdits, prepareBuild,
    switchBottomTab: (...a) => debugMod.switchBottomTab(...a),
    acceptRunStatus: (...a) => debugMod.acceptRunStatus(...a),
    startExecPoll
  });

  lspMod = global.ZanEditorLsp.init({
    state, el, tools, rpcInvoke, normPath, pathKey, relPathFromAny,
    fullPathForRel, outsideProject, requireProject, getActiveTab,
    getOrCreateModel, closeTab, renderTabs, persistWorkspaceState,
    syncNavigation, tabFromRead, validFileRead, lspPosFromMonaco,
    toMonacoRange, applyDiagnosticsToModel, renderLspStatus,
    renderProblemsPanel, renderSymbolsPanel, updateStatusBar,
    updateAiContextBadges: (...a) => aiMod.updateAiContextBadges(...a),
    flushPendingIndexEdits: (...a) => relationsMod.flushPendingIndexEdits(...a),
    getProjectDirs: () => projectDirs,
    getPackageWatcher: () => packageWatcher,
    getClassMode: () => classMode,
    getProjectResult: () => projectResult,
    getSwitchingWorkspace: () => switchingWorkspace
  });

  languageMod = global.ZanEditorLanguage.init({
    state, tools, navigation, watchPresentation,
    completionEdits: lspMod.completionEdits,
    ZAN_KNOWN_STD_TYPES,
    ambiguityAtPosition: (...a) => relationsMod.ambiguityAtPosition(...a),
    ensureModelsForPaths, findTabByModel,
    flushPendingIndexEdits: (...a) => relationsMod.flushPendingIndexEdits(...a),
    fullPathForRel, getActiveTab, getDiagsForPath, getOrCreateModel, holdModels,
    indexTab: (...a) => lspMod.indexTab(...a),
    libraryAtPosition: (...a) => relationsMod.libraryAtPosition(...a),
    lspPosFromMonaco,
    matchesSymbolSource: (...a) => relationsMod.matchesSymbolSource(...a),
    modelUriForTab, openFile, outsideModel, outsideProject, pathKey,
    previewExtraction: (...a) => lspMod.previewExtraction(...a),
    queryDocument: (...a) => lspMod.queryDocument(...a),
    querySymbol: (...a) => lspMod.querySymbol(...a),
    queryWithDependencies: (...a) => lspMod.queryWithDependencies(...a),
    readableLocation: (...a) => lspMod.readableLocation(...a),
    referenceHits: (...a) => relationsMod.referenceHits(...a),
    refreshCompletion: (...a) => lspMod.refreshCompletion(...a),
    registerRelations: (...a) => relationsMod.registerRelations(...a),
    relPathFromAny,
    relationAtPosition: (...a) => relationsMod.relationAtPosition(...a),
    relationLabel: (...a) => relationsMod.relationLabel(...a),
    sameTarget: (...a) => lspMod.sameTarget(...a),
    selectionPlans: (...a) => lspMod.selectionPlans(...a),
    siteRange: (...a) => relationsMod.siteRange(...a),
    slowGate, slowRelease, toMonacoRange, withModelHolds,
    getCompletionRevision: () => lspMod.getCompletionRevision(),
    getDebugInspector: () => debugMod.getDebugInspector(),
    getSwitchingWorkspace: () => switchingWorkspace,
    getWorkspaceRevision: () => workspaceRevision
  });

  relationsMod = global.ZanEditorRelations.init({
    state, el, escapeHtml, tools, rpcInvoke, pathKey, relPathFromAny,
    outsideProject, outsideModel, findTabByModel, modelUriForTab,
    ensureModelsForPaths, lspPosFromMonaco, currentLocation, openFile,
    showSdkFile,
    indexTab: (...a) => lspMod.indexTab(...a),
    querySymbol: (...a) => lspMod.querySymbol(...a),
    readableLocation: (...a) => lspMod.readableLocation(...a),
    sameTarget: (...a) => lspMod.sameTarget(...a),
    localNavigation: (...a) => lspMod.localNavigation(...a),
    libraryNavigation: (...a) => lspMod.libraryNavigation(...a),
    presentationChanged, scheduleModelTrim,
    switchBottomTab: (...a) => debugMod.switchBottomTab(...a),
    applyDiagnosticsToModel, renderProblemsPanel, renderSymbolsPanel,
    updateStatusBar, refreshWorkspaceSymbolIndex,
    getChanges: () => changes,
    getProjectDirs: () => projectDirs,
    getWorkspaceRevision: () => workspaceRevision
  });

  debugMod = global.ZanEditorDebug.init({
    state, el, escapeHtml, rpcInvoke, pathKey, outsideProject,
    openFile, hasPendingEdits, prepareBuild, persistWorkspaceState,
    presentationChanged, editedDuringDebug, deferredBreakpoints,
    breakpointInfo, breakpointSpecs, getModelTextForPath,
    updateBreakpoints, updateEditorDecorations, renderBreakpoints,
    renderProblemsPanel, renderSymbolsPanel,
    renderRelations: (...a) => relationsMod.renderRelations(...a),
    refreshReferences: (...a) => relationsMod.refreshReferences(...a),
    renderPublishStudioStatus: (...a) => publishMod.renderPublishStudioStatus(...a),
    startExecPoll,
    getChanges: () => changes,
    getReferenceQuery: () => relationsMod.getReferenceQuery(),
    getCompileEdits: () => compileEdits,
    clearCompileEdits: () => { compileEdits = null; },
    getWorkspaceRevision: () => workspaceRevision
  });

  aiMod = global.ZanEditorAi.init({
    state, el, escapeHtml, rpcInvoke, normPath, pathKey,
    relPathFromAny, getActiveTab, getDiagsForPath, getCursorLineCol,
    getOrCreateModel, findTabByModel, openFile, formatActiveFile,
    markdown, statusPoll, isFileUnsettled, resolvingDisk, diskBlocked,
    showDiskWarning, validFileRead, validByteVersion, sameDisk, isSha,
    sameSha, utf8Digest, withModelHolds,
    getSwitchingWorkspace: () => switchingWorkspace,
    getWorkspaceRevision: () => workspaceRevision
  });

  const {
    openProjectConfigModal, renderPublishStudioStatus, renderPublishTargets,
    saveProjectConfigModal, startPublishFromStudio
  } = publishMod;

  async function openPublishStudio() {
    return publishMod.openPublishStudio();
  }

  function registerZanMonacoLanguage(monaco) {
    monaco.languages.register({ id: "zan", extensions: [".zan"], aliases: ["Zan", "zan"] });
    return languageMod.registerProviders(monaco);
  }

  const {
    acceptLspStatus, canSync, commitRename, completionEdits, detachDocument,
    ensureDocument, indexTab, invalidateDiagnostics, libraryNavigation,
    localNavigation, prepareWorkspaceEdits, previewExtraction, previewRename,
    queryDocument, querySymbol, queryWithDependencies, readableLocation,
    receiveDiagnostics, refreshCompletion, refreshSymbols, releaseDocument,
    renderRenamePreview, sameTarget, scheduleLspChange, selectionPlans,
    shouldSyncBeforeSave, standaloneTarget, syncLspOpen
  } = lspMod;

  const {
    ambiguityAtPosition, appendRunOutput, architectureAttachment, clearReferences,
    collectImpact, collectReferences, flushPendingIndexEdits, jumpToReference,
    libraryAtPosition, matchesSymbolSource, openProjectMap, openProjectSearch,
    peekSymbol, previewArchitecture, referenceHits, refreshReferences,
    registerRelations, relationAtPosition, relationChanged, relationLabel,
    relationTrail, rememberRemovedSource, removedSourcePaths, renderRelations,
    renderSearchHits, runProjectSearch, showRelations, siteRange,
    triggerDefinition, triggerReferences
  } = relationsMod;

  const {
    acceptDebugStatus, acceptRunStatus, addWatch, breakpointSuggestion,
    pauseCurrent, previewPause, refreshBreakpointSuggestions, renderDebugPanel,
    renderRunControls, renderWatches, resetDebugInspection, runBusy,
    startExecution, stopExecution, switchBottomTab, validWatch
  } = debugMod;

  const {
    detectDesignerTargetAtLine, handleAiCodeAction, handleFilePickedEvent,
    openActiveInDesigner, renderAiStatus, resolveHtmlViewCompanionPath,
    runAiAssist, runKnowledgeSearch, switchCompanionViewFile, toggleAiDrawer,
    updateAiContextBadges, verifyWorkflowEdits, workflowEdit
  } = aiMod;

  global.ZanEditor = {
    pauseCurrent,
    breakpointSuggestion,
    revealPause() {
      switchBottomTab('debug');
      if (pauseCurrent(state.dapStatus)) el('debugFramesList').querySelector('.debug-frame-item.active')?.click();
    },
    workflowEdit, verifyWorkflowEdits,
    findChanges:()=>changes?.find(),
    workspaceRoot:()=>state.workspaceRoot,
    recheckPackages:()=>queueProjectCheck(0),
    relativePath:relPathFromAny,
    refreshTaskDocument:()=>checkTabExternalChange(state.tabs.find(t=>!t.dirty && /^tasks\.md$/i.test(t.path)),true),
    isWorkspaceFile:path=>state.quickOpenFiles.some(f=>f.path===path),
    isFileUnsettled, treeFileState, prepareAgentCommit, finishAgentCommit,
    designerEditsChanged:syncEditorEdits,
    httpBuffers:()=>new Map(state.tabs.filter(t=>t.dirty).map(t=>[t.path,state.modelsByKey[pathKey(t.path)]?.getValue() ?? t.content])),
    hasDirtyFiles:()=>state.tabs.some(pendingSave),
    hasPendingEdits,
    requestExit(approve,message) {
      if (resolvingDisk()) return global.showToast?.('正在处理保存记录，请稍后再退出');
      if (global.ZanDesigner?.isSaving?.()) return global.showToast?.("正在保存设计文件，请完成后再退出");
      const drafts=recovery;
      if (tabActions) tabActions.requestClose(state.tabs,{approve,message,retire:async()=>{
        const writing=flushWorkspaceTabs();
        if (drafts) for (const tab of state.tabs) drafts.clear(tab);
        if (drafts && !await drafts.settle()) {
          if (recovery===drafts) for (const tab of state.tabs) if (tab.dirty) drafts.edited(tab);
          throw Error('未退出');
        }
        if (writing) await waitForTabs(writing);
      }});
      else if (global.zan.window.canReload()) approve();
    },
    architectureAttachment,
    openFile,
    closeTab,
    saveActiveFile,
    saveAllFiles,
    commitFiles,
    formatActiveFile,
    toggleLineComment,
    openFindBar,
    openGotoLine,
    openQuickOpen,
    openWorkspaceSymbols: () => openQuickOpen(true),
    navigateHistory,
    triggerReferences,
    runProjectSearch,
    toggleAiDrawer,
    runKnowledgeSearch,
    openPublishStudio,
    openProjectConfig: openProjectConfigModal,
    duringWorkspaceSwitch,
    onWorkspaceChanged,
    onFileRenamed, onFileCopied,
    onFileDeleted,
    isFileDirty: (path,directory=false)=>agentWriting(path,directory) || state.tabs.some(tab=>pendingSave(tab) &&
      (directory ? pathKey(tab.path).startsWith(pathKey(path)+'/') : pathKey(tab.path)===pathKey(path))),
    checkExternalChanges,
    applyWorkspaceListing, refreshWorkspaceSymbolIndex, refreshPackages,
    refreshTreeDiagnostics, visitTreeProblem,
    mountOpenFiles,
    getActivePath: ()=>state.activePath,
    getActiveFile: function () {
      const t = getActiveTab();
      if (!t) return null;
      return {
        path: t.path,
        content: (state.modelsByKey[pathKey(t.path)] && !state.modelsByKey[pathKey(t.path)].isDisposed()) ? state.modelsByKey[pathKey(t.path)].getValue() : (t.content || "")
      };
    },
    async startSolution(plan) {
      if (plan.expectedRoot!==state.workspaceRoot || !await prepareBuild() || plan.expectedRoot!==state.workspaceRoot || hasPendingEdits()) return {error:'未能保存文件或工程已切换'};
      const debug=plan.items.some(item=>item.debug);
      if (debug) plan.breakpoints=debugBreakpointMap();
      const result=await rpcInvoke('wb_solution_start',plan);
      if (result?.ok) {
        if (debug) {
          resetDebugInspection();
          editedDuringDebug.clear();
          deferredBreakpoints.clear();
          compileEdits=new Set();
        }
        switchBottomTab('output');
      }
      return result;
    },
    setSolutionBusy(busy) {
      if (!!state.solutionBusy===busy) return;
      state.solutionBusy=busy;
      renderRunControls();
      renderDebugPanel();
      if (busy && !global.chrome?.webview && !global.webkit?.messageHandlers?.zan) startExecPoll();
    },
    runEntryFile: entryPath => startExecution("run",entryPath || ""),
    layout: function () {
      if (state.editor) state.editor.layout();
    },
    getBreakpoints: function () {
      const out = {};
      Object.keys(state.breakpointsByPath).forEach(k => {
        out[k] = Array.from(state.breakpointsByPath[k]).sort((a, b) => a - b);
      });
      return out;
    },
    appendRunOutput,
    openActiveInDesigner,
    switchCompanionViewFile,
    _testHelpers: {
      resolveHtmlViewCompanionPath,
      detectDesignerTargetAtLine
    }
  };

  document.addEventListener("DOMContentLoaded", init);
})(window);
