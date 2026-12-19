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
  function create({bar,tabs,active,activate,save,saveGroup,dispose,redraw,inView,copyPath,notify,dialogOpen}) {
    const el=id=>document.getElementById(id);
    const menu=el('tabMenu'), dialog=el('tabCloseDialog'), list=el('tabCloseList');
    const saveButton=el('tabCloseSave'), discard=el('tabCloseDiscard'), cancel=el('tabCloseCancel');
    const hint=el('tabCloseHint');
    let selected, pending;
    const tabFor=node=>tabs().find(t=>t.path===node?.dataset.path);
    const rowFor=tab=>[...bar.children].find(node=>node.dataset.path===tab.path);
    const revealRow=row=>row?.scrollIntoView({block:'nearest',inline:'nearest',container:'nearest'});
    function focusRow(row) {
      row?.focus({preventScroll:true});
      revealRow(row);
    }
    // Walk only the current and adjacent flex lines. Tab widths vary with
    // directory hints and badges, so the same column index need not line up.
    function verticalNeighbor(row,down) {
      const step=down?'nextElementSibling':'previousElementSibling';
      const start=row.getBoundingClientRect(), x=(start.left+start.right)/2;
      let top, best, distance=Infinity;
      for (let node=row[step];node;node=node[step]) {
        const rect=node.getBoundingClientRect();
        if (rect.top===start.top) continue;
        if (top!==undefined && rect.top!==top) break;
        top=rect.top;
        const dx=Math.abs((rect.left+rect.right)/2-x);
        if (dx<distance) {best=node;distance=dx;}
      }
      return best;
    }
    function currentTarget({tab,path,fullPath,side}) {
      return tab.path===path && tab.fullPath===fullPath && tabs().includes(tab) && (!side || side.valid());
    }
    function restoreSide(side,reveal=true) {
      const focused=document.activeElement;
      if (focused!==document.body && focused!==side.row && !menu.contains(focused)) return;
      if (side.valid() && side.focus(side.row,true) && reveal) revealRow(side.row);
    }
    function hide(restore=false) {
      menu.hidden=true;
      if (!selected) return;
      const target=selected, row=target.side?.row || rowFor(target.tab);
      selected=null;
      row?.classList.remove('menu-target');
      if (target.side) menu.replaceChildren();
      if (restore && row && currentTarget(target)) {
        if (target.side) restoreSide(target.side);
        else focusRow(row);
      }
    }
    function reset() {
      const origin=pending?.origin, source=pending?.source;
      hide();pending=null;dialog.close();
      // A save or diagnostics can replace the row remembered by showModal().
      if (origin && document.activeElement===document.body && tabs().includes(origin)) focusRow(rowFor(origin));
      if (source && currentTarget(source)) restoreSide(source.side);
      saveButton.hidden=false;
      discard.textContent='放弃更改';
      el('tabCloseTitle').textContent='关闭前保存更改？';
    }
    function finish(plan,drop=false) {
      if (pending!==plan) return;
      if (plan.draft) drop=plan.dropFiles;
      // Never discard changes made since the dialog listed the affected buffers.
      if ((plan.source && !currentTarget(plan.source)) ||
          (plan.exit && tabs().some(t=>t.saving || (t.dirty && !plan.entries.some(e=>e.tab===t)))) ||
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
      reset();
      // A sidebar close leaves focus in the filtered list, not the editor.
      dispose(plan.entries.map(e=>e.tab),!plan.source);
    }
    function requestClose(group,exit=null,source=null) {
      if (pending || (!exit && !group.length) || (source && !currentTarget(source))) return;
      if (group.some(t=>t.saving)) return notify('文件正在保存，请稍后再试');
      const entries=group.map(tab=>({tab,path:tab.path,content:tab.content,dirty:tab.dirty}));
      const dirty=entries.filter(e=>e.dirty);
      pending={entries,saving:false,exit,source,origin:source?null:tabFor(document.activeElement?.closest('.editor-tab'))};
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
      let path='', detail='';
      try {
        if (plan.source && !currentTarget(plan.source)) {
          reset();notify('标签页已变化，请重新选择要关闭的文件');return;
        }
        for (const entry of plan.entries) {
          if (pending!==plan) return;
          path=entry.path;
          if (!tabs().includes(entry.tab) || entry.tab.path!==path) throw Error();
          if (entry.tab.dirty && (!entry.dirty || entry.tab.content!==entry.content)) throw Error();
        }
        const dirty=plan.entries.filter(e=>e.tab.dirty);
        const batch=saveGroup?.(dirty,message=>{detail=message;});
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
        hint.textContent=detail || `未能保存 ${path}，所有标签页均已保留。请取消后检查文件和运行输出。`;
        hint.classList.add('invalid');
        cancel.disabled=false;plan.saving=false;cancel.focus();
      }
    };
    function pin(tab,side,keyboard) {
      const current=active(), row=current && rowFor(current);
      const keep=current!==tab && row && inView?.(bar,row);
      tab.pinned=!tab.pinned;
      const group=tabs();group.splice(group.indexOf(tab),1);
      const boundary=group.findIndex(t=>!t.pinned);
      group.splice(boundary<0?group.length:boundary,0,tab);
      redraw();
      if (side) {
        const title=keep && rowFor(current);
        if (title && !inView(bar,title)) revealRow(title);
        // Keyboard users follow the reordered row. A mouse pin far down
        // the list should not drag the viewport to the pinned group.
        restoreSide(side,keyboard);
      } else focusRow(rowFor(keep?current:tab));
    }
    function show(row,x,y,side,keyboard=false) {
      const tab=side?side.tab:tabFor(row);
      if (!tab || pending || (side && (!side.valid() || dialogOpen?.()))) return;
      hide();
      const origin=document.activeElement;
      const container=side?.list || bar;
      const target={tab,path:tab.path,fullPath:tab.fullPath,side,left:container.scrollLeft,top:container.scrollTop};
      selected=target;row.classList.add('menu-target');
      menu.replaceChildren();
      const title=document.createElement('div');title.className='tree-menu-title';
      title.textContent=title.title=tab.path;menu.append(title);
      menu.setAttribute('aria-label',tab.name);
      function action(id,icon,label,run,disabled=false,key='') {
        const b=document.createElement('button');b.type='button';b.tabIndex=-1;
        b.setAttribute('role','menuitem');b.dataset.action=id;b.disabled=disabled;
        const glyph=document.createElement('span');glyph.setAttribute('aria-hidden','true');
        if (icon) glyph.dataset.wbIcon=icon;
        const shortcut=document.createElement('span');shortcut.textContent=key;
        b.append(glyph,label,shortcut);menu.append(b);
        b.onclick=async()=>{
          if (selected!==target) return;
          if (!currentTarget(target) || (side && dialogOpen?.())) return hide();
          // Pinning decides which row to reveal after reordering. Avoid
          // scrolling a partially visible background target into view first.
          hide(id!=='pin' && id!=='more-rows');
          try {await run();} catch(error) {notify(error.message);}
        };
        return b;
      }
      action('pin',tab.pinned?'pinned':'pin',tab.pinned?'取消固定':'固定标签页',()=>pin(tab,side,keyboard));
      if (!side) {
        const toggle=action('more-rows',null,'展开更多标签行',()=>{
          global.ZanLayout.setTabRows(bar.classList.contains('expanded-rows')?2:4);
          // A layout preference must not activate the right-clicked document.
          if (!origin?.isConnected || origin===document.body || origin===row) focusRow(rowFor(tab));
          else origin.focus({preventScroll:true});
        });
        toggle.setAttribute('role','menuitemcheckbox');
        toggle.setAttribute('aria-checked',String(!!bar.classList?.contains('expanded-rows')));
        toggle.title='根据窗口高度按需显示，最多四行';
      }
      action('reveal','target','在文件树中定位',()=>global.ZanFileTree?.reveal(tab.path));
      action('relative','copy','复制相对路径',()=>copyPath(tab.path));
      action('absolute','go-to-file','复制完整路径',()=>copyPath(tab.fullPath));
      menu.append(document.createElement('hr'));
      action('close','close','关闭',()=>requestClose([tab],null,side?target:null),false,active()===tab?'Ctrl+W':'');
      // The sidebar can be filtered. Group commands belong to the strip only.
      if (!side) for (const [id,icon,label] of [['others','files','关闭其他未固定页'],['right','arrow-right','关闭右侧未固定页'],['unpinned','pin','关闭所有未固定页'],['all','close-all','关闭全部标签页']]) {
        action(id,icon,label,()=>requestClose(targets(tabs(),tab,id)),!targets(tabs(),tab,id).length);
      }
      menu.hidden=false;menu.scrollTop=0;
      menu.style.left=Math.max(6,Math.min(x,innerWidth-menu.offsetWidth-6))+'px';
      menu.style.top=Math.max(6,Math.min(y,innerHeight-menu.offsetHeight-6))+'px';
      menu.querySelector('button').focus({preventScroll:true});
    }
    function bindOpenFile(list,row,tab,valid,focus) {
      const side={list,row,tab,valid,focus};
      row.oncontextmenu=e=>{
        e.preventDefault();
        show(row,e.clientX,e.clientY,side);
      };
      row.onkeydown=e=>{
        if (e.defaultPrevented || e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey ||
            !(e.key==='ContextMenu' || (e.key==='F10' && e.shiftKey))) return;
        e.preventDefault();e.stopPropagation();
        if (!valid() || pending || dialogOpen?.()) return;
        revealRow(row);
        const rect=row.getBoundingClientRect();
        show(row,rect.left,rect.bottom,side,true);
      };
      const snapshot=()=>({tab,path:tab.path,fullPath:tab.fullPath,side});
      let middle;
      row.onmousedown=e=>{
        if (e.button!==1) return;
        e.preventDefault();
        middle=snapshot();
      };
      row.onauxclick=e=>{
        if (e.button!==1) return;
        e.preventDefault();
        const target=middle || snapshot();
        middle=null;
        if (!currentTarget(target) || pending || dialogOpen?.()) return;
        hide();
        if ((tab.dirty || active()===tab) && focus(row,true)) revealRow(row);
        requestClose([tab],null,target);
      };
    }
    bar.addEventListener('click',e=>{
      const tab=tabFor(e.target.closest('.editor-tab'));if (!tab) return;
      if (e.target.closest('.editor-tab-close')) requestClose([tab]);else activate(tab.path);
    });
    bar.addEventListener('auxclick',e=>{
      const tab=tabFor(e.target.closest('.editor-tab'));
      if (e.button===1 && tab) {e.preventDefault();requestClose([tab]);}
    });
    // Keep the pre-menu focus until show() records it, even on background tabs.
    bar.addEventListener('mousedown',e=>{
      if (e.button===2 && e.target.closest('.editor-tab')) e.preventDefault();
    });
    bar.addEventListener('contextmenu',e=>{
      const row=e.target.closest('.editor-tab');if (!row) return;
      e.preventDefault();show(row,e.clientX,e.clientY);
    });
    bar.addEventListener('wheel',e=>{
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.deltaX || !e.deltaY ||
          bar.scrollWidth<=bar.clientWidth || getComputedStyle(bar).flexWrap!=='nowrap') return;
      const unit=e.deltaMode===1?bar.firstElementChild.offsetHeight:e.deltaMode===2?bar.clientWidth:1;
      bar.scrollLeft+=e.deltaY*unit;
      e.preventDefault();
    },{passive:false});
    // While navigating, Tab leaves from the focused row. On re-entry it
    // lands on the active document, even after a redraw during navigation.
    bar.addEventListener('focusin',e=>{
      if (!e.target.matches('.editor-tab')) return;
      const current=bar.querySelector('.editor-tab[tabindex="0"]');
      if (current && current!==e.target) current.tabIndex=-1;
      e.target.tabIndex=0;
    });
    bar.addEventListener('focusout',e=>{
      if (!e.target.matches('.editor-tab') || e.relatedTarget?.matches?.('.editor-tab')) return;
      e.target.tabIndex=-1;
      const current=bar.querySelector('.editor-tab.active');
      if (current) current.tabIndex=0;
    });
    bar.addEventListener('keydown',e=>{
      const row=e.target.closest('.editor-tab');
      if (!row || e.defaultPrevented || e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key==='ContextMenu' || (e.key==='F10' && e.shiftKey)) {
        revealRow(row);
        const rect=row.getBoundingClientRect();show(row,rect.left,rect.bottom);
      } else if (e.target!==row || e.shiftKey) return;
      else if (['Enter',' '].includes(e.key)) activate(row.dataset.path);
      else if (['ArrowLeft','ArrowRight'].includes(e.key)) focusRow(e.key==='ArrowLeft'?row.previousElementSibling:row.nextElementSibling);
      else if (['Home','End'].includes(e.key)) focusRow(e.key==='Home'?bar.firstElementChild:bar.lastElementChild);
      else if (['ArrowUp','ArrowDown'].includes(e.key)) {
        if (getComputedStyle(bar).flexWrap==='wrap') focusRow(verticalNeighbor(row,e.key==='ArrowDown'));
      } else return;
      e.preventDefault();e.stopPropagation();
    });
    menu.oncontextmenu=e=>e.preventDefault();
    menu.onkeydown=e=>{
      if (e.isComposing || e.keyCode===229) return;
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
    bar.addEventListener('scroll',()=>{
      if (selected && !selected.side && (bar.scrollLeft!==selected.left || bar.scrollTop!==selected.top)) hide();
    });
    for (const event of ['blur','resize']) global.addEventListener(event,()=>hide());
    return {reset,requestClose,bindOpenFile,dismissOpenFiles(list,scroll=false){
      if (selected?.side?.list===list && (!scroll || list.scrollLeft!==selected.left || list.scrollTop!==selected.top)) hide();
    },rendered(){
      if (!selected) return;
      const row=selected.side?.row || rowFor(selected.tab);
      if (row && currentTarget(selected)) row.classList.add('menu-target');else hide();
    }};
  }
  global.ZanTabs={create,targets};
})(window);
