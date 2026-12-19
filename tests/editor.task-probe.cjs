'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');

// Last in -AgentTask. Only the model is a loopback fixture. The buttons, RPC,
// VFS, task ledger, verification process and its working directory are real.
module.exports = async function checkTaskProbe(page,dir) {
  const endpoint=new URL('api/rpc',page.url());
  assert.equal(endpoint.protocol,'http:');
  assert.equal(endpoint.hostname,'127.0.0.1');
  assert.match(endpoint.pathname,/^\/\w+\/api\/rpc$/);
  assert.match(path.basename(dir),/^zan-project-check-[a-f0-9]{32}$/);
  const rpc=async(method,params)=>{
    const response=await page.request.post(endpoint.href,{data:{method,params},maxRedirects:0});
    assert.equal(response.status(),200);
    const value=await response.json();
    return typeof value==='string'?JSON.parse(value):value;
  };
  const dashboard=()=>rpc('getDashboardState',{historyPage:1});
  const action=async(name,payload='')=>{
    const result=await rpc('dispatchAction',name+':'+(typeof payload==='string'?payload:JSON.stringify(payload)));
    assert.equal(result.ok,true,`${name}: ${result.error||result.message||result.status}`);
    return result;
  };
  const start=await dashboard(),projectId=start.activeProjectId;
  assert.equal(fs.realpathSync(start.activeProjectRoot),fs.realpathSync(dir));
  assert.equal(start.isTaskRunning,false);
  const read=file=>fs.readFileSync(path.join(dir,file));
  const main='src/account.sql',peer='web/bonus.js',original=read(main),peerBytes=read(peer);
  const input=page.locator('#taskMessageInput');
  const typing=await input.inputValue();
  assert.equal(typing,'提交期间的新输入');
  const selection=await input.evaluate(el=>[el.selectionStart,el.selectionEnd]);
  assert.ok(selection[0]<selection[1]);
  const editor=()=>page.evaluate(()=>{
    const doc=ZanEditor.getActiveFile();
    return {path:doc.path,text:doc.content,dirty:ZanEditor.isFileDirty(doc.path),buffers:[...ZanEditor.httpBuffers()],
      selection:monaco.editor.getEditors()[0].getSelection().toString()};
  });
  const manual=await editor();
  assert.equal(manual.path,main);
  assert.ok(manual.dirty && manual.text.includes('unsaved editor change'));
  // The preceding selection and /commit saved both files. The two manual
  // undos affected only Monaco. Never clean up unexpected drafts here.
  const version=/^-- primary_v(\d+)\n$/.exec(original.toString());
  assert.ok(version);
  assert.deepEqual(peerBytes,Buffer.from(`// peer_v${version[1]}\n`));
  assert.notEqual(manual.text,original.toString());
  assert.equal(start.vfs.dirtyCount,0);
  assert.deepEqual(start.vfs.dirtyFiles,[]);
  assert.deepEqual(start.vfs.deletedFiles,[]);
  const prior=await action('get_diff');
  assert.equal(prior.projectId,projectId);
  assert.equal(prior.revision,start.vfs.revision);
  assert.equal(prior.diff,'');
  assert.deepEqual((await action('get_checkpoints')).checkpoints,[]);
  assert.deepEqual(read(main),original);
  assert.deepEqual(await editor(),manual);

  // checkPlanCommit left one local task after its intentional read-only write.
  if(process.platform==='win32'){
    const scope={project:projectId,root:start.activeProjectRoot};
    const preview=await action('sync_tasks_md',{...scope,mode:'preview'});
    const missing=start.tasks.find(t=>t.title==='只登记一次');
    assert.ok(missing);
    assert.deepEqual(preview.rows,[{id:missing.numericId,reason:'补回本地任务'}]);
    await action('sync_tasks_md',{...scope,mode:'apply',token:preview.token});
    assert.match(read('TASKS.md').toString(),/只登记一次/);
  }
  assert.equal((await dashboard()).taskSyncNotice,'');

  const target='web/task-probe.js',base='const probeValue = 17;\n',draft='const probeValue = 42;\n';
  const folder='.test/task-probe',probe=`node ${folder}/verify.cjs`,title='隔离任务验证与完成';
  const write=(file,text)=>fs.writeFileSync(path.join(dir,file),text,{flag:'wx'});
  fs.mkdirSync(path.join(dir,folder));
  write(target,base);
  write(`${folder}/verify.cjs`,`
    const fs=require('node:fs');
    const {label,code}=JSON.parse(fs.readFileSync(__dirname+'/mode.json','utf8'));
    const bytes=file=>fs.existsSync(file)?fs.readFileSync(file).toString('base64'):null;
    const event={label,code,staged:bytes(${JSON.stringify(target)}),manual:bytes(${JSON.stringify(main)})};
    fs.appendFileSync(__dirname+'/runs.jsonl',JSON.stringify(event)+'\\n');
    process.exitCode=event.staged===${JSON.stringify(Buffer.from(draft).toString('base64'))}?code:91;
  `);
  const log=path.join(dir,folder,'runs.jsonl'),expected=[];
  const runs=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trimEnd().split('\n').map(s=>JSON.parse(s)):[];
  const mode=(label,code)=>fs.writeFileSync(path.join(dir,folder,'mode.json'),JSON.stringify({label,code}));
  mode('unexpected',93);
  const {sessionId:free}=await action('create_session','独立草稿准备|0');
  const seed='stage-local-change-42';
  let requests=0;
  const server=http.createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    if(++requests!==1 || !Buffer.concat(chunks).toString().includes(seed)){
      res.writeHead(400);res.end();return;
    }
    const tool_calls=[
      ['mem_write',{path:target,content:draft}],
      ['ask_user_confirm',{action:'review',riskLevel:'low',detail:'保留独立草稿'}]
    ].map(([name,args],index)=>({index,id:`call_probe_${index}`,type:'function',
      function:{name,arguments:JSON.stringify(args)}}));
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
    res.end(`data: ${JSON.stringify({choices:[{index:0,delta:{tool_calls},finish_reason:'tool_calls'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    await action('save_llm_config',{apiKey:'local-fixture',modelName:'fixture',baseUrl:`http://127.0.0.1:${server.address().port}/v1`});
    assert.equal((await action('send_task_message',{projectId,sessionId:free,message:seed})).status,'ASYNC_STARTED');
    const deadline=Date.now()+15000;
    while((await dashboard()).isTaskRunning && Date.now()<deadline) await delay(80);
    const staged=await dashboard();
    assert.equal(staged.isTaskRunning,false);
    assert.deepEqual(staged.vfs.dirtyFiles,[target]);
    assert.equal(requests,1);
    const {taskId}=await action('create_task',{title,features:'核验暂存文件内容',writeFiles:target,probe});
    assert.ok(Number.isInteger(taskId) && taskId>0);
    const {activeSessionId:sessionId}=await action('select_task',String(taskId));
    assert.ok(sessionId && sessionId!==free);
    const point=await action('create_checkpoint','验证前保留草稿');
    const snapshot=async(active=sessionId)=>{
      const state=await dashboard(),diff=await action('get_diff');
      assert.equal(state.activeProjectId,projectId);
      assert.equal(state.activeSessionId,active);
      assert.equal(state.activeSession.id,active);
      assert.equal(state.activeSession.taskId,active===sessionId?taskId:0);
      if(active===sessionId) assert.equal(state.activeTask.numericId,taskId);
      assert.equal(state.isTaskRunning,false);
      assert.equal(state.taskSyncNotice,'');
      assert.equal(diff.projectId,projectId);
      assert.equal(diff.revision,state.vfs.revision);
      assert.equal(state.vfs.dirtyCount,state.vfs.dirtyFiles.length);
      const task=state.tasks.find(t=>t.numericId===taskId);
      assert.equal(task.title,title);
      assert.equal(task.probeCommand,probe);
      assert.deepEqual(read(main),original);
      assert.deepEqual(read(peer),peerBytes);
      assert.deepEqual(await editor(),manual);
      assert.deepEqual(runs(),expected);
      assert.equal(requests,1,'unexpected model request');
      return {task,revision:diff.revision,files:state.vfs.dirtyFiles,diff:diff.diff,
        checkpoints:(await action('get_checkpoints')).checkpoints,
        disk:read(target),md:read('TASKS.md'),wal:read('.zan/tasks.wal')};
    };
    const before=await snapshot();
    assert.equal(before.task.state,'READY');
    assert.ok(!before.task.review && !before.task.evidenceKind);
    assert.deepEqual(before.disk,Buffer.from(base));
    assert.deepEqual(before.files,[target]);
    assert.ok(before.diff.includes(draft.trim()));
    assert.equal(before.checkpoints.at(-1).index,point.index);
    assert.equal(before.checkpoints.at(-1).dirtyCount,1);
    const pending=`- [ ] ${before.task.id}: ${title}`;
    assert.ok(before.md.includes(pending));
    const rows=wal=>wal.toString().split(/\r?\n/).map(line=>line.split('|')).filter(row=>row[1]===String(taskId));
    assert.equal(rows(before.wal).at(-1)[7],title);
    assert.deepEqual(runs(),[]);

    await page.click('#btnModeWorkbench');
    await page.click('#tabNavSessions');
    if(await page.locator('.sidebar-right.collapsed').count()) await page.click('#btnToggleRightSidebar');
    await page.click('.inspector-tab[data-pane="diff"]');
    const button=page.locator('#btnRunProbe'),finish=page.locator('#btnFinalizeTask');
    const sync=async active=>{
      await page.click('#btnRefreshDiff');
      await page.locator(`.session-card.active[data-session-id="${active}"]`).waitFor();
      await page.locator(`.vfs-dirty-checkbox[value="${target}"]`).waitFor();
      if(active===sessionId){
        await page.locator('#activeTaskTitle').filter({hasText:title}).waitFor();
        await page.locator('#activeTaskStateBadge').filter({hasText:'READY'}).waitFor();
        await button.waitFor();
        assert.equal((await button.innerText()).trim(),'运行测试');
        assert.ok((await button.getAttribute('title')).includes(probe));
      } else {
        await page.locator('#activeTaskStateBadge').filter({hasText:'CHAT'}).waitFor();
        assert.ok(await button.isHidden());
        await page.click('#btnSessionMore');
        assert.ok(await finish.isHidden());
        await page.click('#btnSessionMore');
      }
    };
    await sync(sessionId);
    const calls=[];
    function observe(req){
      if(req.url()!==endpoint.href || req.method()!=='POST') return;
      const {method,params}=req.postDataJSON();
      if(method==='dispatchAction' && /^(run_task_probe|send_task_message|commit_disk|commit_selected_files|execute_task_step|rollback_vfs):/.test(params))
        calls.push(req);
    }
    const notices=await page.evaluateHandle(()=>{
      const toast=document.querySelector('#workbenchToast'),events=[];
      const observer=new MutationObserver(()=>{
        if(!toast.hidden) events.push({level:toast.dataset.level,text:toast.textContent});
      });
      observer.observe(toast,{childList:true});
      return {events,observer};
    });
    async function exercise(label,{command,finalize=false,cancel=false,switched=false,code=0}={}){
      const first=calls.length,index=await notices.evaluate(log=>log.events.length);
      const committed=finalize && !cancel && !switched && code===0;
      const text=command||typing;
      if(await input.inputValue()!==text) await input.fill(text);
      if(command==='/test') await input.press('Escape');
      await input.evaluate((el,[start,end])=>el.setSelectionRange(start,end),command?[1,3]:selection);
      mode(label,code);
      if(finalize){
        await page.click('#btnSessionMore');
        assert.equal((await finish.innerText()).trim(),'验证并完成任务');
        await page.locator('#btnFinalizeTask:enabled').waitFor();
        const modal=page.waitForEvent('dialog');
        const clicked=finish.click();
        const dialog=await Promise.race([modal,clicked.then(()=>modal)]);
        try {
          assert.equal(dialog.type(),'confirm');
          for(const item of [title,before.task.id,'【写入】'+target,'TASKS.md','保存全部','完成任务'])
            assert.ok(dialog.message().includes(item),dialog.message());
          assert.equal(calls.length,first,'write before confirmation');
          assert.deepEqual(runs(),expected);
          if(switched){
            // A second HTTP client changes the active session while this page
            // is blocked inside confirm(). Do not forge a stale UI payload.
            assert.equal((await action('select_session',free)).activeSessionId,free);
          }
        } catch(error) {
          await dialog.dismiss();await clicked;throw error;
        }
        if(cancel) await dialog.dismiss();
        else await dialog.accept();
        await clicked;
      } else {
        const unexpected=[];
        const dismiss=dialog=>{unexpected.push(dialog.message());return dialog.dismiss();};
        page.on('dialog',dismiss);
        try {
          if(command) await page.click('#btnSendTaskMsg');
          else await button.click();
        } finally { page.off('dialog',dismiss); }
        assert.deepEqual(unexpected,[],'ordinary test prompted for a commit');
      }
      // A browser-side dashboard request drains the Agent lane even on cancel.
      await page.evaluate(()=>zan.invoke('getDashboardState',{historyPage:1}));
      await page.waitForFunction(()=>!document.querySelector('#btnRunProbe').disabled &&
        !document.querySelector('#btnSendTaskMsg').disabled);
      assert.equal(calls.length-first,cancel?0:1,`${label} write count`);
      if(!cancel){
        const req=calls[first],value=req.postDataJSON().params,sep=value.indexOf(':');
        const payload=JSON.parse(value.slice(sep+1));
        const scope={projectId,sessionId,taskId,revision:before.revision};
        if(command==='/test'){
          assert.equal(value.slice(0,sep),'send_task_message');
          for(const [key,v] of Object.entries({...scope,message:command})) assert.equal(payload[key],v,key);
        } else {
          assert.equal(value.slice(0,sep),'run_task_probe');
          assert.deepEqual(payload,{...scope,finalize});
        }
        const response=await req.response();
        assert.equal(response?.status(),200);
        const result=await response.json();
        assert.equal(result.ok,!switched && code===0,`${label}: ${result.error}`);
        assert.equal(result.executed,!switched,label);
        assert.equal(result.finalized,committed,label);
        assert.equal(result.committed,committed?1:0,label);
        if(switched) assert.match(result.error,/会话已切换/);
        else {
          assert.equal(result.exitCode,code,label);
          expected.push({label,code,staged:Buffer.from(draft).toString('base64'),manual:original.toString('base64')});
          if(code) assert.match(result.error,/ExitCode 7.*草稿已保留/);
          const message=code?'草稿已保留':committed?'已保存 1 个文件并完成任务':'测试通过，未提交，任务状态不变';
          const events=await notices.evaluate((log,i)=>log.events.slice(i),index);
          assert.ok(events.some(e=>e.text.includes(message) && e.level===(code?'error':'success')),
            `${label}: ${JSON.stringify(events)}`);
        }
      }
      const after=await snapshot(switched?free:sessionId);
      if(!committed) assert.deepEqual(after,before,label);
      if(switched){
        await sync(free);
        await action('select_session',sessionId);
        await sync(sessionId);
        assert.deepEqual(await snapshot(),before,'switch back');
      } else {
        await page.locator('#activeTaskStateBadge').filter({hasText:committed?'COMPLETED':'READY'}).waitFor();
        assert.equal(await input.inputValue(),command && !code?'':text,label);
        if(!command) assert.deepEqual(await input.evaluate(el=>[el.selectionStart,el.selectionEnd]),selection,label);
      }
      if(committed){
        assert.deepEqual(after.disk,Buffer.from(draft));
        assert.ok(after.revision>before.revision);
        assert.deepEqual(after.files,[]);
        assert.equal(after.diff,'');
        assert.deepEqual(after.checkpoints,[]);
        assert.equal(after.task.state,'COMPLETED');
        assert.equal(after.task.progress,100);
        assert.equal(after.task.evidenceKind,'gate');
        assert.ok(!after.task.review);
        assert.deepEqual(after.md,Buffer.from(before.md.toString().replace(pending,pending.replace('[ ]','[x]'))));
        assert.deepEqual(after.wal.subarray(0,before.wal.length),before.wal);
        const updates=rows(after.wal.subarray(before.wal.length));
        assert.equal(updates.length,1);
        assert.deepEqual(updates[0].slice(3,5),['3','100']);
        assert.deepEqual(updates[0].slice(7,9),[title,probe]);
        assert.match(updates[0][14],/^gate:/);
        const digest=createHash('sha256').update(after.disk).digest('hex');
        assert.deepEqual(JSON.parse(updates[0][14].slice(5)),[`${digest} ${target}`]);
        await page.click('#btnSessionMore');
        assert.ok(await finish.isHidden());
        await page.click('#btnSessionMore');
        assert.equal(await page.locator('.vfs-dirty-checkbox').count(),0);
      }
      console.log(`PASS Task probe ${label} runs=${expected.length} state=${after.task.state} drafts=${after.files.length} checkpoints=${after.checkpoints.length}`);
    }
    page.on('request',observe);
    try {
      await exercise('button');
      await exercise('Chinese',{command:'运行测试'});
      await exercise('slash',{command:'/test'});
      await exercise('failed button',{code:7});
      await exercise('failed slash',{command:'/test',code:7});
      await exercise('cancel',{finalize:true,cancel:true});
      await exercise('session switched',{finalize:true,switched:true});
      await exercise('failed finalize',{finalize:true,code:7});
      await exercise('confirmed',{finalize:true});
      assert.equal(runs().length,7);
    } finally {
      page.off('request',observe);
      if(!page.isClosed()){
        await notices.evaluate(log=>log.observer.disconnect());
        await notices.dispose();
      }
    }
  } finally { server.close(); }
};
