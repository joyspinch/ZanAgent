// Exercise the real WebView2 tree with an in-memory listing. No 10,000-file disk fixture.
(async()=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>performance.now(),$=id=>document.getElementById(id);
  const result={native:!!window.chrome?.webview,filter:[],clear:[],toggle:[],arrows:[],scroll:[]};
  const invoke=zan.invoke.bind(zan),root=(await invoke('wb_workspace_info')).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const report=()=>invoke('wb_write_file',{path:'timing.json',content:JSON.stringify(result)});
  const until=async test=>{for(let i=0;i<900;i++){if(test())return;await wait(16)}throw Error('timeout '+test)};
  let timer;
  try{
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan');
    const tree=$('projectFilesList'),input=$('fileTreeSearch');
    const data=Array.from({length:10000},(_,i)=>({path:`files/group${String(Math.floor(i/100)).padStart(2,'0')}/note${String(i).padStart(4,'0')}.md`}));
    let listed=false;
    zan.invoke=async(method,params)=>{
      const r=await invoke(method,params);
      if(method==='wb_list_files'){listed=true;r.files=r.files.concat(data)}
      return r;
    };
    const row=path=>tree.querySelector(`[data-path="${path}"] > .file-tree-row`);
    const key=(el,key,options={})=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options}));
    const filter=q=>{input.value=q;input.dispatchEvent(new Event('input',{bubbles:true}))};
    const measure=async(name,fn)=>{
      const t=now();fn();void tree.scrollHeight;
      result[name].push(Math.round(now()-t));await wait(50);
    };
    let last=now(),gap=0;
    timer=setInterval(()=>{const t=now();gap=Math.max(gap,t-last);last=t},16);
    const start=now();$('tabNavFiles').click();
    await until(()=>listed && !tree.hasAttribute('aria-busy') && row('src/app.zan'));
    void tree.scrollHeight;result.load=Math.round(now()-start);await wait(150);
    result.mounted=tree.querySelectorAll('.file-tree-row').length;
    result.loadGap=Math.round(gap);gap=0;
    for(let j=0;j<3;j++){
      input.focus();await measure('filter',()=>filter('note9999'));
      if(!row('files/group99/note9999.md')?.getClientRects().length || document.activeElement!==input)throw Error('filter/focus');
      await measure('clear',()=>filter(''));
      await ZanFileTree.reveal('files/group00/note0000.md');
      await measure('arrows',()=>{for(let n=0;n<12;n++)key(document.activeElement,'ArrowDown')});
      if(document.activeElement!==row('files/group00/note0012.md'))throw Error('arrow target');
      await ZanFileTree.reveal('files/group00');
      await measure('toggle',()=>row('files/group00').click());
      if(row('files/group00/note0000.md')?.getClientRects().length)throw Error('collapse');
      await measure('toggle',()=>row('files/group00').click());
      if(!row('files/group00/note0000.md')?.getClientRects().length)throw Error('expand');
      const t=now();tree.scrollTop=tree.scrollHeight*0.5;
      await until(()=>{
        const r=tree.getBoundingClientRect();
        return [50,54].some(y=>document.elementFromPoint(r.left+50,r.top+y)?.closest('.file-tree-node')?.dataset.path.startsWith('files/group50/'));
      });
      result.scroll.push(Math.round(now()-t));await wait(60);
      if(document.activeElement!==row('files/group00'))throw Error('scroll lost focus');
    }
    result.gap=Math.round(gap);
    await ZanFileTree.reveal('files/group99/note9999.md');
    if(document.activeElement!==row('files/group99/note9999.md'))throw Error('last row');
    result.endMounted=tree.querySelectorAll('.file-tree-row').length;
    const limit=Math.ceil(tree.clientHeight/26)+30;
    if(Math.max(result.mounted,result.endMounted)>limit)throw Error('excessive DOM rows');
    const first='files/group00/note0000.md',folder='files/group00',lastPath='files/group99/note9999.md';
    const press=(name,options)=>key(document.activeElement,name,options);
    const checkFocus=path=>{
      const target=row(path),r=target?.getBoundingClientRect(),box=tree.getBoundingClientRect();
      if(!target || document.activeElement!==target || r.top<box.top-1 || r.bottom>box.bottom+1)throw Error(`focus ${path} actual=${document.activeElement.outerHTML.slice(0,140)} path=${document.activeElement.parentElement?.dataset.path} top=${r?.top} bounds=${box.top}/${box.bottom}`);
    };
    const model=monaco.editor.getModels().find(m=>m.uri.path.endsWith('/App.zan'));
    const dirty=model.getValue()+model.getEOL()+'// unsaved'+model.getEOL();model.setValue(dirty);
    await ZanFileTree.reveal(lastPath);
    press('Home');checkFocus('files');press('ArrowRight');checkFocus(folder);
    press('ArrowRight');checkFocus(first);
    if(row(first).getAttribute('aria-level')!=='3' || row(first).getAttribute('aria-setsize')!=='100')throw Error('tree semantics');
    press('ArrowLeft');checkFocus(folder);
    press('ArrowLeft');input.focus();filter('note0000');
    if(row(first)?.getAttribute('aria-setsize')!=='1')throw Error('filtered siblings');
    filter('');
    if(row(folder)?.getAttribute('aria-expanded')!=='false' || row(first))throw Error('folded state');
    filter('no-matching-file');if(tree.querySelector('.file-tree-row') || document.activeElement!==input)throw Error('empty results');
    await ZanFileTree.reveal(first);checkFocus(first);if(input.value)throw Error('reveal hidden');
    press('x',{ctrlKey:true});press('End');
    if(row(first) || !row('src/app.zan')?.classList.contains('active') || tree.scrollTop+tree.clientHeight<tree.scrollHeight-15)throw Error('end/active');
    updateTreeDiagnostics(new Map([[first,{errors:2,warnings:0}]]));
    await ZanFileTree.reveal(first);checkFocus(first);
    if(!row(first).classList.contains('tree-cut') || !row(first).querySelector('.tree-errors')?.textContent.includes('2'))throw Error('offscreen badge/cut');
    press('Escape');updateTreeDiagnostics(new Map());
    if(row(first).classList.contains('tree-cut') || row(first).querySelector('.tree-problems'))throw Error('badge/cut cleanup');
    press('c',{ctrlKey:true});await ZanFileTree.reveal(lastPath);
    // Paste into the source directory via an offscreen source and a visible sibling.
    await ZanFileTree.reveal('files/group00/note0099.md');
    if(row(first))throw Error('clipboard source still mounted');
    press('v',{ctrlKey:true});
    if(!$('treeFileDialog').open || $('treeFilePath').value!=='files/group00/note0000 - 副本.md')throw Error('offscreen collision');
    $('treeFileCancel').click();press('Escape');
    await ZanFileTree.reveal(lastPath);press('F10',{shiftKey:true});await wait(50);
    if($('treeMenu').hidden)throw Error('delayed scroll dismissed menu');
    press('Escape');checkFocus(lastPath);
    const scroll=tree.scrollTop;
    input.focus();filter('note0000');filter('');
    if(Math.abs(scroll-tree.scrollTop)>1 || !row(lastPath) || document.activeElement!==input)throw Error('restore scroll');
    await ZanFileTree.reveal(lastPath);
    data.push({path:'files/group00/added.md'});
    $('btnRefreshFiles').click();await until(()=>!tree.hasAttribute('aria-busy'));checkFocus(lastPath);
    if(model.getValue()!==dirty || !ZanEditor.isFileDirty('src/App.zan'))throw Error(`editor changed text=${model.getValue()!==dirty} dirty=${ZanEditor.isFileDirty('src/App.zan')}`);
    await ZanFileTree.reveal('files/group00/added.md');checkFocus('files/group00/added.md');
    result.interactions=true;
  }catch(e){result.error=String(e)+' '+e.stack}
  finally{clearInterval(timer);result.done=true;await report()}
})();
