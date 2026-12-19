// Optional B arm only. Leave packaged scripts and the diagnostic Worker counters intact.
(() => {
  'use strict';
  const fixture = document.currentScript?.dataset.fixture;
  if (!window.chrome?.webview || !window.ZanSoakDiagnostics ||
      !/^zan-project-check-[a-f0-9]{32}$/.test(fixture) || window.ZanSoakPreviewReuse) return;

  let root, hook, idle, active, retired = false;
  let created = 0, reused = 0, completed = 0, discarded = 0;
  const current = () => !retired && root && window.ZanEditor.workspaceRoot() === root;
  function discard(worker) {
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    discarded++;
  }
  function retire() {
    retired = true;
    if (idle) { discard(idle); idle = null; }
    // A switch normally cancels via the editor. Settle any still pending parser too.
    if (active) {
      const task = active;
      task.terminate();
      task.onerror?.();
    }
  }

  // zan-markdown.js background() assigns three handlers, posts, then calls
  // terminate() on success, cancellation, timeout or error. Give every job its
  // own handle so a stale stop can never terminate the next job.
  function handle(construct) {
    let worker, success = false, stopped = false;
    const task = {
      postMessage(data, ...rest) {
        if (stopped) throw Error('Stopped preview');
        // Task review uses the same URL, possibly with multiple batches.
        // Defer allocation until the payload identifies a preview unambiguously.
        if (!worker && current() && !rest.length && typeof data?.preview === 'string' &&
            Object.keys(data).length === 1) {
          if (active) throw Error('Concurrent preview');
          if (idle) { worker = idle; idle = null; reused++; }
          else { worker = construct(); created++; }
          active = task;
        } else {
          if (active === task) throw Error('Duplicate preview');
          worker ??= construct();
        }
        worker.onmessage = event => {
          success = active === task && current() && Array.isArray(event.data?.value) &&
            !Object.hasOwn(event.data, 'error');
          task.onmessage?.(event);
        };
        worker.onerror = worker.onmessageerror = event => {
          success = false;
          if (event.type === 'messageerror') task.onmessageerror?.(event);
          else task.onerror?.(event);
        };
        worker.postMessage(data, ...rest);
      },
      terminate() {
        if (stopped) return;
        stopped = true;
        if (!worker) return;
        if (active !== task) { worker.terminate(); return; }
        active = null;
        if (!success || !current()) { discard(worker); return; }
        completed++;
        idle = worker;
        // No per-document handler survives checkout. Unexpected idle events
        // invalidate the parser rather than being passed to another document.
        worker.onmessage = worker.onerror = worker.onmessageerror = invalidateIdle;
      }
    };
    return task;
  }
  function invalidateIdle() {
    if (idle === this) { idle = null; discard(this); }
  }

  function install() {
    // Called at checkpoint zero, after the fixture's workspace verification.
    const editor = window.ZanEditor;
    root = editor.workspaceRoot();
    if (!root?.replaceAll('\\','/').endsWith('/' + fixture)) throw Error('Unexpected preview workspace');
    const Worker = window.Worker; // Already instrumented for actual create/terminate calls.
    hook = new Proxy(Worker, {
      construct(target, args, newTarget) {
        const construct = () => Reflect.construct(target, args, newTarget);
        if (newTarget !== hook || args.length !== 1 || args[0] !== 'zan-markdown-worker.js') return construct();
        if (!current()) { retire(); return construct(); }
        if (!/^notes\/doc\d+\.md$/.test(editor.getActivePath()) ||
            !document.getElementById('mdPreview')?.hasAttribute('aria-busy')) return construct();
        return handle(construct);
      }
    });
    window.Worker = hook;
    // Both the public switch API and native notifications can change the root.
    editor.onWorkspaceChanged = new Proxy(editor.onWorkspaceChanged, {
      apply(fn, receiver, args) {
        try { return Reflect.apply(fn, receiver, args); }
        finally { if (!current()) retire(); }
      }
    });
    window.zan.on('workspace_changed', () => { if (!current()) retire(); });
    window.addEventListener('pagehide', retire, {once:true});
    document.getElementById('btnClose').addEventListener('click', retire, {capture:true, once:true});
  }
  function sample() {
    if (!hook) install();
    if (!current()) retire();
    return {
      reuseHook: !retired && window.Worker === hook ? 1 : 0,
      reuseCreated:created, reuseHits:reused, reuseCompleted:completed, reuseDiscarded:discarded,
      reuseActive:active ? 1 : 0, reuseIdle:idle ? 1 : 0
    };
  }
  window.ZanSoakPreviewReuse = Object.freeze({sample});
})();
