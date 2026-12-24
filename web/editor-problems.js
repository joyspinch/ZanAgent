// Extracted from editor.js: Project diagnostics, Problems panel, Class View, and Symbols panel
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      state, el, escapeHtml, rpcInvoke, pathKey, outsideProject,
      getDiagsForPath, getActiveTab, openFile, toMonacoRange,
      switchBottomTab, flushPendingIndexEdits, getNavType
    } = ctx;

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
        const packet = await rpcInvoke('wb_project_diagnostics', { ticket });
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
          rows.push({ tab, diag });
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
            rows.push({ tab: tab || { path: group.path }, diag, group });
          }
        }
        rows.sort((a, b) => pathKey(a.tab.path).localeCompare(pathKey(b.tab.path)) ||
          a.diag.range.start.line - b.diag.range.start.line || a.diag.range.start.character - b.diag.range.start.character);
      }
      return rows;
    }

    function visibleProblems(rows = collectProblems()) {
      const currentOnly = el('problemCurrentOnly')?.checked, errorsOnly = el('problemErrorsOnly')?.checked;
      return rows.filter(({ tab, diag }) => (!currentOnly || tab === getActiveTab()) && (!errorsOnly || diag.severity === 1));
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
      global.ZanPackagePanel?.projectDiagnostics?.(box, el('problemCurrentOnly').checked ? null : entries);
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
      summary.textContent = [outside && `工程外 ${outside} 条`, rows.length > outside && `无可用位置 ${rows.length - outside} 条`,
        errors && `含 ${errors} 个错误`].filter(Boolean).join(' · ');
      summary.classList.toggle('has-errors', errors > 0);
      // Avoid building a large SDK warning list on every editor update while collapsed.
      if (box.open) box.querySelector('div').innerHTML = rows.map(d => {
        const loc = [d.file, d.line, d.col].filter(Boolean).join(':');
        const label = ['', '错误', '警告', '信息', '提示'][d.severity] || '提示';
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
      el('problemSummary').textContent = checking ? '正在检查…' : !state.lspStatus.warmed && !projectResult ? (rows.length ? `${rows.length} 条本地建议` : '本地索引') : unavailable && !rows.length ? '部分诊断尚未返回' :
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
      box.innerHTML = rows.map(({ tab, diag: d, group }, i) => {
        const line = d.range.start.line + 1, column = d.range.start.character + 1;
        const label = ['', '错误', '警告', '信息', '提示'][d.severity] || '提示';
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
      const { tab, diag } = item;
      if (getActiveTab() !== tab && !await openFile(tab.path, diag.range.start.line + 1, diag.range.start.character + 1)) return;
      const editor = state.editor, model = editor.getModel();
      if (item.group) {
        if (projectResult?.groups.get(pathKey(tab.path)) !== item.group || !model || pathKey(getActiveTab()?.path) !== pathKey(tab.path)) return;
        if (getActiveTab().content !== item.group.source) {
          queueProjectCheck();
          return;
        }
      } else if (getActiveTab() !== tab || !model || !getDiagsForPath(tab.path).includes(diag) || (diag.source === 'Zan 本地索引' ? tab.localNotes?.source : tab.sync?.text) !== model.getValue()) return;
      switchBottomTab('problems');
      selectedProblem = diag;
      const range = toMonacoRange(diag.range);
      editor.setPosition(range.getStartPosition());
      editor.revealRangeInCenterIfOutsideViewport(range);
      editor.focus();
      renderProblemsPanel();
      el('problemRows').querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
      if (!item.group && fix && diag.fix) {
        editor.pushUndoStop();
        editor.executeEdits('zan.diagnostic', [{ range: toMonacoRange(diag.fix.range), text: diag.fix.text }]);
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
    function resetClassView() {
      classRows = [];
      selectedClass = null;
      collapsedNamespaces.clear();
      const cf = el('classFilter');
      if (cf) cf.value = '';
    }
    const classKind = { class: '类', interface: '接口', struct: '结构体', field: '字段', property: '属性', method: '方法' };

    function renderClassMembers() {
      const box = el('classMembers'), entry = classRows.find(row => row.id === selectedClass);
      box.scrollTop = 0;
      if (!entry) { box.replaceChildren(); return; }
      const { type, label, members } = entry;
      const parents = type.bases.map(b => b.name + (b.args.length ? `<${b.args.join(', ')}>` : ''));
      const heading = label + (parents.length ? ' : ' + parents.join(', ') : '');
      const button = (symbol, name, kind) => {
        const location = `${symbol.path}:${symbol.line}`;
        return `<button data-path="${escapeHtml(symbol.path)}" data-line="${symbol.line}" data-col="${symbol.column}"
          title="${escapeHtml(name + ' · ' + location)}"><span class="class-kind">${kind}</span>
          <span class="class-label font-mono">${escapeHtml(name)}</span><span class="symbol-loc">${symbol === type ? escapeHtml(location) : ':' + symbol.line}</span></button>`;
      };
      box.innerHTML = button(type, heading, '定义') + members.map(({ symbol, label }) =>
        button(symbol, label, symbol.ctor ? '构造' : classKind[symbol.kind])).join('') +
        (members.length ? '' : '<div class="drawer-empty">此类型暂无已索引成员</div>');
    }

    function renderClassView(locate = false) {
      const box = el('classTypes'), filter = el('classFilter');
      if (locate) filter.value = '';
      const query = filter.value.trim();
      classRows = global.ZanRelations.browseTypes(query);
      const groups = new Map();
      let selected = classRows.findIndex(r => r.id === selectedClass);
      if (locate || selected < 0) {
        const navType = getNavType();
        const active = classRows.findIndex(r => r.type === navType?.type);
        selected = Math.max(0, active);
      }
      selectedClass = classRows[selected]?.id;
      if (locate && selectedClass) collapsedNamespaces.delete(classRows[selected].type.namespace);
      classRows.forEach(({ type, label }, i) => {
        if (!groups.has(type.namespace)) groups.set(type.namespace, []);
        groups.get(type.namespace).push(`<button data-type="${i}" aria-pressed="${i === selected}" title="${escapeHtml(type.path)}:${type.line} · 双击转到定义">
          <span class="class-kind">${classKind[type.kind]}</span><span class="class-label font-mono">${escapeHtml(label)}</span>
          <span class="symbol-loc">${escapeHtml(type.path.split('/').pop())}</span></button>`);
      });
      el('classCount').textContent = (state.indexing ? '索引中 · ' : '') + `${groups.size} 个命名空间 · ${classRows.length} 个类型`;
      const focused = box.contains(document.activeElement);
      const memberFocus = el('classMembers').contains(document.activeElement) ? document.activeElement.dataset.line : null;
      box.innerHTML = [...groups].map(([ns, rows]) => `<details data-namespace="${escapeHtml(ns)}" ${query || !collapsedNamespaces.has(ns) ? 'open' : ''}>
        <summary>${escapeHtml(ns || '全局命名空间')} <span>${rows.length}</span></summary>${rows.join('')}</details>`).join('') ||
        `<div class="drawer-empty">${query ? '没有匹配的类型或成员' : state.indexing ? '正在索引工程…' : '工程中暂无已索引类型'}</div>`;
      const current = box.querySelector('[aria-pressed=true]');
      if (locate || document.activeElement === filter) current?.scrollIntoView({ block: 'nearest' });
      if (focused) current?.focus({ preventScroll: true });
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
      types.addEventListener('toggle', e => {
        if (!e.target.isConnected || filter.value.trim()) return;
        const ns = e.target.dataset.namespace;
        if (e.target.open) collapsedNamespaces.delete(ns); else collapsedNamespaces.add(ns);
      }, true);
      types.onclick = e => {
        const button = e.target.closest('button');
        if (!button) return;
        types.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-pressed', 'true');
        selectedClass = classRows[button.dataset.type].id;
        renderClassMembers();
      };
      types.ondblclick = e => { if (e.target.closest('button')) members.querySelector('button')?.click(); };
      members.onclick = e => {
        const row = e.target.closest('button')?.dataset;
        if (row) openFile(row.path, Number(row.line), Number(row.col));
      };
      el('editorSymbolsPanel').onkeydown = e => {
        if (!classMode || e.isComposing) return;
        const target = e.target, list = members.contains(target) ? members : types;
        const selected = types.querySelector('[aria-pressed=true]');
        if (e.key === 'Escape') state.editor.focus();
        else if (target === filter && e.key === 'Enter') {
          const entry = classRows.find(r => r.id === selectedClass);
          const isMember = entry && !entry.search.includes(filter.value.trim().toLowerCase());
          members.querySelectorAll('button')[isMember ? 1 : 0]?.click();
        } else if (target.matches('summary')) return;
        else if (target.matches('[data-type]') && e.key === 'Enter') {
          target.click();
          members.querySelector('button')?.click();
        } else if (target !== filter && list === types && e.key === 'ArrowRight') members.querySelector('button')?.focus();
        else if (list === members && e.key === 'ArrowLeft') selected?.focus();
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const rows = [...list.querySelectorAll('button')].filter(b => b.getClientRects().length);
          const i = rows.indexOf(target), next = i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1);
          const row = rows[Math.max(0, Math.min(rows.length - 1, next))];
          row?.focus();
          if (list === types) row?.click();
        } else return;
        e.preventDefault();
      };
    }

    function renderSymbolsPanel() {
      if (state.bottomTab !== 'symbols' || state.bottomCollapsed) return;
      const box = el('editorSymbolsList'), tab = getActiveTab();
      el('symbolProject').setAttribute('aria-pressed', classMode);
      el('symbolFile').setAttribute('aria-pressed', !classMode);
      box.hidden = classMode;
      for (const id of ['classFilter', 'classCount', 'classLocate', 'classView']) el(id).hidden = !classMode;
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
      if (tab?.symbolText === tab?.content && tab?.symbols?.length) walk(tab.symbols, 0);
      else if (tab) for (const { type, members } of global.ZanRelations.outline(tab.path)?.types || []) {
        flat.push({ name: type.name, detail: type.namespace, kind: ({ class: 5, struct: 23, interface: 11 })[type.kind], depth: 0, line: type.line, col: type.column });
        for (const m of members) flat.push({
          name: global.ZanRelations.memberLabel(m), detail: '',
          kind: m.ctor ? 9 : ({ method: 6, field: 8, property: 7 })[m.kind], depth: 1, line: m.line, col: m.column
        });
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

    return {
      getProjectResult: () => projectResult,
      isClassMode: () => classMode,
      resetProjectCheck,
      queueProjectCheck,
      collectProblems,
      visibleProblems,
      refreshTreeDiagnostics,
      visitTreeProblem,
      renderOtherDiagnostics,
      renderProblemsPanel,
      visitProblem,
      navigateProblem,
      renderClassMembers,
      resetClassView,
      renderClassView,
      showClassView,
      bindClassView,
      renderSymbolsPanel,
      symbolKindTag
    };
  }

  global.ZanEditorProblems = { init };
})(window);
