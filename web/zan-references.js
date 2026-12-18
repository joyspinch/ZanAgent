// Presentation of a single pinned Find All References query. Text search has its own result set.
(function (global) {
  'use strict';

  function rowsFor(hits, sourceOf) {
    const files = new Map(), rows = [];
    for (const {path, range, text, access, usage} of hits) {
      const file = path.toLowerCase(), line = range.startLineNumber, column = range.startColumn;
      if (!files.has(file)) files.set(file, sourceOf(path)?.split(/\r?\n/));
      const code = files.get(file)?.[line-1] || '';
      const start = column-1, end = range.endColumn-1;
      const before = (start > 80 ? '…' : '') + code.slice(Math.max(0,start-80),start).trimStart();
      const match = code.slice(start,end);
      const after = code.slice(end,end+140).trimEnd() + (code.length > end+140 ? '…' : '');
      rows.push({path, file, line, column, text, access, usage, before, match, after,
        key:`${file}:${line}:${column}`, search:`${file} ${text} ${code}${access==='readWrite' ? ' 读取 写入' : ''}`.toLowerCase()});
    }
    return rows.sort((a,b)=>a.file.localeCompare(b.file) || a.line-b.line || a.column-b.column);
  }

  function create({el, escapeHtml:esc, jump, refresh, focusEditor}) {
    const box = el('editorReferenceResults'), target = el('referenceTarget'), filter = el('referenceFilter');
    const access = el('referenceAccess');
    const fold = el('referenceFold'), prev = el('referencePrev'), next = el('referenceNext');
    let rows = [], visible = [], selected = null, empty = '', definition = null, pendingCount=0, pendingLabel='';
    const collapsed = new Set();
    const fieldOptions = [...access.options], fieldTitle = access.title, fieldLabel = access.getAttribute('aria-label');
    function updateUsageFilter() {
      const selectedMode = access.value;
      const counts = {direct:0, callback:0, lambda:0};
      for (const row of rows) if (row.usage && row.usage!=='ambiguous') counts[row.usage]++;
      const methods = counts.callback + counts.lambda > 0;
      if (methods) {
        const choices = [new Option('全部引用',''), new Option(`直接调用 (${counts.direct})`,'direct'),
          new Option(`事件与委托 (${counts.callback + counts.lambda})`,'callback')];
        if (counts.lambda) choices.push(new Option(`Lambda 内调用 (${counts.lambda})`,'lambda'));
        access.replaceChildren(...choices);
        access.title = '事件与委托包含 Lambda 内调用。尚未分类的位置仅在全部引用中显示';
        access.setAttribute('aria-label','按方法用法筛选引用');
      } else {
        access.replaceChildren(...fieldOptions);
        access.title = fieldTitle;
        access.setAttribute('aria-label',fieldLabel);
      }
      access.hidden = !methods && !rows.some(row=>row.access);
      access.value = !access.hidden && [...access.options].some(o=>o.value===selectedMode) ? selectedMode : '';
    }

    function render() {
      const query = filter.value.trim().toLowerCase();
      const mode=access.value, filtered=!!(query || mode);
      visible = filtered ? rows.filter(r=>(!mode || r.access===mode || r.usage===mode ||
        (mode==='callback' && r.usage==='lambda') || (r.access==='readWrite' && (mode==='read' || mode==='write'))) &&
        (!query || r.search.includes(query))) : rows;
      const groups = new Map();
      visible.forEach((r,i)=>{
        if (!groups.has(r.file)) groups.set(r.file,[]);
        groups.get(r.file).push(`<button class="search-hit-item" data-index="${i}" data-path="${esc(r.path)}" data-line="${r.line}" data-col="${r.column}"
          aria-current="${r.key===selected}" title="${esc(`${r.path}:${r.line}:${r.column}  ${r.text}\n${r.before}${r.match}${r.after}`)}">
          <span class="ref-loc">${r.line}:${r.column}</span><span class="ref-caller">${esc(r.text)}</span>
          <code>${esc(r.before)}<mark>${esc(r.match)}</mark>${esc(r.after)}</code></button>`);
      });
      const confirmed=rows.length-pendingCount;
      el('referenceCount').textContent = pendingCount ? (confirmed ? `${confirmed}+?` : '?') : confirmed;
      el('referenceSummary').textContent = empty ? '' : pendingCount ?
        `${filtered ? '筛选后 '+visible.length+' 项 · ' : ''}${confirmed ? confirmed+' 处已确认引用 · ' : ''}${pendingCount} ${pendingLabel}` :
        `${filtered ? visible.length+' / ' : ''}${rows.length} 处引用 · ${groups.size} 个文件`;
      prev.disabled = next.disabled = fold.disabled = !visible.length;
      let html = '', index = 0;
      for (const [file,items] of groups) {
        html += `<details data-file="${esc(file)}" ${collapsed.has(file) && !filtered ? '' : 'open'}>` +
          `<summary><span>${esc(visible[index].path)}</span><small>${items.length}</small></summary>${items.join('')}</details>`;
        index += items.length;
      }
      box.innerHTML = html || `<div class="drawer-empty">${esc(empty || (rows.length ? '没有符合筛选条件的引用' : '未找到引用'))}</div>`;
      updateFold();
    }

    function updateFold() {
      fold.textContent = box.querySelector('details[open]') || !visible.length ? '折叠' : '展开';
    }
    function rememberOpen(group, open) {
      if (open) collapsed.delete(group.dataset.file);
      else collapsed.add(group.dataset.file);
    }
    function select(index) {
      const row = visible[index];
      if (!row) return;
      selected = row.key;
      box.querySelector('[aria-current="true"]')?.setAttribute('aria-current','false');
      const button = box.querySelector(`[data-index="${index}"]`);
      button.closest('details').open = true;
      button.setAttribute('aria-current','true');
      button.scrollIntoView({block:'nearest'});
      jump(row);
    }
    function step(delta) {
      if (!visible.length) return;
      const i = visible.findIndex(r=>r.key===selected);
      select(i<0 ? (delta>0 ? 0 : visible.length-1) : (i+delta+visible.length)%visible.length);
    }
    prev.onclick = ()=>step(-1);
    next.onclick = ()=>step(1);
    target.onclick = ()=>definition && jump(definition);
    el('referenceRefresh').onclick = refresh;
    fold.onclick = ()=>{
      const open = !box.querySelector('details[open]');
      for (const group of box.children) group.open=open;
    };
    access.onchange = filter.oninput = ()=>{render(); box.scrollTop=0;};
    box.onclick = event=>{
      const button = event.target.closest('[data-index]');
      if (button) select(+button.dataset.index);
    };
    box.addEventListener('toggle',event=>{
      const group = event.target;
      if (group.tagName!=='DETAILS' || !box.contains(group)) return;
      if (!filter.value && !access.value) rememberOpen(group,group.open);
      updateFold();
    },true);
    el('editorReferencePanel').onkeydown = e=>{
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key==='Escape') {
        if (filter.value || access.value) {filter.value=access.value='';render();}
        else focusEditor();
      } else if (e.target===filter && e.key==='Enter') select(0);
      else if (e.target!==access && ['ArrowDown','ArrowUp'].includes(e.key)) {
        const items = [...box.querySelectorAll('summary, details[open] button')];
        const i = items.indexOf(e.target);
        items[i<0 ? (e.key==='ArrowDown' ? 0 : items.length-1) : i+(e.key==='ArrowDown'?1:-1)]?.focus();
      } else return;
      e.preventDefault();
    };
    function start(label) {
      filter.value = access.value = '';
      collapsed.clear(); selected = null; box.scrollTop = 0;
      target.textContent = label || '查找所有引用';
      el('referenceRefresh').disabled = !label;
      show([],null,label ? '正在查找引用…' : '点击声明上方的引用计数，或在符号上按 Shift+F12');
    }
    function show(items, point, message='', label, pending=[], pendingText='处重载待核对') {
      if (label) target.textContent = label;
      pendingLabel=pendingText;
      pendingCount=pending.length;
      rows = pendingCount ? items.concat(pending) : items; definition = point; empty = message;
      updateUsageFilter();
      target.disabled = !point;
      target.title = point?.builtin ? `查看内建签名 · ${target.textContent}` : point ? `转到定义 · ${target.textContent}  ${point.path}:${point.line}` : target.textContent;
      render();
    }
    function containsSite(point) {
      if (point.key && point.file) return rows.some(row=>row.key===point.key && row.match===point.match && row.usage===point.usage);
      return !!definition && definition.path===point.path && definition.line===point.line &&
        definition.column===point.column && definition.name===point.name;
    }
    start();
    return {start,show,step,containsSite, snapshot:()=>({definition,visible:visible.filter(row=>row.usage!=='ambiguous'),label:target.textContent})};
  }
  global.ZanReferences = {create,rowsFor};
})(window);
