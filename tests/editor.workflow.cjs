// Launched by editor.project.ps1 against an isolated desktop build.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function checkPausedAgent(page,dir,rpc) {
  const requests=[];
  const server=require('node:http').createServer((req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',chunk=>body+=chunk);
    req.on('end',()=>{
      requests.push(JSON.parse(body));
      const event={usage:{prompt_tokens:80,completion_tokens:20,total_tokens:100},choices:[{index:0,delta:{content:`pause fixture ${requests.length} 中文“断点”📌\n建议断点 L7`},finish_reason:'stop'}]};
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
      res.end(`data: ${JSON.stringify(event).replace('📌','\\ud83d\\udccc')}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(Number(process.argv[3]),'127.0.0.1',resolve));
  const preview=page.locator('#pauseText'), input=page.locator('#taskMessageInput');
  const source=()=>fs.readFileSync(dir+'/src/App.zan','utf8');
  const before=source(), initial=await rpc('wb_dap_status');
  const open=async()=>{await page.click('#btnDbgAnalyze');await preview.filter({hasText:'App.zan:11'}).waitFor()};
  const send=async n=>{
    await page.click('#btnSendTaskMsg');
    await page.locator('#contextMessagesList').getByText(`pause fixture ${n} 中文“断点”📌`,{exact:false}).first().waitFor();
    await page.waitForFunction(async()=>!(await zan.invoke('getDashboardState',{})).isTaskRunning);
    assert.equal(requests.length,n);assert.equal(requests.at(-1).tools,undefined);
    assert.equal(requests.at(-1).messages.length,2);
    await page.locator('#pauseAttachment').waitFor({state:'hidden'});
    const card=page.locator('.pause-suggestion');
    assert.equal(await card.count(),1,'stack-only requests must not create actionable suggestions');
    if (n===1) {
      assert.match(await card.innerText(),/Console.WriteLine\(amount\)/);
      const {pauseRef}= (await rpc('getDashboardState')).context.entries.at(-1);
      assert.ok(pauseRef && !pauseRef.locals && !pauseRef.preview);
      const path='src/App.zan';
      const lines=[{line:5,condition:'quantity > 0',logMessage:'quantity={quantity}'}];
      const apply=diff=>rpc('wb_dap_breakpoints',{path,line:7,pauseRef,lines,...diff});
      for (const diff of [{line:5},{line:11},{lines:[]},{lines:[5]},{pauseRef:{...pauseRef,frameVersion:-1}},
        {pauseRef:{...pauseRef,sourceHash:'stale'}},{path:'src/Checkout.zan'}]) assert.equal((await apply(diff)).ok,false);
      assert.deepEqual((await rpc('wb_dap_status')).breakpointResults[path].map(b=>b.line),[5]);
      await card.locator('.pause-jump').click();
      await page.waitForFunction(()=>ed.getPosition().lineNumber===7 && ed.getPosition().column===9);
      await page.click('#btnModeWorkbench');
      await card.locator('.pause-apply').click();
      await card.filter({hasText:'调试器已确认'}).waitFor();
      assert.ok(await card.locator('.pause-apply').isDisabled());
      const applied=await rpc('wb_dap_status');
      assert.deepEqual(applied.breakpointResults[path].map(({line,condition,logMessage})=>({line,condition,logMessage})),
        [...lines,{line:7,condition:'',logMessage:''}]);
      assert.ok(applied.paused && applied.stopId===initial.stopId);
      assert.equal((await apply({})).ok,false);
    }
    await page.locator('#contextMessagesList .return-to-debug').last().click();
    await page.waitForFunction(()=>ed.getPosition().lineNumber===6 && document.querySelector('#debugFramesList .active')?.textContent.includes('App.zan:6'));
  };
  try {
    const caller=initial.frames[1];
    const base={workspaceRoot:initial.workspaceRoot,buildId:initial.buildId,stopId:initial.stopId,frameId:initial.frameId,frameVersion:initial.frameVersion,locals:[]};
    const view=async diff=>(await rpc('wb_dap_preview',{...base,...diff})).text;
    const stack=await view({});
    assert.match(stack,/App.zan:11/);assert.match(stack,/App.zan:6/);
    for (const diff of [{frameId:caller.id},{buildId:0},{stopId:-1},{frameVersion:-2},{workspaceRoot:'foreign'},
      {locals:[{name:'quantity',value:'999'}]},{locals:[{name:'quantity + 1',value:'37'}]}]) assert.equal(await view(diff),'');
    const dashboard=await rpc('getDashboardState');
    const reject=async preview=>{
      const action='send_task_message:'+JSON.stringify({projectId:dashboard.activeProjectId,sessionId:dashboard.activeSessionId,message:'stale preview',debugSnapshot:{...base,preview}});
      assert.match((await rpc('dispatchAction',action)).error,/重新预览/);
    };
    await reject(stack+'forged');
    await open();assert.equal(await preview.textContent(),stack);
    await page.keyboard.press('Escape');await page.locator('#pausePreview').waitFor({state:'hidden'});
    await page.evaluate(()=>document.getElementById('taskMessageInput').value='why price?');
    await open();await page.click('#pauseAttach');assert.equal(await input.inputValue(),'why price?');
    await page.click('#backToPause');
    await page.locator('#debugFramesList .debug-frame-item').nth(1).click();
    await page.waitForFunction(()=>document.querySelector('#pauseAttachmentTitle').textContent.includes('过期'));
    await reject(stack);
    await page.click('#btnModeWorkbench');await page.click('#btnSendTaskMsg');assert.equal(await input.inputValue(),'why price?');
    await page.click('#removePause');await page.click('#btnModeEditor');
    await open();await page.locator('#pauseLocals label').filter({hasText:'quantity = 3'}).locator('input').check();
    await page.check('#pauseSource');await preview.filter({hasText:'amount = Price(quantity)'}).waitFor();
    const reviewed=await preview.textContent();assert.match(reviewed,/int quantity = 3\n/);
    assert.match(reviewed,/▶ #1 src\/App.zan:6/);assert.doesNotMatch(reviewed,/quantity = 36|int amount = 12/);
    await page.click('#pauseAttach');assert.equal(await page.locator('#pauseAttachmentText').textContent(),reviewed);
    assert.equal(requests.length,0);await input.fill('/test');await page.click('#btnSendTaskMsg');assert.equal(await input.inputValue(),'/test');
    const question='why price? \\';
    await input.fill(question);await send(1);
    assert.equal(requests[0].messages[1].content,`${question}\n\n[ZAN_PAUSED_FRAME]\n${reviewed}[/ZAN_PAUSED_FRAME]`);
    assert.ok(!JSON.stringify(requests).includes('zan-project-check-'));
    await open();assert.equal(await page.locator('#pauseLocals input:checked,#pauseSource:checked').count(),0);
    await page.click('#pauseAttach');await input.fill('only stack');await send(2);
    assert.doesNotMatch(JSON.stringify(requests[1]),/quantity = 3|why price|pause fixture|Price\(quantity\)/);
    const metadata=await rpc('dispatchAction','local_agent:'+JSON.stringify({op:'contexts',project:dashboard.activeProjectId,session:dashboard.activeSessionId}));
    const frames=JSON.parse(metadata.rows).filter(r=>r.channel==='pause').reverse();
    assert.equal(frames.length,2);assert.doesNotMatch(metadata.rows,/quantity|why price|pause fixture|ZAN_PAUSED_FRAME/);
    for(const [i,r] of frames.entries()){
      const snapshot=requests[i].messages[1].content.split('[ZAN_PAUSED_FRAME]\n')[1].split('[/ZAN_PAUSED_FRAME]')[0];
      assert.deepEqual(r.parts,[{kind:'pause',bytes:Buffer.byteLength(snapshot)}]);
      assert.equal(r.tools,0);
    }
    console.log('PASS pause context matches both snapshots without retaining source, values or prompt');
    const final=await rpc('wb_dap_status');
    assert.ok(final.paused && final.stopId===initial.stopId && final.builtExe===initial.builtExe && final.frameId===caller.id);
    assert.equal(source(),before);
    assert.doesNotMatch(await page.locator('#contextMessagesList').innerText(),/ZAN_PAUSED_FRAME|磁盘源码|int quantity = 3/);
    await page.locator('#debugFramesList .debug-frame-item').first().click();
    await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='36');
    await page.waitForFunction(()=>document.querySelector('.pause-suggestion .pause-jump')?.disabled);
    console.log('PASS suggested line jump, explicit guarded addition, duplicate and stale rejection, existing condition/log retained');
    console.log('PASS read-only Agent pause preview, stale frame rejection, explicit caller values, source opt-in, isolated tool-free requests');
  } finally {server.close()}
}
async function checkDebugRestart(page,dir,rpc) {
  const press=key=>page.keyboard.press(key);
  const line=async n=>page.evaluate(n=>{ed.setPosition({lineNumber:n,column:9});ed.focus()},n);
  const edit=async text=>page.evaluate(text=>{
    const n=4, col=ed.getModel().getLineContent(n).indexOf('= ')+3;
    ed.executeEdits('test',[{range:new monaco.Range(n,col,n,ed.getModel().getLineMaxColumn(n)-1),text}]);
    ed.focus();
  },text);
  const source=()=>fs.readFileSync(dir+'/src/App.zan','utf8');
  const start=source();
  const pausedAt=async quantity=>page.waitForFunction(quantity=>
    document.querySelector('#debugStatusText').textContent.includes('暂停') &&
    document.querySelector('#debugFramesList').textContent.includes('App.zan:5') &&
    new RegExp('quantity\\s+'+quantity).test(document.querySelector('#debugLocalsList').innerText),quantity,{timeout:50000});
  await line(5);await press('F9');await press('F5');await pausedAt(3);
  const initial=await rpc('wb_dap_status');
  assert.ok(initial.builtExe.replaceAll('\\','/').includes('/.test/tool temp/zan-agent-'),initial.builtExe);
  assert.ok(fs.existsSync(initial.builtExe));
  assert.equal((await rpc('wb_dap_start',{workspaceRoot:dir,restartStop:initial.stopId-1})).ok,false);
  await edit('missingValue');assert.ok(await page.isDisabled('#btnDbgAnalyze'));await page.click('#btnDbgRestart');
  await page.locator('#debugStatusText').filter({hasText:'保留原暂停现场'}).waitFor({timeout:45000});
  const failed=await rpc('wb_dap_status');
  assert.equal(failed.stopId,initial.stopId);assert.equal(failed.builtExe,initial.builtExe);assert.ok(failed.paused);
  assert.equal((await rpc('wb_dap_eval',{stopId:failed.stopId,frameId:failed.frameId,frameVersion:failed.frameVersion,expression:'quantity'})).ok,true);
  await edit('4');await press('Control+Shift+F5');await pausedAt(4);
  const restarted=await rpc('wb_dap_status');
  assert.ok(restarted.stopId>initial.stopId && restarted.buildId>initial.buildId);
  assert.ok(!fs.existsSync(initial.builtExe));
  assert.equal(source(),start.replace('quantity = 3','quantity = 4'));
  console.log('PASS failed rebuild retains paused process, restart uses new source and preserved breakpoint');
  await line(7);await press('F9');await press('Control+Alt+b');
  const row=page.locator('.bp-row').filter({hasText:'App.zan:7'});
  await row.locator('.bp-log').click();await row.locator('input').fill('value={Price(1)}');await press('Enter');
  assert.ok(await row.locator('input').isVisible());
  await row.locator('input').fill('observed amount={amount}');await press('Enter');
  await page.waitForFunction(async()=> (await zan.invoke('wb_dap_status')).breakpointResults['src/App.zan']?.some(b=>b.line===7&&b.live&&b.verified&&b.logMessage==='observed amount={amount}'));
  await page.click('#btnDbgContinue');await page.locator('#editorDebugBar').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('#editorRunOutput').textContent.includes('observed amount=48'));
  assert.equal(source(),start.replace('quantity = 3','quantity = 4'));
  assert.ok(!fs.existsSync(restarted.builtExe));
  const ended=await rpc('wb_dap_status');
  assert.equal(ended.finishing,false);assert.equal(ended.running,false);assert.equal(ended.builtExe,'');
  assert.ok(!fs.existsSync(require('node:path').dirname(restarted.builtExe)),'finished debug session must release its own directory');
  await line(5);await press('F5');
  await page.locator('#debugStatusText').filter({hasText:'正在编译调试目标'}).waitFor();
  await edit('5');
  await page.locator('#debugStatusText').filter({hasText:'当前仍为旧版本'}).waitFor({timeout:45000});
  const modified=await rpc('wb_dap_status');
  assert.ok(modified.paused && fs.existsSync(modified.builtExe));
  assert.match(await page.evaluate(()=>ed.getValue()),/quantity = 5/);
  assert.match(source(),/quantity = 4/);
  // A concurrent status poll can see running=false while disconnect is still
  // releasing the executable. Assert cleanup as soon as Stop itself returns.
  const stopped=page.waitForResponse(res=>res.url().endsWith('/api/rpc') && res.request().postDataJSON()?.method==='wb_dap_stop');
  await page.evaluate(()=>ed.focus());await press('Shift+F5');
  await page.locator('#editorDebugBar').waitFor({state:'hidden'});
  await (await stopped).finished();
  assert.ok(!fs.existsSync(modified.builtExe));
  assert.match(await page.evaluate(()=>ed.getValue()),/quantity = 5/);
  console.log('PASS editing during compile stays unsaved and marked, Shift+F5 releases paused executable');
  await page.click('#editorStatusBps');
  for (let i=0;i<2;i++) await page.locator('.bp-row').first().getByText('移除',{exact:true}).click();
  await edit('3');await press('Control+s');
  for(let i=0;i<60 && source()!==start;i++) await wait(50);
  assert.equal(source(),start);
  await line(5);await press('Control+F5');
  await page.waitForFunction(()=>document.querySelector('#editorRunOutput').textContent.includes('[运行结束] exitCode=0'),null,{timeout:50000});
  assert.deepEqual(fs.readdirSync(dir+'/bin').filter(n=>/^_(run|debug)_target/.test(n)),[]);
  for(let i=0;i<30 && fs.readdirSync(dir+'/.test/tool temp').some(n=>n.startsWith('zan-agent-'));i++) await wait(100);
  assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(n=>n.startsWith('zan-agent-')),[]);
  console.log('PASS live logpoint prints amount=48 without source edits, continues and cleans run/debug outputs');
}

async function checkDesignerBom(page,dir) {
  const root=dir.replaceAll('\\','/');
  assert.match(root,/\/zan-project-check-[a-f\d]{32}$/i);
  assert.equal((await page.evaluate(()=>ZanEditor.workspaceRoot())).toLowerCase(),root.toLowerCase());
  assert.ok(!fs.lstatSync(root+'/src').isSymbolicLink());
  const html='src/DesignerBom.html', zanPath='src/DesignerBom.zan';
  const layout='<body><button id="submit" data-on-click="OnSubmit">提交订单</button></body>';
  const business='class DesignerBom {\r\n    public int KeepBusiness() { return 7; }\r\n}\r\n';
  const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
  const marked=text=>Buffer.from('\uFEFF'+text);
  const original={[html]:marked(layout),[zanPath]:Buffer.from(business)};
  const flipped={[html]:Buffer.from(layout),[zanPath]:marked(business)};
  const disk=path=>fs.readFileSync(root+'/'+path);
  const stamp=new Date(Math.floor(Date.now()/1000)*1000-60000);
  const put=(path,data,flag='w')=>{
    fs.writeFileSync(root+'/'+path,data,{flag});
    fs.utimesSync(root+'/'+path,stamp,stamp);
  };
  for (const path of [html,zanPath]) put(path,original[path],'wx');
  for (const path of [zanPath,html]) assert.ok(await page.evaluate(p=>ZanEditor.openFile(p),path));
  const importPair=()=>page.evaluate(()=>ZanEditor.openActiveInDesigner(false));
  for (const path of [html,zanPath]) {
    put(path,flipped[path]);
    await importPair();
    assert.ok(await page.locator('#btnModeEditor.active').count(),path+' stale tab imported');
    put(path,original[path]);
  }
  await importPair();
  await page.locator('#btnModeDesigner.active').waitFor();
  await page.click('#dsBtnCode');
  const area=page.locator('#dsCodeArea');
  const canvas=()=>page.evaluate(()=>ZanDesigner.getGeneratedCode().html);
  const draft=(await area.inputValue()).replace('提交订单','确认订单📌');
  assert.match(draft,/确认订单📌/);
  await area.fill(draft);
  const save=async error=>{
    await page.click('#dsBtnWrite');
    await page.waitForFunction(()=>!ZanDesigner.isSaving());
    const status=await page.textContent('#dsPreviewPill'), log=await page.textContent('#dsPreviewLogPre');
    if (error) {
      assert.match(status,/未完成/,status+' '+log);
      assert.ok(log.includes(error),log);
    } else assert.match(status,/^已(?:写入|保留)/,status+' '+log);
  };
  const batches=[];
  let race, typing;
  const intercept=async route=>{
    const request=route.request(), {method,params}=request.postDataJSON();
    if (method==='wb_read_file' && params.path===zanPath && params.withDigest && typing) {
      await area.fill(typing);
      typing=null;
    }
    if (method==='wb_lsp_save_batch' && params.op==='save') {
      batches.push(request);
      // Change the actual target after both reads. Leave the original native request and response intact.
      if (race) { put(race,flipped[race]);race=null; }
    }
    await route.continue();
  };
  await page.route('**/api/rpc',intercept);
  try {
    await save('同步回画布');
    assert.equal(await area.inputValue(),draft);
    await page.click('#dsBtnApplyCode');
    const preview=await canvas();
    assert.match(preview,/确认订单📌/);
    const newer=preview.replace('确认订单','继续编辑');
    typing=newer;
    await save('新编辑');
    assert.equal(await area.inputValue(),newer);
    await area.fill(preview);
    const retained=async(path,data)=>{
      for (const p of [html,zanPath]) assert.deepEqual(disk(p),p===path?data:original[p],p);
      assert.equal(await canvas(),preview);
      assert.equal(await area.inputValue(),preview);
    };
    for (const [path,data] of [[html,marked(layout.replace('提交','外部'))],[zanPath,Buffer.from(business.replace('7','9'))],
      [html,flipped[html]],[zanPath,flipped[zanPath]]]) {
      put(path,data);
      await save(path+' 已被外部修改');
      await retained(path,data);
      put(path,original[path]);
    }
    assert.equal(batches.length,0,'failed preflight submitted a batch');
    const batch=async error=>{
      const count=batches.length;
      await save(error);
      assert.equal(batches.length,count+1,'expected one native save');
      const request=batches.at(-1), files=request.postDataJSON().params.files;
      assert.deepEqual(files.map(f=>[f.path,f.expectedDigest.toLowerCase(),f.expectedRaw?.toLowerCase()]),
        [[html,hash(layout),hash(original[html])],[zanPath,hash(business),hash(original[zanPath])]]);
      return (await request.response()).json();
    };
    for (const path of [html,zanPath]) {
      race=path;
      const reply=await batch(path+' 已被外部修改');
      assert.equal(reply.ok,false);
      assert.equal(reply.conflict,true);
      assert.equal(reply.path,path);
      assert.equal(reply.diskDigest.toLowerCase(),hash(path===html?layout:business));
      assert.equal(reply.diskRawDigest.toLowerCase(),hash(flipped[path]));
      assert.equal(reply.diskBom,path===zanPath);
      await retained(path,flipped[path]);
      put(path,original[path]);
    }
    const reply=await batch();
    assert.equal(reply.ok,true);
    assert.deepEqual(disk(html),marked(preview));
    const code=disk(zanPath).toString('utf8');
    assert.ok(code.startsWith(business.slice(0,business.lastIndexOf('}'))));
    assert.doesNotMatch(code,/(?<!\r)\n/);
    assert.equal(code.match(/void OnSubmit\(/g)?.length,1);
    assert.deepEqual(reply.items.map(row=>row.path),[html,zanPath]);
    for (const row of reply.items) {
      assert.equal(row.bom,row.path===html);
      assert.equal(row.rawDigest.toLowerCase(),hash(disk(row.path)));
      assert.equal(row.digest.toLowerCase(),hash(row.path===html?preview:code));
    }
    await save();
    assert.equal(batches.length,3,'unchanged pair rewritten');
    await area.fill(newer);
    await page.click('#dsBtnApplyCode');
    const revised=await canvas();
    assert.match(revised,/继续编辑📌/);
    // Even an unchanged companion must pass preflight before a layout-only edit.
    put(zanPath,marked(code));
    await save(zanPath+' 已被外部修改');
    assert.equal(batches.length,3);
    assert.deepEqual(disk(html),marked(preview));
    assert.deepEqual(disk(zanPath),marked(code));
    assert.equal(await canvas(),revised);
    put(zanPath,Buffer.from(code));
    await save();
    assert.equal(batches.length,4);
    const next=batches.at(-1).postDataJSON().params.files;
    assert.deepEqual(next.map(f=>[f.path,f.expectedRaw.toLowerCase()]),[[html,hash(marked(preview))]]);
    assert.deepEqual(disk(html),marked(revised));
    assert.deepEqual(disk(zanPath),Buffer.from(code));
    console.log('PASS designer pair, stale import, draft retention, BOM preflight and native races, retry and inherited bytes');
  } finally { await page.unroute('**/api/rpc',intercept); }
}

async function run(dir) {
  let url;
  for(let i=0; i<80 && !url; i++) {
    await wait(200);
    url = fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  }
  assert.ok(url,'Desktop web server did not start');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:1480,height:910}});
  page.setDefaultTimeout(17000);
  const errors=[];
  page.on('response',res=>{if (res.status()===404) console.log('missing',new URL(res.url()).pathname.split('/assets/').pop())});
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  await page.addInitScript(()=>localStorage.setItem('zan.projectDiagnostics','off'));
  try {
    // Poll the listener outside the page so a Chromium error-page reload cannot interrupt the test.
    for (let attempt=0;;attempt++) {
      try {
        const response=await page.request.get(url,{timeout:2500});
        assert.equal(response.status(),200);
        break;
      } catch (error) {
        if (attempt>=20 || !/ECONNREFUSED|ECONNRESET|socket hang up/.test(error.message)) throw error;
        await wait(250);
      }
    }
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    const at=path=>page.waitForFunction(path=>ZanEditor.getActiveFile()?.path===path,path);
    const press=key=>page.keyboard.press(key);
    const active=async()=>page.evaluate(()=>ZanEditor.getActiveFile().path);
    await at('src/App.zan');
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:5,column:13});ed.focus()});
    await require('./editor.workflow-writes.cjs')(page,dir);
    await press('Control+t');await page.locator('#quickOpenInput').fill('App.Price(int)');
    await page.locator('#quickOpenFilters [data-group=method]').click();
    await page.locator('#quickOpenPreview mark').filter({hasText:'Price'}).waitFor();
    await press('Enter');await page.waitForFunction(()=>ed.getPosition().lineNumber===9 && ed.getPosition().column===23);
    await press('Alt+ArrowLeft');await page.waitForFunction(()=>ed.getPosition().lineNumber===5 && ed.getPosition().column===13);
    await press('Control+p');await page.locator('#quickOpenInput').fill('App.zan:6:18');await press('Enter');
    await page.waitForFunction(()=>ed.getPosition().lineNumber===6 && ed.getPosition().column===18);
    await press('Alt+ArrowLeft');await page.waitForFunction(()=>ed.getPosition().lineNumber===5 && ed.getPosition().column===13);
    console.log('PASS Ctrl+T typed signature and preview, Ctrl+P line/column and exact return');
    await press('F9');await press('Control+Alt+b');
    const bp=page.locator('.bp-row');
    await bp.waitFor();assert.match(await bp.innerText(),/App.zan:5.*amount/);
    await page.evaluate(()=>ed.executeEdits('test',[
      {range:new monaco.Range(5,1,5,1),text:'        // multiply\n'},
      {range:new monaco.Range(2,1,2,1),text:'// app\n'}]));
    assert.match(await bp.innerText(),/App.zan:7.*amount/);
    await page.evaluate(()=>ed.getModel().undo());
    assert.match(await bp.innerText(),/App.zan:5.*amount/);
    await bp.locator('button').first().click();
    assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),5);
    await page.evaluate(()=>{ed.setPosition({lineNumber:11,column:9});ed.focus()});
    await press('F9');await press('Control+Alt+b');
    const priceRow=bp.filter({hasText:'App.zan:11'});
    await priceRow.locator('.bp-edit').click();
    await priceRow.locator('input').fill('quantity == 36');await press('Enter');
    await priceRow.getByText('禁用',{exact:true}).click();
    assert.match(await priceRow.getAttribute('class'),/disabled/);
    await priceRow.getByText('启用',{exact:true}).click();
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(2,1,2,1),text:'// app\n'}]));
    assert.match(await bp.filter({hasText:'App.zan:12'}).innerText(),/quantity == 36/);
    await page.evaluate(()=>ed.getModel().undo());
    assert.match(await priceRow.innerText(),/quantity == 36/);
    await page.evaluate(()=>ed.focus());await press('F5');
    await page.waitForFunction(()=>document.querySelector('#debugStatusText').textContent.includes('暂停') && document.querySelector('#debugFramesList .debug-frame-item'),null,{timeout:50000});
    await page.waitForFunction(()=>ed.getPosition().lineNumber===5);
    assert.match(await page.locator('#debugFramesList').innerText(),/App.zan:5/);
    assert.match(await page.locator('#debugLocalsList').innerText(),/quantity\s+3/);
    await page.waitForFunction(()=>/◂\s*quantity\s*=\s*3/.test(document.querySelector('#monacoEditorContainer .view-lines')?.textContent));
    console.log('PASS paused frame values appear in source without evaluating extra expressions');
    console.log('Dap paused',await page.locator('#debugFramesList').innerText(),await page.locator('#debugLocalsList').innerText());
    if (process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-breakpoint.png'});
    const inputEval=page.locator('#debugEvalInput'), watch=page.locator('.debug-watch .debug-var-val');
    await page.locator('[data-watch=quantity]').click();
    await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='3');
    await inputEval.fill('quantity++');await press('Control+Enter');assert.equal(await watch.count(),1);
    await page.locator('#editorStatusBps').click();
    assert.match(await priceRow.innerText(),/已受理/);
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-condition.png'});
    await page.locator('.editor-drawer-tab[data-dtab="debug"]').click();
    await page.evaluate(()=>ed.focus());await press('F10');await page.waitForFunction(()=>ed.getPosition().lineNumber===6);
    await press('F5');await page.waitForFunction(()=>ed.getPosition().lineNumber===11);
    await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='36');
    const frames=page.locator('#debugFramesList .debug-frame-item');
    await inputEval.fill('quantity + 1');await press('Enter');
    await page.locator('#debugEvalResult').filter({hasText:'= 37'}).waitFor();
    await inputEval.fill('units');await press('Control+Enter');
    console.log('Price locals',await page.locator('#debugLocalsList').innerText(),await frames.allTextContents());
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-watch.png'});
    await frames.nth(1).click();
    await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='3');
    assert.match(await page.locator('#debugLocalsList').innerText(),/quantity\s+3/);
    await page.locator('.monaco-dbg-caller').first().waitFor();
    await page.locator('.monaco-dbg-line').first().waitFor();
    assert.equal(await page.locator('#debugEvalResult').textContent(),'');
    await page.waitForFunction(()=>document.querySelectorAll('.debug-watch .debug-var-val')[1]?.textContent==='无法求值');
    await inputEval.fill('quantity + 1');await press('Enter');
    await page.locator('#debugEvalResult').filter({hasText:'= 4'}).waitFor();
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-caller.png'});
    await frames.first().click();await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='36');
    await page.locator('.debug-watch button').last().click();
    await page.locator('#editorStatusBps').click();
    await priceRow.getByText('移除',{exact:true}).click();
    await bp.filter({hasText:'调试器已确认'}).waitFor();
    const rpc = (method,params={})=>page.evaluate(async ({method,params})=>{
      const response=await fetch('api/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,params})});
      return response.json();
    },{method,params});
    const paused=await rpc('wb_dap_status');
    const stale={frameId:paused.frames[1].id,stopId:paused.stopId-1};
    assert.match((await rpc('wb_dap_frame',stale)).error,/暂停位置已改变/);
    assert.equal((await rpc('wb_dap_eval',{...stale,frameId:paused.frameId,expression:'quantity'})).ok,false);
    assert.equal((await rpc('wb_dap_status')).frameId,paused.frameId);
    const rejected=await rpc('wb_dap_breakpoints',{path:'src/App.zan',lines:[5,9999]});
    assert.equal(rejected.body.breakpoints[1].verified,false);
    const problem=(await rpc('wb_dap_status')).breakpointResults['src/App.zan'][1];
    assert.equal(problem.line,9999);assert.equal(problem.verified,false);assert.ok(problem.message);
    console.log('PASS stale frame and stale evaluation rejected, breakpoint reason',problem.message);
    const existing=bp.filter({hasText:'App.zan:5'});
    await existing.locator('.bp-edit').click();await existing.locator('input').fill('quantity > 0');await press('Enter');
    await existing.locator('.bp-log').click();await existing.locator('input').fill('quantity={quantity}');await press('Enter');
    await page.waitForFunction(async()=>(await zan.invoke('wb_dap_status')).breakpointResults['src/App.zan']?.[0]?.logMessage==='quantity={quantity}');
    await page.locator('.editor-drawer-tab[data-dtab="debug"]').click();
    await checkPausedAgent(page,dir,rpc);
    await frames.nth(1).click();
    await page.waitForFunction(()=>document.querySelector('.debug-watch .debug-var-val')?.textContent==='3');
    await page.evaluate(()=>ed.focus());
    console.log('PASS conditional breakpoint, live update, selected frame, scoped locals, evaluation and automatic watches');
    await press('F5');await page.waitForFunction(()=>ed.getPosition().lineNumber===7 && document.querySelector('#debugFramesList').textContent.includes('App.zan:7'));
    assert.equal((await rpc('wb_dap_status')).frames[0].line,7);
    console.log('PASS real debuggee stopped on the Agent-suggested line');
    await page.evaluate(()=>ed.focus());await press('F5');await page.locator('#editorDebugBar').waitFor({state:'hidden'});
    await page.locator('#editorStatusBps').click();await bp.filter({hasText:'App.zan:7'}).getByText('移除',{exact:true}).click();
    await bp.locator('button').last().click();
    assert.equal(await bp.count(),0);
    console.log('PASS F9, breakpoint edits, list, F5, DAP pause, F10, continue, remove');
    await checkDebugRestart(page,dir,rpc);
    await page.locator('#btnEditorMore').click();await page.locator('#btnPublishProject').click();
    await page.locator('#pubTargetsGrid input:checked').first().waitFor();
    await page.locator('#btnPubStartNow').click();
    await page.waitForFunction(()=>/发布完成|发布失败|未确认/.test(document.querySelector('#pubProgressText').textContent),null,{timeout:90000});
    assert.match(await page.locator('#pubProgressText').innerText(),/发布完成/);
    const exe=await page.locator('#pubArtifactsList button').first().getAttribute('data-path');
    assert.ok(fs.existsSync(exe));
    assert.equal(require('node:child_process').execFileSync(exe,[],{cwd:dir,encoding:'utf8',windowsHide:true,timeout:15000}).trim(),'36');
    console.log('PASS published executable runs and prints 36');
    if (process.env.SHOT_DIR) await page.locator('#modalPublishStudio .publish-studio-dialog').first().screenshot({path:process.env.SHOT_DIR+'/zan-publish.png',timeout:3000}).catch(()=>page.screenshot({path:process.env.SHOT_DIR+'/zan-publish.png'}));
    await page.locator('#btnClosePubModal').click();
    await page.evaluate(()=>ed.focus());await press('Control+Shift+a');
    const input=page.locator('#newFilePathInput'), panel=page.locator('#newFileInlineBox');
    const create=async(kind,path)=>{
      await panel.locator(`[data-item-kind="${kind}"]`).click();
      await input.fill(path);await press('Enter');
    };
    await create('folder','src/Ui/Forms');
    const folder=page.locator('.file-tree-node[data-path="src/ui/forms"] > .file-tree-row');
    await folder.waitFor();
    await page.locator('#btnRefreshFiles').click();await folder.waitFor();
    await folder.locator('.tree-add').click();assert.equal(await input.inputValue(),'src/Ui/Forms/');
    // Delay the real reply outside the bridge's request queue. This lets a
    // second action finish while the first is still waiting for its result.
    async function delayedItem(method,path,submit,during) {
      await page.evaluate(({method,path})=>{
        const invoke=zan.invoke;
        const pending=window.pendingItem={invoke};
        const gate=new Promise(resolve=>pending.release=resolve);
        zan.invoke=async(name,params)=>{
          const reply=await invoke(name,params);
          if(name===method && params?.path===path){
            pending.held=true;
            await gate;
          }
          return reply;
        };
      },{method,path});
      try {
        await submit();
        await page.waitForFunction(()=>window.pendingItem.held);
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        assert.ok(await input.isDisabled());
        await during();
      } finally {
        await page.evaluate(()=>{
          zan.invoke=window.pendingItem.invoke;
          window.pendingItem.release();
          delete window.pendingItem;
        });
      }
      await page.locator('#treeNotice').filter({hasText:'已创建 '+path}).waitFor();
      assert.ok(fs.existsSync(dir+'/'+path));
    }
    const viewModel='src/Ui/Forms/InvoiceViewModel.zan';
    await delayedItem('wb_create_item',viewModel,()=>create('class',viewModel.slice(0,-4)),async()=>{
      assert.ok(await input.evaluate(n=>document.activeElement!==n));
    });
    await at(viewModel);
    assert.ok(await page.evaluate(()=>ed.hasTextFocus() && ed.getPosition().lineNumber===4 && ed.getPosition().column===5));
    assert.match(fs.readFileSync(dir+'/'+await active(),'utf8'),/public class InvoiceViewModel/);
    console.log('PASS delayed class creation opens the new file at its insertion point after Enter');
    const search=page.locator('#fileTreeSearch');
    await folder.locator('.tree-add').click();
    await delayedItem('wb_create_item','src/Focus.txt',()=>create('file','src/Focus.txt'),async()=>{
      await search.click();await search.fill('Forms');
    });
    assert.equal(await active(),viewModel);
    assert.ok(await search.evaluate(n=>n===document.activeElement && n.value==='Forms'));
    await search.fill('');
    await folder.locator('.tree-add').click();
    await delayedItem('wb_read_file','src/Deferred.txt',async()=>{
      await panel.locator('[data-item-kind="file"]').click();
      await input.fill('src/Deferred.txt');await page.click('#btnNewFileCreate');
    },async()=>{
      await page.locator('.editor-tab[data-path="src/App.zan"]').click();await at('src/App.zan');
    });
    assert.equal(await active(),'src/App.zan');
    assert.ok(await page.evaluate(()=>ed.hasTextFocus()));
    assert.equal(await page.locator('.editor-tab[data-path="src/Focus.txt"],.editor-tab[data-path="src/Deferred.txt"]').count(),0);
    console.log('PASS delayed creation preserves search focus and delayed file read respects a later tab switch');
    const menu=page.locator('#treeMenu'),sub=page.locator('#treeNewMenu');
    const action=id=>menu.locator(`[data-action="${id}"]`);
    const treeRow=path=>page.locator(`.file-tree-node[data-path="${path.toLowerCase()}"] > .file-tree-row`);
    const right=async row=>{await row.click({button:'right'});await menu.waitFor()};
    await right(folder);await action('new').hover();await sub.waitFor();
    assert.equal(await sub.locator('button').count(),5);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree37-folder.png'});
    await sub.locator('[data-action=interface]').click();
    assert.equal(await input.inputValue(),'src/Ui/Forms/');
    assert.equal(await panel.locator('[aria-pressed=true]').getAttribute('data-item-kind'),'interface');
    await input.fill('src/Ui/Forms/IOrderView');await press('Enter');
    await at('src/Ui/Forms/IOrderView.zan');
    assert.match(fs.readFileSync(dir+'/'+await active(),'utf8'),/public interface IOrderView/);
    await folder.locator('.tree-add').click();await create('window','src/Ui/Forms/InvoiceViewModel');
    await page.locator('#newItemPreview.invalid').waitFor();
    assert.equal(fs.existsSync(dir+'/src/Ui/Forms/InvoiceViewModel.html'),false);
    assert.match(fs.readFileSync(dir+'/src/Ui/Forms/InvoiceViewModel.zan','utf8'),/public class InvoiceViewModel/);
    const original='<body>existing window</body>';
    fs.writeFileSync(dir+'/src/Ui/Forms/Existing.html',original);
    await create('window','src/Ui/Forms/Existing');
    await page.locator('#newItemPreview.invalid').filter({hasText:'.html'}).waitFor();
    assert.equal(fs.existsSync(dir+'/src/Ui/Forms/Existing.zan'),false);
    assert.equal(fs.readFileSync(dir+'/src/Ui/Forms/Existing.html','utf8'),original);
    await create('window','src/Ui/Forms/SettingsForm');
    await at('src/Ui/Forms/SettingsForm.zan');
    const form=fs.readFileSync(dir+'/'+await active(),'utf8');
    assert.match(form,/namespace Views;[\s\S]*HtmlView\("SettingsForm.html"\)[\s\S]*class SettingsForm/);
    await page.locator('#btnSwitchCompanion').click();await at('src/Ui/Forms/SettingsForm.html');
    assert.match(fs.readFileSync(dir+'/'+await active(),'utf8'),/OnActionClick/);
    await page.locator('#btnSwitchCompanion').click();await at('src/Ui/Forms/SettingsForm.zan');
    await page.evaluate(()=>{
      const line=ed.getModel().findMatches('this.StatusText.Set',false,false,true,null,false)[0].range.startLineNumber;
      ed.executeEdits('test',[{range:new monaco.Range(line,1,line,1),text:'        var button = this.btnAction;\n'}]);
      ed.setPosition({lineNumber:line,column:28});ed.focus();
    });
    await press('F12');await at('src/Ui/Forms/SettingsForm.html');
    await page.waitForFunction(()=>ed.getModel().getWordAtPosition(ed.getPosition())?.word==='btnAction');
    assert.match(await page.evaluate(()=>ed.getModel().getLineContent(ed.getPosition().lineNumber)),/id="btnAction"/);
    await page.locator('#btnSwitchCompanion').click();await at('src/Ui/Forms/SettingsForm.zan');
    await page.evaluate(()=>ed.getModel().undo());
    console.log('PASS F12 from a form field to its HTML id');
    await folder.locator('.tree-add').click();await create('file','src/Ui/Forms/Notes.txt');
    await at('src/Ui/Forms/Notes.txt');assert.equal(fs.statSync(dir+'/'+await active()).size,0);
    await folder.locator('.tree-add').click();await panel.locator('[data-item-kind="window"]').click();
    await input.fill('src/Ui/Forms/OrdersForm');
    if (process.env.SHOT_DIR) await page.locator('#viewFiles').screenshot({path:process.env.SHOT_DIR+'/zan-new-item.png'});
    await press('Escape');
    const notes=treeRow('src/Ui/Forms/Notes.txt'), formRow=treeRow('src/Ui/Forms/SettingsForm.zan');
    // Intercept platform actions without opening a window or changing the user's clipboard.
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>window.copied=t}}));
    await right(formRow);await action('relative').click();
    assert.equal(await page.evaluate(()=>window.copied),'src/Ui/Forms/SettingsForm.zan');
    await right(folder);await action('absolute').click();
    const absolute=await page.evaluate(()=>window.copied);
    assert.equal(absolute.replaceAll('\\','/').toLowerCase(),(dir+'/src/Ui/Forms').replaceAll('\\','/').toLowerCase());
    let revealed;
    const reveal=async route=>{
      const req=route.request().postDataJSON();
      if (req.method!=='wb_publish_open_output') return route.continue();
      revealed=req.params.path;await route.fulfill({json:{ok:true}});
    };
    await page.route('**/api/rpc',reveal);
    await right(formRow);await action('reveal').click();
    for(let i=0;i<30 && !revealed;i++) await wait(50);
    assert.equal(revealed,absolute+'/SettingsForm.zan');await page.unroute('**/api/rpc',reveal);
    await page.locator('#btnToggleTheme').click();
    await right(formRow);assert.equal(await active(),'src/Ui/Forms/Notes.txt');
    if(process.env.SHOT_DIR) {
      await page.locator('#treeNotice').waitFor({state:'hidden'});
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree37-file.png'});
    }
    await action('companion').click();await at('src/Ui/Forms/SettingsForm.html');
    await page.locator('#btnToggleTheme').click();
    await right(notes);await action('new').click();await sub.locator('[data-action=window]').click();
    assert.equal(await input.inputValue(),'src/Ui/Forms/');assert.equal(await panel.locator('[aria-pressed=true]').getAttribute('data-item-kind'),'window');
    await press('Escape');
    await right(notes);await page.locator('#fileTreeSearch').click();await menu.waitFor({state:'hidden'});
    await right(notes);await action('open').click();await at('src/Ui/Forms/Notes.txt');
    const change=page.locator('#treeFileDialog'),target=page.locator('#treeFilePath');
    await right(notes);await action('rename').click();await change.waitFor();
    assert.equal(await target.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'Notes');
    await target.fill('src/Ui/Forms/SettingsForm.zan');await press('Enter');
    await change.locator('#treeFileHint.invalid').waitFor();assert.equal(fs.readFileSync(dir+'/src/Ui/Forms/SettingsForm.zan','utf8'),form);
    await target.fill('src/Ui/Moved.txt');await press('Enter');
    const moved=treeRow('src/Ui/Moved.txt');await moved.waitFor();await at('src/Ui/Moved.txt');
    assert.equal(fs.existsSync(dir+'/src/Ui/Forms/Notes.txt'),false);
    await moved.focus();await press('Control+x');
    await page.evaluate(()=>ed.trigger('keyboard','type',{text:'unsaved'}));
    await right(formRow);await action('open').click();await at('src/Ui/Forms/SettingsForm.zan');
    await folder.focus();await press('Control+v');
    await page.locator('#treeNotice').filter({hasText:'未保存'}).waitFor();
    assert.equal(fs.existsSync(dir+'/src/Ui/Forms/Moved.txt'),false);
    await press('Escape');
    await right(moved);await action('delete').click();await change.waitFor();
    assert.ok(await page.locator('#treeFileApply').isDisabled());await press('Escape');
    await moved.click();await at('src/Ui/Moved.txt');assert.equal(await page.evaluate(()=>ed.getValue()),'unsaved');
    // Hold only delivery of the real save reply, outside the bridge's write queue.
    const deleteDuringSave=async(mode,during)=>{
      const path='src/Ui/Moved.txt', file=dir+'/'+path, failed=mode==='readonly', clean=mode==='clean';
      const apply=change.locator('#treeFileApply'), cancel=change.locator('#treeFileCancel');
      const saving=page.locator(`.editor-tab[data-path="${path}"] .editor-tab-saving`);
      const permissions=fs.lstatSync(file);
      assert.ok(permissions.isFile() && !permissions.isSymbolicLink());
      assert.equal(fs.readFileSync(file,'utf8'),'');
      await page.evaluate(path=>{
        const invoke=zan.invoke, gate=window.treeSaveCheck={invoke,saves:0,deletes:0};
        const held=new Promise(resolve=>gate.release=resolve);
        zan.invoke=function(method,params){
          if(params?.path===path && method==='wb_delete_file') gate.deletes++;
          if(params?.path!==path || method!=='wb_lsp_save') return invoke.apply(this,arguments);
          gate.saves++;
          return invoke.apply(this,arguments).then(async reply=>{
            gate.reply={ok:reply.ok,content:params.content};
            await held;
            return reply;
          });
        };
        ed.focus();
      },path);
      try {
        if(failed) fs.chmodSync(file,0o444);
        await press('Control+s');
        await saving.waitFor();
        if(mode==='typing') await page.keyboard.type('later');
        if(during) await during();
        await right(moved);await action('delete').click();await change.waitFor();
        assert.equal(await change.locator('#treeFileTarget').textContent(),path);
        assert.ok(await saving.isVisible() && await apply.isDisabled());
        assert.ok(await cancel.evaluate(e=>e===document.activeElement));
        await page.waitForFunction(()=>window.treeSaveCheck.reply);
        const receipt=await page.evaluate(()=>{
          const gate=window.treeSaveCheck;
          gate.release();
          return gate.reply;
        });
        assert.deepEqual(receipt,{ok:!failed,content:failed?'unsaved':''},mode);
        await saving.waitFor({state:'detached'});
        console.log('Tree save',mode,JSON.stringify(await page.evaluate(path=>({
          ok:window.treeSaveCheck.reply.ok,saves:window.treeSaveCheck.saves,deletes:window.treeSaveCheck.deletes,
          dirty:ZanEditor.isFileDirty(path),length:ed.getValue().length,
          disabled:document.getElementById('treeFileApply').disabled,cancel:document.activeElement.id==='treeFileCancel'
        }),path)));
        if(clean) await change.locator('#treeFileApply:enabled').waitFor();
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        assert.deepEqual(await page.evaluate(path=>({
          active:ZanEditor.getActivePath(), dirty:ZanEditor.isFileDirty(path), text:ed.getValue(),
          saves:window.treeSaveCheck.saves, deletes:window.treeSaveCheck.deletes
        }),path),{active:path,dirty:!clean,text:failed?'unsaved':clean?'':'later',saves:1,deletes:0},mode);
        assert.ok(await change.isVisible() && await cancel.evaluate(e=>e===document.activeElement));
        assert.equal(await apply.isDisabled(),!clean);
        assert.equal(fs.readFileSync(file,'utf8'),'');
        if(clean) {
          await apply.click();
          await moved.waitFor({state:'detached'});assert.ok(!fs.existsSync(file));
          assert.equal(await page.evaluate(()=>window.treeSaveCheck.deletes),1);
        } else {
          await cancel.click();await change.waitFor({state:'hidden'});
          assert.equal(fs.readFileSync(file,'utf8'),'');
        }
      } finally {
        try {
          await page.evaluate(()=>{
            window.treeSaveCheck.release();
            zan.invoke=window.treeSaveCheck.invoke;
            delete window.treeSaveCheck;
          });
        } finally {
          if(failed && fs.existsSync(file)) fs.chmodSync(file,permissions.mode & 0o777);
        }
      }
    };
    await deleteDuringSave('readonly');
    await page.evaluate(()=>ed.getModel().undo());
    await deleteDuringSave('typing');
    await page.evaluate(()=>ed.getModel().undo());
    await deleteDuringSave('clean',async()=>{
      await moved.focus();await press('Shift+F10');await menu.waitFor();await press('Escape');
      await menu.waitFor({state:'hidden'});await press('F2');await change.waitFor();await press('Escape');
      await moved.focus();await press('Delete');await change.waitFor();await press('Escape');
      assert.ok(fs.existsSync(dir+'/src/Ui/Moved.txt'));
      for (const method of ['wb_rename_file','wb_copy_file','wb_delete_file']) {
        const path='src/Ui/Moved.txt';
        const result=await rpc(method,{rootPath:dir+'/Previous',path,oldPath:path,newPath:'src/Ui/Stale.txt'});
        assert.equal(result.ok,false);assert.match(result.error,/工程已切换/);
        assert.ok(fs.existsSync(dir+'/'+path));
      }
    });
    await right(folder);await action('collapse').click();assert.ok(!await formRow.isVisible());
    await right(folder);await action('expand').click();await formRow.waitFor();
    await page.locator('#projectFilesList').focus();await press('Shift+F10');await menu.waitFor();
    assert.equal(await action('delete').count(),0);await press('ArrowRight');await sub.waitFor();
    await press('End');await press('Enter');assert.equal(await input.inputValue(),'');
    assert.equal(await panel.locator('[aria-pressed=true]').getAttribute('data-item-kind'),'folder');await press('Escape');
    console.log('PASS tree menus, sibling view, safe move, dirty background file, cancel, delete, keyboard and root');
    const tree=page.locator('#projectFilesList'), ui=treeRow('src/Ui');
    const bytes=Buffer.from([239,187,191,65,0,255,13,10]);
    const source='src/Ui/Forms/Bytes.txt', bytesRow=treeRow(source);
    fs.writeFileSync(dir+'/'+source,bytes);
    await page.locator('#btnRefreshFiles').click();await bytesRow.waitFor();
    await right(bytesRow);assert.ok(await action('paste').isDisabled());
    await action('cut').click();assert.match(await bytesRow.getAttribute('class'),/tree-cut/);
    await page.locator('#btnRefreshFiles').click();await bytesRow.waitFor();
    assert.match(await bytesRow.getAttribute('class'),/tree-cut/);
    await bytesRow.focus();await press('Escape');assert.doesNotMatch(await bytesRow.getAttribute('class'),/tree-cut/);
    await right(bytesRow);await action('copy').click();
    await right(ui);assert.ok(await action('paste').isEnabled());
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree39-paste.png'});
    await action('paste').click();const pasted=treeRow('src/Ui/Bytes.txt');await pasted.waitFor();
    assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Bytes.txt'),bytes);
    assert.equal(await page.evaluate(()=>window.copied),absolute);
    assert.ok(await pasted.evaluate(row=>row===document.activeElement));
    await press('Control+v');await change.waitFor();
    assert.equal(await target.inputValue(),'src/Ui/Bytes - 副本.txt');
    await target.fill('src/Ui/Bytes.txt');await press('Enter');await change.locator('#treeFileHint.invalid').waitFor();
    await target.fill('src/Ui/Bytes - 副本.txt');await press('Enter');
    const duplicate=treeRow('src/Ui/Bytes - 副本.txt');await duplicate.waitFor();
    assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Bytes - 副本.txt'),bytes);
    await bytesRow.focus();await press('Control+c');await tree.focus();await press('Control+v');
    const rootBytes=treeRow('Bytes.txt');await rootBytes.waitFor();
    assert.deepEqual(fs.readFileSync(dir+'/Bytes.txt'),bytes);
    await rootBytes.focus();await press('Control+x');await ui.focus();await press('Control+v');await change.waitFor();
    assert.equal(await target.inputValue(),'src/Ui/Bytes - 副本 (2).txt');
    await press('Escape');assert.ok(fs.existsSync(dir+'/Bytes.txt'));
    await target.waitFor({state:'hidden'});await rootBytes.focus();await press('Escape');
    await duplicate.dragTo(folder);
    const dragged=treeRow('src/Ui/Forms/Bytes - 副本.txt');await dragged.waitFor();
    assert.ok(!fs.existsSync(dir+'/src/Ui/Bytes - 副本.txt'));
    await page.keyboard.down('Control');
    try {await dragged.dragTo(ui);} finally {await page.keyboard.up('Control');}
    await duplicate.waitFor();assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Forms/Bytes - 副本.txt'),bytes);
    assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Bytes - 副本.txt'),bytes);
    assert.equal(await page.locator('.tree-drop,.tree-cut').count(),0);
    const rootPath=absolute.slice(0,-'/src/Ui/Forms'.length);
    for (const method of ['wb_copy_file','wb_rename_file']) {
      for (const newPath of ['../invalid.txt','src/Ui','src/Ui/Forms/Existing.html','bin/invalid.txt']) {
        const result=await rpc(method,{rootPath,oldPath:source,newPath});
        assert.equal(result.ok,false);assert.doesNotMatch(result.error,/工程已切换/);
      }
    }
    assert.deepEqual(fs.readFileSync(dir+'/'+source),bytes);
    assert.equal(fs.readFileSync(dir+'/src/Ui/Forms/Existing.html','utf8'),original);
    console.log('PASS file clipboard, byte preservation, collision, keyboard, drag move, Ctrl+drag copy, stale root and no replacement');
    const invoice=treeRow('src/Invoice.zan'), destination='src/Ui/Invoice.zan';
    await invoice.click();await at('src/Invoice.zan');
    await page.evaluate(()=>{ed.setPosition({lineNumber:1,column:26});ed.focus()});
    await press('F9');await press('Control+Alt+b');
    const invoiceBp=page.locator('.bp-row').filter({hasText:'Invoice.zan:1'});await invoiceBp.waitFor();
    await invoice.focus();await press('Control+x');await ui.focus();await press('Control+v');
    await treeRow(destination).waitFor();await at(destination);
    assert.equal(await page.evaluate(()=>ed.getPosition().column),26);
    assert.match(await invoiceBp.innerText(),/src\/Ui\/Invoice.zan:1/);
    assert.equal(fs.existsSync(dir+'/src/Invoice.zan'),false);
    await right(ui);assert.ok(await action('paste').isDisabled());await press('Escape');
    await treeRow('src/Checkout.zan').click();await at('src/Checkout.zan');
    await page.evaluate(()=>{ed.setPosition({lineNumber:4,column:26});ed.focus()});
    await press('F12');await at(destination);
    await invoiceBp.locator('button').last().click();
    console.log('PASS cut/paste follows active tab, caret, breakpoint and F12 to relocated method');
    // A disk change after rendering the tree must not be overwritten by paste.
    fs.writeFileSync(dir+'/src/Bytes.txt','external');
    await bytesRow.focus();await press('Control+x');await treeRow('src').focus();await press('Control+v');
    await page.locator('#treeNotice').filter({hasText:'已存在'}).waitFor();
    assert.equal(fs.readFileSync(dir+'/src/Bytes.txt','utf8'),'external');
    assert.deepEqual(fs.readFileSync(dir+'/'+source),bytes);
    assert.match(await bytesRow.getAttribute('class'),/tree-cut/);await press('Escape');
    // Use a template to avoid defining the same class twice in the compiler check.
    const template='src/Ui/Template.txt', generated='src/Ui/Receipt.zan';
    const code='class Receipt { public int Amount() { return 42; } }';
    fs.writeFileSync(dir+'/'+template,code);
    await page.locator('#btnRefreshFiles').click();await treeRow(template).waitFor();
    await treeRow(template).focus();await press('Control+c');await press('Control+v');await change.waitFor();
    await target.fill(generated);await press('Enter');await treeRow(generated).waitFor();
    assert.equal(await page.evaluate(path=>ZanRelations.sourceOf(path),generated),code);
    assert.ok(await page.evaluate(()=>ZanIntelliSense.searchSymbols('Receipt.Amount').some(s=>s.kind==='method')));
    assert.equal(await active(),destination);
    console.log('PASS external collision retains source and target, copied code indexed before opening');
    const done=async path=>{
      await treeRow(path).waitFor();
      await page.waitForFunction(()=>!document.getElementById('treeFileApply').disabled);
    };
    const directoryRpc=params=>rpc('wb_directory_action',{rootPath,oldPath:'src/Ui',action:'move',...params});
    const assets='src/Ui/Assets.v1', assetRow=treeRow(assets);
    fs.mkdirSync(dir+'/'+assets+'/Icons/Blank',{recursive:true});
    fs.writeFileSync(dir+'/'+assets+'/Icons/图标.dat',bytes);
    fs.writeFileSync(dir+'/'+assets+'/.metadata','fixture');
    fs.writeFileSync(dir+'/'+assets+'/Theme.css','body{}');
    await page.locator('#btnRefreshFiles').click();await assetRow.waitFor();
    await assetRow.focus();await press('F2');await change.waitFor();
    assert.equal(await target.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'Assets.v1');
    await target.fill(assets+'/Icons/Nested');await press('Enter');
    await change.locator('#treeFileHint.invalid').filter({hasText:'子目录'}).waitFor();await press('Escape');
    await right(assetRow);assert.ok(await action('delete').isDisabled());await action('copy').click();
    await right(treeRow(assets+'/Icons'));assert.ok(await action('paste').isDisabled());await press('Escape');
    await right(ui);await action('paste').click();await change.waitFor();
    assert.equal(await target.inputValue(),assets+' - 副本');
    await target.fill('src/Ui/Media');await press('Enter');await done('src/Ui/Media');
    assert.equal(fs.readFileSync(dir+'/src/Ui/Media/.metadata','utf8'),'fixture');
    assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Media/Icons/图标.dat'),bytes);
    assert.ok(fs.statSync(dir+'/src/Ui/Media/Icons/Blank').isDirectory());
    assert.equal(fs.readdirSync(dir).some(name=>name.startsWith('.zan-copy-')),false);
    const media=treeRow('src/Ui/Media');await media.dragTo(treeRow('src'));
    await done('src/Media');assert.equal(fs.existsSync(dir+'/src/Ui/Media'),false);
    await treeRow('src/Media').focus();await press('Control+x');await folder.focus();await press('Control+v');
    await done('src/Ui/Forms/Media');assert.ok(!fs.existsSync(dir+'/src/Media'));
    const blank=treeRow('src/Ui/Forms/Media/Icons/Blank');
    await blank.focus();await press('Delete');await change.waitFor();await press('Escape');
    assert.ok(fs.existsSync(dir+'/src/Ui/Forms/Media/Icons/Blank'));
    await right(blank);await action('delete').click();await page.locator('#treeFileApply').click();
    await blank.waitFor({state:'detached'});assert.equal(fs.existsSync(dir+'/src/Ui/Forms/Media/Icons/Blank'),false);
    await treeRow('src/Ui/Forms/Media/Icons').focus();await press('Delete');await change.waitFor();
    await page.locator('#treeFileApply').click();await change.locator('#treeFileHint.invalid').filter({hasText:'空目录'}).waitFor();
    await press('Escape');assert.deepEqual(fs.readFileSync(dir+'/src/Ui/Forms/Media/Icons/图标.dat'),bytes);
    for (const params of [{oldPath:'',newPath:'Invalid'},{newPath:'src/ui/Forms/Nested'},
        {action:'copy',newPath:'src/Ui/Forms'},{newPath:'../Invalid'},{newPath:'src/Checkout.zan'},
        {newPath:'src'},{newPath:'src/Invalid',rootPath:dir+'/Previous'},{action:'deleteEmpty'}]) {
      const result=await directoryRpc(params);assert.equal(result.ok,false,JSON.stringify(params));
    }
    assert.ok(fs.existsSync(dir+'/'+destination));assert.ok(!fs.existsSync(dir+'/src/Ui/Forms/Nested'));
    fs.mkdirSync(dir+'/Archive/Repo/.git',{recursive:true});
    fs.writeFileSync(dir+'/Archive/Keep.dat',bytes);
    const rejectedCopy=await directoryRpc({oldPath:'Archive',newPath:'Archive2',action:'copy'});
    assert.equal(rejectedCopy.ok,false);assert.match(rejectedCopy.error,/Git/);
    assert.equal(fs.existsSync(dir+'/Archive2'),false);
    assert.deepEqual(fs.readFileSync(dir+'/Archive/Keep.dat'),bytes);
    assert.equal(fs.readdirSync(dir).some(name=>name.startsWith('.zan-copy-')),false);
    console.log('PASS directory copy, hidden/binary resources, empty children, drag, cut, safe empty deletion and target checks');
    await page.evaluate(()=>{ed.setPosition({lineNumber:1,column:23});ed.focus()});
    await press('F9');await press('Control+Alt+b');await invoiceBp.waitFor();
    await invoiceBp.locator('.bp-edit').click();await invoiceBp.locator('input').fill('units > 0');await press('Enter');
    await page.locator(`.editor-tab-close[data-close="${destination}"]`).click();
    await treeRow(template).click();await at(template);
    await page.evaluate(()=>ed.trigger('keyboard','type',{text:'unsaved child'}));
    await formRow.click();await at('src/Ui/Forms/SettingsForm.zan');
    await ui.focus();await press('F2');await change.waitFor();
    assert.ok(await page.locator('#treeFileApply').isDisabled());await press('Escape');
    await treeRow(template).click();await at(template);
    // Monaco may split words at a space into separate undo stops. Keep the guard
    // active until every edit has actually been undone, then test the move.
    await page.evaluate(async path=>{
      ed.focus();
      const model=ed.getModel();
      for(let i=0;i<2 && ZanEditor.isFileDirty(path);i++) await model.undo();
    },template);
    assert.equal(await page.evaluate(()=>ed.getValue()),code);
    await press('Control+s');
    await page.waitForFunction(path=>!ZanEditor.isFileDirty(path),template);
    await formRow.click();await at('src/Ui/Forms/SettingsForm.zan');
    await page.evaluate(()=>{ed.setPosition({lineNumber:3,column:1});ed.focus()});
    await assetRow.click();await right(ui);
    if (process.env.SHOT_DIR) {
      await page.locator('#treeNotice').waitFor({state:'hidden'});
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-directory40.png'});
    }
    let moveAttempts=0;
    const simulateBusy=route=>{
      const {method,params}=route.request().postDataJSON();
      if(method==='wb_directory_action' && params.action==='move' && params.oldPath==='src/Ui' && ++moveAttempts===1)
        return route.fulfill({json:{ok:false,retryMove:true,error:'fixture busy'}});
      return route.continue();
    };
    await page.route('**/api/rpc',simulateBusy);
    await action('rename').click();await change.waitFor();await target.fill('src/Client/Views');await press('Enter');
    const relocated='src/Client/Views';await done(relocated);await at(relocated+'/Forms/SettingsForm.zan');
    assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),3);
    await page.unroute('**/api/rpc',simulateBusy);assert.ok(moveAttempts>=2 && moveAttempts<=3);
    assert.equal(await treeRow(relocated+'/Assets.v1').getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('.editor-tab[data-path^="src/Ui/"]').count(),0);
    assert.equal(await page.locator(`.editor-tab[data-path="${relocated}/Forms/SettingsForm.html"]`).count(),1);
    assert.equal(await page.evaluate(path=>ZanRelations.sourceOf(path),destination),undefined);
    assert.equal(await page.evaluate(path=>ZanRelations.sourceOf(path),relocated+'/Receipt.zan'),code);
    assert.match(await invoiceBp.innerText(),/src\/Client\/Views\/Invoice.zan:1/);
    assert.match(await invoiceBp.innerText(),/units > 0/);
    assert.match(await invoiceBp.innerText(),/class Invoice .*Price/);
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-directory40-after.png'});
    await page.locator('#btnSwitchCompanion').click();await at(relocated+'/Forms/SettingsForm.html');
    await treeRow('src/Checkout.zan').click();await at('src/Checkout.zan');
    let staleDefinitions=0;
    const staleDefinition=async route=>{
      const req=route.request().postDataJSON();
      if(req.method!=='wb_lsp_definition') return route.continue();
      const response=await route.fetch();
      const json=await response.json();
      staleDefinitions++;
      await route.fulfill({json:{...json,ok:true,locations:[{path:'src/Invoice.zan',range:{start:{line:0,character:26},end:{line:0,character:31}}}]}});
    };
    await page.route('**/api/rpc',staleDefinition);
    await page.evaluate(()=>{ed.setPosition({lineNumber:4,column:26});ed.focus()});await press('F12');await at(relocated+'/Invoice.zan');
    await page.unroute('**/api/rpc',staleDefinition);
    console.log('Relocated F12, stale LSP responses injected:',staleDefinitions);
    await invoiceBp.locator('button').last().click();
    console.log('PASS nested rename, dirty child, folded subtree, open tabs, companion, closed-file conditional breakpoint and relocated F12');
    const trigger=page.locator('#btnEditorReferences');
    const usage=page.locator('#editorReferencePanel .search-hit-item').filter({hasText:'invoice.Price'});
    await page.evaluate(()=>{ed.setPosition({lineNumber:1,column:ed.getModel().getLineContent(1).indexOf('Price')+2});ed.focus()});
    await trigger.click();await usage.first().waitFor();
    await treeRow('src/Client').focus();await press('F2');await change.waitFor();
    await target.fill('src/Desktop');await press('Enter');await done('src/Desktop');await at('src/Desktop/Views/Invoice.zan');
    await page.locator('#referenceRefresh').click();
    await page.waitForFunction(()=>document.querySelector('#editorReferencePanel .search-hit-item') &&
      document.getElementById('referenceSummary').innerText.includes('1 处引用'));
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-directory40-references.png'});
    await usage.first().click();await at('src/Checkout.zan');
    assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),4);
    await page.evaluate(()=>ed.focus());await press('F12');await at('src/Desktop/Views/Invoice.zan');
    console.log('PASS refreshed reference panel follows the moved definition, caller jump and F12 return');
    // Editor tabs, pin state and file-tree tracking.
    const tabMenu=page.locator('#tabMenu'), tabBar=page.locator('#editorTabsBar');
    const tabFor=path=>tabBar.locator(`.editor-tab[data-path="${path}"]`);
    const tabAction=id=>tabMenu.locator(`[data-action="${id}"]`);
    const tabRight=async path=>{await tabFor(path).click({button:'right'});await tabMenu.waitFor();};
    const paths=()=>tabBar.locator('.editor-tab').evaluateAll(nodes=>nodes.map(n=>n.dataset.path));
    const tabApp='src/App.zan', tabCaller='src/Checkout.zan', tabTarget=await active();
    const tabTree=path=>page.locator(`.file-tree-node[data-path="${path.toLowerCase()}"] > .file-tree-row`);
    const follow=page.locator('#btnFollowFile'), filter=page.locator('#fileTreeSearch');
    const openTab=async path=>{await page.evaluate(p=>ZanEditor.openFile(p),path);await at(path);};
    const tracked=async path=>{await page.waitForFunction(p=>document.querySelector('#projectFilesList .file-tree-row.active')?.parentElement.dataset.path===p,path.toLowerCase());};
    await tracked(tabTarget);
    const navBack=page.locator('#btnNavBack'),navNext=page.locator('#btnNavForward'),navMenu=page.locator('#navigationMenu');
    const navToggle=page.locator('#btnNavigationHistory');
    await navBack.click();await at(tabCaller);await tracked(tabCaller);
    assert.equal(await page.evaluate(()=>ed.getModel().getWordAtPosition(ed.getPosition())?.word),'Price');
    await navToggle.click();
    assert.match(await navMenu.locator('[data-kind=forward]').first().innerText(),/Desktop\/Views\/Invoice.zan/);
    assert.doesNotMatch(await navMenu.innerText(),/src\/Invoice.zan/);
    await navMenu.locator('[data-kind=forward]').first().click();await at(tabTarget);await tracked(tabTarget);
    assert.ok(await navNext.isDisabled());
    console.log('PASS navigation history follows moved reference, highlighted caller and forward definition');
    await tabRight(tabTarget);await tabAction('others').click();assert.deepEqual(await paths(),[tabTarget]);
    await openTab(tabApp);await openTab(tabCaller);await tabRight(tabApp);await tabAction('pin').click();
    assert.deepEqual(await paths(),[tabApp,tabTarget,tabCaller]);assert.equal(await active(),tabCaller);
    await page.evaluate(()=>{ed.setPosition({lineNumber:4,column:24});ed.focus()});
    await tabFor(tabApp).click();await at(tabApp);await navBack.click();await at(tabCaller);await tracked(tabCaller);
    await navToggle.click();await navMenu.waitFor();await page.mouse.move(0,0);
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-workbench-nav42.png'});
    await press('Escape');assert.ok(await navToggle.evaluate(n=>n===document.activeElement));
    await tabFor(tabTarget).focus();await press('Shift+F10');await tabMenu.waitFor();await press('End');await press('Escape');
    assert.ok(await tabFor(tabTarget).evaluate(node=>node===document.activeElement));
    await tabRight(tabTarget);await tabAction('right').click();assert.deepEqual(await paths(),[tabApp,tabTarget]);
    await at(tabTarget);await tracked(tabTarget);
    await openTab(tabCaller);await tabTree('src').click();assert.ok(!await tabTree(tabTarget).isVisible());
    await page.evaluate(()=>{ed.setPosition({lineNumber:4,column:26});ed.focus()});await press('F12');await at(tabTarget);
    await tracked(tabTarget);await tabTree(tabTarget).waitFor();assert.ok(await page.evaluate(()=>ed.hasTextFocus()));
    await follow.click();assert.equal(await follow.getAttribute('aria-pressed'),'false');
    await tabTree('src').click();await openTab(tabCaller);assert.ok(!await tabTree(tabCaller).isVisible());
    await page.locator('#btnLocateFile').click();await tabTree(tabCaller).waitFor();
    await filter.fill('Checkout');await follow.click();await openTab(tabTarget);
    assert.equal(await filter.inputValue(),'Checkout');assert.ok(!await tabTree(tabTarget).isVisible());
    await tabRight(tabTarget);await tabAction('reveal').click();await tabTree(tabTarget).waitFor();assert.equal(await filter.inputValue(),'');
    await page.locator('#btnToggleLeftSidebar').click();await tabRight(tabCaller);
    await tabBar.evaluate(bar=>bar.dispatchEvent(new Event('scroll')));
    assert.ok(await tabMenu.isVisible(),'delayed scroll from before right click must not dismiss the menu');
    await tabAction('reveal').click();
    await tabTree(tabCaller).waitFor();assert.ok(await tabTree(tabCaller).evaluate(n=>n===document.activeElement));assert.equal(await active(),tabTarget);
    await tabRight(tabTarget);await tabAction('relative').click();assert.equal(await page.evaluate(()=>window.copied),tabTarget);
    if (process.env.SHOT_DIR) {
      await tabRight(tabTarget);await tabAction('right').hover();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-tabs41.png'});await press('Escape');
    }
    await follow.click();await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(p=>window.ZanEditor?.getActiveFile()?.path===p && document.querySelector('.editor-tab.pinned'),tabTarget);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus()});
    assert.deepEqual(await paths(),[tabApp,tabTarget,tabCaller]);
    assert.equal(await follow.getAttribute('aria-pressed'),'false');await follow.click();
    await tabRight(tabTarget);await tabAction('unpinned').click();assert.deepEqual(await paths(),[tabApp]);await at(tabApp);
    console.log('PASS file tracking, F12, explicit reveal, filtered and collapsed trees, pinned tab order, keyboard and reload');
    const one='src/One.txt',two='src/Two.txt';
    const closeDialog=page.locator('#tabCloseDialog');
    const editTab=async(path,text)=>{
      await openTab(path);await page.evaluate(t=>ed.trigger('keyboard','type',{text:t}),text);
    };
    fs.writeFileSync(dir+'/'+one,'');fs.writeFileSync(dir+'/'+two,'');
    await editTab(one,'first');await editTab(two,'second');await openTab(tabCaller);
    const allPaths=await paths();await tabRight(tabApp);await tabAction('others').click();await closeDialog.waitFor();
    assert.deepEqual(await closeDialog.locator('li').allTextContents(),[one,two]);
    if (process.env.SHOT_DIR) await closeDialog.screenshot({path:process.env.SHOT_DIR+'/zan-close41.png'});
    await press('Escape');assert.deepEqual(await paths(),allPaths);assert.equal(await active(),tabCaller);
    fs.writeFileSync(dir+'/'+two,'external');
    await tabRight(tabApp);await tabAction('others').click();await page.locator('#tabCloseSave').click();
    await page.locator('#tabCloseHint.invalid').waitFor();assert.deepEqual(await paths(),allPaths);
    // Closing multiple dirty tabs uses one checked batch. A conflict in the
    // second file must leave even the first file untouched and both drafts open.
    assert.match(await page.locator('#editorRunOutput').textContent(),/\[关联保存失败\].*Two\.txt 已被外部修改/);
    assert.equal(fs.readFileSync(dir+'/'+one,'utf8'),'');assert.equal(fs.readFileSync(dir+'/'+two,'utf8'),'external');
    assert.ok(await page.evaluate(([a,b])=>ZanEditor.isFileDirty(a) && ZanEditor.isFileDirty(b),[one,two]));
    await page.locator('#tabCloseCancel').click();await tabFor(one).click();await at(one);
    assert.equal(await page.evaluate(()=>ed.getValue()),'first');
    await tabFor(two).click();await at(two);
    assert.equal(await page.evaluate(()=>ed.getValue()),'second');
    await tabFor(two).click({button:'middle'});await closeDialog.waitFor();await page.locator('#tabCloseDiscard').click();
    assert.equal(fs.readFileSync(dir+'/'+two,'utf8'),'external');assert.deepEqual(await paths(),[tabApp,one,tabCaller]);
    await tabRight(tabApp);await tabAction('unpinned').click();await page.locator('#tabCloseSave').click();
    await closeDialog.waitFor({state:'hidden'});assert.deepEqual(await paths(),[tabApp]);
    assert.equal(fs.readFileSync(dir+'/'+one,'utf8'),'first');assert.equal(fs.readFileSync(dir+'/'+two,'utf8'),'external');
    await tabRight(tabApp);assert.ok(await tabAction('right').isDisabled());assert.ok(await tabAction('others').isDisabled());
    await tabAction('pin').click();assert.equal(await tabBar.locator('.pinned').count(),0);
    await tabRight(tabApp);await tabAction('all').click();assert.deepEqual(await paths(),[]);
    assert.equal(await page.locator('#projectFilesList .file-tree-row.active').count(),0);
    console.log('PASS batch cancellation, external conflict, retained buffers, explicit discard, save/close, middle click and close all');
    // Check the exact files written by the desktop build, including the generated form binding.
    const bundled = process.env.ZAN_HOME+'/toolchain/zanc.exe';
    const check = require('node:child_process').spawnSync(fs.existsSync(bundled)?bundled:process.env.ZAN_HOME+'/build/zanc.exe',[
      'src','--check-only','--auto-stdlib','--pkg-dir',process.env.ZAN_HOME+'/packages','--package-project',dir
    ],{cwd:dir,encoding:'utf8',windowsHide:true,timeout:120000});
    assert.equal(check.status,0,(check.stdout+check.stderr).slice(-1400));
    await checkDesignerBom(page,dir);
    assert.deepEqual(errors,[]);
    console.log('PASS empty directories, class, interface, paired window, companion view, no replacement, empty file');
  } catch(err) {
    console.log('Dirty tabs',await page.evaluate(()=>[...document.querySelectorAll('.editor-tab-dirty')].map(t=>t.closest('.editor-tab')?.dataset?.path)).catch(()=>[]));
    console.log(await page.evaluate(()=>['pauseText','pauseAttachmentTitle','contextMessagesList','debugStatusText','debugLocalsList','debugEvalResult','debugWatchList','editorBreakpointPanel','editorStatusBps','debugFramesList','pubProgressText','pubStudioLog','newItemPreview','editorRunOutput','treeFileHint','treeNotice'].map(id=>document.getElementById(id)?.textContent.slice(-1100))).catch(e=>e.message),errors);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-workflow-failure.png'}).catch(()=>{});
    throw err;
  } finally {await browser.close()}
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});
