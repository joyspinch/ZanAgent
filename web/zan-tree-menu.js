// File-tree actions use the clicked row, independently of the active editor tab.
(function(global){
  function create(tree,{root,view,rpc,open,add,refresh,refreshAll}) {
    const el=id=>document.getElementById(id);
    const menu=el('treeMenu'), sub=el('treeNewMenu'), toast=el('treeNotice');
    const dialog=el('treeFileDialog'), input=el('treeFilePath'), apply=el('treeFileApply');
    const hint=el('treeFileHint'), cancel=el('treeFileCancel');
    const items=new WeakMap();
    let current, trigger, edit, busy=false, timer, menuScrollTop;
    let clipboard, drag, dropTarget, expandTimer;
    const parentOf=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
    const folderOf=item=>item?.type==='file'?parentOf(item.path):item?.path || '';
    const dirty=item=>global.ZanEditor?.isFileDirty(item.path,item.type==='dir');
    const unsaved=item=>(item.type==='dir'?'目录中有未保存的文件':'此文件有未保存的更改')+'，请先保存或撤销。';
    const inside=(item,path)=>item.type==='dir' && (path.toLowerCase()+'/').startsWith(item.path.toLowerCase()+'/');
    const recursive='不能将目录放入自身或其子目录';
    function notice(message) {
      clearTimeout(timer);toast.textContent=message;toast.hidden=false;
      timer=setTimeout(()=>toast.hidden=true,2800);
    }
    function expand(row,expanded) {
      if(row?.isConnected)view.expand(items.get(row),expanded);
    }
    function closeSub() {
      sub.hidden=true;trigger?.setAttribute('aria-expanded','false');
    }
    function close(restore=false) {
      closeSub();menu.hidden=true;trigger=null;
      current?.classList.remove('menu-target');
      if (restore) current?.focus({preventScroll:true});
      current=null;
    }
    function cut(item){
      return !!clipboard && !clipboard.copy && (item.path===clipboard.item.path || inside(clipboard.item,item.path));
    }
    function updateCut(){
      for(const row of view.mounted.values())row.classList.toggle('tree-cut',cut(items.get(row)));
    }
    function clearClipboard() {
      clipboard=null;updateCut();
    }
    function reset() {
      close();dialog.close();edit=null;toast.hidden=true;clearClipboard();endDrag();
    }
    function prepare(row,copy) {
      const item=items.get(row);
      if (busy || !item || !row.isConnected || !root()) return;
      if (dirty(item)) return notice(unsaved(item));
      clearClipboard();
      const {type,path,name}=item;
      clipboard={item:{type,path,name},copy,workspace:root()};
      if(!copy)updateCut();
      notice((copy?'已复制 ':'已剪切 ')+item.name+'，在目标目录按 Ctrl+V 粘贴');
    }
    function change(row,remove) {
      const item=items.get(row);
      if (busy || !item || !row.isConnected || !root()) return;
      if (remove && item.type==='dir' && item.children.length) return notice('仅可删除空目录，请先移出目录中的文件和子目录');
      const {type,path,name}=item;
      promptPath({item:{type,path,name},remove,workspace:root()},path);
    }
    function promptPath(operation,path,collision=false) {
      edit={...operation};
      const {item,remove=false,copy}=edit;
      const directory=item.type==='dir', noun=directory?'目录':'文件';
      el('treeFileTitle').textContent=(remove?(directory?'删除空':'删除'):copy?'复制':'重命名或移动')+noun;
      el('treeFileTarget').textContent=item.path;
      input.hidden=remove;input.value=path;
      edit.instructions=remove?
        (directory?'仅删除磁盘上的空目录，含有隐藏文件或资源时会保留该目录。':'将从磁盘永久删除该文件。此操作无法撤销。'):
        collision?'目标已存在，请确认新名称。原'+noun+'将保留。':
        directory?'输入新的工程相对路径。子目录和文件将一起移动。':'输入新的工程相对路径。修改目录即可移动文件。';
      apply.textContent=remove?'删除':copy?'复制':'确定';apply.classList.toggle('danger',remove);
      checkPrompt();
      dialog.showModal();
      if (remove || apply.disabled) cancel.focus();
      else {
        input.focus();
        const start=path.lastIndexOf('/')+1, dot=path.lastIndexOf('.');
        input.setSelectionRange(start,!directory && dot>start?dot:path.length);
      }
    }
    // Only an actual in-flight save may unlock this prompt. Refresh the guard
    // in place, without replacing input, moving focus or submitting the form.
    function checkPrompt(failed=false) {
      const {item,workspace}=edit, directory=item.type==='dir';
      const current=view.items.get(item.path.toLowerCase());
      const state=global.ZanEditor?.treeFileState?.(item.path,directory);
      edit.revision??=state?.revision;
      edit.waiting=null;
      let message='';
      if (workspace!==root() || edit.revision!==state?.revision ||
          current?.path!==item.path || current.type!==item.type || (edit.remove && directory && current.children.length))
        message='工程或项目项已变化，请重新选择。';
      else if (failed) message='保存未成功，请先核对文件后重试。';
      else if (state?.blocked==='agent') message='Agent 正在提交相关文件，请稍后重试。';
      else if (state?.blocked==='busy') message='正在切换工程或处理保存记录，请稍后重试。';
      else if (state?.saving?.length) {
        edit.waiting=state.saving;
        message='正在保存，完成后请再确认。';
      } else if (state?.blocked || dirty(item)) message=unsaved(item);
      hint.textContent=message || edit.instructions;
      hint.classList.toggle('invalid',!!message && !edit.waiting);
      apply.disabled=!!message;
      return !message;
    }
    global.addEventListener('zan-editor-save-finished',({detail})=>{
      if (busy || !dialog.open || !edit?.waiting || edit.workspace!==root() ||
          detail?.revision!==edit.revision || !detail.paths.some(path=>edit.waiting.includes(path))) return;
      checkPrompt(!detail.ok);
    });
    function availableName(path,item) {
      const dot=item.type==='dir'?-1:path.lastIndexOf('.'), split=dot>path.lastIndexOf('/')+1?dot:path.length;
      for (let i=1;;i++) {
        const candidate=path.slice(0,split)+' - 副本'+(i===1?'':` (${i})`)+path.slice(split);
        if (!view.items.has(candidate.toLowerCase())) return candidate;
      }
    }
    function transfer(operation,folder) {
      if (busy || !operation || operation.workspace!==root()) return;
      const {item,copy}=operation;
      const source=view.items.get(item.path.toLowerCase());
      if (source?.type!==item.type) return notice('源项目项已变化，请重新选择');
      if (inside(item,folder)) return notice(recursive);
      if (dirty(item)) return notice(unsaved(item));
      const next=(folder?folder+'/':'')+item.name;
      if (!copy && item.path===next) return notice('已在此目录中');
      if (view.items.has(next.toLowerCase())) return promptPath(operation,availableName(next,item),true);
      return commit(operation,next);
    }
    cancel.onclick=()=>dialog.close();
    dialog.oncancel=e=>{if (busy) e.preventDefault();};
    el('treeFileForm').onsubmit=e=>{
      e.preventDefault();if (busy || !dialog.open || !edit || apply.disabled || !checkPrompt()) return;
      const next=input.value.trim().replace(/\\/g,'/');
      if (!edit.remove && !edit.copy && next===edit.item.path) return dialog.close();
      commit(edit,next);
    };
    async function commit({item,remove,copy,workspace},next) {
      if (workspace!==root()) return reset();
      const directory=item.type==='dir';
      try {
        if (dirty(item)) throw Error(unsaved(item));
        if (!remove) {
          if (next.split('/').some(n=>!n || n.trim()!==n || n.endsWith('.') || n.includes('..') || /[<>:"|?*\x00-\x1f]/.test(n) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n))) throw Error('请输入有效的工程相对路径');
          if (inside(item,next)) throw Error(recursive);
          if (view.items.has(next.toLowerCase())) throw Error('目标已存在，请换一个名称');
        }
        busy=apply.disabled=cancel.disabled=input.disabled=true;
        const neighbor=remove && !directory ? view.adjacent(item.path.toLowerCase()) : null;
        const folded=directory && !remove ? [...view.folded].filter(key=>inside(item,key))
          .map(key=>next.toLowerCase()+key.slice(item.path.length)) : [];
        const folderAction={oldPath:item.path,newPath:next,rootPath:workspace,action:remove?'deleteEmpty':copy?'copy':'move'};
        let result=directory ? await rpc('wb_directory_action',folderAction) :
          remove ? await rpc('wb_delete_file',{path:item.path,rootPath:workspace}) :
          await rpc(copy?'wb_copy_file':'wb_rename_file',{oldPath:item.path,newPath:next,rootPath:workspace});
        if(directory && !copy && !remove)for(const delay of [70,180]){
          if(result?.ok || !result?.retryMove)break;
          await new Promise(resolve=>setTimeout(resolve,delay));
          if(workspace!==root())return;
          if(dirty(item))throw Error(unsaved(item));
          if(view.items.has(next.toLowerCase()))throw Error('目标已存在，请换一个名称');
          result=await rpc('wb_directory_action',folderAction);
        }
        if (workspace!==root()) return;
        if (!result?.ok) throw Error(result?.error || '文件操作未完成');
        global.dispatchEvent(new Event('zan-delivery-saved'));
        dialog.close();
        if (!copy && clipboard && (clipboard.item.path===item.path || inside(item,clipboard.item.path))) clearClipboard();
        if (directory) {
          if (!remove && !copy) await global.ZanEditor?.onFileRenamed(item.path,next,true);
        } else if (remove) global.ZanEditor?.onFileDeleted(item.path);
        else if (copy) await global.ZanEditor?.onFileCopied(next);
        else await global.ZanEditor?.onFileRenamed(item.path,next);
        if (workspace!==root()) return;
        await refresh(directory && !remove ? next : null,remove && !directory ? item.path : null);
        if (workspace!==root()) return;
        view.restoreFolds(folded);
        const target=remove?parentOf(item.path):next;
        if(!view.reveal(neighbor,true) && !view.reveal(target.toLowerCase(),true))tree.focus({preventScroll:true});
        notice(remove?'已删除 '+item.path:(copy?'已复制到 ':'已移动至 ')+next);
      } catch(error) {
        if (workspace!==root()) return;
        if (dialog.open) {hint.textContent=error.message;hint.classList.add('invalid');}
        else notice(error.message);
      } finally {busy=apply.disabled=cancel.disabled=input.disabled=false;}
    }
    function position(box,x,y,anchor) {
      box.hidden=false;box.scrollTop=0;
      if (anchor && x+box.offsetWidth>innerWidth-6 && anchor.left>=box.offsetWidth+3) x=anchor.left-box.offsetWidth+3;
      box.style.left=Math.max(6,Math.min(x,innerWidth-box.offsetWidth-6))+'px';
      box.style.top=Math.max(6,Math.min(y,innerHeight-box.offsetHeight-6))+'px';
    }
    function openSub(focus) {
      const r=trigger.getBoundingClientRect();
      position(sub,r.right-2,r.top-5,r);trigger.setAttribute('aria-expanded','true');
      if (focus) sub.firstElementChild.focus();
      else trigger.focus({preventScroll:true});
    }
    function show(row,x,y) {
      close();
      const item=items.get(row), file=item?.type==='file', path=item?.path || '';
      const folder=folderOf(item);
      const workspace=root(), absolute=path?workspace.replace(/\/$/,'')+'/'+path:workspace;
      if (!workspace) return notice('文件树尚未载入，请刷新后重试');
      current=row || tree;current.focus({preventScroll:true});current.classList.add('menu-target');
      menuScrollTop=tree.scrollTop;
      menu.replaceChildren();sub.replaceChildren();
      const title=document.createElement('div');title.className='tree-menu-title';
      title.textContent=item?.name || '工程根目录';title.title=absolute;
      menu.setAttribute('aria-label',title.textContent);menu.append(title);
      const divider=()=>menu.append(document.createElement('hr'));
      function action(id,icon,label,run,key='',box=menu) {
        const button=document.createElement('button');button.type='button';button.dataset.action=id;
        button.setAttribute('role','menuitem');button.tabIndex=-1;
        const glyph=document.createElement('span');glyph.dataset.wbIcon=icon;glyph.setAttribute('aria-hidden','true');
        const shortcut=document.createElement('span');shortcut.textContent=key;shortcut.setAttribute('aria-hidden','true');
        button.append(glyph,label,shortcut);box.append(button);
        if (box===menu) button.onpointerenter=()=>{if (!sub.hidden) {button.focus({preventScroll:true});closeSub();}};
        button.onclick=async()=>{
          if (workspace!==root() || (row && !row.isConnected)) return close();
          if (button===trigger) return openSub(true);
          close(id!=='open' && id!=='companion');
          try {await run();} catch(error) {notice(error.message);}
        };
        return button;
      }
      const copy=async value=>{
        try {await navigator.clipboard.writeText(value);notice('已复制 '+value);}
        catch {notice('无法写入剪贴板，请检查剪贴板权限');}
      };
      if (file) {
        action('open','file-code','打开',()=>open(path),'Enter');
        const pair=/\.zan$/i.test(path)?path.replace(/\.zan$/i,'.html'):/\.html?$/i.test(path)?path.replace(/\.html?$/i,'.zan'):'';
        const companion=view.items.get(pair.toLowerCase());
        if (companion?.type==='file') action('companion','go-to-file',/\.zan$/i.test(path)?'打开同名视图':'打开同名代码',()=>open(companion.path));
      } else if (row) {
        const expanded=row.getAttribute('aria-expanded')==='true';
        action('toggle',expanded?'folder':'folder-opened',expanded?'折叠目录':'展开目录',()=>expand(row,!expanded),'Enter');
      }
      trigger=action('new','file',file?'在同级新建':'新建',null,'›');
      trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',sub.id);
      trigger.onpointerenter=()=>openSub(false);
      for (const [kind,icon,label] of [['class','file-code','类'],['interface','type-hierarchy','接口'],['window','device-desktop','窗口和视图'],['file','file','空文件'],['folder','folder','目录']]) {
        action(kind,icon,'新建'+label,()=>add(folder,kind),'',sub);
      }
      if (!file) {
        for (const all of [true,false]) action(all?'expand':'collapse','list-tree',all?'全部展开':'全部折叠',()=>view.expand(item,all,true));
      }
      divider();
      if (item) {
        action('cut','cut','剪切',()=>prepare(row,false),'Ctrl+X');
        action('copy','copy','复制',()=>prepare(row,true),'Ctrl+C');
      }
      const paste=action('paste','clippy',file?'粘贴到同级':'粘贴',()=>transfer(clipboard,folder),'Ctrl+V');
      paste.disabled=!clipboard || inside(clipboard.item,folder);
      if (clipboard) paste.title=paste.disabled?recursive:(clipboard.copy?'复制 ':'移动 ')+clipboard.item.path;
      divider();
      action('reveal','folder-opened','在资源管理器中显示',async()=>{
        const result=await rpc('wb_publish_open_output',{path:absolute});
        if (!result?.ok) notice('无法打开资源管理器');
      });
      if (path) action('relative','references','复制相对路径',()=>copy(path));
      action('absolute','go-to-file','复制完整路径',()=>copy(absolute));
      if (item) {
        divider();
        action('rename','edit','重命名或移动…',()=>change(row,false),'F2');
        action('delete','trash',file?'删除…':'删除空目录…',()=>change(row,true),'Del').disabled=!file && item.children.length>0;
      }
      divider();action('refresh','refresh','刷新',refreshAll);
      position(menu,x,y);menu.querySelector('button').focus({preventScroll:true});
    }
    function bind(row,item) {
      items.set(row,item);row.tabIndex=-1;row.setAttribute('aria-haspopup','menu');
      if (item.type==='dir') row.setAttribute('aria-expanded','true');
      row.draggable=true;
      row.classList.toggle('tree-cut',cut(item));
      if (item.type==='file') for (const remove of [false,true]) {
        row.querySelector(remove?'.btn-file-delete':'.btn-file-rename').onclick=e=>{
          e.stopPropagation();change(row,remove);
        };
      }
    }
    // Keep the source in this tree. External drops continue to the workspace importer.
    function markTarget(row) {
      if (row===dropTarget) return;
      clearTimeout(expandTimer);
      dropTarget?.classList.remove('tree-drop');dropTarget=row;
      row?.classList.add('tree-drop');
      if (row?.getAttribute('aria-expanded')==='false') expandTimer=setTimeout(()=>expand(row,true),550);
    }
    function endDrag() {view.pinDrag(null);drag=null;markTarget(null);}
    tree.addEventListener('dragstart',e=>{
      const row=e.target.closest('.file-tree-row'), item=items.get(row);
      if (!e.dataTransfer || !item || busy || e.target.closest('button')) return e.preventDefault();
      if (dirty(item)) {e.preventDefault();return notice(unsaved(item));}
      close();view.pinDrag(item.key);drag={item,workspace:root(),row};
      e.dataTransfer.effectAllowed='copyMove';
      e.dataTransfer.setData('application/x-zan-tree-file','internal');
    });
    tree.addEventListener('dragend',endDrag);
    tree.addEventListener('dragleave',e=>{if (!tree.contains(e.relatedTarget)) markTarget(null);});
    for (const event of ['dragover','drop']) tree.addEventListener(event,e=>{
      if (!drag || !e.dataTransfer?.types.includes('application/x-zan-tree-file')) return;
      e.preventDefault();e.stopPropagation();
      if (!drag.row.isConnected || drag.workspace!==root()) return endDrag();
      const row=e.target.closest('.file-tree-row'), target=items.get(row);
      const copy=e.ctrlKey || e.metaKey;
      const valid=!row || (target?.type==='dir' && !inside(drag.item,target.path));
      e.dataTransfer.dropEffect=valid?(copy?'copy':'move'):'none';
      if (event==='dragover') return markTarget(valid?(row || tree):null);
      const {path,type,name}=drag.item;
      const operation={item:{path,type,name},workspace:drag.workspace,copy};endDrag();
      if (valid) transfer(operation,folderOf(target));
    });
    tree.tabIndex=0;tree.setAttribute('aria-label','工作区文件');tree.setAttribute('aria-haspopup','menu');
    tree.addEventListener('contextmenu',e=>{
      e.preventDefault();show(e.target.closest('.file-tree-row'),e.clientX,e.clientY);
    });
    tree.addEventListener('keydown',e=>{
      const row=e.target.closest('.file-tree-row');
      if (e.isComposing || e.altKey || e.target.closest('button')) return;
      if (e.ctrlKey || e.metaKey) {
        const key=e.key.toLowerCase();
        if (e.shiftKey || e.repeat) return;
        if (key==='v' && clipboard) transfer(clipboard,folderOf(items.get(row)));
        else if (['c','x'].includes(key) && items.has(row)) prepare(row,key==='c');
        else return;
      } else if (e.key==='Escape' && clipboard) {clearClipboard();toast.hidden=true;}
      else if (e.key==='ContextMenu' || (e.shiftKey && e.key==='F10')) {
        const rect=(row || tree).getBoundingClientRect();show(row,rect.left+28,rect.top+16);
      } else if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
        view.move(items.get(row),e.key);
      } else if (row && e.key==='Enter') row.click();
      else if (items.has(row) && ['F2','Delete'].includes(e.key)) change(row,e.key==='Delete');
      else return;
      e.preventDefault();e.stopPropagation();
    });
    for (const box of [menu,sub]) {
      box.oncontextmenu=e=>e.preventDefault();
      box.onkeydown=e=>{
        const list=[...box.querySelectorAll('button:enabled')], n=list.indexOf(e.target);
        if (e.key==='Escape' || e.key==='ArrowLeft') {
          if (box===sub || !sub.hidden) {closeSub();trigger.focus();} else close(true);
        } else if (e.key==='ArrowRight' && e.target===trigger) openSub(true);
        else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
          if (box===menu) closeSub();
          const next=e.key==='Home'?0:e.key==='End'?list.length-1:(n+(e.key==='ArrowUp'?-1:1)+list.length)%list.length;
          list[next].focus();
        } else if (e.key==='Tab') close(true);
        else return;
        e.preventDefault();e.stopPropagation();
      };
    }
    const outside=e=>{if (current && !menu.contains(e.target) && !sub.contains(e.target)) close();};
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    for (const event of ['resize','blur']) global.addEventListener(event,()=>close());
    // An earlier keyboard reveal may deliver its scroll event after Shift+F10.
    tree.addEventListener('scroll',()=>{if(current && tree.scrollTop!==menuScrollTop)close();});
    return {bind,close,reset,notice};
  }
  global.ZanTreeMenu={create};
})(window);
