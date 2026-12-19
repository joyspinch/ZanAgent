// WebView2 tree. Only -TreePerformance appends synthetic rows.
(async()=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>performance.now(),$=id=>document.getElementById(id);
  const result={native:!!window.chrome?.webview,filter:[],clear:[],toggle:[],arrows:[],scroll:[]};
  const disk=document.currentScript.dataset.disk,invoke=zan.invoke.bind(zan);
  const first='files/group00/note0000.md',folder='files/group00',lastPath='files/group99/note9999.md',added='files/group00/added.md';
  const pathAt=i=>`files/group${String(Math.floor(i/100)).padStart(2,'0')}/note${String(i).padStart(4,'0')}.md`;
  let timer,last=now(),gap=0,phase='cold',initialTree,longTasks,treeRequest,treeGap=0;
  const tick=()=>{
    const t=now();gap=Math.max(gap,t-last);
    if(treeRequest && !result.firstDisplay)treeGap=Math.max(treeGap,t-Math.max(last,treeRequest.startMs));
    last=t;
  };
  const calls=[],pending=[];
  if(disk){
    Object.assign(result,{rpc:calls,refresh:[],timeOrigin:performance.timeOrigin,scriptMs:now(),userAgent:navigator.userAgent});
    timer=setInterval(tick,16);
    if(PerformanceObserver.supportedEntryTypes.includes('longtask')){
      result.longTasks=[];
      longTasks=new PerformanceObserver(list=>{
        for(const e of list.getEntries())result.longTasks.push({startMs:e.startTime,ms:e.duration});
      });
      longTasks.observe({type:'longtask',buffered:true});
    }
    // The old tree starts its own request. The new tree takes the editor's in-flight
    // promise. In both cases use the actual invocation time, never the observer time.
    const tree=$('projectFilesList');
    initialTree=new MutationObserver(()=>{
      if(tree.hasAttribute('aria-busy')){
        treeRequest=calls.find(c=>c.caller==='tree') || calls.find(c=>c.caller==='editor');
        return;
      }
      const rows=tree.querySelectorAll('.file-tree-row');
      if(!rows.length || !rows[0].getClientRects().length)return;
      tick();
      const endMs=last;
      result.firstDisplay={endMs,maxGapMs:treeGap,mounted:rows.length};
      initialTree.disconnect();
    });
    initialTree.observe(tree,{attributes:true,attributeFilter:['aria-busy']});
    // Observe the original promise from startup onwards. Validate outside the measured UI path.
    zan.invoke=(method,params)=>{
      if(method!=='wb_list_files')return invoke(method,params);
      const call={phase};
      if(phase==='cold'){
        const stack=new Error().stack || '';
        call.caller=stack.includes('fetchProjectFiles')?'tree':stack.includes('rpcInvoke')?'editor':'other';
      }
      calls.push(call);
      call.startMs=now();
      const request=invoke(method,params);
      request.then(r=>{
        call.ms=now()-call.startMs;
        pending.push({call,r});
      },e=>{call.error=String(e)});
      return request;
    };
  }
  const root=(await invoke('wb_workspace_info')).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  if(disk && !root.replaceAll('\\','/').endsWith('/'+disk))return;
  const report=()=>invoke('wb_write_file',{path:'timing.json',expectedRoot:root,content:JSON.stringify(result)});
  const until=async test=>{for(let i=0;i<900;i++){if(test())return;await wait(16)}throw Error('timeout '+test)};
  const checkLists=()=>{
    for(const {call,r} of pending.splice(0)){
      if(r?.ok!==true || r.rootPath!==root || !Array.isArray(r.files))throw Error(`list failed in ${call.phase}`);
      for(const key of ['indexSources','editorRecovery','saveBatch','sdkSources','packageSources','agentActive','pendingSave']){
        const expected=key!=='agentActive' && key!=='pendingSave';
        if(r[key]!==expected)throw Error(`${call.phase} ${key} expected ${expected}, got ${r[key]}`);
      }
      if(!Array.isArray(r.projects) || r.projects.length)throw Error(`${call.phase} unexpected subprojects`);
      const dirs=r.directories;
      if(!Array.isArray(dirs) || dirs.length!==102 || dirs[0]!=='files' || dirs.at(-1)!=='src' ||
        dirs.slice(1,-1).some((d,i)=>d!==`files/group${String(i).padStart(2,'0')}`))
        throw Error(`${call.phase} expected files, 100 groups and src`);
      for(const f of r.files){
        const p=f?.path;
        if(typeof p!=='string' || f.name!==p.slice(p.lastIndexOf('/')+1) || f.fullPath!==root+'/'+p || f.isZan!==p.endsWith('.zan'))
          throw Error(`${call.phase} invalid path/name/fullPath/isZan for ${p}`);
      }
      const paths=r.files.map(f=>f.path),notes=paths.filter(p=>p.startsWith('files/'));
      Object.assign(call,{total:paths.length,markdown:notes.length,first:notes[0],last:notes.at(-1),directories:dirs.length,projects:r.projects.length});
      const extra=Number(call.phase==='add');
      if(paths.length!==10005+extra || notes.length!==10000+extra ||
        (extra && notes[0]!==added) || notes.slice(extra).some((p,i)=>p!==pathAt(i)) ||
        !['src/App.zan','src/Checkout.zan','src/Invoice.zan','timing.json','zan.proj'].every(p=>paths.includes(p)))
        throw Error(`unexpected disk listing ${JSON.stringify(call)}`);
    }
  };
  try{
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan');
    const tree=$('projectFilesList'),input=$('fileTreeSearch');
    const data=disk?null:Array.from({length:10000},(_,i)=>({path:pathAt(i)}));
    let listed=false;
    if(!disk)zan.invoke=async(method,params)=>{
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
    // Stop at busy removal and synchronous layout, without a 16 ms polling penalty.
    const diskLoad=async name=>{
      phase=name;
      const before=calls.length,stat={phase,startMs:now()};
      gap=0;last=stat.startMs;
      await new Promise((resolve,reject)=>{
        const observer=new MutationObserver(()=>{
          if(tree.hasAttribute('aria-busy'))return;
          observer.disconnect();clearTimeout(timeout);resolve();
        });
        const timeout=setTimeout(()=>{observer.disconnect();reject(Error(`timeout ${phase}`))},14400);
        observer.observe(tree,{attributes:true,attributeFilter:['aria-busy']});
        $('btnRefreshFiles').click();
      });
      void tree.scrollHeight;
      stat.ms=now()-stat.startMs;
      tick();stat.maxGapMs=gap;
      stat.rpcCount=calls.length-before;
      if(!stat.rpcCount || calls.slice(before).some(c=>c.ms==null))throw Error(`missing list response ${phase}`);
      phase='checks';
      checkLists();
      return stat;
    };
    if(disk){
      tick();
      Object.assign(result,{readyUnixMs:Date.now(),coldGapMs:gap,viewport:[innerWidth,innerHeight,devicePixelRatio]});
      await until(()=>result.firstDisplay && row('src/app.zan')?.getClientRects().length);
      const display=result.firstDisplay;
      if(treeRequest?.ms==null || treeRequest.startMs+treeRequest.ms>display.endMs)
        throw Error('cannot associate first display with a completed startup listing');
      Object.assign(display,{startMs:treeRequest.startMs,ms:display.endMs-treeRequest.startMs,
        rpcIndex:calls.indexOf(treeRequest),caller:treeRequest.caller,rpcMs:treeRequest.ms});
      checkLists();
      result.load=Math.round(result.firstDisplay.ms);
      gap=result.firstDisplay.maxGapMs;
    }else{
      last=now();timer=setInterval(tick,16);
      const start=now();$('tabNavFiles').click();
      await until(()=>listed && !tree.hasAttribute('aria-busy') && row('src/app.zan'));
      void tree.scrollHeight;result.load=Math.round(now()-start);
    }
    await wait(150);
    if(disk)result.coldRpcCount=calls.length;
    result.mounted=tree.querySelectorAll('.file-tree-row').length;
    result.loadGap=Math.round(gap);gap=0;phase='interactions';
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
    if(Math.max(result.mounted,result.endMounted,result.firstDisplay?.mounted || 0)>limit)throw Error('excessive DOM rows');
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
    const checkDirty=()=>{
      if(model.getValue()!==dirty || !ZanEditor.isFileDirty('src/App.zan'))throw Error(`editor changed text=${model.getValue()!==dirty} dirty=${ZanEditor.isFileDirty('src/App.zan')}`);
    };
    if(disk){
      const refresh=async name=>{
        checkFocus(lastPath);checkDirty();
        const top=tree.scrollTop,y=row(lastPath).getBoundingClientRect().top;
        const stat=await diskLoad(name);
        checkFocus(lastPath);checkDirty();
        stat.scrollDelta=tree.scrollTop-top;
        stat.anchorDelta=row(lastPath).getBoundingClientRect().top-y;
        if(Math.abs(stat.anchorDelta)>1 || (name.startsWith('refresh') && Math.abs(stat.scrollDelta)>1))throw Error(`scroll ${JSON.stringify(stat)}`);
        if(tree.querySelectorAll('.file-tree-row').length>limit)throw Error('excessive refreshed DOM rows');
        return stat;
      };
      for(let i=1;i<=5;i++){
        await wait(150);
        result.refresh.push(await refresh(`refresh${i}`));
      }
      const file=async(method,params={})=>{
        const r=await invoke(method,{path:added,expectedRoot:root,rootPath:root.replaceAll('\\','/'),...params});
        if(!r?.ok)throw Error(`${method} ${r?.error}`);
        return r;
      };
      const content='# Added on disk\n';
      if((await file('wb_stat_file')).exists!==false)throw Error('added file already exists');
      await file('wb_write_file',{content});
      if((await file('wb_read_file')).content!==content)throw Error('disk readback');
      result.add=await refresh('add');
      input.focus();filter('added.md');
      if(!row(added)?.getClientRects().length || document.activeElement!==input)throw Error('added filter/focus');
      filter('');await ZanFileTree.reveal(added);checkFocus(added);
      await ZanFileTree.reveal(lastPath);
      await file('wb_delete_file');
      if((await file('wb_stat_file')).exists!==false)throw Error('disk delete');
      result.remove=await refresh('delete');
      input.focus();filter('added.md');
      if(tree.querySelector('.file-tree-row') || document.activeElement!==input)throw Error('deleted filter/focus');
      filter('');await ZanFileTree.reveal(lastPath);checkFocus(lastPath);checkDirty();
      checkLists();
      result.rpcCount=calls.length;
      if(calls.some(c=>!c.total))throw Error('incomplete disk listing');
      result.diskChecked=true;
    }else{
      data.push({path:added});
      $('btnRefreshFiles').click();await until(()=>!tree.hasAttribute('aria-busy'));checkFocus(lastPath);
      checkDirty();
      await ZanFileTree.reveal(added);checkFocus(added);
    }
    result.interactions=true;
  }catch(e){result.error=String(e)+' '+e.stack}
  finally{clearInterval(timer);initialTree?.disconnect();longTasks?.disconnect();result.done=true;await report()}
})();
// @disk-tree-diagnostics
// Injected inline just after <meta charset> only for -DiskTreeDiagnostics.
// All timestamps except *UnixMs and timeOrigin are relative to performance.timeOrigin.
(()=>{
  if(document.currentScript?.parentElement!==document.head)return;
  const now=()=>performance.now(),headMs=now(),fixture=document.currentScript.dataset.disk;
  const result={mode:'startup-diagnostics',native:!!window.chrome?.webview,timeOrigin:performance.timeOrigin,
    headMs,events:[],rpc:[],longTasks:[],longFrames:[],paints:[],resources:[],dropped:{},supported:[]};
  const listeners=new AbortController(),observers=[];
  const keep=(key,row,limit=64)=>{
    if(result[key].length<limit)result[key].push(row);
    else result.dropped[key]=(result.dropped[key]||0)+1;
  };
  const mark=event=>keep('events',{event,atMs:now(),ready:document.readyState,
    visibility:document.visibilityState,focused:document.hasFocus()});
  mark('head');
  for(const name of ['readystatechange','visibilitychange','DOMContentLoaded','freeze','resume']){
    document.addEventListener(name,()=>mark(name),{signal:listeners.signal});
  }
  for(const name of ['focus','blur','load','pageshow','pagehide']){
    window.addEventListener(name,()=>mark(name),{signal:listeners.signal});
  }
  // Observe notifications only. Reading fonts.ready/check() here could trigger layout.
  if(document.fonts){
    result.supported.push('fonts');
    for(const name of ['loading','loadingdone','loadingerror']){
      document.fonts.addEventListener(name,()=>mark('fonts-'+name),{signal:listeners.signal});
    }
  }

  // Never persist raw PerformanceEntries, URLs, attribution strings, stacks or payloads.
  const observe=(type,consume)=>{
    if(!window.PerformanceObserver?.supportedEntryTypes?.includes(type))return;
    const observer=new PerformanceObserver(list=>consume(list.getEntries()));
    observer.observe({type,buffered:true});
    result.supported.push(type);
    observers.push(()=>{consume(observer.takeRecords());observer.disconnect()});
  };
  observe('longtask',entries=>{
    for(const e of entries)keep('longTasks',{startMs:e.startTime,endMs:e.startTime+e.duration,ms:e.duration});
  });
  observe('long-animation-frame',entries=>{
    for(const e of entries){
      const scripts=e.scripts??[];
      keep('longFrames',{startMs:e.startTime,endMs:e.startTime+e.duration,ms:e.duration,
        blockingMs:e.blockingDuration,renderStartMs:e.renderStart,styleAndLayoutStartMs:e.styleAndLayoutStart,
        scriptCount:scripts.length,scripts:scripts.slice(0,32).map(s=>({
          startMs:s.startTime,executionStartMs:s.executionStart,ms:s.duration,
          forcedStyleAndLayoutMs:s.forcedStyleAndLayoutDuration??null
        }))});
    }
  });
  observe('paint',entries=>{
    for(const e of entries)if(e.name==='first-paint'||e.name==='first-contentful-paint')
      keep('paints',{kind:e.name,atMs:e.startTime},2);
  });
  const kinds=new Set(['script','link','css','img','fetch','xmlhttprequest','font','iframe']);
  observe('resource',entries=>{
    for(const e of entries)keep('resources',{kind:kinds.has(e.initiatorType)?e.initiatorType:'other',
      iconFont:e.name.endsWith('/base/browser/ui/codicons/codicon/codicon.ttf'),
      startMs:e.startTime,requestMs:e.requestStart,responseMs:e.responseStart,endMs:e.responseEnd},256);
  });

  // Keep callback-to-callback intervals independent of marks, polling and observer callbacks.
  // First samples measure startup waits. An absent rAF is valid in a hidden document.
  const stream=()=>({count:0,firstMs:null,lastMs:null,callbacksMs:[],maxGap:null,gaps:[],droppedGaps:0});
  const timers=result.timers=stream(),frames=result.frames=stream();
  frames.frameTimesMs=[];
  const sample=(s,t)=>{
    const startMs=s.lastMs??headMs,ms=t-startMs;
    if(s.count<512)s.callbacksMs.push(t);
    if(s.count===0 || ms>=50 || ms>(s.maxGap?.ms??0)){
      const gap={startMs,endMs:t,ms,first:s.count===0};
      if(!s.maxGap || ms>s.maxGap.ms)s.maxGap=gap;
      if(gap.first || ms>=50){
        if(s.gaps.length<64)s.gaps.push(gap);else s.droppedGaps++;
      }
    }
    s.firstMs??=t;s.lastMs=t;s.count++;
  };
  let frameId,treeObserver,timeout,settle,bridge,invoke,root,finished=false;
  const frame=stamp=>{
    if(frames.count<512)frames.frameTimesMs.push(stamp);
    sample(frames,now());
    frameId=requestAnimationFrame(frame);
  };
  frameId=requestAnimationFrame(frame);
  const timer=setInterval(()=>{
    sample(timers,now());
    if(!bridge || settle)return;
    if(result.readyMs==null && window.ZanEditor?.getActivePath()==='src/App.zan'){
      result.readyMs=now();result.readyUnixMs=Date.now();mark('editor-ready');
    }
    if(root && result.readyMs!=null && result.firstDisplay && document.readyState==='complete'){
      settle=setTimeout(()=>finish(),250);
    }
  },16);
  const finish=async error=>{
    if(finished)return;
    finished=true;
    clearTimeout(timeout);clearTimeout(settle);clearInterval(timer);cancelAnimationFrame(frameId);
    treeObserver?.disconnect();listeners.abort();
    if(bridge)bridge.invoke=invoke;
    for(const drain of observers)drain();
    mark('stop');result.stopMs=now();
    result.iconPreload=!!document.querySelector('link[data-tree-preload]');
    // Parser boundaries include any wait for the external script, not just its execution.
    result.scriptMarks=performance.getEntriesByType('mark')
      .filter(e=>/^tree-(before|after)-(bridge|loader|editor|tree|app)$/.test(e.name))
      .map(e=>({stage:e.name,atMs:e.startTime}));
    for(const s of [timers,frames]){
      s.tailWaitMs=result.stopMs-(s.lastMs??headMs);
      s.droppedCallbacks=s.count-s.callbacksMs.length;
    }
    const nav=performance.getEntriesByType('navigation')[0];
    if(nav){
      result.navigation={};
      for(const k of ['responseStart','responseEnd','domInteractive','domContentLoadedEventStart',
        'domContentLoadedEventEnd','loadEventStart','loadEventEnd'])result.navigation[k]=nav[k];
    }
    if(!root)return;
    if(error)result.error=error;
    else if(!result.rpc.some(c=>c.method==='wb_list_files' && c.ok && c.total===10005))
      result.error='missing-startup-list';
    result.done=true;
    await invoke.call(bridge,'wb_write_file',{path:'timing.json',expectedRoot:root,content:JSON.stringify(result)});
  };

  // Invoked synchronously at the normal measurement entry, before editor.js and app.js.
  window.__zanAttachTreeDiagnostics=async()=>{
    delete window.__zanAttachTreeDiagnostics;
    mark('before-editor');
    bridge=window.zan;invoke=bridge.invoke;
    const tree=document.getElementById('projectFilesList');
    treeObserver=new MutationObserver(()=>{
      if(tree.hasAttribute('aria-busy')){mark('tree-busy');return}
      if(!tree.querySelector('.file-tree-row')?.getClientRects().length)return;
      result.firstDisplay={endMs:now()};
      mark('tree-layout');treeObserver.disconnect();
    });
    treeObserver.observe(tree,{attributes:true,attributeFilter:['aria-busy']});
    bridge.invoke=(method,params)=>{
      if(method!=='wb_workspace_info' && method!=='wb_list_files')return invoke.call(bridge,method,params);
      const row={method,startMs:now()};
      keep('rpc',row);
      const request=invoke.call(bridge,method,params);
      request.then(r=>{
        row.endMs=now();row.ok=r?.ok===true;
        if(Array.isArray(r?.files))row.total=r.files.length;
      },()=>{row.endMs=now();row.ok=false});
      return request;
    };
    timeout=setTimeout(()=>finish('startup-timeout'),15000);
    // Same workspace guard request as the benchmark, separately identified in the trace.
    const pending=bridge.invoke('wb_workspace_info');
    result.rpc[0].guard=true;
    const info=await pending;
    if(!/^zan-project-check-[a-f\d]{32}$/i.test(fixture) ||
        !info?.ok || !info.rootPath?.replaceAll('\\','/').endsWith('/'+fixture)){
      await finish('wrong-workspace');return;
    }
    root=info.rootPath;
  };
  mark('head-installed');
})();
