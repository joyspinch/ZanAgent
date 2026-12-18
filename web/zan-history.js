// Navigation is scoped to one workspace. Decorations track edits without retaining
// closed Monaco models or saving source snippets to local storage.
(function(global){
  function create({key,editor,active,open,changed}) {
    const back=[],forward=[];
    let lastEdit=null, revision=0;
    const all=()=>lastEdit ? [...back,...forward,lastEdit] : [...back,...forward];
    const notify=()=>{revision++;changed(back.length,forward.length,!!lastEdit);};
    function current() {
      const tab=active(), s=editor()?.getSelection();
      return tab && s ? {path:tab.path,line:s.positionLineNumber,column:s.positionColumn,
        start:s.selectionStartLineNumber,col:s.selectionStartColumn} : null;
    }
    function attach(p,model) {
      const m=global.monaco;
      const s=new m.Selection(p.start,p.col,p.line,p.column);
      p.reverse=p.start>p.line || (p.start===p.line && p.col>p.column);
      [p.id]=model.deltaDecorations([],[{range:s,options:{stickiness:m.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges}}]);
      p.model=model;
    }
    function resolve(p) {
      if (!p?.model) return p;
      const range=p.model.getDecorationRange(p.id);
      if (!range) return null;
      const a=range.getStartPosition(), b=range.getEndPosition();
      const [start,end]=p.reverse ? [b,a] : [a,b];
      p.line=end.lineNumber;p.column=end.column;p.start=start.lineNumber;p.col=start.column;
      return p;
    }
    function release(p) {
      if (!p?.model) return;
      if (!p.model.isDisposed()) p.model.deltaDecorations([p.id],[]);
      delete p.model;delete p.id;
    }
    function same(a,b) {
      return a===b || (!!a && !!b && key(a.path)===key(b.path) && a.line===b.line && a.column===b.column && a.start===b.start && a.col===b.col);
    }
    function push(stack,p) {
      if (!p) return;
      if (same(resolve(stack.at(-1)),p)) return release(p);
      stack.push(p);
      if (stack.length>100) release(stack.shift());
    }
    function capture() {
      const p=current();
      if (p) attach(p,editor().getModel());
      return p;
    }
    function commit(p) {
      if (!p || same(resolve(p),current())) return release(p);
      push(back,p);forward.splice(0).forEach(release);notify();
    }
    function edited(path,model,changes) {
      if (!changes.length) return;
      const first=changes.reduce((a,b)=>a.rangeOffset<b.rangeOffset?a:b);
      const pos=model.getPositionAt(first.rangeOffset+first.text.length);
      release(lastEdit);
      lastEdit={path,line:pos.lineNumber,column:pos.column,start:pos.lineNumber,col:pos.column};
      attach(lastEdit,model);notify();
    }
    function removeIf(test) {
      for (const stack of [back,forward]) {
        for (let i=stack.length-1;i>=0;i--) if (test(stack[i])) release(stack.splice(i,1)[0]);
      }
      if (lastEdit && test(lastEdit)) {release(lastEdit);lastEdit=null;}
      notify();
    }
    function detach(model) {
      for (const p of all()) if (p.model===model && resolve(p)) {
        p.text=model.getLineContent(p.line);
        p.head=model.getLineContent(p.start);
        release(p);
      }
      removeIf(p=>p.model===model);
    }
    // On reopening a changed file accept only a uniquely identifiable line.
    function locate(p,lines) {
      if (p.text===lines[p.line-1] && p.head===lines[p.start-1]) return true;
      if (!p.text?.trim()) return false;
      const i=lines.indexOf(p.text),delta=i+1-p.line;
      if (i<0 || i!==lines.lastIndexOf(p.text) || lines[p.start-1+delta]!==p.head) return false;
      p.line+=delta;p.start+=delta;
      return true;
    }
    function bind(path,model) {
      let lines;
      removeIf(p=>{
        if (p.model || key(p.path)!==key(path)) return false;
        if (!locate(p,lines ||= model.getLinesContent())) return true;
        attach(p,model);delete p.text;delete p.head;
        return false;
      });
    }
    function entries() {
      const list=[];
      function add(point,kind) {
        const p=resolve(point);if (!p) return;
        const text=p.model ? p.model.getLineContent(p.line) : p.text;
        list.push({point,kind,path:p.path,line:p.line,column:p.column,text:text.trim()});
      }
      if (lastEdit) add(lastEdit,'edit');
      for (const p of back.slice().reverse()) add(p,'back');
      for (const p of forward.slice().reverse()) add(p,'forward');
      return list;
    }
    // Jumping several steps moves intermediate entries to the opposite stack
    // without opening intermediate files. A stale read cannot steal focus.
    async function go(kind,selected) {
      const edit=kind==='edit', source=kind==='forward'?forward:back, dest=source===back?forward:back;
      const token=++revision, origin=current();
      while (edit ? lastEdit : source.length) {
        const point=selected || (edit?lastEdit:source.at(-1));
        if (edit ? point!==lastEdit : !source.includes(point)) return false;
        const target=resolve(point);
        if (target && !same(origin,target)) {
          let previous=null;
          const ok=await open(target,tab=>{
            if (token!==revision || !same(origin,current())) return false;
            if (!target.model && !locate(target,tab.content.split(/\r\n|\r|\n/))) return false;
            previous=capture();
            return true;
          },()=>{
            // Opening a closed file may have reattached its markers.
            if (!all().includes(point) || key(active()?.path)!==key(point.path)) {release(previous);return false;}
            const ed=editor();
            const s=new global.monaco.Selection(point.start,point.col,point.line,point.column);
            ed.setSelection(s);ed.revealPositionInCenterIfOutsideViewport(s.getPosition());
            if (edit) commit(previous);
            else {
              push(dest,previous);
              while (source.at(-1)!==point) push(dest,source.pop());
              release(source.pop());notify();
            }
          });
          if (ok) return true;
          release(previous);
          if (revision!==token || !same(origin,current())) return false;
        } else if (edit && target) {editor().focus();return true;}
        if (edit) {release(lastEdit);lastEdit=null;}
        else release(source.splice(source.indexOf(point),1)[0]);
        if (selected) break;
      }
      notify();return false;
    }
    return {capture,commit,release,edited,go,entries,bind,detach,removeIf,
      rename(matches,moved){for (const p of all()) if (matches(p.path)) p.path=moved(p.path);notify();},
      reset(){removeIf(()=>true);}};
  }
  function bindMenu(history,el,focusEditor) {
    const menu=el('navigationMenu'), toggle=el('btnNavigationHistory');
    const back=el('btnNavBack'),forward=el('btnNavForward');
    const labels={back:'后退',forward:'前进',edit:'上次编辑'};
    function hide() {menu.hidden=true;toggle.setAttribute('aria-expanded','false');menu.replaceChildren();}
    function run(kind,point) {hide();focusEditor();return history.go(kind,point);}
    function show() {
      if (!menu.hidden) return hide();
      const items=history.entries();if (!items.length) return;
      let group='';
      for (const entry of items) {
        if (entry.kind!==group) {
          group=entry.kind;
          const heading=document.createElement('div');heading.className='nav-heading';
          heading.textContent=labels[group];
          if (group==='edit') {
            const hint=document.createElement('kbd');hint.textContent='Ctrl+Shift+Backspace';heading.append(hint);
          }
          menu.append(heading);
        }
        const row=document.createElement('button'), path=document.createElement('span'), code=document.createElement('code');
        row.setAttribute('role','menuitem');row.tabIndex=-1;row.dataset.kind=group;
        path.textContent=entry.path;
        const pos=document.createElement('span');pos.textContent=entry.line+':'+entry.column;
        code.textContent=entry.text;row.title=`${entry.path} (${pos.textContent})\n${entry.text}`;
        row.append(path,pos,code);row.onclick=()=>run(entry.kind,entry.point);menu.append(row);
      }
      toggle.setAttribute('aria-expanded','true');menu.hidden=false;
      const rect=back.getBoundingClientRect();
      menu.style.left=Math.max(6,Math.min(rect.left,innerWidth-menu.offsetWidth-6))+'px';
      menu.style.top=(rect.bottom+5)+'px';menu.style.maxHeight=Math.min(470,Math.max(60,innerHeight-rect.bottom-14))+'px';
      menu.scrollTop=0;menu.querySelector('button').focus({preventScroll:true});
    }
    back.onclick=()=>run('back');forward.onclick=()=>run('forward');toggle.onclick=show;
    toggle.onkeydown=e=>{if (e.key==='ArrowDown'){e.preventDefault();show();}};
    menu.onkeydown=e=>{
      const rows=[...menu.querySelectorAll('button')],i=rows.indexOf(e.target);
      if (e.key==='Escape' || e.key==='Tab') {hide();toggle.focus();}
      else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
        rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(i+(e.key==='ArrowUp'?-1:1)+rows.length)%rows.length].focus();
      } else return;
      e.preventDefault();e.stopPropagation();
    };
    for (const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
      if (!menu.hidden && !toggle.contains(e.target) && !menu.contains(e.target)) hide();
    },true);
    for (const event of ['resize','blur']) global.addEventListener(event,hide);
    return (past,future,edit)=>{
      if (!menu.hidden) hide();
      back.disabled=!past;forward.disabled=!future;toggle.disabled=!past&&!future&&!edit;
    };
  }
  global.ZanHistory={create,bindMenu};
})(window);

