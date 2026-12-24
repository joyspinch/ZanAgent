// Extracted from editor.js: Breakpoints management, DAP sync, gutter/panel UI, and line shifting
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      state, el, rpcInvoke, pathKey, outsideProject, collectBreakpointsMap,
      getActiveTab, requireProject, updateEditorDecorations, updateStatusBar,
      persistWorkspaceState, presentationChanged, openFile,
      editedDuringDebug, deferredBreakpoints, getCompileEdits,
      acceptDebugStatus, refreshBreakpointSuggestions, clearDebugContext,
      renderDebugPanel
    } = ctx;

    function breakpointSpecs(path, lines) {
      const opts = state.bpOptions[pathKey(path)] || {};
      return [...lines].sort((a, b) => a - b).filter(n => !opts[n]?.disabled)
        .map(line => ({ line, condition: opts[line]?.condition || '', logMessage: opts[line]?.logMessage || '' }));
    }

    function debugBreakpointMap() {
      return Object.fromEntries(Object.entries(collectBreakpointsMap()).filter(([path]) => !outsideProject(path))
        .map(([path, lines]) => [path, breakpointSpecs(path, lines)]));
    }

    function breakpointInfo(path, line) {
      const key = pathKey(path), st = state.dapStatus;
      const { condition = '', logMessage = '', disabled = false } = state.bpOptions[key]?.[line] || {};
      const answers = st.breakpointResults || {};
      const result = answers[Object.keys(answers).find(p => pathKey(p) === key)]?.find(r => r.line === line && r.condition === condition && (r.logMessage || '') === logMessage);
      const frame = st.paused && st.frames?.[0];
      let text = '', kind = '';
      if (disabled) { text = '已禁用'; kind = 'disabled'; }
      else if ((st.running || st.compiling) && (editedDuringDebug.has(key) || deferredBreakpoints.has(key))) text = '需重新调试';
      else if (result && !result.verified) { text = '未确认 · ' + (result.message || '调试器拒绝'); kind = 'failed'; }
      else if (frame && pathKey(frame.path) === key && frame.line === line) text = '当前暂停行';
      else if (st.running && result) text = result.live ? '调试器已确认' : '已受理';
      else if (st.running || st.compiling) text = '待确认';
      if (result?.verified && result.resolvedLine && result.resolvedLine !== line && st.running && !disabled) text += ` → 第 ${result.resolvedLine} 行`;
      return { condition, logMessage, disabled, kind: kind || (logMessage ? 'logpoint' : ''), text };
    }

    function updateBreakpoints(path, lines, confirmed = false) {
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
          rpcInvoke('wb_dap_breakpoints', { path, lines: breakpointSpecs(path, lines) }).then(async res => {
            if (!res || res.queued || res.ok === false || res.success === false || res.body?.breakpoints?.some(bp => !bp.verified)) {
              global.showToast?.('断点更改未全部确认，请查看断点列表');
            }
            acceptDebugStatus(await rpcInvoke('wb_dap_status', {}));
          });
        }
      }
      updateEditorDecorations();
      updateStatusBar();
      persistWorkspaceState();
      if (state.bottomTab === 'breakpoints') renderBreakpoints();
      refreshBreakpointSuggestions();
    }

    function toggleBreakpoint(line) {
      const tab = getActiveTab();
      if (!tab || !/\.zan$/i.test(tab.path) || !line || !requireProject(tab.path)) return;
      const lines = new Set(state.breakpointsByPath[pathKey(tab.path)]);
      if (!lines.delete(line)) lines.add(line);
      updateBreakpoints(tab.path, lines);
    }

    function renderBreakpoints() {
      const panel = el('editorBreakpointPanel');
      const files = Object.entries(collectBreakpointsMap()).sort(([a], [b]) => a.localeCompare(b));
      panel.innerHTML = files.length ? '<div class="bp-help">F9 切换断点　·　启动时“已受理”表示通过源码检查，实际暂停以调用栈为准</div>' :
        '<div class="drawer-empty">在 Zan 源码行按 F9 或单击行号左侧设置断点</div>';
      for (const [path, lines] of files) {
        const key = pathKey(path);
        const code = (state.modelsByKey[key]?.getValue() ?? global.ZanRelations.sourceOf(path))?.split(/\r?\n/);
        for (const line of lines) {
          const { condition, logMessage, disabled, kind, text } = breakpointInfo(path, line);
          const row = document.createElement('div');
          row.className = 'bp-row ' + kind;
          const save = (condition, disabled, message = logMessage) => {
            (state.bpOptions[key] ||= {})[line] = { condition, disabled, logMessage: message };
            updateBreakpoints(path, new Set(lines));
          };
          const link = document.createElement('button'), remove = document.createElement('button');
          link.textContent = `${path}:${line}　${code?.[line - 1]?.trim() || ''}`;
          link.title = link.textContent;
          link.onclick = () => openFile(path, line, 1);
          const status = document.createElement('span');
          status.className = 'bp-status';
          status.title = status.textContent = text;
          const enable = document.createElement('button');
          enable.textContent = disabled ? '启用' : '禁用';
          enable.onclick = () => save(condition, !disabled);
          const edit = document.createElement('button');
          edit.className = 'bp-edit';
          edit.textContent = condition ? '条件　' + condition : '条件…';
          edit.title = condition || '设置条件断点';
          const log = document.createElement('button');
          log.className = 'bp-log';
          log.textContent = logMessage ? '日志　' + logMessage : '日志…';
          log.title = logMessage || '命中时输出变量并自动继续，不修改源码';
          const editPoint = logging => {
            const form = document.createElement('form');
            form.className = 'bp-form';
            form.innerHTML = '<label>条件为真时中断 <input class="font-mono" maxlength="512" placeholder="例如 quantity > 2，留空取消条件"></label><button>应用</button><button type="button">取消</button>';
            const label = form.querySelector('label');
            label.firstChild.textContent = `${path}:${line}　${logging ? '输出后继续' : '条件为真时中断'} `;
            const input = form.querySelector('input');
            if (logging) {
              input.placeholder = '数量={quantity}，留空恢复普通断点';
              input.maxLength = 256;
            }
            input.value = logging ? logMessage : condition;
            input.oninput = () => input.setCustomValidity('');
            form.onsubmit = e => {
              e.preventDefault();
              const value = input.value.trim();
              if (!logging) return save(value, disabled);
              if (/[{}]/.test(value.replace(/\{[A-Za-z_]\w*\}/g, ''))) {
                input.setCustomValidity('花括号内只能填写局部变量名，例如 {quantity}');
                input.reportValidity(); return;
              }
              save(condition, disabled, value);
            };
            form.lastElementChild.onclick = renderBreakpoints;
            input.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); renderBreakpoints(); } };
            row.replaceChildren(form); input.focus(); input.select();
          };
          edit.onclick = () => editPoint(false);
          log.onclick = () => editPoint(true);
          remove.textContent = '移除';
          remove.onclick = () => updateBreakpoints(path, new Set(lines.filter(n => n !== line)));
          row.append(link, status, edit, log, enable, remove); panel.append(row);
        }
      }
    }

    function shiftBreakpointsOnModelChanges(tab, changes) {
      if (outsideProject(tab.path)) return;
      const key = pathKey(tab.path);
      const compileEdits = getCompileEdits();
      if (compileEdits && /\.zan$/i.test(tab.path)) compileEdits.add(key);
      if ((state.dapStatus.running || state.dapStatus.compiling) && /\.zan$/i.test(tab.path) && !editedDuringDebug.has(key)) {
        editedDuringDebug.add(key);
        presentationChanged();
        clearDebugContext();
        renderDebugPanel();
      }
      let lines = state.breakpointsByPath[key];
      if (!lines?.size) return;
      // Monaco reports all ranges in pre-edit coordinates. Apply bottom-up, including insertions at column one.
      for (const change of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        const { startLineNumber: start, startColumn, endLineNumber: end } = change.range;
        const delta = (change.text.match(/\n/g) || []).length - (end - start);
        if (!delta) continue;
        const next = new Set(), moved = {};
        for (const line of lines) {
          let n;
          if (line < start || (line === start && startColumn > 1)) n = line;
          else if (line >= end) n = line + delta;
          else if (line === start && change.text.length) n = start;
          else continue;
          next.add(n);
          if (state.bpOptions[key]?.[line]) moved[n] = state.bpOptions[key][line];
        }
        state.bpOptions[key] = moved;
        lines = next;
      }
      if (lines !== state.breakpointsByPath[pathKey(tab.path)]) updateBreakpoints(tab.path, lines);
      else if (state.bottomTab === 'breakpoints') renderBreakpoints();
    }

    return {
      breakpointSpecs,
      debugBreakpointMap,
      breakpointInfo,
      updateBreakpoints,
      toggleBreakpoint,
      renderBreakpoints,
      shiftBreakpointsOnModelChanges
    };
  }

  global.ZanEditorBreakpoints = { init };
})(window);
