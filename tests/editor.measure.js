// Only served from isolated -Responsiveness and -ColdStarts fixtures.
(async()=>{
  const $=id=>document.getElementById(id),wait=ms=>new Promise(r=>setTimeout(r,ms));
  const cold=document.currentScript?.dataset.cold==='1';
  const result={scriptMs:Math.round(performance.now()),native:!!window.chrome?.webview,refresh:[],remove:[],chips:[],lists:0};
  const until=async f=>{for(let i=0;i<1100;i++){if(f())return;await wait(15)}throw Error('timeout '+f)};
  let fixture=false;
  const report=phase=>!fixture || location.hash==='#chrome'?null:fetch('api/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method:'wb_write_file',params:{path:'timing.json',content:JSON.stringify({...result,phase})}})});
  try {
    const root=(await zan.invoke('wb_workspace_info',{})).rootPath;
    fixture=/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/'));
    if(!fixture)throw Error('requires isolated test');
    result.workspaceMs=Math.round(performance.now());
    await report('startup');
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan');
    const tree=$('projectFilesList'),row=i=>tree.querySelector(`[data-path="notes/doc${i}.md"]`);
    const origFetch=window.fetch;let measurement=false;
    window.fetch=async function(url,options){
      const listing=measurement && options?.body?.includes?.('"method":"wb_list_files"');
      if(result.native && options?.body?.includes?.('"method":"__get_window_state"'))result.httpState=true;
      if(listing)result.lists++;
      return origFetch.call(this,url,options);
    };
    result.openMs=Math.round(performance.now());
    await report('listing');
    async function locate(i){
      await ZanFileTree.reveal(`notes/doc${i}.md`);
      const target=row(i)?.querySelector('.file-tree-row');
      if(!target || target!==document.activeElement)throw Error('could not focus doc'+i);
      const r=target.getBoundingClientRect(),box=tree.getBoundingClientRect();
      if(r.top<box.top-1 || r.bottom>box.bottom+1)throw Error('doc'+i+' outside viewport');
    }
    $('tabNavFiles').click();await until(()=>!tree.hasAttribute('aria-busy') && tree.querySelector('.file-tree-row'));
    await locate(1500);await wait(300);
    if(cold){
      const r=await zan.invoke('__get_window_state');
      result.windowMs=Math.round(performance.now());
      result.editorReady=typeof r?.isMaximized==='boolean';
      await report('done');
      // Keep the view live until the sampler has recorded readiness. Measure
      // shutdown separately, from the actual title-bar action to process exit.
      for(let i=0;i<100;i++){
        if((await zan.invoke('wb_read_file',{path:'timing.json'}))?.content==='close'){
          $('btnClose').click();return;
        }
        await wait(50);
      }
      throw Error('missing close request');
    }
    if(result.native){
      const state=async()=>{
        const t=performance.now(),r=await zan.invoke('__get_window_state');
        if(typeof r?.isMaximized!=='boolean')throw Error('native window did not answer');
        return Math.round(performance.now()-t);
      };
      result.idle=[];result.search=[];result.window=[];result.beats=[];result.loop=[];
      for(let i=0;i<3;i++)result.idle.push(await state());
      await report('search');
      for(let i=0;i<3;i++){
        const start=performance.now(),beats=[];
        let elapsed=0,last=start,gap=0;
        const timer=setInterval(()=>{const now=performance.now();gap=Math.max(gap,now-last);last=now},20);
        try{
          const search=zan.invoke('wb_search_text',{query:'Doc 1500',maxHits:20}).then(r=>{
            elapsed=performance.now()-start;return r;
          });
          do{beats.push(await state());if(!elapsed)await wait(20)}while(!elapsed);
          const r=await search;
          if(!r?.hits?.some(h=>h.path==='notes/doc1500.md'&&h.line===1))throw Error('search missed document');
          result.search.push(Math.round(elapsed));result.window.push(Math.max(...beats));result.beats.push(beats.length);
          result.loop.push(Math.round(Math.max(gap,performance.now()-last)));
        }finally{clearInterval(timer)}
        await wait(120);
      }
      // The 1,500 Markdown documents must not exhaust the source-file allowance.
      const scan=zan.invoke('wb_change_impact',{terms:'Invoice,Checkout',expectedRoot:ZanEditor.workspaceRoot()});
      result.lookupWindow=await state();
      const lookup=await scan;
      result.lookupFiles=lookup?.scanned;
      result.lookupLimited=lookup?.limited;
      result.lookupPaths=lookup?.hits?.map(hit=>hit.path).sort();
    }
    await report('refresh');measurement=true;
    for(let i=1;i<=3;i++){
      await locate(1500);
      const count=result.lists,t=performance.now();$('btnRefreshFiles').click();
      await until(()=>result.lists>count && !tree.hasAttribute('aria-busy') && row(1500));tree.getBoundingClientRect();
      result.refresh.push(Math.round(performance.now()-t));await wait(100);
      await locate(i);
      const neighbor=i*10,keep=row(neighbor);
      if(!keep)throw Error('missing neighbor '+neighbor);
      const start=performance.now();row(i).querySelector('.btn-file-delete').click();$('treeFileApply').click();
      await until(()=>!row(i)&&!$('treeFileApply').disabled);
      if(keep!==row(neighbor))throw Error('replaced adjacent row '+neighbor);
      if(document.activeElement!==keep.querySelector('.file-tree-row'))throw Error('focus after delete '+i);
      tree.getBoundingClientRect();result.remove.push(Math.round(performance.now()-start));result.reused=true;
    }
    await locate(1500);await locate(10);
    measurement=false; $('btnModeWorkbench').click();
    result.reads=0;
    const encode=FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL=function(...args){result.reads++;return encode.apply(this,args)};
    const file=new File([new Uint8Array(512*1024)],'fixture.png',{type:'image/png'});

    const list=$('attachmentChipList'),input=$('taskFileInput');
    for(let i=0;i<3;i++){
      const dt=new DataTransfer();for(let j=0;j<80;j++)dt.items.add(file);
      const start=performance.now();input.files=dt.files;input.dispatchEvent(new Event('change'));
      await until(()=>list.childElementCount===80);list.getBoundingClientRect();
      list.querySelector('button').click();$('btnClearAttachment').click();
      result.chips.push(Math.round(performance.now()-start));await wait(100);
    }
    result.remaining=list.childElementCount;FileReader.prototype.readAsDataURL=encode;
    if(result.native){
      await report('large write');
      const path='notes/doc1500.md',content='A'.repeat(1152*1024)+'中文\n"end"';
      const original=await zan.invoke('wb_read_file',{path});
      if(!original?.ok)throw Error('read fixture');
      try{
        const [saved,read]=await Promise.all([zan.invoke('wb_write_file',{path,content}),zan.invoke('wb_read_file',{path})]);
        result.largeOrdered=!!saved?.ok && read?.content===content;
      }finally{
        if(!(await zan.invoke('wb_write_file',{path,content:original.content}))?.ok)throw Error('restore fixture');
      }
      await report('markdown');
      const table='| 序号 | 积分 | 说明 |\n|---|---:|---|\n'+
        Array.from({length:2000},(_,i)=>`| ${i} | ${20*i} | 验收 **结果** 与 \`reward_points\` |`).join('\n');
      try {
        if(!(await zan.invoke('wb_write_file',{path,content:table}))?.ok)throw Error('table fixture');
        await ZanEditor.openFile(path,1,1);
        const view=name=>document.querySelector(`#mdBar [data-view="${name}"]`).click();
        const preview=$('mdPreview'),body=$('mdBody');
        view('preview');view('source');
        await wait(120);
        if(body.childNodes.length || !preview.hidden)throw Error('cancelled Markdown replaced source');
        result.markdown=[];
        for(let round=0;round<3;round++) {
          const start=performance.now();
          let last=start,gap=0;
          const timer=setInterval(()=>{const now=performance.now();gap=Math.max(gap,now-last);last=now},8);
          try {
            view('preview');
            const windowState=zan.invoke('__get_window_state').then(r=>{
              if(typeof r?.isMaximized!=='boolean')throw Error('missing window reply during preview');
              return Math.round(performance.now()-start);
            });
            await until(()=>!preview.hasAttribute('aria-busy'));
            void preview.scrollHeight;
            const readyMs=Math.round(performance.now()-start);
            await wait(80);
            result.markdown.push({readyMs,windowMs:await windowState,maxTickMs:Math.round(gap),rows:body.querySelectorAll('tbody tr').length});
          }finally{clearInterval(timer)}
          view('source');await wait(120);
        }
      }finally{
        await ZanEditor.openFile('src/App.zan');
        if(!(await zan.invoke('wb_write_file',{path,content:original.content}))?.ok)throw Error('restore table fixture');
      }
      await report('map');
      const unit='src/MapFixture.zan',draw=$('mapDrawing'),query=$('mapQuery');
      try {
        // Exercise the real relation index in memory without adding files to the workspace.
        const methods=Array.from({length:320},(_,i)=>`void Step${i}(){ Step${(i+1)%320}(); Step${(i+2)%320}(); }`);
        ZanRelations.update(unit,`class MapFixture {\n${methods.join('\n')}\n}`);
        const start=performance.now();
        let last=start,max=0;
        const tick=setInterval(()=>{const t=performance.now();max=Math.max(max,t-last);last=t},8);
        try{
          $('btnProjectMap').click();
          $('mapLevel').value='method';$('mapLevel').dispatchEvent(new Event('change'));
          const windowState=zan.invoke('__get_window_state').then(r=>{
            if(typeof r?.isMaximized!=='boolean')throw Error('missing window reply during graph');
            return Math.round(performance.now()-start);
          });
          await until(()=>draw.querySelector('canvas')?.width>300);
          const readyMs=Math.round(performance.now()-start);
          $('mapHeat').click();await until(()=>draw.querySelector('canvas')?.width>300);
          $('mapCalls').click();
          const layerStart=performance.now();
          $('mapLayout').value='layers';$('mapLayout').dispatchEvent(new Event('change'));
          await until(()=>draw.querySelector('canvas')?.height>300 && draw.firstElementChild.getAttribute('aria-label')?.includes('分层调用图'));
          const layerMs=Math.round(performance.now()-layerStart);
          query.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
          await until(()=>$('mapFit').textContent==='100%' && document.activeElement===draw.firstElementChild);
          $('mapLayout').value='auto';$('mapLayout').dispatchEvent(new Event('change'));
          query.focus();
          for(const term of ['Step','Step3','Step31','Step319']){
            query.value=term;query.dispatchEvent(new Event('input'));await wait(12);
          }
          await until(()=>!draw.hasAttribute('aria-busy') && $('mapInfo').querySelector('h2')?.textContent==='MapFixture.Step319()');
          result.graph={readyMs,layerMs,windowMs:await windowState,maxTickMs:Math.round(max),
            nodes:draw.querySelectorAll('[data-node]').length,focus:document.activeElement===query};
        }finally{clearInterval(tick)}
      }finally{
        $('mapClose').click();ZanRelations.remove(unit);
      }
      let aborted=false;
      zan.on('task_aborted',()=>{aborted=true});
      const start=performance.now();
      if(!(await zan.invoke('dispatchAction','abort_task'))?.ok)throw Error('abort request failed');
      await until(()=>aborted);result.abortAck=Math.round(performance.now()-start);
    }
  } catch(e){result.error=String(e)}
  await report('done');
  window.measured=result;
})();
