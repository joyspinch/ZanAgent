// Loaded only by the isolated -ExitGuard WebView2 fixture.
(async()=>{
  const el=id=>document.getElementById(id),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async check=>{for(let i=0;i<200;i++){if(await check())return;await wait(40)}throw Error('timeout '+check)};
  const rpc=(method,params)=>zan.invoke(method,params);
  const root=(await rpc('wb_workspace_info',{})).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const phase=content=>rpc('wb_write_file',{path:'phase.txt',content});
  const dialog=el('tabCloseDialog'),click=id=>el(id).click();
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  try {
    const path='src/App.zan';
    await until(()=>window.ZanEditor?.getActivePath()===path);
    if (!sessionStorage.exitGuardLoaded) {
      sessionStorage.exitGuardLoaded='clean';
      await phase('clean');
      await wait(8000);
      throw Error('clean page failed to reload');
    }
    check(sessionStorage.exitGuardLoaded==='clean' && performance.getEntriesByType('navigation')[0].type==='reload','unexpected reload');
    sessionStorage.exitGuardLoaded='dirty';
    const ed=monaco.editor.getEditors()[0];
    const draft=ed.getValue().replace('Pay(3)','Pay(5)');
    ed.setValue(draft);ed.setSelection(new monaco.Selection(4,9,4,12));ed.focus();
    await phase('dirty');
    await until(()=>dialog.open);
    check(el('tabCloseList').textContent===path && document.activeElement===el('tabCloseCancel'),'missing safe default');
    click('btnClose');click('tabCloseCancel');await wait(150);
    check(!dialog.open && ed.getValue()===draft && ed.getSelection().startColumn===9 && ed.hasTextFocus(),'cancel lost editor selection');
    await phase('watch');
    await until(()=>el('workbenchToast')?.textContent.includes('暂停界面热刷新'));
    check(ed.getValue()===draft && ed.getSelection().endColumn===12,'asset reload lost draft');
    await phase('replace');
    await until(async()=>(await rpc('wb_read_file',{path:'changed.txt'})).content==='ready');
    const snapshot=await rpc('wb_read_file',{path});
    check(snapshot.content.includes('Pay(7)'),'external edit missing');
    let asked=0;
    const confirm=window.confirm;
    window.confirm=()=>{asked++;return false};
    try { await ZanEditor.saveActiveFile() } finally { window.confirm=confirm }
    check(asked===1 && ZanEditor.isFileDirty(path) && ed.getValue()===draft,'ordinary save missed conflict');
    const wrong=await rpc('wb_lsp_save',{path,content:'wrong',expectedRoot:root+'/other'});
    check(!wrong.ok,'different workspace accepted');
    click('btnClose');await until(()=>dialog.open);click('tabCloseSave');
    await until(()=>el('tabCloseHint').classList.contains('invalid'));
    check((await rpc('wb_read_file',{path})).content===snapshot.content,'save on exit overwrote external edit');
    click('tabCloseCancel');
    ZanEditor.closeTab(path);click('tabCloseDiscard');
    const scratch='src/Notes.txt';
    const disk=async()=>rpc('wb_read_file',{path:scratch,withDigest:true});
    await rpc('wb_write_file',{path:scratch,content:'original'});
    await ZanEditor.openFile(scratch);
    ed.setValue('replacement');
    await rpc('wb_delete_file',{path:scratch});
    window.confirm=msg=>{check(msg.includes('重新创建'),'missing file not distinguished');return false};
    try { await ZanEditor.saveActiveFile() } finally { window.confirm=confirm }
    check(!(await disk()).ok && ZanEditor.isFileDirty(scratch),'deleted file silently recreated');
    window.confirm=()=>true;
    try { await ZanEditor.saveActiveFile() } finally { window.confirm=confirm }
    check((await disk()).content==='replacement','explicit recreation failed');
    const before=await disk();
    await rpc('wb_write_file',{path:scratch,content:'external'});
    const stale=await rpc('wb_lsp_save',{path:scratch,expectedDigest:before.digest,content:'old'});
    check(stale.conflict && stale.diskDigest,'first conflict missing');
    await rpc('wb_write_file',{path:scratch,content:'even newer'});
    const retry=await rpc('wb_lsp_save',{path:scratch,force:true,expectedDigest:stale.diskDigest,content:'old'});
    check(retry.conflict && (await disk()).content==='even newer','stale confirmation overwrote file');
    ZanEditor.closeTab(scratch);
    await ZanEditor.openFile(scratch);
    ed.setValue('first');
    const first=ZanEditor.saveActiveFile();
    ed.setValue('second');
    click('btnClose');
    check(!dialog.open && !zan.window.canReload(),'close allowed during save');
    check(!await first && (await disk()).content==='first' && ed.getValue()==='second' && ZanEditor.isFileDirty(scratch),'edit during save lost');
    const second=ZanEditor.saveActiveFile();
    ed.setValue('third');
    const third=ZanEditor.saveActiveFile();
    check(!await second && await third && (await disk()).content==='third','queued second save lost');
    // Only drop the acknowledgement. Exercise the real native write and digest read-back.
    const invoke=zan.invoke;
    let writes=0, dropped=false;
    zan.invoke=async(method,params)=>{
      const result=await invoke(method,params);
      if(method==='wb_lsp_save' && params.path===scratch && ++writes===1 && result.ok) {
        dropped=true;
        throw Error('simulated lost acknowledgement');
      }
      return result;
    };
    window.confirm=()=>false;
    try {
      ed.setValue('写入后回执丢失');
      check(await ZanEditor.saveActiveFile() && dropped && writes===1 && !ZanEditor.isFileDirty(scratch) &&
        (await disk()).content===ed.getValue(),'lost acknowledgement caused duplicate or uncertain write');
      ed.setValue('继续编辑');
      check(await ZanEditor.saveActiveFile() && writes===2 && (await disk()).content===ed.getValue(),
        'read-back digest not used on next save');
    } finally { zan.invoke=invoke;window.confirm=confirm; }
    await verifyDesigner({root, rpc, el, until, click, check, ed});
    await ZanEditor.openFile('src/Checkout.zan');
    const input=el('taskMessageInput');
    const transfer=new DataTransfer();
    transfer.items.add(new File(['example'],'sample.txt',{type:'text/plain'}));
    el('taskFileInput').files=transfer.files;
    el('taskFileInput').dispatchEvent(new Event('change'));
    click('btnClose');await until(()=>dialog.open);
    check(el('tabCloseList').textContent.includes('附件 1 个'),'pending attachment omitted');
    click('tabCloseCancel');
    check(el('attachmentChipList').childElementCount===1,'attachment lost on cancel');
    click('btnClearAttachment');
    input.value='保留草稿';input.setSelectionRange(1,3);
    click('btnClose');await until(()=>dialog.open);
    check(!el('tabCloseSave').getClientRects().length && el('tabCloseHint').textContent.includes('未发送'),'draft offered as file');
    click('tabCloseCancel');
    check(input.value==='保留草稿' && input.selectionStart===1 && input.selectionEnd===3,'draft or selection lost');
    ed.setValue(ed.getValue()+'\n// review');
    click('btnClose');await until(()=>dialog.open);click('tabCloseDiscard');
    check(dialog.open && el('tabCloseSave').hidden,'missing second confirmation for message');
    input.value='更新后的消息';click('tabCloseDiscard');await wait(100);
    check(!dialog.open && ZanEditor.hasDirtyFiles() && ed.getValue().includes('review'),'stale discard accepted');
    input.value='';
    ed.setValue(ed.getValue()+'\n// saved before exit');
    const preview=await rpc('wb_designer_preview',{...ZanDesigner.getGeneratedCode(),expectedRoot:root});
    check(preview.ok,'preview before app exit');
    let compiling;
    await until(async()=>{
      compiling=await rpc('wb_designer_preview_status',{});
      return compiling.phase==='building' && compiling.pid>0;
    });
    await phase('shutdown '+compiling.pid);
    await until(async()=>(await rpc('wb_read_file',{path:'confirmed.txt'})).content==='shutdown '+compiling.pid);
    click('btnClose');await until(()=>dialog.open);
    check(!el('tabCloseSave').hidden,'save unavailable');
    await phase('done');
    click('tabCloseSave');
  } catch(e) { await phase('FAIL '+e.message+' toast='+el('workbenchToast')?.textContent+' reload='+zan.window.canReload()) }
})();
