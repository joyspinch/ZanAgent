// Optional soak fixture only. Load synchronously before measure.js and sample
// from checkpoint 0 onward. No polling or independent reporting here.
(() => {
  'use strict';
  const fixture = document.currentScript?.dataset.fixture;
  if (!window.chrome?.webview || !/^zan-project-check-[a-f0-9]{32}$/.test(fixture)) return;
  if (window.ZanSoakDiagnostics) return;
  const minimapOff = document.currentScript.dataset.minimapOff === '1';
  const followOff = document.currentScript.dataset.followOff === '1';
  const previewLayout = document.currentScript.dataset.previewLayout;

  const counts = {
    mdCreated:0, mdTerminated:0, mdErrors:0, mdCreateFailed:0,
    otherCreated:0, otherTerminated:0, otherErrors:0, otherCreateFailed:0,
    blobCreated:0, blobRevoked:0
  };
  const kinds = new WeakMap();
  let workerHooks = 0, blobHooks = 0;

  function workerError() {
    const kind = kinds.get(this);
    if (kind) counts[kind + 'Errors']++;
  }

  // Keep native instances, subclass construction, event handlers and exceptions.
  // Classify only string arguments to avoid a second caller-defined conversion.
  function observeWorkers() {
    const Worker = window.Worker;
    const proto = Worker?.prototype;
    if (typeof proto?.terminate !== 'function' || typeof proto.addEventListener !== 'function') return;
    const add = proto.addEventListener, remove = proto.removeEventListener;
    const terminate = proto.terminate;
    const observed = new Proxy(Worker, {
      construct(target, args, newTarget) {
        const kind = typeof args[0] === 'string' &&
          /(?:^|\/)zan-markdown-worker\.js(?:[?#]|$)/.test(args[0]) ? 'md' : 'other';
        let worker;
        try {
          worker = Reflect.construct(target, args, newTarget);
        } catch (error) {
          counts[kind + 'CreateFailed']++;
          throw error;
        }
        counts[kind + 'Created']++;
        kinds.set(worker, kind);
        try {
          add.call(worker, 'error', workerError);
          add.call(worker, 'messageerror', workerError);
        } catch { workerHooks = 0; }
        return worker;
      }
    });
    proto.terminate = new Proxy(terminate, {
      apply(target, worker, args) {
        const result = Reflect.apply(target, worker, args);
        const kind = kinds.get(worker);
        if (kind) {
          // Count the first successful request, not actual thread exits.
          kinds.delete(worker);
          counts[kind + 'Terminated']++;
          try {
            remove.call(worker, 'error', workerError);
            remove.call(worker, 'messageerror', workerError);
          } catch { workerHooks = 0; }
        }
        return result;
      }
    });
    try {
      window.Worker = observed;
      workerHooks = 1;
    } catch {
      proto.terminate = terminate;
    }
  }

  // Count successful API calls only. Repeated revokes can skew the balance.
  function observeBlobs() {
    const api = window.URL;
    if (typeof api?.createObjectURL !== 'function' || typeof api.revokeObjectURL !== 'function') return;
    function observe(fn, counter) {
      return new Proxy(fn, {
        apply(target, receiver, args) {
          const result = Reflect.apply(target, receiver, args);
          counts[counter]++;
          return result;
        }
      });
    }
    const create = api.createObjectURL;
    api.createObjectURL = observe(create, 'blobCreated');
    try {
      api.revokeObjectURL = observe(api.revokeObjectURL, 'blobRevoked');
      blobHooks = 1;
    } catch {
      api.createObjectURL = create;
    }
  }

  try { observeWorkers(); } catch { /* Unsupported or read-only API. */ }
  try { observeBlobs(); } catch { /* Unsupported or read-only API. */ }

  // Per-round counters exclude the report/ack handshake. Carry outstanding
  // calls across boundaries, but never retain arguments, results or endpoints.
  let rpc, pending = 0, flying = 0, searches = 0, invokeHook, fetchHook;
  function beginRound(start) {
    sampleNextRow = typeof WeakRef === 'function';
    rpc = {
      start, rpcCount:0, rpcMaxPending:pending, rpcHttpCount:0, rpcHttpMaxInFlight:flying,
      rpcReadCount:0, rpcStatCount:0, rpcLspCount:0, rpcWindowCount:0, rpcOtherCount:0,
      rpcSearchCount:0, rpcSearchSent:0, searchEnqueueMs:-1, searchSendMs:-1,
      searchHeadersMs:-1, searchReturnMs:-1
    };
  }
  const elapsed = r => Math.round((performance.now() - r.start) * 10) / 10;
  function observeCall(fn, receiver, args, done) {
    // Forward both outcomes, including synchronous failures and unhandled rejections.
    try {
      return Reflect.apply(fn, receiver, args).then(
        value => { done(); return value; },
        error => { done(); throw error; });
    } catch (error) { done(); throw error; }
  }
  function observeRpc() {
    const bridge = window.zan;
    if (invokeHook || typeof bridge?.invoke !== 'function' || typeof window.fetch !== 'function') return;
    invokeHook = new Proxy(bridge.invoke, {
      apply(fn, receiver, args) {
        const r = rpc, method = args[0], search = method === 'wb_search_text';
        pending++;
        if (search) searches++;
        if (r) {
          r.rpcCount++;
          r.rpcMaxPending = Math.max(r.rpcMaxPending, pending);
          if (search) {
            r.rpcSearchCount++;
            // A second outstanding search would make fetch attribution ambiguous.
            if (searches === 1) r.searchEnqueueMs = elapsed(r);
          } else if (method === 'wb_read_file') r.rpcReadCount++;
          else if (method === 'wb_stat_file') r.rpcStatCount++;
          else if (method === '__get_window_state') r.rpcWindowCount++;
          else if (typeof method === 'string' && method.startsWith('wb_lsp_')) r.rpcLspCount++;
          else r.rpcOtherCount++;
        }
        return observeCall(fn, receiver, args, () => {
          pending--;
          if (search) {
            searches--;
            if (r) r.searchReturnMs = elapsed(r);
          }
        });
      }
    });
    fetchHook = new Proxy(window.fetch, {
      apply(fn, receiver, args) {
        if (typeof args[0] !== 'string' || !args[0].endsWith('/api/rpc') || args[1]?.method !== 'POST')
          return Reflect.apply(fn, receiver, args);
        const r = rpc;
        // Match only the fixed method prefix emitted by zan-bridge.js. No
        // parsing of params or response bodies. fetch resolves at headers.
        const search = typeof args[1].body === 'string' && args[1].body.startsWith('{"method":"wb_search_text",');
        flying++;
        if (r) {
          r.rpcHttpCount++;
          r.rpcHttpMaxInFlight = Math.max(r.rpcHttpMaxInFlight, flying);
          if (search) {
            r.rpcSearchSent++;
            r.searchSendMs = elapsed(r);
          }
        }
        return observeCall(fn, receiver, args, () => {
          flying--;
          if (r && search) r.searchHeadersMs = elapsed(r);
        });
      }
    });
    bridge.invoke = invokeHook;
    window.fetch = fetchHook;
  }

  // Keep the first four weak samples and rotate through 32 recent slots per kind.
  function remember(samples, n, target) {
    samples[n < 4 ? n : 4 + (n - 4) % 32] = new WeakRef(target);
  }
  function survivors(samples) {
    let alive = 0, early = 0;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].deref() !== undefined) {
        alive++;
        if (i < 4) early++;
      }
    }
    return {alive, early};
  }
  // One model per 15 fixture disposals.
  const refs = [];
  let listening = false, closed = 0;
  function disposing(model) {
    const path = model.uri?.path;
    if (typeof path !== 'string' || !/(?:^|\/)notes\/doc\d+\.md$/i.test(path)) return;
    const index = closed++;
    if (index % 15) return;
    remember(refs, index / 15, model);
  }
  function observeModels() {
    if (listening || typeof WeakRef !== 'function') return;
    const editor = window.monaco?.editor;
    if (typeof editor?.onWillDisposeModel !== 'function') return;
    editor.onWillDisposeModel(disposing);
    listening = true;
  }

  // In the packaged tree only newly created row wrappers are inserted into
  // the canvas. Observe direct children only, never keep a mutation record.
  const rowRefs = [];
  let sampleNextRow = false, sampledRows = 0, sampleTree;
  function observeTree(tree) {
    const canvas = tree.querySelector('.file-tree-canvas');
    const button = document.getElementById('btnFollowFile');
    const pressed = () => button.getAttribute('aria-pressed') === 'true' ? 1 :
      button.getAttribute('aria-pressed') === 'false' ? 0 : -1;
    if (sampleTree || !canvas || !button || pressed() !== 1) throw Error('Unexpected initial file tree');
    const followInitialEnabled = pressed(), treeInitialRows = canvas.childElementCount;
    if (followOff) button.click();
    let followChanges = 0, treeRowsCreated = 0, treeRowsRemoved = 0, treeScrollEvents = 0;
    function mutations(records) {
      for (const record of records) {
        if (record.target === button) { followChanges++; continue; }
        treeRowsCreated += record.addedNodes.length;
        treeRowsRemoved += record.removedNodes.length;
        if (!sampleNextRow || !record.removedNodes.length) continue;
        const row = record.removedNodes[0].firstElementChild;
        if (!row?.classList.contains('file-tree-row')) throw Error('Unexpected tree row');
        // First removal per round, including the filter shared by both arms.
        remember(rowRefs, sampledRows++, row);
        sampleNextRow = false;
      }
    }
    const observer = new MutationObserver(mutations);
    observer.observe(canvas, {childList:true});
    observer.observe(button, {attributeFilter:['aria-pressed']});
    tree.addEventListener('scroll', () => treeScrollEvents++, {passive:true});
    sampleTree = () => {
      mutations(observer.takeRecords());
      if (!tree.isConnected || canvas.parentElement !== tree || document.getElementById('btnFollowFile') !== button)
        throw Error('File tree replaced');
      const {alive, early} = survivors(rowRefs);
      const weak = typeof WeakRef === 'function';
      return {
        followInitialEnabled, followEnabled:pressed(), followChanges,
        treeInitialRows, treeRowsCreated, treeRowsRemoved, treeMountedRows:canvas.childElementCount, treeScrollEvents,
        treeWeakSamples:weak ? rowRefs.length : -1, treeWeakAlive:weak ? alive : -1, treeWeakEarlyAlive:weak ? early : -1
      };
    };
  }

  function domNodes() {
    // Connected light DOM, including document, text and comment nodes.
    const walker = document.createTreeWalker(document);
    let n = 1;
    while (walker.nextNode()) n++;
    return n;
  }

  // Only the two layout arms subscribe. Keep scalar totals, never a history
  // of layout events, canvas elements or mutation records.
  const layout = {};
  function observePreviewLayout(ed, container) {
    const keep = previewLayout === 'keepsize';
    if ((!keep && previewLayout !== 'original') || minimapOff || followOff || window.ZanSoakPreviewReuse)
      throw Error('Unexpected preview layout arm');
    const {width, height} = ed.getLayoutInfo();
    if (width <= 5 || height <= 5) throw Error('Unexpected initial editor size');
    Object.assign(layout, {
      layoutKeepSize:Number(keep), layoutEvents:0, layoutTinyEvents:0, layoutTinyEntries:0, layoutRestores:0,
      layoutMinWidth:width, layoutMinHeight:height, canvasWidthChanges:0, canvasHeightChanges:0,
      previewChecks:0, previewMinArea:0, previewFocusBlocked:0
    });
    let tiny = false;
    ed.onDidLayoutChange(({width, height}) => {
      // Monaco's ElementSizeObserver clamps either dimension to at least 5 CSS px.
      const next = width <= 5 || height <= 5;
      layout.layoutEvents++;
      layout.layoutMinWidth = Math.min(layout.layoutMinWidth, width);
      layout.layoutMinHeight = Math.min(layout.layoutMinHeight, height);
      if (next) layout.layoutTinyEvents++;
      if (next && !tiny) layout.layoutTinyEntries++;
      if (!next && tiny) layout.layoutRestores++;
      tiny = next;
    });
    new MutationObserver(countCanvasChanges).observe(container, {
      subtree:true, attributeFilter:['width','height'], attributeOldValue:true
    });
    if (keep) {
      const style = document.createElement('style');
      style.textContent = `#editorPanes[data-view="preview"] > #monacoEditorContainer {
        display:block; position:absolute; inset:0; width:100%; height:100%;
        visibility:hidden; pointer-events:none; interactivity:inert; opacity:0;
      }`;
      document.head.append(style);
    }
  }

  function countCanvasChanges(records) {
    // Read backwards: a later write's old value is the earlier write's result.
    // Equal-value writes and non-canvas attributes do not count as resizes.
    const later = new WeakMap();
    for (let i = records.length - 1; i >= 0; i--) {
      const {target, attributeName:key, oldValue} = records[i];
      if (target.localName !== 'canvas') continue;
      const values = later.get(target) || {};
      const after = key in values ? values[key] : target.getAttribute(key);
      const size = value => value === null ? (key === 'width' ? 300 : 150) : Number(value);
      if (size(oldValue) !== size(after)) {
        if (key === 'width') layout.canvasWidthChanges++;
        else layout.canvasHeightChanges++;
      }
      values[key] = oldValue;
      later.set(target, values);
    }
  }

  function checkPreview(preview, ed, check) {
    const panes = preview.parentElement, source = ed.getContainerDomNode();
    const box = panes.getBoundingClientRect(), rect = preview.getBoundingClientRect();
    const fills = r => ['left','right','top','bottom'].every(k => Math.abs(r[k] - box[k]) <= 1);
    check(panes.dataset.view === 'preview' && rect.width > 5 && rect.height > 5 && fills(rect) &&
      rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
      preview.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)), 'preview-area');
    const style = getComputedStyle(source);
    const {width, height} = ed.getLayoutInfo();
    check(layout.layoutKeepSize ?
      style.position === 'absolute' && style.visibility === 'hidden' && style.pointerEvents === 'none' &&
      fills(source.getBoundingClientRect()) && Math.abs(width - box.width) <= 1 && Math.abs(height - box.height) <= 1 :
      style.display === 'none' && !source.getClientRects().length, 'source-layout');
    const input = source.querySelector('textarea.inputarea');
    check(input && !input.disabled, 'source-input');
    input.focus({preventScroll:true});
    check(document.activeElement === preview, 'hidden-source-focus');
    layout.previewFocusBlocked++;
    const area = Math.round(rect.width * rect.height);
    layout.previewMinArea = layout.previewChecks ? Math.min(layout.previewMinArea, area) : area;
    layout.previewChecks++;
  }

  // Checkpoint zero follows workspace and focus verification, before both warmups.
  // Only change the live main editor once. A later reset must fail, not be masked.
  let minimapInitialEnabled, minimapChanges = 0;
  function sampleCanvases() {
    const api = window.monaco.editor, option = api.EditorOption.minimap;
    const container = document.getElementById('monacoEditorContainer');
    const ed = api.getEditors().find(e => e.getContainerDomNode() === container);
    if (!container || !ed?.getModel()?.uri.path.endsWith('/src/App.zan') ||
        !window.ZanEditor.workspaceRoot().replaceAll('\\','/').endsWith('/' + fixture) ||
        (minimapOff && window.ZanSoakPreviewReuse)) throw Error('Unexpected soak editor');
    const enabled = () => ed.getOption(option).enabled;
    if (minimapInitialEnabled === undefined) {
      minimapInitialEnabled = Number(enabled());
      if (previewLayout) observePreviewLayout(ed, container);
      if (minimapOff && minimapInitialEnabled === 1) ed.updateOptions({minimap:{enabled:false}});
      ed.onDidChangeConfiguration(e => {
        if (e.hasChanged(option) && enabled() !== !minimapOff) minimapChanges++;
      });
    }
    // Connected light DOM only. Intrinsic pixel area is not allocated memory.
    const all = document.querySelectorAll('canvas');
    const mini = ed.getDomNode().querySelectorAll('.minimap > canvas');
    const pixels = nodes => {
      let area = 0;
      for (const node of nodes) area += node.width * node.height;
      return area;
    };
    return {
      minimapInitialEnabled, minimapEnabled:Number(enabled()), minimapChanges,
      minimapWidth:ed.getLayoutInfo().minimap.minimapWidth,
      canvasCount:all.length, canvasPixels:pixels(all),
      minimapCanvasCount:mini.length, minimapCanvasPixels:pixels(mini)
    };
  }
  function sample() {
    const round = rpc;
    rpc = null;
    try { observeRpc(); } catch { /* Report missing hooks below. */ }
    try { observeModels(); } catch { /* Monaco may not be ready yet. */ }
    const {alive, early} = survivors(refs);
    const result = {
      ...sampleCanvases(), ...sampleTree(), ...layout,
      rpcHooks:invokeHook && window.zan?.invoke === invokeHook && window.fetch === fetchHook ? 1 : 0,
      workerHooks, blobHooks, ...counts,
      blobBalance:counts.blobCreated - counts.blobRevoked,
      domNodes:-1, heapUsedBytes:-1, heapTotalBytes:-1,
      mdModelsClosed:listening ? closed : -1,
      weakSamples:listening ? refs.length : -1,
      weakAlive:listening ? alive : -1,
      weakEarlyAlive:listening ? early : -1
    };
    if (round) {
      const {start, ...metrics} = round;
      Object.assign(result, metrics);
    }
    if (window.ZanSoakPreviewReuse) Object.assign(result, window.ZanSoakPreviewReuse.sample());
    try {
      const memory = window.performance?.memory;
      const used = memory?.usedJSHeapSize, total = memory?.totalJSHeapSize;
      if (Number.isFinite(used)) result.heapUsedBytes = used;
      if (Number.isFinite(total)) result.heapTotalBytes = total;
    } catch { /* Non-standard Chromium API. */ }
    try { result.domNodes = domNodes(); } catch { /* DOM unavailable. */ }
    return result;
  }
  window.ZanSoakDiagnostics = Object.freeze({sample, beginRound, observeTree, checkPreview:previewLayout ? checkPreview : undefined});
})();
