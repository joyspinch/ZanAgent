// Only loaded by -SoakMinutes or -SoakRounds. The host samples the same clean, settled state
// after every round and acknowledges it before the next edit can begin.
(async () => {
  const fixture = document.currentScript?.dataset.fixture;
  if (!window.chrome?.webview || !/^zan-project-check-[a-f0-9]{32}$/.test(fixture)) return;
  const diagnostics = document.currentScript.dataset.diagnostics === '1';
  const now = () => performance.now(), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const el = id => document.getElementById(id), app = 'src/App.zan';
  const errors = [];
  let stage = 'startup', round = 0, root, stats, timer, last, gap;
  // Do not export URLs, exception text, document contents or stack traces.
  function fault(kind, event) {
    if (errors.length < 10) errors.push({kind, stage, atMs:Math.round(now()), line:event.lineno || 0});
  }
  window.addEventListener('error', e => fault(e.target === window ? 'error' : 'resource', e), true);
  window.addEventListener('unhandledrejection', e => fault('rejection', e));
  function check(ok, reason) {
    if (!ok) { stage += '/' + reason; throw Error(stage); }
  }
  async function until(test) {
    const end = now() + 20000;
    while (!test()) {
      check(now() < end, 'timeout');
      await wait(16);
    }
  }
  function tick() {
    const t = now();
    if (t - last > gap) { gap = t - last; stats.gapStage = stage; }
    last = t;
  }
  const ms = start => Math.round((now() - start) * 10) / 10;
  const invoke = (method, params={}) => zan.invoke(method, {...params, expectedRoot:root});
  const read = path => invoke('wb_read_file', {path});
  // Only the terminal failure report carries this category. Never retry a ready write.
  let reportFailure;
  function writeFailure(reply) {
    if (reply?.ok !== false) return 'invalid-reply';
    if (reply.conflict) return 'conflict';
    if (reply.retryable) return 'retryable';
    const message = typeof reply.error === 'string' ? reply.error : '';
    if (message === '工程已切换') return 'workspace-changed';
    if (/sharing violation|共享冲突|另一个进程正在使用/i.test(message)) return 'sharing';
    if (/^保存失败:\s*.*\b(move|rename)\b/i.test(message)) return 'replace';
    if (message.startsWith('保存失败:')) return 'save';
    return 'not-ok';
  }
  async function report(status) {
    const content = JSON.stringify({native:true, round, status, stage, errors, stats, reportFailure});
    let reply;
    try { reply = await invoke('wb_write_file', {path:'timing.json', content}); }
    catch {
      reportFailure ??= 'rpc-rejected';
      check(false, 'report');
    }
    if (reply?.ok !== true) reportFailure ??= writeFailure(reply);
    check(reply?.ok === true, 'report');
  }
  async function checkpoint() {
    check(!errors.length, 'page-error');
    // Round zero subscribes before the first preview. Later samples follow
    // the normal settle delay and run outside the page's round timer.
    if (diagnostics) {
      check(typeof window.ZanSoakDiagnostics?.sample === 'function', 'diagnostics-missing');
      const sample = window.ZanSoakDiagnostics.sample();
      check(sample && Object.values(sample).every(Number.isFinite), 'diagnostics-invalid');
      stats.diagnostics = sample;
    }
    await report('ready');
    stage = 'ack';
    for (let i = 0; i < 400; i++) {
      await wait(50);
      const ack = (await read('timing.json')).content;
      if (ack === `next:${round}` || ack === `close:${round}`) {
        check(!errors.length, 'page-error');
        return ack === `close:${round}`;
      }
    }
    check(false, 'timeout');
  }
  try {
    await until(() => window.zan?.invoke);
    const info = await zan.invoke('wb_workspace_info', {});
    if (!info?.ok || !info.hasZanProj || !info.rootPath.replaceAll('\\','/').endsWith('/' + fixture)) return;
    root = info.rootPath;
    await until(() => window.ZanEditor?.getActivePath() === app && window.monaco?.editor);
    const ed = monaco.editor.getEditors().find(e => e.getModel()?.uri.path.endsWith('/' + app));
    check(ed && ZanEditor.workspaceRoot() === root, 'workspace');
    const model = ed.getModel(), original = model.getValue(), disk = await read(app);
    check(disk.ok && original === disk.content && original.length, 'source');
    const listing = await invoke('wb_list_files');
    check(listing.ok && listing.files.filter(f => /^notes\/doc\d+\.md$/.test(f.path)).length === 1500, 'count');
    el('tabNavFiles').click();
    const tree = el('projectFilesList'), input = el('fileTreeSearch'), preview = el('mdPreview');
    await until(() => !tree.hasAttribute('aria-busy') && tree.querySelector('.file-tree-row'));
    if (diagnostics) {
      stage = 'tree-diagnostics';
      window.ZanSoakDiagnostics.observeTree(tree);
      stage = 'startup';
    }
    const focused = () => ed.getDomNode().contains(document.activeElement);
    const onApp = () => ZanEditor.getActivePath() === app && ed.getModel() === model && focused();
    const marker = '// unsaved soak edit' + model.getEOL(), dirty = marker + original;
    const preserved = () => model.getValue() === dirty && ZanEditor.isFileDirty(app);
    function edit(range, text) {
      ed.pushUndoStop();
      check(ed.executeEdits('soak', [{range, text}]), 'rejected');
      ed.pushUndoStop();
    }
    function filter(value) {
      input.value = value;
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }
    ed.focus();
    check(onApp() && !ZanEditor.hasPendingEdits(), 'initial-focus');
    stats = {readyMs:Math.round(now()), documents:1500, visibility:document.visibilityState};
    await checkpoint();
    for (;;) {
      round++;
      stats = {openMs:[], previewMs:[], tabCloseMs:[], docs:[]};
      const start = last = now();
      if (diagnostics) window.ZanSoakDiagnostics.beginRound(start);
      gap = 0;
      timer = setInterval(tick, 16);
      stage = 'edit';
      check(onApp() && model.getValue() === original && ZanEditor.workspaceRoot() === root, 'baseline');
      edit(new monaco.Range(1,1,1,1), marker);
      check(preserved(), 'dirty');
      edit(model.getFullModelRange(), '');
      check(model.getValue() === '' && ZanEditor.isFileDirty(app), 'clear');
      await model.undo();
      check(onApp() && preserved(), 'undo-clear');
      stats.editMs = ms(start);

      stage = 'search';
      input.focus();
      filter('doc1500');
      const searchStart = now();
      const search = invoke('wb_search_text', {query:'Doc 1500', maxHits:20})
        .then(r => { stats.searchMs = ms(searchStart); return r; });
      const state = invoke('__get_window_state').then(r => { stats.windowMs = ms(searchStart); return r; });
      const [hits, windowState] = await Promise.all([search, state]);
      check(typeof windowState?.isMaximized === 'boolean', 'window');
      check(hits.ok && !hits.truncated && hits.hits.some(h => h.path === 'notes/doc1500.md' && h.line === 1), 'hit');
      check(tree.querySelector('[data-path="notes/doc1500.md"]') && document.activeElement === input, 'filter');
      filter('');
      check(document.activeElement === input && preserved(), 'clear-filter');

      // Coprime stride alternates distant tree positions. Every 100 rounds
      // visits all 1,500 documents without accumulating 1,500 open tabs.
      for (let i = 0; i < 15; i++) {
        const n = 1 + ((round - 1) * 15 * 499 + i * 499 + 1499) % 1500;
        const path = `notes/doc${n}.md`;
        stats.docs.push(n);
        stage = 'open';
        const open = now();
        check(await ZanEditor.openFile(path, 1, 1), 'failed');
        const doc = ed.getModel();
        check(ZanEditor.getActivePath() === path && doc.getLineContent(1) === `# Doc ${n}` && focused(), 'source');
        stats.openMs.push(ms(open));
        stage = 'preview';
        const render = now();
        document.querySelector('#mdBar [data-view="preview"]').click();
        await until(() => !preview.hidden && !preview.hasAttribute('aria-busy'));
        check(el('mdBody').querySelector('h1')?.textContent === `Doc ${n}` &&
          document.activeElement === preview && preview.getClientRects().length, 'heading-focus');
        stats.previewMs.push(ms(render));
        if (diagnostics) window.ZanSoakDiagnostics.checkPreview?.(preview, ed, check);
        check(preserved() && !ZanEditor.isFileDirty(path), 'dirty');
        stage = 'close-tab';
        const close = now();
        ZanEditor.closeTab(path);
        check(doc.isDisposed() && onApp() && preserved() && preview.hidden, 'restore');
        stats.tabCloseMs.push(ms(close));
      }
      stage = 'undo';
      const undo = now();
      await model.undo();
      check(onApp() && model.getValue() === original && !ZanEditor.hasPendingEdits(), 'clean');
      stats.undoMs = ms(undo);
      stats.workMs = ms(start);
      stage = 'settle';
      await wait(750);
      check(onApp() && model.getValue() === original && !ZanEditor.hasPendingEdits(), 'focus-text');
      check((await read(app)).content === disk.content, 'disk');
      check(ZanEditor.workspaceRoot() === root, 'root');
      stats.models = monaco.editor.getModels().length;
      stats.tabs = el('editorTabsBar').querySelectorAll('.editor-tab').length;
      stats.documentFocus = document.hasFocus();
      stats.visibility = document.visibilityState;
      tick();
      clearInterval(timer);
      stats.maxGapMs = Math.round(gap * 10) / 10;
      stats.roundMs = ms(start);
      if (await checkpoint()) break;
    }
    stage = 'shutdown';
    check(!ZanEditor.hasPendingEdits() && onApp(), 'pending');
    el('btnClose').click();
  } catch {
    clearInterval(timer);
    if (root) await report('failed');
  }
})();
