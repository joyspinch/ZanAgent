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
  const LSP_TO_MONACO_KIND = {
    1: 18, // Text
    2: 0,  // Method
    3: 1,  // Function
    4: 2,  // Constructor
    5: 3,  // Field
    6: 4,  // Variable
    7: 5,  // Class
    8: 7,  // Interface
    9: 8,  // Module
    10: 9, // Property
    11: 12, // Unit
    12: 13, // Value
    13: 15, // Enum
    14: 17, // Keyword
    15: 27, // Snippet
    16: 19, // Color
    17: 20, // File
    18: 21, // Reference
    19: 22, // Folder
    20: 16, // EnumMember
    21: 14, // Constant
    22: 6,  // Struct
    23: 10, // Event
    24: 11, // Operator
    25: 24  // TypeParameter
  };

  const tools=global.ZanWorkspace;
  const presentationListeners=new Set();
  const presentationChanged=()=>presentationListeners.forEach(listener=>listener());
  const watchPresentation=listener=>{
    presentationListeners.add(listener);
    return {dispose:()=>presentationListeners.delete(listener)};
  };
  const ZAN_SEMANTIC_LEGEND = {
    tokenTypes: [
      "namespace", "type", "class", "enum", "interface", "struct",
      "parameter", "variable", "property", "function", "method"
    ],
    tokenModifiers: []
  };

  const ZAN_MONARCH = {
    defaultToken: "",
    tokenPostfix: ".zan",
    keywords: [
      "using", "namespace", "public", "private", "protected", "internal", "static",
      "class", "struct", "interface", "enum", "delegate", "event", "const", "readonly",
      "void", "bool", "byte", "sbyte", "short", "ushort", "int", "uint", "long", "ulong",
      "float", "double", "decimal", "char", "string", "object", "var", "nint", "nuint",
      "true", "false", "null", "this", "base", "new", "deinit",
      "if", "else", "switch", "case", "default", "for", "foreach", "in", "while", "do",
      "break", "continue", "return", "try", "catch", "finally", "throw", "lock",
      "async", "await", "ref", "out", "params", "is", "as", "typeof", "sizeof",
      "partial", "abstract", "virtual", "override", "sealed", "extern", "operator",
      "implicit", "explicit", "yield", "checked", "unchecked", "DllImport"
    ],
    tokenizer: {
      root: [
        [/^\s*#\s*(?:if|elif|else|endif|region|endregion|define|undef|pragma).*$/, "keyword.preprocessor"],
        [/\/\*/, "comment", "@comment"],
        [/\/\/.*$/, "comment"],
        [/\$"/, { token: "string.quote", bracket: "@open", next: "@istring" }],
        [/@"/, { token: "string.quote", bracket: "@open", next: "@vstring" }],
        [/"/, { token: "string.quote", bracket: "@open", next: "@dstring" }],
        [/'/, { token: "string.quote", bracket: "@open", next: "@sstring" }],
        [/([.])([a-zA-Z_]\w*)(?=\s*\()/, ["delimiter", "method"]],
        [/([.])([a-zA-Z_]\w*)/, ["delimiter", "identifier"]],
        [/[A-Z][a-zA-Z0-9_]*/, "type.identifier"],
        [/[a-z_][a-zA-Z0-9_]*/, {
          cases: {
            "@keywords": "keyword",
            "@default": "identifier"
          }
        }],
        [/0[xX][0-9a-fA-F_]+(?:[uUlL]{0,2})/, "number.hex"],
        [/0[bB][01_]+(?:[uUlL]{0,2})/, "number.binary"],
        [/\d[\d_]*\.\d[\d_]*(?:[eE][-+]?\d+)?[fFdDmM]?/, "number.float"],
        [/\d[\d_]*(?:[eE][-+]?\d+)?[fFdDmMuUlL]*/, "number"],
        [/[{}()\[\]]/, "@brackets"],
        [/=>|\?\?|\?\.|==|!=|<=|>=|&&|\|\||<<|>>|\+\+|--|\+=|-=|\*=|\/=|%=/, "operator"],
        [/[=+\-*\/%^!<>&|~?:]/, "operator"],
        [/[;,.]/, "delimiter"],
        [/[ \t\r\n]+/, ""]
      ],
      dstring: [
        [/[^\\"]+/, "string"],
        [/\\./, "string.escape"],
        [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
      ],
      istring: [
        [/[^\\"{}]+/, "string"],
        [/\\./, "string.escape"],
        [/\{\{/, "string.escape"],
        [/\}\}/, "string.escape"],
        [/\{[^}]*\}/, "identifier"],
        [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
      ],
      vstring: [
        [/[^"]+/, "string"],
        [/""/, "string.escape"],
        [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
      ],
      sstring: [
        [/[^\\']+/, "string"],
        [/\\./, "string.escape"],
        [/'/, { token: "string.quote", bracket: "@close", next: "@pop" }]
      ],
      comment: [
        [/[^/*]+/, "comment"],
        [/\*\//, "comment", "@pop"],
        [/[/*]/, "comment"]
      ]
    }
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
    pendingOpenQueue: [],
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

  async function rpcInvoke(method, params) {
    if (global.zan && typeof global.zan.invoke === "function") {
      try {
        const res = await global.zan.invoke(method, params || {});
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

  function persistWorkspaceState() {
    if (!state.workspaceRoot || !global.localStorage) return;
    try {
      const payload = {
        tabs: state.tabs.map(t => t.path),
        pinned: state.tabs.filter(t=>t.pinned).map(t=>t.path),
        activePath: state.activePath || "",
        breakpoints: collectBreakpointsMap(),
        bpOptions: state.bpOptions,
        watches: state.watches
      };
      global.localStorage.setItem(storageKeyForWorkspace(state.workspaceRoot), JSON.stringify(payload));
    } catch (e) {}
  }

  function loadPersistedWorkspaceState(root) {
    if (!root || !global.localStorage) return null;
    try {
      const raw = global.localStorage.getItem(storageKeyForWorkspace(root));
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
    if (!tab) return null;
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

  function getOrCreateModel(tab) {
    const m = state.monaco;
    if (!m || !tab) return null;
    const key = pathKey(tab.path);
    if (state.modelsByKey[key] && !state.modelsByKey[key].isDisposed()) {
      return state.modelsByKey[key];
    }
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
      curTab.content = model.getValue();
      if (curTab.recoveryBase && curTab.content===curTab.savedContent) {
        curTab.recoveryBase=null;
        curTab.diskChanged=false;
      }
      curTab.dirty = !!curTab.saveUncertain || curTab.diskChanged || curTab.content !== curTab.savedContent;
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
    navigation.bind(tab.path,model);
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
      if (watcher!==packageWatcher || !st?.warming || pathKey(rootPath)!==pathKey(st.workspaceRoot)) return;
      state.lspStatus=st;
      renderLspStatus();
      startLspStatusPoll();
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
    for (const [key,p] of unique) {
      if (root !== state.workspaceRoot || token?.isCancellationRequested) return unavailable;
      if (state.modelsByKey[key]) continue;
      const rel = relPathFromAny(p), uri = modelUriForTab({path:p});
      let content = global.ZanIntelliSense.sdkFile(fullPathForRel(p))?.source ?? global.ZanRelations.sourceOf(rel);
      if (content == null && p.startsWith('zan-builtin:/')) continue;
      if (content == null) {
        const rd = await rpcInvoke('wb_read_file', {path:rel});
        if (root !== state.workspaceRoot || token?.isCancellationRequested) return unavailable;
        if (state.modelsByKey[key]) continue;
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
    return Object.fromEntries(Object.entries(collectBreakpointsMap()).map(([path,lines])=>[path,breakpointSpecs(path,lines)]));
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
    else if (st.running || st.compiling) {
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
    if (!tab || !/\.zan$/i.test(tab.path) || !line) return;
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
    const key = pathKey(tab.path);
    if (compileEdits && /\.zan$/i.test(tab.path)) compileEdits.add(key);
    if ((state.dapStatus.running || state.dapStatus.compiling) && /\.zan$/i.test(tab.path) && !editedDuringDebug.has(key)) {
      editedDuringDebug.add(key);
      presentationChanged();
      debugContext = "";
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

  function getDiagsForPath(p) {
    const raw = state.diagnosticsByPath[pathKey(p)] || [];
    if(!state.lspStatus.warmed && !state.indexing && !raw.length){
      const tab=state.tabs.find(t=>pathKey(t.path)===pathKey(p));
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

  let tabActions, recovery;
  function revealActiveTab() {
    el('editorTabsBar')?.querySelector('.editor-tab.active')?.scrollIntoView({inline:'nearest',block:'nearest'});
    global.ZanFileTree?.track(state.activePath);
  }

  function renderTabs() {
    markdown.changed(getActiveTab());
    const bar = el("editorTabsBar");
    const btnComp = el("btnSwitchCompanion");
    if (!bar) return;
    if (state.tabs.length === 0) {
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
    bar.innerHTML = state.tabs.map(t => {
      const active = pathKey(t.path) === pathKey(state.activePath);
      const diags = getDiagsForPath(t.path);
      const errCount = diags.filter(d => (d.severity || 1) === 1).length;
      const warnCount = diags.length - errCount;
      let diagTag = "";
      if (errCount > 0) diagTag = `<span class="tab-diag-err">${errCount}</span>`;
      else if (warnCount > 0) diagTag = `<span class="tab-diag-warn">${warnCount}</span>`;
      return `
        <div class="editor-tab${active ? " active" : ""}${t.pinned?' pinned':''}" data-path="${escapeHtml(t.path)}" title="${escapeHtml(t.path)}" tabindex="${active?0:-1}" aria-haspopup="menu" aria-current="${active?'page':'false'}">
          ${t.pinned?'<span class="tab-pin" data-wb-icon="pinned" aria-label="已固定" title="已固定"></span>':''}
          <span class="editor-tab-name">${escapeHtml(t.name)}</span>
          ${t.saving ? '<span class="editor-tab-dirty editor-tab-saving" title="正在保存" aria-label="正在保存">…</span>' :
            t.dirty ? `<span class="editor-tab-dirty" title="${t.saveUncertain?'未能确认保存结果，请单独保存核对':'未保存修改'}">●</span>` : ""}
          ${diagTag}
          <button class="editor-tab-close" data-close="${escapeHtml(t.path)}" title="关闭标签">&times;</button>
        </div>
      `;
    }).join("");
    tabActions?.rendered();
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
    if (diagEl) diagEl.textContent = tab.diagPending ? '正在检查…' : tab.diagUnavailable ? '等待诊断' : `错误 ${errs} · 警告 ${warns}`;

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
    if(lastPresentationMode!==!!st.warmed || (referenceQuery && referenceQuery.warmed!==!!st.warmed)) {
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
      return `<div><span class="problem-sev sev-${d.severity}">${label} ${escapeHtml(d.code)}</span> ${escapeHtml(d.message)}<br><span class="problem-loc font-mono">${escapeHtml(loc)}</span></div>`;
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
      const fix = d.fix ? `<button class="problem-fix" title="${escapeHtml(d.fix.title)}">${escapeHtml(d.fix.title)}</button>` : '';
      return `<div class="problem-item${selectedProblem === d ? ' selected' : ''}" data-row="${i}" data-path="${path}" data-line="${line}" data-col="${column}">
        <button class="problem-jump" title="${message} · ${path}:${line}:${column}">
          <span class="problem-sev sev-${d.severity}">${label} ${code}</span>
          <span class="problem-msg">${escapeHtml(d.summary || d.message)}</span>
          <span class="problem-loc font-mono">${group ? `工程 · ${path}` : escapeHtml(tab.name)}:${line}:${column}</span>
        </button>${fix}</div>`;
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
      digest: res.digest, mtime: res.mtime || 0, diskChanged: false, dirty: false, viewState: null
    };
  }

  async function openFile(filePath, targetLine, targetCol, fromHistory = false, canNavigate = null, onActivated = null) {
    const norm = relPathFromAny(filePath);
    if (!norm) return;

    if (!state.monaco || !state.editor) {
      state.pendingOpenQueue.push({ filePath: norm, targetLine, targetCol });
      if (typeof global.switchMainMode === "function") global.switchMainMode("editor");
      return;
    }

    if (typeof global.switchMainMode === "function") {
      global.switchMainMode("editor");
    }

    const sdk=global.ZanIntelliSense.sdkFile(fullPathForRel(norm));
    if (sdk) {
      await ensureModelsForPaths([sdk.path]);
      return showSdkFile(sdk,targetLine || 1,targetCol || 1);
    }
    if (norm.startsWith('zan-builtin:/')) return false;
    let existing = state.tabs.find(t => pathKey(t.path) === pathKey(norm));
    if (!existing) {
      const root = state.workspaceRoot, revision=workspaceRevision;
      let res = await rpcInvoke("wb_read_file", { path: norm, withDigest:true, expectedRoot:root });
      // The HTTP fallback returns null on a dropped response. Retry a read only,
      // never a reported file error, and never across workspaces.
      if (res==null && root===state.workspaceRoot) res=await rpcInvoke('wb_read_file',{path:norm,withDigest:true,expectedRoot:root});
      if (root !== state.workspaceRoot || revision!==workspaceRevision) return false;
      if (!validFileRead(res,norm)) {
        appendRunOutput(`[打开失败] ${norm}: ${res && res.error ? res.error : "无法读取"}`);
        if (diskBlocked(res)) showDiskWarning(res);
        return false;
      }
      existing = state.tabs.find(t => pathKey(t.path) === pathKey(norm)) || tabFromRead(norm, res);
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

  function validFileRead(reply,path,requireDigest=false) {
    return reply?.ok===true && !diskBlocked(reply) && fileReplyMatches(reply,path) && typeof reply.content==='string' &&
      (!requireDigest || (!!reply.path && typeof reply.digest==='string' && !!reply.digest));
  }

  async function restoreDraft(doc,valid) {
    const path=doc.path, key=pathKey(path);
    const find=()=>state.tabs.find(t=>pathKey(t.path)===key);
    const prior=find();
    if (isFileUnsettled(path)) throw Error('该文件已有修改，请先保存或处理当前编辑。');
    const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:doc.root,withDigest:true});
    if (!valid() || switchingWorkspace || doc.root!==state.workspaceRoot || prior!==find() || isFileUnsettled(path))
      throw Error('文件或工程已变化，请重新检查。');
    if (diskBlocked(disk)) throw Error(disk.error);
    const missing=disk?.ok===false && disk.missing===true;
    if (!missing && !validFileRead(disk,path,true)) throw Error('无法确认原文件，请稍后再试。');
    if (prior && (missing || disk.content!==prior.savedContent)) {
      await checkTabExternalChange(prior,true);
      throw Error('磁盘文件已变化，请核对后再次恢复。');
    }
    if (!missing && doc.content===disk.content) throw Error('草稿已与磁盘一致，可删除此副本。');
    const conflict=missing || disk.digest!==doc.base;
    if (conflict && !global.confirm(missing?'源文件已删除。仅恢复到编辑器，保存时再确认是否重建？':
      '磁盘上的源码已经变化。仅恢复到编辑器，保存时再确认是否覆盖？')) throw Error('已取消，草稿仍保留。');
    const tab=prior || tabFromRead(path,missing?{content:'',digest:doc.base}:disk);
    if (!prior) state.tabs.push(tab);
    activateTab(tab.path);
    tab.diskCheck=null;
    const model=getOrCreateModel(tab);
    if (missing) tab.savedContent=null;
    if (conflict) {
      tab.recoveryBase=doc.base;
      tab.diskChanged=true;
    }
    recovery.adopt(tab,doc);
    model.pushStackElement();
    model.pushEditOperations(null,[{range:model.getFullModelRange(),text:doc.content}],()=>null);
    model.pushStackElement();
    tab.content=model.getValue();
    tab.dirty=conflict || tab.content!==tab.savedContent;
    recovery.edited(tab);
    indexTab(tab);
    renderTabs();
    changes?.notify();
    global.showToast?.(conflict?'草稿已恢复，磁盘版本不同，请核对后单独保存':'已恢复到编辑器，可撤销，尚未保存');
  }

  async function checkTabExternalChange(tab,checkText=false) {
    if (!tab || tab.saving || switchingWorkspace || resolvingDisk()) return;
    const path=tab.path, root=state.workspaceRoot, ticket=tab.diskCheck={};
    const current=()=>tab.diskCheck===ticket && !tab.saving && !switchingWorkspace && !resolvingDisk() && state.tabs.includes(tab) &&
      root===state.workspaceRoot && tab.path===path;
    const st = await rpcInvoke("wb_stat_file", {path,expectedRoot:root});
    if (!current()) return;
    if (diskBlocked(st)) return showDiskWarning(st);
    if (!st?.ok || !fileReplyMatches(st,path) || typeof st.exists!=='boolean') return;
    if (!st.exists) {
      if (!tab.dirty) {
        closeTab(path,true);
        rememberRemovedSource(pathKey(path));
        global.ZanIntelliSense.removeWorkspaceFile(path);
      } else {
        tab.diskChanged=true;
        changes?.notify();
      }
      return;
    }
    if (!checkText && !tab.diskChanged && !tab.saveUncertain && (!st.mtime || !tab.mtime || String(st.mtime)===String(tab.mtime))) {
      if (!tab.mtime && st.mtime) tab.mtime=st.mtime;
      return;
    }
    const rd = await rpcInvoke('wb_read_file',{path,withDigest:true,expectedRoot:root});
    if (!current()) return;
    if (diskBlocked(rd)) return showDiskWarning(rd);
    if (!validFileRead(rd,path,!!tab.digest)) return;
    if (rd.content===tab.savedContent) {
      if (tab.recoveryBase) return;
      tab.mtime=rd.mtime||st.mtime;
      tab.digest=rd.digest;
      if (tab.diskChanged || tab.saveUncertain) {
        tab.diskChanged=tab.saveUncertain=false;
        tab.dirty=tab.content!==tab.savedContent;
        recovery?.edited(tab);
        changes?.notify();
        renderTabs();
      }
      return;
    }
    if (tab.dirty) {
      if (!tab.diskChanged) global.showToast?.(`磁盘上的 ${tab.name} 已被外部修改，保存时将提示确认`);
      tab.diskChanged=true;
      changes?.notify();
      return;
    }
    changes?.edited(path);
    tab.content=tab.savedContent=rd.content;
    tab.digest=rd.digest;
    tab.mtime=rd.mtime||st.mtime;
    queueProjectCheck();
    invalidateDiagnostics(tab);
    indexTab(tab);
    const model = state.modelsByKey[pathKey(path)];
    if (model && !model.isDisposed() && model.getValue()!==tab.content) {
      state.suppressModelSync=true;
      try {
        navigation.detach(model);
        model.setValue(tab.content);
        navigation.bind(path,model);
      } finally { state.suppressModelSync=false; }
    }
    renderTabs();
    updateStatusBar();
    if (/\.zan$/i.test(path)) syncLspOpen(tab);
    global.showToast?.('↻ 已自动同步磁盘外部变更: '+tab.name);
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

  function activateTab(filePath, targetLine, targetCol) {
    const prev = getActiveTab();
    if (prev && state.editor) {
      if (prev.path !== filePath) prev.completion = null;
      prev.viewState=saveTabViewState();
    }

    state.activePath = filePath;
    const cur = getActiveTab();
    if (cur && targetLine>=1 && /\.(md|markdown)$/i.test(cur.path) && cur.mdView!=='split') cur.mdView='source';
    renderProblemsPanel();
    renderTabs();
    renderEditorSurface();
    revealActiveTab();
    if (cur && targetLine && targetLine >= 1) {
      jumpToCursor(targetLine, targetCol || 1);
    } else if (state.editor) {
      markdown.focus();
    }
    persistWorkspaceState();

    if (cur) {
      checkTabExternalChange(cur);
      if (cur.path.toLowerCase().endsWith(".zan")) {
        syncLspOpen(cur);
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

  function disposeTabs(group) {
    const closing=new Set(group), current=getActiveTab();
    const remaining=state.tabs.filter(t=>!closing.has(t));
    if (closing.has(current)) {
      const next=state.tabs.slice(state.tabs.indexOf(current)+1).find(t=>!closing.has(t)) || remaining.at(-1);
      state.activePath=next?.path || '';
    }
    for (const tab of group) {
      recovery?.clear(tab);
      detachDocument(tab);
      if (tab.dirty) {
        navigation.removeIf(p=>pathKey(p.path)===pathKey(tab.path));
        if (tab.diskChanged || tab.saveUncertain) {
          // Discard the draft, but never put a known stale baseline back into F12.
          global.ZanIntelliSense.removeWorkspaceFile(tab.path);
          indexTransferredFile(tab.path);
        } else indexTab(tab,tab.savedContent);
      }
      if (/\.zan$/i.test(tab.path)) rpcInvoke('wb_lsp_close',{path:tab.path});
      const key=pathKey(tab.path), model=state.modelsByKey[key];
      disposeEditorModel(model);
      delete state.modelsByKey[key];
    }
    state.tabs=remaining;
    changes?.notify();
    renderTabs();renderEditorSurface();renderProblemsPanel();
    if (closing.has(current)) {
      revealActiveTab();
      if (remaining.length) markdown.focus();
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

  async function saveTab(tab, batch) {
    if (!tab) return;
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
    tab.diskCheck=null;
    tab.saving=writeTab(tab,false,batch);
    renderTabs();
    changes?.notify();
    try { return !!await tab.saving && !tab.dirty; }
    finally {
      tab.saving=null;
      if (state.tabs.includes(tab)) {
        recovery?.edited(tab);
        renderTabs();
        changes?.notify();
      }
    }
  }

  async function writeTab(tab, force, batch, expectedDigest=tab.recoveryBase || tab.digest) {
    const path = tab.path;
    const root=state.workspaceRoot;
    const content = tab.content;
    const deletion=tab.deletion;
    const current=()=>root===state.workspaceRoot && state.tabs.includes(tab) && path===tab.path && deletion===tab.deletion;
    if (state.lspStatus.warmed && /\.zan$/i.test(path)) await ensureDocument(tab);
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
    let res = await rpcInvoke("wb_lsp_save", {
      path, content, expectedRoot:root, expectedDigest,
      baseVersion: tab.sync?.text === content ? tab.sync.version : 0,
      expectedMtime: tab.mtime || 0,
      force: !!force
    });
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
    if (res?.ok!==true || !fileReplyMatches(res,path) || res.data!==undefined ||
        (expectedDigest && (!res.path || typeof res.digest!=='string' || !res.digest))) {
      const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:root,withDigest:true});
      if (!current()) return false;
      const readable=validFileRead(disk,path,!!expectedDigest);
      if (readable && disk.content===content) {
        res=disk;
      } else {
        if (!readable) {
          tab.saveUncertain=tab.dirty=true;
        } else if (disk.content!==tab.savedContent) {
          tab.diskChanged=tab.dirty=true;
        }
        const confirmedDisk=res?.missing ? disk?.ok===false && fileReplyMatches(disk,path) &&
          (disk.missing===true || (disk.missing===undefined && !disk.error && res.diskDigest==='missing')) :
          readable && (!expectedDigest || disk.digest===res?.diskDigest);
        if (diskBlocked(disk) || !confirmedDisk || res?.conflict!==true || !fileReplyMatches(res,path) ||
            (expectedDigest && (typeof res.diskDigest!=='string' || !res.diskDigest || res.missing && res.diskDigest!=='missing'))) {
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
      if (global.confirm?.(question) && current() && getActiveTab()===tab && tab.content===content) return writeTab(tab,true,false,res.diskDigest);
      return;
    }
    return acceptSave(tab,path,content,res,batch);
  }

  function acceptSave(tab,path,content,res,batch) {
    tab.savedContent = content;
    tab.recoveryBase=null;
    tab.digest = res.digest;
    tab.saveUncertain = tab.diskChanged = false;
    tab.dirty = tab.content !== content;
    if (res.mtime) tab.mtime = res.mtime;
    if (/^tasks\.md$/i.test(path)) global.dispatchEvent(new Event('zan-tasks-saved'));
    else if (/^(src|tests|web)\//i.test(path)) global.dispatchEvent(new CustomEvent('zan-delivery-saved',{detail:path}));
    if (/\.(zan|proj|html?)$/i.test(path)) {
      if (batch) { resetProjectCheck(); renderProblemsPanel(); }
      else queueProjectCheck();
    }
    if (!batch) global.showToast?.(tab.dirty ? `${tab.name} 仍有新修改未保存` : "✓ 已保存 " + tab.name);
    indexTab(tab);
    if (tab === getActiveTab()) refreshSymbols(tab);
    return true;
  }

  let savingAll = false, batchSupported = false;
  async function commitFiles(root,files,editor=false) {
    if (resolvingDisk()) throw Error('正在处理保存记录，请稍后再保存');
    if (!batchSupported || root!==state.workspaceRoot) throw Error('工程已切换或当前版本不支持关联保存');
    const revision=workspaceRevision;
    const reply=await rpcInvoke('wb_lsp_save_batch',{op:'save',expectedRoot:root,files,editor});
    if (root!==state.workspaceRoot || revision!==workspaceRevision) throw Error('工程已切换，请核对原工程');
    if (diskBlocked(reply)) throw Error(reply.error);
    if (reply?.ok===true && Array.isArray(reply.items) && reply.items.length===files.length &&
        files.every(({path},i)=>reply.items[i]?.path===path && /^[a-f0-9]{64}$/i.test(reply.items[i].digest))) return reply.items;
    // A transport failure is not evidence that the write failed. Do not retry.
    const rows=[];
    for (const {path,content} of files) {
      const disk=await rpcInvoke('wb_read_file',{path,expectedRoot:root,withDigest:true});
      if (diskBlocked(disk)) throw Error(disk.error);
      if (root!==state.workspaceRoot || revision!==workspaceRevision || !validFileRead(disk,path,true) || disk.content!==content)
        throw Error(reply?.error || `无法确认 ${path} 的保存结果，请核对磁盘内容`);
      rows.push(disk);
    }
    const check=await rpcInvoke('wb_lsp_save_batch',{op:'inspect',expectedRoot:root});
    if (root!==state.workspaceRoot || revision!==workspaceRevision) throw Error('工程已切换，请核对原工程');
    if (!check?.ok || diskBlocked(check) || check.pending!==false) throw Error(check?.error || '请按 Ctrl+Q 处理未完成的保存');
    return rows;
  }

  async function saveGroup(entries) {
    const root=state.workspaceRoot;
    const valid=()=>root===state.workspaceRoot && !switchingWorkspace && !resolvingDisk() && !global.ZanDesigner?.isSaving?.() &&
      entries.every(({tab,path,content})=>state.tabs.includes(tab) && tab.path===path && tab.content===content);
    if (!valid() || entries.some(({tab})=>tab.saving)) {
      global.showToast?.('有文件正在保存或已变化，请核对后再保存');
      return false;
    }
    const run=async()=>{
      try {
        if (state.lspStatus.warmed) for (const {tab,path} of entries) {
          if (/\.zan$/i.test(path)) await ensureDocument(tab);
        }
        if (!valid()) throw Error('保存前编辑内容已变化，请重新保存');
        const files=entries.map(({tab,path,content})=>({path,content,expectedDigest:tab.recoveryBase||tab.digest,
          baseVersion:tab.sync?.text===content ? tab.sync.version : -1}));
        const rows=await commitFiles(root,files,true);
        if (root!==state.workspaceRoot) return false;
        for (const [i,{tab,path,content}] of entries.entries()) {
          if (state.tabs.includes(tab) && tab.path===path) acceptSave(tab,path,content,rows[i],true);
        }
        return true;
      } catch (error) {
        appendRunOutput(`[关联保存失败] ${error.message}`);
        global.showToast?.(error.message,'error');
        if (root===state.workspaceRoot) for (const {tab,path} of entries) {
          if (state.tabs.includes(tab) && tab.path===path) tab.saveUncertain=tab.dirty=true;
        }
        return false;
      }
    };
    const job=Promise.resolve().then(run);
    for (const {tab} of entries) {tab.diskCheck=null;tab.saving=job;}
    renderTabs();changes?.notify();
    try {
      if (!await job) return false;
      if (valid() && entries.every(({tab})=>!tab.dirty)) return true;
      const changed=entries.filter(({tab})=>tab.dirty).map(({path})=>path);
      appendRunOutput(`[仍有新编辑] ${changed.join('、')}`);
      global.showToast?.('已保存提交时的内容，后续编辑仍未保存','warning');
      return false;
    }
    finally {
      for (const {tab} of entries) {
        if (tab.saving===job) tab.saving=null;
        if (state.tabs.includes(tab)) recovery?.edited(tab);
      }
      renderTabs();changes?.notify();queueProjectCheck();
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
      const busy=()=>savingAll || global.ZanDesigner?.isSaving?.() || related().some(t=>t.saving);
      const unsettled=()=>related().some(t=>t.dirty || t.diskChanged || t.saveUncertain);
      if (op==='inspect' || (!keep && conflict)) {
        switchBottomTab('output');
        return global.showToast?.(conflict?'有外部修改，请核对输出和磁盘文件后再决定是否保留':'完整清单见输出。按 Ctrl+Q 选择还原或保留。',conflict?'warning':'info');
      }
      if (busy()) return warn('文件正在保存，请稍后重新核对');
      if (!keep && unsettled()) return warn('相关文件有未保存的编辑或冲突，请先备份并处理编辑，再还原');
      const question=keep?'保留当前磁盘版本并永久清除这组备份？此后无法用此记录还原。':
        '将整组文件还原至操作前？已写入的内容将被撤销，成功后将清除备份。';
      const message=[heading,root,risk,question,keep && unsettled() && '未保存的编辑将留在编辑器中，不会写入磁盘。',
        '请先关闭其他正在编辑本工程的窗口。',...lines.slice(0,12),
        lines.length>12 && '其余文件见输出。可取消后先核对完整清单。'].filter(Boolean).join('\n');
      if (!global.confirm?.(message) || !current()) return;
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
      if (current()) global.showToast?.(keep?'已保留磁盘版本并清除保存记录':'已还原这组文件');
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
      if (batchSupported && pending.length>1) {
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

  // --- LSP Sync & Intelligence ---
  function detachDocument(tab) {
    clearTimeout(tab.changeTimer);
    tab.changeTimer = null;
    if (tab.sync) tab.sync.closed = true;
    invalidateDiagnostics(tab);
    tab.diagPending = false;
    tab.sync = null;
    tab.completion = null;
  }

  function indexTab(tab, content = tab.content) {
    if (/\.(zan|html?)$/i.test(tab.path)) global.ZanIntelliSense?.indexWorkspaceFile(tab.path, content);
    if (!state.indexing) packageWatcher?.changed();
    if (tab === getActiveTab() && content === tab.content) syncNavigation();
  }

  function documentSync(tab) {
    if (!state.tabs.includes(tab) || !state.lspStatus.warmed) return null;
    return tab.sync ||= new global.ZanDocumentSync(tab.path, rpcInvoke);
  }

  async function ensureDocument(tab) {
    const sync = documentSync(tab);
    return !!sync && await sync.ensure(tab.content, state.lspStatus.incrementalSync) &&
      tab.sync === sync && tab.content === sync.text;
  }

  // The text alone cannot distinguish an edit followed by undo. Guard the
  // model generation as well as the native document version and tab lifetime.
  async function queryDocument(method, params, token) {
    const tab = state.tabs.find(t => t.path === params.path);
    if (!tab || token?.isCancellationRequested) return null;
    const sync = documentSync(tab);
    if (!sync) return null;
    const content = tab.content, model = state.modelsByKey[pathKey(tab.path)], version = model?.getVersionId();
    const current = () => tab.sync === sync && !sync.closed && state.lspStatus.warmed &&
      tab.content === content && !token?.isCancellationRequested &&
      (!model || (!model.isDisposed() && model.getVersionId() === version));
    const revision = sync.revision;
    const result = await sync.query(method, params, content, state.lspStatus.incrementalSync, current);
    if (current() && sync.revision !== revision && tab.diagPending && tab.diagRequest?.version !== sync.version && !tab.changeTimer) {
      fetchAndApplyDiags(tab);
    }
    return current() ? result : null;
  }

  async function syncLspOpen(tab) {
    if (!tab || !tab.path.toLowerCase().endsWith(".zan")) return;
    if (!tab.sync && state.lspStatus.warmed) invalidateDiagnostics(tab);
    const content = tab.content;
    if (await ensureDocument(tab)) {
      refreshSymbols(tab);
      fetchAndApplyDiags(tab);
    } else if (tab.content === content) diagnosticsUnavailable(tab);
  }

  function diagnosticsUnavailable(tab) {
    if (!state.tabs.includes(tab) || !tab.diagPending) return;
    tab.diagUnavailable = true;
    tab.diagPending = false;
    renderProblemsPanel();
    updateStatusBar();
  }

  async function refreshSymbols(tab) {
    if (!tab || !tab.path.toLowerCase().endsWith(".zan")) return;
    const res = await queryDocument("wb_lsp_symbols", { path: tab.path });
    if (res && res.ok && Array.isArray(res.symbols)) {
      if (pathKey(state.activePath) === pathKey(tab.path)) {
        tab.symbols = res.symbols;
        tab.symbolText = tab.content;
        if (!classMode) renderSymbolsPanel();
      }
    }
  }

  function invalidateDiagnostics(tab) {
    clearTimeout(tab.diagTimer);
    tab.diagRequest = null;
    tab.diagSequence = 0;
    tab.diagUnavailable = false;
    if (!/\.zan$/i.test(tab.path)) return;
    const key = pathKey(tab.path), hadResults = !!state.diagnosticsByPath[key];
    const pending = state.lspStatus.warmed && !tab.sync?.closed;
    const hadNotes=!!tab.localNotes;
    if (hadResults || hadNotes) {
      tab.localNotes=null;
      delete state.diagnosticsByPath[key];
      applyDiagnosticsToModel(tab.path);
      updateAiContextBadges();
    }
    if (hadResults || hadNotes || tab.diagPending !== pending || projectResult?.groups.has(key)) {
      tab.diagPending = pending;
      renderProblemsPanel();
    }
  }

  function receiveDiagnostics(tab, packet) {
    if (!tab || !state.tabs.includes(tab) || !global.ZanDiagnostics.accepts(tab.sync, tab.content, packet, tab.diagSequence)) return false;
    clearTimeout(tab.diagTimer);
    tab.diagRequest = null;
    tab.diagPending = false;
    tab.diagUnavailable = false;
    tab.diagSequence = packet.sequence || 0;
    if (packet.diagnostics.some(d => d?.code === 'S0114') && global.ZanRelations.sourceOf(tab.path) !== tab.content) indexTab(tab);
    state.diagnosticsByPath[pathKey(tab.path)] = global.ZanDiagnostics.normalize(tab.content, packet.diagnostics, tab.path);
    applyDiagnosticsToModel(tab.path);
    renderTabs();
    renderProblemsPanel();
    updateStatusBar();
    updateAiContextBadges();
    return true;
  }

  async function fetchAndApplyDiags(tab) {
    const sync = tab.sync, version = sync?.version;
    if (!sync || sync.closed || !version || sync.text !== tab.content) return;
    const request = {version};
    tab.diagRequest = request;
    clearTimeout(tab.diagTimer);
    // The native push can arrive before didChange is acknowledged. The HTTP
    // bridge also needs a bounded retry while zan-lsp is computing the result.
    const waits = [100, 200, 400, 800, 1500, 3000, 5000];
    async function read(attempt) {
      if (tab.diagRequest !== request) return;
      const packet = await rpcInvoke('wb_lsp_diagnostics', { path: tab.path });
      if (tab.diagRequest !== request || sync !== tab.sync || version !== sync.version || tab.content !== sync.text) return;
      if (packet?.ok && receiveDiagnostics(tab, packet)) return;
      if (packet?.pending && attempt < waits.length) {
        tab.diagTimer = setTimeout(() => read(attempt + 1), waits[attempt]);
      } else diagnosticsUnavailable(tab);
    }
    await read(0);
  }


  function scheduleLspChange(tab) {
    clearTimeout(tab.changeTimer);
    tab.completion = null;
    tab.changeTimer = setTimeout(async () => {
      tab.changeTimer = null;
      if (!state.tabs.includes(tab)) return;
      indexTab(tab);
      if (!/\.zan$/i.test(tab.path)) return;
      const content = tab.content;
      if (!await ensureDocument(tab)) {
        if (tab.content === content) diagnosticsUnavailable(tab);
        return;
      }
      if (tab === getActiveTab()) refreshSymbols(tab);
      fetchAndApplyDiags(tab);
    }, 280);
  }

  function appendDiffLine(parent, content, sign) {
    const row = document.createElement('div');
    row.className = sign === '+' ? 'extract-add' : 'extract-remove';
    row.dataset.sign = sign;
    row.textContent = content;
    parent.append(row);
  }

  function renderRenamePreview(preview, files) {
    preview.replaceChildren();
    for (const file of files) {
      const details = document.createElement('details');
      details.className = 'rename-file';
      details.open = true;
      const header = document.createElement('summary');
      header.textContent = `${file.path}  ·  ${file.edits.length} 处`;
      const hunk = document.createElement('section');
      hunk.className = 'extract-hunk';
      for (const row of file.rows) {
        const line = String(row.line).padStart(3) + '  ';
        appendDiffLine(hunk, line + row.before, '−');
        appendDiffLine(hunk, line + row.after, '+');
      }
      details.append(header, hunk);
      preview.append(details);
    }
    preview.scrollTop = preview.scrollLeft = 0;
  }

  async function readRenameFile(path, expected) {
    const disk = await rpcInvoke('wb_read_file', { path, withDigest:true, expectedRoot:state.workspaceRoot });
    if (!validFileRead(disk,path)) {
      throw new Error(`无法读取 ${path}，本次修改已停止`);
    }
    if (expected !== undefined && disk.content !== expected) throw new Error(`${path} 已在磁盘上变化，请刷新后重试`);
    return disk;
  }

  // Preflight every document before creating tabs or changing a single model.
  async function planRename(params, oldName, newName, valid) {
    flushPendingIndexEdits();
    for (const tab of state.tabs.slice()) {
      if (!valid()) return;
      if (/\.zan$/i.test(tab.path) && !await ensureDocument(tab)) throw new Error(`无法同步 ${tab.path}`);
    }
    if (!valid()) return;
    const ready = await queryDocument('wb_lsp_prepare_rename', params);
    if (!valid()) return;
    if (!ready?.ok || !ready.result) throw new Error(ready?.error || '语言服务无法确认此符号，未执行重命名');
    const { start, end } = ready.result.range || ready.result;
    if (start?.line !== params.line || start.character !== params.character || end?.line !== start.line ||
        end.character !== start.character + oldName.length || (ready.result.placeholder && ready.result.placeholder !== oldName)) {
      throw new Error('语言服务返回的位置与选中的符号不一致');
    }
    const result = await queryDocument('wb_lsp_rename', { ...params, newName });
    if (!valid()) return;
    if (!result?.ok || !Array.isArray(result.files) || !result.files.length) throw new Error(result?.error || '没有可重命名的符号');
    const files = [], seen = new Set();
    for (const entry of result.files) {
      const path = relPathFromAny(entry.path || entry.fullPath), key = pathKey(path);
      if (!/\.zan$/i.test(path) || path.includes(':') || path.split('/').some(s => !s || s === '..' || s === '.') ||
          seen.has(key) || (entry.fullPath && pathKey(relPathFromAny(entry.fullPath)) !== key)) {
        throw new Error('重命名结果含有重复或工程外的文件');
      }
      seen.add(key);
      const tab = state.tabs.find(t => pathKey(t.path) === key);
      const disk = await readRenameFile(path, tab?.savedContent ?? global.ZanRelations.sourceOf(path));
      if (!valid()) return;
      const changes = global.ZanRefactor.renameChanges(tab?.content ?? disk.content, entry.edits, oldName, newName);
      if (!changes) throw new Error(`${path} 的符号位置不匹配，请刷新工程后重试`);
      files.push({ path, disk, tab, ...changes });
    }
    tools.checkRenameCoverage(files, {path: params.path, line: params.line + 1, column: params.character + 1}, oldName, newName);
    return files;
  }

  async function prepareWorkspaceEdits(plans,valid){
    const files=[];
    for(const plan of plans){
      const {path,source}=plan;
      if(!/\.zan$/i.test(path) || path.includes(':') || normPath(path).split('/').some(s=>!s || s==='..' || s==='.')) throw Error('仅可修改工程内的 Zan 文件');
      const tab=state.tabs.find(t=>pathKey(t.path)===pathKey(path));
      if((tab?.content ?? global.ZanRelations.sourceOf(path))!==source) throw Error(`${path} 已变化，请重新预览`);
      const disk=await readRenameFile(path,tab?.savedContent ?? source);
      if(!valid()) return null;
      files.push({...plan,disk,tab});
    }
    return files;
  }

  function commitRename(files) {
    if (switchingWorkspace) throw Error('正在切换工程，已停止修改');
    // The bundled standalone Monaco uses one undo stack per resource. Its
    // UndoRedoGroup joins the versioned edits across these stacks.
    const Group = global.require('vs/platform/undoRedo/common/undoRedo').UndoRedoGroup;
    const group = new Group();
    const added = [], applied = [];
    try {
      for (const file of files) {
        if (!file.tab) {
          file.tab = tabFromRead(file.path, file.disk);
          state.tabs.push(file.tab);
          added.push(file.tab);
        }
        file.model = getOrCreateModel(file.tab);
        if (!file.model || file.model.getValue() !== file.tab.content) throw new Error(`${file.path} 内容已变化`);
        file.operations = file.edits.map(edit => ({ range: toMonacoRange(edit.range), text: edit.newText }));
      }
      for (const {model, operations} of files) {
        model.pushStackElement();
        model.pushEditOperations(null, operations, () => null, group);
        model.pushStackElement();
        applied.push(model);
      }
    } catch (error) {
      if (applied.length) applied.at(-1).undo();
      for (const tab of added) if (!tab.dirty) closeTab(tab.path, true);
      throw error;
    }
    for (const {tab} of files) indexTab(tab);
    persistWorkspaceState();
  }

  function previewRename() {
    const editor = state.editor, model = editor.getModel(), tab = getActiveTab();
    const dialog = el('extractDialog'), form = el('extractForm'), input = el('extractName');
    const preview = el('extractPreview'), apply = el('extractApply'), message = el('extractMessage');
    if (!model || !tab || dialog.open) return;
    // A native close event is queued. Finish the previous session before
    // installing new handlers if the dialog is reopened in the same frame.
    dialog.onclose?.();
    if (state.indexing) return global.showToast?.('请等待工程索引完成后再重命名');
    flushPendingIndexEdits();
    const offline=!state.lspStatus.warmed;
    const at = editor.getPosition(), word = model.getWordAtPosition(at);
    if (!word || !/^[A-Za-z_]\w*$/.test(word.word)) return global.showToast?.('请将光标放在要重命名的符号上');
    const params = lspPosFromMonaco(model, {lineNumber: at.lineNumber, column: word.startColumn});
    if (!params) return;
    const root = state.workspaceRoot, indexRevision = global.ZanRelations.revision;
    const opened = state.tabs.map(t => ({tab:t, path:t.path, content:t.content, saved:t.savedContent}));
    const current = () => root === state.workspaceRoot && indexRevision === global.ZanRelations.revision &&
      getActiveTab() === tab && editor.getModel() === model &&
      opened.length === state.tabs.length && opened.every(o => state.tabs.includes(o.tab) && o.tab.path === o.path &&
        o.tab.content === o.content && o.tab.savedContent === o.saved) && !state.indexing;
    el('extractTitle').textContent = (offline?'本地索引 · ':'')+`重命名 ${word.word}`;
    el('extractLabel').textContent = '新名称';
    el('extractFile').textContent = el('extractFile').title = tab.path;
    input.value = word.word;
    preview.style.tabSize = model.getOptions().tabSize;
    let revision = 0, files = null;
    function status(text, error = false, disabled = false) {
      message.textContent = text;
      message.classList.toggle('error', error);
      input.setAttribute('aria-invalid', String(error));
      apply.disabled = disabled;
    }
    function reset() {
      revision++;
      files = null;
      preview.replaceChildren();
      apply.textContent = '预览修改';
      if (input.value === word.word) status('输入新名称，按 Enter 查看影响范围', false, true);
      else if (!global.ZanRefactor.validName(input.value)) status('请输入有效的标识符，不能使用关键字', true, true);
      else status('Enter 预览 · Esc 取消');
    }
    input.oninput = reset;
    el('extractCancel').onclick = () => dialog.close();
    dialog.onkeydown = e => e.stopPropagation();
    dialog.onclose = () => {
      if (dialog.open) return;
      revision++;
      input.oninput = form.onsubmit = dialog.onclose = null;
      apply.textContent = '应用重构';
      preview.replaceChildren();
      editor.focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (apply.disabled) return;
      const id = ++revision, name = input.value;
      const valid = () => {
        if (revision !== id || !dialog.open || input.value !== name) return false;
        if (!current()) throw new Error('工程或代码已变化，请取消后重新按 F2');
        return true;
      };
      try {
        if (!valid()) return;
        if (!files) {
          const tie=global.ZanRelations.ambiguityAt({path:params.path,line:params.line+1,column:params.character+1});
          if (tie) throw Error(`${tie.reason}，请取消后按 Shift+F12 核对候选声明`);
          status('正在查找引用…', false, true);
          const plan = offline ? await prepareWorkspaceEdits(tools.localRename({path:params.path,
            line:params.line+1,column:params.character+1},word.word,name),valid) : await planRename(params, word.word, name, valid);
          if (!valid()) return;
          files = plan;
          renderRenamePreview(preview, files);
          apply.textContent = '应用重命名';
          status(`${files.length} 个文件 · ${files.reduce((n, f) => n + f.edits.length, 0)} 处修改 · 应用后不自动保存`);
          input.focus();
          return;
        }
        status('正在核对文件…', false, true);
        for (const file of files) {
          file.disk = await readRenameFile(file.path, file.disk.content);
          if (!valid()) return;
        }
        if(offline) {
          const now=tools.localRename({path:params.path,line:params.line+1,column:params.character+1},word.word,name);
          if(now.length!==files.length || now.some((f,i)=>f.path!==files[i].path || f.source!==files[i].source ||
              JSON.stringify(f.edits)!==JSON.stringify(files[i].edits))) throw Error('引用已变化，请重新预览');
        }
        commitRename(files);
        editor.setPosition({lineNumber:at.lineNumber, column:word.startColumn});
        dialog.close();
        global.showToast?.(`已修改 ${files.length} 个文件 · Ctrl+Z 撤销 · Ctrl+Shift+S 全部保存`);
      } catch (error) {
        if (revision !== id || !dialog.open) return;
        reset();
        status(error.message || '重命名失败', true, !current());
        input.focus();
      }
    };
    reset();
    dialog.showModal();
    input.focus();
    input.select();
  }


  function selectionPlans(model, tab, selection) {
    const opts = model.getOptions();
    return global.ZanRefactor.analyze(tab.path, model.getValue(), selection,
      opts.insertSpaces ? ' '.repeat(opts.tabSize) : '\t');
  }

  function previewExtraction(kind, request) {
    const editor = state.editor, model = editor.getModel(), tab = getActiveTab();
    const dialog = el('extractDialog'), form = el('extractForm'), input = el('extractName');
    const preview = el('extractPreview'), apply = el('extractApply'), message = el('extractMessage');
    if (!model || !tab || dialog.open) return;
    // A native close event is queued. Finish the previous session before
    // installing new handlers if the dialog is reopened in the same frame.
    dialog.onclose?.();
    if (state.indexing) return global.showToast?.('请等待工程索引完成后再提取代码');
    const version = model.getVersionId(), source = model.getValue(), root = state.workspaceRoot;
    const range = editor.getSelection();
    if (request && (request.modelId !== model.id || request.version !== version)) {
      global.showToast?.('选区已变化，请重新选择代码');
      return;
    }
    const selection = request?.selection || { start: model.getOffsetAt(range.getStartPosition()), end: model.getOffsetAt(range.getEndPosition()) };
    flushPendingIndexEdits();
    const plan = selectionPlans(model, tab, selection).find(p => p.kind === kind);
    if (!plan) {
      global.showToast?.(kind === 'local' ? '请选中赋值、返回或 if 条件中的完整表达式' : '请选中完整表达式或连续语句，最多保留一个输出变量');
      return;
    }
    el('extractTitle').textContent = plan.title;
    el('extractLabel').textContent = kind === 'local' ? '变量名' : '方法名';
    el('extractFile').textContent = tab.path;
    el('extractFile').title = tab.path;
    input.value = plan.name;
    preview.style.tabSize = model.getOptions().tabSize;
    const valid = () => state.workspaceRoot === root && getActiveTab() === tab && editor.getModel() === model &&
      !model.isDisposed() && model.getVersionId() === version;
    function update() {
      const { edits, error } = valid() ? plan.build(input.value) : { error: '代码已变化，请取消后重新选择' };
      input.setAttribute('aria-invalid', String(!!error));
      message.textContent = error || `${edits.length} 处修改 · Enter 应用 · Esc 取消`;
      message.classList.toggle('error', !!error);
      apply.disabled = !!error;
      if (error) {
        preview.replaceChildren();
        return null;
      }
      const hunks = edits.map(edit => {
        const hunk = document.createElement('section');
        hunk.className = 'extract-hunk';
        const location = document.createElement('div');
        location.className = 'extract-location';
        const line = model.getPositionAt(edit.start).lineNumber;
        location.textContent = edit.start === edit.end ? `第 ${line} 行后新增方法` : `第 ${line} 行 · 替换选区所在代码`;
        hunk.append(location);
        function lines(text, sign) {
          for (const content of text.split(/\r?\n/)) appendDiffLine(hunk, content, sign);
        }
        if (edit.start !== edit.end) lines(source.slice(edit.start, edit.end), '−');
        lines(edit.text.replace(/^[\r\n]+/, ''), '+');
        return hunk;
      });
      preview.replaceChildren(...hunks);
      return edits;
    }
    const changed = model.onDidChangeContent(update), switched = editor.onDidChangeModel(update);
    input.oninput = update;
    el('extractCancel').onclick = () => dialog.close();
    dialog.onkeydown = e => e.stopPropagation();
    dialog.onclose = () => {
      if (dialog.open) return;
      changed.dispose();
      switched.dispose();
      input.oninput = form.onsubmit = dialog.onclose = null;
      preview.replaceChildren();
      editor.focus();
    };
    form.onsubmit = event => {
      event.preventDefault();
      const edits = update();
      if (!edits) return;
      const changes = edits.map(edit => ({ range: state.monaco.Range.fromPositions(model.getPositionAt(edit.start), model.getPositionAt(edit.end)), text: edit.text }));
      changed.dispose();
      editor.pushUndoStop();
      if (!editor.executeEdits('zan.extract', changes)) return;
      editor.pushUndoStop();
      indexTab(tab);
      const offset = edits[0].start + edits[0].nameOffset;
      editor.setPosition(model.getPositionAt(offset));
      editor.revealPositionInCenterIfOutsideViewport(editor.getPosition());
      dialog.close();
    };
    update();
    dialog.showModal();
    input.focus();
    input.select();
  }

  function registerZanMonacoLanguage(monaco) {
    monaco.languages.register({ id: "zan", extensions: [".zan"], aliases: ["Zan", "zan"] });
    monaco.languages.setMonarchTokensProvider("zan", ZAN_MONARCH);
    // Standalone Monaco creates tab and peek models outside the editor. They
    // otherwise keep their own default rainbow colors even when the editor opts out.
    monaco.editor.onDidCreateModel(model=>{
      if(model.getLanguageId()==='zan') model.updateOptions({bracketColorizationOptions:{enabled:false,independentColorPoolPerBracketType:false}});
    });
    monaco.languages.setLanguageConfiguration("zan", {
      comments: { lineComment: "//", blockComment: ["/*", "*/"] },
      brackets: [["{", "}"], ["(", ")"], ["[", "]"], ["<", ">"]],
      autoClosingPairs: [
        { open: "{", close: "}" },
        { open: "(", close: ")" },
        { open: "[", close: "]" },
        { open: '"', close: '"', notIn: ["string", "comment"] },
        { open: "'", close: "'", notIn: ["string", "comment"] }
      ],
      surroundingPairs: [
        { open: "{", close: "}" },
        { open: "(", close: ")" },
        { open: "[", close: "]" },
        { open: '"', close: '"' },
        { open: "'", close: "'" }
      ],
      indentationRules: {
        increaseIndentPattern: /^.*\{[^}"']*$/,
        decreaseIndentPattern: /^\s*\}.*$/
      }
    });

    // Keep punctuation, fields, parameters and locals in the text color.
    // The same roles apply before indexing, offline and after LSP warm-up.
    function codeRules(text,keyword,type,method,string,number,comment){
      const group=(foreground,...roles)=>roles.map(token=>({token,foreground}));
      return [
        ...group(text,'identifier','variable','parameter','property','namespace','operator','delimiter'),
        ...group(keyword,'keyword','keyword.preprocessor'),
        ...group(type,'type.identifier','type','class','struct','interface','enum'),
        ...group(method,'method','function'),
        ...group(string,'string','string.quote','string.escape'),
        ...group(number,'number'),
        ...group(comment,'comment')
      ];
    }
    monaco.editor.defineTheme("zan-dark", {
      base: "vs-dark",
      inherit: true,
      semanticHighlighting: true,
      rules: codeRules('E6EDF3','83B7E8','79C9BC','DCDCAA','DDA98E','B5CEA8','8AA584'),
      colors: {
        "editor.background": "#0d1117",
        "editor.foreground": "#e6edf3",
        "editorLineNumber.foreground": "#8994a1",
        "editorLineNumber.activeForeground": "#e6edf3",
        "editor.lineHighlightBackground": "#161b22",
        "editor.selectionBackground": "#264f78",
        "editorCursor.foreground": "#58a6ff",
        "editorIndentGuide.background1": "#21262d",
        "editorIndentGuide.activeBackground1": "#30363d",
        "editorCodeLens.foreground": "#96a4b5",
        "editorWidget.background": "#161b22",
        "editorWidget.border": "#30363d",
        "editorHoverWidget.background": "#161b22",
        "editorHoverWidget.border": "#30363d",
        "editorSuggestWidget.background": "#161b22",
        "editorSuggestWidget.border": "#30363d",
        "editorSuggestWidget.selectedBackground": "#173a66",
        "editorSuggestWidget.selectedForeground": "#e6edf3"
      }
    });

    monaco.editor.defineTheme("zan-light", {
      base: "vs",
      inherit: true,
      semanticHighlighting: true,
      rules: codeRules('1F2328','174FA3','096F69','795514','983D26','386445','50734C'),
      colors: {
        "editor.background": "#ffffff",
        "editor.foreground": "#1f2328",
        "editorLineNumber.foreground": "#627181",
        "editorLineNumber.activeForeground": "#1f2328",
        "editor.lineHighlightBackground": "#f6f8fa",
        "editor.selectionBackground": "#b6d7ff",
        "editorCursor.foreground": "#0969da",
        "editorIndentGuide.background1": "#eaeef2",
        "editorIndentGuide.activeBackground1": "#d0d7de",
        "editorCodeLens.foreground": "#59687a",
        "editorWidget.background": "#ffffff",
        "editorWidget.border": "#d0d7de",
        "editorHoverWidget.background": "#ffffff",
        "editorHoverWidget.border": "#d0d7de",
        "editorSuggestWidget.background": "#ffffff",
        "editorSuggestWidget.border": "#d0d7de",
        "editorSuggestWidget.selectedBackground": "#dcecff",
        "editorSuggestWidget.selectedForeground": "#1f2328"
      }
    });

    window.setZanEditorTheme = function (mode) {
      try {
        monaco.editor.setTheme(mode === "light" ? "zan-light" : "zan-dark");
      } catch (e) {}
    };

    function completionItems(model, position, items) {
      const word = model.getWordUntilPosition(position);
      const defaultRange = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      // Never let a late completion edit replace a different line, the
      // receiver or a neighboring argument. Both LSP ranges are zero-based.
      const current=model.getWordAtPosition(position);
      const line=position.lineNumber-1, cursor=position.column-1;
      return items.filter(it=>{
        if(!it?.label) return false;
        if(!it.textEdit) return true;
        const {start,end}=it.textEdit.range || it.textEdit.insert || {};
        return start?.line===line && end?.line===line && Number.isInteger(start.character) &&
          Number.isInteger(end.character) && start.character>=word.startColumn-1 &&
          start.character<=cursor && end.character>=cursor && end.character<=(current ? current.endColumn-1 : cursor);
      }).map((it, idx) => {
        const kind = (it.kind != null && LSP_TO_MONACO_KIND[it.kind] !== undefined)
          ? LSP_TO_MONACO_KIND[it.kind]
          : monaco.languages.CompletionItemKind.Text;
        let insertText = it.insertText || it.label || "";
        let range = defaultRange;
        if (it.textEdit) {
          insertText = it.textEdit.newText || insertText;
          range = toMonacoRange(it.textEdit.range || it.textEdit.insert);
        }
        const isSnippet = it.insertTextFormat === 2;
        return {
          label: it.label || "",
          keepServerEdit: !!it.textEdit,
          kind: kind,
          detail: it.detail || "",
          documentation: typeof it.documentation === "string"
            ? it.documentation
            : (it.documentation && it.documentation.value ? { value: it.documentation.value } : undefined),
          insertText: insertText,
          insertTextRules: isSnippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          sortText: it.sortText || ("0_" + String(idx).padStart(5, "0")),
          filterText: it.filterText || it.label,
          range: range
        };
      });
    }

    // The completion already inserted both edits in one undo step. Move only
    // if the exact new method is present and this is still the same document.
    monaco.editor.registerCommand('zan.selectHandler', (_accessor,uri,signature,placeholder)=>{
      const ed=state.editor, model=ed?.getModel();
      if (!model || model.uri.toString()!==uri) return;
      const text=model.getValue(), start=text.indexOf(placeholder);
      if (start<0 || text.indexOf(placeholder,start+1)!==-1 ||
          !text.slice(0,start).trimEnd().endsWith(signature+' {')) return;
      const previous=navigation.capture();
      const range=monaco.Range.fromPositions(model.getPositionAt(start),model.getPositionAt(start+placeholder.length));
      ed.setSelection(range);ed.revealRangeInCenterIfOutsideViewport(range);ed.focus();
      navigation.commit(previous);
    });

    // Serve the local list synchronously. Refresh only a still-visible list for this exact edit.
    monaco.languages.registerCompletionItemProvider("zan", {
      triggerCharacters: [".", ":", " ", "=", "(", ","],
      provideCompletionItems(model, position, context, token) {
        const tab = findTabByModel(model);
        const key = `${model.getVersionId()}:${position.lineNumber}:${position.column}`;
        const cached = tab?.completion?.key === key ? tab.completion : null;
        const merge = items => global.ZanIntelliSense.provideCompletions(monaco, model, position, items, ['=', '(', ','].includes(context?.triggerCharacter));
        const local = merge(cached?.items || []);
        if (local.suppressed || !tab || !state.lspStatus.warmed || cached?.items) return local;
        if (cached && !cached.token.isCancellationRequested) return local.suggestions.length ? local : cached.promise;
        const request = tab.completion = { key, token, version: model.getVersionId() };
        const current = () => tab.completion === request && !token.isCancellationRequested &&
          !model.isDisposed() && model.getVersionId() === request.version && state.editor.getModel() === model && state.editor.getPosition()?.equals(position);
        request.promise = (async () => {
          await new Promise(resolve => setTimeout(resolve, 110));
          if (!current()) {
            if (tab.completion === request) tab.completion = null;
            return { suggestions: [] };
          }
          const params = lspPosFromMonaco(model, position);
          const res = params && await queryDocument("wb_lsp_complete", params, token);
          if (!current()) {
            if (tab.completion === request) tab.completion = null;
            return { suggestions: [] };
          }
          if (!res?.ok || !Array.isArray(res.items)) {
            tab.completion = null;
            return local;
          }
          request.items = completionItems(model, position, res.items);
          if (!local.suggestions.length) return merge(request.items);
          const widget = el("monacoEditorContainer")?.querySelector(".suggest-widget");
          if (request.items.length && state.editor.hasTextFocus() && widget?.offsetHeight && getComputedStyle(widget).visibility !== "hidden") {
            // The public action is disabled while the suggest widget is already open.
            state.editor.getContribution("editor.contrib.suggestController")?.triggerSuggest?.(undefined, true);
          }
          return local;
        })();
        return local.suggestions.length ? local : request.promise;
      }
    });

    // Hover (paused debugger variable inspection -> LSP -> local ZanIntelliSense)
    monaco.languages.registerHoverProvider("zan", {
      provideHover: async function (model, position, token) {
        if (token.isCancellationRequested || !global.ZanIntelliSense.isCodeWord(model,position)) return null;
        const binding = global.ZanIntelliSense.localAt(model,position);
        const st = state.dapStatus, frame = st.paused && st.frames?.find(f=>f.id===st.frameId);
        const inspector=debugInspector;
        let runtime=null;
        if (inspector && frame?.path && pathKey(findTabByModel(model)?.path)===pathKey(frame.path)) {
          runtime=await inspector.valueAt(position.lineNumber,position.column);
          if (token.isCancellationRequested || model.isDisposed()) return null;
          if (inspector!==debugInspector) runtime=null;
        }
        const withRuntime=hover=>{
          if (runtime) hover.contents.unshift({value:'**当前栈帧**　`'+runtime.expression+' = '+String(runtime.value).replace(/`/g,'′')+'`'});
          return hover;
        };
        if (binding) return withRuntime(global.ZanIntelliSense.localHover(monaco,model,position,binding));
        const related = relationAtPosition(model, position);
        const tie=ambiguityAtPosition(model,position);
        if (tie) return withRuntime({contents:[{value:`**${tie.reason}**　Shift+F12 核对候选声明\n\n`+
          tie.candidates.map(s=>'`'+relationLabel(s)+'`').join('  \n'),isTrusted:false}]});
        const symbol = related?.resolvedSymbol || related?.symbol;
        const documented = global.ZanIntelliSense.symbolHover(monaco, model, position, symbol, related?.incoming, related?.memberRefs);
        if (documented && related?.ambiguous?.length) documented.contents.push({
          value:`${related.ambiguous.length} 处重载待核对，未计入引用。Shift+F12 查看`,isTrusted:false
        });
        if (documented && related.callbacks.length) {
          const d=related.delegate;
          const sig=d ? `${d.ret} ${symbol.name}(${d.params.map(p=>p.type+' '+p.name).join(', ')})` : '';
          documented.contents.push({value:(sig ? '`'+sig+'`\n\n' : '') +
            `**事件与委托**　${related.callbacks.length} 处 · Alt+Shift+H 查看关系`,isTrusted:false});
        }
        if (documented || runtime) return withRuntime(documented || {contents:[]});
        const local = global.ZanIntelliSense.provideHover(monaco, model, position);
        if (local?.hasSourceDocs || local?.specialized) {
          const library=libraryAtPosition(model,position);
          if (library) local.contents.push({value:`工程中已解析 ${library.incoming.length} 处${library.symbol.builtin?'内建':'库'}调用　Shift+F12 查看`,isTrusted:false});
          return local;
        }
        if (state.lspStatus.warmed) {
          const p = lspPosFromMonaco(model, position);
          if (p) {
            const res = await queryDocument("wb_lsp_hover", p, token);
            if (token.isCancellationRequested) return null;
            const r = res && res.ok ? res.result : null;
            if (r && r.contents) {
              if (r.range && !toMonacoRange(r.range).containsPosition(position)) return local;
              let text = "";
              if (typeof r.contents === "string") text = r.contents;
              else if (typeof r.contents.value === "string") text = r.contents.value;
              else if (Array.isArray(r.contents)) {
                text = r.contents.map(c => typeof c === "string" ? c : (c && c.value) || "").join("\n\n");
              }
              text = text.trim();
              if (text) {
                return {
                  range: r.range ? toMonacoRange(r.range) : undefined,
                  contents: [{ value: text }]
                };
              }
            }
          }
        }
        return local;
      }
    });

    // Show known parameters immediately while the edited document is still syncing.
    monaco.languages.registerSignatureHelpProvider("zan", {
      signatureHelpTriggerCharacters: ["(", ","],
      provideSignatureHelp: async function (model, position, token) {
        const local = global.ZanIntelliSense.provideSignatureHelp(monaco, model, position);
        if (local && (findTabByModel(model)?.sync?.text !== model.getValue() ||
            local.hasSourceDocs || local.specialized)) return local;
        if (state.lspStatus.warmed) {
          const p = lspPosFromMonaco(model, position);
          if (p) {
            const res = await queryDocument("wb_lsp_signature", p, token);
            if (token.isCancellationRequested) return null;
            const r = res && res.ok ? res.result : null;
            if (r && Array.isArray(r.signatures) && r.signatures.length > 0) {
              // Keep server documentation and the server's signature order. Use
              // a resolved local overload only when its parameter list is unique.
              let activeSignature = r.activeSignature || 0;
              if (local?.exactOverload) {
                const params = sig => sig.label?.match(/\(.*\)/)?.[0].replace(/\s+/g,'');
                const expected = params(local.value.signatures[local.value.activeSignature]);
                const matches = r.signatures.filter(sig=>expected && params(sig) === expected);
                if (matches.length === 1) activeSignature = r.signatures.indexOf(matches[0]);
              }
              return {
                value: {
                  activeSignature,
                  activeParameter: r.activeParameter || 0,
                  signatures: r.signatures.map(sig => ({
                    label: sig.label || "",
                    parameters: sig.parameters || [],
                    documentation: typeof sig.documentation === "string"
                      ? sig.documentation
                      : (sig.documentation && sig.documentation.value ? { value: sig.documentation.value } : undefined)
                  }))
                },
                dispose: function () {}
              };
            }
          }
        }
        return local;
      }
    });

    registerRelations(monaco);

    // Only declarations confirmed by the current index may override a server target.
    monaco.languages.registerDefinitionProvider("zan", {
      provideDefinition: async function definition(model, position, token, localOnly=false) {
        if (token.isCancellationRequested || !global.ZanIntelliSense.isCodeWord(model,position)) return null;
        const binding = global.ZanIntelliSense.localAt(model,position)?.binding;
        if (binding) return [{uri:model.uri,range:siteRange(binding.declaration)}];
        const version=model.getVersionId(), name=model.getWordAtPosition(position)?.word;
        flushPendingIndexEdits();
        const revision=global.ZanRelations.revision;
        const expired=()=>token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version;
        // A package refresh or move may finish while the server is answering.
        // Drop the old response and resolve once against the new index, without
        // a second RPC or an unbounded retry during background indexing.
        const changed=()=>global.ZanRelations.revision!==revision;
        const refresh=()=>localOnly ? null : definition(model,position,token,true);
        const tie=ambiguityAtPosition(model,position);
        if (tie) {
          const missing=await ensureModelsForPaths(tie.candidates.map(s=>s.path),token);
          if (expired()) return null;
          if (changed()) return refresh();
          if (missing.size || tie.candidates.length<2) return null;
          return tie.candidates.map(s=>({uri:modelUriForTab(s),range:siteRange(s)}));
        }
        const exact=relationAtPosition(model,position)?.symbol;
        const targets = exact ? [exact] : global.ZanIntelliSense.definitionAt(model,position);
        const external=targets.length && targets.every(t=>/\.html?$/i.test(t.path) || global.ZanIntelliSense.sdkFile(t.path));
        if (!localOnly && !external && state.lspStatus.warmed) {
          const p = lspPosFromMonaco(model, position);
          if (p) {
            const res = await queryDocument("wb_lsp_definition", p, token);
            if (expired()) return null;
            if (changed()) return refresh();
            const sources = new Map();
            // An indexed call, shadowing local or other overload is never the
            // definition. Preserve additional targets outside the project index.
            const locations = res?.ok && Array.isArray(res.locations) ? res.locations.filter(loc=>{
              const path=relPathFromAny(loc?.fullPath || loc?.path);
              return (!exact || global.ZanRelations.sourceOf(path)===undefined) &&
                matchesSymbolSource(path,loc?.range?.start,name,sources);
            }) : [];
            if (exact) {
              locations.unshift({path:exact.path,range:{start:{line:exact.line-1,character:exact.column-1}}});
            }
            if (locations.length) {
              // After a move the language server can still return a deleted URI. A failed
              // preview read must fall through to the current local declaration.
              const missing = await ensureModelsForPaths(locations.map(l => l.fullPath || l.path), token);
              if (expired()) return null;
              if (changed()) return refresh();
              const verified=new Map();
              const available = locations.filter(loc=>{
                const path=relPathFromAny(loc.fullPath || loc.path);
                return !missing.has(pathKey(path)) && matchesSymbolSource(path,loc.range.start,name,verified,true);
              });
              if (available.length) return available.map(loc => ({
                uri: monaco.Uri.file(fullPathForRel(loc.fullPath || loc.path)),
                range: siteRange({line:loc.range.start.line+1,column:loc.range.start.character+1,name})
              }));
            }
          }
        }
        if (!targets.length) return null;
        const missing=await ensureModelsForPaths(targets.map(t=>t.path),token);
        if (expired()) return null;
        if (changed()) return refresh();
        return targets.filter(t=>!missing.has(pathKey(t.path))).map(t=>({uri:modelUriForTab(t),range:siteRange(t)}));
      }
    });

    // References
    monaco.languages.registerReferenceProvider("zan", {
      async provideReferences(model, position, context, token) {
        flushPendingIndexEdits();
        const version=model.getVersionId(), revision=global.ZanRelations.revision;
        const hits = await referenceHits(model,position,context.includeDeclaration,token);
        const missing=await ensureModelsForPaths(hits.map(h=>h.path),token);
        if (token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version ||
            revision!==global.ZanRelations.revision) return [];
        return hits.filter(h=>!missing.has(pathKey(h.path))).map(h=>({uri:modelUriForTab(h),range:h.range}));
      }
    });

    // Formatting (优先走 zan-lsp，未就绪或空结果时自动降级本地 C#/Zan 智能缩进格式化)
    function localFormatZanCode(src,options) {
      const eol=src.includes('\r\n')?'\r\n':'\n',lines=src.split(/\r?\n/);
      const unit=options.insertSpaces?' '.repeat(options.tabSize):'\t';
      const {text,positions,inText}=global.ZanRelations.tokenize('',src);
      let index=0,depth=0,offset=0;
      return lines.map((line,n)=>{
        const initial=depth, start=index;
        while(index<text.length && positions[index].line===n+1){
          if(text[index]==='{') depth++;
          if(text[index]==='}') depth=Math.max(0,depth-1);
          index++;
        }
        // The indentation inside multiline strings is part of the literal.
        const protectedLine=inText(offset) || inText(offset+line.length);
        offset+=line.length+eol.length;
        if(protectedLine || !line.trim()) return line;
        const close=start<index && text[start]==='}'?1:0;
        return unit.repeat(Math.max(0,initial-close))+line.trim();
      }).join(eol);
    }
    monaco.languages.registerDocumentFormattingEditProvider("zan", {
      provideDocumentFormattingEdits: async function (model,options,token) {
        const version=model.getVersionId();
        const tab = findTabByModel(model);
        if (tab && state.lspStatus.warmed) {
          const res = await queryDocument("wb_lsp_format", { path: tab.path },token);
          if(token?.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return [];
          if (res && res.ok && Array.isArray(res.edits)) {
            return res.edits.map(te => ({
              range: toMonacoRange(te.range),
              text: te.newText || ""
            }));
          }
        }
        const original = model.getValue();
        const formatted = localFormatZanCode(original,model.getOptions());
        if (formatted === original) return [];
        return [{ range: model.getFullModelRange(), text: formatted }];
      }
    });

    // Share the current index with reference counts. Responses for an old
    // version must never overwrite highlights after an edit or a tab move.
    // Monaco normalizes mixed line endings at open. Both views still have
    // identical line/column pairs, including immediately after an undo.
    function presentationSource(model,tab){
      const source=model.getValue();
      return source!==tab.content && tab.content.replace(/\r\n/g,'\n')===source.replace(/\r\n/g,'\n') ? tab.content : source;
    }
    const keywordSet=new Set(ZAN_MONARCH.keywords);
    monaco.languages.registerDocumentSemanticTokensProvider('zan', {
      getLegend:()=>ZAN_SEMANTIC_LEGEND,
      onDidChange:watchPresentation,
      async provideDocumentSemanticTokens(model,previous,token){
        const tab=findTabByModel(model), version=model.getVersionId();
        if(!tab || !tools.settings.colors) return {data:new Uint32Array()};
        let remote;
        if(state.lspStatus.warmed && slowGate('semanticTokens',240)) {
          try {
            const res=await queryDocument('wb_lsp_semantic_tokens',{path:tab.path},token);
            if(token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return null;
            if(res?.ok) remote=res;
          } finally {slowRelease('semanticTokens');}
        }
        if(!tools.settings.colors) return {data:new Uint32Array()};
        const source=presentationSource(model,tab);
        const facts=!state.indexing && global.ZanRelations.facts(tab.path,source);
        return {data:tools.semanticTokens(facts,ZAN_SEMANTIC_LEGEND.tokenTypes,source,keywordSet,remote)};
      },
      releaseDocumentSemanticTokens() {}
    });

    // Merge server and local hints by kind and exact UTF-16 position.
    monaco.languages.registerInlayHintsProvider('zan', {
      onDidChangeInlayHints:watchPresentation,
      async provideInlayHints(model,range,token){
        const tab=findTabByModel(model), version=model.getVersionId(), empty={hints:[],dispose(){}};
        if(!tab) return empty;
        const facts=!state.indexing && global.ZanRelations.facts(tab.path,presentationSource(model,tab));
        const local=tools.hints(facts,model,range,tools.settings);
        let remote=[];
        if((tools.settings.types || tools.settings.parameters) && state.lspStatus.warmed && slowGate('inlayHints',300)){
          try {
            const res=await queryDocument('wb_lsp_inlay_hints',{path:tab.path,
              startLine:range.startLineNumber-1,startCharacter:range.startColumn-1,
              endLine:range.endLineNumber-1,endCharacter:range.endColumn-1},token);
            if(token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return empty;
            if(res?.ok && Array.isArray(res.hints) && res.hints.length) {
              remote=tools.serverHints(global.ZanIntelliSense.syntaxForModel(model).tokens,res.hints,range);
            }
          } finally {slowRelease('inlayHints');}
        }
        const hints=tools.mergeHints(local,remote,tools.settings);
        if(tools.settings.inlineDebug && debugInspector && state.dapStatus.paused) {
          for(const item of debugInspector.inlineValues(tab.path,range,model.getValue())) {
            hints.push({position:{lineNumber:item.line,column:model.getLineMaxColumn(item.line)},kind:1,
              label:'  ◂ '+item.label,paddingLeft:true,tooltip:'暂停位置的当前值 · '+item.label});
          }
        }
        return {hints,dispose(){}};
      }
    });

    // VS C# 风格本地快速修复：自动导入缺失 using + 整理排序 using
    const ZAN_TYPE_TO_NS = {
      ...ZAN_KNOWN_STD_TYPES,
      List: "System.Collections.Generic", Dictionary: "System.Collections.Generic", HashSet: "System.Collections.Generic", Queue: "System.Collections.Generic", Stack: "System.Collections.Generic",
      File: "System.IO", Directory: "System.IO", Path: "System.IO", StreamReader: "System.IO", StreamWriter: "System.IO",
      StringBuilder: "System.Text", Encoding: "System.Text", Regex: "System.Text.RegularExpressions",
      Thread: "System.Threading", Mutex: "System.Threading", CancellationToken: "System.Threading",
      HttpClient: "Zan.Net.Http.Client", HttpServer: "Zan.Net.Http", WebSocket: "Zan.Net.WebSocket",
      WebSocketClient: "Zan.Net.WebSocket", WebSocketConnection: "Zan.Net.WebSocket",
      JsonValue: "Zan.Json", JsonParser: "Zan.Json",
      Form: "Zan.Gui.Markup.Forms", HtmlView: "Zan.Gui.Markup", Html: "Zan.Gui.Markup",
      Button: "Zan.Gui.Widget", Label: "Zan.Gui.Widget", Input: "Zan.Gui.Widget", Card: "Zan.Gui.Widget", Tabs: "Zan.Gui.Widget", Switch: "Zan.Gui.Widget",
      DataGrid: "Zan.Gui.DataTable", ChartHost: "Zan.Gui.Charts", QrCode: "Zan.Gui.Barcode",
      Process: "System.Diagnostics", Stopwatch: "System.Diagnostics"
    };
    // Open the destination as a real workbench tab so the edit participates in save,
    // dirty state, undo, navigation history and incremental language service updates.
    monaco.editor.registerCommand('zan.generateMethod', async (_accessor, request) => {
      const { root, path, modelId, version, line, column, fix } = request;
      const origin = state.modelsByKey[pathKey(path)];
      const validOrigin = () => root === state.workspaceRoot && origin?.id === modelId &&
        !origin.isDisposed() && origin.getVersionId() === version && !state.indexing;
      const stale = () => global.showToast?.('代码已变化，请在调用处重新按 Ctrl+.');
      if (!validOrigin() || state.editor.getModel() !== origin) return stale();
      const same = pathKey(fix.path) === pathKey(path);
      if (!same && !(await openFile(fix.path))) return;
      const model = state.editor.getModel(), tab = getActiveTab();
      if (!validOrigin() || !tab || pathKey(tab.path) !== pathKey(fix.path) || model !== state.modelsByKey[pathKey(tab.path)]) return stale();
      flushPendingIndexEdits();
      const options = model.getOptions();
      const indent = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
      // Recompute after opening, since the file or its declarations may have changed on disk.
      const edit = global.ZanActions.generateMethod(path, origin.getValue(), line, column, indent);
      if (!edit || edit.path !== fix.path || edit.signature !== fix.signature ||
          global.ZanRelations.sourceOf(tab.path) !== model.getValue()) return stale();
      const previous=same ? navigation.capture() : null;
      const at = model.getPositionAt(edit.start);
      state.editor.pushUndoStop();
      if (!state.editor.executeEdits('zan.generateMethod', [{ range: monaco.Range.fromPositions(at), text: edit.text }])) return navigation.release(previous);
      state.editor.pushUndoStop();
      indexTab(tab);
      const offset = edit.start + edit.text.indexOf(edit.placeholder);
      const range = monaco.Range.fromPositions(model.getPositionAt(offset), model.getPositionAt(offset + edit.placeholder.length));
      state.editor.setSelection(range);
      navigation.commit(previous);
      state.editor.revealRangeInCenter(range);
      state.editor.focus();
    });

    monaco.editor.registerCommand('zan.previewExtraction', (_accessor, request) => previewExtraction(request.kind, request));

    function buildLocalQuickFixes(model, range, tab, manual) {
      const actions = [];
      const text = model.getValue();
      const lines = text.split(/\r?\n/);
      // Automatic lightbulb requests inside method bodies should not defeat the edit debounce.
      if (tab && !state.indexing && (manual || /\b(?:class|struct)\b/.test(lines[range.startLineNumber - 1]) ||
          global.ZanRelations.declarationAt(tab.path, range.startLineNumber, range.startColumn) ||
          global.ZanRelations.fieldOwnerAt(tab.path, range.startLineNumber, range.startColumn) ||
          global.ZanRelations.callAt(tab.path, range.startLineNumber, range.startColumn, text))) {
        flushPendingIndexEdits();
        const options = model.getOptions();
        const indent = options.insertSpaces ? " ".repeat(options.tabSize) : "\t";
        const args = [tab.path, text, range.startLineNumber, range.startColumn, indent];
        const selection = range.isEmpty() ? null : {
          start: model.getOffsetAt(range.getStartPosition()), end: model.getOffsetAt(range.getEndPosition())
        };
        if (manual && selection) for (const plan of selectionPlans(model, tab, selection)) {
          actions.push({ title: plan.title, kind: 'refactor.extract.' + (plan.kind === 'local' ? 'variable' : 'function'),
            command: { id: 'zan.previewExtraction', title: plan.title, arguments: [{ kind: plan.kind, modelId: model.id,
              version: model.getVersionId(), selection }] } });
        }
        if(manual && !selection) {
          const syntax=global.ZanIntelliSense.syntaxForModel(model,tab.path);
          const cursor=model.getOffsetAt(range.getStartPosition());
          for(const body of syntax.bodies) for(const b of body.variables){
            if(!b.inferred || b.declaration.line!==range.startLineNumber) continue;
            const before=text.slice(0,b.declaration.offset), match=/\bvar\s+$/.exec(before);
            if(!match || cursor<match.index || cursor>b.declaration.offset+b.name.length) continue;
            const actual=global.ZanIntelliSense.inferredType(model,b);
            if(!actual || !/^[a-zA-Z_]\w*(?:<[a-zA-Z0-9_, <>\[\]]+>)?(?:\[\])*$/.test(actual) || ['var','void'].includes(actual)) continue;
            const at=model.getPositionAt(match.index);
            actions.push({title:'使用显式类型 '+actual,kind:'refactor.rewrite',edit:{edits:[{resource:model.uri,
              versionId:model.getVersionId(),textEdit:{range:new monaco.Range(at.lineNumber,at.column,at.lineNumber,at.column+3),text:actual}}]}});
          }
        }
        const method = global.ZanActions.generateMethod(...args);
        if (method) {
          actions.push({ title: method.title, kind: 'quickfix', isPreferred: true,
            command: { id: 'zan.generateMethod', title: method.title, arguments: [{ root: state.workspaceRoot,
              path: tab.path, modelId: model.id, version: model.getVersionId(), line: range.startLineNumber,
              column: range.startColumn, fix: { path: method.path, signature: method.signature } }] } });
        }
        const implement = global.ZanActions.implement(...args);
        const constructor = global.ZanActions.generateConstructor(...args, selection);
        const properties = global.ZanActions.generateProperties(...args, selection);
        for (const fix of [implement, constructor, properties]) {
          if (!fix) continue;
          const at = model.getPositionAt(fix.start);
          actions.push({
            title: fix.title, kind: "quickfix", isPreferred: fix === implement,
            edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(),
              textEdit: { range: monaco.Range.fromPositions(at), text: fix.text } }] }
          });
        }
      }
      if (!manual && (!tab || global.ZanRelations.sourceOf(tab.path) !== text)) return actions;
      const syntax = global.ZanIntelliSense.syntaxForModel(model, tab?.path);
      if (!syntax.meta.safe) return actions;
      const usingLines = syntax.meta.imports.map(({line}) => ({line,raw:lines[line-1].trim()}));
      const word = model.getWordAtPosition(range.getStartPosition());
      if (word) {
        const offset = model.getOffsetAt({lineNumber:range.startLineNumber,column:word.startColumn});
        const plan = global.ZanRelations.importPlan(syntax, offset, word.word, ZAN_TYPE_TO_NS);
        for (const ns of plan?.namespaces || []) {
          actions.push({
            title: `添加 using ${ns};`, kind: 'quickfix', isPreferred: plan.namespaces.length === 1,
            edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(),
              textEdit: { range: new monaco.Range(plan.line, 1, plan.line, 1), text: `using ${ns};${model.getEOL()}` }
            }] }
          });
        }
      }
      // Never replace comments, declarations or separate scopes between imports.
      if (usingLines.length >= 2 && usingLines.every((u, i) => u.line === usingLines[0].line + i &&
          /^using\s+[A-Za-z0-9_.]+\s*;$/.test(u.raw) && lines[u.line - 1].startsWith('using'))) {
        const firstLn = usingLines[0].line;
        const lastLn = usingLines[usingLines.length - 1].line;
        const uniqueSorted = Array.from(new Set(usingLines.map(u => u.raw))).sort();
        const curBlock = lines.slice(firstLn - 1, lastLn).map(s => s.trim()).filter(Boolean).join("\n");
        const newBlock = uniqueSorted.join("\n");
        if (curBlock !== newBlock) {
          actions.push({
            title: "整理 using 指令（去重并排序）",
            kind: "source.organizeImports",
            edit: {
              edits: [{
                resource: model.uri,
                versionId: model.getVersionId(),
                textEdit: {
                  range: new monaco.Range(firstLn, 1, lastLn, lines[lastLn - 1].length + 1),
                  text: newBlock
                }
              }]
            }
          });
        }
      }
      return actions;
    }

    // Code Actions (Ctrl+. QuickFix & Organize Usings：本地即时响应 + zan-lsp 合并)
    monaco.languages.registerCodeActionProvider("zan", {
      provideCodeActions: async function (model, range, context, token) {
        const tab = findTabByModel(model);
        const version = model.getVersionId();
        const manual = context.trigger === monaco.languages.CodeActionTriggerType.Invoke;
        const localActions = buildLocalQuickFixes(model, range, tab, manual);
        if (!tab) return { actions: localActions, dispose() {} };
        const rawDiags = getDiagsForPath(tab.path).filter(d => monaco.Range.areIntersectingOrTouching(toMonacoRange(d.range), range));
        const fixes = rawDiags.filter(d => d.fix).map(({fix}) => ({
          title: fix.title, kind: 'quickfix', isPreferred: true,
          edit: { edits: [{resource: model.uri, versionId:version, textEdit:{range:toMonacoRange(fix.range), text:fix.text}}] }
        }));
        localActions.unshift(...fixes);
        if (!state.lspStatus.warmed || (!manual && !slowGate('codeAction', 350))) {
          return { actions: localActions, dispose() {} };
        }
        let timeout;
        try {
          const query = queryDocument("wb_lsp_code_actions", {
            path: tab.path,
            startLine: Math.max(0, range.startLineNumber - 1),
            startCharacter: Math.max(0, range.startColumn - 1),
            endLine: Math.max(0, range.endLineNumber - 1),
            endCharacter: Math.max(0, range.endColumn - 1),
            diagnostics: rawDiags
          }, token).finally(() => { if (!manual) slowRelease("codeAction"); });
          // Keep local fixes available when the language server is busy.
          const res = localActions.length ? await Promise.race([query, new Promise(resolve => {
            timeout = setTimeout(() => resolve(null), 180);
          })]) : await query;
          if (token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) {
            return { actions: [], dispose() {} };
          }
          const lspActions = (res && res.ok && Array.isArray(res.actions)) ? res.actions.filter(a => {
            const addImport = /^Add 'using ([\w.]+);'$/.exec(a.title);
            if (addImport) {
              const meta = global.ZanIntelliSense.syntaxForModel(model, tab.path).meta;
              if (!meta.safe || meta.namespace === addImport[1] || meta.imports.some(u => u.name === addImport[1]) ||
                  localActions.some(f => f.title === `添加 using ${addImport[1]};`)) return false;
            }
            // Reject an unverified typo edit targeting an argument, punctuation,
            // or another word. Prefer the checked, version-bound local action.
            if (!/^Change to '/.test(a.title)) return true;
            const file = a.files?.[0], edit = file?.edits?.[0];
            if (!edit || a.files.length !== 1 || file.edits.length !== 1 ||
                pathKey(relPathFromAny(file.path || file.fullPath)) !== pathKey(tab.path)) return false;
            const target = toMonacoRange(edit.range);
            if (!/^[A-Za-z_]\w*$/.test(model.getValueInRange(target))) return false;
            return rawDiags.some(d => d.identifier === model.getValueInRange(target) &&
              target.equalsRange(toMonacoRange(d.range)) && d.fix?.text !== edit.newText);
          }).map(a => {
            const edits = [];
            (a.files || []).forEach(f => {
              const rel = f.path || relPathFromAny(f.fullPath);
              const resource = monaco.Uri.file(fullPathForRel(rel));
              (f.edits || []).forEach(te => {
                edits.push({
                  resource,
                  versionId: resource.toString() === model.uri.toString() ? version : undefined,
                  textEdit: { range: toMonacoRange(te.range), text: te.newText || "" }
                });
              });
            });
            return {
              title: a.title || "Quick Fix",
              kind: a.kind || "quickfix",
              isPreferred: !!a.isPreferred,
              edit: edits.length > 0 ? { edits } : undefined
            };
          }) : [];
          return {
            actions: localActions.concat(lspActions),
            dispose: function () {}
          };
        } finally {
          clearTimeout(timeout);
        }
      }
    });

    // DocumentHighlight
    monaco.languages.registerDocumentHighlightProvider("zan", {
      provideDocumentHighlights: async function (model, position, token) {
        if (!global.ZanIntelliSense.isCodeWord(model,position)) return [];
        const binding = global.ZanIntelliSense.localAt(model,position)?.binding;
        if (binding) {
          const kind = monaco.languages.DocumentHighlightKind;
          return [binding.declaration,...binding.uses].map(site=>({
            range:siteRange(site),kind:site.access === 'read' ? kind.Read : kind.Write
          }));
        }
        const data=relationAtPosition(model,position);
        if (data?.memberRefs) {
          const path=pathKey(findTabByModel(model).path), kind=monaco.languages.DocumentHighlightKind;
          return [data.symbol,...data.memberRefs.map(e=>e.site)].filter(site=>pathKey(site.path)===path)
            .map(site=>({range:siteRange(site),kind:site.access==='read'?kind.Read:kind.Write}));
        }
        if (!state.lspStatus.warmed) return [];
        const p = lspPosFromMonaco(model, position);
        if (!p) return [];
        if (!slowGate("docHighlight", 180)) return [];
        try {
          const name=model.getWordAtPosition(position)?.word;
          const res = await queryDocument("wb_lsp_highlight", p, token);
          if (!res?.ok || !Array.isArray(res.highlights) || model.isDisposed()) return [];
          const tokens=global.ZanIntelliSense.syntaxForModel(model).tokens;
          return res.highlights.filter(h=>tools.nameAt(tokens,h?.range?.start,name)).map(h => ({
            range: siteRange({line:h.range.start.line+1,column:h.range.start.character+1,name}),
            kind: Math.max(0, (h.kind || 1) - 1)
          }));
        } finally {
          slowRelease("docHighlight");
        }
      }
    });

    // FoldingRange
    monaco.languages.registerFoldingRangeProvider("zan", {
      provideFoldingRanges: async function (model) {
        if (!state.lspStatus.warmed) return [];
        const tab = findTabByModel(model);
        if (!tab) return [];
        if (!slowGate("folding", 500)) return [];
        try {
          const res = await queryDocument("wb_lsp_folding", { path: tab.path });
          if (!res || !res.ok || !Array.isArray(res.ranges)) return [];
          return res.ranges.map(fr => ({
            start: Math.max(1, (fr.startLine || 0) + 1),
            end: Math.max(1, (fr.endLine || 0) + 1),
            kind: fr.kind === "comment"
              ? monaco.languages.FoldingRangeKind.Comment
              : (fr.kind === "imports" ? monaco.languages.FoldingRangeKind.Imports : monaco.languages.FoldingRangeKind.Region)
          }));
        } finally {
          slowRelease("folding");
        }
      }
    });

    // Cross-file Ctrl+Click / F12 opener
    monaco.editor.registerEditorOpener({
      openCodeEditor: async function (_source, resource, selectionOrPosition) {
        const fsPath = resource?.scheme==='zan-builtin' ? resource.toString() : resource && resource.fsPath ? resource.fsPath : (resource ? resource.path : "");
        if (!fsPath) return false;
        const rel = relPathFromAny(fsPath);
        let ln = 1;
        let col = 1;
        if (selectionOrPosition) {
          ln = selectionOrPosition.startLineNumber || selectionOrPosition.lineNumber || 1;
          col = selectionOrPosition.startColumn || selectionOrPosition.column || 1;
        }
        await openFile(rel, ln, col);
        return true;
      }
    });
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
      ['编辑','本地代码草稿与恢复','',()=>recovery ? recovery.show() : global.showToast?.('当前工程暂不支持草稿恢复')],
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
    referenceMark = ed.createDecorationsCollection();
    ed.onDidChangeCursorPosition(()=>referenceMark.clear());
    ed.onDidChangeModelContent(()=>referenceMark.clear());
    guardAutomaticCodeActions(ed);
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
      label: "切换伴生视图 (.zan ↔ .html)",
      keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyO],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.6,
      run: () => switchCompanionViewFile()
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
    // Flush queued file opens
    const queue = state.pendingOpenQueue.splice(0, state.pendingOpenQueue.length);
    (async () => {
      for (let i = 0; i < queue.length; i++) {
        await openFile(queue[i].filePath, queue[i].targetLine, queue[i].targetCol);
      }
      renderEditorSurface();
    })();
  }

  function triggerDefinition() {
    if (state.editor) {
      state.editor.focus();
      state.editor.trigger("zan", "editor.action.revealDefinition", {});
    }
  }

  function renderSearchHits(items, emptyText) {
    const box = el("editorSearchResults");
    const countEl = el("editorSearchCount");
    const list = Array.isArray(items) ? items : [];
    if (countEl) countEl.textContent = String(list.length);
    if (!box) return;
    if (list.length === 0) {
      box.innerHTML = `<div class="drawer-empty">${escapeHtml(emptyText || "未命中任何结果")}</div>`;
      return;
    }
    box.innerHTML = list.map(it => {
      const p = it.path || it.fullPath || "";
      const ln = it.line || 1;
      const col = it.column || 1;
      const txt = it.text || "";
      return `<div class="search-hit-item" data-path="${escapeHtml(p)}" data-line="${ln}" data-col="${col}">` +
        `<span class="search-hit-loc font-mono">${escapeHtml(p)}:${ln}:${col}</span>` +
        `<span class="search-hit-snippet font-mono">${escapeHtml(txt)}</span>` +
        `</div>`;
    }).join("");
  }

  function peekSymbol(references) {
    state.editor.focus();
    state.editor.trigger('zan', references ? 'editor.action.referenceSearch.trigger' : 'editor.action.peekDefinition', {});
  }

  // Read open buffers first, including edits still waiting for the index.
  // Keep only a per-request cache so a later F12 cannot reuse old positions.
  // A stale server location for a moved file must not become a definition or reference.
  const removedSourcePaths = new Set();
  function rememberRemovedSource(key) {
    if (!/\.(zan|html?)$/.test(key)) return;
    removedSourcePaths.add(key);
    if (removedSourcePaths.size > 2048) removedSourcePaths.delete(removedSourcePaths.values().next().value);
  }
  function matchesSymbolSource(path,start,name,sources,requireLoaded=false){
    if(!path || !start || !Number.isInteger(start.line) || !Number.isInteger(start.character) || start.line<0 || start.character<0) return false;
    const key=pathKey(path);
    if(!sources.has(key)) {
      const model=state.modelsByKey[key];
      if(model && !model.isDisposed()) sources.set(key,global.ZanIntelliSense.syntaxForModel(model).tokens);
      else {
        const source=global.ZanRelations.sourceOf(path) ??
          (requireLoaded ? state.monaco.editor.getModel(modelUriForTab({path}))?.getValue() : null);
        sources.set(key,source==null ? null : global.ZanRelations.tokenize(path,source));
      }
    }
    const tokens=sources.get(key);
    if (tokens) removedSourcePaths.delete(key);
    return tokens ? tools.nameAt(tokens,start,name) : !requireLoaded && !removedSourcePaths.has(key);
  }

  function ambiguityAtPosition(model,position) {
    const tab=findTabByModel(model);
    return tab && global.ZanRelations.ambiguityAt({path:tab.path,line:position.lineNumber,column:position.column});
  }

  function siteRange(site) {
    return new state.monaco.Range(site.line,site.column,site.line,site.column+site.name.length);
  }

  const accessLabel = {read:'读取',write:'写入',readWrite:'读写'};
  function libraryAtPosition(model,position) {
    const tab=findTabByModel(model);
    return tab && global.ZanRelations.libraryAt({path:tab.path,line:position.lineNumber,column:position.column});
  }
  async function referenceHits(model, position, includeDeclaration, token, unverified) {
    const p = lspPosFromMonaco(model,position);
    if (!p || !global.ZanIntelliSense.isCodeWord(model,position)) return [];
    const local = global.ZanIntelliSense.localAt(model,position);
    if (local) {
      const {binding,method} = local;
      const sites = includeDeclaration ? [binding.declaration,...binding.uses] : binding.uses;
      return sites.map(site=>({path:p.path,range:siteRange(site),access:site.access,
        text:`${accessLabel[site.access] || '声明'} · ${method.owner}.${method.name}`}));
    }
    if (ambiguityAtPosition(model,position)) return [];
    const version = model.getVersionId(),revision=global.ZanRelations.revision;
    const res = state.lspStatus.warmed && await queryDocument('wb_lsp_references',{...p,includeDeclaration},token);
    if (model.isDisposed() || model.getVersionId() !== version || token?.isCancellationRequested ||
        revision!==global.ZanRelations.revision) return [];
    const data = relationAtPosition(model,position) || libraryAtPosition(model,position);
    const remote = [], sources = new Map();
    const name = model.getWordAtPosition(position).word;
    if (res?.ok && Array.isArray(res.locations)) for (const loc of res.locations) {
      if (!loc?.range?.start || !(loc.path || loc.fullPath)) continue;
      const path = relPathFromAny(loc.fullPath || loc.path), start=loc.range.start;
      if (!matchesSymbolSource(path,start,name,sources)) continue;
      const point={path,line:start.line+1,column:start.character+1,name};
      const rel=global.ZanRelations, target=data && rel.at(point)?.symbol;
      if (rel.localAtPoint(point) || rel.ambiguityAt(point)) continue;
      if (data?.library) {
        if (target || rel.sourceOf(path)===undefined) continue;
        const other=rel.libraryAt(point);
        if ((other || data.symbol.builtin) && other!==data) continue;
      } else if (data && target!==data.symbol) {
        if (!target && !rel.libraryAt(point)) {
          unverified?.set(`${pathKey(path)}:${point.line}:${point.column}`,
            {path,range:siteRange(point),text:'待核对 · 仅语言服务返回',usage:'ambiguous'});
        }
        continue;
      }
      if (!includeDeclaration && data && pathKey(path) === pathKey(data.symbol.path) &&
          point.line === data.symbol.line && point.column === data.symbol.column) continue;
      remote.push({path,range:siteRange(point),text:'LSP 引用位置'});
    }
    const hit = (site,text,usage)=>({path:site.path,text,range:siteRange(site),access:site.access,usage});
    const hits = !data ? [] : data.typeSites ? data.typeSites.map(site=>hit(site,`本地类型引用 · ${site.owner || site.caller.owner}`)) :
      data.incoming.map(({site,caller})=>hit(site,`本地调用 · ${relationLabel(caller)}`,'direct'));
    for (const {site,caller} of data?.memberRefs || []) hits.push(hit(site,`${accessLabel[site.access]} · ${relationLabel(caller)}`));
    for (const ref of data?.callbackRefs || []) {
      const usage=data.symbol.kind==='method' ? (ref.lambda ? 'lambda' : 'callback') : undefined;
      hits.push(hit(ref.site,`本地事件与委托 · ${ref.kind}`,usage));
    }
    if (includeDeclaration && data) hits.unshift(hit(data.symbol,'本地声明'));
    const unique = new Map();
    for (const h of [...hits,...remote]) {
      const key = `${pathKey(h.path)}:${h.range.startLineNumber}:${h.range.startColumn}`;
      unverified?.delete(key);
      const previous = unique.get(key);
      if (!previous) unique.set(key,h);
      else if (h.text === 'LSP 引用位置' && previous.text.startsWith('本地')) {
        previous.text = previous.text.replace('本地','LSP ');
      }
    }
    return [...unique.values()];
  }

  // Pin the source word in its Monaco model so edits above it do not retarget the query.
  let changes, referenceView, referenceMark, referenceQuery = null, referenceNavigation = 0;

  function clearReferences() {
    const q = referenceQuery;
    if (q && !q.model.isDisposed()) q.model.deltaDecorations([q.anchor],[]);
    referenceQuery = null;
    referenceMark?.clear();
    referenceNavigation++;
  }

  async function triggerReferences(position = state.editor?.getPosition()) {
    const model = state.editor?.getModel();
    if (model?.getLanguageId() !== 'zan' || !position) return;
    clearReferences();
    switchBottomTab('references');
    if (!global.ZanIntelliSense.isCodeWord(model,position)) {
      referenceView.start();
      referenceView.show([],null,'未找到引用，请将光标移到代码中的符号上');
      return;
    }
    const {word,startColumn,endColumn} = model.getWordAtPosition(position);
    const local = global.ZanIntelliSense.localAt(model,position);
    const symbol = !local && relationAtPosition(model,position)?.symbol;
    const line = position.lineNumber;
    const [anchor] = model.deltaDecorations([],[{
      range: local ? siteRange(local.binding.declaration) : new state.monaco.Range(line,startColumn,line,endColumn),
      options:{stickiness:state.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges}
    }]);
    referenceQuery = {model,anchor,word,request:0};
    referenceView.start(symbol ? relationLabel(symbol) : local ? `${local.method.owner}.${local.method.name} · ${word}` : word);
    await refreshReferences();
  }

  function refreshReferences() {
    const q=referenceQuery;
    if (!q) return;
    q.pending=loadReferences(q);
    return q.pending;
  }

  async function loadReferences(q) {
    flushPendingIndexEdits();
    const {model,anchor,word} = q, request = ++q.request;
    q.stale = false;
    q.warmed = !!state.lspStatus.warmed;
    const range = model.isDisposed() ? null : model.getDecorationRange(anchor);
    const position = range?.getStartPosition();
    if (!position || model.getValueInRange(range)!==word || model.getWordAtPosition(position)?.word!==word ||
        !global.ZanIntelliSense.isCodeWord(model,position)) {
      q.loading = false;
      referenceView.show([],null,'原符号已变更或文件已关闭，请重新查找引用');
      return;
    }
    const version = model.getVersionId();
    q.loading = true;
    const unverified=new Map();
    const hits = await referenceHits(model,position,false,undefined,unverified);
    if (referenceQuery!==q || request!==q.request) return;
    q.loading = false;
    if (q.stale) return;
    if (model.isDisposed() || model.getVersionId()!==version) {
      referenceView.show([],null,'源码已变化，请重新查找引用');
      return;
    }
    const local = global.ZanIntelliSense.localAt(model,position);
    const tie=!local && ambiguityAtPosition(model,position);
    if (tie) {
      const candidates=global.ZanReferences.rowsFor(tie.candidates.map(s=>({
        path:s.path,range:siteRange(s),usage:'ambiguous',text:`候选声明 · ${relationLabel(s)}`
      })),path=>global.ZanRelations.sourceOf(path));
      referenceView.show([],null,'',`${word} · 重载歧义`,candidates,'个候选声明');
      return;
    }
    const data = !local && (relationAtPosition(model,position) || libraryAtPosition(model,position));
    const definition = local ? {...local.binding.declaration,path:findTabByModel(model).path} : data?.symbol;
    const label = local ? `${local.method.owner}.${local.method.name} · ${word}` :
      data?.library ? `${data.library} · ${relationLabel(definition)} · 工程调用` : definition ? relationLabel(definition) : word;
    const rows = global.ZanReferences.rowsFor(hits,path=>global.ZanRelations.sourceOf(path));
    const pending = global.ZanReferences.rowsFor((data?.ambiguous || []).map(({site,reason})=>({
      path:site.path,range:siteRange(site),usage:'ambiguous',text:`待核对 · ${reason} · ${relationLabel(site.caller)}`
    })).concat([...unverified.values()]),path=>global.ZanRelations.sourceOf(path));
    referenceView.show(rows,definition,!rows.length && !definition && !state.lspStatus.warmed ?
      '未找到引用。本地索引支持方法调用、类型使用、字段、属性、参数和局部变量。' : '',label,pending,
      unverified.size ? '处位置待核对' : '处重载待核对');
  }

  async function jumpToReference(point) {
    const q = referenceQuery, sequence = ++referenceNavigation;
    if (!q) return;
    flushPendingIndexEdits();
    // A refresh keeps the previous rows visible. Honor a click only if the same
    // site is still present after the latest request, and a newer click did not win.
    while (q.stale || q.loading) {
      if (q.stale) refreshReferences();
      const request=q.pending;
      await request;
      if (sequence!==referenceNavigation || referenceQuery!==q) return;
      if (request===q.pending && q.loading) return;
    }
    if (!referenceView.containsSite(point)) {
      global.showToast?.('引用位置已变化，请从新结果中选择');return;
    }
    if (point.sdk) {
      const file=global.ZanIntelliSense.sdkFile(point.path);
      if (!file || q.stale || q.loading) return refreshReferences();
      await ensureModelsForPaths([point.path]);
      if (sequence===referenceNavigation && q===referenceQuery && !q.stale && file===global.ZanIntelliSense.sdkFile(point.path)) {
        showSdkFile(file,point.line,point.column);
      }
      return;
    }
    const expected = point.name || q.word;
    const valid = tab => {
      if (sequence!==referenceNavigation || q!==referenceQuery) return false;
      const model = state.modelsByKey[pathKey(tab.path)];
      const line = model ? (point.line<=model.getLineCount() ? model.getLineContent(point.line) : '') : tab.content.split(/\r?\n/)[point.line-1];
      if (!q.stale && !q.loading && line?.slice(point.column-1,point.column-1+expected.length)===expected) return true;
      if (!q.loading) refreshReferences();
      global.showToast?.('正在更新引用位置，请再次选择');
      return false;
    };
    if (await openFile(point.path,point.line,point.column,false,valid) && sequence===referenceNavigation) {
      referenceMark.set([{range:siteRange({...point,name:expected}),options:{className:'reference-location'}}]);
    }
  }

  let searchRequest = 0;
  async function runProjectSearch(query) {
    const inp = el("editorProjectSearchInput");
    const q = typeof query === "string" ? query : (inp ? inp.value.trim() : "");
    if (inp && typeof query === "string") inp.value = q;
    switchBottomTab("search");
    if (!q) {
      if (inp) inp.focus();
      return;
    }
    const box = el("editorSearchResults");
    if (box) box.innerHTML = '<div class="drawer-empty">正在全局检索工作区...</div>';
    const request = ++searchRequest, revision=workspaceRevision;
    const res = await rpcInvoke("wb_search_text", { query: q, maxHits: 200, interactive:true, expectedRoot:state.workspaceRoot });
    if (request !== searchRequest || revision!==workspaceRevision) return;
    if (!res || !res.ok) {
      renderSearchHits([], res?.error || "全局搜索失败，请稍后重试");
      return;
    }
    renderSearchHits(res.hits || [], `未在工作区中找到 "${q}"`);
    global.ZanLocalAgent?.capture({op:'search',query:q,minHits:0});
    return (res.hits||[]).length;
  }

  function openProjectSearch() {
    switchBottomTab("search");
    const inp = el("editorProjectSearchInput");
    if (inp) {
      if (state.editor && state.editor.getModel()) {
        const sel = state.editor.getSelection();
        if (sel && !sel.isEmpty()) {
          const txt = state.editor.getModel().getValueInRange(sel);
          if (txt && txt.length < 80 && !txt.includes("\n")) inp.value = txt;
        }
      }
      inp.focus();
      inp.select();
    }
  }

  let outputScrollFrame = 0;
  function appendRunOutput(line) {
    const box = el("editorRunOutput");
    if (box) {
      const div = document.createElement("div");
      div.className = "run-output-line font-mono";
      div.textContent = line;
      box.appendChild(div);
      if (box.childElementCount>1500) {
        for (let i=0;i<250;i++) box.firstElementChild.remove();
      }
    }
    const pubModal = el("modalPublishStudio");
    const pubLog = el("pubStudioLog");
    if (pubLog && pubModal && pubModal.style.display !== "none") {
      pubLog.append(line.endsWith("\n") ? line : (line + "\n"));
      if (pubLog.childNodes.length>500) {
        for (let i=0;i<100;i++) pubLog.firstChild.remove();
      }
    }
    global.ZanPackagePanel?.outputDiagnostics?.(line,box?.lastElementChild,
      pubModal?.style.display !== 'none' ? pubLog : null);
    if (!outputScrollFrame) outputScrollFrame = requestAnimationFrame(() => {
      outputScrollFrame = 0;
      if (box) box.scrollTop = box.scrollHeight;
      if (pubLog && pubModal?.style.display !== 'none') pubLog.scrollTop = pubLog.scrollHeight;
    });
  }

  // Pin a declaration while visiting its callers. Re-resolve it after edits shift line numbers.
  let relationRoot = null, relationTimer = null, impactMode = false, impactLimit = 80;
  const relationTrail = [], lensListeners = new Set();
  const relationLabel = s => s.builtin && s.ctor ? `new ${s.owner}${s.signature}` : s.owner ? `${s.owner}.${s.name}${s.signature || ''}` : s.name;

  function flushPendingIndexEdits() {
    for (const tab of state.tabs) if (tab.changeTimer) indexTab(tab);
  }

  function relationChanged() {
    if (referenceQuery) referenceQuery.stale = true;
    clearTimeout(relationTimer);
    relationTimer = setTimeout(() => {
      lensListeners.forEach(refresh => refresh());
      if (!state.indexing) {
        presentationChanged();
        let changed=false;
        for(const tab of state.tabs){
          if(!/\.zan$/i.test(tab.path)) continue;
          const items=state.lspStatus.warmed ? [] : global.ZanDiagnostics.localSuggestions(tab.path,tab.content);
          if(items.length || tab.localNotes){
            tab.localNotes=items.length ? {source:tab.content,items} : null;
            applyDiagnosticsToModel(tab.path);changed=true;
          }
        }
        if(changed){renderProblemsPanel();updateStatusBar();}
      }
      changes?.notify();
      if (state.bottomTab === 'relations') renderRelations();
      if (referenceQuery?.stale && !state.indexing && !state.bottomCollapsed && state.bottomTab==='references') refreshReferences();
      if (state.bottomTab === 'symbols') renderSymbolsPanel();
    }, 120);
  }

  function architectureData(query) {
    if (!state.workspaceRoot || !global.ZanArchitecture) return {};
    flushPendingIndexEdits();
    const architecture=global.ZanArchitecture.summarize({query,point:currentLocation(),indexing:state.indexing,
      dirty:state.tabs.filter(t=>t.dirty).map(t=>t.path)});
    return architecture ? {architecture,architectureRoot:state.workspaceRoot} : {};
  }

  function localQueryIndex() {
    if (state.indexing) return {error:'工程正在索引，请稍后重试'};
    return global.ZanArchitecture.queryIndex(state.tabs.filter(t=>t.dirty).map(t=>t.path));
  }

  function architectureAttachment(channel,query) {
    if (!el(channel+'Architecture')?.checked) return {};
    const data=architectureData(query);
    if (!data.architecture) global.showToast?.('暂时没有可附带的 Zan 架构索引');
    else if (el(channel+'GraphLookup')?.checked) {
      el(channel+'GraphLookup').checked=false;
      const index=localQueryIndex();
      if (index.error) global.showToast?.(index.error+'，本次仅附带摘要');
      else Object.assign(data,index);
    }
    return data;
  }

  // The offline inspector exercises exactly the same native query path as AI.
  // The table is built lazily and remains bound to this preview and workspace.
  function setupGraphInspector(data,node) {
    const panel=el('graphInspector'), start=el('graphSymbol'), target=el('graphTarget'), kind=el('graphKind');
    const result=el('graphResult'), next=el('graphNext'), choices=el('graphMethodOptions');
    const root=data.architectureRoot;
    const key=row=>row.symbol+' · '+row.file;
    let index, ticket=0, stale=false;
    panel.open=false;panel.hidden=!data.architecture;
    const slot=data.architecture?.match(/【委托字段】(.+) @ (.+):\d+:\d+/)?.slice(1).join(' · ');
    const member=data.architecture?.match(/【字段或属性】(.+) @ (.+):\d+:\d+/)?.slice(1).join(' · ');
    const accessQuery=()=>['accesses','reads','writes','impact'].includes(kind.value);
    kind.value=member?'accesses':slot?'callbacks':'callers';target.value='';
    start.value=node?.symbol ? node.label+' · '+node.path : data.architecture?.match(/【焦点】(.+) 定义于 (.+):\d+:\d+/)?.slice(1).join(' · ') || '';
    if (member) start.value=(data.architecture.match(/【字段或属性】/g).length===1 ? member : member.split(' · ')[0]);
    else if (slot) start.value=(data.architecture.match(/【委托字段】/g).length===1 ? slot : slot.split(' · ')[0]);
    function reset() {
      start.placeholder=accessQuery() || kind.value==='definition' ? '类名.成员名或方法签名' : kind.value==='callbacks'?'类名.字段名或方法签名':'方法名或签名';
      ticket++;next.hidden=true;target.hidden=kind.value!=='path';result.textContent='';
    }
    reset();
    function populate(input) {
      if (!index?.architectureIndex) return;
      const q=input.value.toLowerCase();
      choices.replaceChildren();
      for (const row of index.architectureIndex) {
        if (row.slot && !['callbacks','definition'].includes(kind.value)) continue;
        if (row.member && !accessQuery() && kind.value!=='definition') continue;
        const label=key(row);
        if (!label.toLowerCase().includes(q)) continue;
        const option=document.createElement('option');option.value=label;choices.append(option);
        if (choices.children.length>=60) break;
      }
    }
    function read(input) {
      const text=input.value.trim(), row=index.architectureIndex.find(r=>key(r)===text);
      return row || {symbol:text,file:''};
    }
    // A newly published SDK can resolve a previously unknown delegate argument.
    const {external,builtinCount,libraryCallbacks}=global.ZanRelations.projectCalls();
    const libraryCount=external.length-builtinCount;
    const changes=global.ZanRelations.onChange(reason=>{
      if (reason==='libraries' && !libraryCallbacks.size && !global.ZanRelations.projectCalls().libraryCallbacks.size) return;
      stale=true;ticket++;next.hidden=true;
      result.textContent='索引已变化，请重新打开架构摘要。';
    });
    function renderLocations(text,id) {
      result.replaceChildren();
      let cursor=0;
      for (const match of text.matchAll(/( @ |，调用于 |，直接递归于 |，访问于 )([^\n]+?\.zan):(\d+):(\d+)/gi)) {
        const [,prefix,path,line,column]=match, source=global.ZanRelations.sourceOf(path);
        if (source===undefined) continue;
        result.append(text.slice(cursor,match.index)+prefix);
        const button=document.createElement('button');
        button.textContent=match[0].slice(prefix.length);button.title='跳到源代码';
        button.onclick=async()=>{
          const valid=()=>id===ticket && root===state.workspaceRoot && panel.open && el('architecturePreview').open;
          if (!valid()) return;
          const ok=await openFile(path,+line,+column,false,tab=>valid() && tab.content===source);
          if (!valid()) return;
          if (!ok) {result.textContent='源文件已变化，请刷新图谱。';return}
          el('architecturePreview').close();
          if (el('projectMap').open) el('projectMap').close();
          state.editor?.layout();state.editor?.focus();
        };
        result.append(button);cursor=match.index+match[0].length;
      }
      result.append(text.slice(cursor));
    }
    async function find(offset=0) {
      if (stale || !index || index.error) {
        result.textContent=index?.error || '索引已变化，请重新打开架构摘要。';return;
      }
      const a=read(start),b=read(target);
      const query={kind:kind.value,symbol:a.symbol,file:a.file,offset};
      if (kind.value==='path') Object.assign(query,{target:b.symbol,targetFile:b.file});
      const id=++ticket;
      next.hidden=true;result.textContent='正在查询…';
      const res=await rpcInvoke('wb_architecture_query',{...data,...index,query:JSON.stringify(query)});
      if (id!==ticket || root!==state.workspaceRoot || !panel.open) return;
      renderLocations(res?.text || '查询不可用，请重新打开摘要。',id);
      result.scrollTop=0;
      const more=result.textContent.match(/下一页 offset=(\d+)$/);
      if (more && +more[1]>offset) {next.hidden=false;next.onclick=()=>find(+more[1])}
    }
    panel.ontoggle=()=>{
      if (!panel.open || index) return;
      index=localQueryIndex();
      if (index.error) {result.textContent=index.error;return}
      index.architectureUnresolved+=index.architectureExternal+index.architectureBuiltins-libraryCount-builtinCount;
      index.architectureBuiltins=builtinCount;
      index.architectureExternal=libraryCount;
      populate(start);
    };
    kind.onchange=()=>{reset();populate(start)};
    for (const input of [start,target]) {
      input.oninput=()=>{reset();populate(input)};
      input.onfocus=()=>populate(input);
      input.onkeydown=e=>{if(e.key==='Enter') {e.preventDefault();find()}};
    }
    el('graphFind').onclick=()=>find();
    return ()=>{
      changes.dispose();ticket++;panel.open=false;panel.ontoggle=kind.onchange=next.onclick=el('graphFind').onclick=null;
      for (const input of [start,target]) {input.value='';input.oninput=input.onfocus=input.onkeydown=null}
      result.textContent='';choices.replaceChildren();index=null;
    };
  }

  let clearGraphInspector;
  function previewArchitecture(channel,node) {
    const dialog=el('architecturePreview'), hint=el('architectureHint');
    const draft=el(channel==='assist'?'aiAssistPrompt':'taskMessageInput');
    const question=node ? `请分析 ${node.path}${node.symbol?' 中的 '+node.label:''} 的职责、上下游调用和修改影响，列出关键源码位置及待核实项。` : '';
    const query=question || draft.value.trim();
    const {architecture,architectureRoot}=architectureData(query);
    clearGraphInspector?.();
    clearGraphInspector=setupGraphInspector({architecture,architectureRoot},node);
    const body=el('architectureText');
    body.replaceChildren();
    const text=architecture || '暂时没有已索引的 Zan 文件，请等待工程索引完成或刷新项目图谱。';
    for (const part of text.split(/(【[^】\n]+】)/)) {
      if (part.startsWith('【')) {
        const heading=document.createElement('strong');
        heading.textContent=part;body.append(heading);
      } else body.append(part);
    }
    el('architectureSize').textContent=architecture ? `${architecture.length} / 4600 字符` : '';
    hint.textContent=node?'仅预填问题，确认发送后才会提交。':'本地预览，勾选后发送时按问题和最新索引重新生成。';
    const copy=el('architectureCopy'),use=el('architectureUse');
    copy.disabled=use.disabled=!architecture;
    copy.onclick=async()=>{
      try {await navigator.clipboard.writeText(architecture);hint.textContent='已复制架构摘要'}
      catch {global.getSelection().selectAllChildren(el('architectureText'));hint.textContent='已选中摘要，请按 Ctrl+C 复制'}
    };
    use.textContent=node?'带到 AI 助手':'勾选并返回';
    use.onclick=()=>{
      if (architectureRoot!==state.workspaceRoot) return dialog.close();
      el(channel+'Architecture').checked=true;
      el(channel+'GraphLookup').disabled=false;
      dialog.close();
      if (node) {
        el('projectMap').close();
        const prior=draft.value.trim();
        global.openAiWithPrompt(prior && !prior.includes(question)?prior+'\n'+question:prior || question);
      } else draft.focus();
    };
    dialog.showModal();
    el('architectureText').scrollTop=0;
  }

  function openProjectMap(point) {
    flushPendingIndexEdits();
    global.ZanProjectMap.open({
      root:state.workspaceRoot, indexing:()=>state.indexing, refresh:refreshWorkspaceSymbolIndex,
      symbol:point && global.ZanRelations.at(point)?.symbol,
      preview:node=>previewArchitecture('task',node),
      async library(site,current) {
        const file=global.ZanIntelliSense.sdkFile(site.path);
        if (!file || !current()) return;
        await ensureModelsForPaths([file.path]);
        if (current() && file===global.ZanIntelliSense.sdkFile(site.path)) showSdkFile(file,site.line,site.column);
      },
      async jump(site,source,current) {
        const ok=await openFile(site.path,site.line,site.column,false,tab=>current() && tab.content===source);
        if (ok) {
          global.switchMainMode?.('editor');
          if (site.name) referenceMark.set([{range:siteRange(site),options:{className:'reference-location'}}]);
        }
        return ok;
      }
    });
  }

  function collectImpact(point) {
    flushPendingIndexEdits();
    if (state.indexing) return global.showToast?.('正在索引，请稍后收集影响范围','warning');
    const data=global.ZanRelations.at(point || currentLocation());
    if (!data || (point && data.symbol!==point)) return global.showToast?.('请将光标移到当前工程的符号上，或刷新代码关系','warning');
    const symbol=data.symbol, label=relationLabel(symbol);
    // Avoid retaining copies of the entire call graph when only a bounded list is needed.
    function* locations() {
      yield {path:symbol.path,line:symbol.line,column:symbol.column,name:symbol.name,label:'定义 '+label};
      for (const site of data.typeSites || []) yield {...site,label:'使用 '+label};
      for (const {site} of data.memberRefs || data.incoming || []) {
        yield {...site,label:(accessLabel[site.access] || '调用')+' '+label};
      }
      for (const {site} of data.callbackRefs || []) yield {...site,label:'委托 '+label};
      for (const item of global.ZanRelations.impact(symbol)) {
        if (item.depth===1 && data.dependents) yield {...item.site,label:'使用 '+label};
        if (item.depth>1) yield {...item.site,label:`上游 ${item.depth} 层 · ${relationLabel(item.symbol)}`};
      }
    }
    changes.add(locations());
  }

  function collectReferences() {
    flushPendingIndexEdits();
    const q=referenceQuery;
    if (!q) return global.showToast?.('请先查找引用','warning');
    if (q.loading || q.stale || state.indexing) {
      if (q.stale && !q.loading) refreshReferences();
      return global.showToast?.('引用正在更新，请核对结果后重新加入','warning');
    }
    const {definition,visible,label}=referenceView.snapshot();
    const points=[];
    if (definition && !definition.sdk && !definition.builtin) points.push({...definition,label:'定义 '+label});
    for (const {path,line,column,access} of visible) points.push({path,line,column,name:q.word,label:(accessLabel[access] || '引用')+' '+label});
    if (points.length) changes.add(points);
    else global.showToast?.('当前没有可加入的工程位置','warning');
  }

  function showRelations(point = currentLocation(), impact = false) {
    impactMode = impact;
    impactLimit = 80;
    flushPendingIndexEdits();
    relationRoot = global.ZanRelations.at(point)?.symbol || point;
    if (global.ZanRelations.at(relationRoot)?.delegate) impactMode=false;
    relationTrail.length = 0;
    switchBottomTab('relations');
    el('editorRelations').scrollTop = 0;
  }

  function renderRelations() {
    const panel = el('editorRelations');
    if (!panel) return;
    let data = global.ZanRelations.at(relationRoot);
    if (relationRoot?.kind && data?.symbol !== relationRoot) {
      const matches = global.ZanRelations.list(relationRoot.path).filter(r =>
        r.symbol.kind === relationRoot.kind && relationLabel(r.symbol) === relationLabel(relationRoot));
      data = matches.length === 1 ? matches[0] : null;
    }
    if (data) relationRoot = data.symbol;
    const actions = [];
    function button(css, label, title, action) {
      const index = actions.push(action) - 1;
      return `<button class="${css}" title="${escapeHtml(title)}" data-rel="${index}">${escapeHtml(label)}</button>`;
    }
    const location = s => `${s.path}:${s.line}:${s.column}`;
    const jump = (s, text, css) => button(css, text, `跳转至 ${location(s)}`, () => openFile(s.path, s.line, s.column));
    let html = '<div class="rel-heading">';
    if (relationTrail.length && !impactMode) html += button('rel-back', '← 上一层', '返回上一层代码关系', () => {
      relationRoot = relationTrail.pop(); renderRelations();
    });
    if (data) html += jump(data.symbol, relationLabel(data.symbol), 'rel-root');
    html += `<span>${state.indexing ? '正在索引…' : '本地静态分析'}</span>`;
    if (data && !data.delegate) html += button('rel-impact', impactMode ? '返回关系' : '影响范围',
      impactMode ? '查看直接关系' : '查看直接和间接影响 (Alt+Shift+I)', () => {
        impactMode = !impactMode;
        impactLimit = 80;
        panel.scrollTop = 0;
        renderRelations();
      });
    if (data) html += button('rel-collect','加入清单','收集定义、直接使用及上游调用',()=>collectImpact(data.symbol));
    html += button('rel-map','项目图谱','在项目中查看调用结构和热点',()=>openProjectMap(data?.symbol));
    html += button('rel-current', '查看光标处', '在当前视图中分析光标处的符号', () => showRelations(currentLocation(), impactMode));
    html += '</div>';
    function group(id, title, rows) {
      if (!rows.length) return '';
      let content = `<section data-relation="${id}"><h4>${title} · ${rows.length}</h4>`;
      for (const { symbol, point = symbol, site, label, handler } of rows) {
        content += '<div class="rel-row">' + jump(point, label || relationLabel(symbol), 'rel-name');
        content += jump(site || point, (site ? (id === 'callbacks' ? '位置 ' : id === 'dependencies' || id === 'accesses' ? '使用处 ' : '调用处 ') : '') + location(site || point), 'rel-location');
        if (handler && handler!==data.symbol) content += jump(handler,'关联方法 '+relationLabel(handler),'rel-location');
        if (symbol !== data.symbol) content += button('rel-expand', '下一层 ›', '查看 ' + relationLabel(symbol) + ' 的代码关系', () => {
          relationTrail.push(data.symbol);
          if (relationTrail.length > 100) relationTrail.shift();
          relationRoot = symbol;
          panel.scrollTop = 0;
          renderRelations();
        });
        content += '</div>';
      }
      return content + '</section>';
    }
    if (data && impactMode) {
      const items = global.ZanRelations.impact(data.symbol);
      const direct = items.filter(r => r.depth === 1).length;
      const files = new Set(items.map(r => pathKey(r.symbol.path))).size;
      const method = data.symbol.kind === 'method';
      html += `<section class="rel-impact-list"><h4>可能受影响的${data.memberRefs ? '方法' : method ? '调用者' : '类型'} · ${files} 个文件 · 直接 ${direct} · 间接 ${items.length-direct}</h4>`;
      if (!items.length) html += '<div class="drawer-empty">当前索引中没有找到上游依赖</div>';
      for (const item of items.slice(0, impactLimit)) {
        const {symbol,site,depth} = item;
        html += `<div class="rel-row"><span class="impact-depth">${depth === 1 ? '直接' : depth+' 层'}</span>`;
        html += jump(symbol, relationLabel(symbol), 'rel-name');
        html += jump(site, (method ? '调用处 ' : '使用处 ') + location(site), 'rel-location');
        if (depth > 1) html += button('rel-expand', '查看路径', '展开一条最短路径', event => {
          const btn = event.target.closest('button');
          const row = btn.closest('.rel-row');
          const open = row.nextElementSibling?.classList.contains('impact-path');
          btn.textContent = open ? '查看路径' : '收起路径';
          btn.setAttribute('aria-expanded', String(!open));
          if (open) return row.nextElementSibling.remove();
          const chain = document.createElement('div');
          chain.className = 'impact-path';
          for (let step = item; step; step = step.via) {
            const point = step.site || step.symbol;
            const link = document.createElement('button');
            link.textContent = relationLabel(step.symbol);
            link.title = (step.site ? '跳转到使用处 ' : '跳转到声明 ') + location(point);
            link.onclick = () => openFile(point.path, point.line, point.column);
            if (chain.childNodes.length) chain.append(' → ');
            chain.append(link);
          }
          row.after(chain);
        });
        html += '</div>';
      }
      if (items.length > impactLimit) html += button('impact-more', `再显示 ${Math.min(80,items.length-impactLimit)} 项`,
        '显示更多结果', () => { impactLimit += 80; renderRelations(); });
      html += '<div class="impact-note">仅统计已解析的静态关系，按最短路径去重。接口调用记在接口声明上。</div></section>';
    } else if (data) {
      const callbacks = data.callbacks.map(c=>{
        if (c.api || c.lambda) {
          const symbol=c.handler===data.symbol ? c.method : c.handler;
          return {symbol,site:c.site,label:`${c.kind} · ${relationLabel(symbol)}`};
        }
        const symbol=data.delegate ? c.method : c.field;
        const context=c.handler===data.symbol && c.method!==data.symbol ? ' · '+relationLabel(c.method) : '';
        return {symbol,site:c.site,handler:c.handler,label:`${c.kind} · ${relationLabel(symbol)}${context}`};
      });
      const memberRows=(data.memberRefs || []).map(({site,caller})=>({symbol:caller,point:site,
        label:`${accessLabel[site.access]} · ${relationLabel(caller)}`}));
      const accesses=(data.accesses || []).map(({site,callee})=>({symbol:callee,site,
        label:`${accessLabel[site.access]} · ${relationLabel(callee)}`}));
      const groups = group('memberRefs','哪些方法访问了它',memberRows) + group('callbacks','事件与委托（含回调实参，字段按声明汇总）',callbacks) +
        group('implementations', '实现与派生类型', data.implementations.map(symbol => ({ symbol }))) +
        group('bases', '基类与接口声明', data.bases.map(symbol => ({ symbol }))) +
        group('dependents', '哪些类型依赖它', (data.dependents || []).map(e => ({ symbol:e.caller, point:e.site }))) +
        group('dependencies', '它依赖的类型', (data.dependencies || []).map(e => ({ symbol:e.callee, site:e.site }))) +
        group('incoming', '谁调用了它', data.incoming.map(e => ({ symbol: e.caller, point: e.site }))) +
        group('outgoing', '它调用了谁', data.outgoing.map(e => ({ symbol: e.callee, site: e.site }))) +
        group('accesses','它访问的字段和属性',accesses);
      html += groups || '<div class="drawer-empty">工作区内暂未解析出该符号的调用或继承关系</div>';
    } else {
      html += '<div class="drawer-empty">请将光标放在类型、方法、字段、属性、事件或可解析的调用处，按 Alt+Shift+H 查看关系</div>';
    }
    panel.innerHTML = html;
    panel.onclick = event => {
      const btn = event.target.closest('[data-rel]');
      if (btn) actions[Number(btn.dataset.rel)](event);
    };
  }

  function relationAtPosition(model, position) {
    const tab = findTabByModel(model);
    if (!tab) return null;
    flushPendingIndexEdits();
    return global.ZanRelations.at({ path: tab.path, line: position.lineNumber, column: position.column });
  }

  function registerRelations(monaco) {
    const relations = global.ZanRelations;
    relations.onChange(relationChanged);
    const range = s => new monaco.Range(s.line, s.column, s.line, s.column + s.name.length);
    monaco.editor.registerCommand('zan.showRelations', (_accessor, point) => showRelations(point));
    monaco.editor.registerCommand('zan.showReferences', (_accessor, symbol) => {
      if (pathKey(state.activePath)!==pathKey(symbol.path)) return;
      flushPendingIndexEdits();
      const matches = relations.list(symbol.path).filter(entry => entry.symbol.kind===symbol.kind &&
        relationLabel(entry.symbol)===relationLabel(symbol));
      const current = matches.length===1 ? matches[0].symbol : matches.find(entry=>entry.symbol===symbol)?.symbol;
      if (current) {
        triggerReferences({lineNumber:current.line,column:current.column});
      } else global.showToast?.('声明已变化，请在更新后的引用计数上重试');
    });
    monaco.languages.registerCodeLensProvider('zan', {
      onDidChange(listener) {
        lensListeners.add(listener);
        return { dispose: () => lensListeners.delete(listener) };
      },
      provideCodeLenses(model) {
        const tab = findTabByModel(model);
        const lenses = [];
        const entries = tab && !state.indexing ? relations.list(tab.path) : [];
        const lines = new Set(), shared = new Set();
        for (const {symbol} of entries) {
          if (lines.has(symbol.line)) shared.add(symbol.line);
          lines.add(symbol.line);
        }
        for (const {symbol, incoming, implementations, bases, dependents, typeSites, memberRefs, callbackRefs, callbacks, ambiguous} of entries) {
          if (model.getLineCount() < symbol.line || model.getValueInRange(range(symbol)) !== symbol.name) continue;
          const count = typeSites?.length ?? memberRefs?.length ?? (incoming.length + callbackRefs.length);
          const prefix = shared.has(symbol.line) ? `${symbol.name}${symbol.signature || ''} · ` : '';
          const pending=ambiguous?.length || 0;
          const title=pending ? `${count ? count+' 处引用 · ' : ''}${pending} 处重载待核对` : `${count} 处引用`;
          lenses.push({range:range(symbol),command:{
            id:'zan.showReferences',title:prefix+title,arguments:[symbol],
            tooltip:`${relationLabel(symbol)} · 本地静态引用，不含声明。${pending?'重载未确定的位置不计入引用。':''}点击查看引用位置 (Shift+F12)`
          }});
          const counts = [];
          if (memberRefs?.length) {
            const reads=memberRefs.filter(e=>e.site.access!=='write').length;
            const writes=memberRefs.filter(e=>e.site.access!=='read').length;
            counts.push(`${reads} 读 · ${writes} 写`);
          }
          if (callbacks.length) counts.push(`事件与委托 ${callbacks.length} 处`);
          if (dependents?.length) counts.push(`${dependents.length} 个类型依赖`);
          if (incoming.length) counts.push('调用层次');
          if (implementations.length) counts.push(`${implementations.length} 个实现`);
          if (bases.length) counts.push(symbol.owner ? `重写或实现 ${bases.length} 项` : `${bases.length} 个基类或接口`);
          if (counts.length) lenses.push({ range: range(symbol), command: {
            id: 'zan.showRelations', title: counts.join(' · '), tooltip: memberRefs ? '点击查看字段或属性的读写位置与所属方法' : '本地已解析的静态关系，点击查看调用层次与实现',
            arguments: [{ path: symbol.path, line: symbol.line, column: symbol.column }]
          } });
        }
        return { lenses, dispose() {} };
      }
    });
    monaco.languages.registerImplementationProvider('zan', {
      async provideImplementation(model, position, token) {
        const tab = findTabByModel(model);
        if (!tab) return [];
        const data = relationAtPosition(model, position);
        if (!data?.implementations.length) return [];
        const matches = data.implementations;
        await ensureModelsForPaths(matches.map(s => s.path), token);
        if (token.isCancellationRequested || !state.tabs.includes(tab)) return [];
        return matches.map(s => ({ uri: modelUriForTab(s), range: range(s) }));
      }
    });
  }


  function switchBottomTab(tabName) {
    state.bottomTab = tabName;
    el('editorDrawerBody').classList.toggle('show-debug',tabName==='debug');
    if (tabName === 'problems') renderProblemsPanel();
    if (state.bottomCollapsed) {
      state.bottomCollapsed = false;
      const body = el("editorDrawerBody");
      if (body) body.style.display = "flex";
      const btn = el("btnToggleEditorDrawer");
      if (btn) btn.textContent = "▾ 收起";
    }
    document.querySelectorAll(".editor-drawer-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.dtab === tabName);
    });
    const pProb = el("editorProblemsList");
    const pSym = el("editorSymbolsPanel");
    const pRel = el("editorRelations");
    if (pRel) pRel.style.display = tabName === "relations" ? "block" : "none";
    if (tabName === "relations") renderRelations();
    const checklist = tabName==='changes';
    el('editorDrawerBody').classList.toggle('show-changes',checklist);
    el('changePanel').style.display=checklist?'flex':'none';
    if (checklist) changes.render();
    const references = tabName === 'references';
    el('editorDrawerBody').classList.toggle('show-references',references);
    el('editorReferencePanel').style.display = references ? 'flex' : 'none';
    if (references && referenceQuery?.stale) refreshReferences();
    const pSearch = el("editorSearchPanel");
    el('editorBreakpointPanel').style.display = tabName==='breakpoints' ? 'block' : 'none';
    if (tabName==='breakpoints') renderBreakpoints();
    const pDbg = el("editorDebugPanel");
    const pOut = el("editorRunOutput");
    if (pProb) pProb.style.display = tabName === "problems" ? "block" : "none";
    if (pSym) pSym.style.display = tabName === "symbols" ? "flex" : "none";
    el('editorDrawerBody').classList.toggle('show-symbols',tabName === 'symbols');
    if (tabName === 'symbols') renderSymbolsPanel();
    if (pSearch) pSearch.style.display = tabName === "search" ? "flex" : "none";
    if (pDbg) pDbg.style.display = tabName === "debug" ? "grid" : "none";
    if (pOut) pOut.style.display = tabName === "output" ? "block" : "none";
  }

  let debugContext = '', watchEpoch = 0, evalEpoch = 0;
  function acceptDebugStatus(st) {
    if (!st || typeof st.running!=='boolean' || (st.revision ?? 0)<(state.dapStatus.revision ?? 0)) return false;
    if (st.workspaceRoot && state.workspaceRoot && pathKey(st.workspaceRoot)!==pathKey(state.workspaceRoot)) return false;
    const before = state.dapStatus;
    if (st.revision!=null && st.revision===before.revision && st.running===before.running && st.paused===before.paused) return true;
    if (st.buildId && st.buildId !== before.buildId) {
      resetDebugInspection();
      editedDuringDebug.clear();
      for (const key of compileEdits || []) editedDuringDebug.add(key);
      for (const tab of state.tabs) if (tab.dirty && /\.zan$/i.test(tab.path)) editedDuringDebug.add(pathKey(tab.path));
      deferredBreakpoints.clear();
      state.debugLine=0;
      state.debugPath='';
    }
    if (!st.compiling) compileEdits=null;
    state.dapStatus = st;
    renderDebugPanel();
    return true;
  }

  // Automatic re-evaluation is limited to identifiers, fields, subscripts and simple operators.
  function validWatch(expr) { return global.ZanDebug.validWatch(expr); }

  function addWatch(expr) {
    if (!validWatch(expr)) { global.showToast?.('监视支持变量、字段、下标与简单运算，请避免调用和赋值'); return; }
    if (!state.watches.includes(expr)) state.watches.push(expr);
    persistWorkspaceState();
    switchBottomTab('debug');
    renderWatches();
  }

  let debugInspector=null, debugMetadata=null, previousValues=new Map(), currentValues=new Map();
  const expandedVariables=new Set();
  let inspectionFrame='';
  function resetDebugInspection() {
    debugMetadata=null;
    debugInspector=null;
    presentationChanged();
    inspectionFrame=debugContext='';
    expandedVariables.clear();
    currentValues.clear(); previousValues.clear();
    ++watchEpoch; ++evalEpoch;
  }

  function startIntEdit(row,node,inspector) {
    if (debugInspector!==inspector || row.querySelector('input')) return;
    const value=row.querySelector('.debug-var-val');
    const input=document.createElement('input');
    input.className='debug-edit-int font-mono';
    input.setAttribute('aria-label','修改 '+node.name);
    input.value=node.value;
    input.maxLength=12;
    const cancel=()=>{input.onblur=null;input.replaceWith(value)};
    input.onblur=()=>{if (!input.disabled) cancel()};
    input.onkeydown=async e=>{
      e.stopPropagation();
      if (e.key==='Escape') {cancel();return}
      if (e.key!=='Enter' || input.disabled) return;
      e.preventDefault();
      const text=input.value.trim(), n=Number(text);
      if (!/^-?\d+$/.test(text) || !Number.isInteger(n) || n< -2147483648 || n>2147483647) {
        input.select();global.showToast?.('请输入 -2147483648 到 2147483647 之间的整数');return;
      }
      if (String(n)===node.value) {cancel();return}
      input.disabled=true;
      const res=await rpcInvoke('wb_dap_set_int',{...inspector.context,name:node.name,value:String(n),previous:node.value});
      if (debugInspector!==inspector) return;
      if (!acceptDebugStatus(res)) {cancel();global.showToast?.(res?.error || '调试器未确认修改')}
    };
    value.replaceWith(input);input.focus();input.select();
  }

  function variableRow(node,box,inspector,rootWatch='',depth=0,branch='') {
    const row=document.createElement('div');
    row.className='debug-var-item font-mono'+(rootWatch?' debug-watch':'');
    const name=rootWatch || node.name;
    row.dataset.name=name;
    row.style.paddingLeft=(4+depth*14)+'px';
    const id=JSON.stringify([box.id,branch,name]);
    const label=document.createElement('span'),value=document.createElement('span');
    label.className='debug-var-name';label.textContent=name;
    value.className='debug-var-val';value.textContent=node.value ?? '';
    row.title=node.error || [node.path || name,node.type,node.value,node.address].filter(Boolean).join(' · ');
    if (node.error) value.classList.add('unavailable');
    else if (inspector) {
      const raw=node.address || node.value;
      if (previousValues.has(id) && previousValues.get(id)!==raw) {
        value.classList.add('changed');
        value.title=`上次为 ${previousValues.get(id)}，当前为 ${raw}`;
      }
      currentValues.set(id,raw);
    }
    const button=(text,title,fn)=>{
      const btn=document.createElement('button');
      btn.textContent=text;btn.title=title;btn.setAttribute('aria-label',title);btn.onclick=fn;
      row.append(btn);return btn;
    };
    const wrapper=document.createElement('div');
    wrapper.append(row);
    if (node.expandable && inspector && depth<12) {
      const children=document.createElement('div');
      wrapper.append(children);
      let generation=0;
      const load=async (start=0)=>{
        const seq=++generation;
        const message=document.createElement('div');
        message.className='debug-tree-message';message.textContent='正在读取…';children.append(message);
        const result=await inspector.expand(node,start);
        if (debugInspector!==inspector || !wrapper.isConnected || seq!==generation) return;
        if (!result.ok || !result.items.length) {
          message.textContent=result.error || (node.element?'空数组':'没有可用的子变量');return;
        }
        message.remove();
        if (node.element) value.textContent=`${node.element}[${result.count}]`;
        for (const item of result.items) children.append(variableRow(item,box,inspector,'',depth+1,branch+'/'+name));
        const next=start+result.items.length;
        if (next<result.count) {
          const more=document.createElement('button');more.className='debug-tree-more';
          more.textContent=`继续加载　${next} / ${result.count}`;
          more.onclick=()=>{more.remove();load(next)};
          children.append(more);
        }
      };
      const toggle=button('▸','展开 '+name,()=>{
        if (debugInspector!==inspector) return;
        const open=toggle.getAttribute('aria-expanded')!=='true';
        toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'▾':'▸';
        toggle.title=(open?'折叠 ':'展开 ')+name;toggle.setAttribute('aria-label',toggle.title);
        if (open) {expandedVariables.add(id);load()}
        else {++generation;expandedVariables.delete(id);children.replaceChildren()}
      });
      toggle.className='debug-tree-toggle';toggle.setAttribute('aria-expanded','false');
      label.ondblclick=()=>toggle.click();
      if (expandedVariables.has(id)) queueMicrotask(()=>{if (wrapper.isConnected) toggle.click()});
    } else label.classList.add('leaf');
    row.append(label,value);
    if (node.type) {
      const type=document.createElement('span');type.textContent=node.type;type.className='debug-var-type';row.append(type);
    }
    if (rootWatch) {
      button('×','移除监视',()=>{
        state.watches=state.watches.filter(e=>e!==rootWatch);
        persistWorkspaceState();renderWatches();
      });
    } else if (node.path && !node.error && validWatch(node.path)) {
      button('＋','添加到监视',()=>addWatch(node.path)).dataset.watch=node.path;
    }
    if (node.editable && !rootWatch) {
      value.tabIndex=0;value.classList.add('editable');
      value.title=[value.title,'双击或按 F2 修改，回车确认，Esc 取消'].filter(Boolean).join(' · ');
      value.ondblclick=()=>startIntEdit(row,node,inspector);
      value.onkeydown=e=>{if (e.key==='F2' || e.key==='Enter') {e.preventDefault();startIntEdit(row,node,inspector)}};
    }
    return wrapper;
  }

  async function renderWatches() {
    const box=el('debugWatchList'), epoch=++watchEpoch, inspector=debugInspector;
    if (!box) return;
    const rows=state.watches.map(expr=>variableRow({value:debugContext?'读取中…':'等待暂停'},box,null,expr));
    box.replaceChildren(...rows);
    if (!inspector) return;
    for (const [i,expr] of state.watches.entries()) {
      const r=await inspector.evaluate(expr);
      if (epoch!==watchEpoch || debugInspector!==inspector) return;
      rows[i].replaceWith(variableRow(r.ok?r:{value:'无法求值',error:r.error || '当前栈帧不可用'},box,inspector,expr));
    }
  }

  async function refreshDebugVariables(st,frame,context) {
    const box=el('debugLocalsList');
    const version=++evalEpoch;
    debugInspector=null;
    presentationChanged();
    el('debugEvalResult').textContent='';
    el('btnDebugEval').disabled=true;
    renderWatches();
    box.innerHTML='<div class="drawer-empty">'+(frame?'正在读取…':'暂无局部变量')+'</div>';
    if (!frame) return;
    const sameFrame=JSON.stringify([st.threadId,st.frames.slice(st.frames.indexOf(frame)).map(f=>[f.name,f.path])]);
    previousValues=inspectionFrame===sameFrame ? currentValues : new Map();
    inspectionFrame=sameFrame;currentValues=new Map();
    const api=await (debugMetadata ||= rpcInvoke('wb_dap_types',{}));
    if (context!==debugContext || version!==evalEpoch) return;
    if (frame.path && /\.zan$/i.test(frame.path) && !/^(?:[A-Za-z]:|\/)/.test(frame.path) && !editedDuringDebug.size) {
      const indexed=global.ZanRelations.sourceOf(frame.path);
      let source=getModelTextForPath(frame.path) || indexed;
      if (source==null) {
        const rd=await rpcInvoke('wb_read_file',{path:frame.path});
        if (context!==debugContext || version!==evalEpoch) return;
        if (rd?.ok) source=getModelTextForPath(frame.path) || rd.content;
      }
      if (source && source!==indexed) global.ZanIntelliSense.indexWorkspaceFile(frame.path,source);
    }
    let inspector;
    inspector=global.ZanDebug.create(st,api,rpcInvoke,()=>debugInspector===inspector,editedDuringDebug);
    debugInspector=inspector;
    updatePauseAction();
    presentationChanged();
    el('btnDebugEval').disabled=false;
    if (!inspector.locals.length) box.firstChild.textContent=st.localsError || '暂无局部变量';
    else box.replaceChildren(...inspector.locals.map(node=>variableRow(node,box,inspector)));
    renderWatches();
  }

  function debugFrameLabel(frame) {
    const name = frame.name || '未知函数';
    if (!/^zan_fn_\d+_/.test(name) || !frame.path || editedDuringDebug.has(pathKey(frame.path))) return name;
    const file = global.ZanRelations.outline(frame.path);
    const matches = file?.types.flatMap(({type})=>type.methods.filter(m=>
      name.endsWith('_'+type.name+'_'+m.name) && m.line<=frame.line && frame.line<=type.close?.line));
    return matches?.length===1 ? matches[0].owner+'.'+matches[0].name : name;
  }

  let pauseReview = null, previewVersion = 0;
  function pauseCurrent(snapshot) {
    const st=state.dapStatus;
    return !!snapshot && st.running && st.paused && !st.compiling && !editedDuringDebug.size &&
      ['workspaceRoot','buildId','stopId','frameId','frameVersion'].every(k=>st[k]===snapshot[k]);
  }
  const suggestionUpdates=new WeakMap();
  function refreshBreakpointSuggestions() {
    document.querySelectorAll('.pause-suggestion').forEach(card=>suggestionUpdates.get(card)?.());
  }
  function breakpointSuggestion(origin,answer) {
    if (!origin || !pauseCurrent(origin)) return null;
    const path=origin.path, key=pathKey(path);
    const frame=state.dapStatus.frames?.find(f=>f.id===origin.frameId);
    if (!frame || frame.path!==path || frame.line!==origin.line) return null;
    const source=getModelTextForPath(path) || global.ZanRelations.sourceOf(path);
    const candidate=global.ZanDebug.suggestedBreakpoint(answer,origin,source);
    if (!candidate) return null;
    const {line,column,code}=candidate;
    const card=document.createElement('div'), jump=document.createElement('button'),
      snippet=document.createElement('code'), apply=document.createElement('button'), status=document.createElement('span');
    card.className='pause-suggestion';
    jump.className='btn btn-xs btn-ghost pause-jump';
    jump.textContent=`${path}:${line}`;
    jump.title='在编辑器中查看建议行';
    snippet.textContent=code;
    apply.className='btn btn-xs btn-outline pause-apply';
    apply.textContent='添加普通断点';
    status.setAttribute('role','status');
    card.append(jump,snippet,apply,status);
    let busy=false, failure='';
    const current=()=>pauseCurrent(origin) && card.isConnected;
    const alreadySet=()=>state.breakpointsByPath[key]?.has(line);
    function refresh() {
      const valid=current(), exists=alreadySet();
      jump.disabled=!valid || busy;
      apply.disabled=!valid || busy || exists || !!failure;
      status.textContent=!valid?'现场已变化，建议已过期':busy?'正在核对…':failure || (exists ?
        `已有断点 · ${breakpointInfo(path,line).text || '保留原设置'}`:'仅在点击后添加，不会继续执行');
    }
    async function choose(add) {
      if (busy || !current() || (add && alreadySet())) return refresh();
      busy=true; refresh();
      try {
        const rd=await rpcInvoke('wb_read_file',{path});
        if (!current()) return;
        const disk=rd?.ok && rd.content?.replace(/\r\n/g,'\n');
        if (!disk || disk!==source.replace(/\r\n/g,'\n') || (getModelTextForPath(path) || global.ZanRelations.sourceOf(path))!==source) {
          failure='源码已变化或无法读取，请重新调试';return;
        }
        if (!add) return await openFile(path,line,column,false,current);
        if (alreadySet()) return;
        const before=state.breakpointsByPath[key];
        const result=await rpcInvoke('wb_dap_breakpoints',{path,line,pauseRef:origin,lines:breakpointSpecs(path,before || [])});
        if (result?.ok && state.dapStatus.workspaceRoot===origin.workspaceRoot && state.dapStatus.buildId===origin.buildId &&
            state.breakpointsByPath[key]===before && !editedDuringDebug.has(key)) {
          updateBreakpoints(path,new Set(before).add(line),true);
        } else failure=result?.error || '未能同步，请核对断点列表';
        acceptDebugStatus(await rpcInvoke('wb_dap_status',{}));
      } finally { busy=false;refresh(); }
    }
    jump.onclick=()=>choose(false);
    apply.onclick=()=>choose(true);
    suggestionUpdates.set(card,refresh);
    queueMicrotask(refresh);
    return card;
  }
  function updatePauseAction() {
    const button=el('btnDbgAnalyze'), st=state.dapStatus;
    button.disabled=!debugInspector || !pauseCurrent(st);
    button.title=editedDuringDebug.size?'源码已改动，请重新调试后再分析':'先在本地选择要交给 Agent 的信息';
    if (pauseReview && !pauseCurrent(pauseReview)) {
      el('pauseAttach').disabled=true;
      el('pauseText').textContent='暂停现场已变化，请关闭后重新选择。';
    }
    refreshBreakpointSuggestions();
    global.refreshPauseAttachment?.();
  }
  function previewPause() {
    const st=state.dapStatus;
    if (!debugInspector || !pauseCurrent(st)) return;
    const dialog=el('pausePreview'), choices=el('pauseLocals'), source=el('pauseSource'), attach=el('pauseAttach'), text=el('pauseText');
    const base={workspaceRoot:st.workspaceRoot,buildId:st.buildId,stopId:st.stopId,frameId:st.frameId,frameVersion:st.frameVersion};
    const available=debugInspector.locals.filter(v=>v.editable);
    source.checked=false;
    choices.replaceChildren(...available.map(({name,value})=>{
      const label=document.createElement('label'), input=document.createElement('input');
      input.type='checkbox';input.autocomplete='off';label.append(input,`${name} = ${value}`);return label;
    }));
    if (!available.length) choices.textContent='当前帧没有可确认作用域的局部整数。';
    async function update() {
      const version=++previewVersion;
      attach.disabled=true;
      if (!pauseCurrent(base)) return;
      const boxes=[...choices.querySelectorAll('input')];
      const locals=available.filter((v,i)=>boxes[i].checked).map(({name,value})=>({name,value}));
      boxes.forEach(box=>box.disabled=!box.checked && locals.length>=12);
      const request={...base,locals,includeSource:source.checked};
      pauseReview=request;
      text.textContent='正在读取本地快照…';
      const result=await rpcInvoke('wb_dap_preview',request);
      if (version!==previewVersion || !pauseCurrent(request) || !dialog.open) return;
      text.textContent=result?.text || '无法确认当前帧或源码，请取消附带源码或选择项目内的栈帧。';
      if (!result?.text) return;
      request.preview=result.text;
      attach.disabled=false;
    }
    dialog.onchange=update;
    dialog.onclose=()=>{
      previewVersion++;pauseReview=null;choices.replaceChildren();text.textContent='';
      dialog.onchange=null;attach.onclick=null;
    };
    attach.onclick=()=>{
      if (!pauseReview?.preview || !pauseCurrent(pauseReview)) return;
      const snapshot=pauseReview;
      dialog.close();global.stagePauseAttachment(snapshot);
    };
    el('pauseClose').onclick=()=>dialog.close();
    dialog.showModal();update();
  }

  function renderDebugPanel() {
    const bar = el("editorDebugBar");
    const statusText = el("debugStatusText");
    const framesBox = el("debugFramesList");
    const st = state.dapStatus || {};
    const active = !!(st.compiling || st.running || st.finishing);
    const frame = st.paused && st.frames?.find(f=>f.id===st.frameId);
    const context = frame ? `${st.stopId}/${frame.id}/${st.frameVersion}` : '';
    if (context!==debugContext) {
      debugContext = context;
      refreshDebugVariables(st,frame,context);
    }
    for (const id of ['btnDbgContinue','btnDbgStepIn','btnDbgStepOut','btnDbgNext','btnDbgRestart']) el(id).disabled=!st.paused || st.compiling;
    updatePauseAction();
    el('btnDbgContinue').title=editedDuringDebug.size?'继续执行修改前的版本 (F5)':'继续执行 (F5)';
    el('btnDbgStop').disabled=!!st.finishing;
    el('btnDbgPause').disabled=!st.running || st.paused;
    if (state.bottomTab==='breakpoints' && !el('editorBreakpointPanel').querySelector('form')) renderBreakpoints();
    updateEditorDecorations();

    if (bar) bar.style.display = active || st.lastError ? "flex" : "none";
    el("btnDebugProject").disabled=active || !!state.solutionBusy;
    if (statusText) {
      if (st.finishing) statusText.textContent = "正在释放调试文件…";
      else if (st.rebuilding) statusText.textContent = "正在编译，成功后从入口重新运行…";
      else if (st.compiling) statusText.textContent = "正在编译调试目标 (-g)...";
      else if (st.paused && st.lastError) statusText.textContent = st.lastError;
      else if (st.paused) statusText.textContent = `已暂停 (${st.stopReason || "stopped"})` +
        (frame && st.frames[0]!==frame ? ' · 正在查看调用者' : '') + (editedDuringDebug.size ? ' · 当前仍为旧版本' : '');
      else if (st.running) statusText.textContent = "调试运行中...";
      else statusText.textContent = st.lastError ? `错误：${st.lastError}` : "调试未启动";
    }

    const frames = st.paused && Array.isArray(st.frames) ? st.frames : [];

    if (!frame) {
      if (state.debugLine !== 0) {
        state.debugLine = 0;
        state.debugPath = "";
        updateEditorDecorations();
      }
    } else if (frames.length > 0) {
      const top = frame;
      const fPath = top.path || top.fullPath || "";
      const fLine = top.line || 0;
      if (fPath && !editedDuringDebug.has(pathKey(fPath)) && !/^(?:[A-Za-z]:|\/)/.test(fPath) && (pathKey(state.debugPath) !== pathKey(fPath) || state.debugLine !== fLine)) {
        state.debugPath = fPath;
        state.debugLine = fLine;
        openFile(fPath, fLine, top.column || 1);
      } else {
        updateEditorDecorations();
      }
    }

    if (framesBox) {
      if (frames.length === 0) {
        framesBox.innerHTML = '<div class="drawer-empty">未命中断点</div>';
      } else {
        framesBox.innerHTML = frames.map((f, idx) => `
          <button class="debug-frame-item${f.id === st.frameId ? " active" : ""}" title="${escapeHtml(f.name)}" data-id="${f.id}" data-path="${escapeHtml(f.path || f.fullPath || "")}" data-line="${f.line || 1}" data-col="${f.column || 1}">
            <span class="font-mono">${idx===0?'▶ ':'　'}${escapeHtml(debugFrameLabel(f))}</span>
            <span class="problem-loc font-mono">${escapeHtml((f.path || "").split("/").pop())}:${f.line || 1}</span>
          </button>
        `).join("");
      }
    }

  }

  let startingExecution = false;
  const runBusy = () => !!(state.runStatus.building || state.runStatus.running || state.runStatus.publishing || state.runStatus.stopping);
  function acceptRunStatus(next) {
    if (!next || next.error || (next.root && pathKey(next.root)!==pathKey(state.workspaceRoot))) return false;
    if (next.revision != null && next.revision < state.runStatus.revision) return false;
    state.runStatus = next;
    renderRunControls();
    return true;
  }

  async function stopExecution() {
    const rs = state.runStatus;
    if (!runBusy() || rs.stopping) return;
    const root = state.workspaceRoot;
    const next = await rpcInvoke("wb_run_stop", {session:rs.session, expectedRoot:root});
    if (root!==state.workspaceRoot) return;
    if (!acceptRunStatus(next)) {
      if (next?.error) global.showToast?.(next.error,'warning');
      acceptRunStatus(await rpcInvoke("wb_run_status", {}));
    }
    startExecPoll();
  }

  async function startExecution(mode, entry) {
    if (startingExecution || runBusy() || state.solutionBusy) return {ok:false,error:"当前任务尚未结束"};
    const revision = workspaceRevision, root = state.workspaceRoot;
    startingExecution = true;
    renderRunControls();
    try {
      if (!await prepareBuild() || revision!==workspaceRevision || root!==state.workspaceRoot || hasPendingEdits()) {
        return {ok:false,error:"工程已切换或有未保存的修改"};
      }
      switchBottomTab("output");
      const box = el("editorRunOutput");
      if (box) box.innerHTML = "";
      const res = await rpcInvoke(mode==="check" ? "wb_build_check_start" : "wb_run_start", {entry,expectedRoot:root});
      if (revision!==workspaceRevision) return {ok:false,error:"工程已切换"};
      if (!res || res.error) {
        global.showToast?.(res?.error || "未能启动任务","warning");
        acceptRunStatus(await rpcInvoke("wb_run_status", {}));
      } else {
        if (mode==="check") global.ZanLocalAgent?.capture({op:'check'});
        acceptRunStatus(res);
      }
      startExecPoll();
      return res;
    } finally {
      startingExecution = false;
      renderRunControls();
    }
  }

  function renderRunControls(updateStudio=true) {
    const btnRun = el("btnRunProject");
    const btnPub = el("btnPublishProject");
    const btnChk = el("btnBuildCheck");
    const rs = state.runStatus || {};
    if (btnRun) {
      const busy = state.solutionBusy || runBusy();
      btnRun.disabled = startingExecution || !!rs.stopping;
      btnRun.title = state.solutionBusy ? '全部停止 (Shift+F5)' : busy ? '停止当前任务 (Shift+F5)' : '构建并运行当前 Zan 工程';
      btnRun.firstElementChild.dataset.wbIcon = busy ? "debug-stop" : "play";
      btnRun.lastChild.nodeValue = rs.stopping ? " 正在停止…" : busy ? " 停止" : startingExecution ? " 准备中…" : " 运行";
      btnRun.classList.toggle("btn-danger", busy);
      btnRun.classList.toggle("btn-primary", !busy);
    }
    if (btnPub) {
      btnPub.disabled = !!state.solutionBusy || startingExecution || (runBusy() && !rs.publishing);
      const pubBusy = !!rs.publishing;
      btnPub.firstElementChild.dataset.wbIcon = pubBusy ? "loading" : "package";
      btnPub.lastChild.nodeValue = pubBusy ? " 发布中..." : " 发布";
    }
    if (btnChk) {
      const chkBusy = !!rs.checking || (!!rs.building && rs.mode === "check");
      btnChk.firstElementChild.dataset.wbIcon = chkBusy ? "loading" : "tools";
      btnChk.lastChild.nodeValue = chkBusy ? " 检查中..." : " 检查";
      btnChk.disabled = startingExecution || runBusy() || !!state.solutionBusy;
    }
    if (updateStudio) renderPublishStudioStatus();
  }

  // --- Publish Studio & Config Modal (ide_zan parity) ---
  function renderPublishStudioStatus() {
    const rs = state.runStatus || {};
    const fill = el("pubProgressFill");
    const txt = el("pubProgressText");
    const btnStart = el("btnPubStartNow");
    const btnStop = el("btnPubStop");
    const artBox = el("pubArtifactsBox");
    const artList = el("pubArtifactsList");

    const publishing = rs.mode==='publish';
    const progress = publishing ? Math.max(0,Math.min(100,rs.progress ?? rs.progressPct ?? 0)) : 0;
    const arts = publishing && Array.isArray(rs.outputs ?? rs.artifacts) ? rs.outputs ?? rs.artifacts : [];
    if (fill) fill.style.width = progress+'%';
    if (txt) {
      if (publishing && rs.stopping) txt.textContent = '正在停止发布…';
      else if (publishing && rs.cancelled) txt.textContent = arts.length ? `发布已停止 · 已生成 ${arts.length} 个产物` : '发布已停止';
      else if (rs.publishing) txt.textContent = `发布中 ${progress}%`;
      else if (publishing && (rs.lastError || rs.exitCode)) txt.textContent = '发布失败 · '+(rs.lastError || `退出码 ${rs.exitCode}`);
      else if (progress===100) txt.textContent = arts.length ? `发布完成 · ${arts.length} 个产物` : '未确认发布产物，请查看日志';
      else txt.textContent = '就绪';
    }
    if (btnStart) btnStart.style.display = rs.publishing ? "none" : "inline-flex";
    if (btnStop) {
      btnStop.style.display = rs.publishing ? "inline-flex" : "none";
      btnStop.disabled = !!rs.stopping;
    }

    if (artBox && artList) {
      if (arts.length > 0) {
        artBox.style.display = "block";
        artList.innerHTML = arts.map(p => `
          <div class="pub-artifact-row font-mono">
            <span>✓ ${escapeHtml(p)}</span>
            <button type="button" class="btn btn-xs btn-outline pub-reveal-btn" data-path="${escapeHtml(p)}">打开位置</button>
          </div>
        `).join("");
      } else {
        artBox.style.display = "none";
        artList.innerHTML = "";
      }
    }
  }

  function renderPublishTargets(cfg) {
    const grid = el("pubTargetsGrid");
    if (!grid || !cfg) return;
    const targets = Array.isArray(cfg.targets) ? cfg.targets : [];
    targets.forEach(t => {
      if (state.pubTargetSelections[t.id] === undefined) {
        state.pubTargetSelections[t.id] = !!t.selected;
      }
    });
    grid.innerHTML = targets.map(t => {
      const chk = state.pubTargetSelections[t.id] ? "checked" : "";
      return `<label class="pub-check-item"><input type="checkbox" class="pub-target-cb" data-tid="${escapeHtml(t.id)}" ${chk}> <span>${escapeHtml(t.label)}</span></label>`;
    }).join("");
  }

  function applyPublishConfigToStudio(cfg) {
    if (!cfg) return;
    state.pubConfig = cfg;
    state.pubTargetSelections = {};
    (cfg.targets || []).forEach(t => { state.pubTargetSelections[t.id] = !!t.selected; });

    const setTxt = (id, val) => { const n = el(id); if (n) n.textContent = val; };
    const setChk = (id, val) => { const n = el(id); if (n) n.checked = !!val; };
    setTxt("pubProjNameBadge", cfg.name || "-");
    setTxt("pubProjVersionBadge", "v" + (cfg.version || "1.0.0"));
    setTxt("pubEntryLabel", cfg.entry || "(auto)");
    setTxt("pubOutDirLabel", cfg.publishDir || "publish/");

    setChk("pubOptDebug", cfg.pubDebug);
    setChk("pubOptSingleFile", cfg.singleFile);
    setChk("pubOptPackAssets", cfg.packAssets);
    setChk("pubOptStrictMem", cfg.strictMemory);
    setChk("pubOptStripSymbols", cfg.secStripSymbols);
    setChk("pubOptHideDiags", cfg.secHideDiagnostics);
    setChk("pubOptObfStrings", cfg.secObfStrings);

    renderPublishTargets(cfg);

    const sumBox = el("pubSigningSummary");
    if (sumBox && cfg.signingSummaries) {
      const s = cfg.signingSummaries;
      sumBox.innerHTML = [
        `<span class="pub-sign-pill">Android: ${escapeHtml(s.android || "-")}</span>`,
        `<span class="pub-sign-pill">iOS: ${escapeHtml(s.ios || "-")}</span>`,
        `<span class="pub-sign-pill">鸿蒙: ${escapeHtml(s.ohos || "-")}</span>`,
        `<span class="pub-sign-pill">Windows: ${escapeHtml(s.windows || "-")}</span>`
      ].join("");
    }
    renderPublishStudioStatus();
  }

  async function openPublishStudio() {
    const modal = el("modalPublishStudio");
    if (!modal) return;
    modal.style.display = "flex";
    const root = state.workspaceRoot;
    el('btnPubStartNow').disabled=true;
    const cfg = await rpcInvoke("wb_publish_config_get", {});
    if (root!==state.workspaceRoot) return;
    if (cfg?.ok) {
      applyPublishConfigToStudio(cfg);
      el('btnPubStartNow').disabled=false;
    } else el('pubProgressText').textContent=cfg?.error || '无法读取发布配置';
  }

  async function startPublishFromStudio() {
    const selectedIds = Object.keys(state.pubTargetSelections).filter(k => state.pubTargetSelections[k]);
    if (selectedIds.length === 0) {
      if (typeof global.showToast === "function") global.showToast("请至少选择一个发布目标平台");
      return;
    }

    const patch = {
      pubDebug: !!(el("pubOptDebug") && el("pubOptDebug").checked),
      singleFile: !!(el("pubOptSingleFile") && el("pubOptSingleFile").checked),
      packAssets: !!(el("pubOptPackAssets") && el("pubOptPackAssets").checked),
      strictMemory: !!(el("pubOptStrictMem") && el("pubOptStrictMem").checked),
      secStripSymbols: !!(el("pubOptStripSymbols") && el("pubOptStripSymbols").checked),
      secHideDiagnostics: !!(el("pubOptHideDiags") && el("pubOptHideDiags").checked),
      secObfStrings: !!(el("pubOptObfStrings") && el("pubOptObfStrings").checked),
      publishPlatforms: selectedIds
    };
    const root = state.workspaceRoot;
    if (!await prepareBuild()) {
      el('pubProgressText').textContent=global.taskRecheckRunning?.()?'请先停止或等待任务复测结束':'存在未保存的修改，已取消发布，请查看输出';
      return;
    }
    if (root!==state.workspaceRoot) return;
    const config = await rpcInvoke('wb_publish_config_save', {...patch, expectedRoot:root});
    if (!config?.ok || root!==state.workspaceRoot || hasPendingEdits()) {
      el('pubProgressText').textContent = config?.error || '工程或发布配置已变化，请检查后重试';
      return;
    }

    const logBox = el("pubStudioLog");
    if (logBox) logBox.textContent = "";
    const outBox = el("editorRunOutput");
    if (outBox) outBox.innerHTML = "";
    switchBottomTab("output");

    const res = await rpcInvoke("wb_publish_start", {
      expectedRoot:root,
      entry: config.entry || "",
      targets: selectedIds
    });
    if (root!==state.workspaceRoot) return;
    if (!res || res.ok===false) {
      el('pubProgressText').textContent=res?.error || '未能启动发布';
    } else {
      acceptRunStatus(res);
      startExecPoll();
    }
  }

  function applyConfigToForm(cfg) {
    if (!cfg) return;
    state.pubConfig = cfg;
    const setVal = (id, v) => { const n = el(id); if (n) n.value = v || ""; };
    const setChk = (id, v) => { const n = el(id); if (n) n.checked = !!v; };
    const b = el("cfgProjNameBadge");
    if (b) b.textContent = cfg.name || "-";

    setVal("cfgName", cfg.name);
    setVal("cfgVersion", cfg.version || "1.0.0");
    setVal("cfgEntry", cfg.entry || "");
    setVal("cfgType", cfg.type || "console");
    setVal("cfgBundleId", cfg.bundleId || "");
    setVal("cfgIcon", cfg.icon || "");
    setChk("cfgSingleFile", cfg.singleFile);
    setChk("cfgPubDebug", cfg.pubDebug);
    setChk("cfgStrictMem", cfg.strictMemory);
    setChk("cfgDenyWarn", cfg.denyWarnings);
    setChk("cfgMacMulti", cfg.macMultiInstance);
    setChk("cfgStaticLib", cfg.staticLib);
    setVal("cfgPreBuild", cfg.preBuild || "");
    setVal("cfgPrePublish", cfg.prePublish || "");

    setChk("cfgPackAssets", cfg.packAssets);
    setChk("cfgSkinsEnabled", cfg.skins);
    const stats = el("cfgResourceStats");
    if (stats) stats.textContent = `资源文件 (assets/): ${cfg.resourceCount || 0} · 链接资源: ${cfg.linkedCount || 0}`;

    const skinsBox = el("cfgSkinsList");
    if (skinsBox) {
      const avail = Array.isArray(cfg.availableSkins) ? cfg.availableSkins : [];
      const chosen = new Set((cfg.selectedSkins || []).map(s => s.toLowerCase()));
      if (avail.length === 0) {
        skinsBox.innerHTML = '<span class="cfg-hint">未发现额外主题皮肤目录</span>';
      } else {
        skinsBox.innerHTML = avail.map(sk => {
          const chk = chosen.has(sk.toLowerCase()) ? "checked" : "";
          return `<label class="pub-check-item"><input type="checkbox" class="cfg-skin-cb" value="${escapeHtml(sk)}" ${chk}> <span>${escapeHtml(sk)}</span></label>`;
        }).join("");
      }
    }

    setChk("cfgSecStrip", cfg.secStripSymbols);
    setChk("cfgSecHide", cfg.secHideDiagnostics);
    setChk("cfgSecObf", cfg.secObfStrings);

    setVal("cfgAndroidKs", cfg.androidKeystore);
    setVal("cfgAndroidAlias", cfg.androidKeyAlias);
    setVal("cfgAndroidPass", cfg.androidKeyPass);
    setVal("cfgIosCert", cfg.iosCert);
    setVal("cfgIosProfile", cfg.iosProfile);
    setVal("cfgIosBundleId", cfg.iosBundleId);
    setVal("cfgIosName", cfg.iosName);
    setVal("cfgOhosCert", cfg.ohosCert);
    setVal("cfgOhosProfile", cfg.ohosProfile);
    setVal("cfgOhosAlias", cfg.ohosKeyAlias);
    setVal("cfgOhosPass", cfg.ohosKeyPass);
    setVal("cfgWinCert", cfg.windowsCert);
    setVal("cfgWinPass", cfg.windowsCertPass);
  }

  async function openProjectConfigModal() {
    const modal = el("modalProjectConfig");
    if (!modal) return;
    const msg = el("cfgSaveMsg");
    if (msg) msg.textContent = "";
    modal.style.display = "flex";
    const root = state.workspaceRoot;
    const cfg = await rpcInvoke("wb_publish_config_get", {});
    if (root===state.workspaceRoot && cfg?.ok) applyConfigToForm(cfg);
  }

  async function saveProjectConfigModal() {
    const selectedSkins = [];
    document.querySelectorAll(".cfg-skin-cb:checked").forEach(cb => selectedSkins.push(cb.value));

    const payload = {
      version: el("cfgVersion") ? el("cfgVersion").value.trim() : "",
      bundleId: el("cfgBundleId") ? el("cfgBundleId").value.trim() : "",
      icon: el("cfgIcon") ? el("cfgIcon").value.trim() : "",
      singleFile: !!(el("cfgSingleFile") && el("cfgSingleFile").checked),
      pubDebug: !!(el("cfgPubDebug") && el("cfgPubDebug").checked),
      strictMemory: !!(el("cfgStrictMem") && el("cfgStrictMem").checked),
      denyWarnings: !!(el("cfgDenyWarn") && el("cfgDenyWarn").checked),
      macMultiInstance: !!(el("cfgMacMulti") && el("cfgMacMulti").checked),
      staticLib: !!(el("cfgStaticLib") && el("cfgStaticLib").checked),
      preBuild: el("cfgPreBuild") ? el("cfgPreBuild").value.trim() : "",
      prePublish: el("cfgPrePublish") ? el("cfgPrePublish").value.trim() : "",
      packAssets: !!(el("cfgPackAssets") && el("cfgPackAssets").checked),
      skins: !!(el("cfgSkinsEnabled") && el("cfgSkinsEnabled").checked),
      selectedSkins: selectedSkins,
      secStripSymbols: !!(el("cfgSecStrip") && el("cfgSecStrip").checked),
      secHideDiagnostics: !!(el("cfgSecHide") && el("cfgSecHide").checked),
      secObfStrings: !!(el("cfgSecObf") && el("cfgSecObf").checked),
      androidKeystore: el("cfgAndroidKs") ? el("cfgAndroidKs").value.trim() : "",
      androidKeyAlias: el("cfgAndroidAlias") ? el("cfgAndroidAlias").value.trim() : "",
      androidKeyPass: el("cfgAndroidPass") ? el("cfgAndroidPass").value : "",
      iosCert: el("cfgIosCert") ? el("cfgIosCert").value.trim() : "",
      iosProfile: el("cfgIosProfile") ? el("cfgIosProfile").value.trim() : "",
      iosBundleId: el("cfgIosBundleId") ? el("cfgIosBundleId").value.trim() : "",
      iosName: el("cfgIosName") ? el("cfgIosName").value.trim() : "",
      ohosCert: el("cfgOhosCert") ? el("cfgOhosCert").value.trim() : "",
      ohosProfile: el("cfgOhosProfile") ? el("cfgOhosProfile").value.trim() : "",
      ohosKeyAlias: el("cfgOhosAlias") ? el("cfgOhosAlias").value.trim() : "",
      ohosKeyPass: el("cfgOhosPass") ? el("cfgOhosPass").value : "",
      windowsCert: el("cfgWinCert") ? el("cfgWinCert").value.trim() : "",
      windowsCertPass: el("cfgWinPass") ? el("cfgWinPass").value : ""
    };

    const root = state.workspaceRoot;
    const res = await rpcInvoke("wb_publish_config_save", {...payload, expectedRoot:root});
    if (root!==state.workspaceRoot) return;
    const msgEl = el("cfgSaveMsg");
    if (res && res.ok) {
      applyConfigToForm(res);
      if (el("modalPublishStudio") && el("modalPublishStudio").style.display !== "none") {
        applyPublishConfigToStudio(res);
      }
      if (msgEl) msgEl.textContent = "✓ 配置已写入 zan.proj" + (Array.isArray(res.messages) && res.messages.length ? (" (" + res.messages.join("; ") + ")") : "");
      if (typeof global.showToast === "function") global.showToast("✓ 工程与签名配置已保存");
    } else if (msgEl) {
      msgEl.textContent = "保存失败: " + ((res && res.error) || "未知错误");
    }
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
        if (ok && site?.name && valid()) referenceMark.set([{range:siteRange(site),options:{className:'reference-location'}}]);
        return ok;
      }});
    el('referenceCollect').onclick=collectReferences;
    referenceView = global.ZanReferences.create({el,escapeHtml,jump:jumpToReference,refresh:refreshReferences,
      focusEditor:()=>state.editor?.focus()});
    tabActions=global.ZanTabs.create({
      saveGroup:entries=>batchSupported && entries.length>1 ? saveGroup(entries) : null,
      bar:el('editorTabsBar'),tabs:()=>state.tabs,active:getActiveTab,
      activate:path=>{
        const previous=navigation.capture();
        activateTab(path);
        navigation.commit(previous);
      },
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
    el('problemRows')?.addEventListener('click', e => {
      const row = e.target.closest('.problem-item');
      if (row) visitProblem(visibleProblems()[Number(row.dataset.row)], !!e.target.closest('.problem-fix'));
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
        const tab = getActiveTab();
        rpcInvoke("wb_lsp_start", { warmFile: tab ? tab.path : "" }).then(st => {
          if (st) { state.lspStatus = st; renderLspStatus(); }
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
        if (!state.bottomCollapsed && state.bottomTab==='references' && referenceQuery?.stale) refreshReferences();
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
      if (runBusy() || state.solutionBusy || startingExecution) return;
      const button = event.currentTarget;
      button.disabled=true;
      startingExecution=true;
      renderRunControls();
      try { await startPublishFromStudio(); }
      finally {
        startingExecution=false;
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
      if (!expr || !debugInspector) return;
      const request = ++evalEpoch;
      const res = await debugInspector.evaluate(expr);
      if (request!==evalEpoch) return;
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
        clearGraphInspector?.();clearGraphInspector=null;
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
    el("btnRefreshFiles")?.addEventListener("click", () => {
      if (packageWatcher) refreshPackages();
      // The file tree passes its fresh listing to refreshWorkspaceSymbolIndex.
    });
    // Quick Open (Ctrl+P / Ctrl+T)
    quickOpen=global.ZanQuickOpen.create({el,escapeHtml,editor:()=>state.editor,
      files:()=>state.quickOpenFiles,indexing:()=>state.indexing,flush:flushPendingIndexEdits,
      loadFiles:async current=>{
        const root=state.workspaceRoot, res=await rpcInvoke('wb_list_files',{});
        if (root===state.workspaceRoot && current() && res?.ok && Array.isArray(res.files)) state.quickOpenFiles=res.files;
      },
      open:async(item,symbols,current)=>{
        const opened=state.tabs.find(t=>pathKey(t.path)===pathKey(item.path));
        if (opened && !opened.dirty && item.line!=null) await checkTabExternalChange(opened);
        if (!current()) return false;
        return openFile(item.path,item.line,item.column,false,tab=>{
          if (!current() || pathKey(item.path)!==pathKey(tab.path)) return false;
          if (symbols) {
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
        referenceView.step(e.shiftKey ? -1 : 1);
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

    global.addEventListener("focus", () => checkExternalChanges());
  }

  let quickOpen;
  function openQuickOpen(symbols=false) {
    return quickOpen.show(symbols);
  }

  async function checkExternalChanges(paths) {
    if (Array.isArray(paths)) {
      const root = state.workspaceRoot;
      for (const path of paths) {
        if (root !== state.workspaceRoot) return;
        const tab = state.tabs.find(t => pathKey(t.path) === pathKey(path));
        if (tab) await checkTabExternalChange(tab, true);
        else await indexTransferredFile(path);
      }
      return;
    }
    const cur = getActiveTab();
    if (cur) await checkTabExternalChange(cur);
  }

  async function indexTransferredFile(path) {
    if (!/\.(zan|html?)$/i.test(path)) return;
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
      for (const entry of state.quickOpenFiles) {
        const path=entry.path || entry;
        if (matches(path)) rememberRemovedSource(pathKey(path));
      }
    } else rememberRemovedSource(oldKey);
    changes?.renamed(matches,moved);
    navigation.rename(matches,moved);
    for (const point of [...relationTrail,relationRoot].filter(Boolean)) {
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
      const query=model && referenceQuery?.model===model ? referenceQuery : null;
      const anchor=query && !model.isDisposed() && model.getDecorationRange(query.anchor);
      if (model && state.editor?.getModel()===model) tab.viewState=saveTabViewState();
      detachDocument(tab);
      if (/\.zan$/i.test(tab.path)) rpcInvoke('wb_lsp_close',{path:tab.path});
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
      renderTabs();renderEditorSurface();revealActiveTab();
      for (const tab of tabs) {
        indexTab(tab);
        if (/\.zan$/i.test(tab.path)) syncLspOpen(tab);
      }
    }
    if (state.bottomTab==='breakpoints') renderBreakpoints();
    persistWorkspaceState();
    if (!directory) {
      packageWatcher?.changed();global.ZanProjectMap?.changed();relationChanged();queueProjectCheck();
    }
  }

  function onFileDeleted(filePath) {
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
    closeTab(norm, true);
    if (state.bottomTab==='breakpoints') renderBreakpoints();
    updateStatusBar();
    persistWorkspaceState();
    rememberRemovedSource(k);
    global.ZanIntelliSense.removeWorkspaceFile(norm);
    packageWatcher?.changed();
    if (relationRoot && pathKey(relationRoot.path) === k) relationRoot = null;
    navigation.removeIf(p=>pathKey(p.path)===k);
    for (let i=relationTrail.length-1;i>=0;i--) if (pathKey(relationTrail[i].path)===k) relationTrail.splice(i,1);
    renderProblemsPanel();
  }

  async function openInitialOrPersistedFiles(root,revision=workspaceRevision) {
    const saved = loadPersistedWorkspaceState(root);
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

    const listRes = await rpcInvoke("wb_list_files", {});
    if (revision!==workspaceRevision || root !== state.workspaceRoot) return;
    const files = (listRes && listRes.ok && Array.isArray(listRes.files)) ? listRes.files : [];
    batchSupported=!!listRes?.saveBatch && listRes.rootPath===root;
    if (batchSupported && listRes.pendingSave && !listRes.agentActive) {
      const message='检测到未完成的保存。按 Ctrl+Q 搜索“处理未完成的保存”，可预览清单、还原或保留磁盘版本。';
      appendRunOutput(message);showDiskWarning({error:message});
    }
    if (listRes?.editorRecovery && listRes.rootPath===root) {
      recovery=global.ZanRecovery.create({el,root,rpc:rpcInvoke,tabs:()=>state.tabs,restore:restoreDraft,focus:()=>state.editor?.focus()});
    }
    state.quickOpenFiles = files;
    batchIndex = !!listRes?.indexSources;
    if (listRes?.sdkSources) sdkLoading ||= loadSdkSources();
    if (listRes?.packageSources) refreshPackages();
    if (listRes?.agentActive) {
      showDiskWarning({error:'Agent 正在临时验证工程文件，请稍后刷新文件树'});
      return;
    }
    if (!listRes?.pendingSave) refreshWorkspaceSymbolIndex(files);
    const existingKeys = new Set(files.map(f => pathKey(f.path)));
    // Do not enqueue restore calls as ordinary opens. Pin order and the active tab
    // can only be restored after all corresponding editor models have been created.
    await editorReady;
    if (revision!==workspaceRevision || root!==state.workspaceRoot) return;

    if (saved && Array.isArray(saved.tabs) && saved.tabs.length > 0) {
      const pins=new Set((Array.isArray(saved.pinned)?saved.pinned:[]).filter(p=>typeof p==='string').map(pathKey));
      for (const p of saved.tabs) {
        if (typeof p==='string' && existingKeys.has(pathKey(p))) await openFile(p);
        if (revision!==workspaceRevision || root!==state.workspaceRoot) return;
      }
      for (const tab of state.tabs) tab.pinned=pins.has(pathKey(tab.path));
      state.tabs.sort((a,b)=>Number(b.pinned)-Number(a.pinned));
      const restored=state.tabs.find(t=>pathKey(t.path)===pathKey(saved.activePath));
      if (restored) activateTab(restored.path);
      else {renderTabs();if (!listRes?.pendingSave) persistWorkspaceState();}
    }

    if (state.tabs.length === 0 && files.length > 0) {
      const zanFiles = files.filter(f => f.isZan);
      const preferred = zanFiles.find(f => /(^|\/)(Main|App)\.zan$/i.test(f.path)) || zanFiles[0] || files[0];
      if (preferred) await openFile(preferred.path);
    }
    updateStatusBar();
  }

  let _wsIndexSeq = 0, batchIndex = false;
  const invalidIndexPaths = new Set();
  async function refreshWorkspaceSymbolIndex(files, changedDirectory) {
    // A full refresh already in progress may not have visited every unaffected file yet.
    const prefix=changedDirectory && !state.indexing ? pathKey(changedDirectory)+'/' : '';
    const seq = ++_wsIndexSeq;
    invalidIndexPaths.clear();
    state.indexing = true;
    global.ZanProjectMap?.changed();
    resetProjectCheck();
    renderProblemsPanel();
    const update = () => {
      quickOpen?.refreshSymbols();
    };
    try {
      if (!files) files = (await rpcInvoke("wb_list_files", {}))?.files;
      if (seq !== _wsIndexSeq || !Array.isArray(files)) return;
      const index = global.ZanIntelliSense;
      const paths = files.map(f => typeof f === 'string' ? f : f.path)
        .filter(p => /\.(zan|html?)$/i.test(p) && !/(^|\/)(\.zan-packages|\.zanbuild|build)\//.test(p));
      state.quickOpenFiles = files;
      for (const path of paths) removedSourcePaths.delete(pathKey(path));
      index.retainWorkspaceFiles([...paths, ...state.tabs.map(t => t.path)]);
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
            if (invalidIndexPaths.has(key)) continue;
            let item = items[i];
            let content = item.content ?? index.matchingSource(path,item.digest);
            if (!findOpen(key) && (item.large || (item.ok && content === undefined))) {
              item = await rpcInvoke('wb_read_file',{path,expectedRoot:rootPath});
              if (seq !== _wsIndexSeq) return;
              if (diskBlocked(item)) return showDiskWarning(item);
              if (invalidIndexPaths.has(key)) continue;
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
    switchingWorkspace=true;
    try {
      for (const tab of state.tabs) tab.diskCheck=null;
      ed?.updateOptions({readOnly:true,readOnlyMessage:{value:'正在切换工程，暂时只读'}});
      if (recovery && !await recovery.settle()) return false;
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
    recovery?.dispose();
    recovery=null;
    batchSupported=false;
    commandHub?.reset();
    global.ZanLocalAgent?.reset();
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
    state.tabs.forEach(t => {
      detachDocument(t);
      if (t.path.toLowerCase().endsWith(".zan")) rpcInvoke("wb_lsp_close", { path: t.path });
    });
    for (const model of previewModels) model.dispose();
    previewModels.clear();
    Object.values(state.modelsByKey).forEach(disposeEditorModel);

    relationRoot = null;
    relationTrail.length = 0;
    navigation.reset();
    state.quickOpenFiles = [];
    removedSourcePaths.clear();
    state.pendingOpenQueue.length = 0;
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
    global.ZanDesigner?.onWorkspaceChanged?.();
    state.tabs = [];
    state.activePath = "";
    state.modelsByKey = {};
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
    referenceView.start();
    renderBreakpoints();
    searchRequest++;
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
      state.lspStatus = st;
      renderLspStatus();
      if (st.warming) startLspStatusPoll();
    }

    await openInitialOrPersistedFiles(normNew,revision);
    if (revision===workspaceRevision) navigation.reset();
  }

  function updateAiContextBadges() {
    const box = el("aiContextBadges");
    if (!box) return;
    const tab = getActiveTab();
    const diags = tab ? getDiagsForPath(tab.path) : [];
    const errCount = diags.filter(d => (d.severity || 1) === 1).length;
    const fileLabel = tab ? (tab.name || tab.path) : "未打开文件";
    box.innerHTML =
      `<span class="ai-ctx-pill">${escapeHtml(fileLabel)}</span>` +
      `<span class="ai-ctx-pill${errCount > 0 ? " has-err" : ""}">${errCount > 0 ? (errCount + " 个错误") : "0 错误"}</span>` +
      `<span class="ai-ctx-pill">symbols + gallery</span>`;
  }

  function toggleAiDrawer(forceShow) {
    const drawer = el("editorAiDrawer");
    const btn = el("btnToggleAiAssist");
    if (!drawer) return;
    const willShow = typeof forceShow === "boolean" ? forceShow : (drawer.style.display === "none" || !drawer.style.display);
    drawer.style.display = willShow ? "flex" : "none";
    if (btn) btn.classList.toggle("active", willShow);
    if (willShow) {
      updateAiContextBadges();
      const resBox = el("aiKnowledgeResults");
      if (resBox && resBox.children.length === 0) runKnowledgeSearch("");
    }
    if (state.editor) state.editor.layout();
  }

  function renderKnowledgeHits(symbols, gallery) {
    const box = el("aiKnowledgeResults");
    if (!box) return;
    const syms = Array.isArray(symbols) ? symbols : [];
    const gals = Array.isArray(gallery) ? gallery : [];
    if (syms.length === 0 && gals.length === 0) {
      box.innerHTML = '<div class="drawer-empty">未命中 symbols.json / gallery.json 条目</div>';
      return;
    }
    const html = [];
    syms.slice(0, 6).forEach(s => {
      const title = s.name || "";
      const loc = s.file ? `${s.file}:${s.line || 0}` : "";
      const sig = s.sig || s.doc || loc;
      html.push(
        `<div class="kb-hit-card" data-insert="${escapeHtml(title)}" title="${escapeHtml(loc)}">` +
        `  <div class="kb-hit-head"><span class="kb-hit-name font-mono">${escapeHtml(title)}</span><span class="kb-hit-kind">${escapeHtml(s.kind || "api")}</span></div>` +
        (sig ? `<div class="kb-hit-sig font-mono">${escapeHtml(sig)}</div>` : "") +
        `</div>`
      );
    });
    gals.slice(0, 4).forEach(g => {
      html.push(
        `<div class="kb-hit-card" data-insert="${escapeHtml(g.path || g.topic || "")}" title="${escapeHtml(g.files || "")}">` +
        `  <div class="kb-hit-head"><span class="kb-hit-name font-mono">${escapeHtml(g.topic || "")}</span><span class="kb-hit-kind">${escapeHtml(g.kind || "template")}</span></div>` +
        `  <div class="kb-hit-sig">${escapeHtml(g.summary || g.path || "")}</div>` +
        `</div>`
      );
    });
    box.innerHTML = html.join("");
  }

  async function runKnowledgeSearch(query) {
    const box = el("aiKnowledgeResults");
    if (box) box.innerHTML = '<div class="drawer-empty">正在检索知识库...</div>';
    const res = await rpcInvoke("wb_knowledge_search", { query: query || "", maxSymbols: 8, maxGallery: 4 });
    if (!res || !res.ok) {
      if (box) box.innerHTML = '<div class="drawer-empty">知识库暂不可用</div>';
      return;
    }
    renderKnowledgeHits(res.symbols, res.gallery);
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

  const startAiPoll = statusPoll(350,async current => {
    const st = await rpcInvoke("wb_ai_assist_status", {});
    if (!current() || !st || typeof st.running !== 'boolean') return false;
    renderAiStatus(st);
    return st.running;
  });

  function isDesignerMarkupBlock(lang, code) {
    const l = String(lang || "").toLowerCase().trim();
    const c = String(code || "");
    if (l === "html" || l === "htm" || l === "xml" || l === "markup") return true;
    return /<(?:body|div|card|button|input|header|section|form|label)\b/i.test(c) || /\[\s*HtmlView\s*\(/.test(c);
  }

  function renderAiRichHtml(rawText) {
    const text = String(rawText || "");
    state.aiCodeBlocks = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let html = "";
    let match;
    while ((match = fenceRe.exec(text)) !== null) {
      if (match.index > lastIdx) {
        const prose = text.slice(lastIdx, match.index).trim();
        if (prose) {
          html += `<div class="ai-prose-block">${escapeHtml(prose).replace(/`([^`\n]+)`/g, '<code class="ai-inline-code">$1</code>')}</div>`;
        }
      }
      const lang = (match[1] || "zan").trim();
      const code = match[2].replace(/\r\n/g, "\n").replace(/\n$/, "");
      const idx = state.aiCodeBlocks.length;
      state.aiCodeBlocks.push({ lang, code });
      const canDesign = isDesignerMarkupBlock(lang, code);
      html +=
        `<div class="ai-code-card" data-code-idx="${idx}">` +
        `  <div class="ai-code-hdr">` +
        `    <span class="ai-code-lang font-mono">${escapeHtml(lang || "code")}</span>` +
        `    <div class="ai-code-actions">` +
        `      <button type="button" class="ai-code-btn" data-ai-act="copy" data-code-idx="${idx}" title="复制代码">复制</button>` +
        `      <button type="button" class="ai-code-btn" data-ai-act="insert" data-code-idx="${idx}" title="插入到编辑器当前光标/替换选区">插入光标</button>` +
        `      <button type="button" class="ai-code-btn ai-code-btn-primary" data-ai-act="apply" data-code-idx="${idx}" title="应用到当前打开文件（支持 Cmd+Z 撤销）">应用到文件</button>` +
        (canDesign ? `<button type="button" class="ai-code-btn ai-code-btn-accent" data-ai-act="designer" data-code-idx="${idx}" title="导入到流式窗口设计器">导入设计器</button>` : "") +
        `    </div>` +
        `  </div>` +
        `  <pre class="ai-code-pre font-mono">${escapeHtml(code)}</pre>` +
        `</div>`;
      lastIdx = fenceRe.lastIndex;
    }
    if (lastIdx < text.length) {
      const tail = text.slice(lastIdx).trim();
      if (tail) {
        html += `<div class="ai-prose-block">${escapeHtml(tail).replace(/`([^`\n]+)`/g, '<code class="ai-inline-code">$1</code>')}</div>`;
      }
    }
    return html || `<div class="ai-assist-answer font-mono">${escapeHtml(text)}</div>`;
  }

  function handleAiCodeAction(act, idx) {
    const blk = Array.isArray(state.aiCodeBlocks) ? state.aiCodeBlocks[idx] : null;
    if (!blk) return;
    const code = blk.code || "";
    if (act === "copy") {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).catch(() => {});
      }
      if (typeof global.showToast === "function") global.showToast("✓ 已复制代码片段");
      return;
    }
    if (act === "designer") {
      const tab = getActiveTab();
      if (typeof global.switchMainMode === "function") global.switchMainMode("designer");
      if (global.ZanDesigner && typeof global.ZanDesigner.importFromSource === "function") {
        const ok = global.ZanDesigner.importFromSource(code, tab ? tab.path : "");
        if (typeof global.showToast === "function") {
          global.showToast(ok ? "✓ 已将 AI 代码导入流式窗口设计器" : "已切换到窗口设计器（未识别到可解析控件）");
        }
      }
      return;
    }
    if (!state.editor || !state.editor.getModel()) {
      if (typeof global.showToast === "function") global.showToast("请先在编辑器中打开目标文件");
      return;
    }
    const model = state.editor.getModel();
    state.editor.focus();
    if (act === "insert") {
      const sel = state.editor.getSelection();
      const range = sel || model.getFullModelRange();
      state.editor.executeEdits("ai-assist-insert", [{ range, text: code, forceMoveMarkers: true }]);
      if (typeof global.showToast === "function") global.showToast("✓ 已插入到光标位置（可 Cmd+Z 撤销）");
    } else if (act === "apply") {
      const fullRange = model.getFullModelRange();
      state.editor.executeEdits("ai-assist-apply", [{ range: fullRange, text: code, forceMoveMarkers: true }]);
      if (typeof global.showToast === "function") global.showToast("✓ 已应用到当前文件（可 Cmd+Z 撤销）");
    }
  }

  function renderAiStatus(st) {
    const out = el("aiAssistOutput");
    if (!out || !st) return;
    if (st.grounded) renderKnowledgeHits(st.grounded.symbols, st.grounded.gallery);
    if (st.error) {
      out.innerHTML = `<div class="ai-assist-error">${escapeHtml(st.error)}</div>`;
      return;
    }
    const text = st.answer || (st.running ? "正在结合当前源码、LSP 诊断与知识库生成回答..." : "");
    state.aiStreamRaw = st.answer || "";
    if (st.running && !text.includes("```")) {
      out.innerHTML = `<div class="ai-assist-answer font-mono">${escapeHtml(text)}</div>`;
    } else {
      out.innerHTML = `<div class="ai-assist-rich">${renderAiRichHtml(text)}</div>`;
    }
    out.scrollTop = out.scrollHeight;
  }

  async function runAiAssist(action, promptText) {
    toggleAiDrawer(true);
    state.aiStreamRaw = "";
    state.aiCodeBlocks = [];
    const out = el("aiAssistOutput");
    if (out) out.innerHTML = '<div class="drawer-empty">正在注入源码、LSP 诊断与 symbols.json / gallery.json 上下文...</div>';
    const tab = getActiveTab();
    const pos = getCursorLineCol();
    let selection = "";
    if (state.editor && state.editor.getModel()) {
      const sel = state.editor.getSelection();
      if (sel && !sel.isEmpty()) selection = state.editor.getModel().getValueInRange(sel);
    }
    const res = await rpcInvoke("wb_ai_assist", {
      ...architectureAttachment('assist',promptText || ''),
      action: action || "ask",
      prompt: promptText || "",
      path: tab ? tab.path : "",
      content: tab ? tab.content : "",
      line: pos.line + 1,
      selection
    });
    if (!res) {
      if (out) out.innerHTML = '<div class="ai-assist-error">请求无响应</div>';
      return;
    }
    if (res.grounded) renderKnowledgeHits(res.grounded.symbols, res.grounded.gallery);
    if (!res.ok) {
      if (out) out.innerHTML = `<div class="ai-assist-error">${escapeHtml(res.error || "AI 辅助调用失败")}</div>`;
      return;
    }
    renderAiStatus({ running: !!res.running, answer: res.answer || "", error: res.error || "" });
    if (res.running) startAiPoll();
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
    const becameWarmed = !state.lspStatus.warmed && !!st.warmed;
    state.lspStatus = st;
    renderLspStatus();
    if (becameWarmed) {
      state.tabs.forEach(t => {
        if (t.path.toLowerCase().endsWith('.zan')) { detachDocument(t); syncLspOpen(t); }
      });
    }
    return st.warming;
  });

  function handleFilePickedEvent(evt) {
    if (!evt || !evt.path) return;
    const map = {
      icon: "cfgIcon",
      android_keystore: "cfgAndroidKs",
      ios_profile: "cfgIosProfile",
      ohos_cert: "cfgOhosCert",
      ohos_profile: "cfgOhosProfile",
      windows_cert: "cfgWinCert"
    };
    const targetId = map[evt.purpose];
    if (targetId && el(targetId)) {
      let val = evt.path;
      const root = normPath(state.workspaceRoot || "").replace(/\/+$/, "");
      if (root && val.toLowerCase().startsWith(root.toLowerCase() + "/")) {
        val = val.slice(root.length + 1);
      }
      el(targetId).value = val;
    }
  }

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
        if (!st) return;
        const becameWarmed = !state.lspStatus.warmed && !!st.warmed;
        state.lspStatus = st;
        renderLspStatus();
        if (becameWarmed) {
          state.tabs.forEach(t => {
            if (t.path.toLowerCase().endsWith(".zan")) { detachDocument(t); syncLspOpen(t); }
          });
        }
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
        createMonacoInstance(monacoMod || global.monaco);
      });
    }

    const st = await rpcInvoke("wb_lsp_start", {});
    if (workspaceRevision) return;
    if (st && typeof st === "object") {
      if (st.workspaceRoot) {
        state.workspaceRoot = normPath(st.workspaceRoot);
        global.ZanDesigner?.onWorkspaceChanged?.();
      }
      state.lspStatus = st;
      renderLspStatus();
      if (st.warming) startLspStatusPoll();
    }

    rpcInvoke('wb_run_status',{}).then(rs=>{
      if (!workspaceRevision && acceptRunStatus(rs) && runBusy()) startExecPoll();
    });
    await openInitialOrPersistedFiles(state.workspaceRoot);
    navigation.reset();
  }

  function htmlViewBinding(zanPath, zanCode) {
    const fp = String(zanPath || "").trim();
    const dir = fp.slice(0, Math.max(fp.lastIndexOf("/"), fp.lastIndexOf("\\")) + 1);
    const {text} = global.ZanRelations.tokenize(fp, String(zanCode || ""));
    for (let i=0; i<text.length; i++) {
      if (text[i]!=="[" || text[i+1]!=="HtmlView" || text[i+2]!=="(" ||
          text[i+4]!==")" || text[i+5]!=="]") continue;
      const literal = text[i+3].match(/^["']([^"']+)["']$/);
      if (!literal) continue;
      const relative = normPath(literal[1].trim());
      const path = /^(\/|[A-Za-z]:\/)/.test(relative) ? relative : dir + relative;
      let n = i+6;
      while (["public","internal","partial","sealed","abstract"].includes(text[n])) n++;
      return {path, className:text[n]==="class" ? text[n+1] : ""};
    }
    return {path:fp.replace(/\.zan$/i, ".html")};
  }

  function resolveHtmlViewCompanionPath(zanPath, zanCode) {
    return htmlViewBinding(zanPath, zanCode).path;
  }

  function detectDesignerTargetAtLine(code, filePath, lineNumber) {
    const src = String(code || "");
    const lines = src.split(/\r?\n/);
    const idx = Math.max(0, Math.min(lines.length - 1, (parseInt(lineNumber, 10) || 1) - 1));
    const lowerPath = String(filePath || "").toLowerCase();
    if (lowerPath.endsWith(".html") || lowerPath.endsWith(".htm")) {
      for (let i = idx; i >= Math.max(0, idx - 3); i--) {
        const ln = lines[i] || "";
        const idM = ln.match(/\bid\s*=\s*["']([A-Za-z_][A-Za-z0-9_-]*)["']/i);
        if (idM) return idM[1];
        const evM = ln.match(/@(?:click|change)\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/i);
        if (evM) return evM[1];
      }
      return "";
    }
    if (lowerPath.endsWith(".zan")) {
      const keywords = new Set(["if", "for", "foreach", "while", "switch", "catch", "lock", "using", "return", "new", "typeof", "sizeof", "nameof"]);
      const methodRe = /^\s*(?:(?:public|private|protected|internal|static|async|virtual|override)\s+)*(?:void|[A-Za-z_][A-Za-z0-9_<>,\s\[\]?]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
      for (let i = idx; i >= 0; i--) {
        const raw = lines[i] || "";
        const trimmed = raw.trim();
        if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
        if (/^\s*(?:public|private|internal)?\s*(?:partial\s+)?class\s+/.test(raw)) break;
        const m = raw.match(methodRe);
        if (m && m[1] && !keywords.has(m[1])) return m[1];
      }
    }
    return "";
  }

  function isFileUnsettled(path) {
    return resolvingDisk() || state.tabs.some(t => (t.dirty || t.diskChanged || t.saving) && pathKey(t.path) === pathKey(path));
  }

  async function openActiveInDesigner(focusFromCursor) {
    const active = getActiveTab();
    const root = state.workspaceRoot;
    const btnModeDesigner = document.getElementById("btnModeDesigner");
    if (!active || !root || !global.ZanDesigner?.importFromSource || global.ZanDesigner.isSaving?.()) return;
    if (!/\.(html?|zan)$/i.test(active.path)) return global.showToast?.("请打开 HTML 视图或对应的 Zan 文件");
    const revision = workspaceRevision, originalPath = active.path;

    const activeModel = state.modelsByKey[pathKey(active.path)];
    const activeCode = (activeModel && !activeModel.isDisposed()) ? activeModel.getValue() : (active.content || "");
    const cursorLine = (state.editor && state.editor.getPosition()) ? state.editor.getPosition().lineNumber : 1;
    const targetName = focusFromCursor ? detectDesignerTargetAtLine(activeCode, active.path, cursorLine) : "";

    const view = /\.zan$/i.test(active.path) ? htmlViewBinding(active.path, activeCode) : {path:active.path};
    const htmlPath = view.path;
    const zanPath = /\.zan$/i.test(active.path) ? active.path : active.path.replace(/\.html?$/i, ".zan");
    if (!/\.html?$/i.test(htmlPath)) return global.showToast?.("未找到 HTML 视图");
    const unsettled = () => isFileUnsettled(htmlPath) || isFileUnsettled(zanPath);
    if (unsettled()) return global.showToast?.("请先保存 HTML/Zan 文件并处理磁盘冲突，再导入设计器");

    const [htmlDisk, zanDisk] = await Promise.all([
      rpcInvoke("wb_read_file", { path: htmlPath, withDigest: true, expectedRoot: root }),
      rpcInvoke("wb_read_file", { path: zanPath, withDigest: true, expectedRoot: root })
    ]);
    if (revision !== workspaceRevision || root !== state.workspaceRoot || getActiveTab() !== active ||
        originalPath !== active.path || global.ZanDesigner.isSaving?.()) return;
    if (diskBlocked(htmlDisk) || diskBlocked(zanDisk)) return showDiskWarning(diskBlocked(htmlDisk)?htmlDisk:zanDisk);
    const missing = zanDisk?.ok === false && zanDisk.missing === true;
    if (!htmlDisk?.ok || !htmlDisk.digest || (!missing && (!zanDisk?.ok || !zanDisk.digest))) {
      return global.showToast?.("读取设计器伴生文件失败，未更改当前画布");
    }
    const stale = (path, disk) => state.tabs.some(tab => pathKey(tab.path) === pathKey(path) &&
      (!disk.ok || tab.savedContent !== disk.content));
    if (unsettled() || stale(htmlPath, htmlDisk) || stale(zanPath, zanDisk)) {
      return global.showToast?.("文件已变化，请核对编辑器和磁盘内容后重新导入");
    }
    const ok = global.ZanDesigner.importFromSource(htmlDisk.content, htmlPath, {
      root, paths:{htmlPath, zanPath}, className:view.className, htmlDigest:htmlDisk.digest, zanDigest:missing ? "missing" : zanDisk.digest
    });
    if (!ok) return global.showToast?.("未找到可解析的 HTML 视图，已保留原画布");
    if (typeof global.switchMainMode === "function") global.switchMainMode("designer");
    else if (btnModeDesigner) btnModeDesigner.click();
    if (ok && targetName && typeof global.ZanDesigner.focusNodeByEventOrId === "function") {
      const hit = global.ZanDesigner.focusNodeByEventOrId(targetName);
      if (hit && hit.ok) {
        if (typeof global.showToast === "function") {
          global.showToast("✓ 已在设计器中定位控件 #" + hit.id + " (" + targetName + ")");
        }
        return;
      }
    }
    if (typeof global.showToast === "function") {
      const displayName = String(htmlPath || active.name).split(/[\\/]/).pop();
      global.showToast("已导入 " + displayName + " 到窗口设计器");
    }
  }

  async function switchCompanionViewFile() {
    const active = getActiveTab();
    if (!active || !active.path) return false;
    const activeModel = state.modelsByKey[pathKey(active.path)];
    const activeCode = (activeModel && !activeModel.isDisposed()) ? activeModel.getValue() : (active.content || "");
    let targetPath = "";
    if (/\.zan$/i.test(active.path)) {
      targetPath = resolveHtmlViewCompanionPath(active.path, activeCode);
    } else if (/\.html?$/i.test(active.path)) {
      targetPath = active.path.replace(/\.html?$/i, ".zan");
    } else {
      if (typeof global.showToast === "function") global.showToast("当前文件不是 .zan 或 .html 视图文件");
      return false;
    }
    if (!targetPath || targetPath === active.path) return false;
    try {
      const check = await rpcInvoke("wb_read_file", { path: targetPath });
      if (diskBlocked(check)) {showDiskWarning(check);return false;}
      if (!check || check.ok === false) {
        if (typeof global.showToast === "function") {
          global.showToast("未找到伴生文件: " + targetPath);
        }
        return false;
      }
      await openFile(targetPath, 1, 1);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function workflowEdit(step, current, linkedDocument=false) {
    if (!await openFile(step.path) || !current()) throw Error('无法打开目标文件');
    const tab=getActiveTab(), model=state.editor?.getModel();
    if (switchingWorkspace || !tab || !model || tab.readOnly || tab.path!==step.path || findTabByModel(model)!==tab) throw Error('目标文件已改变或只读');
    const version=model.getVersionId();
    if (linkedDocument) {
      markdown.revealSource();
      const adjust=text=>text.replace(/\r?\n/g,model.getEOL());
      step={...step,find:adjust(step.find),text:adjust(step.text)};
    }
    const change=step.op==='replace' ? global.ZanWorkflow.uniqueChange(model.getValue(),step.find,step.text) : null;
    const start=change && model.getPositionAt(change.at), end=change && model.getPositionAt(change.end);
    const preview=change ? `第 ${start.lineNumber} 行，唯一匹配\n− ${step.find}\n+ ${step.text}` : '格式化整个文件';
    if (!global.confirm(`${tab.path}\n${preview}\n\n只修改编辑器内容，可用 Ctrl+Z 撤销。继续吗？`)) throw Error('已取消修改');
    if (!current() || tab!==getActiveTab() || model!==state.editor.getModel() || version!==model.getVersionId()) throw Error('文件已变化，请重新确认');
    if (!change) {
      if (!await formatActiveFile()) throw Error('当前文件不支持格式化');
      return '已执行格式化';
    }
    const range=state.monaco.Range.fromPositions(start,end);
    state.editor.pushUndoStop();
    if (!state.editor.executeEdits('local-workflow',[{range,text:change.text}])) throw Error('编辑器拒绝替换');
    state.editor.pushUndoStop();
    state.editor.revealLineInCenter(start.lineNumber);
    return `已替换第 ${start.lineNumber} 行，尚未保存`;
  }

  global.ZanEditor = {
    pauseCurrent,
    breakpointSuggestion,
    revealPause() {
      switchBottomTab('debug');
      if (pauseCurrent(state.dapStatus)) el('debugFramesList').querySelector('.debug-frame-item.active')?.click();
    },
    workflowEdit,
    findChanges:()=>changes?.find(),
    workspaceRoot:()=>state.workspaceRoot,
    recheckPackages:()=>queueProjectCheck(0),
    refreshTaskDocument:()=>checkTabExternalChange(state.tabs.find(t=>!t.dirty && /^tasks\.md$/i.test(t.path)),true),
    isWorkspaceFile:path=>state.quickOpenFiles.some(f=>f.path===path),
    isFileUnsettled,
    httpBuffers:()=>new Map(state.tabs.filter(t=>t.dirty).map(t=>[t.path,state.modelsByKey[pathKey(t.path)]?.getValue() ?? t.content])),
    hasDirtyFiles:()=>state.tabs.some(pendingSave),
    hasPendingEdits,
    requestExit(approve,message) {
      if (resolvingDisk()) return global.showToast?.('正在处理保存记录，请稍后再退出');
      if (global.ZanDesigner?.isSaving?.()) return global.showToast?.("正在保存设计文件，请完成后再退出");
      const drafts=recovery;
      if (tabActions) tabActions.requestClose(state.tabs,{approve,message,retire:drafts && (async()=>{
        for (const tab of state.tabs) drafts.clear(tab);
        if (!await drafts.settle()) {
          if (recovery===drafts) for (const tab of state.tabs) if (tab.dirty) drafts.edited(tab);
          throw Error('未退出');
        }
      })});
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
    isFileDirty: (path,directory=false)=>state.tabs.some(tab=>pendingSave(tab) &&
      (directory ? pathKey(tab.path).startsWith(pathKey(path)+'/') : pathKey(tab.path)===pathKey(path))),
    checkExternalChanges,
    refreshWorkspaceSymbolIndex, refreshPackages,
    refreshTreeDiagnostics, visitTreeProblem,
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
