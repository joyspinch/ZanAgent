'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');

// Last in the isolated loopback fixture. Reuse the two writes from the history
// check. An unsafe host may really commit both, so never retry a failed case.
module.exports=async function checkDraftCommit(page,{
  main,peer,turn,projectId,sessionId,endpoint,command,snapshot,checkpoints,composer,editor,manual,disk,original
}){
  const input=page.locator('#taskMessageInput');
  const boxes=page.locator('.vfs-dirty-checkbox');
  const selected=()=>boxes.evaluateAll(list=>list.filter(box=>box.checked).map(box=>box.value).sort());
  const pair=[main,peer];
  const initialText=original[0].toString('utf8');
  const committedBytes=[Buffer.from(`-- primary_v${turn}\n`),Buffer.from(`// peer_v${turn}\n`),original[2]];
  const before=await snapshot(),points=await checkpoints();
  assert.deepEqual(before.files,pair);
  assert.ok(before.diff.includes(`primary_v${turn}`) && before.diff.includes(`peer_v${turn}`));
  assert.equal(points.at(-1).dirtyCount,2);
  assert.ok(equal(disk(),original) && equal(await editor(),manual));
  assert.equal(await page.evaluate(path=>ZanEditor.isFileDirty(path),peer),false);
  await page.click('#btnModeEditor');
  const undoState=()=>page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0],model=ed.getModel();
    return {id:model.id,version:model.getVersionId(),alt:model.getAlternativeVersionId(),
      focused:ed.hasTextFocus(),canUndo:model.canUndo?.(),canRedo:model.canRedo?.()};
  });
  assert.ok(await page.evaluate(path=>ZanEditor.openFile(path),peer));
  const clean=await editor(),peerModel=await undoState();
  assert.ok(clean.path===peer && !clean.dirty && clean.text===original[1].toString('utf8'));
  assert.ok(await page.evaluate(path=>ZanEditor.openFile(path),main));
  const active=await editor(),base=await undoState();
  assert.ok(active.path===main && active.dirty && active.text===manual.text && base.id!==peerModel.id);
  // Do not activate the peer to inspect it. Tab activation can itself read disk.
  async function backgroundPeer(expected){
    const state=await page.evaluate(({id,path})=>{
      const model=monaco.editor.getModels().find(m=>m.id===id);
      const tab=[...document.querySelectorAll('#editorTabsBar .editor-tab')].find(el=>el.dataset.path===path);
      return {background:!!tab && !tab.classList.contains('active'),dirty:ZanEditor.isFileDirty(path),
        text:model?.getValue(),active:ZanEditor.getActivePath()};
    },{id:peerModel.id,path:peer});
    assert.deepEqual(state,{background:true,dirty:false,text:expected.toString('utf8'),active:main});
  }
  // Multiple characters can create intermediate undo groups despite the
  // surrounding stops. A single real key gives Ctrl+Z one unambiguous edit.
  async function typeEdit(key,text){
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.focus();
      ed.setPosition({lineNumber:1,column:4});
      ed.pushUndoStop();
    });
    await page.keyboard.press(key);
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.pushUndoStop();
      ed.setSelection(new monaco.Selection(1,15,1,4));
    });
    const doc=await editor();
    assert.ok(doc.path===main && doc.dirty && doc.text===text.slice(0,3)+key+text.slice(3));
    return doc;
  }
  const edited=await typeEdit('x',manual.text);
  console.log('Draft undo stops before/after',base,await undoState());
  await undo('control');
  await page.keyboard.press('Control+y');
  await page.waitForFunction(text=>ZanEditor.getActiveFile().content===text,edited.text);
  await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0];
    ed.pushUndoStop();
    ed.setSelection(new monaco.Selection(1,15,1,4));
  });
  assert.ok(equal(edited,await editor()),'Ctrl+Y did not restore the manual edit');
  console.log('Draft control redo=true',await undoState());
  async function openDiff(){
    await page.click('#btnModeWorkbench');
    if(await page.locator('.sidebar-right.collapsed').count()) await page.click('#btnToggleRightSidebar');
    await page.click('.inspector-tab[data-pane="diff"]');
  }
  await openDiff();
  for(const file of pair) await page.locator(`.vfs-dirty-checkbox[value="${file}"]`).check();
  assert.deepEqual(await selected(),pair);
  const calls=[];
  function observe(req){
    const value=command(req);
    if(/^(review_changes|commit_selected_files|commit_disk|send_task_message):/.test(value)) calls.push(req);
  }
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const notices=await page.evaluateHandle(()=>{
    const events=[],toast=document.querySelector('#workbenchToast');
    const observer=new MutationObserver(()=>{
      if(!toast.hidden) events.push({level:toast.dataset.level,text:toast.textContent});
    });
    observer.observe(toast,{childList:true});
    return {events,observer};
  });
  const receipts=async start=>{
    // Both the dashboard and commits use the Agent lane. Drain earlier work
    // even when the UI rejected the operation locally without a write RPC.
    assert.equal(await page.evaluate(async()=> (await zan.invoke('getDashboardState',{historyPage:1})).activeSessionId),sessionId);
    await page.waitForFunction(()=>!document.querySelector('#btnSendTaskMsg').disabled &&
      !document.querySelector('#btnRollbackReset').disabled &&
      !/保存中|检查中/.test(document.querySelector('#btnCommitSelected').textContent+document.querySelector('#btnReviewSelected').textContent));
    return Promise.all(calls.slice(start).map(async req=>{
      const value=command(req),split=value.indexOf(':'),response=await req.response();
      assert.equal(response?.status(),200);
      return {name:value.slice(0,split),request:JSON.parse(value.slice(split+1)),result:await response.json()};
    }));
  };
  function scope(request,paths){
    assert.equal(request.projectId,projectId);
    assert.equal(request.sessionId,sessionId);
    assert.equal(request.revision,before.revision);
    assert.deepEqual(request.paths.split('|').sort(),paths);
  }
  async function review(paths){
    assert.deepEqual(await selected(),paths);
    const start=calls.length;
    await page.click('#btnReviewSelected');
    const list=await receipts(start);
    assert.equal(list.length,1);
    const [{name,request,result}]=list;
    assert.equal(name,'review_changes');
    scope(request,paths);
    assert.ok(result.ok && result.committed===0 && result.report.blockCount===0);
    await page.locator('#draftReview').filter({hasText:'0 处需修复'}).waitFor();
    assert.ok(equal(await snapshot(),before) && equal(await checkpoints(),points),'review changed draft or history');
    assert.ok(equal(disk(),original) && equal(await editor(),edited),'review changed disk or Monaco');
    assert.deepEqual(await selected(),paths);
    console.log(`Draft review selected=${paths.length} blocked=0 committed=0 diskSame=true dirty=${edited.dirty}`);
  }
  async function undo(stage='disjoint'){
    await page.click('#btnModeEditor');
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.waitForFunction(()=>monaco.editor.getEditors()[0].hasTextFocus());
    const prior=await undoState();
    await page.keyboard.press('Control+z');
    const immediate=await editor();
    if(immediate.text!==manual.text) await page.waitForFunction(text=>ZanEditor.getActiveFile().content===text,manual.text);
    const undone=await editor();
    const restored=undone.path===main && undone.text===manual.text && undone.dirty;
    console.log(`Draft commit undo ${stage} immediate=${immediate.text===manual.text} restoredPriorUnsaved=${restored} `+
      `dirty=${undone.dirty} stillEdited=${undone.text===edited.text} before=${JSON.stringify(prior)} after=${JSON.stringify(await undoState())}`);
    assert.ok(restored,'Ctrl+Z did not restore the prior unsaved buffer');
  }
  async function reject(slash){
    const label=slash?'slash':'selected';
    const checked=await selected();
    assert.deepEqual(checked,pair);
    await input.fill(slash?'/commit':'仍在编辑的消息');
    if(slash) await input.press('Escape');
    await input.press('Shift+ArrowLeft');
    const typing=await composer();
    assert.ok(typing.focused && typing.start<typing.end);
    const start=calls.length,index=await notices.evaluate(log=>log.events.length);
    let dialogs=0;
    const dismiss=dialog=>{++dialogs;return dialog.dismiss();};
    page.on('dialog',dismiss);
    try {
      if(slash) await input.press('Enter');
      else await page.click('#btnCommitSelected');
    } finally { page.off('dialog',dismiss); }
    const list=await receipts(start);
    const after=await snapshot(),files=disk(),buffer=await editor(),current=await composer();
    const warnings=await notices.evaluate((log,i)=>log.events.slice(i),index);
    const conflict=warnings.some(event=>['warning','error'].includes(event.level) &&
      event.text.replaceAll('\\','/').includes(main) && /未保存|手动|编辑器/.test(event.text));
    const sameDraft=after.revision===before.revision && equal(after.files,before.files) &&
      after.diff===before.diff && equal(await checkpoints(),points);
    const sameInput=current.text===typing.text && current.start===typing.start && current.end===typing.end;
    const sameDisk=equal(files,original);
    console.log(`Draft commit ${label} selected=${checked.length} rpc=${list.length} action=${list[0]?.name} dialogs=${dialogs} `+
      `slash=${list[0]?.request.message==='/commit'} ok=${list[0]?.result.ok} `+
      `committed=${list[0]?.result.committed} revision=${before.revision}->${after.revision} drafts=${before.files.length}->${after.files.length} `+
      `mainSame=${files[0].equals(original[0])} peerSame=${files[1].equals(original[1])} draftSame=${sameDraft} `+
      `bufferAndSelectionSame=${equal(buffer,edited)} inputAndSelectionSame=${sameInput} focused=${current.focused} conflictPath=${conflict}`);
    if(!sameDisk || !sameDraft){
      for(const [i,path] of pair.entries()){
        console.log(`Draft commit ${label} path=${path} sha256=${hash(original[i])}->${hash(files[i])} matchesAgent=${files[i].equals(committedBytes[i])}`);
      }
      const undoError=await undo(label).then(()=>'',error=>error.message);
      assert.fail(`${label}: overlapping commit changed disk or Agent drafts${undoError?' / '+undoError:''}`);
    }
    assert.equal(dialogs,0,label+' prompted despite overlap');
    assert.equal(list.length,0,label+' must refuse locally');
    assert.ok(conflict,label+' missing unsaved conflict path');
    assert.ok(equal(buffer,edited) && sameInput,label+' lost edit, input or selection');
    assert.ok(current.focused,label+' input lost focus');
    assert.deepEqual(await selected(),pair);
    assert.ok(equal(after.history,before.history),label+' rejected commit changed history');
    console.log(`PASS Draft commit ${label} refused overlap, both drafts and manual input retained`);
  }
  async function commitWhileTyping(after,files){
    // Remove only the test edit from checkDraftReview, leaving its undo entry.
    // This makes the original model eligible for /commit without saving it.
    const suffix='\n// unsaved editor change';
    assert.equal(manual.text,initialText+suffix);
    const removed=await page.evaluate(offset=>{
      const ed=monaco.editor.getEditors()[0],model=ed.getModel();
      ed.pushUndoStop();
      ed.setSelection(monaco.Range.fromPositions(model.getPositionAt(offset),model.getFullModelRange().getEndPosition()));
      return model.getValueInRange(ed.getSelection());
    },initialText.length);
    assert.equal(removed,suffix);
    await page.keyboard.press('Backspace');
    await page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
    const ready=await editor();
    assert.ok(ready.path===main && ready.text===initialText && !ready.dirty);
    assert.equal((await undoState()).id,base.id);
    await openDiff();
    assert.equal(await boxes.count(),1);
    assert.deepEqual(await selected(),[]);
    const remaining=await checkpoints(),start=calls.length;
    await input.fill('/commit');
    await input.press('Escape');
    await input.press('Shift+ArrowLeft');
    const pending=await composer();
    assert.ok(pending.focused && pending.start<pending.end);
    let approved=false,attempts=0,interceptError,native,typing,edit,version;
    async function confirm(accept){
      const modal=page.waitForEvent('dialog'),pressed=input.press('Enter');
      const dialog=await modal;
      try {
        assert.equal(dialog.type(),'confirm');
        const text=dialog.message().replaceAll('\\','/');
        assert.match(text,/全部\s*1\s*项/);
        assert.ok(text.includes('【写入】'+main) && !text.includes(peer),'wrong /commit confirmation scope');
        assert.equal(calls.length,start,'commit before confirmation');
        assert.ok(equal(disk(),files) && equal(await snapshot(),after),'state changed during confirmation');
      } catch(error) { await dialog.dismiss();await pressed;throw error; }
      if(!accept){
        await dialog.dismiss();
        await pressed;
        return;
      }
      approved=true;
      const [req]=await Promise.all([page.waitForRequest(isCommit),dialog.accept(),pressed]);
      return req;
    }
    const isCommit=req=>/^(send_task_message|commit_selected_files|commit_disk):/.test(command(req));
    async function intercept(route){
      const req=route.request();
      if(!isCommit(req)) return route.continue();
      // Forward only one confirmed write. Hold the actual native response,
      // not the request, until both edits have reached the workbench.
      if(++attempts!==1 || !approved) return route.abort('failed');
      try {
        const raw=command(req);
        assert.ok(raw.startsWith('send_task_message:{'));
        const {message,projectId:p,sessionId:s,revision}=JSON.parse(raw.slice(raw.indexOf(':')+1));
        assert.deepEqual({message,p,s,revision},{message:'/commit',p:projectId,s:sessionId,revision:after.revision});
        const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:15000});
        assert.equal(response.status(),200);
        const result=await response.json();
        assert.ok(result.ok && result.finalized===true && result.committed===1 && result.status==='COMMIT_DONE',
          `native /commit failed: ${result.error || result.status}`);
        // Use the independent loopback reader. The UI's Agent lane is busy.
        native=await snapshot();
        assert.ok(native.revision>after.revision && !native.files.length && !native.diff);
        assert.ok(native.history.total===after.history.total+2 &&
          native.history.entries.at(-2)?.role==='user' && native.history.entries.at(-2).content==='/commit',
          'expected one /commit exchange in the active session');
        assert.deepEqual(await checkpoints(),[]);
        assert.ok(equal(disk(),committedBytes),'unexpected native commit bytes');
        assert.ok(await page.isDisabled('#btnRollbackReset'));
        assert.deepEqual(await composer(),pending);
        await input.fill('提交期间的新输入');
        await input.press('Shift+ArrowLeft');
        typing=await composer();
        assert.ok(typing.focused && typing.text==='提交期间的新输入' && typing.start<typing.end);
        await page.click('#btnModeEditor');
        const prior=await editor();
        assert.ok(prior.path===main && prior.text===initialText,'model reloaded before receipt');
        edit=await typeEdit('y',initialText);
        version=await undoState();
        assert.ok(version.focused && version.id===base.id);
        assert.ok(await page.isDisabled('#btnRollbackReset'));
        await route.fulfill({response});
      } catch(error) {
        interceptError=error;
        await route.abort('failed').catch(()=>{});
      }
    }
    await page.route(endpoint.href,intercept);
    try {
      await confirm(false);
      assert.deepEqual(await receipts(start),[]);
      assert.equal(attempts,0);
      assert.deepEqual(await composer(),pending);
      assert.deepEqual(await editor(),ready);
      assert.deepEqual(await selected(),[]);
      assert.ok(equal(disk(),files) && equal(await snapshot(),after) && equal(await checkpoints(),remaining));
      console.log('PASS Draft /commit cancellation, unchecked file listed, no write, input and selection retained');
      const index=await notices.evaluate(log=>log.events.length);
      const req=await confirm(true),response=await req.response();
      if(interceptError) throw interceptError;
      assert.equal(response?.status(),200);
      const list=await receipts(start);
      assert.equal(list.length,1);
      assert.equal(list[0].result.status,'COMMIT_DONE');
      const events=await notices.evaluate((log,i)=>log.events.slice(i),index);
      assert.ok(events.some(({level,text})=>level==='warning' && text.replaceAll('\\','/').includes(main) &&
        text.includes('保留') && text.includes('已保存 1 个文件') && !/未同步|未能核对/.test(text)),
        'missing late edit conflict path or commit result');
      assert.equal(await boxes.count(),0);
      assert.deepEqual(await composer(),{...typing,focused:false});
      assert.deepEqual(await editor(),edit);
      const live=await undoState();
      assert.ok(live.focused && live.id===version.id && live.version===version.version,'receipt replaced or blurred Monaco');
      await backgroundPeer(committedBytes[1]);
      // The first undo removes only the in-flight keystroke. The old disk
      // bytes are still a conflict, even though they match the old baseline.
      for(const text of [initialText,manual.text]){
        await page.keyboard.press('Control+z');
        await page.waitForFunction(value=>ZanEditor.getActiveFile().content===value,text);
        const restored=await editor();
        assert.ok(restored.path===main && restored.dirty && restored.text===text);
        assert.equal(await page.locator('#editorTabsBar .editor-tab.active .editor-tab-dirty').count(),1);
        assert.ok(equal(disk(),committedBytes) && equal(await snapshot(),native),'undo changed disk or Agent state');
      }
      assert.equal(attempts,1,'duplicate /commit write');
      assert.equal(calls.length,start+1);
      assert.deepEqual(await composer(),{...typing,focused:false});
      console.log(`PASS Draft /commit revision=${after.revision}->${native.revision} rpc=1 delayed receipt, `+
        'new input, conflict path, focused Monaco, selection and two undo steps retained');
    } finally {
      await page.unroute(endpoint.href,intercept);
    }
  }
  page.on('request',observe);
  try {
    await reject(true);
    await review(pair);
    await reject(false);
    await page.locator(`.vfs-dirty-checkbox[value="${main}"]`).uncheck();
    await review([peer]);
    await backgroundPeer(original[1]);
    await input.focus();
    await input.evaluate(el=>el.setSelectionRange(1,4));
    const start=calls.length,typing=await composer();
    assert.ok(typing.focused && typing.start<typing.end);
    await page.click('#btnCommitSelected');
    const list=await receipts(start);
    assert.equal(list.length,1);
    assert.equal(list[0].name,'commit_selected_files');
    scope(list[0].request,[peer]);
    assert.ok(list[0].result.ok && list[0].result.finalized===true && list[0].result.committed===1);
    await page.locator('#workbenchToast').filter({hasText:'已保存 1 个文件'}).waitFor();
    const after=await snapshot(),files=disk(),current=await composer();
    assert.deepEqual(after.files,[main]);
    assert.ok(after.revision>before.revision && after.diff.includes(`primary_v${turn}`) && !after.diff.includes(`peer_v${turn}`));
    assert.ok(files[0].equals(original[0]) && files[1].equals(committedBytes[1]) && files[2].equals(original[2]));
    assert.ok(equal(await editor(),edited) && equal(current,typing));
    await backgroundPeer(committedBytes[1]);
    assert.equal((await checkpoints()).at(-1).dirtyCount,1);
    assert.equal(await boxes.count(),1);
    assert.deepEqual(await selected(),[]);
    await undo();
    assert.ok(equal(files,disk()) && equal(after,await snapshot()),'manual undo changed disk or Agent draft');
    console.log('PASS Draft commit disjoint selection synced clean background peer, manual edit, selection and Ctrl+Z protected');
    await commitWhileTyping(after,files);
  } finally {
    page.off('request',observe);
    if(!page.isClosed()){
      await notices.evaluate(log=>log.observer.disconnect());
      await notices.dispose();
    }
  }
};
