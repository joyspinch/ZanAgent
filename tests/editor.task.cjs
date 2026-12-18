// Run with tests/editor.project.ps1 -AgentTask in a temporary workspace.
'use strict';
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function checkStartupConditions({page,dir,root,solution,rpc,launch,poll,select}) {
  const net=require('node:net');
  const fixture=dir+'/server/src/App.zan';
  const original=fs.readFileSync(fixture,'utf8');
  async function bind(port=0) {
    const listener=net.createServer();
    await new Promise((resolve,reject)=>listener.once('error',reject).listen(port,'127.0.0.1',resolve));
    return listener;
  }
  const close=listener=>new Promise(resolve=>listener.close(resolve));
  const foreign=await bind();
  let probes=0;
  foreign.on('connection',socket=>{probes++; socket.destroy()});
  const foreignPort=foreign.address().port;
  const log=async since=>(await rpc('wb_run_logs',{since})).lines.join('');
  const sequence=async ()=>(await rpc('wb_run_logs')).seq;
  const server={path:'server'}, client={path:'apps/client'};
  const tcp={waitFor:'tcp',port:foreignPort,timeoutSec:1};
  try {
    let since=await sequence();
    assert.ok((await launch([{...client,...tcp},server])).ok);
    const timeout=await poll(st=>!st.busy);
    assert.deepEqual(timeout.items.map(t=>t.phase),['failed','stopped'],JSON.stringify(timeout));
    assert.match(timeout.items[0].failure,/超时/);
    assert.doesNotMatch(await log(since),/ServerOnly/);
    assert.equal(probes,0);
    assert.ok((await launch([{...server,...tcp},client])).ok);
    const early=await poll(st=>!st.busy);
    assert.equal(early.items[0].phase,'failed');
    assert.equal(early.items[0].code,0);
    assert.match(early.items[0].failure,/前已退出/);
    assert.equal(early.items[1].phase,'stopped');
    since=await sequence();
    assert.ok((await launch([{...server,waitFor:'exit',timeoutSec:10},{...client,waitFor:'exit'}])).ok);
    const waiting=await poll(st=>st.items[1].phase==='waiting');
    assert.equal(waiting.items[0].phase,'exited');
    assert.ok(waiting.items[1].remainingSec>0);
    assert.match(await log(since),/\[server\] 退出码 0[\s\S]*\[apps\/client\] 等待正常退出/);
    assert.ok((await rpc('wb_solution_stop',{session:waiting.session,expectedRoot:root})).ok);
    assert.equal((await poll(st=>!st.busy)).items[1].phase,'stopped');
    assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(s=>s.startsWith('zan-agent-')),[]);
    console.log('PASS foreign listener ignored without connections, timeout, early exit, wait for exit and cancel');

    const reservation=await bind();
    const port=reservation.address().port;
    await close(reservation);
    fs.writeFileSync(fixture,`using System;
using System.Threading;
using Zan.Net.Sockets;
class App {
    public static void Main() {
        Console.WriteLine("listening on ${port}");
        Thread.Sleep(2200);
        TcpListener service = new TcpListener("127.0.0.1", ${port});
        service.Start();
        Console.WriteLine("bound");
        Thread.Sleep(60000);
        service.Stop();
    }
}`);
    await page.click('#btnSolution');
    const clientMode=solution.getByLabel('apps/client 继续条件');
    await clientMode.locator('xpath=ancestor::details').locator('summary').click();
    await clientMode.selectOption('');
    await clientMode.locator('xpath=ancestor::details').locator('summary').click();
    const mode=solution.getByLabel('server 继续条件');
    const settings=mode.locator('xpath=ancestor::details');
    await settings.locator('summary').click();
    await mode.selectOption('tcp');
    await solution.getByLabel('server TCP 端口').fill(String(port));
    await solution.getByLabel('server 超时秒数').fill('301');
    await page.click('#solutionStart');
    assert.match(await page.innerText('#solutionHint'),/300/);
    assert.equal((await rpc('wb_solution_status')).busy,false);
    await solution.getByLabel('server 超时秒数').fill('10');
    for(const width of [390,900,1440]) {
      await page.setViewportSize({width,height:800});
      assert.ok(await page.locator('#solutionRows').evaluate(e=>e.scrollWidth<=e.clientWidth+1),`overflow at ${width}`);
    }
    since=await sequence();
    await page.click('#solutionStart');
    await solution.waitFor({state:'hidden'});
    const stalled=await poll(st=>st.items[0].phase==='waiting');
    assert.equal(stalled.items[1].phase,'ready');
    assert.equal(stalled.items[0].port,port);
    await page.click('#btnSolution');
    await solution.locator('output[data-path="server"]').filter({hasText:'等待中'}).waitFor({timeout:3000});
    assert.equal(await mode.isDisabled(),true);
    assert.doesNotMatch(await log(since),/ClientOnly/);
    await poll(st=>st.items.every(i=>i.phase==='running'));
    for(let i=0;i<50 && !(await log(since)).includes('ClientOnly');i++) await wait(100);
    assert.match(await log(since),new RegExp(`已监听 TCP 端口 ${port}[\\s\\S]*ClientOnly`));
    const saved=await rpc('wb_solution_plan',{root,expectedRoot:root});
    assert.deepEqual(saved.items[0],{path:'server',debug:false,waitFor:'tcp',port,timeoutSec:10});
    await page.click('#solutionStop');
    await poll(st=>!st.busy);
    await page.waitForFunction(()=>!document.querySelector('#solutionStart').hidden);
    await page.keyboard.press('Escape');
    await close(await bind(port));
    await page.click('#btnSolution');
    assert.equal(await mode.inputValue(),'tcp');
    assert.equal(await solution.getByLabel('server TCP 端口').inputValue(),String(port));
    await page.keyboard.press('Escape');
    console.log('PASS delayed TCP listener before next project, desktop status, validation, profile roundtrip and port released');
    await select('apps/client','ClientOnly');
    await page.click('#btnModeEditor');
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0]; ed.setPosition({lineNumber:8,column:9}); ed.focus()});
    await page.keyboard.press('F9');
    await page.click('#btnSolution');
    await solution.getByLabel('apps/client 启动方式').selectOption('debug');
    await page.click('#solutionStart');
    await solution.waitFor({state:'hidden'});
    const beforeDebug=await poll(st=>st.items[0].phase==='waiting');
    assert.equal(beforeDebug.items[1].phase,'queued');
    const before=await rpc('wb_dap_status');
    assert.ok(!before.running && !before.compiling);
    await poll(st=>st.items[0].phase==='running' && st.items[1].phase==='debug');
    await page.waitForFunction(async()=>{
      const dap=await zan.invoke('wb_dap_status');
      return dap.paused && dap.frames[0]?.line===8;
    },null,{timeout:45000});
    assert.equal((await rpc('wb_dap_status')).workspaceRoot,root+'/apps/client');
    await page.click('#btnDbgStop');
    await poll(st=>!st.busy);
    await page.waitForFunction(()=>!document.querySelector('#btnBuildCheck').disabled);
    await close(await bind(port));
    await select('');
    console.log('PASS client DAP launch blocked until server listens, breakpoint and whole-group stop release service');

    const shortService=fs.readFileSync(fixture,'utf8').replace('Thread.Sleep(2200);','').replace('Thread.Sleep(60000);','Thread.Sleep(1800);');
    fs.writeFileSync(fixture,shortService);
    const interrupt=await launch([{...server,waitFor:'tcp',port,timeoutSec:10},{...client,waitFor:'exit',timeoutSec:12}]);
    assert.ok(interrupt.ok);
    await poll(st=>st.items[0].phase==='running' && st.items[1].phase==='waiting');
    const interrupted=await poll(st=>!st.busy);
    assert.deepEqual(interrupted.items.map(t=>t.phase),['failed','stopped']);
    assert.match(interrupted.items[0].failure,/服务已退出/);
    assert.equal(interrupted.items[0].code,0);
    await close(await bind(port));
    console.log('PASS service lost while another project initializes aborts startup even on normal server exit');
  } finally {
    await close(foreign);
    fs.writeFileSync(fixture,original);
  }
}
async function checkMarkdown(page,dir) {
  const requests=[];
  page.on('request',r=>{if(r.url().includes('example.org')) requests.push(r.url())});
  const body=page.locator('#mdBody'), preview=page.locator('#mdPreview'), editor=page.locator('#monacoEditorContainer');
  const view=mode=>page.click(`#mdBar [data-view=${mode}]`);
  const open=path=>page.evaluate(p=>ZanEditor.openFile(p),path);
  await page.click('#tabNavFiles');
  await page.locator('.file-tree-node[data-path="readme.md"] .file-tree-label').click();
  await preview.waitFor();
  assert.ok(await editor.isHidden());
  assert.equal(await body.locator('h1').innerText(),'开发说明');
  assert.equal(await body.locator('blockquote strong').innerText(),'先检查');
  assert.equal(await body.locator('td code').innerText(),'积分');
  assert.equal(await body.locator('input[disabled]:checked').count(),1);
  assert.equal(await body.locator('pre code.language-zan').textContent(),'string text = "```";\n');
  assert.equal(await body.locator('img').count(),0);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedMarkdown=text}}}));
  await body.locator('.md-code button').click();
  await body.locator('.md-code button',{hasText:'已复制'}).waitFor();
  assert.equal(await page.evaluate(()=>window.copiedMarkdown),'string text = "```";\n');
  assert.equal(await body.locator('a[href]').getAttribute('rel'),'noopener noreferrer');
  assert.ok(await page.locator('#mdBar [data-view=note]').isHidden());
  const bg=()=>preview.evaluate(p=>getComputedStyle(p).backgroundColor);
  const color=await bg();await page.click('#btnToggleTheme');await page.waitForFunction(old=>getComputedStyle(document.querySelector('#mdPreview')).backgroundColor!==old,color);
  await body.getByText('详细步骤').click();
  await body.locator('h1',{hasText:'步骤'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#mdOutline').value==='1');
  await body.getByText('返回').click();
  await body.locator('h1',{hasText:'开发说明'}).waitFor();
  await view('split');
  const wide=await editor.boundingBox(), right=await preview.boundingBox();
  assert.ok(wide.width>300 && right.x>=wide.x+wide.width-1,JSON.stringify({wide,right}));
  const divider=page.locator('.pane-grip[data-pane=md]');
  await page.waitForFunction(()=>document.querySelector('[data-pane=md]').getAttribute('aria-orientation')==='vertical');
  await divider.press('ArrowRight');assert.ok((await editor.boundingBox()).width>wide.width+8);
  await page.selectOption('#mdOutline','1');
  assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber),18);
  await page.setViewportSize({width:710,height:800});
  await page.waitForFunction(()=>document.getElementById('editorPanes').clientWidth<=720);
  await page.waitForFunction(()=>document.querySelector('[data-pane=md]').getAttribute('aria-orientation')==='horizontal');
  const top=await editor.boundingBox(), bottom=await preview.boundingBox();
  await divider.press('ArrowDown');assert.ok((await editor.boundingBox()).height>top.height+3);await divider.press('Enter');
  assert.ok(bottom.y>=top.y+top.height-1 && bottom.height>80 && top.height>80,JSON.stringify({top,bottom}));
  await page.setViewportSize({width:1440,height:900});
  const edit=text=>page.evaluate(t=>monaco.editor.getEditors()[0].getModel().setValue(t),text);
  await edit('# 编辑中\n\n## 第二节');
  await body.locator('h1',{hasText:'编辑中'}).waitFor();
  assert.equal(await page.innerText('#mdStatus'),'未保存');
  await body.locator('h2').dblclick();
  assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber),3);
  await page.keyboard.press('Control+Shift+v');
  assert.ok(await editor.isHidden());
  await page.keyboard.press('Control+Shift+v');
  assert.ok(await preview.isHidden());
  await view('split');
  await open('src/App.zan');
  assert.ok(await page.locator('#mdBar').isHidden());
  assert.ok(await editor.isVisible());
  assert.equal(await body.innerText(),'');
  await open('README.md');
  assert.ok(await editor.isVisible() && await preview.isVisible());
  assert.equal(await body.locator('h1').innerText(),'编辑中');
  assert.doesNotMatch(fs.readFileSync(dir+'/README.md','utf8'),/编辑中/);
  await open('empty.md');
  assert.ok(await preview.isHidden());
  await open('AGENTS.md');
  await view('split');
  await edit('# 未保存的新约定');
  await view('note');
  await body.getByText('约定',{exact:true}).waitFor();
  assert.match(await body.innerText(),/本地要求[\s\S]*节选/);
  assert.doesNotMatch(await body.innerText(),/metadata|文末标记|未保存的新约定|�/);
  assert.equal((await page.evaluate(()=>zan.invoke('wb_project_note',{expectedRoot:'stale'}))).ok,false);
  await view('preview');
  assert.equal(await body.locator('h1').innerText(),'未保存的新约定');
  await page.keyboard.press('Control+s');
  for(let i=0;i<50 && !fs.readFileSync(dir+'/AGENTS.md','utf8').includes('未保存的新约定');i++) await wait(100);
  await view('note');
  await body.locator('h1',{hasText:'未保存的新约定'}).waitFor();
  await page.evaluate(()=>window.__zan_event_dispatch('workspace_changed',{rootPath:ZanEditor.workspaceRoot()}));
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'AGENTS.md');
  await page.evaluate(()=>ZanEditor.openFile('README.md',3,1));
  assert.ok(await editor.isVisible());
  assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber),3);
  assert.deepEqual(requests,[]);
  console.log('PASS Markdown preview, theme, outline, links, split layouts, shortcuts, dirty tabs, project note before/after save');
}

async function checkHttpReferences(page,dir,root,rpc) {
  const server=dir+'/server/src/App.zan', client=dir+'/frontend/page.ts';
  const source=`[Route("api/users/[action]")]
public class UsersController : ApiController {
    [HttpGet]
    public void List() {}
}`;
  // A real destination distinct from Monaco's initial (1,1) during tab restore.
  const script=`// web
  fetch('/api/users/list?private=xyz');
axios.post('/api/users/list',{});
fetch('/api/missing');`;
  fs.writeFileSync(server,source);
  fs.writeFileSync(client,script);
  fs.writeFileSync(dir+'/frontend/node_modules/ignored/page.ts',`fetch('/ignored')`);
  const read=params=>rpc('wb_solution_sources',{root,expectedRoot:root,path:'frontend',directory:'',...params});
  for(const bad of [{directory:'../server'},{directory:'node_modules/ignored'},{path:'../frontend'},{expectedRoot:root+'/server'}])
    assert.equal((await read(bad)).ok,false,JSON.stringify(bad));
  assert.equal((await read({only:'page.ts'})).files[0].source,script);
  const panel=page.locator('#httpPanel[open]');
  const get=panel.locator('#httpList [data-key="GET /api/users/list"]');
  const def=panel.locator('#httpDetail button',{hasText:'UsersController.List'});
  const req=panel.locator('#httpDetail button',{hasText:'frontend/page.ts'});
  const jump=async (project,path,line,col)=>page.waitForFunction(([root,path,line,col])=>{
    const pos=monaco.editor.getEditors()[0].getPosition();
    return ZanEditor.workspaceRoot()===root && ZanEditor.getActivePath()===path && pos?.lineNumber===line && pos.column===col;
  },[root+'/'+project,path,line,col],{timeout:7000});
  const shortcut=async(expected=get)=>{
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Alt+Shift+j');
    try { await expected.waitFor({timeout:5000}); }
    catch(error) {
      console.error(await page.evaluate(()=>({root:ZanEditor.workspaceRoot(),file:ZanEditor.getActivePath(),
        panel:document.querySelector('#httpPanel').open,stats:document.querySelector('#httpStats').innerText,
        hint:document.querySelector('#httpHint').innerText,focus:document.activeElement.className})));
      throw error;
    }
  };
  await page.click('#btnModeEditor');
  await page.click('#btnEditorMore');
  await page.click('#btnHttpRefs');
  await get.waitFor({timeout:6000});
  assert.match(await get.innerText(),/静态匹配/);
  assert.equal(await panel.locator('[data-key]').count(),3);
  await page.selectOption('#httpFilter','verb');
  assert.match(await panel.locator('#httpDetail').innerText(),/同路径 GET/);
  await page.selectOption('#httpFilter','');
  await page.fill('#httpQuery','UsersController');
  await get.click();
  const serverDone=panel.locator('.http-site input[aria-label*="server/src/App.zan"]');
  const clientDone=panel.locator('.http-site input[aria-label*="frontend/page.ts"]');
  const progress=panel.locator('#httpProgress');
  await page.click('#httpTrack');
  await serverDone.check();
  assert.match(await progress.innerText(),/1\/2.*待核对项目 frontend/);
  await panel.locator('.http-task summary').click();
  assert.equal(await panel.locator('.http-task input').count(),0);
  assert.match(await panel.locator('.http-task').innerText(),/请先点击/);
  const viewport=page.viewportSize();
  await page.setViewportSize({width:390,height:760});
  assert.ok(await panel.evaluate(d=>[d,d.querySelector('#httpList'),d.querySelector('#httpDetail')].every(x=>x.scrollWidth<=x.clientWidth+1 && x.clientHeight>70)));
  await page.setViewportSize(viewport);
  await page.evaluate(()=>document.querySelector('#taskMessageInput').value='原有输入');
  await page.click('#httpAi');
  const draft=await page.inputValue('#taskMessageInput');
  assert.match(draft,/^原有输入[\s\S]*GET \/api\/users\/list/);
  assert.match(draft,/frontend\/page.ts:2:3/);
  assert.match(draft,/server\/src\/App.zan:4:17/);
  assert.doesNotMatch(draft,/private|xyz/);
  assert.match(draft,/手动核对 1\/2/);
  assert.match(draft,/frontend\/page.ts:2:3（待核对）/);
  await page.click('#btnModeEditor');
  await page.click('#btnProjectMap');
  await page.click('#mapHttpRefs');
  await get.click();
  assert.ok(await serverDone.isChecked());
  fs.writeFileSync(server,'\n'+source);
  await def.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor({timeout:5000});
  await page.click('#httpRefresh');
  await def.filter({hasText:'App.zan:5:17'}).waitFor();
  assert.match(await progress.innerText(),/0\/2.*重新核对/);
  await serverDone.check();
  await def.filter({hasText:'App.zan:5:17'}).click();
  await jump('server','src/App.zan',5,17);
  await shortcut();
  assert.equal(await get.getAttribute('aria-pressed'),'true');
  assert.ok(await serverDone.isChecked());
  await clientDone.check();
  assert.match(await progress.innerText(),/2\/2.*联调/);
  await page.selectOption('#httpFilter','pending');
  assert.equal(await get.count(),0);
  await page.selectOption('#httpFilter','tracked');
  assert.equal(await panel.locator('[data-key]').count(),1);
  await req.click();
  await jump('frontend','page.ts',2,3);
  const edited=script+`\nfetch('/api/draft')`;
  await page.evaluate(text=>monaco.editor.getEditors()[0].getModel().setValue(text),edited);
  await shortcut();
  await panel.locator('[data-key="GET /api/draft"]').click();
  assert.match(await req.innerText(),/未保存/);
  await get.click();
  assert.match(await progress.innerText(),/0\/2.*重新核对/);
  assert.ok(await clientDone.isDisabled());
  page.once('dialog',d=>d.dismiss());
  await def.click();
  await panel.locator('#httpHint',{hasText:'未切换项目'}).waitFor({timeout:5000});
  assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().content),edited);
  assert.equal(fs.readFileSync(client,'utf8'),script);
  page.once('dialog',d=>d.accept());
  await def.click();
  await jump('server','src/App.zan',5,17);
  assert.equal(fs.readFileSync(client,'utf8'),edited);
  await shortcut();
  await get.click();
  const task=panel.locator('.http-task');
  async function selectWrite(){
    await task.locator('summary').click();
    assert.deepEqual(await task.locator('input').evaluateAll(boxes=>boxes.map(b=>b.value)),['src/App.zan']);
    assert.ok(await task.locator('button').isDisabled());
    await task.locator('input').check();
  }
  await serverDone.check();
  await selectWrite();
  // Unchanged line, column, length, mtime and route. The old review must not be reused.
  const stat=fs.statSync(client);
  fs.writeFileSync(client,edited.replace('// web','// ui!'));
  fs.utimesSync(client,stat.atime,stat.mtime);
  await task.locator('button').click();
  await panel.locator('#httpHint',{hasText:'重新核对并选择'}).waitFor({timeout:5000});
  assert.ok(!await page.isVisible('#modalNewTask'));
  assert.ok(!await serverDone.isChecked());
  await serverDone.check();
  await selectWrite();
  await page.evaluate(()=>document.querySelector('#reqGoal').value='原有任务草稿');
  await task.locator('button').click();
  await page.waitForSelector('#modalNewTask',{timeout:5000});
  assert.equal(await page.inputValue('#reqGoal'),'');
  assert.equal(await page.inputValue('#taskWriteFiles'),'src/App.zan');
  assert.match(await page.inputValue('#reqAcceptance'),/兼容性/);
  const features=await page.inputValue('#reqFeatures');
  assert.match(features,/活动项目为 server/);
  assert.match(features,/frontend\/page.ts:2:3（待核对）/);
  assert.doesNotMatch(features,/private|xyz|ui!|axios|\.\.\//);
  await page.click('#btnCancelNewTask');
  assert.equal(await page.inputValue('#reqGoal'),'原有任务草稿');
  await shortcut();
  await get.click();
  assert.ok(await serverDone.isChecked());
  // Introduce a similarly named file in the sibling Zan client after initial analysis.
  fs.writeFileSync(dir+'/apps/client/src/App.zan',`class Caller { void Run(HttpClient http) { http.GetAsync("/api/users/list"); } }`);
  await page.click('#httpRefresh');
  await panel.locator('.http-site input[aria-label*="apps/client/src/App.zan"]').waitFor();
  assert.match(await progress.innerText(),/0\/3.*重新核对/);
  await serverDone.check();
  assert.ok(!await panel.locator('.http-site input[aria-label*="apps/client/src/App.zan"]').isChecked());
  await selectWrite();
  await task.locator('button').click();
  await page.fill('#reqGoal','核对用户列表契约');
  await page.click('#btnSubmitNewTask');
  await page.locator('#modalNewTask').waitFor({state:'hidden',timeout:6000});
  const ledger=fs.readFileSync(dir+'/server/TASKS.md','utf8').split('核对用户列表契约').at(-1);
  assert.match(ledger,/  @writes src\/App.zan\r?\n/);
  assert.match(ledger,/apps\/client\/src\/App.zan/);
  assert.match(ledger,/frontend\/page.ts:2:3/);
  assert.doesNotMatch(ledger,/private|xyz|原有任务草稿|ui!/);
  assert.equal(await page.inputValue('#reqGoal'),'原有任务草稿');
  await shortcut();
  await panel.locator('[data-key="GET /api/draft"]').click();
  await page.click('#httpTrack');
  fs.writeFileSync(client,script);
  await page.click('#httpRefresh');
  await panel.locator('#httpDetail',{hasText:'本次未找到接口'}).waitFor();
  assert.ok(await panel.locator('#httpAi').isDisabled());
  await page.click('#httpTrack');
  assert.equal(await panel.locator('[data-key="GET /api/draft"]').count(),0);
  const api=`[Route("api/points")]
class PointsController : ApiController {
  [HttpGet] public void Index(User user) {
    JsonValue payload = JsonValue.NewObject();
    payload.PutInt("points", user.Points);
    payload.PutStr("name", "PRIVATE_VALUE");
    payload.PutInt("reward_points", 37);
    this.Ok(payload.ToJson());
  }
}`;
  const web=`const res = await fetch('/api/points?token=PRIVATE_TOKEN');
const model = await res.json();
const amount: string = model.data.points;
const {data:{missing: oldValue=0}}=model;
const displayed = model.data.rewardPoints ?? 'PRIVATE_DEFAULT';`;
  const webFile=dir+'/frontend/points.ts';
  const entity=`using Zan.Data.Orm;
[Table(Name = "users")]
public class User {
  [Column(Name = "credits")] /* 积分😀 */ public int Points;
  string Note = "PRIVATE_NOTE";
}
${'// large entity file for worker parsing\n'.repeat(900)}`;
  const entityPath=dir+'/server/src/User.zan';
  const migration=`-- never include PRIVATE_MIGRATION in a task
/* 积分😀 */ ALTER TABLE users ADD COLUMN credits INTEGER NOT NULL DEFAULT 0;`;
  const migrationPath=dir+'/server/src/users.sql';
  fs.writeFileSync(migrationPath,migration);
  fs.writeFileSync(dir+'/apps/client/src/users.sql',migration);
  fs.writeFileSync(dir+'/server/src/Store.zan',`class Store {
    void Load(SqliteConnection db,User user){
      SqliteDataReader row=db.ExecuteReader("SELECT id, credits FROM users WHERE name='PRIVATE_SQL'");
      if (!row.Read()) return;
      user.Points=row.GetInt32(1);
    }
  }`);
  const savePath=dir+'/server/src/Save.zan';
  const save=`class Save {
    void Update(SqliteConnection db, User user) {
      DbParams args=new DbParams();
      /* 积分😀 */ args.AddInt(user.Points).Add("PRIVATE_BIND");
      db.Execute("UPDATE users SET old_credits=? WHERE name=?",args);
    }
  }
${'// large parameter file for worker parsing\n'.repeat(650)}`;
  fs.writeFileSync(savePath,save);
  fs.writeFileSync(entityPath,entity);
  fs.writeFileSync(dir+'/apps/client/src/User.zan',entity.replace('credits','ignored').replace('int Points','string Points'));
  fs.writeFileSync(dir+'/server/src/Points.zan',api);
  fs.writeFileSync(dir+'/apps/client/src/PointsView.zan',`class PointsView {
    public async void Load(HttpClient http) {
      string raw = await http.GetAsync("/api/points");
      JsonValue result = JsonValue.Parse(raw); JsonValue user = result.Get("data");
      int points = user.Int("points",0);
    }
  }`);
  fs.writeFileSync(webFile,web);
  const guidePath=dir+'/server/Points.md',guide='积分说明\n😀 `GET /api/points` 返回 `data.old_points`，另见 `data.points`。PRIVATE_GUIDE';
  const testPath=dir+'/server/tests/PointsTests.zan';
  fs.mkdirSync(dir+'/server/tests',{recursive:true});
  fs.writeFileSync(testPath,`// zan-test-source: src/Points.zan
// zan-test-input: src/users.sql
class Fixture { void Run(HttpClient http) { http.GetAsync("/api/points?token=PRIVATE_TEST"); } }`);
  fs.writeFileSync(guidePath,guide);
  fs.writeFileSync(dir+'/frontend/Guide.md','`POST /api/points` 返回 `data.unrelated`。');
  await page.click('#httpRefresh');
  const points=panel.locator('#httpList [data-key="GET /api/points"]');
  await points.waitFor();
  await page.selectOption('#httpFilter','docs');
  assert.deepEqual(await panel.locator('[data-key]').evaluateAll(items=>items.map(s=>s.dataset.key)),['GET /api/points']);
  const related=panel.locator('.http-related');
  const oldKey=related.getByRole('button',{name:/data.old_points/});
  await oldKey.waitFor();
  assert.match(await related.innerText(),/关联测试 1 · 文档 1 · 1 处字段待核对/);
  assert.match(await related.innerText(),/声明资源 · src\/users.sql.*PointsTests.zan:2:1/);
  assert.match(await related.innerText(),/测试请求.*PointsTests.zan:3:/);
  assert.doesNotMatch(await related.innerText(),/PRIVATE_TEST|PRIVATE_GUIDE|unrelated/);
  fs.writeFileSync(guidePath,guide.replace('old_points','new_points'));
  await oldKey.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor();
  fs.writeFileSync(guidePath,guide);
  await oldKey.click();
  await jump('server','Points.md',2,guide.split('\n')[1].indexOf('data.old_points')+1);
  await shortcut(points);
  assert.match(await page.inputValue('#httpQuery'),/server\/Points.md:2:/);
  await page.fill('#httpQuery','');
  await page.selectOption('#httpFilter','tests');
  await related.getByRole('button',{name:/声明源码 · src\/Points.zan/}).click();
  await jump('server','tests/PointsTests.zan',1,1);
  await shortcut(points);
  assert.match(await page.inputValue('#httpQuery'),/server\/tests\/PointsTests.zan:1:1/);
  await page.fill('#httpQuery','');
  console.log('PASS HTTP source and SQL test declarations, isolated test requests, Markdown stale jump and reverse lookup');
  await page.selectOption('#httpFilter','fields');
  assert.deepEqual(await panel.locator('[data-key]').evaluateAll(items=>items.map(s=>s.dataset.key)),
    ['GET /api/points','GET /api/points/index']);
  assert.match(await panel.locator('[data-key="GET /api/points/index"]').innerText(),/1 个字段待核对/);
  assert.match(await points.innerText(),/3 个字段待核对/);
  await page.selectOption('#httpFilter','names');
  assert.deepEqual(await panel.locator('[data-key]').evaluateAll(items=>items.map(s=>s.dataset.key)),['GET /api/points']);
  const nameRisk=panel.locator('.http-field.needs-review',{hasText:'data.rewardPoints'});
  await nameRisk.waitFor();
  assert.match(await nameRisk.innerText(),/命名格式不同，候选输出为 data.reward_points/);
  assert.match(await nameRisk.innerText(),/有默认值/);
  const possible=nameRisk.locator('button',{hasText:'候选写入'});
  assert.match(await possible.innerText(),/server\/src\/Points.zan:7:/);
  const oldTime=fs.statSync(webFile);
  fs.writeFileSync(webFile,web.replace('rewardPoints','rewardCredit'));
  fs.utimesSync(webFile,oldTime.atime,oldTime.mtime);
  await possible.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor();
  fs.writeFileSync(webFile,web);
  await possible.click();
  await jump('server','src/Points.zan',7,api.split('\n')[6].indexOf('"reward_points"')+1);
  await shortcut(points);
  assert.equal(await page.inputValue('#httpQuery'),'data.rewardPoints');
  await page.fill('#httpQuery','reward_points');
  await nameRisk.locator('button',{hasText:'读取'}).click();
  await jump('frontend','points.ts',5,web.split('\n')[4].indexOf('rewardPoints')+1);
  await shortcut(points);
  assert.equal(await page.inputValue('#httpQuery'),'data.rewardPoints');
  await page.fill('#httpQuery','');
  await page.selectOption('#httpFilter','fields');
  console.log('PASS exact key differences, fallback, stale comparison and cross-project jumps in both directions');
  const field=panel.locator('.http-field',{hasText:'data.points'});
  const write=field.locator('button',{hasText:'写入'}), readField=field.locator('button',{hasText:'frontend/points.ts'});
  await write.waitFor();
  assert.match(await field.innerText(),/类型不同/);
  assert.match(await field.innerText(),/读取 · number.*apps\/client\/src\/PointsView.zan:5:/);
  const modelButton=field.locator('button',{hasText:'实体定义'});
  assert.match(await modelButton.innerText(),/User\.Points · int · 列标注 users\.credits.*server\/src\/User.zan:4:/);
  assert.match(await points.innerText(),/1 个定义 · 2 处请求/);
  assert.match(await write.innerText(),/number.*server\/src\/Points.zan:5:/);
  assert.match(await readField.innerText(),/string.*frontend\/points.ts:3:/);
  await page.setViewportSize({width:390,height:760});
  assert.ok(await panel.evaluate(d=>[d,d.querySelector('#httpDetail')].every(x=>x.scrollWidth<=x.clientWidth+1)));
  await page.setViewportSize(viewport);
  fs.writeFileSync(webFile,web.replace('data.points','data.credit'));
  await readField.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor();
  fs.writeFileSync(webFile,web);
  fs.writeFileSync(entityPath,entity.replace('Points','Credit'));
  await page.evaluate(()=>document.getElementById('httpHint').textContent='');
  await modelButton.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor();
  fs.writeFileSync(entityPath,entity);
  await write.click();
  await jump('server','src/Points.zan',5,api.split('\n')[4].indexOf('"points"')+1);
  await shortcut();
  assert.equal(await points.getAttribute('aria-pressed'),'true');
  await page.fill('#httpQuery','users.credits');
  const database=field.locator('.http-database');
  const migrationButton=database.locator('button',{hasText:'SQL 加列'});
  await migrationButton.waitFor();
  assert.equal(await database.locator('button').count(),5);
  assert.match(await field.innerText(),/类型不同 · 写入列与实体标注不同/);
  const binding=database.locator('button',{hasText:'更新参数'});
  const target=database.locator('button',{hasText:'SQL 更新'});
  assert.match(await binding.innerText(),/User.Points → users.old_credits · 参数 #1.*Save.zan:4:/);
  await binding.click();
  await jump('server','src/Save.zan',4,save.split('\n')[3].indexOf('Points')+1);
  await shortcut(points);
  assert.match(await page.inputValue('#httpQuery'),/server\/src\/Save.zan:4:/);
  await target.click();
  await jump('server','src/Save.zan',5,save.split('\n')[4].indexOf('old_credits')+1);
  await shortcut(points);
  assert.match(await page.inputValue('#httpQuery'),/server\/src\/Save.zan:5:/);
  await page.fill('#httpQuery','users.credits');
  // Filtering rebuilds the disclosure. Its toggle event populates the links asynchronously.
  await database.locator('button',{hasText:'结果赋值'}).waitFor();
  assert.match(await database.innerText(),/结果赋值 · User.Points ← users.credits.*Store.zan:5:/);
  assert.match(await database.innerText(),/SQL 查询 · users.credits.*Store.zan:3:/);
  assert.doesNotMatch(await database.innerText(),/apps\/client|PRIVATE_SQL|PRIVATE_MIGRATION/);
  fs.writeFileSync(migrationPath,migration.replace('credits','balance'));
  await migrationButton.click();
  await panel.locator('#httpHint',{hasText:'位置已变化'}).waitFor();
  fs.writeFileSync(migrationPath,migration);
  await migrationButton.click();
  await jump('server','src/users.sql',2,migration.split('\n')[1].indexOf('credits')+1);
  await shortcut(points);
  assert.match(await page.inputValue('#httpQuery'),/server\/src\/users.sql:2:/);
  await migrationButton.waitFor();
  await page.fill('#httpQuery','users.credits');
  await page.click('#httpTrack');
  const apiDone=panel.locator('.http-site input[aria-label*="server/src/Points.zan"]');
  await apiDone.check();
  assert.match(await progress.innerText(),/1\/3/);
  await task.locator('summary').click();
  assert.deepEqual(await task.locator('input').evaluateAll(xs=>xs.map(x=>[x.value,x.checked]).sort()),
    [['src/Points.zan',false],['src/Save.zan',false],['src/Store.zan',false],['src/User.zan',false],['src/users.sql',false],['tests/PointsTests.zan',false]]);
  await task.locator('input[value="src/users.sql"]').check();
  const sqlTime=fs.statSync(migrationPath);
  fs.writeFileSync(migrationPath,migration.replace('DEFAULT 0','DEFAULT 1'));
  fs.utimesSync(migrationPath,sqlTime.atime,sqlTime.mtime);
  await task.locator('button').click();
  await panel.locator('#httpHint',{hasText:'重新核对并选择'}).waitFor();
  assert.match(await progress.innerText(),/0\/3.*重新核对/);
  assert.ok(!await page.isVisible('#modalNewTask'));
  fs.writeFileSync(migrationPath,migration);
  await page.click('#httpRefresh');
  await apiDone.check();
  await task.locator('summary').click();
  await task.locator('input[value="src/User.zan"]').check();
  const originalTime=fs.statSync(entityPath);
  fs.writeFileSync(entityPath,entity.replace('PRIVATE_NOTE','CHANGED_NOTE'));
  fs.utimesSync(entityPath,originalTime.atime,originalTime.mtime);
  await task.locator('button').click();
  await panel.locator('#httpHint',{hasText:'重新核对并选择'}).waitFor();
  assert.match(await progress.innerText(),/0\/3.*重新核对/);
  assert.ok(!await page.isVisible('#modalNewTask'));
  await modelButton.click();
  await jump('server','src/User.zan',4,entity.split('\n')[3].indexOf('Points')+1);
  await shortcut(points);
  assert.deepEqual(await panel.locator('[data-key]').evaluateAll(items=>items.map(item=>item.dataset.key)),
    ['GET /api/points','GET /api/points/index']);
  assert.match(await page.inputValue('#httpQuery'),/server\/src\/User.zan:4:/);
  await page.fill('#httpQuery','User.Points');
  await task.locator('summary').click();
  await task.locator('input[value="src/Points.zan"]').check();
  await task.locator('button').click();
  await page.waitForSelector('#modalNewTask');
  const fieldTask=await page.inputValue('#reqFeatures');
  assert.match(fieldTask,/data.points · 类型不同 · 写入列与实体标注不同 · 读 string frontend\/points.ts:3:.*写 number server\/src\/Points.zan:5:/);
  assert.match(fieldTask,/data.missing · 未见对应写入/);
  assert.match(fieldTask,/文档提及 · data.old_points · 未见同名写入 server\/Points.md:2:/);
  assert.match(fieldTask,/声明源码 · src\/Points.zan server\/tests\/PointsTests.zan:1:/);
  assert.doesNotMatch(fieldTask,/PRIVATE_GUIDE|PRIVATE_TEST/);
  assert.match(fieldTask,/data.rewardPoints .*data.reward_points.*候选写入 server\/src\/Points.zan:7:.*存在默认值/);
  assert.doesNotMatch(fieldTask,/PRIVATE_DEFAULT/);
  assert.match(await page.inputValue('#reqAcceptance'),/正常值、零值和缺少字段/);
  assert.match(fieldTask,/data.points 来自 User.Points · int server\/src\/User.zan:4:.*users\.credits/);
  assert.match(fieldTask,/SQL 加列 · users.credits server\/src\/users.sql:2:/);
  assert.match(fieldTask,/结果赋值 · User.Points ← users.credits server\/src\/Store.zan:5:/);
  assert.match(fieldTask,/更新参数 · User.Points → users.old_credits · 参数 #1 server\/src\/Save.zan:4:/);
  assert.match(await page.inputValue('#reqAcceptance'),/迁移对新旧数据.*DbParams 参数顺序、写入列和读回列/);
  assert.doesNotMatch(fieldTask,/PRIVATE_VALUE|PRIVATE_TOKEN|token=|PRIVATE_NOTE|CHANGED_NOTE|ignored|PRIVATE_SQL|PRIVATE_MIGRATION|PRIVATE_BIND|DEFAULT/);
  assert.equal(await page.inputValue('#taskWriteFiles'),'src/Points.zan');
  await page.click('#btnCancelNewTask');
  await shortcut(points);
  await page.fill('#httpQuery','data.points');
  await readField.click();
  await jump('frontend','points.ts',3,web.split('\n')[2].indexOf('points')+1);
  await shortcut();
  assert.equal(await points.getAttribute('aria-pressed'),'true');
  const previousDraft=await page.inputValue('#taskMessageInput');
  const pointPath=dir+'/server/src/Points.zan', pointTime=fs.statSync(pointPath);
  fs.writeFileSync(pointPath,api.replace('reward_points','reward_credit'));
  fs.utimesSync(pointPath,pointTime.atime,pointTime.mtime);
  await page.click('#httpAi');
  await panel.locator('#httpHint',{hasText:'已保留 AI 草稿'}).waitFor();
  assert.equal(await page.inputValue('#taskMessageInput'),previousDraft);
  fs.writeFileSync(pointPath,api);
  await page.selectOption('#httpFilter','names');
  await page.click('#httpRefresh');
  await nameRisk.waitFor();
  await page.click('#httpAi');
  await panel.waitFor({state:'hidden'});
  const summary=await page.inputValue('#taskMessageInput');
  assert.ok(summary.startsWith(previousDraft));
  assert.match(summary,/data.points · 类型不同 · 写入列与实体标注不同 · 读 string frontend\/points.ts:3:.*写 number server\/src\/Points.zan:5:/);
  assert.match(summary,/data.missing · 未见对应写入/);
  assert.match(summary,/文档提及 · data.old_points · 未见同名写入/);
  assert.doesNotMatch(summary,/PRIVATE_GUIDE|PRIVATE_TEST/);
  assert.match(summary,/data.rewardPoints .*data.reward_points.*候选写入 server\/src\/Points.zan:7:/);
  assert.doesNotMatch(summary,/PRIVATE_DEFAULT/);
  assert.match(summary,/data.points 来自 User.Points · int server\/src\/User.zan:4:.*users\.credits/);
  assert.match(summary,/SQL 加列 · users.credits server\/src\/users.sql:2:/);
  assert.doesNotMatch(summary,/PRIVATE_VALUE|PRIVATE_TOKEN|token=|PRIVATE_NOTE|CHANGED_NOTE|ignored|PRIVATE_SQL|PRIVATE_MIGRATION|PRIVATE_BIND|DEFAULT/);
  console.log('PASS SQL migration jump, reverse references, reader assignment, same-stamp changes, script isolation and task scope');
  console.log('PASS HTTP model definition, reverse lookup, project isolation, stale navigation, same-stamp review reset and opt-in task scope');
  await page.click('#btnModeEditor');
  await page.evaluate(value=>monaco.editor.getEditors()[0].getModel().setValue(value),web.replace('string','number').replace('missing','name').replace('rewardPoints','reward_points'));
  await shortcut();
  assert.match(await points.innerText(),/1 个字段待核对/);
  await page.fill('#httpQuery','users.old_credits');
  await field.filter({hasText:'写入列与实体标注不同'}).waitFor();
  fs.writeFileSync(savePath,save.replace('old_credits','credits'));
  await page.fill('#httpQuery','data.points');
  await page.click('#httpRefresh');
  await field.filter({hasText:'同名读写'}).waitFor();
  assert.doesNotMatch(await points.innerText(),/\d+ 个字段待核对/);
  assert.match(await points.innerText(),/文档字段待核对/);
  fs.writeFileSync(guidePath,guide.replace('data.old_points','data.reward_points'));
  await page.click('#httpRefresh');
  await field.filter({hasText:'同名读写'}).waitFor();
  assert.doesNotMatch(await points.innerText(),/字段待核对/);
  console.log('PASS documentation still flagged after source fixes, cleared only after guide update');
  console.log('PASS SQLite write slot and SQL target jumps, reverse lookup, independent stale TS and database fixes, handoff privacy');
  await field.filter({hasText:'同名读写'}).waitFor();
  assert.match(await readField.innerText(),/未保存/);
  assert.equal(fs.readFileSync(webFile,'utf8'),web);
  console.log('PASS JSON field evidence, filtered mismatches, stale reads, exact cross-project field jumps, private values and unsaved corrections');
  await page.click('#httpClose');
  console.log('PASS cross-project HTTP discovery, review, stale contents, added/removed callers, task scope, draft, navigation and save/cancel');
}

async function checkSolution(page,dir) {
  const root=dir.replaceAll('\\','/'), target=page.locator('#solutionTarget');
  const rpc=(method,params={})=>page.evaluate(([m,p])=>zan.invoke(m,p),[method,params]);
  await page.click('#tabNavFiles');
  await target.waitFor();
  const first=await rpc('wb_workspace_info');
  assert.equal(first.rootPath,root);
  assert.equal(await target.locator('option').count(),4);
  assert.deepEqual((await rpc('wb_list_files')).files.filter(f=>f.isZan),[]);
  for(const child of ['server','apps/client','frontend']) {
    assert.equal(fs.existsSync(`${dir}/${child}/.zan`),false);
    assert.equal(fs.existsSync(`${dir}/${child}/TASKS.md`),false);
  }
  async function select(child,label) {
    const path=child?`${root}/${child}`:root;
    await target.selectOption(path);
    await page.waitForFunction(()=>!document.querySelector('#solutionTarget').disabled);
    const info=await rpc('wb_workspace_info');
    if (info.rootPath!==path) {
      const d=await rpc('getDashboardState');
      console.error(await rpc('wb_run_status'),await rpc('wb_dap_status'),await rpc('wb_ai_assist_status'),d.isTaskRunning,d.autoWorkerEnabled);
    }
    assert.equal(info.rootPath,path);
    await page.waitForFunction(p=>ZanEditor.workspaceRoot()===p,path);
    assert.equal((await rpc('getDashboardState')).activeProjectRoot,path);
    assert.equal((await rpc('wb_workspace_info')).rootPath,path);
    if(label) {
      await page.waitForFunction(s=>ZanEditor.getActiveFile()?.content.includes(s) && ZanRelations.documents().some(d=>d.path==='src/App.zan'),label);
      assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getOption(monaco.editor.EditorOption.readOnly)),false);
      const docs=await page.evaluate(()=>ZanRelations.documents().filter(d=>d.path.endsWith('App.zan')));
      assert.equal(docs.length,1);
      assert.ok(docs[0].source.includes(label));
    }
  }
  // The next opening loads the profile asynchronously. Ignore controls left in the closed dialog.
  const solution=page.locator('#solutionDialog[open]');
  const config=path=>solution.locator(`select[data-path="${path}"]`);
  const launch=items=>rpc('wb_solution_start',{root,expectedRoot:root,items});
  for(const items of [[{path:'server',debug:true}],[{path:'frontend'}],[{path:'../server'}],[{path:'server'},{path:'server'}]]) {
    assert.equal((await launch(items)).ok,false);
  }
  for (const invalid of [{waitFor:'tcp',port:65536},{waitFor:'tcp',port:1.5},{waitFor:'tcp',port:'80'},
      {waitFor:'tcp'},{waitFor:'exit',timeoutSec:0},{waitFor:'exit',timeoutSec:301},{waitFor:'unknown'}]) {
    assert.equal((await launch([{path:'server',...invalid}])).ok,false);
  }
  await page.click('#btnSolution');
  await solution.waitFor();
  assert.equal(await solution.locator('select[data-path]').count(),2);
  await solution.locator('summary').filter({hasText:'frontend'}).click();
  await solution.locator('pre').filter({hasText:'example ^2.0.0'}).waitFor();
  assert.match(await solution.innerText(),/testkit 1/);
  await solution.locator('summary').filter({hasText:'server'}).click();
  await solution.locator('pre').filter({hasText:'src/App.zan'}).waitFor();
  await config('server').selectOption('run');
  await config('apps/client').selectOption('run');
  await solution.getByRole('button',{name:'提前启动 server'}).click();
  assert.equal(await solution.locator('article').nth(1).locator('select[data-path]').getAttribute('data-path'),'server');
  await solution.getByRole('button',{name:'提前启动 server'}).click();
  assert.equal(await solution.locator('select[data-path]').first().getAttribute('data-path'),'server');
  const poll=async check=>{
    let st;
    for(let i=0;i<240;i++) {
      st=await rpc('wb_solution_status');
      if(check(st)) return st;
      if (!st.busy) break;
      await wait(250);
    }
    throw new Error(JSON.stringify({st,logs:(await rpc('wb_run_logs')).lines.slice(-14)}));
  };
  await page.click('#solutionStart');
  await solution.waitFor({state:'hidden'});
  const group=await poll(st=>st.busy && st.items.some(t=>t.path==='apps/client' && t.phase==='running') && st.items.some(t=>t.path==='server' && t.phase==='exited'));
  assert.match((await rpc('wb_run_logs')).lines.join(''),/\[server\] ServerOnly/);
  assert.deepEqual(group.items.map(t=>t.path),['server','apps/client']);
  const saved=await rpc('wb_solution_plan',{root,expectedRoot:root});
  assert.deepEqual(saved.items,[{path:'server',debug:false},{path:'apps/client',debug:false}]);
  assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/.test/localdata/ZanWorkbench/solution-startup.json','utf8')),[saved]);
  assert.equal(fs.existsSync(dir+'/solution-startup.json'),false);
  assert.equal((await rpc('wb_set_project',{expectedRoot:root,path:root+'/server'})).ok,false);
  assert.equal((await rpc('wb_solution_stop',{session:group.session-1,expectedRoot:root})).ok,false);
  assert.equal((await rpc('wb_run_start')).ok,false);
  await page.click('#btnSolution');
  assert.equal(await config('server').isDisabled(),true);
  await page.click('#solutionStop');
  const ended=await poll(st=>!st.busy);
  assert.equal(ended.items.find(t=>t.path==='apps/client').phase,'stopped');
  await page.waitForFunction(()=>!document.querySelector('#solutionStart').hidden);
  await page.keyboard.press('Escape');
  assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(s=>s.startsWith('zan-agent-')),[]);
  const cancel=await launch([{path:'server'},{path:'apps/client'}]);
  assert.ok(cancel.ok);
  assert.ok((await rpc('wb_solution_stop',{session:cancel.session,expectedRoot:root})).ok);
  assert.ok((await poll(st=>!st.busy)).items.every(t=>t.phase==='stopped'));
  await checkStartupConditions({page,dir,root,solution,rpc,launch,poll,select});
  const clientPath=dir+'/apps/client/src/App.zan';
  const source=fs.readFileSync(clientPath,'utf8');
  fs.writeFileSync(clientPath,'class App { invalid !!!');
  const failed=await launch([{path:'server'},{path:'apps/client'}]);
  assert.ok(failed.ok);
  const rejected=await poll(st=>!st.busy);
  assert.deepEqual(rejected.items.map(t=>t.phase),['stopped','failed']);
  fs.writeFileSync(clientPath,source);
  console.log('PASS dependencies, concurrent launches, grouped logs, stale stop, cleanup and failed build rollback');
  await select('server','ServerOnly');
  const server=await rpc('wb_workspace_info');
  await page.click('#btnModeEditor');
  await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0]; ed.setPosition({lineNumber:8,column:9}); ed.focus()});
  await page.keyboard.press('F9');
  await page.click('#btnSolution');
  assert.equal(await config('apps/client').inputValue(),'run');
  assert.equal(await solution.locator('select[data-path]').first().getAttribute('data-path'),'server');
  await config('server').selectOption('debug');
  const clientWait=solution.getByLabel('apps/client 继续条件');
  await clientWait.locator('xpath=ancestor::details').locator('summary').click();
  await clientWait.selectOption('tcp');
  await solution.getByLabel('apps/client TCP 端口').fill('0');
  await page.click('#solutionStart');
  assert.match(await page.innerText('#solutionHint'),/65535/);
  assert.equal((await rpc('wb_solution_status')).busy,false);
  await clientWait.selectOption('');
  await page.click('#solutionStart');
  await solution.waitFor({state:'hidden'});
  await poll(st=>st.busy && st.items.some(t=>t.phase==='debug'));
  let dap;
  for(let i=0;i<200;i++) {
    dap=await rpc('wb_dap_status');
    if(dap.paused && dap.frames.length || dap.lastError) break;
    await wait(200);
  }
  assert.ok(dap.paused,JSON.stringify({dap,logs:(await rpc('wb_run_logs')).lines.slice(-10)}));
  assert.equal(dap.frames[0].line,8);
  assert.doesNotMatch(fs.readFileSync(dir+'/.test/localdata/ZanWorkbench/solution-startup.json','utf8'),/breakpoints|App.zan|debugRequest/);
  assert.ok((await rpc('wb_solution_status')).items.some(t=>t.path==='apps/client' && t.phase==='running'));
  await page.click('#btnDbgStop');
  await poll(st=>!st.busy);
  await page.waitForFunction(()=>!document.querySelector('#btnBuildCheck').disabled);
  assert.equal((await rpc('wb_dap_status')).running,false);
  console.log('PASS active server breakpoint with concurrent client, stop both from debug toolbar');
  const stale=await rpc('wb_set_project',{path:root+'/apps/client',expectedRoot:root});
  assert.equal(stale.ok,false);
  let state=await rpc('wb_build_check_start',{entry:'src/App.zan'});
  for(let i=0; i<150 && state.building; i++) { await wait(200); state=await rpc('wb_run_status'); }
  assert.equal(state.progress,100,JSON.stringify(state));
  assert.equal(state.exitCode,0);
  assert.equal(fs.existsSync(dir+'/server/.zanbuild/_check_target.exe'),false);
  // A successful console program cannot supply a UI tree. Its temporary build must be removed too.
  const ui=await rpc('dispatchAction','zan_ui_test:');
  assert.equal(ui?.ok,false,JSON.stringify(ui));
  assert.equal(ui?.treeGenerated,false,JSON.stringify(ui));
  assert.equal(ui.exitCode,0,JSON.stringify(ui));
  for (const name of ['_scratch','bin','build']) assert.ok(!fs.existsSync(`${dir}/server/${name}`),name);
  assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(s=>s.startsWith('zan-agent-')),[]);
  const beforeSwitch=await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0], invoke=zan.invoke;
    ed.setSelection(new monaco.Selection(1,1,1,6));
    zan.invoke=(method,params)=>{
      if(method!=='wb_set_project') return invoke(method,params);
      return new Promise(resolve=>window.rejectSwitch=()=>{
        zan.invoke=invoke;
        resolve({ok:false,error:'模拟切换失败'});
      });
    };
    return ed.getValue();
  });
  await target.selectOption(root+'/apps/client');
  await page.waitForFunction(()=>window.rejectSwitch);
  await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
  await page.keyboard.press('x');
  assert.deepEqual(await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0];
    return [ed.getValue(),ed.getSelection().endColumn,ed.getOption(monaco.editor.EditorOption.readOnly)];
  }),[beforeSwitch,6,true]);
  await page.evaluate(()=>rejectSwitch());
  await page.waitForFunction(()=>!document.querySelector('#solutionTarget').disabled);
  assert.equal((await rpc('wb_workspace_info')).id,server.id);
  assert.deepEqual(await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0];
    return [ed.getSelection().endColumn,ed.hasTextFocus(),ed.getOption(monaco.editor.EditorOption.readOnly)];
  }),[6,true,false]);
  await page.keyboard.press('x');
  assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().content),'x'+beforeSwitch.slice(5));
  console.log('PASS delayed project switch guards typing, failure restores editing with selection and focus');
  await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().setValue('// unsaved'));
  page.once('dialog',d=>d.dismiss());
  await target.selectOption(root+'/apps/client');
  await page.waitForFunction(()=>!document.querySelector('#solutionTarget').disabled);
  assert.equal((await rpc('wb_workspace_info')).id,server.id);
  assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().content),'// unsaved');
  page.once('dialog',d=>d.accept());
  await select('apps/client','ClientOnly');
  assert.equal(fs.readFileSync(dir+'/server/src/App.zan','utf8').trim(),'// unsaved');
  // A fresh view has missed the initial native event. Reattach by project,
  // then switch while the real compiler is still working on the old canvas.
  const clientRoot=root+'/apps/client';
  const preview=await rpc('wb_designer_preview',{...await page.evaluate(()=>ZanDesigner.getGeneratedCode()),expectedRoot:clientRoot});
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const view=await page.context().browser().newPage({viewport:{width:1440,height:900}});
  try {
    await view.goto(page.url(),{waitUntil:'domcontentloaded'});
    await view.waitForFunction(path=>window.ZanEditor?.workspaceRoot()===path,clientRoot);
    await view.click('#btnModeDesigner');
    await view.locator('#dsBtnStopPreview').waitFor({timeout:8000});
    assert.equal(await view.locator('#dsBtnRunPreview').isEnabled(),false);
  } finally { await view.close(); }
  const compiling=await rpc('wb_designer_preview_status');
  assert.ok(compiling.phase==='building' && compiling.ticket===preview.ticket && compiling.pid>0);
  await select('frontend');
  assert.deepEqual(await rpc('wb_designer_preview_status'),{ok:true,phase:'idle'});
  assert.equal((await rpc('wb_designer_preview_stop',{expectedRoot:clientRoot,ticket:preview.ticket})).ok,false);
  const dirs=()=>fs.readdirSync(dir+'/.test/tool temp').filter(name=>name.startsWith('zan-agent-'));
  for(let i=0; i<100 && dirs().length; i++) await wait(50);
  assert.deepEqual(dirs(),[]);
  console.log('PASS new view recovered active preview, project switch cancelled compiler and isolated preview status');
  const web=await rpc('wb_list_files');
  assert.deepEqual(web.projects,[]);
  assert.ok(web.files.some(f=>f.path==='page.ts'));
  // Restore a different active tab before cross-project HTTP navigation.
  await page.evaluate(async()=>{await ZanEditor.openFile('page.ts');await ZanEditor.openFile('package.json');});
  await select('server');
  assert.equal((await rpc('wb_workspace_info')).id,server.id);
  await select('');
  assert.equal((await rpc('wb_workspace_info')).id,first.id);
  assert.equal((await rpc('getDashboardState')).projects.length,4);
  assert.ok(!fs.existsSync(dir+'/TASKS.md'));
  await checkHttpReferences(page,dir,root,rpc);
  console.log('PASS solution discovery, isolated same-name symbols, build, dirty switch, stale requests and return');
}
// The worker suite covers actual writes. Supply controlled drafts here so the
// browser can exercise selection, refresh and rejected commits without a model.
async function checkPlanCommit(page,dir) {
  const md=dir+'/TASKS.md', wal=dir+'/.zan/tasks.wal';
  const state=()=>page.evaluate(()=>zan.invoke('getDashboardState',{}));
  const initial=await state(), before=fs.readFileSync(md,'utf8');
  const last=Math.max(...initial.tasks.map(t=>t.numericId));
  let requests=0;
  const server=require('node:http').createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    if(body.tools || !JSON.stringify(body.messages).includes('核实新计价')) {res.writeHead(400);res.end();return;}
    requests++;
    const content=JSON.stringify([{id:1,title:'新计价',acceptance:'计算 42',writeFiles:'src/App.zan'},
      {id:2,title:'新验收',deps:'1',writeFiles:'tests/InvoiceTests.zan'}]);
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
    res.end(`data: ${JSON.stringify({choices:[{index:0,delta:{content},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  try {
    await page.evaluate(port=>zan.invoke('dispatchAction','save_llm_config:'+JSON.stringify({
      apiKey:'local-fixture',modelName:'fixture',baseUrl:`http://127.0.0.1:${port}/v1`
    })),server.address().port);
    await page.fill('#taskMessageInput','/plan 核实新计价');
    await page.click('#btnSendTaskMsg');
    await page.locator('#taskPlanApply').waitFor();
    assert.match(await page.innerText('#taskPlanRows'),/新计价[\s\S]+计算 42[\s\S]+新验收/);
    assert.equal(fs.readFileSync(md,'utf8'),before);
    await page.click('#taskPlanApply');
    await page.locator('#taskPlanDialog').waitFor({state:'hidden'});
    assert.equal(requests,1);
    assert.equal(await page.inputValue('#taskMessageInput'),'');
    const after=await state();
    assert.deepEqual(after.tasks.map(t=>t.title),['新计价','新验收']);
    assert.ok(after.tasks[0].numericId>last);
    assert.equal(after.tasks[1].dependencies,String(after.tasks[0].numericId));
    assert.equal(after.activeTaskId,after.tasks[0].numericId);
    assert.equal(after.taskSyncNotice,'');
    assert.match(fs.readFileSync(md,'utf8'),/新计价[\s\S]+新验收/);
    assert.doesNotMatch(fs.readFileSync(wal,'utf8'),/确定计价规则/);
    await page.click('#btnModeTopology');
    await page.waitForFunction(()=>window.topoGraphState.nodes.length===2 && window.topoGraphState.edges.length===1);
    const canvas=page.locator('#topoCanvasFull');
    const baseline=await page.evaluate(()=>[topoGraphState.offsetX,topoGraphState.offsetY,topoGraphState.zoom]);
    const bounds=await canvas.boundingBox();
    await page.mouse.move(bounds.x+38,bounds.y+42);
    await page.mouse.down();
    await page.mouse.move(bounds.x+60,bounds.y+60);
    await page.mouse.up();
    await page.mouse.wheel(0,-100);
    await page.waitForFunction(z=>topoGraphState.zoom>z,baseline[2]);
    assert.equal(await page.evaluate(()=>topoGraphState.offsetX),baseline[0]+22);
    await page.click('#btnTopoResetView');
    assert.deepEqual(await page.evaluate(()=>[topoGraphState.offsetX,topoGraphState.offsetY,topoGraphState.zoom]),baseline);
    for (const [i,label] of ['READY · 就绪','BLOCKED · 依赖阻塞'].entries()) {
      const position=await page.evaluate(i=>{
        const {nodes,offsetX,offsetY,zoom}=topoGraphState,n=nodes[i];
        return {x:offsetX+(n.x+n.w/2)*zoom,y:offsetY+(n.y+n.h/2)*zoom};
      },i);
      await canvas.click({position});
      assert.equal(await page.innerText('#inspectorNodeLayer'),label);
      assert.match(await page.innerText('#inspectorNodeTitle'),new RegExp(after.tasks[i].title));
      if(i) await page.keyboard.press('Escape'); else await page.click('#btnCloseTopoInspector');
      await page.locator('#topoNodeInspector').waitFor({state:'hidden'});
    }
    await page.click('#btnModeWorkbench');
    if (process.platform==='win32') {
      fs.chmodSync(md,0o444);
      try {
        await page.click('#tabNavTasks');
        await page.click('#btnOpenNewTaskModal');
        await page.fill('#reqGoal','只登记一次');
        await page.click('#btnSubmitNewTask');
        await page.getByText(/任务已登记，请勿重复提交/).first().waitFor();
        const failed=await state();
        assert.match(failed.taskSyncNotice,/任务清单未同步/);
        assert.equal(failed.tasks.filter(t=>t.title==='只登记一次').length,1);
        assert.doesNotMatch(fs.readFileSync(md,'utf8'),/只登记一次/);
      } finally {fs.chmodSync(md,0o666);}
    }
    console.log('PASS loopback model, real preview and confirm, new task identities, dashboard, dependencies, topology and manual sync failure');
  } finally {server.close();}
}
async function checkDraftReview(page) {
  const requests=[];
  const initial=await page.evaluate(async()=>{
    const doc=ZanEditor.getActiveFile();
    const model=monaco.editor.getModels().find(m=>m.getValue()===doc.content);
    model.setValue(doc.content+'\n// unsaved editor change');
    return {projectId:(await zan.invoke('getDashboardState')).activeProjectId,doc:ZanEditor.getActiveFile()};
  });
  let revision=4, files=['src/App.zan','web/page.js'];
  await page.route('**/api/rpc',async route=>{
    const {method,params}=route.request().postDataJSON();
    if (method==='getDashboardState') {
      const response=await route.fetch();
      const data=await response.json();
      data.vfs={...data.vfs,dirtyFiles:files,dirtyCount:files.length,revision};
      return route.fulfill({response,json:data});
    }
    if(method!=='dispatchAction'||typeof params!=='string') return route.continue();
    if(params.startsWith('get_diff:')) {
      const diff='--- a/web/page.js\n+++ b/web/page.js\n@@ -23,1 +23,2 @@\n function render() {\n+debugger;\n';
      return route.fulfill({json:{ok:true,diff,projectId:initial.projectId,revision}});
    }
    if(!/^(review_changes|commit_selected_files):/.test(params)) return route.continue();
    const save=params.startsWith('commit_selected_files:');
    const payload=JSON.parse(params.slice(params.indexOf(':')+1));
    requests.push({save,...payload});
    const blocked=payload.paths.includes('web/page.js');
    const finding={file:'web/page.js',line:24,message:'请移除 debugger',severity:'BLOCK',ruleId:'DBG008_BREAK'};
    const report={blockCount:+blocked,warnCount:0,findings:blocked?[finding]:[]};
    if(save && !blocked) { files=['web/page.js']; revision++; }
    return route.fulfill({json:save&&blocked ? {ok:false,blocked:true,error:'未保存，已保留草稿',report} : {ok:true,committed:+save,report}});
  });
  if(await page.locator('.sidebar-right.collapsed').count()) await page.click('#btnToggleRightSidebar');
  await page.click('.inspector-tab[data-pane=diff]');
  await page.click('#btnRefreshDiff');
  const boxes=page.locator('.vfs-dirty-checkbox');
  await boxes.nth(1).waitFor();
  await page.click('#btnSelectAllDiff');
  assert.ok(await page.isDisabled('#btnCommitSelected') && await page.isDisabled('#btnReviewSelected'));
  await boxes.nth(1).check();
  await page.click('#btnRefreshDiff');
  await page.click('#btnReviewSelected');
  await page.locator('#draftReview button').click();
  assert.match(await page.innerText('tr.review-location[data-new-line="24"]'),/debugger;/);
  assert.match(await page.innerText('#diffCurrentFile'),/web\/page.js/);
  assert.equal(await page.innerText('#vfsSelectedCount'),'1');
  assert.deepEqual(requests,[{save:false,paths:'web/page.js',projectId:initial.projectId,revision}]);
  revision++;
  await page.click('#btnRefreshDiff');
  await page.locator('#draftReview').filter({hasText:'草稿已更新'}).waitFor();
  assert.ok(await page.isDisabled('#btnCommitSelected'));
  await page.click('#btnReviewSelected');
  await page.click('#btnCommitSelected');
  await page.locator('#workbenchToast').filter({hasText:'未保存，已保留草稿'}).waitFor();
  assert.equal(await boxes.count(),2);
  assert.deepEqual(requests.at(-1),{save:true,paths:'web/page.js',projectId:initial.projectId,revision});
  await boxes.nth(1).uncheck();
  await boxes.first().check();
  assert.ok(await page.isHidden('#draftReview'));
  await page.click('#btnCommitSelected');
  await page.locator('#workbenchToast').filter({hasText:'已保存 1 个文件'}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.vfs-dirty-checkbox').length===1);
  assert.equal(await boxes.first().inputValue(),'web/page.js');
  assert.ok(!await boxes.first().isChecked());
  assert.equal(requests.at(-1).paths,'src/App.zan');
  const doc=await page.evaluate(()=>ZanEditor.getActiveFile());
  assert.equal(doc.path,initial.doc.path);
  assert.equal(doc.content,initial.doc.content);
  assert.match(doc.content,/unsaved editor change/);
  console.log('PASS Diff selection, refresh, stale review, block, line jump and unsaved editor buffer');
}

async function checkImpactLookup(page,dir) {
  const files={
    'src/Loyalty.zan':'class Loyalty { public int Id = 1; }',
    'src/LoyaltyApi.zan':'class LoyaltyApi { public static int Value(Loyalty user) { return user.Id; } }',
    'src/account.sql':'-- LoyaltyOther\n-- 中😀 Loyalty',
    'web/loyalty.js':'const display = loyalty => loyalty.id;',
    'tests/LoyaltyTests.zan':'// zan-test-source: src/Loyalty.zan\nclass LoyaltyTests { public static void Main() { Loyalty user = new Loyalty(); } }',
    'src/Bonus.zan':'class Bonus { public int RewardPoints; }',
    'src/BonusApi.zan':'// RewardPoints\r\njson.PutInt("reward_points", user.RewardPoints);',
    'web/bonus.js':'const total = user => user.rewardPoints;',
    'src/bonus.sql':'-- reward_points\nALTER TABLE bonus ADD COLUMN reward_points INTEGER;',
    'tests/BonusTests.zan':'if (user.RewardPoints != 37) Environment.Exit(1);',
    'web/Ignore.js':'// user.rewardPoints\nconst x = user.rewardPointsOld;',
    'Bonus.md':'📦 `reward_points`',
    'child/zan.proj':'name = Child','child/Ignore.zan':'class Loyalty { public int RewardPoints; }'
  };
  for (const [file,content] of Object.entries(files)) {
    if(file.includes('/'))fs.mkdirSync(dir+'/'+file.split('/')[0],{recursive:true});fs.writeFileSync(dir+'/'+file,content);
  }
  await page.click('#tabNavSessions');
  const draft=page.locator('#taskMessageInput');
  await draft.fill('保留积分草稿');
  await page.click('#btnComposerMenu');await page.locator('#slashList li').filter({hasText:'跨层查找'}).click();
  const terms=page.locator('#impactTerms');await terms.waitFor();
  assert.ok(await terms.evaluate(el=>el===document.activeElement));
  await terms.fill('one,two,three,four,five,six,seven');await terms.press('Enter');
  await page.locator('#impactStatus').filter({hasText:'最多 6'}).waitFor();
  await page.check('#impactField');
  await terms.fill('RewardPoints');await terms.press('Enter');
  await page.locator('#impactStatus').filter({hasText:'6 份有字段线索'}).waitFor();
  assert.doesNotMatch(await page.innerText('#impactResults'),/Ignore|未发现/);
  assert.match(await page.innerText('#impactResults'),/输出键、成员访问 · 2 处/);
  await page.click('#impactApply');
  const apiRow=page.locator('#changeRows [data-path="src/BonusApi.zan"]');
  assert.equal(await page.locator('#changeRows input:checked').count(),0);
  await apiRow.locator('[data-act=cycle]').click();
  await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/BonusApi.zan' && monaco.editor.getEditors()[0].getPosition().column===35);
  assert.match(await apiRow.innerText(),/成员访问 · RewardPoints · 2:35/);
  await apiRow.locator('[data-act=write]').check();await page.click('#changeTask');
  assert.match(await page.inputValue('#reqFeatures'),/输出键 · reward_points.*成员访问 · RewardPoints/);
  assert.equal(await page.inputValue('#taskWriteFiles'),'src/BonusApi.zan');
  await page.click('#btnCancelNewTask');
  page.once('dialog',d=>d.accept());await page.click('#changeClear');
  await page.click('#changeFind');assert.ok(!await page.isChecked('#impactField'));
  console.log('PASS field lookup, Markdown, multi-site navigation, names and explicit write scope');
  await terms.fill('Loyalty，MissingPoints');await terms.press('Enter');
  await page.locator('#impactStatus').filter({hasText:'找到 5 个候选'}).waitFor();
  assert.equal(await page.locator('#impactResults strong').count(),5);
  assert.doesNotMatch(await page.innerText('#impactResults'),/Ignore|未发现|return/);
  await page.locator('#impactResults label').filter({hasText:'web/loyalty.js'}).click();
  await page.click('#impactApply');
  const row=file=>page.locator(`#changeRows [data-path="${file}"]`);
  assert.equal(await page.locator('#changeRows .change-file').count(),4);
  assert.equal(await page.locator('#changeRows input:checked').count(),0);
  await row('src/account.sql').locator('.change-sites button').click();
  await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/account.sql');
  const where=await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition());
  assert.deepEqual([where.lineNumber,where.column],[2,8]);
  await page.click('#changeFind');assert.equal(await terms.inputValue(),'Loyalty，MissingPoints');
  await terms.press('Enter');await page.click('#impactApply');
  assert.equal(await page.locator('#changeRows .change-file').count(),5);
  await page.fill('#changeGoal','增加用户积分');
  for (const file of ['src/Loyalty.zan','tests/LoyaltyTests.zan']) await row(file).locator('[data-act=write]').check();
  await page.click('#changeTask');
  assert.ok(await page.isChecked('#taskCombined'));
  assert.deepEqual((await page.inputValue('#taskWriteFiles')).split(',').sort(),['src/Loyalty.zan','tests/LoyaltyTests.zan']);
  assert.match(await page.inputValue('#reqFeatures'),/参考 src\/account.sql · 2:8 存储候选/);
  assert.match(await page.inputValue('#reqAcceptance'),/历史数据.*默认值/);
  await page.click('#btnCancelNewTask');
  await page.evaluate(()=>monaco.editor.getEditors()[0].trigger('keyboard','type',{text:'X'}));
  await page.click('#changeTask');assert.ok(!await page.isVisible('#modalNewTask'));
  await page.evaluate(()=>monaco.editor.getEditors()[0].trigger('keyboard','undo',null));
  page.once('dialog',d=>d.accept());await page.click('#changeClear');
  await page.click('#btnModeWorkbench');assert.equal(await draft.inputValue(),'保留积分草稿');await draft.fill('');
  console.log('PASS cross-layer candidates, project isolation, UTF16 navigation, explicit scope, draft and dirty file protection');
}
async function checkComposerMenu(page,dir){
  const draft=page.locator('#taskMessageInput'),search=page.locator('#composerSearch');
  const item=label=>page.locator('#slashList li').filter({hasText:label});
  const library=dir+'/.zan/local-agent/workflows.json';
  fs.mkdirSync(dir+'/.zan/local-agent',{recursive:true});
  const extra=dir+'/.agents/skills/performance-engineering';
  fs.mkdirSync(extra,{recursive:true});
  fs.writeFileSync(extra+'/SKILL.md','project-note-81 <b>项目说明</b>');
  const name='检查 <b>报价</b>';
  fs.writeFileSync(library,JSON.stringify([{version:1,name,steps:[{op:'search',query:'needle-52'}]}]));
  const catalogs=[],sent=[];
  const observe=async route=>{
    const {method,params}=route.request().postDataJSON();
    if(method==='dispatchAction' && params.startsWith('local_agent:') && params.includes('"catalog"')){
      const response=await route.fetch();catalogs.push(await response.text());return route.fulfill({response});
    }
    if(method==='dispatchAction' && params.startsWith('send_task_message:')){
      sent.push(JSON.parse(params.slice('send_task_message:'.length)));
      if(sent.length>1)return route.fulfill({json:{ok:true}});
    }
    return route.continue();
  };
  await page.route('**/api/rpc',observe);
  await draft.fill('保留输入');await draft.press('Control+/');
  await item('性能优化').waitFor();
  assert.equal(catalogs.length,1);assert.doesNotMatch(catalogs[0],/needle-52|usage.jsonl|SKILL.md|project-note-81/);
  await search.fill('性能');await search.press('ArrowDown');
  const dashboard=page.waitForResponse(r=>r.request().postData()?.includes('getDashboardState'));
  await page.evaluate(()=>document.getElementById('btnRefresh').click());await dashboard;await wait(100);
  assert.equal(catalogs.length,1);assert.equal(await search.inputValue(),'性能');
  assert.ok(await search.evaluate(e=>document.activeElement===e));
  assert.equal(await draft.inputValue(),'保留输入');
  await search.press('Escape');assert.ok(await draft.evaluate(e=>e===document.activeElement));
  await draft.press('Home');await page.keyboard.type('/pla');await draft.press('Tab');
  assert.equal(await draft.inputValue(),'/plan 保留输入');assert.equal(sent.length,0);
  await draft.fill('/debug');await draft.press('Enter');assert.equal(await draft.inputValue(),'/debug ');
  await draft.fill('/reset');assert.ok(!await page.isVisible('#slashPopup'));
  await draft.fill('/不存在');await draft.press('Enter');assert.equal(sent.length,0);await draft.press('Escape');
  await draft.fill('  评估报价  ');
  await draft.evaluate(e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})));
  await page.click('#btnComposerMenu');await page.click('#composerGroups [data-group="工作流"]');
  await item(name).waitFor();assert.equal(await page.locator('#slashList b').count(),0);
  await item(name).click();await page.locator('#laNotice').filter({hasText:'核对步骤'}).waitFor();
  assert.equal(await page.inputValue('#laName'),name);assert.match(await page.innerText('#laProgress'),/^0 \/ 1/);
  await page.fill('#laName','未保存');await page.click('#laClose');
  await page.click('#btnComposerMenu');page.once('dialog',d=>d.dismiss());await item(name).click();
  await page.locator('#laClose:enabled').waitFor();assert.equal(await page.inputValue('#laName'),'未保存');
  await page.click('#laClose');assert.equal(sent.length,0);
  await page.click('#btnComposerMenu');await item('请求上下文').click();await page.locator('#laContexts:visible').waitFor();await page.click('#laClose');
  await page.click('#btnComposerMenu');await page.click('#composerGroups [data-group="技能"]');
  await item('performance-engineering').waitFor();
  assert.ok(await page.locator('#slashPopup').evaluate(el=>{const b=el.getBoundingClientRect();return b.top>=0 && b.right<=innerWidth && b.bottom<=innerHeight}));
  await search.fill('性能');await search.press('Enter');
  assert.equal(await draft.inputValue(),'  评估报价  ');assert.match(await page.innerText('#skillChoiceText'),/性能优化/);
  await page.click('#skillChoiceText');
  await page.locator('#skillPreviewText').filter({hasText:'project-note-81'}).waitFor();
  assert.match(await page.innerText('#skillPreviewText'),/\[SDK performance-engineering\]/);
  assert.equal(await page.locator('#skillPreviewText b').count(),0);assert.equal(sent.length,0);
  await page.keyboard.press('Escape');await page.locator('#skillPreview').waitFor({state:'hidden'});
  assert.equal(await page.textContent('#skillPreviewText'),'');
  await page.click('#btnSendTaskMsg');
  await page.waitForFunction(()=>document.querySelector('#taskMessageInput').value==='  评估报价  ' && !document.querySelector('#btnSendTaskMsg').disabled);
  assert.ok(await page.isVisible('#skillChoice'));assert.equal(sent[0].skillId,'performance-engineering');
  await page.click('#btnSendTaskMsg');await page.locator('#skillChoice').waitFor({state:'hidden'});
  assert.equal(sent.length,2);assert.equal(sent[1].skillId,sent[0].skillId);
  const savedLibrary=fs.readFileSync(library);
  fs.writeFileSync(library,'{}');
  await page.click('#btnComposerMenu');await item('zan-debugging').waitFor();
  assert.match(await page.innerText('#composerHint'),/工作流库读取失败/);
  await search.press('Escape');fs.writeFileSync(library,savedLibrary);
  await page.click('#btnComposerMenu');await item(name).waitFor();await search.press('Escape');
  await page.click('#btnComposerMenu');await item('附加文件').waitFor();
  const chooser=page.waitForEvent('filechooser');await item('附加文件').click();await (await chooser).setFiles([]);
  assert.equal(sent.length,2);
  await draft.fill('/zan-debugging');await item('zan-debugging').waitFor();await draft.press('Enter');
  assert.equal(await draft.inputValue(),'');await page.click('#removeSkill');
  assert.ok(!await page.isVisible('#skillChoice'));
  await draft.fill('/zan-debugging');await item('zan-debugging').waitFor();await draft.press('Enter');
  assert.ok(await page.isVisible('#skillChoice'));await page.unroute('**/api/rpc',observe);
  console.log('PASS composer directory, keyboard/IME, focus during refresh, preview, skill failure and retry');
}
async function checkWorkerImpact(page,dir) {
  const test='tests/InvoiceTests.zan';
  const source='// zan-test-source: src/Invoice.zan\n// zan-accept: T-01 3 件应返回 36\nusing System; class InvoiceTests { public static void Main() { Invoice bill = new Invoice(); if (bill.Price(3) != 36) Environment.Exit(1); } }';
  let turns=0, release, error;
  const pending=new Promise(resolve=>release=resolve);
  const server=require('node:http').createServer(async(req,res)=>{
    try {
      const chunks=[];
      for await (const data of req) chunks.push(data);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      const prompt=JSON.stringify(body.messages);
      assert.match(prompt,/校验计价/);
      if(body.tools&&!turns){assert.match(prompt,/zan-accept: T-01 后接一个空格/);assert.match(prompt,/zan-check: T-01 短名 单行需求原文/);}
      if(!body.tools)assert.doesNotMatch(prompt,/仅对本次实际断言的需求|每个短名在当前文件与任务内唯一|必须执行读取并断言行为/);
      let delta;
      if (!body.tools) {
        assert.match(prompt,/直接链接于 tests\/InvoiceTests.zan/);
        delta={content:'{"verdict":"APPROVE","issues":[]}'};
      } else if (++turns===1) {
        assert.match(prompt,/只允许且必须改动 · 按路径分类/);
        const patches=[{path:'src/Invoice.zan',search:'return unitsx + 1;',replace:'return units * 12;'}, {path:test,replace:source}];
        delta={tool_calls:[{index:0,id:'batch',type:'function',function:{name:'batch_patch',arguments:JSON.stringify({patches})}}]};
      } else {
        assert.equal(turns,2,prompt.slice(-460));
        assert.match(prompt,/有效改动 2\/2/);
        await pending;
        delta={content:'done'};
      }
      const event={choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
      res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
    } catch(e) {error??=e;res.writeHead(400);res.end('fixture mismatch');}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(Number(process.argv[4]),'127.0.0.1',resolve));
  const state=()=>page.evaluate(()=>zan.invoke('getDashboardState',{}));
  try {
    await page.click('#tabNavTasks');
    await page.locator('.task-card-title').filter({hasText:'校验计价'}).click();
    const brief=page.locator('#taskRequirements');
    await brief.locator('summary').click();
    await brief.filter({hasText:'3 件应返回 36'}).waitFor();
    await page.evaluate(()=>zan.invoke('dispatchAction','tick_worker_pool:'));
    await brief.filter({hasText:'草稿已改 2/2'}).waitFor({timeout:22000});
    assert.equal(await brief.locator('button').count(),0);
    await page.locator('.task-phase').filter({hasText:'已改 2/2'}).waitFor();
    assert.match(await page.innerText('#taskTracking > summary'),/0\/1 完成.*1 执行中/);
    const md=dir+'/TASKS.md', next=fs.readFileSync(md,'utf8').replace('3 件应返回 36','3 件应返回 42')+'保留人工说明\n';
    fs.writeFileSync(dir+'/Pricing.md','# 历史定价\n\n对应 T-01 的计价公式');
    const guide='见 `src/Invoice.zan`\r\n\r\n```zan-task T-01\r\n[可保留历史] 计价\r\n3 件应返回 36\r\n```\r\n\r\n手写说明';
    fs.writeFileSync(dir+'/Guide.markdown',guide);
    fs.writeFileSync(dir+'/Ignore.md','T-010 和 old/src/Invoice.zan 和 `src/Invoice.zan old.txt`');
    assert.match(fs.readFileSync(dir+'/src/Invoice.zan','utf8'),/unitsx/);
    assert.ok(!fs.existsSync(dir+'/'+test));
    release();
    await brief.filter({hasText:'已写入 2/2'}).waitFor({timeout:45000});
    assert.match(await brief.innerText(),/测试运行通过/);
    assert.equal(fs.readFileSync(dir+'/'+test,'utf8'),source);
    await brief.locator('li').first().getByRole('button',{name:test}).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f,test);
    assert.equal(turns,2);
    const completed=await state();
    assert.equal(completed.activeTask.evidenceKind,'suite');
    assert.deepEqual(completed.activeTask.evidenceFiles.sort(),['src/Invoice.zan',test]);
    assert.match(fs.readFileSync(md,'utf8'),/\[x\] T-01/);
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('using System;', 'using System; using System.Threading;')
        .replace('Environment.Exit(1);','{ Thread.Sleep(2500); Environment.Exit(2); }').replace('!= 36','!= 37'));
    });
    assert.equal((await state()).activeTask.review,'');
    await page.evaluate(()=>ZanEditor.saveActiveFile());
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await page.locator('#taskTracking > summary').filter({hasText:'1 待复核'}).waitFor({timeout:8000});
    await page.locator('#taskTracking > summary').click();
    await page.locator('#taskReviewList').filter({hasText:'测试文件内容已变化'}).waitFor();
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    const criteria=page.locator('#taskAcceptance');
    await criteria.locator(':scope > summary').click();
    await criteria.filter({hasText:'1/1 有标记'}).waitFor();
    assert.equal(await criteria.getByText('复制测试标记').getAttribute('title'),'// zan-accept: T-01 3 件应返回 36');
    const matrix=criteria.locator('.task-connections');
    await matrix.locator('summary').click();
    await matrix.getByText('声明源码 · '+test+':1').click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===1,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    console.log('PASS cross-layer review jumps to exact declaration without assuming a successful run');
    await criteria.getByText('查看断言位置 · 1 份测试').click();
    await criteria.getByText('第 3 行',{exact:true}).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===3,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await criteria.getByText(test+':2').click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===2,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    const checks=page.locator('#taskReviewList');
    const rerun=checks.getByRole('button',{name:'运行关联测试 (1)'});
    const waitReview=version=>page.waitForFunction(async v=>(await zan.invoke('getDashboardState',{})).activeTask.reviewVersion===v,version,{timeout:8000});
    assert.deepEqual((await state()).activeTask.testEntries,[test]);
    await rerun.click();
    await checks.getByText('停止复测').waitFor();
    await page.fill('#taskMessageInput','复测期间保留这句话');
    await page.click('#btnSendTaskMsg');
    assert.equal(await page.inputValue('#taskMessageInput'),'复测期间保留这句话');
    const conflicts=await page.evaluate(()=>Promise.all([
      zan.invoke('dispatchAction','get_diff:'),zan.invoke('dispatchAction','zan_test:'),
      zan.invoke('wb_run_start',{}),zan.invoke('wb_dap_start',{}),zan.invoke('wb_build_check_start',{})
    ]));
    assert.ok(conflicts.every(item=>item.busy&&item.error.includes('复测')));
    await checks.getByText('停止复测').click();
    await checks.getByText('复测已停止').waitFor();
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    assert.equal(await page.inputValue('#taskMessageInput'),'复测期间保留这句话');
    console.log('PASS cancellation from desktop, competing operations return busy, draft survives');
    await rerun.click();
    await checks.filter({hasText:'ExitCode: 2'}).waitFor({timeout:42000});
    assert.equal(await checks.getByText('仍有效，保留完成').count(),0);
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    await checks.getByText('打开失败测试 · '+test).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f,test);
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('!= 37','!= 36'));
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await rerun.click();
    await page.getByText('请先保存或处理关联文件的外部修改',{exact:true}).first().waitFor();
    assert.equal((await state()).taskRecheck.state,'failed');
    assert.match(fs.readFileSync(dir+'/'+test,'utf8'),/!= 37/);
    await page.evaluate(()=>ZanEditor.saveActiveFile());
    await waitReview(2);
    await checks.getByText('打开失败测试 · '+test).waitFor({state:'detached'});
    await rerun.click();
    await checks.filter({hasText:'关联测试通过 1/1'}).waitFor({timeout:42000});
    assert.match(await checks.innerText(),/需求标记 1\/1/);
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    await checks.getByText('已核对需求，确认复测结果').click();
    await page.locator('#taskEvidence').filter({hasText:'关联复测通过 1'}).waitFor();
    assert.equal((await state()).activeTask.evidenceKind,'targeted');
    assert.match(fs.readFileSync(md,'utf8'),/\[x\] T-01/);
    assert.match(fs.readFileSync(dir+'/.zan/tasks.wal','utf8'),/targeted:/);
    assert.equal(turns,2);
    console.log('PASS exact local recheck, failed test navigation, dirty buffer protection, explicit confirmation and WAL');
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('Exit(2)','Exit(3)'));
      return ZanEditor.saveActiveFile();
    });
    await waitReview(4);
    await page.getByText('仍有效，保留完成',{exact:true}).click();
    await page.locator('#taskEvidence').filter({hasText:'人工保留 1'}).waitFor();
    assert.equal((await state()).activeTask.evidenceKind,'manual');
    await page.locator('#taskEvidence summary').click();
    await page.locator('#taskEvidence').getByRole('button',{name:'src/Invoice.zan'}).click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Invoice.zan');
    console.log('PASS draft isolation, saving test invalidates delivery, human retention and navigation');
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    const delivery=dir+'/src/Invoice.zan', old=fs.statSync(delivery);
    const modified=fs.readFileSync(delivery,'utf8').replace('units * 12','units * 14');
    assert.match(modified,/units \* 14/);
    fs.writeFileSync(delivery,modified);
    fs.utimesSync(delivery,old.atime,old.mtime);
    await page.locator('#taskReviewList').filter({hasText:'交付文件内容已变化'}).waitFor({timeout:23000});
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    assert.equal((await state()).activeTask.reviewVersion,6);
    assert.equal(turns,2);
    console.log('PASS same-size external edit with original timestamp invalidates human retention during idle polling');
    fs.writeFileSync(md,next);
    assert.equal(fs.readFileSync(md,'utf8'),next);
    await page.locator('#taskTracking > summary').filter({hasText:'待同步'}).waitFor();
    await page.fill('#taskMessageInput','保留输入，稍后继续');
    await page.click('#btnSyncTasksMd');
    const preview=page.locator('#taskSyncPreview');
    await preview.filter({hasText:'3 件应返回 42'}).waitFor();
    assert.match(await preview.innerText(),/3 件应返回 36/);
    const regression=preview.locator('.task-regression');
    assert.match(await regression.innerText(),/1 个入口 · 1 个优先 · 1 条无匹配/);
    assert.equal(await regression.locator('button').count(),0);
    await regression.locator('summary').click();
    await regression.getByText(test,{exact:true}).waitFor();
    assert.match(await regression.innerText(),/新增 1 条，移除 1 条/);
    assert.match(await regression.innerText(),/旧标记不匹配.*3 件应返回 36/);
    assert.equal(await regression.locator('li').innerText(),'3 件应返回 42');
    await regression.getByText(test,{exact:true}).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    assert.equal(await regression.evaluate(el=>el.open),true);
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    assert.equal(fs.readFileSync(md,'utf8'),next);
    assert.equal((await state()).activeTask.reviewVersion,6);
    assert.equal(turns,2);
    console.log('PASS read-only regression preview, old and new criteria, exact entry jump and draft retention');
    const docs=page.locator('#taskDocuments');
    await docs.filter({hasText:'2 份文档提及'}).waitFor();
    assert.doesNotMatch(await docs.innerText(),/Ignore/);
    await preview.getByText('应用并保留进度').click();
    const review=page.locator('#taskReviewList');
    await review.filter({hasText:'需求变更'}).waitFor();
    assert.match(await page.innerText('#taskTracking > summary'),/0\/1 完成.*1 待复核/);
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\].*校验计价[\s\S]*保留人工说明/);
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    const snapshot=await state();
    assert.equal(snapshot.activeTask.review,'需求变更');
    const denied=await page.evaluate(data=>zan.invoke('dispatchAction','sync_tasks_md:'+JSON.stringify({mode:'confirm',project:'wrong',root:data.activeProjectRoot,id:1,version:1})),snapshot);
    assert.equal(denied.ok,false);
    await criteria.filter({hasText:'0/1 有标记 · 1 处不匹配'}).waitFor();
    assert.match(await criteria.innerText(),/原需求不匹配 · 3 件应返回 36/);
    assert.match(await criteria.locator('li').innerText(),/3 件应返回 42/);
    assert.equal(await criteria.getByText('复制测试标记').getAttribute('title'),'// zan-accept: T-01 3 件应返回 42');
    await docs.filter({hasText:'1 份待更新'}).waitFor();
    console.log('PASS task acceptance marker jumps to the exact line, edited requirement detaches the old marker and flags the linked document');
    await docs.getByText(/Pricing.md:3/).click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='Pricing.md'&&monaco.editor.getEditors()[0].getPosition().lineNumber===3);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    const update=docs.getByText('预览更新 T-01 需求段');
    await update.waitFor();
    fs.writeFileSync(dir+'/Guide.markdown',guide+'!');
    await update.click();
    await page.getByText('文档已变化，请刷新关联文档',{exact:true}).first().waitFor();
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'Pricing.md');
    await page.click('#findTaskDocuments');
    await update.waitFor();
    let diff='';
    page.once('dialog',async d=>{diff=d.message();await d.accept()});
    await update.click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='Guide.markdown'&&ZanEditor.isFileDirty('Guide.markdown'));
    assert.match(diff,/3 件应返回 36[\s\S]*3 件应返回 42/);
    const expected=guide.replace('[可保留历史] 计价','[src+tests] 校验计价').replace('3 件应返回 36','3 件应返回 42')+'!';
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().content),expected);
    assert.equal(fs.readFileSync(dir+'/Guide.markdown','utf8'),guide+'!');
    await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().undo());
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().content),guide+'!');
    await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().redo());
    await page.evaluate(()=>ZanEditor.saveActiveFile());
    assert.equal(fs.readFileSync(dir+'/Guide.markdown','utf8'),expected);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await page.click('#findTaskDocuments');
    await docs.getByText('T-01 需求段一致').waitFor();
    await docs.filter({hasText:'1 份一致，0 份待更新'}).waitFor();
    await review.getByText(test,{exact:true}).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f,test);
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('Exit(3)','Exit(2)').replace('应返回 36','应返回 42')+'\n// 仅调整标记');
      return ZanEditor.saveActiveFile();
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await criteria.filter({hasText:'测试代码未变化'}).waitFor();
    assert.match(await criteria.innerText(),/1\/1 有标记 · 1 份测试需核对/);
    await rerun.click();
    await review.filter({hasText:'测试代码未变化'}).waitFor();
    assert.equal(await review.getByText('已核对需求，确认复测结果').count(),0);
    let caution='';
    page.once('dialog',async d=>{caution=d.message();await d.dismiss()});
    await review.getByText('核对断言后人工保留').click();
    assert.match(caution,/人工保留/);
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    await review.getByText('打开失败测试 · '+test).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===2,test);
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('if (bill.Price', 'Console.WriteLine(42);\nif (bill.Price'));
      return ZanEditor.saveActiveFile();
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await criteria.filter({hasText:'断言条件未变化'}).waitFor();
    await criteria.getByText(test+':4').click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===4,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await rerun.click();
    await review.filter({hasText:'断言条件未变化'}).waitFor();
    assert.equal(await review.getByText('已核对需求，确认复测结果').count(),0);
    assert.equal((await state()).taskRecheck.failureLine,4);
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    await review.getByText('打开失败测试 · '+test).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===4,test);
    console.log('PASS unrelated logging change caught, warning and recheck both jump to unchanged condition');
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('// zan-accept: T-01 3 件应返回 42\n',''));
      return ZanEditor.saveActiveFile();
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await criteria.filter({hasText:'需求标记已全部移除'}).waitFor();
    await criteria.getByText(test+':1').click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===1,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    console.log('PASS rewritten and missing markers, manual review cancellation, preserved drafts and exact navigation');
    await criteria.getByLabel('复制格式').selectOption('+');
    const marker=await criteria.getByText('复制断言标记').getAttribute('title');
    assert.equal(marker,'// zan-check: T-01 check1 3 件应返回 42');
    await page.evaluate(mark=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('if (bill.Price',mark+'\nif (bill.Price'));
      return ZanEditor.saveActiveFile();
    },marker);
    const target=criteria.getByText('check1 · '+test+':4');
    await target.waitFor();
    await target.click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===4,test);
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    console.log('PASS inline marker choice and direct jump from criterion to bound assertion');
    await criteria.filter({hasText:'1 条标记断言尚未确认执行'}).waitFor();
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('!= 36','!= 42').replace('// zan-check:', 'if (bill.Price(3) == 42) return;\n// zan-check:'));
      return ZanEditor.saveActiveFile();
    });
    await criteria.getByText('check1 · '+test+':5').waitFor();
    await rerun.click();
    await review.filter({hasText:'未确认执行 zan-check「check1」'}).waitFor({timeout:42000});
    assert.equal(await review.getByText('已核对需求，确认复测结果').count(),0);
    assert.equal(await review.getByText('核对断言后人工保留').count(),0);
    await review.getByText('打开失败测试 · '+test).click();
    await page.waitForFunction(f=>ZanEditor.getActiveFile()?.path===f&&monaco.editor.getEditors()[0].getPosition().lineNumber===5,test);
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('if (bill.Price(3) == 42) return;\n',''));
      return ZanEditor.saveActiveFile();
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await criteria.getByText('check1 · '+test+':4').waitFor();
    await rerun.click();
    await review.filter({hasText:'已执行 1 条标记断言'}).waitFor({timeout:42000});
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    assert.match(fs.readFileSync(md,'utf8'),/\[\?\] T-01/);
    console.log('PASS skipped assertion blocks confirmation, jumps to original line, repaired test runs and awaits explicit review');
    await review.getByText('重新排队').click();
    await page.locator('.task-card .status-READY').waitFor();
    assert.equal((await state()).activeTask.review,'');
    assert.equal(fs.readFileSync(md,'utf8'),next);
    assert.equal(turns,2);
    await page.click('#openTasksDocument');
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='TASKS.md');
    await page.evaluate(()=>{
      const model=monaco.editor.getEditors()[0].getModel();
      model.setValue(model.getValue().replace('应返回 42','应返回 45'));
    });
    await page.click('#btnModeWorkbench');
    await page.click('#tabNavTasks');
    await page.click('#btnSyncTasksMd');
    await page.getByText('请先保存或处理 TASKS.md 的外部修改',{exact:true}).first().waitFor();
    assert.equal(fs.readFileSync(md,'utf8'),next);
    assert.match(await page.evaluate(()=>ZanEditor.getActiveFile().content),/应返回 45/);
    await page.evaluate(()=>ZanEditor.saveActiveFile());
    await page.click('#btnSyncTasksMd');
    await preview.filter({hasText:'3 件应返回 45'}).waitFor();
    await preview.getByText('取消',{exact:true}).click();
    assert.equal((await state()).activeTask.requirements,'3 件应返回 42');
    assert.match(fs.readFileSync(md,'utf8'),/应返回 45/);
    assert.equal(await page.inputValue('#taskMessageInput'),'保留输入，稍后继续');
    console.log('PASS linked block stale preview, confirm, undo, redo, save and recheck, dirty task document and cancelled sync');
    console.log('PASS desktop external edit after completion, change preview, document navigation, explicit retry and project isolation');
    console.log('PASS desktop worker draft, unchanged disk before commit, verified test links and editor navigation');
  } catch(e) {
    const snapshot=await state();
    console.error({turns,active:snapshot.activeTask,tracking:await page.locator('#taskTracking').textContent(),summary:await page.locator('#taskRequirements').textContent()});
    throw error||e;
  } finally {release();server.close();}
}

async function run(dir) {
  let url;
  for (let i=0;i<100 && !url;i++) {
    await wait(200);
    url=fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  }
  assert.ok(url);
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  try {
    for (let i=0;;i++) {
      try { await page.request.get(url,{timeout:2500}); break; }
      catch (e) { if(i===20) throw e; await wait(250); }
    }
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.click('#btnModeWorkbench');
    if (process.argv[3]==='impact') { await checkWorkerImpact(page,dir); assert.deepEqual(errors,[]); return; }
    if (process.argv[3]==='markdown') { await checkMarkdown(page,dir); assert.deepEqual(errors,[]); return; }
    if (process.argv[3]==='solution') { await checkSolution(page,dir); assert.deepEqual(errors,[]); return; }
    const noPlan=()=>{
      for(const name of ['TASKS.md','.zan/tasks.wal']) assert.equal(fs.existsSync(dir+'/'+name),false,name);
    };
    noPlan();
    await page.click('#tabNavTasks');
    await page.locator('#taskListContainer').filter({hasText:'暂无任务'}).waitFor();
    await page.click('#btnModeTopology');
    await page.locator('#topoStageTitle').filter({hasText:'暂无任务'}).waitFor();
    assert.equal(await page.innerText('#topoMetricTotalTasks'),'0');
    assert.equal(await page.evaluate(()=>window.topoGraphState.nodes.length),0);
    await page.click('#btnModeWorkbench');
    noPlan();
    console.log('PASS opening an existing project and task board creates no implicit tasks or task files');
    await page.click('#tabNavSessions');
    await page.waitForFunction(()=>document.querySelector('#historyUsage').textContent.includes('4 MiB'));
    const wal=()=>fs.readFileSync(dir+'/.zan/sessions.wal','utf8');
    const first=wal();
    const selected=await page.locator('.session-card.active').getAttribute('data-session-id');
    const legacy=dir+'/.zan/sessions/sess_2_52.jsonl';
    const original=fs.readFileSync(legacy,'utf8');
    await checkComposerMenu(page,dir);
    await page.click('.session-card[data-session-id="sess_2_52"]');
    await page.locator('#skillChoice').waitFor({state:'hidden'});
    await page.locator('.user-bubble').filter({hasText:'历史需求'}).waitFor();
    const restored=await page.innerText('#contextMessagesList');
    assert.match(restored,/老版本的回复/);
    assert.equal(await page.getByRole('button',{name:'引用原话'}).count(),0);
    assert.doesNotMatch(restored,/old-attachment-only|old-confirm|old-action/);
    await page.click(`.session-card[data-session-id="${selected}"]`);
    await page.locator('.user-bubble').waitFor({state:'detached'});
    assert.equal(fs.readFileSync(legacy,'utf8'),original);
    await page.click('#btnTemporary');
    await page.locator('#chatStorageNotice').waitFor({state:'visible'});
    await page.fill('#taskMessageInput','临时需求 52');
    await page.click('#btnSendTaskMsg');
    await page.locator('.user-bubble').filter({hasText:'临时需求 52'}).waitFor();
    assert.equal(wal().trimEnd(),first.replaceAll('\r','').trimEnd());
    await page.click(`.session-card[data-session-id="${selected}"]`);
    await page.locator('#chatStorageNotice').waitFor({state:'hidden'});
    await page.fill('#taskMessageInput','金额保留两位小数');
    await page.click('#btnSendTaskMsg');
    await page.locator('.user-bubble').filter({hasText:'金额保留两位小数'}).waitFor();
    const file=dir+'/.zan/sessions/'+selected+'.jsonl';
    const saved=fs.readFileSync(file,'utf8');
    assert.match(saved,/金额保留两位小数/);
    assert.doesNotMatch(saved,/临时需求 52/);
    await page.click('#btnForget');
    await page.getByRole('button',{name:'引用原话'}).click();
    assert.equal(await page.innerText('#historyQuoteText'),'金额保留两位小数');
    assert.equal(fs.readFileSync(file,'utf8'),saved);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/history.png'});
    await page.click('#cancelQuote');
    page.once('dialog',d=>d.dismiss());
    await page.click('#btnClearHistory');
    assert.ok(fs.existsSync(file));
    page.once('dialog',d=>d.accept());
    await page.click('#btnClearHistory');
    await page.locator('.user-bubble').waitFor({state:'detached'});
    assert.ok(!fs.existsSync(file));
    assert.doesNotMatch(wal(),/金额保留两位小数/);
    assert.equal(fs.readFileSync(legacy,'utf8'),original);
    console.log('PASS temporary chat, forget, review and cancel excerpt, confirmed history cleanup');
    await page.click('#tabNavTasks');
    assert.ok(await page.isChecked('#workerAuto'));
    await page.locator('#workerResources').filter({hasText:/内存 \d+%.*可用/}).waitFor();
    await page.click('#workerCommands summary');
    assert.match(await page.innerText('#workerCommandTotals'), /失败 \d+ · 超时 \d+ · 取消 \d+.*\n并发峰值 \d+.*\n已读取输出/);
    if (process.env.SHOT_DIR) await page.locator('#workerAuto').locator('../..').screenshot({path:process.env.SHOT_DIR+'/budget.png'});
    await page.uncheck('#workerAuto');
    await page.locator('#workerActivity').filter({hasText:'手动'}).waitFor();
    await page.selectOption('#workerCount','1');
    await page.waitForFunction(()=>!document.querySelector('#workerCount').disabled);
    assert.equal(await page.inputValue('#workerCount'),'1');
    await page.check('#workerAuto');
    await page.waitForFunction(()=>!document.querySelector('#workerAuto').disabled && !document.querySelector('#workerActivity').textContent.includes('手动'));
    assert.match(await page.innerText('#workerActivity'),/下批最多 1 个/);
    noPlan();
    for(const title of ['确定计价规则','确定验收标准']){
      await page.click('#btnOpenNewTaskModal');
      await page.fill('#reqGoal',title);
      await page.click('#btnSubmitNewTask');
      await page.locator('.task-card-title').filter({hasText:title}).waitFor();
    }
    await page.click('#btnModeTopology');
    await page.waitForFunction(()=>window.topoGraphState.nodes.length===2);
    assert.equal(await page.innerText('#topoMetricTotalTasks'),'2');
    const beforePlan=fs.readFileSync(dir+'/TASKS.md','utf8');
    await page.click('#btnAiPlanDag');
    await page.fill('#taskPlanGoal','检查计价规则');
    await page.click('#taskPlanGenerate');
    await page.locator('#taskPlanNotice').filter({hasText:'请先配置模型'}).waitFor();
    assert.equal(await page.inputValue('#taskPlanGoal'),'检查计价规则');
    assert.equal(await page.isVisible('#taskPlanApply'),false);
    await page.keyboard.press('Escape');
    await page.click('#btnModeWorkbench');
    const simulatedPlan=async route=>{
      const {method,params}=route.request().postDataJSON();
      if(method==='dispatchAction' && params.startsWith('preview_project_dag:'))
        return route.fulfill({json:{ok:true,previous:2,token:'preview-only',rows:[
          {id:3,priority:0,title:'<b>新计价</b>',deps:'',writeFiles:'src/App.zan',requirements:'检查计价规则\n【验收标准】\n计算 42'}]}});
      return route.continue();
    };
    await page.route('**/api/rpc',simulatedPlan);
    for(const command of ['/plan','/spec']) {
      const draft=command+' 检查计价规则';
      await page.fill('#taskMessageInput',draft);
      await page.click('#btnSendTaskMsg');
      await page.locator('#taskPlanNotice').filter({hasText:'替换原有 2 项任务和进度'}).waitFor();
      assert.match(await page.innerText('#taskPlanRows'),/<b>新计价<\/b>[\s\S]*计算 42/);
      assert.equal(await page.innerText('#taskPlanApply'),'确认替换清单和进度');
      await page.fill('#taskPlanGoal','需求已修改');
      assert.equal(await page.isVisible('#taskPlanApply'),false);
      await page.click('#taskPlanClose');
      assert.equal(await page.inputValue('#taskMessageInput'),draft);
      assert.equal(fs.readFileSync(dir+'/TASKS.md','utf8'),beforePlan);
    }
    await page.unroute('**/api/rpc',simulatedPlan);
    await page.fill('#taskMessageInput','');
    console.log('PASS offline planner, simulated slash preview, edited goal invalidation, cancelled replacement preserves draft and tasks');
    await page.click('#btnOpenNewTaskModal');
    await page.fill('#reqGoal','联动计价');
    await page.fill('#reqFeatures','订单 | 数量\n计算折扣');
    await page.fill('#reqAcceptance','bin/price.exe 打印 42');
    await page.check('#taskCombined');
    await page.fill('#taskWriteFiles','src/Price.zan，tests/PriceTests.zan');
    await page.selectOption('#newTaskPri','0');
    await page.fill('#newTaskDeps','T-01，2');
    await page.click('#btnAiPlanSteps');
    await page.waitForFunction(()=>!document.querySelector('#btnAiPlanSteps').disabled);
    assert.equal(await page.inputValue('#newTaskProbe'),'');
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/wizard.png'});
    await page.click('#btnSubmitNewTask');
    await page.locator('#modalNewTask').waitFor({state:'hidden'});
    const md=fs.readFileSync(dir+'/TASKS.md','utf8');
    assert.match(md,/\[src\+tests\] 联动计价 \(P0\) \(deps: 1,2\) \(probe: zanc src --check-only/);
    assert.ok(md.includes('  @writes src/Price.zan,tests/PriceTests.zan'));
    assert.ok(md.includes('  > 订单 | 数量\n  > 计算折扣'));
    assert.ok(md.includes('  > bin/price.exe 打印 42'));
    await page.fill('#taskSearchInput','计算折扣');
    await page.locator('.task-card-title').filter({hasText:'联动计价'}).click();
    await page.click('#taskRequirements summary');
    assert.match(await page.innerText('#taskRequirements div'),/bin\/price.exe 打印 42/);
    assert.match(await page.innerText('#taskRequirements div'),/src\/Price.zan\ntests\/PriceTests.zan/);
    await page.click('#btnOpenNewTaskModal');
    assert.ok(!await page.isChecked('#taskCombined'));
    assert.equal(await page.inputValue('#taskWriteFiles'),'');
    assert.equal(await page.inputValue('#reqFeatures'),'');
    assert.equal(await page.inputValue('#newTaskDeps'),'');
    await page.fill('#reqGoal','单独验证');
    await page.fill('#newTaskProbe','zanc src --check-only --auto-stdlib');
    await page.click('#btnSubmitNewTask');
    await page.locator('#modalNewTask').waitFor({state:'hidden'});
    assert.match(fs.readFileSync(dir+'/TASKS.md','utf8'),/单独验证 .*\(probe: zanc src --check-only --auto-stdlib\)/);
    // A previously cancelled wizard must not leak its command or task scope into the new draft.
    await page.click('#btnOpenNewTaskModal');
    await page.fill('#reqGoal','已有草稿');
    await page.fill('#newTaskProbe','unrelated');
    await page.click('#btnCancelNewTask');
    await page.click('#btnModeEditor');
    await page.evaluate(()=>ZanEditor.openFile('src/Invoice.zan',2,17));
    await page.waitForFunction(()=>ZanRelations.at({path:'src/Invoice.zan',line:2,column:17})?.incoming?.length);
    await page.click('[data-dtab="changes"]');
    await page.click('#changeImpact');
    const list=page.locator('#changeRows');
    await list.locator('[data-path="src/App.zan"]').waitFor();
    const rejected=await page.evaluate(async()=>{
      const cmd='create_task:'+JSON.stringify({title:'跨工程清单',writeFiles:'src/Invoice.zan',expectedRoot:'D:/DifferentWorkspace'});
      const response=await fetch('api/rpc',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({method:'dispatchAction',params:cmd})});
      const result=await response.json();
      return typeof result==='string'?JSON.parse(result):result;
    });
    assert.equal(rejected.ok,false);
    assert.match(rejected.error,/工程已切换/);
    assert.doesNotMatch(fs.readFileSync(dir+'/TASKS.md','utf8'),/跨工程清单/);
    await page.fill('#changeGoal','修复发票金额计算');
    await list.locator('[data-path="src/Invoice.zan"] [data-act=write]').check();
    await page.click('#changeTask');
    assert.equal(await page.inputValue('#newTaskProbe'),'');
    assert.equal(await page.inputValue('#reqGoal'),'修复发票金额计算');
    assert.equal(await page.inputValue('#taskWriteFiles'),'src/Invoice.zan');
    assert.match(await page.inputValue('#reqFeatures'),/参考 src\/Checkout.zan · 4:.*调用 Invoice.Price/);
    assert.match(await page.inputValue('#reqFeatures'),/上游 2 层/);
    await page.click('#btnCancelNewTask');
    await page.click('#changeTask');
    await page.click('#btnSubmitNewTask');
    await page.locator('#modalNewTask').waitFor({state:'hidden'});
    const handoff=fs.readFileSync(dir+'/TASKS.md','utf8').split('修复发票金额计算').at(-1);
    assert.match(handoff,/  @writes src\/Invoice.zan\r?\n/);
    assert.match(handoff,/参考 src\/Checkout.zan/);
    assert.doesNotMatch(handoff,/unrelated|已有草稿/);
    await page.click('#btnModeWorkbench');
    await page.click('#btnOpenNewTaskModal');
    assert.equal(await page.inputValue('#reqGoal'),'已有草稿');
    assert.equal(await page.inputValue('#newTaskProbe'),'unrelated');
    console.log('PASS impact to task wizard, exact write scope, review evidence, draft isolation and ledger');
    await page.click('#btnCancelNewTask');
    await page.click('#btnModeEditor');
    page.once('dialog',d=>d.accept());await page.click('#changeClear');
    await page.click('#btnModeWorkbench');
    await checkImpactLookup(page,dir);
    await checkPlanCommit(page,dir);
    await checkDraftReview(page);
    assert.deepEqual(errors,[]);
    console.log('PASS task wizard persists requirements, isolates commands and resets combined scope');
  } catch (e) {
    console.error(errors,await page.locator('#workbenchToast').textContent({timeout:800}).catch(()=>''));
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/task-error.png'});
    throw e;
  } finally { await browser.close(); }
}
run(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
