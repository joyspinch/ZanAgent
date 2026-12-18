// Loaded only in the disposable WebView2 fixture. Count actual source responses.
(async()=>{
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=()=>performance.now();
  const result={native:!!window.chrome?.webview,rounds:[]};
  const invoke=zan.invoke.bind(zan);
  const until=async test=>{for(let i=0;i<1500;i++){if(test())return;await wait(20)}throw Error('timeout '+test)};
  const root=(await invoke('wb_workspace_info')).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const report=()=>invoke('wb_write_file',{path:'timing.json',content:JSON.stringify(result)});
  let metrics,last,start;
  const begin=name=>{last=start=now();metrics={name,reads:0,lists:0,bodies:0,gap:0}};
  const tick=()=>{const t=now();metrics.gap=Math.max(metrics.gap,Math.round(t-last));last=t};
  const finish=()=>{tick();result.rounds.push({...metrics,ms:Math.round(now()-start)})};
  begin('initial');const timer=setInterval(tick,16);
  zan.invoke=async(method,params)=>{
    const count=metrics;
    const r=await invoke(method,params);
    if(method==='wb_list_files')count.lists++;
    if(method==='wb_read_file'||method==='wb_index_sources'){
      count.reads++;count.bodies+=(r?.items||[r]).filter(x=>typeof x?.content==='string').length;
    }
    return r;
  };
  try{
    const match=name=>ZanIntelliSense.searchSymbols(name).find(row=>row.name===name);
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && match('Score300'));
    finish();await report();await wait(450);
    for(let i=1;i<=3;i++){
      begin('unchanged');await ZanEditor.refreshWorkspaceSymbolIndex();finish();
      if(!match('Score001')||!match('Score300'))throw Error('incomplete symbol index');
      await wait(120);
    }
    const path='src/Unit155.zan',before=await invoke('wb_read_file',{path});
    const changed=before.content.replace('Score155','Total155');
    if(!(await invoke('wb_write_file',{path,content:changed})).ok)throw Error('edit failed');
    const model=monaco.editor.getModels().find(m=>m.uri.path.endsWith('/App.zan'));
    const dirty=model.getValue()+model.getEOL()+'class LocalOnly {}'+model.getEOL();
    begin('oneChanged');const refresh=ZanEditor.refreshWorkspaceSymbolIndex();model.setValue(dirty);await refresh;finish();
    if(match('Score155')||match('Total155')?.path!==path||match('Total155')?.line!==2)throw Error('wrong symbol location');
    if(model.getValue()!==dirty||!ZanEditor.isFileDirty('src/App.zan')||!match('LocalOnly'))throw Error(`edit mismatch text=${model.getValue()===dirty} dirty=${ZanEditor.isFileDirty('src/App.zan')} indexed=${!!match('LocalOnly')}`);
    if(!(await invoke('wb_delete_file',{path})).ok)throw Error('delete failed');
    await ZanEditor.refreshWorkspaceSymbolIndex();
    if(match('Total155'))throw Error('stale symbol after removal');
    for(const r of result.rounds.slice(1)){
      if(r.lists!==1||r.reads!==10||r.bodies!==(r.name==='oneChanged'?1:0))throw Error('unexpected source traffic '+JSON.stringify(r));
    }
    const source='src/Unit220.zan',large='src/Unit221.zan',next='src/Unit222.zan';
    const read=(paths,rootPath=root)=>invoke('wb_index_sources',{rootPath,files:paths.map(path=>({path}))});
    if((await read([source],root+'/other')).ok || (await read(Array(33).fill(source))).ok)throw Error('bad request accepted');
    const mixed=await read(['../invalid.zan','timing.json',path,source]);
    if(mixed.items.slice(0,3).some(r=>r.ok||r.content!==undefined)||!mixed.items[3].ok)throw Error('invalid path or missing source mishandled');
    const text='class LargeReplacement {}\n//'+ 'a'.repeat(400000);
    for(const [path,content] of [[large,text],[next,'class NextReplacement {}']]){
      if(!(await invoke('wb_write_file',{path,content})).ok)throw Error('fixture write failed');
    }
    if((await read([source,large,next])).items.length!==1||!(await read([large,next])).items[0].large)throw Error('batch limit');
    begin('large');await ZanEditor.refreshWorkspaceSymbolIndex();finish();
    if(metrics.gap>500)throw Error('editing stalled on long line '+metrics.gap);
    if(match('LargeReplacement')?.path!==large||match('NextReplacement')?.path!==next||match('Score221'))throw Error('incomplete continuation');
    result.checkedLimits=true;
  }catch(e){result.error=String(e)+' '+e.stack}
  finally{clearInterval(timer);result.done=true;await report()}
})();
