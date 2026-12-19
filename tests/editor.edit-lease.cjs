'use strict';
// Standalone -EditLease / -EditLeaseWorker. No source web root or external model.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createHash,randomBytes} = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {isDeepStrictEqual:equal} = require('node:util');

const [dir,mode,policy,expectedImage,...extra] = process.argv.slice(2);
const offline = policy==='--offline-webview-policy';
assert.ok(!extra.length && (offline ? process.platform==='win32' && /^[A-F0-9]{64}$/.test(expectedImage) : policy===undefined));
assert.match(mode,/^EditLease(Worker)?$/);
assert.match(path.basename(dir),/^zan-project-check-[a-f0-9]{32}$/);
assert.equal(fs.realpathSync(path.dirname(dir)),fs.realpathSync(process.env.TEMP));
assert.equal(fs.realpathSync(dir),path.resolve(dir));
const worker = mode==='EditLeaseWorker', root = path.join(dir,'project');
// -EditLeaseWorker: first = before batch_patch, auto = after its syntax checks
// but before "done" triggers zan_test. By default register A during audit.
const early = process.env.ZAN_EDIT_LEASE_WORKER_EARLY;
if (early!==undefined) assert.ok(worker && ['first','auto'].includes(early),'use first or auto with -EditLeaseWorker');
// Independent Windows /check controls only. No override runs the full original
// commit path. long holds through the reply, short releases at restore staging.
const restoreBlock=process.env.ZAN_EDIT_LEASE_RESTORE_BLOCK;
if (restoreBlock!==undefined) assert.ok(process.platform==='win32' && !worker &&
  ['long','short'].includes(restoreBlock),'use long or short with -EditLease only');
// Optional -EditLease extension. hidden uses page events as a negative control.
// manual requires a person in A's visible editor. No foreground or key injection.
// Combine hidden with RESTORE_BLOCK=long for a contested explicit restore.
const input=process.env.ZAN_EDIT_LEASE_INPUT;
if (input!==undefined) assert.ok(!worker && ['hidden','manual'].includes(input),'use hidden or manual with -EditLease only');
const exe = path.join(dir,'bin/ZanAgent.exe'), sdk = fs.realpathSync('bin/sdk');
const catalog = path.join(dir,'.test/packages.json');
const nonce = randomBytes(16).toString('hex');
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const log = (event,data={})=>console.log(JSON.stringify({event,...data}));
// Only this archived pair may demonstrate the pre-registration failure.
const legacyExe = '73625e218ecdf4d19861954940485c124bf4777d9e9b65d6c2ef5ed8a3778d34';
const legacyPack = '2f738a522644ffad17f375d9ede219882c25f5479b1dfcb5400357a4da1fb64e';
let protocol;
const main = 'src/Invoice.zan', peer = 'src/Peer.zan', test = 'tests/InvoiceTests.zan';
const original = 'class Invoice { public int Price(int units) { return units + 1; } }\n';
// The first real commit establishes the original baseline for all existing cases.
const earlier = original.replace('units + 1','units + 7');
const delayed = ()=>!worker && protocol==='required';
const changes = {
  [peer]:'class Peer { public int Price() { return 24; } }\n',
  [main]:original.replace('units + 1','units * 12'),
  [test]:'// zan-test-source: src/Invoice.zan\n// zan-accept: T-01 3 件应返回 36\nusing System; class InvoiceTests { public static void Main() { Invoice bill = new Invoice(); if (bill.Price(3) != 36) Environment.Exit(1); } }'
};
const files = worker ? [main,test] : [peer,main];
const fileDigest = file=>{
  const name=path.join(root,file);
  return fs.existsSync(name) ? sha(fs.readFileSync(name)) : null;
};
const disk = ()=>files.map(fileDigest);
function prepare() {
  const binary=fs.readFileSync(exe),pack=fs.readFileSync(path.join(dir,'bin/web_assets.bin'));
  const offset=binary.indexOf(pack);
  assert.ok(offset>0 && offset===binary.lastIndexOf(pack));
  const blob=pack.map(b=>b^165), tag='<script src="zan-bridge.js">';
  const at=blob.indexOf(tag), start=blob.lastIndexOf('<!DOCTYPE html>',at), end=blob.indexOf('</html>',at);
  assert.ok(at>=0 && at===blob.lastIndexOf(tag) && start>=0 && end>at);
  const html=blob.toString('utf8',start,end+7);
  const exeHash=sha(binary), packHash=sha(pack);
  protocol=exeHash===legacyExe && packHash===legacyPack ? 'legacy15' : 'required';
  if (input) assert.equal(protocol,'required');
  log('package',{mode,fixture:path.basename(dir),exe:exeHash,pack:packHash,offset,entry:sha(html),protocol});
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root,'src'));
  if (input && !offline) fs.writeFileSync(catalog,'{"schema":1,"packages":[]}',{flag:'wx'});
  fs.writeFileSync(path.join(root,'zan.proj'),'name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n');
  fs.writeFileSync(path.join(root,'src/App.zan'),'class App { public static void Main() { Invoice bill = new Invoice(); int amount = bill.Price(3); } }\n');
  fs.writeFileSync(path.join(root,main),delayed()?earlier:original);
  if (worker) fs.writeFileSync(path.join(root,'TASKS.md'),'- [ ] T-01: [src+tests] 校验计价 (P0)\n  @writes src/Invoice.zan,tests/InvoiceTests.zan\n  > 3 件应返回 36\n');
  else fs.writeFileSync(path.join(root,peer),changes[peer].replace('24','3'));
  return html.replace(tag,`<script src="lease.js" data-root="${encodeURIComponent(root)}" data-role="@ROLE@" data-protocol="${protocol}" data-input="${input||''}" data-port="${server.address().port}" data-nonce="${nonce}"></script>`+tag);
}

const hosts = new Map();
let failure, rounds=0, review, allowed=false;
let audits=0, reworks=0, autoReady;
async function until(label,test,ms=18000) {
  const end=Date.now()+ms;
  do {
    if (failure) throw failure;
    for (const h of hosts.values()) assert.equal(h.process.exitCode,null,`${h.role} exited before ${label}`);
    const value=await test();
    if (value) return value;
    await delay(50);
  } while (Date.now()<end);
  throw Error(`Timeout ${label}`);
}
function sse(response,delta) {
  const event={choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
  response.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
  response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
}
function model(body,res) {
  assert.ok(allowed);
  const prompt=JSON.stringify(body.messages);
  assert.ok(prompt.includes(worker?'校验计价':'lease-fixture'));
  const tool=(name,args,index=0)=>({index,id:`call_${index}`,type:'function',function:{name,arguments:JSON.stringify(args)}});
  log('model',{round:++rounds,tools:!!body.tools});
  if (!worker) {
    const first=delayed() && rounds===1;
    assert.ok(rounds<=(delayed()?2:1));
    if (first) assert.ok(prompt.includes('lease-fixture-first'));
    const writes=first?[main]:files;
    return sse(res,{tool_calls:[
      ...writes.map((path,i)=>tool('mem_write',{path,content:first?original:changes[path]},i)),
      tool('ask_user_confirm',{action:'review',riskLevel:'low',detail:'保留草稿供复核'},writes.length)
    ]});
  }
  if (rounds===1 && body.tools) return sse(res,{tool_calls:[tool('batch_patch',{patches:[
    {path:main,search:'return units + 1;',replace:'return units * 12;'}, {path:test,replace:changes[test]}
  ]})]});
  if (rounds===2 && body.tools && prompt.includes('有效改动 2/2')) {
    if (early==='auto') { autoReady=res; return; }
    return sse(res,{content:'done'});
  }
  if (early && rounds>=2) {
    // Count unexpected callbacks without leaving the old build waiting for approval.
    if (body.tools) {
      log('rework',{count:++reworks,acceptance:prompt.includes('尚未通过验收')});
      return sse(res,{content:'done'});
    }
    assert.ok(prompt.includes(test),'expected independent review');
    log('audit',{count:++audits});
    return sse(res,{content:'{"verdict":"APPROVE","issues":[]}'});
  }
  assert.ok(rounds===3 && !body.tools && prompt.includes(test),'expected independent review');
  review=res; // Hold approval until A has a real dirty buffer, after the verification probe.
}
const server=http.createServer(async(req,res)=>{
  try {
    assert.equal(req.method,'POST');
    const chunks=[];
    for await (const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if (req.url==='/v1/chat/completions' && !req.headers.origin) return model(body,res);
    const host=hosts.get(req.url.slice(-1));
    assert.ok(host && req.url===`/${nonce}/${host.role}` && !host.pending);
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(req.headers.origin));
    res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
    host.pending={body,res,origin:req.headers.origin};
  } catch (err) {
    failure??=err;
    res.writeHead(400);res.end();
  }
});
async function report(host,stage) {
  const intent=stage==='keys' || stage==='ime';
  const {body,origin}=await until(`${host.role} ${stage}`,()=>host.pending && host.url && host.pending,
    intent && input==='manual'?105000:undefined);
  assert.ok(origin===host.url.origin);
  log(host.role,body);
  assert.equal(body.stage,stage);
  if (stage==='ready') assert.equal(body.native,true);
  if (host.role==='A') {
    assert.equal(body.protocol,protocol);
    if (stage==='hold') {
      assert.equal(body.receipts.length,1);
      const [first]=body.receipts;
      assert.ok(first.status==='held' && first.snapshot==='target' && first.rootMatch && !first.seq);
    } else if (stage!=='ready' && protocol==='required') {
      const last=body.receipts.at(-1);
      assert.ok(last?.status==='reply' && last.ok && last.registered && last.conflicts===0 && last.rootMatch);
      const empty=intent || ['undo','inspectClean','discard'].includes(stage);
      assert.equal(last.snapshot,empty?'empty':'target');
      assert.ok(Number.isSafeInteger(last.seq) && last.seq>0 && Number.isSafeInteger(last.generation) && last.generation>0);
      const previous=host.seq||0;
      if (intent) {
        const manual=input==='manual';
        assert.equal(body.trusted,manual);
        assert.equal(body.documentFocus,manual);
        assert.ok(body.domFocus && body.textFocus && body.clean && body.cancelled);
        assert.equal(body.pending,manual);
        assert.equal(body.added,manual?2:0);
        assert.equal(last.seq,previous+body.added);
        if (manual) {
          const reserved=body.receipts.at(-2);
          assert.ok(reserved.rootMatch && reserved.snapshot==='target' && reserved.ok && reserved.registered &&
            !reserved.conflicts && reserved.seq===previous+1 && reserved.generation===last.generation);
        }
      } else if (['partial','cancel','away','back'].includes(stage)) assert.equal(last.seq,previous,'must keep the registered target');
      else assert.ok(stage.startsWith('inspect') ? last.seq>=previous : last.seq>previous);
      host.seq=last.seq;
    }
    if (stage.startsWith('inspect')) assert.deepEqual(body.editor,host.editor,'A input, focus, undo or backup changed');
    if (body.editor) host.editor=body.editor;
  }
  if (stage==='partial') assert.ok(body.dirty===true && body.recovery===true && body.undo.current.typed);
  if (stage==='undo') assert.ok(body.dirty===false && body.recovery===false && body.undo.current.original);
  if (['edit','inspect','hold','release','cancel','back','guard'].includes(stage)) {
    for (const key of ['dirty','input','selection','version','focus','recovery']) assert.equal(body[key],true,key);
  }
  return body;
}
// Extend only the isolated B reporter. Keep the real promise, existing UI
// assertions and send count. An interrupted probe can block opening App.zan.
function pageReporter(role,restart) {
  const script=fs.readFileSync(path.join(__dirname,'editor.edit-lease.js'),'utf8');
  if (role!=='B' || worker) return script;
  const anchor=restart ? "stage = 'editor';" : "return {stage:'check',";
  assert.ok(script.includes(anchor) && script.indexOf(anchor)===script.lastIndexOf(anchor));
  return script.replace(anchor,restart ? `
    const cmd=await send({stage:'ready',native:true,restart:true});
    check(cmd==='close');
    return closeWindow();` : `${anchor}error:typeof error==='string'?error:null,
      pendingSave:reply.pendingSave,agentActive:reply.agentActive,source:'dispatchAction/send_task_message /check',`);
}
function hostEnvironment(base) {
  const env=offline ? {} : {...process.env};
  for (const name of Object.keys(env)) {
    if (/^(ZAN_|LLM_|WEBVIEW2_|.*_PROXY$)/i.test(name)) delete env[name];
  }
  if (offline) {
    // The PowerShell parent holds the guard and pins both files through B's restart.
    assert.equal(sha(fs.readFileSync(exe)).toUpperCase(),expectedImage,'offline host changed');
    assert.equal(fs.realpathSync(catalog),catalog);
    assert.equal(fs.statSync(catalog).mode & 0o222,0,'offline catalog must be read-only');
    assert.deepEqual(fs.readFileSync(catalog),Buffer.from('{"schema":1,"packages":[]}'));
    for (const name of ['SystemRoot','WINDIR','SystemDrive','ComSpec','OS','NUMBER_OF_PROCESSORS','PATHEXT',
      'PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE']) {
      if (process.env[name]) env[name]=process.env[name];
    }
    env.PATH=path.join(env.SystemRoot,'System32');
    env.ZAN_DEV_WEBVIEW_POLICY='offline-v1';
  }
  for (const name of ['USERPROFILE','APPDATA','LOCALAPPDATA','WEBVIEW2_USER_DATA_FOLDER','TEMP','ZAN_RUNTIME_CACHE_DIR']) {
    env[name]=path.join(base,name);
    fs.mkdirSync(env[name],{recursive:true});
    if (offline) assert.equal(fs.realpathSync(env[name]),env[name]);
  }
  if (offline) {
    const profile=path.join(env.LOCALAPPDATA,'ZanGui/WebView2/default');
    fs.mkdirSync(profile,{recursive:true});
    assert.equal(fs.realpathSync(profile),profile);
  }
  if (offline || input) env.ZAN_PACKAGE_CENTER_FILE=catalog;
  return env;
}
async function launch(role,html,restart=false) {
  const base=path.join(dir,'.test',role), web=path.join(base,restart?'web-restart':'web');
  const env=hostEnvironment(base);
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(web,'index.html'),html.replace('@ROLE@',role));
  const script=pageReporter(role,restart);
  fs.writeFileSync(path.join(web,'lease.js'),script);
  assert.deepEqual(fs.readdirSync(web).sort(),['index.html','lease.js']);
  Object.assign(env,{HOME:env.USERPROFILE,TMP:env.TEMP,ZAN_WEBROOT:web,
    ZAN_AGENT_EXTERNAL_SDK:'1',ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,ZAN_BUILD_CACHE:'0',
    ZAN_TOOLCHAIN_DIR:path.join(sdk,'toolchain'),ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),
    ZAN_PACKAGES_PATH:path.join(sdk,'packages'),ZANC_PATH:path.join(sdk,'toolchain/zanc.exe'),
    ZAN_LSP_PATH:path.join(sdk,'toolchain/zan-lsp.exe'),NO_PROXY:'127.0.0.1,localhost',
    LLM_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,LLM_MODEL:'fixture',
    LLM_API_KEY:role==='B'?'local-fixture':''});
  const child=spawn(exe,[],{cwd:root,env,windowsHide:!(input==='manual' && role==='A'),stdio:['ignore','pipe','ignore']});
  const host={role,process:child,html};
  hosts.set(role,host);
  child.once('error',e=>failure??=e);
  let startup='';
  child.stdout.on('data',chunk=>{
    if (host.url) return;
    startup=(startup+chunk).slice(-8192);
    const match=startup.match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/)index\.html/);
    if (match) {host.url=new URL('api/rpc',match[1]);startup='';}
  });
  log('launch',{role,pid:child.pid,restart,reporter:sha(script),policy:env.ZAN_DEV_WEBVIEW_POLICY});
  const ready=await report(host,'ready');
  assert.equal(!!ready.restart,restart);
  return host;
}
async function editor(stage) {
  const host=hosts.get('A');
  host.pending.res.end(stage);
  host.pending=null;
  return report(host,stage);
}
async function close(host) {
  const child=host.process;
  if (host.pending) host.pending.res.end('close');
  for (let i=0;i<60 && child.exitCode===null;i++) await delay(100);
  const forced=child.exitCode===null;
  if (forced && child.pid) {
    child.kill(); // Only the process handle returned by our spawn.
    for (let i=0;i<30 && child.signalCode===null && child.exitCode===null;i++) await delay(100);
  }
  log('exit',{role:host.role,pid:child.pid,code:child.exitCode,forced});
  return !forced && child.exitCode===0;
}

// The only Agent RPC endpoint comes from this run's B stdout, also checked
// against the origin of the real WebView2. No redirects or write retries.
async function rpc(method,params) {
  const res=await fetch(hosts.get('B').url,{method:'POST',body:JSON.stringify({method,params}),
    headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,200,method);
  const data=await res.json();
  return typeof data==='string'?JSON.parse(data):data;
}
const dispatch=(name,payload='')=>rpc('dispatchAction',name+':'+payload);
async function action(name,payload) {
  const result=await dispatch(name,payload);
  assert.equal(result.ok,true,name);
  return result;
}
async function dashboard() {
  const state=await rpc('getDashboardState',{historyPage:1});
  assert.equal(fs.realpathSync(state.activeProjectRoot),root);
  assert.ok(!state.autoWorkerEnabled && !state.autopilotDaemonRunning);
  return state;
}

// Only watch B's actual journal directory. A nameless notification there is
// evidence too, unlike a notification from somewhere in the WebView profile.
const saves=path.join(dir,'.test/B/LOCALAPPDATA/ZanWorkbench/saves');
function watchJournal(trace,notify) {
  return fs.watch(saves,(type,name)=>{
    trace(type,name);
    notify();
  });
}
function traceDirectory(events,base,start=performance.now()) {
  return (type,name)=>events.push({base,type,name:name??null,
    nameKind:name===null?'null':name===''?'empty':typeof name,ms:performance.now()-start});
}
// Independent positive control before either host starts. A short-lived
// publication can disappear between two samples. Never use a project key.
async function checkJournalWatch() {
  fs.mkdirSync(saves,{recursive:true});
  assert.equal(fs.realpathSync(saves),saves);
  assert.deepEqual(fs.readdirSync(saves),[]);
  const trace=[],pending='watch-control.pending',part=pending+'.part';
  const from=path.join(saves,part),to=path.join(saves,pending);
  let notified=false,problem;
  const watcher=watchJournal(traceDirectory(trace,'ZanWorkbench/saves'),()=>{notified=true;});
  watcher.on('error',err=>{problem=err;});
  try {
    fs.writeFileSync(from,'watch-control',{flag:'wx'});
    fs.renameSync(from,to);
    fs.unlinkSync(to);
    await delay(50);
  } finally {
    watcher.close();
    log('journalControl',{trace,notified});
  }
  if (problem) throw problem;
  assert.ok(notified && trace.every(e=>e.name===part || e.name===pending));
  for (const name of [part,pending]) assert.ok(trace.some(e=>e.type==='rename' && e.name===name),name);
  assert.deepEqual(fs.readdirSync(saves),[]);
}

// Prestart a read-only Windows FileStream helper. Its only input is the
// verified probe token, never a caller-provided filename. No delete sharing.
const holdReader=String.raw`
$ErrorActionPreference='Stop'
$src=[IO.Directory]::GetCurrentDirectory()
$project=[IO.Directory]::GetParent($src)
$fixture=$project.Parent
if ($src -ne [IO.Path]::Combine($fixture.FullName,'project','src') -or
    $fixture.Name -cnotmatch '^zan-project-check-[a-f0-9]{32}$' -or
    $fixture.Parent.FullName -ne [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')) { throw 'fixture' }
$file=[IO.Path]::Combine($src,'Invoice.zan')
$short=$env:ZAN_EDIT_LEASE_RESTORE_BLOCK -eq 'short'
[Console]::WriteLine('ready')
$token=[Console]::ReadLine()
if ($null -eq $token) { exit 0 }
if ($token -cnotmatch '^[0-9a-f]{32}$') { throw 'token' }
foreach ($item in @($fixture.FullName,$project.FullName,$src,$file)) {
  if ([IO.File]::GetAttributes($item) -band [IO.FileAttributes]::ReparsePoint) { throw 'link' }
}
$stream=[IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
try {
  $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant()
  if ($digest -cne $env:EXPECTED_PROBE_SHA) { throw 'not staged' }
  [Console]::WriteLine('held '+$digest)
  if ($short) {
    $watch=[IO.FileSystemWatcher]::new($src,'Invoice.zan.'+$token+'.tmp')
    $watch.NotifyFilter=[IO.NotifyFilters]::FileName
    $created=$watch.WaitForChanged([IO.WatcherChangeTypes]::Created,10000)
  } else {
    $command=[Console]::ReadLine()
  }
} finally {
  $stream.Dispose()
  if ($null -ne $watch) { $watch.Dispose() }
}
if ($short) {
  if ($created.TimedOut -or $created.Name -cne 'Invoice.zan.'+$token+'.tmp') { throw 'restore stage missed' }
  [Console]::WriteLine('released '+$created.Name)
} else {
  if ($command -cne 'release') { throw 'no reply' }
  [Console]::WriteLine('released reply')
}`;

async function startReader() {
  const src=path.join(root,'src'),file=path.join(root,main);
  assert.equal(fs.realpathSync(file),file);
  assert.equal(fs.statSync(file).nlink,1);
  const digest=sha(changes[main]);
  const home=path.join(dir,'.test','reader');
  fs.mkdirSync(home);
  const env={SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,HOME:home,USERPROFILE:home,
    APPDATA:home,LOCALAPPDATA:home,POWERSHELL_TELEMETRY_OPTOUT:'1',POWERSHELL_UPDATECHECK:'Off',
    ZAN_EDIT_LEASE_RESTORE_BLOCK:restoreBlock,EXPECTED_PROBE_SHA:digest};
  const shell=process.env.PATH.split(path.delimiter).filter(p=>path.isAbsolute(p))
    .map(p=>path.join(p,'pwsh.exe')).find(p=>fs.existsSync(p));
  assert.ok(shell,'PowerShell 7 required for the isolated reader');
  const child=spawn(shell,['-NoProfile','-NonInteractive','-Command',holdReader],{cwd:src,windowsHide:true,env});
  const lines=[],start=performance.now();
  let error,token,finished=false;
  const elapsed=()=>performance.now()-start;
  const done=new Promise(resolve=>child.once('close',code=>{finished=true;resolve(code);}));
  child.on('error',e=>{error=e;});
  child.stdin.on('error',e=>{error=e;});
  child.stderr.on('data',chunk=>{error=Error(chunk.toString().trim());});
  const output=require('node:readline').createInterface({input:child.stdout});
  output.on('line',line=>lines.push({line,ms:elapsed()}));
  async function dispose() {
    if (!child.stdin.writableEnded) child.stdin.end();
    const timer=setTimeout(()=>{if (!finished) child.kill();},2000);
    try { return await done; } finally { clearTimeout(timer); }
  }
  try {
    await until('isolated reader',()=>{
      if (error) throw error;
      assert.ok(!finished);
      return lines[0]?.line==='ready';
    });
  } catch (err) { await dispose(); throw err; }
  return {
    arm(plan,items,originalHash) {
      assert.ok(!token && !finished && plan.kind==='probe');
      assert.deepEqual(items,[{path:main,before:originalHash,after:digest}]);
      assert.match(plan.token,/^[a-f0-9]{32}$/);
      assert.equal(fs.realpathSync(file),file);
      assert.equal(fs.statSync(file).nlink,1);
      token=plan.token;
      child.stdin.write(token+'\n');
    },
    async release() {
      const replyMs=elapsed(),heldAtReply=lines[1]?.line==='held '+digest && !finished && lines.length===2;
      if (restoreBlock==='long' && token && !finished) child.stdin.write('release\n');
      const code=await dispose();
      log('restoreReader',{mode:restoreBlock,pid:child.pid,lines,replyMs,heldAtReply,code});
      if (error) throw error;
      assert.ok(token && code===0 && lines[1]?.ms<=replyMs);
      assert.deepEqual(lines.map(e=>e.line),['ready','held '+digest,
        restoreBlock==='long'?'released reply':`released Invoice.zan.${token}.tmp`]);
      if (restoreBlock==='long') assert.ok(heldAtReply,'reader released before native reply');
    },
    dispose
  };
}

// Watch the original paths and B's isolated journal before sending the command.
// A probe can replace and restore both files before the UI reports success.
async function observeStaging(paths,invoke,control) {
  const src=path.join(root,'src'),entries=()=>fs.readdirSync(saves);
  const directoryStamp=()=>{
    const stat=fs.lstatSync(saves,{bigint:true});
    assert.ok(stat.isDirectory() && fs.realpathSync(saves)===saves);
    return `${stat.ino}:${stat.mtimeNs}`;
  };
  const stamps=()=>files.map(file=>{
    const stat=fs.statSync(path.join(root,file),{bigint:true,throwIfNoEntry:file!==test});
    return stat ? `${stat.ino}:${stat.mtimeNs}` : null;
  });
  const initialDirectory=directoryStamp(),trace=[],sampled=new Set();
  const before=disk(),ids=stamps(),names=fs.readdirSync(src).sort();
  assert.deepEqual(entries(),[]);
  const events=new Set(),seen=new Set();
  let journal,staged=false,problem;
  const start=performance.now(),reads=files.map(()=>({count:0}));
  function sample() {
    if (problem) return;
    try {
      const current=entries();
      for (const name of current) sampled.add(name);
      const pending=current.find(name=>name.endsWith('.pending'));
      // On Windows even a read-only handle can prevent the native rename.
      // Once the exact staged bytes were proven, never reopen that path in
      // the rollback window. Keep watching and sampling all other paths.
      const bytes=[];
      files.forEach((file,i)=>{
        if (staged && journal.items.some(item=>item.path===file)) return;
        const read=reads[i];
        read.count++;
        read.start=performance.now()-start;
        try { bytes[i]=fileDigest(file); }
        finally { read.end=performance.now()-start; }
      });
      bytes.forEach((hash,i)=>{if (hash!==before[i]) seen.add(files[i]);});
      if (!pending || staged) return;
      const raw=fs.readFileSync(path.join(saves,pending)),body=raw.subarray(65);
      assert.ok(raw.subarray(0,65).toString()===sha(body)+'\n','journal checksum');
      const plan=JSON.parse(body.toString());
      assert.equal(path.resolve(plan.root),root);
      const items=plan.items.map(({path,before,after,original})=>{
        if (worker && before==='missing') assert.equal(original,undefined);
        else assert.equal(sha(Buffer.from(original,'base64')),before);
        return {path,before,after};
      });
      journal={kind:plan.kind,items};
      staged=items.every(item=>bytes[files.indexOf(item.path)]===item.after);
      if (staged && control) {
        control.record={pending,hash:sha(raw)};
        control.reader.arm(plan,items,before[files.indexOf(main)]);
      }
    } catch (err) {
      // Retire can remove the published record between listing and open.
      if (err.code!=='ENOENT' || !err.path?.endsWith('.pending')) problem=err;
    }
  }
  const sourceTrace=traceDirectory(trace,'src',start),rootTrace=traceDirectory(trace,'project',start);
  const watchers=[fs.watch(src,(type,name)=>{
    sourceTrace(type,name);
    if (!name || files.some(file=>file==='src/'+name) || name.endsWith('.tmp')) events.add('src/'+name);
  }),watchJournal(traceDirectory(trace,'ZanWorkbench/saves',start),()=>events.add('journal'))];
  if (worker) watchers.push(fs.watch(root,{recursive:true},(type,name)=>{
    rootTrace(type,name);
    if (!name || /^tests([\\/]|$)/i.test(name)) events.add(name?.replaceAll('\\','/') || 'unknown');
  }));
  for (const watcher of watchers) watcher.on('error',err=>{problem=err;});
  const timer=setInterval(sample,5);
  let reply;
  try {
    reply=await invoke();
    if (control) await control.reader.release();
    await delay(50); // Drain directory notifications before the next deliberate write.
    sample();
  } finally {
    clearInterval(timer);
    for (const watcher of watchers) watcher.close();
    log('watchTrace',{paths,trace,sampled:[...sampled],reads});
  }
  if (problem) throw problem;
  const observed=disk(),finalIds=stamps(),finalDirectory=directoryStamp();
  const untouched=equal(finalIds,ids) && !events.size && !seen.size && !journal &&
    !sampled.size && initialDirectory===finalDirectory;
  log('probeDisk',{paths,before,after:observed,ids,finalIds,initialDirectory,finalDirectory,
    events:[...events],seen:[...seen],journal,staged,untouched,remaining:entries()});
  if (control) {
    assert.ok(staged && control.record && seen.has(main));
    await control.verify(reply,observed);
  }
  const after=control?disk():observed;
  assert.deepEqual(after,before);
  assert.deepEqual(entries(),[]);
  assert.deepEqual(fs.readdirSync(src).sort(),names);
  for (const [i,file] of files.entries()) if (!paths.includes(file)) {
    assert.equal(finalIds[i],ids[i],file);
    assert.ok(!seen.has(file) && ![...events].some(name=>name===file || name.startsWith(file+'.')),file);
  }
  if (journal) {
    assert.equal(journal.kind,'probe');
    assert.deepEqual(journal.items.sort((a,b)=>a.path.localeCompare(b.path)),
      paths.map(file=>({path:file,before:before[files.indexOf(file)]??'missing',after:sha(changes[file])})));
  }
  if (staged) {
    const names=trace.filter(e=>e.base==='ZanWorkbench/saves').map(e=>e.name);
    assert.ok(names.some(name=>name?.endsWith('.part')) && names.some(name=>name?.endsWith('.pending')),
      'real staging must notify both temporary and published journal paths');
  }
  return {reply,untouched,staged};
}

// Never replay /check, commit, keep, or reconstruct a journal. The opt-in
// long-lock control also requires a refusal before releasing A's edit.
async function diagnoseProbe(host,reply,paths,originals,allowedProbe,control) {
  const entries=fs.readdirSync(saves);
  const before=originals.map(sha),current=disk();
  log('checkFailure',{pid:host.process.pid,reply,paths,before,current,entries,allowedProbe});
  if (!entries.length && !control) return;
  async function inspect(stage) {
    const info=await rpc('wb_workspace_info',{});
    assert.ok(info.ok && info.hasZanProj && path.resolve(info.rootPath)===root);
    const expectedRoot=info.rootPath;
    const plan=await rpc('wb_lsp_save_batch',{op:'inspect',expectedRoot});
    log('checkInspect',{stage,pid:hosts.get('B').process.pid,plan,disk:disk()});
    return {expectedRoot,plan};
  }
  const live=await inspect('before-restart');
  if (!allowedProbe) return;
  assert.equal(entries.length,1);
  assert.match(entries[0],/^[a-f0-9]{64}\.pending$/i);
  const record=path.join(saves,entries[0]);
  assert.ok(fs.lstatSync(record).isFile() && fs.realpathSync(record)===record);
  const raw=fs.readFileSync(record),body=raw.subarray(65),digest=sha(body);
  if (control) assert.deepEqual({pending:entries[0],hash:sha(raw)},control.record);
  assert.equal(raw.subarray(0,65).toString(),digest+'\n');
  const plan=JSON.parse(body.toString());
  assert.ok(plan.kind==='probe' && path.resolve(plan.root)===root);
  assert.deepEqual(plan.items.map(item=>item.path).sort(),[...paths].sort());
  const states=[],hashes=[];
  for (const item of plan.items) {
    const i=files.indexOf(item.path);
    assert.ok(i>=0 && item.before===before[i] && item.after===sha(changes[item.path]));
    assert.deepEqual(Buffer.from(item.original,'base64'),originals[i]);
    assert.ok(current[i]===item.before || current[i]===item.after);
    hashes.push(current[i]);
    states.push({path:item.path,state:current[i]===item.before?'original':'saved',created:false});
  }
  const version=sha([digest,...hashes].join(':'));
  log('checkRecord',{kind:plan.kind,digest,version,states,originalsMatch:true});
  const verify=({plan:p})=>{
    assert.ok(p.ok && p.pending && !p.agentActive && !p.conflict && p.kind==='probe');
    assert.equal(p.version,version);
    assert.deepEqual(p.items,states);
    assert.deepEqual(disk(),current);
    assert.deepEqual(fs.readFileSync(record),raw);
  };
  verify(live);
  const natural=await close(host);
  assert.ok(host.process.exitCode!==null || host.process.signalCode!==null);
  hosts.delete('B');
  log('checkRestart',{natural,originalPid:host.process.pid});
  await launch('B',host.html,true);
  const reopened=await inspect('after-restart');
  verify(reopened);
  const cold=control && await control.coldState('after-restart');
  if (input && control && restoreBlock==='long') {
    await editor('inspectClean');
    const held=await editor('guard');
    assert.ok(held.pending && held.rawBase===before[files.indexOf(main)]);
    const denied=await rpc('wb_lsp_save_batch',{op:'restore',version,expectedRoot:reopened.expectedRoot});
    log('restoreWhileEditing',{version,denied,disk:disk()});
    assert.ok(denied.ok===false && !denied.resolved && denied.error?.includes(main) &&
      /未保存.*手动还原/.test(denied.error));
    verify(await inspect('guarded'));
    await editor('inspect');
    const undone=await editor('undo');
    assert.ok(undone.undo.beforeAck && undone.receipts.at(-1).seq===held.receipts.at(-1).seq+1);
    verify(await inspect('released'));
    assert.deepEqual(await control.coldState('after-refusal'),cold);
  }
  const result=await rpc('wb_lsp_save_batch',{op:'restore',version,expectedRoot:reopened.expectedRoot});
  log('checkRestore',{version,result,disk:disk()});
  assert.ok(result.ok && result.resolved);
  const final=await inspect('after-restore');
  assert.ok(final.plan.ok && final.plan.pending===false);
  assert.deepEqual(fs.readdirSync(saves),[]);
  files.forEach((file,i)=>assert.deepEqual(fs.readFileSync(path.join(root,file)),originals[i]));
  if (control) assert.deepEqual(await control.coldState('after-restore'),cold);
  log('checkRecovered',{version,before,after:disk(),exactBytes:true,originalFailureRetained:true});
}

async function observeCheck(scope,state,blocked,control) {
  const {sessionId,projectId}=scope,paths=state.files,host=hosts.get('B');
  const originals=files.map(file=>fs.readFileSync(path.join(root,file)));
  let reply;
  try {
    return await observeStaging(paths,async()=>{
      host.pending.res.end(JSON.stringify({sessionId,paths}));
      host.pending=null;
      reply=await report(host,'check');
      return reply;
    },control);
  } catch (err) {
    if (control) throw err; // Never issue a second restore if a control fails.
    try {
      const eligible=!blocked && reply?.projectId===projectId && reply.sessionId===sessionId &&
        reply.revision===state.revision && reply.ok===false && reply.committed===0 && !reply.editing;
      await diagnoseProbe(host,reply,paths,originals,eligible);
    } catch (diagnostic) {
      log('checkDiagnosticFailed',{error:diagnostic.stack});
    }
    throw err;
  }
}

// This optional branch ends after the released /check. It never repeats that
// command or continues to a commit after a failed automatic restore.
async function blockedRestore(scope,state,snapshot) {
  assert.deepEqual(state.files,[main]);
  const originals=files.map(file=>fs.readFileSync(path.join(root,file)));
  assert.equal(originals[files.indexOf(main)].toString(),original);
  const transcript=path.join(root,'.zan/sessions',scope.sessionId+'.jsonl');
  const historyFiles=()=>[path.join(root,'.zan/sessions.wal'),transcript].map(f=>fs.readFileSync(f));
  const stored=historyFiles();
  assert.ok(stored.every(bytes=>bytes.length>0));
  async function evidence(stage) {
    const s=await dashboard();
    assert.equal(s.activeSessionId,scope.sessionId);
    assert.equal(s.activeProjectId,scope.projectId);
    assert.ok(s.context.historyVersion && s.activeSession.messageCount>0);
    const data={stage,historyVersion:s.context.historyVersion,total:s.context.total,
      messages:s.activeSession.messageCount,entries:sha(JSON.stringify(s.context.entries)),
      history:historyFiles().map(sha),revision:s.vfs.revision,dirty:s.vfs.dirtyCount,
      paths:s.vfs.dirtyFiles.sort(),deleted:s.vfs.deletedFiles,
      checkpoints:(await action('get_checkpoints')).checkpoints};
    log('restoreState',data);
    const {stage:_,...values}=data;
    return values;
  }
  const live=await evidence('before-check');
  assert.deepEqual([live.revision,live.paths,live.checkpoints],[state.revision,state.files,state.checkpoints]);
  assert.equal(live.dirty,1);
  const control={
    // MemVfs and its checkpoints are process-local. Compare each instance
    // within its own lifetime, and the durable history across the restart.
    async coldState(stage) {
      const data=await evidence(stage);
      assert.deepEqual(historyFiles(),stored);
      assert.equal(data.messages,live.messages);
      assert.deepEqual([data.dirty,data.paths,data.deleted,data.checkpoints],[0,[],[],[]]);
      return data;
    },
    async verify(r,observed) {
      assert.equal(r.projectId,scope.projectId);
      assert.equal(r.sessionId,scope.sessionId);
      assert.equal(r.revision,state.revision);
      assert.ok(r.committed===0 && r.finalized===false && !r.editing);
      if (r.ok===true) {
        assert.equal(restoreBlock,'short','a held non-delete-sharing handle must block replacement');
        assert.ok(r.executed && r.status==='CHECK_DONE' && r.exitCode===0 && r.successShown && r.cleared);
        assert.deepEqual(observed,originals.map(sha));
        assert.deepEqual(await snapshot(),state);
        const completed=await evidence('automatic-restore');
        assert.equal(completed.total,live.total+2);
        assert.equal(completed.messages,live.messages+2);
        assert.deepEqual(fs.readFileSync(transcript).subarray(0,stored[1].length),stored[1]);
        return;
      }
      assert.ok(r.ok===false && r.executed===false && r.level==='error' && r.focus &&
        r.retained && !r.cleared && !r.successShown);
      assert.match(r.error,/文件恢复失败.*Ctrl\+Q.*src\/Invoice\.zan/);
      assert.deepEqual(observed,files.map((file,i)=>file===main?sha(changes[main]):sha(originals[i])));
      assert.deepEqual(await evidence('failed-check'),live);
      assert.deepEqual(historyFiles(),stored);
      const diff=await dispatch('get_diff');
      assert.ok(diff.ok===false && diff.pendingSave===true,'must not read the staged draft as a baseline');
      await diagnoseProbe(hosts.get('B'),r,state.files,originals,true,control);
      assert.equal(restoreBlock,'long','short hold required manual recovery, automatic restore failed');
    }
  };
  control.reader=await startReader();
  try {
    const {staged,reply}=await observeCheck(scope,state,false,control);
    await editor('inspectClean');
    assert.ok(staged);
    log('restoreControl',{mode:restoreBlock,automatic:reply.ok,manual:!reply.ok,originals:originals.map(sha)});
  } finally { await control.reader.dispose(); }
}

async function createDraft(projectId,first=false) {
  const {sessionId}=await action('create_session',first?'首次登记|0':'跨实例|0');
  assert.match(sessionId,/^sess_\w+$/);
  const scope={projectId,sessionId};
  allowed=true;
  const message=first?'lease-fixture-first':'lease-fixture';
  assert.equal((await action('send_task_message',JSON.stringify({...scope,message}))).status,'ASYNC_STARTED');
  await until('draft',async()=>!(await dashboard()).isTaskRunning);
  allowed=false;
  assert.equal(rounds,delayed() && !first?2:1);
  return scope;
}

async function firstRegistration(projectId,before) {
  const scope=await createDraft(projectId,true),draft=await dashboard();
  assert.deepEqual(draft.vfs.dirtyFiles,[main]);
  const held=await editor('hold');
  assert.deepEqual(disk(),before);
  assert.equal(before[1],sha(earlier));
  assert.ok(held.editor.canUndo && held.editor.textFocus);
  const result=await action('commit_selected_files',JSON.stringify({...scope,revision:draft.vfs.revision,paths:main}));
  assert.ok(result.executed===true && result.finalized===true && result.committed===1);
  const committed=disk(),current=await dashboard();
  assert.deepEqual(committed,[before[0],sha(original)]);
  assert.ok(current.vfs.revision>draft.vfs.revision && current.vfs.dirtyCount===0);
  log('commitBeforeRegistration',{before,committed,count:result.committed,revision:current.vfs.revision});
  const released=await editor('release');
  assert.deepEqual(disk(),committed);
  const cancelled=await editor('cancel');
  assert.deepEqual(disk(),committed,'Ctrl+S cancellation must preserve the committed bytes');
  for (const state of [held,released,cancelled]) {
    assert.equal(state.rawBase,sha(earlier));
    assert.equal(state.backupId,held.backupId);
    assert.equal(state.refocus,0);
    assert.equal(state.receipts.length,1);
    // The recovery writer may refresh its timestamp after a disk conflict.
    assert.deepEqual({...state.editor,backup:null},{...held.editor,backup:null});
  }
  assert.equal(released.readRaw,sha(original),'missing native read of B bytes after registration');
  assert.ok(released.warning,'A must warn before Ctrl+S without regaining focus');
  assert.equal(cancelled.prompts,1);
  assert.deepEqual(cancelled.saves,[{force:false,base:sha(earlier),conflict:true,disk:sha(original)}]);
  await editor('discard');
  assert.deepEqual(disk(),committed);
  log('lateRegistration',{warning:true,refocus:0,cancelled:true,disk:committed});
  return committed;
}

// Only this known fixture file, between two independent draft sessions.
// Keep the exact same timestamp and length through the external replacement.
async function inputCases(before) {
  const name=path.join(root,main), stamp=1700000000, other=original.replace('+ 1','+ 9');
  function verify(content) {
    const st=fs.lstatSync(name,{bigint:true});
    assert.ok(st.isFile() && st.nlink===1n && fs.realpathSync(name)===name);
    assert.deepEqual(fs.readFileSync(name),Buffer.from(content));
    return st.mtimeNs;
  }
  function external(from,to) {
    assert.equal(verify(from),BigInt(stamp)*1000000000n);
    assert.equal(Buffer.byteLength(from),Buffer.byteLength(to));
    fs.writeFileSync(name,to,{flag:'r+'});
    fs.utimesSync(name,stamp,stamp);
    assert.equal(verify(to),BigInt(stamp)*1000000000n);
  }
  verify(original);
  fs.utimesSync(name,stamp,stamp);
  for (const stage of ['keys','ime']) {
    if (input==='manual') log('manualInput',{stage,timeoutSeconds:90,window:'A'});
    await editor(stage);
  }
  const first=await editor('edit');
  assert.equal(first.editor.documentFocus,input==='manual');
  assert.ok(first.editor.domFocus && first.editor.textFocus && first.editor.canUndo);
  const away=await editor('away');
  assert.ok(away.dirty && away.background && away.held && away.raw===sha(original));
  assert.deepEqual([away.clicks,away.burst,away.extraIO],[10,8,0]);
  assert.deepEqual(disk(),before);
  external(original,other);
  const back=await editor('back');
  assert.ok(back.changed && back.rawBase===sha(original) && back.sameTime);
  assert.deepEqual(back.io,['stat','read','stat','read']);
  assert.deepEqual(back.hashes,[sha(original),sha(other)]);
  assert.equal(back.receipts.length,first.receipts.length);
  assert.ok(back.editor.backup && back.editor.canUndo && back.editor.canRedo && back.editor.textFocus);
  const cancelled=await editor('cancel');
  assert.equal(cancelled.prompts,1);
  assert.deepEqual(cancelled.saves,[{force:false,base:sha(original),conflict:true,disk:sha(other)}]);
  await editor('discard');
  external(other,original);
  assert.deepEqual(disk(),before);
  log('inputCases',{input,clicks:away.clicks,burst:away.burst,io:back.io,sameTime:back.sameTime});
}

async function selected(projectId,before) {
  const scope=await createDraft(projectId),{sessionId}=scope;
  async function snapshot() {
    const s=await dashboard(),diff=await action('get_diff');
    assert.equal(s.activeProjectId,projectId);
    assert.equal(s.activeSessionId,sessionId);
    assert.equal(diff.projectId,projectId);
    assert.equal(diff.revision,s.vfs.revision);
    assert.equal(s.vfs.dirtyCount,s.vfs.dirtyFiles.length);
    assert.deepEqual(s.vfs.deletedFiles,[]);
    return {revision:diff.revision,diff:sha(diff.diff),files:s.vfs.dirtyFiles.sort(),
      checkpoints:(await action('get_checkpoints')).checkpoints};
  }
  const created=await action('create_checkpoint','lease');
  const draft=await snapshot();
  assert.deepEqual(draft.files,[...files].sort());
  const point=draft.checkpoints.at(-1);
  assert.equal(point.index,created.index);
  assert.equal(point.label,'lease');
  assert.ok(Number.isSafeInteger(point.timestampMs) && point.timestampMs>0);
  assert.equal(point.dirtyCount,2);
  const payload=(state,paths)=>JSON.stringify({...scope,revision:state.revision,paths:paths.join('|')});
  const group=payload(draft,files);
  // The workbench can still be fetching its diff after task_finished. Only
  // retry this read-only preflight, with the original ticket and unchanged draft.
  const busy={ok:false,busy:true,executed:false,committed:0,finalized:false,error:'工程或草稿正在使用，请稍后重试'};
  let audit;
  for (let attempt=1;attempt<=3;attempt++) {
    assert.deepEqual(disk(),before);
    audit=await dispatch('review_changes',group);
    const retry=attempt<3 && equal(audit,busy);
    const passed=audit?.ok===true && audit.committed===0 && audit.report?.blockCount===0;
    log(passed?'review':'reviewFailure',{attempt,retry,revision:draft.revision,diff:draft.diff,result:audit});
    assert.deepEqual(disk(),before);
    if (retry) await delay(50);
    assert.deepEqual(await snapshot(),draft);
    if (!retry) break;
  }
  assert.equal(audit.ok,true,'review_changes');
  assert.ok(audit.committed===0 && audit.report.blockCount===0);
  await editor('edit');
  assert.deepEqual(disk(),before);
  assert.deepEqual(await snapshot(),draft);
  log('before',{paths:files,revision:draft.revision,disk:before,dirty:draft.files.length,reviewBlocks:audit.report.blockCount});
  const result=await dispatch('commit_selected_files',group);
  const after=await snapshot(),bytes=disk();
  const reason=result.error||'';
  log('overlap',{ok:result.ok,committed:result.committed,finalized:result.finalized,
    path:reason.includes(main),editing:/未保存|正在编辑/.test(reason),disk:bytes,
    matchesAgent:bytes.map((hash,i)=>hash===sha(changes[files[i]])),revision:after.revision,
    dirty:after.files.length,diffSame:after.diff===draft.diff,checkpointsSame:equal(after.checkpoints,draft.checkpoints)});
  await editor('inspect');
  assert.equal(result.ok,false,'B must reject an overlapping commit while A is dirty');
  assert.ok(result.committed===0 && result.finalized===false && reason.includes(main) && /未保存|正在编辑/.test(reason));
  assert.deepEqual(bytes,before);
  assert.deepEqual(after,draft);
  const violations=[];
  async function probe(label,state,blocked,clean=false) {
    const {reply:r,untouched,staged}=await observeCheck(scope,state,blocked);
    assert.equal(r.projectId,projectId);
    assert.equal(r.sessionId,sessionId);
    assert.equal(r.revision,state.revision);
    const current=await snapshot();
    await editor(clean?'inspectClean':'inspect');
    log('probe',{label,expectBlocked:blocked,revision:current.revision,diffSame:current.diff===state.diff,
      checkpointsSame:equal(current.checkpoints,state.checkpoints),untouched,staged});
    assert.deepEqual(current,state);
    assert.ok(r.committed===0 && r.finalized===false);
    if (blocked) {
      // Keep running the independent controls only after restoration was proven.
      if (!(untouched && r.ok===false && r.executed===false && r.editing &&
          r.level==='error' && r.conflictShown && r.retained && r.focus)) violations.push(label);
    } else {
      assert.ok(staged && r.ok===true && r.executed===true && r.status==='CHECK_DONE' &&
        r.exitCode===0 && r.successShown && r.cleared,label);
    }
  }
  await probe('registered group',draft,true);
  // /check covers the entire draft. Isolate Peer, then recover both paths
  // from the actual checkpoint before continuing the selected-save tests.
  await action('discard_dirty_file',JSON.stringify({...scope,revision:draft.revision,path:main}));
  const sibling=await snapshot();
  assert.deepEqual(sibling.files,[peer]);
  assert.deepEqual(sibling.checkpoints,draft.checkpoints);
  await probe('unrelated sibling',sibling,false);
  await action('restore_checkpoint',String(point.index));
  const both=await snapshot();
  assert.ok(both.revision>sibling.revision && sibling.revision>draft.revision);
  assert.deepEqual(both,{...draft,revision:both.revision});
  const save=async(state,file)=>{
    const receipt=await action('commit_selected_files',payload(state,[file]));
    assert.ok(receipt.committed===1 && receipt.finalized===true);
    const remaining=await snapshot();
    assert.ok(remaining.revision>state.revision);
    return remaining;
  };
  const rest=await save(both,peer);
  assert.deepEqual(rest.files,[main]);
  assert.equal(rest.checkpoints.at(-1).dirtyCount,1);
  assert.deepEqual(disk(),[sha(changes[peer]),before[1]]);
  await editor('inspect');
  // A second edit has its own undo stop. After just one undo A still
  // owns the first edit, so B must reject even a single-file commit.
  await editor('partial');
  const held=await dispatch('commit_selected_files',payload(rest,[main]));
  const current=await snapshot(),remainingBytes=disk(),error=held.error||'';
  log('partialOverlap',{ok:held.ok,committed:held.committed,finalized:held.finalized,
    path:error.includes(main),editing:/未保存|正在编辑/.test(error),disk:remainingBytes,
    draftSame:equal(current,rest)});
  assert.ok(held.ok===false && held.committed===0 && held.finalized===false &&
    error.includes(main) && /未保存|正在编辑/.test(error));
  assert.deepEqual(current,rest);
  assert.deepEqual(remainingBytes,[sha(changes[peer]),before[1]]);
  await editor('inspect');
  await probe('partial undo',rest,true);
  await editor('undo');
  assert.deepEqual(await snapshot(),rest);
  assert.deepEqual(disk(),[sha(changes[peer]),before[1]]);
  if (restoreBlock) {
    assert.deepEqual(violations,[],'both overlapping checks must reject before the restore control');
    return blockedRestore(scope,rest,snapshot);
  }
  await probe('released same revision',rest,false,true);
  const clean=await save(rest,main);
  // Selected commits remove paths from each snapshot, preserving its identity.
  const empty=draft.checkpoints.map(item=>({...item,dirtyCount:0}));
  const committed=files.map(file=>sha(changes[file]));
  assert.deepEqual(clean.files,[]);
  assert.equal(clean.diff,sha(''));
  assert.deepEqual(clean.checkpoints,empty);
  assert.deepEqual(disk(),committed);
  log('released',{sibling:true,undo:true,committed:2,checkpoints:clean.checkpoints,disk:committed});
  await action('restore_checkpoint',String(point.index));
  const restored=await snapshot();
  assert.ok(restored.revision>clean.revision);
  assert.deepEqual(restored,{...clean,revision:restored.revision});
  assert.deepEqual(disk(),committed);
  log('restored',{index:point.index,revision:restored.revision,dirty:restored.files.length,
    diffEmpty:restored.diff===sha(''),checkpointsSame:equal(restored.checkpoints,empty),disk:disk()});
  assert.deepEqual(violations,[],'overlapping /check must reject before staging and preserve the command with conflict feedback');
}
async function background(before) {
  allowed=true;
  const tick=await action('tick_worker_pool');
  assert.equal(tick.started,true);
  await until('worker review',()=>review,60000);
  assert.deepEqual(disk(),before);
  await editor('edit');
  assert.deepEqual(disk(),before);
  assert.equal(review.destroyed,false);
  log('approve',{paths:files,disk:before,rounds});
  const {reply:state,untouched}=await observeStaging(files,async()=>{
    sse(review,{content:'{"verdict":"APPROVE","issues":[]}'});
    return until('worker finalization',async()=>{
      const s=await dashboard();
      return !s.isTaskRunning && s;
    });
  });
  allowed=false;
  const logs=JSON.stringify(state.logs),bytes=disk();
  const blocked=logs.includes('WORKER_BLOCKED'),ack=logs.includes('WORKER_ACK');
  const marked=/\[x\] T-01/i.test(fs.readFileSync(path.join(root,'TASKS.md'),'utf8'));
  log('worker',{blocked,ack,completed:state.system.completedTasks,marked,disk:bytes,
    matchesAgent:bytes.map((hash,i)=>hash===sha(changes[files[i]]))});
  await editor('inspect');
  assert.deepEqual(bytes,before,'Worker must recheck A before writing source and tests');
  assert.ok(untouched,'Worker must reject before staging after approval');
  assert.ok(blocked && !ack && !marked && state.system.completedTasks===0 && rounds===3);
  assert.ok(/WORKER_BLOCKED[^"]*(未保存|正在编辑|文件冲突)/.test(logs));
}

async function beforeVerification(before) {
  const taskFile=path.join(root,'TASKS.md'),plan=fs.readFileSync(taskFile,'utf8');
  const tests=path.join(root,'tests');
  assert.deepEqual(before,[sha(original),null]);
  assert.ok(!fs.existsSync(tests) && plan.startsWith('- [ ] T-01:'));
  const {activeSessionId}=await action('select_task','1');
  const tick=async()=>{
    allowed=true;
    assert.equal((await action('tick_worker_pool')).started,true);
  };
  if (early==='auto') {
    await tick();
    await until('worker patch checks',()=>autoReady,60000);
  }
  const edited=await editor('edit');
  assert.ok(protocol==='required' && edited.editor.canUndo && edited.editor.textFocus);
  assert.deepEqual(disk(),before);
  const initial=await dashboard(),stats=initial.commandStats;
  assert.equal(initial.activeSessionId,activeSessionId);
  assert.equal(initial.activeTask.id,'T-01');
  assert.equal(initial.isTaskRunning,early==='auto');
  assert.ok(stats.active===0 && Number.isSafeInteger(stats.finished));
  if (early==='auto') assert.ok(stats.finished>=2 && !autoReady.destroyed);
  assert.ok(!fs.existsSync(tests));
  log('beforeVerification',{early,paths:files,registered:edited.receipts.at(-1),stats,disk:before});
  const start=Date.now();
  const {reply:state,untouched}=await observeStaging(files,async()=>{
    try {
      // Start the scheduler once. Only SafeExec commands count as verification launches.
      if (early==='auto') sse(autoReady,{content:'done'});
      else await tick();
      return await until('worker exit',async()=>{
        const s=await dashboard();
        return !s.isTaskRunning && s;
      },60000);
    } finally { allowed=false; }
  });
  const task=state.activeTask,flow=state.liveFlow,commands=state.commandStats;
  const verify=task.steps.find(s=>s.actionType==='verify'),commit=task.steps.find(s=>s.actionType==='commit');
  const tools=state.context.entries.map(e=>e.toolName).filter(Boolean);
  const blocked=state.logs.filter(line=>line.includes('[WORKER_BLOCKED]'));
  const afterPlan=fs.readFileSync(taskFile,'utf8');
  log('workerExit',{elapsedMs:Date.now()-start,rounds,audits,reworks,tools,blocked,commands,
    launches:commands.finished-stats.finished,running:state.isTaskRunning,flow:flow.stage,
    task:task.id,state:task.state,assigned:task.assignedWorker,verify:verify.status,commit:commit.status,
    completed:state.system.completedTasks,evidence:task.evidenceKind||null,mark:afterPlan.slice(0,5),
    testsDirectory:fs.existsSync(tests),untouched});
  await editor('inspect');
  const b=hosts.get('B');
  b.pending.res.end('workerNotice');
  b.pending=null;
  const notice=await report(b,'workerNotice');
  await editor('undo');
  assert.deepEqual(disk(),before);
  assert.equal(state.activeSessionId,activeSessionId);
  assert.equal(task.id,'T-01');
  assert.equal(afterPlan,plan.replace('- [ ]','- [!]'));
  assert.ok(task.state==='FAILED' && task.assignedWorker===0 && commit.status==='failed' &&
    !task.evidenceKind && state.system.completedTasks===0 && !state.logs.some(line=>line.includes('WORKER_ACK')));
  assert.equal(blocked.length,1);
  assert.ok(flow.stage==='blocked' && flow.taskId===1 && tools.includes('WORKER_BLOCKED'));
  assert.equal(notice.line,blocked[0]);
  const conflict=text=>text.includes(main) && /未保存|正在编辑/.test(text);
  const checks={
    expectedRounds:rounds===(early==='first'?1:2),
    noStaging:untouched && !fs.existsSync(tests),
    noLaunch:commands.active===0 && commands.finished===stats.finished && commands.peak===stats.peak,
    noAudit:audits===0 && !tools.some(name=>name.startsWith('auditor_')),
    noRework:reworks===0 && !tools.includes('gate_rework'),
    noPass:verify.status!=='completed',
    feedback:[notice.line,flow.detail,commit.summary].every(conflict)
  };
  log('workerChecks',checks);
  assert.deepEqual(Object.keys(checks).filter(key=>!checks[key]),[],'block before automatic worker verification');
}
async function run() {
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  let closed=true;
  try {
    const html=prepare(),before=disk();
    await checkJournalWatch();
    assert.deepEqual(disk(),before);
    log('originals',{files,before});
    const a=await launch('A',html),b=await launch('B',html);
    assert.ok(a.process.pid!==b.process.pid && a.url.origin!==b.url.origin);
    const initial=await dashboard();
    assert.equal(initial.vfs.dirtyCount,0);
    if (early) await beforeVerification(before);
    else if (worker) await background(before);
    else {
      const baseline=delayed()?await firstRegistration(initial.activeProjectId,before):before;
      if (input) await inputCases(baseline);
      await selected(initial.activeProjectId,baseline);
    }
    assert.notEqual(protocol,'legacy15','Legacy demonstration cannot certify native registration');
    if (failure) throw failure;
  } finally {
    for (const host of [...hosts.values()].reverse()) if (!await close(host)) closed=false;
    server.close();
    server.closeAllConnections();
  }
  assert.ok(closed,'native windows must exit normally');
  log('pass',{mode,early,restoreBlock,input});
}
run().catch(err=>{console.error(err.stack);process.exitCode=1;});
