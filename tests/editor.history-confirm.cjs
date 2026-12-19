'use strict';
const assert = require('node:assert/strict');
const {isDeepStrictEqual:equal} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');

// Called only by the isolated -AgentTask loopback fixture. Use its second
// connection to change the very same host while the renderer is in confirm().
module.exports = async function checkHistoryConfirm(page,dir,{
  endpoint,command,action,dashboard,projectId,sessionId,checkpoints,composer,editor,manual,disk,original
}){
  const legacy='sess_2_52',folder=path.join(dir,'.zan'),sessions=path.join(folder,'sessions');
  const input=page.locator('#taskMessageInput');
  const card=id=>page.locator(`.session-card[data-session-id="${id}"]`);
  const active=id=>page.locator(`.session-card.active[data-session-id="${id}"]`);
  const row=(s,id)=>s.sessions.find(item=>item.id===id);
  const transcript=id=>id+'.jsonl';
  const wal=()=>fs.readFileSync(path.join(folder,'sessions.wal'));
  // One code unit per byte, including BOM and CR. Only inspect ASCII fields.
  const lines=bytes=>bytes.toString('latin1').split('\n');
  const sessionLines=(bytes,id)=>lines(bytes).filter(line=>line.startsWith(id+'|'));
  const legacyLine=sessionLines(wal(),legacy);
  assert.equal(legacyLine.length,1);
  const staging=path.join(folder,'sessions.wal.tmp');
  const stagingBytes=Buffer.from('\uFEFF旧版临时索引\r\n');
  const draft=async()=>{
    const {revision,diff}=await action('get_diff');
    return {revision,diff,points:await checkpoints()};
  };
  const saved=await draft();
  assert.ok(saved.diff && saved.points.at(-1)?.dirtyCount===2);
  async function capture(){
    const s=await dashboard();
    assert.equal(s.activeProjectId,projectId);
    assert.equal(s.activeSession.id,s.activeSessionId);
    assert.equal(s.isTaskRunning,false);
    assert.equal(s.vfs.revision,saved.revision);
    assert.equal(s.vfs.dirtyCount,2);
    const {historyVersion,total,entries}=s.context;
    assert.ok(historyVersion && Number.isSafeInteger(total));
    const files=Object.fromEntries(fs.readdirSync(sessions).map(name=>[name,fs.readFileSync(path.join(sessions,name))]));
    const index=wal();
    assert.ok(equal(sessionLines(index,legacy),legacyLine),'legacy index row changed');
    assert.ok(fs.readFileSync(staging).equals(stagingBytes),'legacy staging bytes changed');
    assert.deepEqual(fs.readdirSync(folder).filter(name=>/^sessions\.wal\.(?:.*\.)?(tmp|bak)$/i.test(name)),['sessions.wal.tmp']);
    for(const item of s.sessions.filter(item=>item.temporary)){
      assert.ok(!files[transcript(item.id)] && !index.includes(item.id) && item.storedBytes===0,'temporary history persisted');
    }
    return {id:s.activeSessionId,sessions:s.sessions,historyVersion,total,entries,files,index};
  }
  async function protect(label){
    assert.ok(equal(saved,await draft()),label+' changed drafts or checkpoints');
    assert.ok(equal(manual,await editor()),label+' changed unsaved editor or selection');
    assert.ok(equal(original,disk()),label+' changed source or legacy transcript');
  }
  async function append(id){
    const result=await action('send_task_message',JSON.stringify({projectId,sessionId:id,message:'/review'}));
    assert.equal(result.status,'REVIEW_DONE');
  }
  async function select(id){
    assert.equal((await action('select_session',id)).activeSessionId,id);
  }
  async function changeTarget(before,id){
    if(id!==before.id) await select(id);
    await append(id);
    if(id!==before.id) await select(before.id);
    const live=await capture(),old=row(before,id),next=row(live,id);
    assert.equal(live.id,before.id);
    assert.equal(live.historyVersion,before.historyVersion);
    assert.equal(live.total,before.total+(id===before.id?2:0));
    assert.equal(next.messageCount,old.messageCount+2);
    if(old.deleteVersion) assert.notEqual(next.deleteVersion,old.deleteVersion);
    if(old.temporary){
      assert.ok(equal(live.files,before.files) && live.index.equals(before.index),'memory-only append touched disk');
    } else {
      const file=transcript(id),bytes=live.files[file];
      assert.ok(bytes.length>before.files[file].length && bytes.subarray(0,before.files[file].length).equals(before.files[file]));
      assert.equal(next.storedBytes,bytes.length);
    }
    return live;
  }

  // Drain the Agent lane without rendering a second dashboard or moving focus.
  const drain=()=>page.evaluate(async()=> (await zan.invoke('getDashboardState',{historyPage:1})).activeSessionId);
  async function rendered(id){
    await active(id).waitFor();
    assert.equal(await drain(),id);
    await page.waitForFunction(()=>!document.querySelector('#btnSendTaskMsg').disabled);
  }
  async function refresh(){
    const old=await page.locator('.session-card.active').elementHandle();
    await page.click('#btnRefreshDiff');
    await page.waitForFunction(el=>!el.isConnected,old);
    await old.dispose();
    await rendered(sessionId);
  }
  async function typing(text){
    await input.fill(text);
    await input.press('Shift+ArrowLeft');
    const state=await composer();
    assert.ok(state.focused && state.text===text && state.start<state.end);
    return state;
  }
  const quote=()=>page.locator('#historyQuote').evaluate(el=>el.hidden?'':el.querySelector('#historyQuoteText').textContent);
  const notices=await page.evaluateHandle(()=>{
    const events=[],toast=document.querySelector('#workbenchToast');
    const observer=new MutationObserver(()=>{
      const text=toast.textContent;
      if(!toast.hidden && /会话操作未确认|当前会话记录已清空|无法核对最新会话|会话切换失败/.test(text))
        events.push({text,level:toast.dataset.level});
    });
    observer.observe(toast,{childList:true});
    return {events,observer};
  });
  const staleReason='会话已更新，请重新确认';
  const isWrite=req=>/^(clear_history|delete_session|reset_context|rollback_and_reset|send_task_message):/.test(command(req));
  const failures=[];
  let pending=null,attempts=0;
  let viewResponse;
  function observeView(response){
    if(response.url()!==endpoint.href || response.request().method()!=='POST') return;
    const {method,params}=response.request().postDataJSON();
    // Only the page's transcript refresh carries a cursor and a scope. Exclude
    // the read-only drain above and task-document follow-ups.
    if(method==='getDashboardState' && params?.historyPage===1 && params.project===projectId && params.session)
      viewResponse=response;
  }
  async function intercept(route){
    const req=route.request();
    if(!isWrite(req)) return route.continue();
    ++attempts;
    const test=pending;
    // Never pass an unexpected second destructive write through to the host.
    if(!test || test.request || !command(req).startsWith(test.name+':')) return route.abort('failed');
    test.request=req;
    if(!test.late) return route.continue();
    try {
      const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:15000});
      assert.equal(response.status(),200);
      test.committed=await capture();
      assert.equal(test.committed.id,sessionId);
      // Selection shares the Agent lane. Let the real click queue before
      // delivering the reply, then verify the rendered switch after delivery.
      await card(legacy).click();
      test.selection=await typing('切换会话后继续编辑');
      assert.equal((await dashboard()).activeSessionId,sessionId);
      await route.fulfill({response});
    } catch(error) {
      test.error=error;
      await route.abort('failed').catch(()=>{});
    }
  }
  function checkSuccess(before,after,id,deleting){
    assert.equal(after.id,before.id);
    const others=s=>s.sessions.filter(item=>item.id!==id);
    assert.ok(equal(others(after),others(before)),'unrelated session changed');
    const files={...before.files};
    delete files[transcript(id)];
    assert.ok(equal(after.files,files),'wrong transcript removed or staging files left');
    const withoutTarget=bytes=>lines(bytes).filter(line=>!line.startsWith(id+'|'));
    assert.ok(equal(withoutTarget(after.index),withoutTarget(before.index)),'unrelated index bytes changed');
    if(deleting){
      assert.ok(!row(after,id) && !sessionLines(after.index,id).length,'deleted session retained');
      assert.ok(equal(after.entries,before.entries) && after.total===before.total &&
        after.historyVersion===before.historyVersion,'delete affected current conversation');
    } else {
      const item=row(after,id),indexRows=sessionLines(after.index,id);
      assert.ok(item.messageCount===0 && item.storedBytes===0 && item.summary==='');
      assert.equal(indexRows.length,1);
      const fields=indexRows[0].trimEnd().split('|');
      assert.ok(fields[4]==='0' && fields[5]==='0' && fields[7]==='','index still contains old conversation');
      assert.notEqual(after.historyVersion,before.historyVersion);
      assert.equal(after.total,after.entries.length);
      assert.ok(!after.total || (after.total===1 && after.entries[0].role==='system' &&
        after.entries[0].content==='会话已就绪。重启前的对话仅供查看。'),'old conversation retained');
    }
  }
  async function exercise(id,mode,late=false){
    const deleting=id!==sessionId,cancel=mode==='cancel',stale=mode==='stale';
    const name=deleting?'delete_session':'clear_history';
    const before=await capture(),target=row(before,id);
    assert.equal(before.id,sessionId);
    assert.ok(target.messageCount>0);
    const label=`${name}/${mode}${target.temporary?'/temporary':''}${late?'/switch':''}`;
    await active(sessionId).waitFor();
    await card(id).locator('.session-pill').first().filter({hasText:new RegExp(`^${target.messageCount} 条$`)}).waitFor();
    const button=deleting?card(id).locator(`.btn-delete-session[data-id="${id}"]`):page.locator('#btnClearHistory');
    const originalQuote=await quote();
    const test={name,late,selection:await typing('保留未发送的会话输入')};
    assert.ok(viewResponse,label+' missing page dashboard');
    const view=await viewResponse.json();
    assert.equal(view.activeProjectId,projectId);
    assert.equal(view.activeSessionId,before.id);
    assert.ok(equal(row(view,id),target),label+' rendered row and host differ');
    assert.equal(view.context.historyVersion,before.historyVersion);
    assert.equal(view.context.total,before.total);
    const expected=deleting?{projectId,sessionId:id,deleteVersion:row(view,id).deleteVersion}:
      {projectId,sessionId:id,historyVersion:view.context.historyVersion,total:view.context.total};
    const start=attempts,index=await notices.evaluate(log=>log.events.length);
    const modal=page.waitForEvent('dialog'),clicked=button.click();
    const dialog=await modal;
    let live=before;
    try {
      assert.equal(dialog.type(),'confirm');
      assert.ok(dialog.message().includes(target.title) && dialog.message().includes(deleting?'删除':'清空'));
      assert.equal(attempts,start);
      if(stale) live=await changeTarget(before,id);
      assert.equal(attempts,start);
    } catch(error) {await dialog.dismiss();await clicked;throw error;}
    let result,versioned=false;
    if(cancel){
      await dialog.dismiss();
      await clicked;
    } else {
      pending=test;
      const [req]=await Promise.all([page.waitForRequest(isWrite),dialog.accept(),clicked]);
      const response=await req.response();
      pending=null;
      if(test.error) throw test.error;
      assert.equal(response?.status(),200,label+' missing receipt');
      result=await response.json();
      const payload=command(req).slice(name.length+1);
      versioned=payload.startsWith('{') && equal(JSON.parse(payload),expected) &&
        (!deleting || (typeof target.deleteVersion==='string' && !!target.deleteVersion.trim()));
    }
    const after=late?test.committed:await capture();
    const retained=equal(after,live);
    console.log(`History ${label} versioned=${versioned} ok=${result?.ok} writes=${attempts-start} `+
      `total=${before.total}/${live.total}/${after.total} target=${target.messageCount}/${row(live,id).messageCount}/${row(after,id)?.messageCount??'gone'} `+
      `unchanged=${retained} transcript=${!!after.files[transcript(id)]}`);
    if(!cancel && !versioned) failures.push(label+' missing rendered confirmation version');
    if(stale && !(result.ok===false && !result.busy && result.error===staleReason)) failures.push(label+' expected '+staleReason);
    if(cancel || stale){
      if(!retained) failures.push(label+' changed native history or original bytes');
    } else {
      assert.ok(result.ok===true && !result.busy && !result.error,label+' failed');
      checkSuccess(live,after,id,deleting);
    }
    let expectedNotice;
    if(late){
      await rendered(legacy);
      await page.locator('.user-bubble').filter({hasText:'历史需求'}).waitFor();
      assert.equal(await page.locator('.user-bubble').count(),1,label+' mixed conversations');
      assert.ok((await page.innerText('#contextMessagesList')).includes('老版本的回复'));
    } else if(versioned){
      if(stale){
        expectedNotice={level:'warning',text:'会话操作未确认，'+staleReason};
        await card(id).locator('.session-pill').first().filter({hasText:new RegExp(`^${row(live,id).messageCount} 条$`)}).waitFor();
      } else if(deleting) await card(id).waitFor({state:'detached'});
      else {
        expectedNotice={level:'info',text:'当前会话记录已清空'};
        await page.locator('.user-bubble').waitFor({state:'detached'});
      }
      if(expectedNotice) await page.locator(`#workbenchToast[data-level="${expectedNotice.level}"]`)
        .filter({hasText:expectedNotice.text}).waitFor();
    }
    assert.equal(await drain(),late?legacy:sessionId);
    const events=await notices.evaluate((log,i)=>log.events.slice(i),index);
    if(events.length!==(expectedNotice?1:0) || events.some(e=>!expectedNotice || e.level!==expectedNotice.level ||
      !e.text.includes(expectedNotice.text))) failures.push(label+' missing, stale or duplicate notification');
    if(!equal(test.selection,await composer())) failures.push(label+' input, selection or focus lost');
    if(await quote()!==(late || (!deleting && !cancel && !stale)?'':originalQuote)) failures.push(label+' quote changed');
    if(late){
      await card(sessionId).click();
      await rendered(sessionId);
      assert.ok(equal(after,await capture()),label+' native state changed after late receipt and return');
    }
    assert.equal(attempts,start+Number(!cancel),label+' write count');
    await protect(label);
  }

  page.on('response',observeView);
  await page.route(endpoint.href,intercept);
  try {
    // Owned by the disposable project, never replace a pre-existing file.
    fs.writeFileSync(staging,stagingBytes,{flag:'wx'});
    const {sessionId:other}=await action('create_session','待删除对照|0');
    assert.match(other,/^sess_\w+$/);
    await append(other);
    await select(sessionId);
    await refresh();
    await page.click('#btnForget');
    await page.getByRole('button',{name:'引用原话'}).click();
    assert.match(await quote(),/^draft-v\d+$/);
    // Collect both destructive outcomes on an old host. Never repeat an
    // accepted stale request, even if the other operation also failed.
    for(const id of [other,sessionId]){
      await exercise(id,'cancel');
      await exercise(id,'stale');
    }
    assert.deepEqual(failures,[]);
    await exercise(other,'success');
    await exercise(sessionId,'success');
    assert.deepEqual(failures,[]);
    console.log('PASS History confirmed clear and non-current delete, cancellation, same-host append rejection, quote and drafts');

    const baseline=await capture();
    await page.click('#btnTemporary');
    await page.locator('#chatStorageNotice').filter({hasText:'临时会话'}).waitFor();
    const temp=(await capture()).id;
    assert.ok(temp!==sessionId && !row(baseline,temp));
    await append(temp);
    const memory=await capture();
    assert.ok(row(memory,temp).temporary && memory.index.equals(baseline.index) && equal(memory.files,baseline.files));
    await card(sessionId).click();
    await rendered(sessionId);
    await exercise(temp,'stale',true);
    assert.deepEqual(failures,[]);
    // Inspect the actual memory-only entries, not just the count on the card.
    await card(temp).click();
    await rendered(temp);
    const kept=await capture();
    assert.equal(kept.total,memory.total+2);
    assert.ok(equal(kept.entries.slice(0,memory.total),memory.entries));
    assert.equal(kept.entries.at(-2).role,'user');
    assert.ok(kept.entries.at(-2).content==='/review' && kept.entries.at(-1).toolName==='code_reviewer');
    assert.ok(kept.index.equals(baseline.index) && equal(kept.files,baseline.files));
    await card(sessionId).click();
    await rendered(sessionId);
    await exercise(temp,'success');
    assert.ok(equal(baseline,await capture()),'temporary session changed original history');
    assert.deepEqual(failures,[]);

    // Re-enter on the latest bounded page so a page length cannot stand in for total.
    for(let i=0;i<9;i++) await append(sessionId);
    await card(legacy).click();
    await rendered(legacy);
    await card(sessionId).click();
    await rendered(sessionId);
    const paged=await capture();
    assert.ok(paged.total>paged.entries.length && paged.entries.length>0);
    await page.locator('.transcript-page[data-page="older"]').waitFor();
    assert.equal(await page.locator('#contextMessagesList > .turn-message:not(#liveStreamingBubble)').count(),paged.entries.length);
    await exercise(sessionId,'success',true);
    await page.locator('.user-bubble').waitFor({state:'detached'});
    assert.deepEqual(failures,[]);
    assert.equal(attempts,7);
    console.log(`PASS History memory-only append, paged total=${paged.total} visible=${paged.entries.length}, late rejection and success across sessions`);
  } finally {
    page.off('response',observeView);
    await page.unroute(endpoint.href,intercept);
    if(!page.isClosed()){
      await notices.evaluate(log=>log.observer.disconnect());
      await notices.dispose();
    }
  }
};
