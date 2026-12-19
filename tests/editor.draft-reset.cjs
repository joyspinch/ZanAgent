'use strict';
const assert = require('node:assert/strict');
const {isDeepStrictEqual:equal} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {setTimeout:delay} = require('node:timers/promises');

// Run last in -AgentTask, after the simulated review route has been removed.
module.exports = async function checkDraftReset(page,dir) {
  const endpoint=new URL('api/rpc',page.url());
  assert.equal(endpoint.protocol,'http:');
  assert.equal(endpoint.hostname,'127.0.0.1');
  assert.match(endpoint.pathname,/^\/\w+\/api\/rpc$/);
  assert.match(path.basename(dir),/^zan-project-check-[a-f0-9]{32}$/);
  const rpc=async(method,params)=>{
    // This connection remains usable while confirm() blocks the page.
    const response=await page.request.post(endpoint.href,{data:{method,params},maxRedirects:0});
    assert.equal(response.status(),200);
    const data=await response.json();
    return typeof data==='string'?JSON.parse(data):data;
  };
  const action=async(name,payload='')=>{
    const result=await rpc('dispatchAction',name+':'+payload);
    assert.equal(result.ok,true,`fixture action ${name}`);
    return result;
  };
  const dashboard=()=>rpc('getDashboardState',{historyPage:1});
  const initial=await dashboard();
  assert.equal(fs.realpathSync(initial.activeProjectRoot),fs.realpathSync(dir));
  assert.equal(initial.vfs.dirtyCount,0);
  const main='src/account.sql',peer='web/bonus.js';
  const disk=()=>[main,peer,'.zan/sessions/sess_2_52.jsonl'].map(file=>fs.readFileSync(path.join(dir,file)));
  const editor=()=>page.evaluate(()=>{
    const doc=ZanEditor.getActiveFile();
    return {path:doc.path,text:doc.content,dirty:ZanEditor.isFileDirty(doc.path),
      selection:monaco.editor.getEditors()[0].getSelection().toString()};
  });
  const original=disk(),manual=await editor();
  assert.equal(manual.path,main);
  assert.ok(manual.dirty && manual.text.includes('unsaved editor change'));
  const failures=[];
  const check=(ok,label)=>{if(!ok) failures.push(label);};
  const projectId=initial.activeProjectId;
  const {sessionId}=await action('create_session','草稿隔离|0');
  assert.match(sessionId,/^sess_\w+$/);
  const transcript=path.join(dir,'.zan/sessions',sessionId+'.jsonl');
  const message=text=>action('send_task_message',JSON.stringify({projectId,sessionId,message:text}));
  const checkpoints=async()=>(await action('get_checkpoints')).checkpoints;
  async function snapshot(){
    const s=await dashboard(),diff=await action('get_diff');
    assert.equal(s.isTaskRunning,false);
    assert.equal(s.activeProjectId,projectId);
    assert.equal(s.activeSessionId,sessionId);
    assert.equal(s.activeSession.id,sessionId);
    assert.equal(diff.projectId,projectId);
    assert.equal(diff.revision,s.vfs.revision);
    assert.equal(s.vfs.dirtyCount,s.vfs.dirtyFiles.length);
    const {historyVersion,total}=s.context;
    assert.ok(historyVersion && Number.isInteger(total));
    return {revision:s.vfs.revision,files:s.vfs.dirtyFiles.sort(),diff:diff.diff,
      history:{historyVersion,total,entries:s.context.entries,count:s.activeSession.messageCount,stored:s.activeSession.storedBytes,
        bytes:fs.existsSync(transcript)?fs.readFileSync(transcript):null}};
  }
  let turn=0,requests=0;
  const server=http.createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    if(++requests!==turn || !Buffer.concat(chunks).toString().includes(`draft-v${turn}`)){
      res.writeHead(400);res.end();return;
    }
    const tool_calls=[
      ['mem_write',{path:main,content:`-- primary_v${turn}\n`}],
      ['mem_write',{path:peer,content:`// peer_v${turn}\n`}],
      ['ask_user_confirm',{action:'review',riskLevel:'low',detail:'保留草稿供复核'}]
    ].map(([name,args],index)=>({index,id:`call_${turn}_${index}`,type:'function',
      function:{name,arguments:JSON.stringify(args)}}));
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
    res.end(`data: ${JSON.stringify({choices:[{index:0,delta:{tool_calls},finish_reason:'tool_calls'}]})}\n\ndata: [DONE]\n\n`);
  });
  async function sync(current){
    // Restoration can keep the same two paths and all the same chat bubbles.
    // Require both a fresh matching dashboard and its visible diff/history.
    const refreshed=page.waitForResponse(async response=>{
      if(response.url()!==endpoint.href || response.request().method()!=='POST') return false;
      const body=response.request().postDataJSON();
      if(body.method!=='getDashboardState' || body.params?.historyPage!==1) return false;
      const data=await response.json();
      return data.activeProjectId===projectId && data.activeSessionId===sessionId &&
        data.vfs?.revision===current.revision && data.context?.historyVersion===current.history.historyVersion &&
        data.context.total===current.history.total && data.isTaskRunning===false;
    });
    await Promise.all([refreshed,page.click('#btnRefreshDiff')]);
    await page.locator(`.session-card.active[data-session-id="${sessionId}"]`).waitFor();
    const bubble=page.locator('.user-bubble').filter({hasText:`draft-v${turn}`});
    const latest=page.locator('#chatLatest');
    const rows='#contextMessagesList > .turn-message:not(#liveStreamingBubble)';
    await page.waitForFunction(({rows,total})=>document.querySelectorAll(rows).length===total ||
      !!document.querySelector('.transcript-page[data-page="newer"]'),{rows,total:current.history.total});
    if(await page.locator(rows).count()!==current.history.total) await latest.click();
    await bubble.waitFor();
    const markers=current.diff.match(/(?:primary|peer)_v\d+/g) || [];
    assert.equal(markers.length,current.files.length);
    await page.waitForFunction(({rows,total,files,markers})=>{
      const paths=[...document.querySelectorAll('.btn-discard-file')].map(el=>el.dataset.path).sort();
      const diff=document.querySelector('#diffTableWrapper').textContent;
      return document.querySelectorAll(rows).length===total &&
        paths.length===files.length && files.every((file,i)=>file===paths[i]) &&
        markers.every(marker=>diff.includes(marker)) && !document.querySelector('#btnRunProbe').disabled &&
        !document.querySelector('#btnSendTaskMsg').disabled && !document.querySelector('#btnRollbackReset').disabled;
    },{rows,total:current.history.total,files:current.files,markers});
  }
  const command=request=>{
    if(request.url()!==endpoint.href || request.method()!=='POST') return '';
    const body=request.postDataJSON();
    return body.method==='dispatchAction'?body.params:'';
  };
  async function seed(){
    const label=`draft-v${++turn}`;
    assert.equal((await message(label)).status,'ASYNC_STARTED');
    const start=Date.now();
    while((await dashboard()).isTaskRunning && Date.now()-start<15000) await delay(80);
    assert.equal(requests,turn);
    const current=await snapshot();
    assert.deepEqual(current.files,[main,peer]);
    assert.ok(current.diff.includes(`primary_v${turn}`) && current.diff.includes(`peer_v${turn}`));
    assert.ok(current.history.bytes?.includes(label) && current.history.total>0);
    await sync(current);
    await page.locator('#diffTableWrapper').filter({hasText:`_v${turn}`}).waitFor();
    const [dialog,clicked]=[page.waitForEvent('dialog'),page.click('#btnCreateCheckpoint')];
    const prompt=await dialog;
    const receipt=page.waitForResponse(r=>command(r.request())===`create_checkpoint:${label}`);
    await prompt.accept(label);
    await clicked;
    const result=await (await receipt).json();
    assert.equal(result.ok,true);
    const checkpoint=(await checkpoints()).at(-1);
    assert.equal(checkpoint.label,label);
    assert.equal(checkpoint.index,result.index);
    assert.equal(checkpoint.dirtyCount,2);
    console.log(`Draft fixture ${label} revision=${current.revision} history=${current.history.total} checkpoint=${checkpoint.index} dirty=2`);
    return checkpoint.index;
  }
  const input=page.locator('#taskMessageInput');
  const writes=[];
  const isWrite=req=>/^(discard_dirty_file|rollback_and_reset|send_task_message|rollback_vfs|clear_history):/.test(command(req));
  function observe(req){
    if(isWrite(req)) writes.push(req);
  }
  // Consecutive rejections can have identical text. Observe fresh notifications
  // without hiding an old toast or replacing the product's notification handler.
  const notices=await page.evaluateHandle(()=>{
    const status=document.querySelector('#workbenchToast'),events=[];
    const observer=new MutationObserver(()=>{
      const text=status.textContent;
      if(!status.hidden && text.includes('放弃')) events.push({text,level:status.dataset.level});
    });
    observer.observe(status,{childList:true});
    return {observer,events};
  });
  async function noticeSince(index,text,level){
    await page.waitForFunction(({log,index,text,level})=>log.events.slice(index).some(event=>
      event.level===level && event.text.includes(text)),{log:notices,index,text,level});
    await page.locator(`#workbenchToast[data-level="${level}"]`).filter({hasText:text}).waitFor();
  }
  let expectedWrites=0;
  async function confirmAction(kind,cancel,change){
    const before=await snapshot();
    await sync(before);
    const start=writes.length;
    assert.equal(start,expectedWrites,'unexpected write between confirmations');
    const single=kind==='single',slash=kind==='slash',text=slash?'/rollback':'保留未发送输入';
    await input.fill(text);
    if(kind==='menu') await page.click('#btnSessionMore');
    const index=await notices.evaluate(log=>log.events.length);
    const modal=page.waitForEvent('dialog');
    const clicked=slash?input.press('Enter'):page.click(single?`.btn-discard-file[data-path="${main}"]`:'#btnRollbackReset');
    const dialog=await modal;
    let live=before;
    try {
      assert.equal(dialog.type(),'confirm');
      assert.ok(dialog.message().includes(single?main:'会话'));
      assert.equal(writes.length,start);
      if(change) live=await change(before);
    } catch(error) { await dialog.dismiss();await clicked;throw error; }
    if(cancel){
      await dialog.dismiss();
      await clicked;
    } else {
      ++expectedWrites;
      await Promise.all([page.waitForRequest(isWrite),dialog.accept(),clicked]);
    }
    assert.equal(writes.length,expectedWrites,kind+' request count');
    const req=writes[start];
    const expected={projectId,sessionId,revision:before.revision,...(single?{path:main}:
      {historyVersion:before.history.historyVersion,total:before.history.total})};
    const versioned=!!req && command(req).startsWith(single?'discard_dirty_file:{':'rollback_and_reset:{') &&
      equal(JSON.parse(command(req).slice(command(req).indexOf(':')+1)),expected);
    return {before,live,req,versioned,text,index};
  }
  async function checkReset(after,live,label){
    check(!after.files.length && !after.diff,label+' checkpoint drafts resurrected or retained');
    check(!(await checkpoints()).length,label+' reset retained checkpoints');
    const h=after.history;
    const empty=h.total===h.entries.length && (h.total===0 || (h.total===1 &&
      h.entries[0].role==='system' && h.entries[0].content==='会话已就绪。重启前的对话仅供查看。'));
    console.log(`Draft reset defaultOnly=${empty} messageCount=${h.count} storedBytes=${h.stored} filePresent=${!!h.bytes}`);
    check(!h.bytes && h.stored===0 && empty && h.count===0 &&
      h.historyVersion!==live.history.historyVersion,label+' history not cleared');
  }
  async function protectedState(label){
    assert.equal(writes.length,expectedWrites,label+' duplicate write');
    assert.ok(equal(manual,await editor()),label+' manual buffer or selection changed');
    assert.ok(equal(original,disk()),label+' source files or unrelated session changed');
  }
  async function exercise(kind,mode,change){
    const label=`${kind}/${mode}`,single=kind==='single',slash=kind==='slash',cancel=mode==='cancel';
    const {before,live,req,versioned,text,index}=await confirmAction(kind,cancel,change);
    const response=req && await req.response();
    if(req) assert.equal(response?.status(),200,label+' missing response');
    const result=response && await response.json();
    const after=await snapshot();
    const reason=slash?'会话已更新，请重新确认':'草稿已更新，请重新确认';
    console.log(`Draft ${label} versioned=${versioned} ok=${result?.ok} revision=${before.revision}/${live.revision}/${after.revision} `+
      `dirty=${live.files.length}->${after.files.length} primary=${after.files.includes(main)} peer=${after.files.includes(peer)} `+
      `history=${live.history.total}->${after.history.total} transcriptSame=${equal(live.history.bytes,after.history.bytes)}`);
    if(!cancel) check(versioned,label+' confirmation version');
    if(cancel || change){
      if(change){
        check(result.ok===false,label+' stale confirmation accepted');
        const rejected=result.ok===false && !result.busy && result.error===reason;
        if(versioned) assert.ok(rejected,label+' expected '+reason+(result.busy?' (busy)':''));
        if(rejected) console.log(`Draft ${label} rejected=${reason}`);
      }
      check(equal(live,after),label+' changed native drafts or history');
    } else {
      check(result.ok && after.revision>live.revision,label+' success receipt');
      if(single){
        check(equal(after.files,[peer]) && after.diff.includes('peer_v') && !after.diff.includes('primary_v'),label+' single discard');
        check(equal(after.history,live.history),label+' changed history');
      } else {
        await checkReset(after,live,label);
      }
    }
    if(versioned){
      const toast=change?'未能确认放弃修改，'+reason:single?`已放弃 ${main}`:'已放弃全部 Agent 草稿';
      await noticeSince(index,toast,change?'warning':'success');
    }
    await page.waitForFunction(()=>!document.querySelector('#btnSendTaskMsg').disabled &&
      !document.querySelector('#btnRollbackReset').disabled);
    check(await input.inputValue()===(slash && mode==='success'?'':text),label+' composer changed');
    check(await input.evaluate(el=>el===document.activeElement),label+' composer focus lost');
    await protectedState(label);
    return after;
  }
  const composer=()=>input.evaluate(el=>({text:el.value,focused:document.activeElement===el,
    start:el.selectionStart,end:el.selectionEnd}));
  async function receiptCase(mode){
    await seed();
    const label=`slash/${mode}`,lost=mode==='lost',switching=mode==='switch';
    const other='sess_2_52',legacy=initial.sessions.find(s=>s.id===other);
    let attempts=0,committed,selection,interceptError;
    async function intercept(route){
      if(!isWrite(route.request())) return route.continue();
      // Count even a blocked replay, but never forward a second destructive request.
      if(++attempts!==1) return route.abort('failed');
      try {
        const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:15000});
        assert.equal(response.status(),200,label);
        assert.equal((await response.json()).ok,true,label+' native reset');
        committed=await snapshot();
        assert.ok(!committed.files.length && !committed.history.bytes,label+' reset not yet applied');
        assert.ok(await page.isDisabled('#btnRollbackReset'),label+' reset enabled before receipt');
        assert.equal(await input.inputValue(),'/rollback',label+' command cleared before receipt');

        // A second Enter during the same write must not start another confirmation.
        const pending=await notices.evaluate(log=>log.events.length);
        let extraDialog=false;
        const dismiss=dialog=>{extraDialog=true;return dialog.dismiss();};
        page.on('dialog',dismiss);
        try { await input.press('Enter'); }
        finally { page.off('dialog',dismiss); }
        assert.equal(extraDialog,false,label+' duplicate confirmation');
        await noticeSince(pending,'正在核对放弃结果','warning');
        if(switching){
          // select_session shares the Agent lane with the held request. Click now,
          // but wait for the session response only after releasing the first reply.
          await page.click(`.session-card[data-session-id="${other}"]`);
          assert.equal((await dashboard()).activeSessionId,sessionId);
        }
        const next=switching?'切换会话期间的新输入':'仍在撰写下一条消息';
        if(!lost){
          await input.fill(next);
          if(mode==='retyped') await input.fill('/rollback');
          await input.press('Shift+ArrowLeft');
        }
        selection=await composer();
        assert.equal(selection.text,lost || mode==='retyped'?'/rollback':next,label+' pending text');
        assert.ok(selection.focused && (lost || selection.start<selection.end),label+' pending selection');
        if(lost) await route.abort('failed');
        else await route.fulfill({response});
      } catch(error) {
        interceptError=error;
        await route.abort('failed').catch(()=>{});
      }
    }
    await page.route(endpoint.href,intercept);
    try {
      const {req,before,versioned,index}=await confirmAction('slash',false);
      const response=await req.response();
      if(interceptError) throw interceptError;
      assert.ok(versioned && committed.revision>before.revision,label+' unbound reset');
      await checkReset(committed,before,label);
      if(lost){
        assert.ok(!response && req.failure(),label+' receipt unexpectedly delivered');
        await noticeSince(index,'未能确认放弃修改','warning');
      } else {
        assert.equal(response?.status(),200,label+' receipt not delivered');
        if(switching){
          await page.locator(`.session-card.active[data-session-id="${other}"]`).waitFor();
          await page.locator('.user-bubble').filter({hasText:'历史需求'}).waitFor();
        } else await noticeSince(index,'已放弃全部 Agent 草稿','success');
      }
      await page.waitForFunction(()=>!document.querySelector('#btnRollbackReset').disabled &&
        !document.querySelector('#btnSendTaskMsg').disabled);
      // Drain earlier Agent work through the real bridge, without moving focus.
      const state=await page.evaluate(async()=>{
        const s=await zan.invoke('getDashboardState',{historyPage:1});
        return {project:s.activeProjectId,id:s.activeSessionId,count:s.activeSession.messageCount,
          stored:s.activeSession.storedBytes,revision:s.vfs.revision,dirty:s.vfs.dirtyCount};
      });
      assert.deepEqual(state,{project:projectId,id:switching?other:sessionId,count:switching?legacy.messageCount:0,
        stored:switching?legacy.storedBytes:0,revision:committed.revision,dirty:0},label+' final native scope');
      assert.ok(equal(await composer(),selection),label+' overwritten input, selection or focus');
      const outcomes=await notices.evaluate((log,index)=>log.events.slice(index)
        .filter(event=>!event.text.includes('正在核对放弃结果')).map(event=>event.level),index);
      assert.deepEqual(outcomes,switching?[]:[lost?'warning':'success'],label+' stale or duplicate notification');
      if(switching){
        assert.equal(await page.locator('.user-bubble').count(),1,label+' mixed transcript');
        await page.click(`.session-card[data-session-id="${sessionId}"]`);
        await page.locator(`.session-card.active[data-session-id="${sessionId}"]`).waitFor();
        await page.locator('.user-bubble').waitFor({state:'detached'});
      }
      assert.ok(equal(await snapshot(),committed),label+' native state changed after delivery');
      await protectedState(label);
      assert.equal(attempts,1,label+' replay');
      assert.deepEqual(failures,[]);
      console.log(`PASS Draft ${label} native=1 attempts=${attempts} revision=${before.revision}->${committed.revision} input, focus and history protected`);
    } finally {
      await page.unroute(endpoint.href,intercept);
    }
  }
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  page.on('request',observe);
  try {
    await action('save_llm_config',JSON.stringify({apiKey:'local-fixture',modelName:'fixture',
      baseUrl:`http://127.0.0.1:${server.address().port}/v1`}));
    await page.click('#tabNavSessions');
    const first=await seed();
    const second=await seed();
    for(const kind of ['single','menu','slash']) await exercise(kind,'cancel');
    const restore=(index,version)=>async before=>{
      await action('restore_checkpoint',String(index));
      const live=await snapshot();
      assert.ok(live.revision>before.revision && live.diff!==before.diff && live.diff.includes(`primary_v${version}`));
      assert.ok(equal(live.files,before.files) && equal(live.history,before.history));
      return live;
    };
    const stale=await exercise('single','stale',restore(first,1));
    // If the stale request already removed the file, do not repeat it.
    // Still verify reset against the two-file checkpoint in this same run.
    if(stale.files.includes(main)){
      await exercise('menu','stale',restore(second,2));
      await exercise('slash','stale',async before=>{
        await message('/review');
        const live=await snapshot();
        assert.equal(live.revision,before.revision);
        assert.equal(live.history.historyVersion,before.history.historyVersion);
        assert.ok(live.history.total>before.history.total && !equal(live.history.bytes,before.history.bytes));
        return live;
      });
      await exercise('single','success');
    }
    await exercise('menu','success');
    assert.deepEqual(failures,[]);
    await seed();
    await exercise('slash','success');
    assert.deepEqual(failures,[]);
    for(const mode of ['delayed','retyped','lost','switch']) await receiptCase(mode);
    assert.equal(requests,turn,'unexpected loopback chat');
    console.log('PASS native draft versions, checkpoint reset, history, cancellation, focus and unsaved editor');
    page.off('request',observe);
    // History-only operations must leave a real, nonempty draft and checkpoint intact.
    await seed();
    await require('./editor.history-confirm.cjs')(page,dir,{endpoint,command,action,dashboard,projectId,sessionId,
      checkpoints,composer,editor,manual,disk,original});
    assert.equal(requests,turn,'unexpected loopback chat during history checks');
    await require('./editor.draft-commit.cjs')(page,{main,peer,turn,projectId,sessionId,endpoint,command,snapshot,
      checkpoints,composer,editor,manual,disk,original});
    assert.equal(requests,turn,'unexpected loopback chat during commit checks');
  } finally {
    page.off('request',observe);
    server.close();
    if(!page.isClosed()){
      await notices.evaluate(log=>log.observer.disconnect());
      await notices.dispose();
    }
  }
};
