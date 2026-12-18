// The clicked tab and the active editor can be different. Keep targets by identity
// across asynchronous saves and diagnostic-driven tab redraws.
(function(global){
  function targets(tabs,tab,mode) {
    const index=tabs.indexOf(tab);
    if (index<0) return [];
    switch (mode) {
      case 'close': return [tab];
      case 'others': return tabs.filter(t=>t!==tab && !t.pinned);
      case 'right': return tabs.slice(index+1).filter(t=>!t.pinned);
      case 'unpinned': return tabs.filter(t=>!t.pinned);
      case 'all': return tabs.slice();
      default: return [];
    }
  }
  function create({bar,tabs,active,activate,save,saveGroup,dispose,redraw,copyPath,notify}) {
    const el=id=>document.getElementById(id);
    const menu=el('tabMenu'), dialog=el('tabCloseDialog'), list=el('tabCloseList');
    const saveButton=el('tabCloseSave'), discard=el('tabCloseDiscard'), cancel=el('tabCloseCancel');
    const hint=el('tabCloseHint');
    let selected, pending;
    const tabFor=node=>tabs().find(t=>t.path===node?.dataset.path);
    const rowFor=tab=>[...bar.children].find(node=>node.dataset.path===tab.path);
    function hide(restore=false) {
      menu.hidden=true;
      const row=selected && rowFor(selected);
      selected=null;
      row?.classList.remove('menu-target');
      if (restore) row?.focus({preventScroll:true});
    }
    function reset() {
      hide();pending=null;dialog.close();
      saveButton.hidden=false;
      discard.textContent='放弃更改';
      el('tabCloseTitle').textContent='关闭前保存更改？';
    }
    function finish(plan,drop=false) {
      if (pending!==plan) return;
      if (plan.draft) drop=plan.dropFiles;
      // Never discard changes made since the dialog listed the affected buffers.
      if ((plan.exit && tabs().some(t=>t.saving || (t.dirty && !plan.entries.some(e=>e.tab===t)))) ||
          plan.entries.some(({tab,path,content,dirty})=>!tabs().includes(tab) || path!==tab.path || tab.saving ||
          (tab.dirty && (!drop || !dirty || tab.content!==content)))) {
        reset();notify('标签页或内容已变化，请重新选择要关闭的文件');return;
      }
      if (plan.exit) {
        const draft=plan.exit.message(), previous=plan.draft;
        if (previous && (previous.text!==draft.text || previous.pause!==draft.pause ||
            previous.attachments.length!==draft.attachments.length || previous.attachments.some((a,i)=>a!==draft.attachments[i]))) {
          reset();notify('消息或附件已变化，请重新确认退出');return;
        }
        if (!previous && (draft.text || draft.attachments.length || draft.pause)) {
          plan.draft=draft;
          plan.dropFiles=drop;
          plan.saving=discard.disabled=cancel.disabled=false;
          el('tabCloseTitle').textContent='放弃未发送的内容并退出？';
          hint.textContent='未发送的消息和附件将丢失。取消可返回继续编辑。';
          hint.classList.remove('invalid');
          list.replaceChildren();
          for (const label of [draft.text && '消息草稿',draft.attachments.length && `附件 ${draft.attachments.length} 个`,draft.pause && '调试现场']) {
            if (label) {const li=document.createElement('li');li.textContent=label;list.append(li);}
          }
          saveButton.hidden=true;discard.textContent='放弃并退出';
          if (!dialog.open) dialog.showModal();
          cancel.focus();return;
        }
        if (plan.exit.retire) {
          const retire=plan.exit.retire;
          plan.exit.retire=null;
          plan.saving=saveButton.disabled=discard.disabled=cancel.disabled=true;
          retire().then(()=>finish(plan,drop),()=>{
            if (pending===plan) {reset();notify('未能清理本地草稿，请重新确认退出');}
          });
          return;
        }
        reset();plan.exit.approve();return;
      }
      reset();dispose(plan.entries.map(e=>e.tab));
    }
    function requestClose(group,exit=null) {
      if (pending || (!exit && !group.length)) return;
      if (group.some(t=>t.saving)) return notify('文件正在保存，请稍后再试');
      const entries=group.map(tab=>({tab,path:tab.path,content:tab.content,dirty:tab.dirty}));
      const dirty=entries.filter(e=>e.dirty);
      pending={entries,saving:false,exit};
      if (!dirty.length) return finish(pending);
      list.replaceChildren(...dirty.map(({path})=>{
        const li=document.createElement('li');li.textContent=path;return li;
      }));
      if (exit) el('tabCloseTitle').textContent='退出前保存更改？';
      hint.textContent=exit ? `以下 ${dirty.length} 个文件有未保存的修改。` :
        `将关闭 ${entries.length} 个标签页，其中 ${dirty.length} 个文件有未保存的修改。`;
      hint.classList.remove('invalid');
      saveButton.disabled=discard.disabled=cancel.disabled=false;
      dialog.showModal();cancel.focus();
    }
    cancel.onclick=reset;
    dialog.oncancel=e=>{e.preventDefault();if (!pending?.saving) reset();};
    discard.onclick=()=>{if (pending && !pending.saving) finish(pending,true);};
    saveButton.onclick=async()=>{
      const plan=pending;if (!plan || plan.saving || plan.draft) return;
      plan.saving=saveButton.disabled=discard.disabled=cancel.disabled=true;
      let path='';
      try {
        for (const entry of plan.entries) {
          if (pending!==plan) return;
          path=entry.path;
          if (!tabs().includes(entry.tab) || entry.tab.path!==path) throw Error();
          if (entry.tab.dirty && (!entry.dirty || entry.tab.content!==entry.content)) throw Error();
        }
        const dirty=plan.entries.filter(e=>e.tab.dirty);
        const batch=saveGroup?.(dirty);
        if (batch) {
          path=`这 ${dirty.length} 个文件`;
          if (!await batch) throw Error();
        } else for (const entry of dirty) {
          path=entry.path;
          if (pending!==plan || !tabs().includes(entry.tab) || entry.tab.path!==path ||
              entry.tab.content!==entry.content || !await save(entry.tab)) throw Error();
        }
        finish(plan);
      } catch {
        if (pending!==plan) return;
        hint.textContent=`未能保存 ${path}，所有标签页均已保留。请取消后检查文件和运行输出。`;
        hint.classList.add('invalid');
        cancel.disabled=false;plan.saving=false;cancel.focus();
      }
    };
    function pin(tab) {
      tab.pinned=!tab.pinned;
      const group=tabs();group.splice(group.indexOf(tab),1);
      const boundary=group.findIndex(t=>!t.pinned);
      group.splice(boundary<0?group.length:boundary,0,tab);
      redraw();rowFor(tab)?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    let menuScrollLeft=0;
    function show(row,x,y) {
      hide();const tab=tabFor(row);if (!tab || pending) return;
      selected=tab;row.classList.add('menu-target');
      menu.replaceChildren();
      const title=document.createElement('div');title.className='tree-menu-title';
      title.textContent=title.title=tab.path;menu.append(title);
      menu.setAttribute('aria-label',tab.name);
      function action(id,icon,label,run,disabled=false,key='') {
        const b=document.createElement('button');b.type='button';b.tabIndex=-1;
        b.setAttribute('role','menuitem');b.dataset.action=id;b.disabled=disabled;
        const glyph=document.createElement('span');glyph.dataset.wbIcon=icon;glyph.setAttribute('aria-hidden','true');
        const shortcut=document.createElement('span');shortcut.textContent=key;
        b.append(glyph,label,shortcut);menu.append(b);
        b.onclick=async()=>{
          if (selected!==tab || !tabs().includes(tab)) return hide();
          hide(true);
          try {await run();} catch(error) {notify(error.message);}
        };
      }
      action('pin',tab.pinned?'pinned':'pin',tab.pinned?'取消固定':'固定标签页',()=>pin(tab));
      action('reveal','target','在文件树中定位',()=>global.ZanFileTree?.reveal(tab.path));
      action('relative','copy','复制相对路径',()=>copyPath(tab.path));
      action('absolute','go-to-file','复制完整路径',()=>copyPath(tab.fullPath));
      menu.append(document.createElement('hr'));
      for (const [id,icon,label] of [['close','close','关闭'],['others','files','关闭其他未固定页'],['right','arrow-right','关闭右侧未固定页'],['unpinned','pin','关闭所有未固定页'],['all','close-all','关闭全部标签页']]) {
        action(id,icon,label,()=>requestClose(targets(tabs(),tab,id)),!targets(tabs(),tab,id).length,
          id==='close' && active()===tab?'Ctrl+W':'');
      }
      menuScrollLeft=bar.scrollLeft;
      menu.hidden=false;menu.scrollTop=0;
      menu.style.left=Math.max(6,Math.min(x,innerWidth-menu.offsetWidth-6))+'px';
      menu.style.top=Math.max(6,Math.min(y,innerHeight-menu.offsetHeight-6))+'px';
      menu.querySelector('button').focus({preventScroll:true});
    }
    bar.addEventListener('click',e=>{
      const tab=tabFor(e.target.closest('.editor-tab'));if (!tab) return;
      if (e.target.closest('.editor-tab-close')) requestClose([tab]);else activate(tab.path);
    });
    bar.addEventListener('auxclick',e=>{
      const tab=tabFor(e.target.closest('.editor-tab'));
      if (e.button===1 && tab) {e.preventDefault();requestClose([tab]);}
    });
    bar.addEventListener('contextmenu',e=>{
      const row=e.target.closest('.editor-tab');if (!row) return;
      e.preventDefault();show(row,e.clientX,e.clientY);
    });
    bar.addEventListener('keydown',e=>{
      const row=e.target.closest('.editor-tab');if (!row || e.isComposing) return;
      if (e.key==='ContextMenu' || (e.key==='F10' && e.shiftKey)) {
        const rect=row.getBoundingClientRect();show(row,rect.left,rect.bottom);
      } else if (e.target!==row) return;
      else if (['Enter',' '].includes(e.key)) activate(row.dataset.path);
      else if (['ArrowLeft','ArrowRight'].includes(e.key)) (e.key==='ArrowLeft'?row.previousElementSibling:row.nextElementSibling)?.focus();
      else return;
      e.preventDefault();e.stopPropagation();
    });
    menu.oncontextmenu=e=>e.preventDefault();
    menu.onkeydown=e=>{
      const buttons=[...menu.querySelectorAll('button:enabled')];
      if (e.key==='Escape' || e.key==='Tab') hide(true);
      else if (['ArrowUp','ArrowDown','Home','End'].includes(e.key)) {
        const n=buttons.indexOf(e.target), count=buttons.length;
        buttons[e.key==='Home'?0:e.key==='End'?count-1:(n+(e.key==='ArrowDown'?1:-1)+count)%count].focus();
      } else return;
      e.preventDefault();e.stopPropagation();
    };
    for (const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
      if (selected && !menu.contains(e.target)) hide();
    },true);
    // A tab may have scrolled into view before contextmenu, with its scroll
    // notification still queued. Only close on movement after opening.
    bar.addEventListener('scroll',()=>{if(selected && bar.scrollLeft!==menuScrollLeft) hide()});
    for (const event of ['blur','resize']) global.addEventListener(event,()=>hide());
    return {reset,requestClose,rendered(){
      if (!selected) return;
      const row=rowFor(selected);
      if (row && tabs().includes(selected)) row.classList.add('menu-target');else hide();
    }};
  }
  global.ZanTabs={create,targets};
})(window);
