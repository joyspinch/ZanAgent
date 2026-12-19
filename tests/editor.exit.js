// Loaded only by the isolated -ExitGuard and -ExitDuringPreview WebView2 fixtures.
(async()=>{
  const previewOnly=document.currentScript.hasAttribute('data-exit-during-preview');
  const el=id=>document.getElementById(id),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async check=>{for(let i=0;i<200;i++){if(await check())return;await wait(40)}throw Error('timeout '+check)};
  const rpc=(method,params)=>zan.invoke(method,params);
  const root=(await rpc('wb_workspace_info',{})).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const phase=content=>rpc('wb_write_file',{path:'phase.txt',content});
  const dialog=el('tabCloseDialog'),click=id=>el(id).click();
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  // After the one-shot 'ready' handshake, reuse changed.txt for bounded
  // diagnostics. Never queue behind a diagnostic write or replay a failed one.
  const now=()=>Math.round(performance.now());
  const events=[];
  let sending=false, pendingTrace='', holdTrace=false;
  function flushTrace(){
    if(holdTrace || sending || !pendingTrace)return;
    const content=pendingTrace;
    pendingTrace='';sending=true;
    try {
      rpc('wb_write_file',{path:'changed.txt',expectedRoot:root,content})
        .catch(()=>{}).finally(()=>{sending=false;flushTrace()});
    } catch {sending=false;}
  }
  function trace(event,publish=true){
    events.push(`${now()} ${event}`);
    if(events.length>48)events.shift();
    if(!publish)return;
    pendingTrace='exit1\n'+events.join('\n');
    queueMicrotask(flushTrace);
  }
  async function waitPreview(stage,target){
    const start=now();
    let last, polls=0, maxRpc=0, inFlight=false;
    const summary=()=>{
      const state=['idle','building','running','stopping','cancelled','error','exited'].includes(last?.phase)?last.phase:'unknown';
      return `${stage} target=${target} last=${state} pid=${Number.isInteger(last?.pid)?last.pid:0} polls=${polls} ms=${now()-start} maxrpcms=${maxRpc} pending=${+inFlight}`;
    };
    // A hung status request can outlive the host deadline without throwing.
    const progress=setInterval(()=>trace(summary()),2000);
    try {
      await until(async()=>{
        const sent=now();
        polls++;inFlight=true;
        try {last=await rpc('wb_designer_preview_status',{});}
        finally {inFlight=false;maxRpc=Math.max(maxRpc,now()-sent);}
        if(stage!=='shutdown' && last.phase==='error' && target!=='error')throw Error(last.message+' '+last.output);
        return last.phase===target && (!['building','running'].includes(target) || last.pid>0);
      });
      // Avoid additional files-lane requests between a PID observation and its handshake.
      trace(summary(),false);
      return last;
    } catch(error) {
      error.message=summary()+' '+error.message;
      throw error;
    } finally {clearInterval(progress);}
  }
  function observeClose(){
    const invoke=zan.invoke, requestExit=ZanEditor.requestExit, confirm=window.confirm;
    zan.invoke=function(method,args){
      const op=method==='wb_editor_recovery' && ['put','drop','list'].includes(args?.op)?'draft-'+args.op:
        ['wb_lsp_open','wb_lsp_change','wb_lsp_save','wb_lsp_save_batch'].includes(method)?method:null;
      if(!op)return invoke.apply(this,arguments);
      const start=now();
      const saving=op==='wb_lsp_save' || op==='wb_lsp_save_batch';
      trace(op+' begin'+(saving?' tracepending='+Number(sending):''));
      const result=invoke.apply(this,arguments);
      result.then(r=>{
        if(saving && r?.ok)holdTrace=false;
        trace(`${op} ${r?.ok?'ok':r?.conflict?'conflict':r?.agentActive?'agent-active':
          r?.pendingSave?'pending-save':r?.retry?'retry':'failed'} ms=${now()-start}`);
      },()=>trace(`${op} rejected ms=${now()-start}`));
      return result;
    };
    window.confirm=function(message){
      trace(String(message).includes('草稿处理超时')?'draft-timeout':'confirm');
      flushTrace();
      const answer=confirm.apply(this,arguments);
      trace('answer='+Number(answer));
      return answer;
    };
    ZanEditor.requestExit=function(approve,message){
      trace('request-exit');
      return requestExit.call(this,()=>{
        trace('approve');
        const result=approve();
        trace('approve-return');
        return result;
      },message);
    };
    const hint=el('tabCloseHint');
    new MutationObserver(()=>{
      if(hint.classList.contains('invalid')){holdTrace=false;trace('save-invalid');}
    }).observe(hint,{attributes:true,attributeFilter:['class']});
    dialog.addEventListener('close',()=>trace('dialog-closed'),{once:true});
    el('tabCloseSave').addEventListener('click',()=>trace('save-click'),{capture:true,once:true});
  }
  async function verifyFullWorkflow(path){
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
    const invoke=zan.invoke;
    // A programmatic edit can land while confirmation is pending. Accepting
    // the old question must authorize neither the old nor the new buffer.
    ed.setValue('确认前\r\n');
    const external='外部版本\r\n', latest='确认时继续输入\r\n';
    check((await rpc('wb_write_file',{path:scratch,content:external,expectedRoot:root})).ok,'external edit failed');
    const attempts=[];
    let questions=0;
    try {
      zan.invoke=(method,params)=>{
        if (method==='wb_lsp_save' && params.path===scratch) attempts.push(!!params.force);
        return invoke(method,params);
      };
      window.confirm=message=>{
        check(message.includes('覆盖'),'expected overwrite question');
        questions++;
        ed.setValue(latest);ed.setSelection(new monaco.Selection(1,2,1,5));ed.focus();
        return true;
      };
      check(!await ZanEditor.saveActiveFile() && questions===1 && attempts.length===1 && !attempts[0] &&
        (await disk()).content===external && ZanEditor.isFileDirty(scratch) && ed.getValue()===latest &&
        ed.getSelection().startColumn===2 && ed.getSelection().endColumn===5 && ed.hasTextFocus(),
        'confirmation consumed a newer edit or issued a forced write');
    } finally {zan.invoke=invoke;window.confirm=confirm;}
    ZanEditor.closeTab(scratch);await until(()=>dialog.open);click('tabCloseDiscard');
    await until(()=>!dialog.open);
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
    let writes=0, dropped=false, receipt, next;
    zan.invoke=async(method,params)=>{
      if (method==='wb_lsp_save' && params.path===scratch && ++writes===2) next=params;
      const result=await invoke(method,params);
      if(method==='wb_lsp_save' && params.path===scratch && writes===1 && result.ok && !dropped) {
        dropped=true;receipt=result;
        throw Error('simulated lost acknowledgement');
      }
      return result;
    };
    window.confirm=()=>false;
    try {
      ed.setValue('写入后回执丢失');
      check(await ZanEditor.saveActiveFile() && dropped && writes===1 && !ZanEditor.isFileDirty(scratch) &&
        (await disk()).content===ed.getValue(),'lost acknowledgement caused duplicate or uncertain write');
      const confirmed=await disk();
      check(receipt.bom===false && confirmed.bom===false && confirmed.rawDigest===confirmed.digest &&
        receipt.rawDigest===confirmed.rawDigest && receipt.digest===confirmed.digest && !!confirmed.digest,
        'missing plain UTF-8 byte version on real write or readback');
      ed.setValue('继续编辑');
      check(await ZanEditor.saveActiveFile() && writes===2 && (await disk()).content===ed.getValue(),
        'read-back digest not used on next save');
      check(next.expectedRaw===confirmed.rawDigest && next.expectedDigest===confirmed.digest,
        'next save lost the confirmed byte version');
    } finally { zan.invoke=invoke;window.confirm=confirm; }
    await verifyDesigner({root, rpc, el, until, click, check, ed, waitPreview});
    trace('designer-complete',false);
    return ed;
  }
  try {
    const path='src/App.zan';
    await until(()=>window.ZanEditor?.getActivePath()===path);
    let ed;
    if(previewOnly){
      click('btnModeDesigner');
      ZanDesigner.loadTemplate('blank');
      click('btnModeEditor');
      ed=monaco.editor.getEditors()[0];
    } else ed=await verifyFullWorkflow(path);
    const checkout='src/Checkout.zan';
    await ZanEditor.openFile(checkout);
    const original=ed.getValue();
    if(previewOnly)check(ZanEditor.getActivePath()===checkout && original.includes('class Checkout'),'Checkout not active');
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
    const newline=previewOnly?'\r\n':'\n';
    ed.setValue(ed.getValue()+newline+'// review');
    click('btnClose');await until(()=>dialog.open);click('tabCloseDiscard');
    check(dialog.open && el('tabCloseSave').hidden,'missing second confirmation for message');
    input.value='更新后的消息';click('tabCloseDiscard');await wait(100);
    check(!dialog.open && ZanEditor.hasDirtyFiles() && ed.getValue().includes('review'),'stale discard accepted');
    input.value='';
    ed.setValue(ed.getValue()+newline+'// saved before exit');
    if(previewOnly){
      const pending=original+'\r\n// review\r\n// saved before exit';
      ed.setSelection(new monaco.Selection(1,7,1,15));ed.focus();
      click('btnClose');await until(()=>dialog.open);
      check(el('tabCloseList').textContent===checkout && document.activeElement===el('tabCloseCancel') &&
        !el('tabCloseSave').hidden,'unsafe Checkout close default');
      click('tabCloseCancel');
      await until(()=>!dialog.open && ed.hasTextFocus());
      check(ed.getValue()===pending && ZanEditor.isFileDirty(checkout) &&
        ed.getSelection().equalsSelection(new monaco.Selection(1,7,1,15)),'cancel lost Checkout draft or selection');
      await until(()=>el('editorRecovery').textContent==='草稿已备份');
      const recovery=(op,args)=>rpc('wb_editor_recovery',{op,expectedRoot:root,...args});
      const copies=(await recovery('list')).items;
      check(copies?.length===1 && copies[0].path===checkout,'missing Checkout recovery copy');
      const {id,version}=copies[0];
      const copy=await recovery('get',{id,version});
      const disk=await rpc('wb_read_file',{path:checkout,withDigest:true,expectedRoot:root});
      check(copy.ok && copy.content===pending && disk.ok && disk.content===original &&
        !!disk.rawDigest && copy.rawBase===disk.rawDigest,'cancel saved or lost pending Checkout bytes');
      trace('cancel-and-draft-verified',false);
    }
    // wb_write_file takes the same workspace writer as wb_lsp_save. Keep
    // diagnostics in memory through confirmation, save and any read-back.
    holdTrace=true;
    const generated=ZanDesigner.getGeneratedCode();
    const preview=await rpc('wb_designer_preview',{...generated,expectedRoot:root});
    check(preview.ok,'preview before app exit');
    const compiling=await waitPreview('shutdown','building');
    if(previewOnly)check(preview.started && preview.ticket && preview.ticket===compiling.ticket &&
      preview.className===generated.className,'wrong preview session');
    await phase('shutdown '+compiling.pid);
    await until(async()=>(await rpc('wb_read_file',{path:'confirmed.txt'})).content==='shutdown '+compiling.pid);
    observeClose();
    click('btnClose');await until(()=>dialog.open);
    check(!el('tabCloseSave').hidden,'save unavailable');
    if(previewOnly){
      const live=await rpc('wb_designer_preview_status',{});
      check(el('tabCloseList').textContent===checkout && !el('tabCloseSave').disabled &&
        live.phase==='building' && live.ticket===preview.ticket && live.pid===compiling.pid,
        'expected only Checkout and the same live compiler before save');
      trace('compiler-verified');
    }
    await phase('done');
    trace('done-ack');
    click('tabCloseSave');
  } catch(e) { await phase('FAIL '+e.message+' toast='+el('workbenchToast')?.textContent+' reload='+zan.window.canReload()) }
})();
