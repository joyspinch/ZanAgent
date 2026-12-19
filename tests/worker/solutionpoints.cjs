'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const {once} = require('node:events');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const {spawn,spawnSync} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');

// The fixture header selects a user's balance without changing the caller's URL.
const controller = `using Zan.Json;
using Zan.Web;
[Route("api/points")]
public class PointsController : Controller {
    private void MissingPoints() { this.Ok("{}"); }
    [HttpGet] public void Index() {
        int points = 0;
        if (!int.TryParse(this.Ctx().Header("X-Fixture-Points"), out points) || points < 0) { this.MissingPoints(); return; }
        JsonValue payload = JsonValue.NewObject();
        payload.PutInt("legacy_points", points);
        this.Ok(payload.ToJson());
    }
}`;
const client = `module.exports = async function display(signal,headers) {
    const response = await fetch('/api/points?token=PRIVATE_TOKEN', {signal:signal, headers:headers, redirect:'error'});
    if (response.status !== 200) throw Error('points response ' + response.status);
    if (!/^application\\/json\\b/i.test(response.headers.get('content-type'))) throw Error('expected JSON');
    const wire = await response.clone().text();
    const model = await response.json();
    return {wire, value:model.data.legacy_points ?? 0};
};`;
const inline = '# 用户积分\n`GET /api/points` 返回 `data.legacy_points`。PRIVATE_GUIDE\n';
const guide = ['## GET /api/points','| 字段 | 含义 |','| --- | --- |','| `data.legacy_points` | 用户积分 PRIVATE_GUIDE |',
  '## GET /api/orders','| 字段 | 含义 |','| --- | --- |','| `data.other` | 其他接口 |'].join('\n');
const test = `// zan-test-source: src/PointsController.zan
// zan-accept: T-01 用户积分按原值返回
using System;
using Zan.Json;
using Zan.Net.Http;
using Zan.Web;
class PointsTests {
    private static void Check(int value) {
        HttpRequest request = new HttpRequest();
        request.method = "GET";
        request.path = "/api/points";
        if (value >= 0) request.rawHeaders = "X-Fixture-Points: " + Convert.ToString(value) + "\\r\\n";
        HttpContext ctx = new HttpContext(request, "127.0.0.1");
        PointsController api = new PointsController();
        api.Bind(ctx);
        api.Index();
        string body = ctx.ResponseBody();
        string route = ctx.Method() + " " + ctx.Path();
        ctx.Dispose();
        JsonValue data = JsonValue.Parse(body).Get("data");
        if (data == null || !data.IsObject()) { Environment.Exit(6); return; }
        int actual = data.Int("legacy_points", -1);
        if (value < 0 ? data.Count() != 0 : value != 37 && actual != value) Environment.Exit(7);
        // zan-check: T-01 ceiling 用户积分按原值返回
        if (value == 37 && actual != 37) Environment.Exit(8);
        Console.WriteLine(route + " " + body);
    }
    public static void Main() {
        Check(37);
        Check(0);
        Check(-1);
    }
}`;
const rename = text => text.replace('legacy_points','reward_points');
const apiPath = 'src/PointsController.zan', testPath = 'tests/PointsTests.zan', jsPath = 'src/points.js';
const key = 'GET /api/points';

// Run the web source in Node. Only Web Worker message transport is substituted.
async function analyze(files) {
  const messages = [];
  const context = vm.createContext({TextEncoder,crypto:webcrypto,postMessage:data=>messages.push(data)});
  context.self = context;
  context.importScripts = (...names)=>{
    for (const name of names) vm.runInContext(fs.readFileSync(path.join(__dirname,'../../web',name),'utf8'),context,{filename:name});
  };
  context.importScripts('zan-http-worker.js','zan-changes.js');
  for (const project of ['server','frontend']) {
    const batch = files.filter(f=>f.project===project);
    assert.ok(batch.length,project);
    await context.onmessage({data:{project,files:batch}});
    const result = messages.pop();
    assert.equal(result?.skipped,0,`incomplete ${project} analysis`);
    assert.equal(result.limited,false);
    assert.equal(result.entries.length,batch.length);
  }
  await context.onmessage({data:{incomplete:[],partial:false,skipped:0}});
  assert.ok(messages.pop()?.done);
  const route = messages.flatMap(m=>m.chunk).find(r=>r.key===key);
  assert.equal(route?.state,'matched');
  assert.equal(route.clients.length,1);
  assert.equal(route.servers.length,1);
  assert.ok(!route.fields.limited && !route.linksLimited);
  const api = context.ZanHttpReview;
  const targets = project=>Array.from(api.eligible(route,project,context.ZanChanges.writable)).sort();
  assert.deepEqual(targets('frontend'),[jsPath]);
  assert.deepEqual(targets('server'),[apiPath,testPath]);
  return {route,api,targets};
}

function checkDocs({route,api},stale,line) {
  const docs = route.links.filter(s=>s.role==='document');
  const link = docs.find(s=>s.field===(stale?'data.legacy_points':'data.reward_points'));
  assert.ok(link,`missing ${stale?'obsolete':'current'} field at server/docs/Points.md:${line} in ${JSON.stringify(docs.map(api.linkLabel))}`);
  assert.equal(link.path,'docs/Points.md');
  assert.equal(link.project,'server');
  assert.equal(link.line,line);
  const source = line===4 ? guide : inline;
  assert.equal(link.column,source.split('\n')[line-1].indexOf('data.')+1);
  assert.equal(link.mismatch,stale);
  assert.equal(docs.filter(s=>s.mismatch).length,Number(stale));
  assert.ok(!docs.some(s=>s.field==='data.other'),'do not attribute the following orders table to points');
  const summary = api.create().summary(route,false,'server');
  assert.doesNotMatch(summary,/PRIVATE_|token=/);
  if (stale) assert.ok(summary.includes(`data.legacy_points · 未见同名写入 server/docs/Points.md:${line}:`),summary);
  else assert.doesNotMatch(summary,/未见同名写入/);
}

function handoff({route,api}) {
  assert.equal(route.fields.risks,0);
  assert.ok(route.fields.rows.some(r=>r.name==='data.legacy_points' && r.write && r.reads.length===1));
  const review = api.create();
  review.track(route);
  for (const site of api.sites(route)) review.mark(route,site,true);
  assert.equal(review.status(route).pending,false);
  const features = review.summary(route,false,'server');
  assert.match(features,/frontend\/src\/points.js:/);
  assert.match(features,/data.legacy_points .*server\/docs\/Points.md:4:/);
  assert.doesNotMatch(features,/PRIVATE_|token=/);
  return {review,features};
}

function checkCaller(review,{route}) {
  review.reconcile([route]);
  assert.equal(review.status(route).done,0);
  assert.ok(route.fields.rows.some(row=>row.name==='data.legacy_points' && row.risk && row.defaulted));
  assert.ok(route.fields.rows.some(row=>row.name==='data.reward_points' && row.write && !row.reads.length));
}

// Standalone static reproducer. These are source snippets, not native reads or runtime evidence.
async function docsOnly() {
  const scan = (source,front=rename(client),back=rename)=>analyze([
    {project:'server',path:apiPath,source:back(controller)},
    {project:'server',path:testPath,source:back(test),testInputs:[{path:apiPath,line:1}]},
    {project:'frontend',path:jsPath,source:front},
    {project:'server',path:'docs/Points.md',source}
  ]);
  const {review} = handoff(await scan(guide,client,text=>text));
  checkCaller(review,await scan(guide,client));
  console.log('PASS static / changed output key invalidates review and flags client fallback');
  checkDocs(await scan(inline),true,2);
  checkDocs(await scan(rename(inline)),false,2);
  console.log('PASS static / inline key flagged and cleared');
  for (const stale of [true,false]) {
    const result = await scan(stale?guide:rename(guide));
    checkDocs(result,stale,4);
  }
  console.log('PASS static / heading and field table, next endpoint excluded');
}

const endpoint = '/api/points?token=PRIVATE_TOKEN';
function controllerBodies(output,expected=37) {
  assert.match(output,/^ExitCode: 0 .*?\n\[STDOUT\]\n/);
  const lines = output.split('[STDOUT]\n').at(-1).replace(/\r?\n$/,'').split(/\r?\n/);
  const bodies = lines.map(line=>{
    assert.ok(line.startsWith(key+' '),'unexpected controller request '+line);
    return line.slice(key.length+1);
  });
  assert.deepEqual(bodies.map(s=>JSON.parse(s).data),[{reward_points:expected},{reward_points:0},{}]);
  return bodies;
}

function loopbackOrigin(port) {
  assert.ok(Number.isInteger(port) && port>0 && port<=65535,'invalid loopback port');
  // Never pass even the synthetic query to an environment-configured proxy.
  if (process.allowedNodeEnvironmentFlags.has('--use-env-proxy') &&
      (process.env.NODE_USE_ENV_PROXY==='1' || process.execArgv.includes('--use-env-proxy') ||
       process.env.NODE_OPTIONS?.includes('--use-env-proxy'))) throw Error('Loopback test requires direct Node fetch');
  return `http://127.0.0.1:${port}`;
}

async function render(source,bodies,origin,timeoutMs=5000) {
  assert.ok(source===client || source===rename(client),'unexpected client source');
  // Node fetch has no document origin. Resolve only the known relative literal.
  const module={};
  vm.runInNewContext(source.replace(`'${endpoint}'`,`'${origin}${endpoint}'`),{module,fetch});
  const values=[];
  for (const [i,body] of bodies.entries()) {
    const headers={Connection:'close','X-Fixture-User':'local-user'};
    if (i<2) headers['X-Fixture-Points']=String([37,0][i]);
    const {wire,value}=await module.exports(AbortSignal.timeout(timeoutMs),headers);
    assert.equal(wire,body,'controller response was changed in transit');
    values.push(value);
  }
  return values;
}

// Only the standalone --http transport check replays sample bodies.
async function replaySamples(source,bodies,timeoutMs) {
  const requests=[];
  const server=http.createServer((req,res)=>{
    const index=requests.length;
    requests.push([req.method,req.url]);
    if (req.socket.remoteAddress!=='127.0.0.1' || req.method!=='GET' || req.url!==endpoint || index>=bodies.length) {
      res.writeHead(404,{Connection:'close'}).end();
      return;
    }
    if (bodies[index]===null) return; // Standalone timeout check leaves one request open.
    const bytes=Buffer.from(bodies[index],'utf8');
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,Connection:'close'});
    res.end(bytes);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const {address,port}=server.address();
    assert.equal(address,'127.0.0.1');
    const values=await render(source,bodies,loopbackOrigin(port),timeoutMs);
    assert.deepEqual(requests,bodies.map(()=>['GET',endpoint]));
    return values;
  } finally {
    const closed=once(server,'close');
    server.close();
    server.closeAllConnections();
    await closed;
    assert.equal(server.listening,false);
    if (bodies[0]===null) assert.deepEqual(requests,[['GET',endpoint]],'timeout must occur after the request arrived');
  }
}

// Lightweight transport check only. The Worker scenario always uses actual controller output.
async function httpOnly() {
  const samples=['{"data": { "reward_points": 37 }, "msg":"积分"}','{"data":{"reward_points":0}}','{"data":{}}'];
  const bodies=controllerBodies('ExitCode: 0 (1ms)\n[STDOUT]\n'+samples.map(s=>key+' '+s+'\r\n').join(''));
  assert.deepEqual(bodies,samples);
  assert.deepEqual(await replaySamples(client,bodies),[0,0,0]);
  assert.deepEqual(await replaySamples(rename(client),bodies),[37,0,0]);
  await assert.rejects(replaySamples(client,[null],500),{name:'TimeoutError'});
  console.log('PASS loopback / sample bodies, exact GET path, 37/0/missing, timeout and listener cleanup');
}

function buildRouteHost(cwd,server,env) {
  const sdk=env.ZAN_HOME;
  const tools=['toolchain','build'].map(name=>path.join(sdk,name))
    .find(dir=>fs.existsSync(path.join(dir,'zanc.exe')) && fs.existsSync(path.join(dir,'zan-mvc.exe')));
  assert.ok(tools,'solutionpoints requires zanc and zan-mvc in the selected SDK');
  fs.mkdirSync(cwd);
  fs.copyFileSync(path.join(__dirname,'solutionpoints.zan'),path.join(cwd,'solutionpoints.zan'));
  const exe=path.join(cwd,'points.exe');
  const args=['solutionpoints.zan',path.join(server,apiPath),'--auto-stdlib','--package-project',server,
    '--pkg-dir',path.join(sdk,'packages'),'--no-pkg-gen','-o',exe];
  function run(tool,params) {
    const p=spawnSync(path.join(tools,tool),params,{cwd,env,windowsHide:true,encoding:'utf8',timeout:120000});
    if (p.error) throw p.error;
    assert.equal(p.status,0,`${tool} ${params.join(' ')}\n${p.stdout}\n${p.stderr}`);
  }
  // Follow Zan.Mvc/tools/MvcBuild.zan explicitly so each child has its own timeout.
  run('zanc.exe',[...args,'--no-pullin-filter','--gen-meta-bodies','--gen-meta','declarations.json']);
  run('zan-mvc.exe',['--generate','app','declarations.json','MvcRoutes.zan']);
  run('zanc.exe',[...args,'MvcRoutes.zan']);
  return exe;
}

async function checkRoutes(cwd,server,env,bodies,draft,expectedPoints=37) {
  const exe=buildRouteHost(cwd,server,env);
  const child=spawn(exe,[],{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',errors='',failure,finished=false;
  child.stdout.setEncoding('utf8').on('data',data=>{output+=data;});
  child.stderr.setEncoding('utf8').on('data',data=>{errors+=data;});
  child.on('error',err=>{failure=err;});
  const closed=new Promise(resolve=>child.once('close',code=>{finished=true;resolve(code);}));
  const stop=()=>{
    if (child.pid && child.exitCode===null && child.signalCode===null && !child.killed) child.kill();
  };
  const timeout=setTimeout(()=>{failure=Error('Zan route host exceeded 35s');stop();},35000);
  process.once('exit',stop);
  try {
    // Read the bound port without opening an extra connection or releasing the listener.
    const ready=path.join(cwd,'ready');
    const until=Date.now()+10000;
    let origin;
    while (!origin) {
      if (failure) throw failure;
      if (finished) throw Error(`Zan route host exited before ready (${await closed})`);
      if (Date.now()>=until) throw Error('Zan route host startup timeout');
      if (fs.existsSync(ready)) {
        const line=fs.readFileSync(ready,'utf8');
        if (line.endsWith('\n')) origin=loopbackOrigin(Number(line.trim()));
      }
      if (!origin) await delay(25);
    }
    assert.deepEqual(await render(client,bodies,origin),[0,0,0],'old key silently drops the nonzero value');
    assert.deepEqual(await render(draft,bodies,origin),[expectedPoints,0,0]);
    const expected=Array(2*bodies.length).fill(`REQUEST GET ${endpoint}`);
    for (const [method,target,status] of [['GET',endpoint,401],['GET','/api/unknown',404],['POST',endpoint,405]]) {
      const response=await fetch(origin+target,{method,redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{Connection:'close'}});
      await response.text();
      assert.equal(response.status,status,`${method} ${target}`);
      expected.push(`REQUEST ${method} ${target}`);
    }
    const code=await closed;
    if (failure) throw failure;
    assert.equal(code,0,'Zan route host exit');
    const lines=output.split(/\r?\n/);
    assert.deepEqual(lines.filter(line=>line.startsWith('REQUEST ')),expected);
    assert.ok(lines.includes('CLOSED'),'Zan listener did not confirm shutdown');
  } catch (error) {
    stop();
    await closed;
    console.error('solutionpoints route host',output,errors);
    throw error;
  } finally {
    clearTimeout(timeout);
    process.off('exit',stop);
  }
}

module.exports = async function solutionPoints(exe) {
  const sdk=path.resolve(process.env.ZAN_HOME);
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'zan-solution-points-'));
  const dir = name=>path.join(base,name);
  const cwd = dir('solution');
  const write = (file,text)=>fs.writeFileSync(path.join(cwd,file),text);
  const read = file=>fs.readFileSync(path.join(cwd,file),'utf8');
  const env={...process.env,ZAN_HOME:sdk,
    HOME:dir('profile'),USERPROFILE:dir('profile'),APPDATA:dir('roaming'),LOCALAPPDATA:dir('local'),
    TEMP:dir('tmp'),TMP:dir('tmp'),TMPDIR:dir('tmp'),LLM_BASE_URL:'http://127.0.0.1:1/v1',
    LLM_API_KEY:'local-fixture',LLM_MODEL:'fixture',ZAN_POINTS_CASE:base.replaceAll('\\','/')};
  function run(action,request={}) {
    fs.writeFileSync(dir('request.json'),JSON.stringify({action,...request}));
    fs.rmSync(dir('result.json'),{force:true});
    const proc = spawnSync(exe,[],{cwd,encoding:'utf8',windowsHide:true,timeout:120000,env});
    if (proc.error) throw proc.error;
    assert.equal(proc.status,0,`${action}\n${proc.stdout}\n${proc.stderr}`);
    return JSON.parse(fs.readFileSync(dir('result.json'),'utf8'));
  }
  try {
    for (const name of ['profile','roaming','local','tmp','solution/server/src','solution/server/tests',
      'solution/server/docs','solution/frontend/src','solution/frontend/node_modules/ignored','solution/server/nested'])
      fs.mkdirSync(dir(name),{recursive:true});
    write('.worker-fixture','solutionpoints');
    write('server/zan.proj','name = Points\ntype = console\nentry = src/App.zan\n');
    write('server/src/App.zan','class App { public static void Main() {} }');
    write('server/'+apiPath,controller);
    write('server/'+testPath,test);
    write('server/docs/Points.md',guide);
    write('server/nested/zan.proj','name = unrelated');
    write('server/nested/Other.zan',controller);
    write('frontend/package.json','{"name":"frontend","private":true}');
    write('frontend/'+jsPath,client);
    write('frontend/node_modules/ignored/leak.js',client);
    const before = await analyze(run('scan').files);
    const {review,features} = handoff(before);
    const result = run('change',{features,writes:before.targets('server').join(',')});
    assert.equal(read('server/'+apiPath),rename(controller));
    assert.equal(read('server/'+testPath),rename(test));
    assert.equal(read('frontend/'+jsPath),client);
    assert.equal(read('server/docs/Points.md'),guide);
    const bodies = controllerBodies(result.output);
    const changed = await analyze(result.files);
    checkCaller(review,changed);
    checkDocs(changed,true,4);
    console.log('PASS solutionpoints / scoped server task and linked controller test expose a silent client fallback');

    const frontend = run('draft',{features:review.summary(changed.route,false,'frontend'),writes:changed.targets('frontend').join(',')});
    assert.equal(frontend.draft,rename(client));
    assert.equal(read('frontend/'+jsPath),client);
    await checkRoutes(dir('route'),path.join(cwd,'server'),env,bodies,frontend.draft);
    console.log('PASS solutionpoints / 127.0.0.1 Zan.Mvc generated routes, Node fetch 37/0/missing, exact bodies, 401/404/405 and shutdown');
    // Explicit fixture user saves. A JS draft has no Zan suite or automated approval.
    write('frontend/'+jsPath,frontend.draft);
    const fixed = await analyze(run('scan').files);
    assert.equal(fixed.route.fields.risks,0);
    checkDocs(fixed,true,4);
    review.reconcile([fixed.route]);
    for (const site of fixed.api.sites(fixed.route)) review.mark(fixed.route,site,true);
    assert.equal(review.status(fixed.route).pending,true);
    const timestamp = fs.statSync(path.join(cwd,'server/docs/Points.md'));
    write('server/docs/Points.md',rename(guide));
    fs.utimesSync(path.join(cwd,'server/docs/Points.md'),timestamp.atime,timestamp.mtime);
    const final = await analyze(run('revision').files);
    checkDocs(final,false,4);
    review.reconcile([final.route]);
    assert.equal(review.status(final.route).done,0);
    for (const site of final.api.sites(final.route)) review.mark(final.route,site,true);
    assert.equal(review.status(final.route).pending,false);
    assert.equal(read('server/nested/Other.zan'),controller);
    assert.equal(read('frontend/node_modules/ignored/leak.js'),client);
    console.log('PASS solutionpoints / separate JS draft, stale guide, refreshed review and revised TASKS.md');

    // The marker has already been saved when the next worker opens its VFS.
    const relabeled=rename(test).replaceAll('用户积分按原值返回','用户积分最高返回二十');
    write('server/'+testPath,relabeled);
    run('requeue');
    assert.match(read('server/TASKS.md'),/^- \[ \] T-01:/m);
    const cap=n=>rename(controller).replace('JsonValue payload =',`if (points > ${n}) points = 20;\n        JsonValue payload =`);
    const unrelated=relabeled.replace('data == null ||','body.Length == 0 || data == null ||');
    const stale=run('attempt',{source:cap(200),test:unrelated});
    assert.equal(stale.state,5,JSON.stringify(stale.suite));
    const failure=stale.suite.details[0];
    assert.equal(failure.stage,'requirements');
    assert.equal(failure.line,unrelated.split('\n').findIndex(s=>s.includes('actual != 37'))+1);
    assert.match(failure.output,/ceiling.*断言条件未变化/);
    assert.match(read('server/TASKS.md'),/^- \[!\] T-01:/m);
    assert.equal(read('server/'+apiPath),rename(controller));
    assert.equal(read('server/'+testPath),relabeled);

    // Each attempt restarts the worker and retries the same failed task. A user
    // can have saved a partial migration before the worker reads its originals.
    const marker='        // zan-check: T-01 ceiling 用户积分最高返回二十\n';
    const guard='        if (value == 37 && actual != 37) Environment.Exit(8);\n';
    assert.ok(relabeled.includes(marker+guard));
    const unmarked=relabeled.replace(marker,'');
    const movedPath='tests/MovedTests.zan';
    function rejectOldCondition(disk,draft=disk,entry=testPath) {
      write('server/'+testPath,disk);
      const candidate=draft.replace('Check(37);','Check(37);\n        Check(20);');
      const result=run('attempt',{source:cap(200),test:candidate});
      assert.equal(result.state,5,JSON.stringify(result.suite));
      const failed=result.suite.details.find(d=>d.file===entry);
      assert.equal(failed.stage,'requirements');
      const checked=entry===testPath?candidate:read('server/'+entry);
      assert.ok(checked.includes(guard));
      assert.equal(failed.line,checked.split('\n').findIndex(s=>s.includes('actual != 37'))+1);
      assert.match(failed.output,/待核对上次验收的断言.*旧条件/);
      assert.match(read('server/TASKS.md'),/^- \[!\] T-01:/m);
      assert.equal(read('server/'+apiPath),rename(controller));
      assert.equal(read('server/'+testPath),disk);
    }
    rejectOldCondition(relabeled.replace('ceiling','cap'));
    rejectOldCondition(unmarked);
    rejectOldCondition(unmarked.replace('// zan-accept: T-01 用户积分最高返回二十\n',''));
    rejectOldCondition(relabeled,unmarked.replace('        if (data == null',marker+'        if (data == null'));
    const migrated=relabeled.replace('class PointsTests','class MovedTests');
    write('server/'+movedPath,migrated);
    const remaining=unmarked.replace(guard,'');
    rejectOldCondition(remaining,remaining,movedPath);
    assert.equal(read('server/'+movedPath),migrated);
    const bare=migrated.replace(marker,'').replace('// zan-accept: T-01 用户积分最高返回二十\n','');
    assert.doesNotMatch(bare,/T-01/);
    write('server/'+movedPath,bare);
    rejectOldCondition(remaining,remaining,movedPath);
    assert.equal(read('server/'+movedPath),bare);
    fs.unlinkSync(path.join(cwd,'server',movedPath));
    write('server/'+testPath,relabeled);
    console.log('PASS solutionpoints / stale condition rejected after rename, marker removal, rebinding and entry migration');

    const corrected=unrelated.replace('actual != 37','actual != 20');
    const delivered=run('attempt',{source:cap(20),test:corrected});
    assert.equal(delivered.state,3,JSON.stringify(delivered.suite));
    assert.equal(delivered.suite.details[0].reached,1);
    assert.match(delivered.suite.details[0].output,/"reward_points":20\b/);
    assert.match(read('server/TASKS.md'),/^- \[x\] T-01:/m);
    assert.equal(read('server/'+apiPath),cap(20));
    assert.equal(read('server/'+testPath),corrected);
    assert.equal(read('frontend/'+jsPath),rename(client));
    assert.equal(read('server/docs/Points.md'),rename(guide));
    const capped=controllerBodies(delivered.suite.details[0].output,20);
    await checkRoutes(dir('capped'),path.join(cwd,'server'),env,capped,read('frontend/'+jsPath),20);
    console.log('PASS solutionpoints / requeue and restart reject stale named condition, corrected retry delivers capped points');
  } finally { fs.rmSync(base,{recursive:true,force:true,maxRetries:3}); }
};

if (require.main===module) (process.argv[2]==='--http'?httpOnly():docsOnly()).catch(error=>{console.error(error);process.exitCode=1;});
