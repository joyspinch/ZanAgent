'use strict';
// node tests/editor.recovery-shared.cjs  (exclusive Windows desktop, packaged development bin)
// Optional single-case argument: claim | capacity | disabled | failed | failed-shrink[-pending] | lost[-capacity][-get]
// With native check_put: lost-update[-capacity] | lost-discard[-capacity]
// Same Windows user. This exercises workbench cooperation, not an OS access boundary.
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {createHash,randomBytes}=require('node:crypto');
const fs=require('node:fs'), path=require('node:path'), http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const mode=process.argv[2]??'live';
const log=(event,fields={})=>console.log(JSON.stringify({time:new Date().toISOString(),event,...fields}));
const id=()=>randomBytes(16).toString('hex');
const temp=fs.realpathSync(require('node:os').tmpdir()), dir=path.join(temp,'zan-project-check-'+id());
const bin=path.resolve(__dirname,'../bin'), sdk=path.join(bin,'sdk'), exe=path.join(dir,'bin/ZanAgent.exe');
const root=path.join(dir,'project').replaceAll('\\','/'), other=root.replace(/\/project$/,'/other');
const shared=path.join(dir,'shared'),profile=path.join(shared,'.zan-workbench'),nonce=id(),hosts=new Map();
const source={A:'src/Invoice.zan',B:'src/Peer.zan'};
const invoice='class Invoice { public int Price() { return 1; } } // 积分\r\n';
const peer='class Peer { public int Rate() { return 1; } } // 保留\r\n';
const files={'zan.proj':'name = Shared\ntype = console\nentry = src/App.zan\ncapabilities = []\n',
  'src/App.zan':'class App { public static void Main() {} }\n',[source.A]:'\uFEFF'+invoice,[source.B]:peer};
const expected={A:invoice.replace('1;','12;'),B:peer.replace('1;','17;')};
const draftFile=(project,key)=>path.join(profile,'recovery',sha(project),key+'.draft');
const foreign={id:id(),root:other,path:source.A,base:sha(invoice),content:'// legacy sibling\n',time:String(Date.now())};
const foreignBody=JSON.stringify(foreign), foreignVersion=sha(foreignBody), foreignFile=draftFile(other,foreign.id);
const foreignBytes=Buffer.from(foreignVersion+'\n'+foreignBody);
const pwsh=(script,vars={})=>execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],
  {env:{...process.env,...vars},encoding:'utf8',windowsHide:true,timeout:20000}).trim();
function exclusive() {
  const count=Number(pwsh(`$ErrorActionPreference='Stop'
    @(Get-CimInstance -ClassName Win32_Process | Where-Object {
      $_.Name -eq 'ZanAgent.exe' -or $_.CommandLine -match 'zan-project-check-[0-9a-f]{32}' -or
      $_.ExecutablePath -match 'zan-project-check-[0-9a-f]{32}'
    }).Count`));
  log('preflight',{running:count});
  return count===0;
}
function originals() {
  for (const project of [root,other]) for (const [name,text] of Object.entries(files))
    assert.equal(sha(fs.readFileSync(path.join(project,name))),sha(text),'source changed '+name);
  assert.ok(fs.readFileSync(foreignFile).equals(foreignBytes),'other project draft changed');
}
function prepare() {
  // Same entry extraction and isolated host layout as editor.edit-lease.cjs.
  fs.mkdirSync(path.dirname(exe));
  for (const name of ['ZanAgent.exe','web_assets.bin','WebView2Loader.dll'])
    fs.copyFileSync(path.join(bin,name),path.join(dir,'bin',name),fs.constants.COPYFILE_EXCL);
  const binary=fs.readFileSync(exe),pack=fs.readFileSync(path.join(dir,'bin/web_assets.bin'));
  const offset=binary.indexOf(pack);
  assert.ok(offset>0 && offset===binary.lastIndexOf(pack));
  const blob=pack.map(b=>b^165),tag='<script src="zan-bridge.js">';
  const at=blob.indexOf(tag),start=blob.lastIndexOf('<!DOCTYPE html>',at),end=blob.indexOf('</html>',at);
  assert.ok(at>=0 && at===blob.lastIndexOf(tag) && start>=0 && end>at);
  const html=blob.toString('utf8',start,end+7);
  log('package',{fixture:path.basename(dir),exe:sha(binary),pack:sha(pack),offset,entry:sha(html),
    sdk:fs.readFileSync(path.join(sdk,'VERSION'),'utf8').trim(),test:sha(fs.readFileSync(__filename)),
    probe:sha(fs.readFileSync(path.join(__dirname,'editor.recovery-shared.js')))});
  if (process.env.SHARED_EXPECT_EXE) assert.equal(sha(binary),process.env.SHARED_EXPECT_EXE.toLowerCase());
  for (const project of [root,other]) {
    fs.mkdirSync(path.join(project,'src'),{recursive:true});
    for (const [name,text] of Object.entries(files)) fs.writeFileSync(path.join(project,name),text,{flag:'wx'});
  }
  fs.mkdirSync(path.dirname(foreignFile),{recursive:true});
  fs.writeFileSync(foreignFile,foreignBytes,{flag:'wx'});
  return html.replace(tag,`<script src="shared.js" data-project="${encodeURIComponent(root)}" `+
    `data-role="@ROLE@" data-port="${server.address().port}" data-nonce="${nonce}"></script>`+tag);
}
let failure;
const server=http.createServer(async(req,res)=>{
  try {
    const host=hosts.get(req.url.slice(-1));
    assert.ok(host && req.method==='POST' && req.url===`/${nonce}/${host.role}` && !host.pending);
    const origin=req.headers.origin;
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
    res.setHeader('Access-Control-Allow-Origin',origin);
    const chunks=[];
    for await (const chunk of req) chunks.push(chunk);
    host.pending={res,origin,data:JSON.parse(Buffer.concat(chunks))};
  } catch (e) {
    failure??=e;
    res.writeHead(400);res.end();
  }
});
function send(host,stage,extra) {
  const pending=host.pending;
  host.pending=null;
  pending.res.end(JSON.stringify({stage,...extra}));
}
async function command(host,stage,extra) {
  if (stage!=='ready') send(host,stage,extra);
  const until=Date.now()+30000;
  while (!host.pending || !host.origin) {
    if (failure) throw failure;
    assert.ok(!host.exited && Date.now()<until,`${host.role} waiting for ${stage}`);
    await delay(50);
  }
  const {origin,data}=host.pending;
  assert.ok(origin===host.origin);
  const {id:ignored,...fields}=data;
  log(host.role,fields);
  assert.equal(data.stage,stage);
  return data;
}
async function launch(role,html) {
  const base=path.join(dir,role),web=path.join(base,'web'),env={...process.env};
  for (const name of Object.keys(env)) if (/^(ZAN_|LLM_|WEBVIEW2_|.*_PROXY$)/i.test(name)) delete env[name];
  // No junctions under the save store. With LOCALAPPDATA absent ProjectLocations
  // uses shared HOME, and SDK WebView2.ProfileDir uses the per-window TEMP.
  delete env.LOCALAPPDATA;
  for (const key of ['USERPROFILE','APPDATA','TEMP','ZAN_RUNTIME_CACHE_DIR']) {
    env[key]=path.join(['USERPROFILE','APPDATA'].includes(key)?shared:base,key);
    fs.mkdirSync(env[key],{recursive:true});
  }
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(web,'index.html'),html.replace('@ROLE@',role));
  fs.copyFileSync(path.join(__dirname,'editor.recovery-shared.js'),path.join(web,'shared.js'));
  Object.assign(env,{HOME:shared,TMP:env.TEMP,ZAN_WEBROOT:web,ZAN_AGENT_EXTERNAL_SDK:'1',
    ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,ZAN_TOOLCHAIN_DIR:path.join(sdk,'toolchain'),ZAN_BUILD_CACHE:'0',
    ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),ZAN_PACKAGES_PATH:path.join(sdk,'packages'),
    ZANC_PATH:path.join(sdk,'toolchain/zanc.exe'),ZAN_LSP_PATH:path.join(sdk,'toolchain/zan-lsp.exe'),
    LLM_API_KEY:'',LLM_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,NO_PROXY:'127.0.0.1,localhost'});
  const started=Date.now();
  const child=spawn(exe,[],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','ignore']});
  const host={role,child,started,view:path.join(env.TEMP,'ZanGui','WebView2')};
  hosts.set(role,host);
  child.once('error',error=>{failure??=error;});
  child.once('exit',(code,signal)=>{
    host.ended=Date.now();
    host.exited=true;
    log('exit',{role,pid:child.pid,code,signal});
  });
  let startup='';
  child.stdout.on('data',chunk=>{
    if (host.origin) return;
    startup=(startup+chunk).slice(-8192);
    const match=startup.match(/dev server: (http:\/\/127\.0\.0\.1:\d+)\/\w+\/index\.html/);
    if (match) {host.origin=match[1];startup='';}
  });
  log('launch',{role,pid:child.pid});
  assert.ok((await command(host,'ready')).native);
  assert.equal(fs.realpathSync(host.view),host.view);
  return host;
}
function checkHosts(a,b) {
  if (b) {
    assert.notEqual(a.origin,b.origin);
    assert.notEqual(a.child.pid,b.child.pid);
    assert.notEqual(fs.realpathSync(a.view),fs.realpathSync(b.view));
  }
  const pids=b?[a.child.pid,b.child.pid]:[a.child.pid];
  assert.ok(pids.every(Number.isSafeInteger));
  const rows=JSON.parse(pwsh(`$ErrorActionPreference='Stop'
    $result=foreach ($n in @(${pids.join(',')})) {
      $h=Get-CimInstance Win32_Process -Filter "ProcessId=$n"
      $views=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$n AND Name='msedgewebview2.exe'" |
        Where-Object { $_.CreationDate -ge $h.CreationDate })
      [pscustomobject]@{pid=$n;parent=$h.ParentProcessId;exe=$h.ExecutablePath;start=$h.CreationDate;views=$views.Count}
    }
    ConvertTo-Json -InputObject @($result) -Compress`));
  assert.deepEqual(rows.map(r=>r.pid),pids);
  for (const r of rows) {
    assert.ok(r.parent===process.pid && r.views>0 && fs.realpathSync(r.exe)===exe);
    const host=r.pid===a.child.pid?a:b;
    host.started=Date.parse(r.start);
    assert.ok(Number.isFinite(host.started));
    log('identity',{pid:r.pid,start:r.start,webviewChildren:r.views});
  }
}
function record(row,role,content=expected[role]) {
  assert.match(row.id,/^[a-f0-9]{32}$/);
  assert.match(row.version,/^[a-f0-9]{64}$/);
  const raw=fs.readFileSync(draftFile(root,row.id)),text=raw.toString('utf8');
  assert.equal(text.slice(0,65),row.version+'\n');
  assert.equal(sha(raw.subarray(65)),row.version);
  const doc=JSON.parse(text.slice(65));
  assert.ok(doc.root===root && doc.id===row.id && doc.path===source[role] && doc.content===content);
  assert.equal(doc.base,sha(role==='A'?invoice:peer));
  assert.equal(doc.rawBase,sha(files[source[role]]));
  assert.equal(row.typed,sha(doc.content));
  return sha(raw);
}
function rejected(reply,reason) {
  assert.ok(reply.ok===false && reply[reason]===true && reply.payload===false,`expected ${reason} rejection without data`);
}
function draftBytes(row) {
  const file=draftFile(root,row.id);
  assert.ok(!fs.existsSync(file+'.part'),'unexpected draft staging file');
  return fs.existsSync(file)?sha(fs.readFileSync(file)):null;
}
async function finish(host,crash=false) {
  if (host.exited) return;
  if (!crash && host.pending) send(host,'close');
  if (!crash) for (let i=0;i<80 && !host.exited;i++) await delay(100);
  const forced=!host.exited;
  if (forced) {
    // Only this ChildProcess handle, never a PID lookup or an image-wide kill.
    assert.ok(host.child.pid && host.child.kill());
    for (let i=0;i<50 && !host.exited;i++) await delay(100);
  }
  assert.ok(host.exited && forced===crash && (crash || host.child.exitCode===0),host.role+' unexpected shutdown');
}
async function scenario() {
  const html=prepare(),a=await launch('A',html),b=await launch('B',html);
  checkHosts(a,b);
  const own=await command(b,'edit'), ownBytes=record(own,'B');
  const row=await command(a,'edit'), aBytes=record(row,'A');
  assert.notEqual(row.id,own.id);
  const ref={id:row.id,version:row.version};
  const overwrite={id:row.id,base:sha(invoice),rawBase:sha(files[source.A])};
  const verifyCopies=phase=>{
    const actual=draftBytes(row),peerActual=draftBytes(own);
    log('copies',{phase,expected:aBytes,actual,peerExpected:ownBytes,peerActual});
    originals();
    assert.equal(peerActual,ownBytes);
    return actual===aBytes;
  };
  originals();
  const live=await command(b,'live',ref);
  const kept=verifyCopies('legacy-get-drop');
  // Never recreate a lost draft. Preserve the old get/drop failure through
  // host death even if an older binary has already removed the original.
  if (kept) {
    const active=await command(b,'overwrite',overwrite);
    assert.ok(verifyCopies('live-put'),'put replaced a live draft');
    rejected(active.put,'used');
  }
  const beforeKill=await command(a,'intact');
  assert.ok(beforeKill.typed===row.typed && beforeKill.modelVersion===row.modelVersion && beforeKill.puts===1);
  assert.equal(record(own,'B'),ownBytes);
  originals();
  log('before-crash',{kept,peerKept:true,originals:true,unchangedInput:true,readMatches:live.readHash===row.typed});
  assert.ok(!a.exited && !b.exited);
  await finish(a,true);
  const released=await command(b,'released',ref);
  originals();
  assert.equal(record(own,'B'),ownBytes);
  assert.ok(!live.listed && !live.uiListed && live.options===0 && live.get===false && !live.read &&
    live.drop===false && kept,'B must neither list, read nor retire A’s live recovery copy');
  rejected(live.legacyGet,'used');
  rejected(live.legacyDrop,'used');
  assert.ok(released.visible && released.exact,'the same B must see the original version after A exits');
  assert.equal(record(row,'A'),aBytes);
  const orphan=await command(b,'overwrite',overwrite);
  assert.ok(verifyCopies('orphan-put'),'put replaced the orphan before recovery');
  rejected(orphan.put,'exists');
  const stale=await command(b,'stale',ref);
  assert.ok(verifyCopies('stale-get-drop'),'obsolete version changed the orphan');
  rejected(stale.get,'changed');
  rejected(stale.drop,'changed');
  assert.equal(stale.original,row.typed);
  assert.equal(stale.base,overwrite.base);
  assert.equal(stale.rawBase,overwrite.rawBase);
  const restored=await command(b,'restore',{...ref,other,foreign:{id:foreign.id,version:foreignVersion}});
  // HTML textarea.value normalizes CRLF. Check unmodified bytes in Monaco separately.
  assert.equal(restored.preview,sha(expected.A.replaceAll('\r\n','\n')));
  assert.equal(restored.restored,row.typed);
  assert.equal(restored.own,own.typed);
  assert.ok(restored.otherRejected && restored.ownIntact);
  assert.ok(restored.retiredAfterAck && restored.id!==row.id && restored.id!==own.id);
  const adoptedBytes=record(restored,'A');
  assert.equal(draftBytes(row),null);
  assert.equal(record(own,'B'),ownBytes);
  log('adopted',{adoptedBytes,base:stale.base,rawBase:stale.rawBase,oldRemoved:true,peerUnchanged:true});
  originals();
  assert.ok(!b.exited);
  await finish(b);
  originals();
  assert.deepEqual(fs.readdirSync(path.dirname(draftFile(root,row.id))).filter(f=>/\.draft(?:\.part)?$/.test(f)),[]);
}
// Seed a valid, unowned copy before either process starts. Use the on-disk
// format so the test itself never acquires an owner handle through a put.
function seedDrafts(count) {
  const peers=new Map(),folder=path.dirname(draftFile(root,'unused'));
  fs.mkdirSync(folder,{recursive:true});
  let original;
  const now=Date.now();
  for (let i=0;i<count;i++) {
    const key=id(),name=i?`src/Reserve${i}.zan`:source.A;
    const text=i?`class Reserve${i} {}\r\n`:invoice;
    if (i) fs.writeFileSync(path.join(root,name),text,{flag:'wx'});
    const content=i?text+`// ${i}\r\n`:expected.A;
    const body=JSON.stringify({id:key,root,path:name,base:sha(text),rawBase:sha(i?text:files[source.A]),
      content,time:String(now-i)});
    const version=sha(body),raw=Buffer.from(version+'\n'+body);
    fs.writeFileSync(draftFile(root,key),raw,{flag:'wx'});
    if (i) peers.set(key,{name,text,raw});
    else original={id:key,version,typed:sha(content)};
  }
  const bytes=record(original,'A');
  function verify(label) {
    originals();
    const entries=fs.readdirSync(folder);
    assert.ok(!entries.some(name=>name.endsWith('.part')),'staging file retained');
    for (const [key,{name,text,raw}] of peers) {
      assert.ok(fs.readFileSync(draftFile(root,key)).equals(raw),'unrelated copy changed');
      assert.equal(sha(fs.readFileSync(path.join(root,name))),sha(text),'unrelated source changed');
    }
    const targets=entries.filter(n=>n.endsWith('.draft')&&!peers.has(n.slice(0,-6)));
    const kept=draftBytes(original)===bytes;
    log('store',{label,kept,peers:peers.size,targets:targets.length,sourceUnchanged:true});
    return {kept,targets};
  }
  return {original,verify};
}
async function preview(host,row,count,content,disable=false) {
  const result=await command(host,'preview',{id:row.id,version:row.version,disable});
  assert.equal(result.count,count);
  assert.equal(result.version,row.version);
  assert.equal(result.preview,sha(content.replaceAll('\r\n','\n')));
  assert.equal(result.typed,sha(content));
  assert.equal(result.base,sha(invoice));
  assert.equal(result.rawBase,sha(files[source.A]));
  assert.equal(result.disabled,mode==='disabled');
}
async function recoverOrphan() {
  const html=prepare(),capacity=mode==='capacity',count=capacity?32:1;
  const pending=mode==='failed-shrink-pending';
  const {original,verify}=seedDrafts(count);
  const a=await launch('A',html);
  let b=capacity || pending?null:await launch('B',html);
  checkHosts(a,b);
  await preview(a,original,count,expected.A,mode==='disabled');
  if (mode==='claim') await preview(b,original,count,expected.A);
  const shrink=mode==='failed-shrink',failed=mode==='failed' || shrink || pending;
  const adopted=await command(a,'accept',{mode:failed?'failed':mode,delayRejection:pending});
  assert.equal(adopted.restored,original.typed);
  const edited=expected.A.replace('12;','123;');
  if (!failed) assert.equal(adopted.typed,sha(edited));
  else assert.notEqual(adopted.typed,original.typed);
  let next=original,content=expected.A,persisted;
  if (pending) {
    const line='// '+'测'.repeat(90)+'\r\n';
    assert.ok(adopted.claimed && adopted.sent===1 && adopted.oversize && adopted.ok===false &&
      adopted.stored===false && adopted.rejectionHeld && adopted.typed===sha(line.repeat(4000)+expected.A),
      'native size rejection was not held');
    const rejectedStore=verify('rejected-before-delivery');
    assert.ok(rejectedStore.kept && rejectedStore.targets.length===1);
    const smaller=await command(a,'shrink');
    content=line+expected.A;
    assert.ok(smaller.rejectionHeld && smaller.sent===1 && smaller.previous===adopted.typed &&
      smaller.typed===sha(content),'new input must precede delivery of the old rejection');
    const queued=verify('smaller-before-delivery');
    assert.ok(queued.kept && queued.targets.length===1);
    next=await command(a,'release-rejection');
    assert.ok(next.rejectionReturned && next.checks===0 && next.sent===2 && next.ok && next.retiredAfterAck &&
      next.acceptedWrites===1 && next.nativeRejections===1 &&
      next.previous===adopted.typed && next.typed===smaller.typed && next.id!==original.id &&
      next.version!==original.version,'only the smaller edit may be published after rejection');
    const store=verify('pending-shrink-confirmed');
    assert.ok(!store.kept && draftBytes(original)===null && store.targets.length===1);
    persisted=record(next,'A',content);
    log('shrunk',{bytes:persisted,version:next.version,
      acceptedWrites:next.acceptedWrites,nativeRejections:next.nativeRejections});
    const state=await command(a,'protected');
    assert.ok(state.typed===next.typed && state.sent===2);
  } else if (capacity) {
    const store=verify('full-after-edit');
    assert.equal(store.targets.length,1);
    // Also reopen a failed write on the old package to demonstrate which
    // bytes actually survived. An unchanged old copy cannot pass below.
    if (adopted.ok) {
      assert.ok(adopted.claimed && adopted.replaced && adopted.id===original.id && !store.kept);
      assert.notEqual(adopted.version,original.version);
      record(adopted,'A',edited);
      next=adopted;
      content=edited;
    } else assert.ok(store.kept && adopted.full,'unexpected backup failure');
  } else {
    if (mode==='claim') assert.ok(adopted.held && adopted.sent===0);
    if (failed) assert.ok(adopted.oversize && adopted.ok===false && adopted.warning);
    if (mode==='disabled') assert.ok(adopted.disabled && adopted.sent===0);
    const prior=verify('before-peer');
    assert.ok(prior.kept && prior.targets.length===1);
    if (mode==='claim') {
      const attempt=await command(b,'compete');
      const during=verify('after-second-confirm');
      assert.ok(attempt.rejected && !attempt.dirty && attempt.unchanged && during.kept &&
        during.targets.length===1,'second window accepted an already restored preview or retired its original');
    }
    const locked=await command(b,'locked',{id:original.id,version:original.version});
    const live=verify('after-peer-get-drop');
    assert.ok(!locked.listed && live.kept && live.targets.length===1,'peer could list or remove the adopted original');
    rejected(locked.get,'used');
    rejected(locked.drop,'used');
    assert.ok(adopted.claimed,'missing native claim acknowledgement');
    const state=await command(a,'protected');
    assert.equal(state.typed,adopted.typed);
    assert.equal(state.sent,adopted.sent);
    assert.equal(state.held,adopted.held);
    if (shrink) {
      next=await command(a,'shrink');
      content='// '+'测'.repeat(90)+'\r\n'+expected.A;
      assert.ok(next.previous===adopted.typed && next.typed===sha(content) && next.sent>state.sent);
      assert.ok(next.ok && next.retiredAfterAck && next.id!==original.id && next.version!==original.version);
      const store=verify('after-shrink');
      assert.ok(!store.kept && draftBytes(original)===null && store.targets.length===1);
      log('shrunk',{bytes:record(next,'A',content),version:next.version});
      const peer=await command(b,'locked',{id:next.id,version:next.version});
      assert.ok(!peer.listed);
      rejected(peer.get,'used');
      rejected(peer.drop,'used');
      record(next,'A',content);
      assert.equal((await command(a,'protected')).typed,next.typed);
    }
  }
  assert.ok(!a.exited && !b?.exited);
  await finish(a,true);
  const afterCrash=verify('after-crash');
  assert.equal(afterCrash.targets.length,1);
  const survived=record(next,'A',content);
  if (pending) assert.equal(survived,persisted);
  if (capacity || pending) {
    b=await launch('B',html);
    assert.notEqual(a.view,b.view);
    checkHosts(b);
  }
  await preview(b,next,count,content);
  const reopened=await command(b,'accept',{mode:'reopen'});
  assert.equal(reopened.restored,next.typed);
  if (pending) assert.ok(reopened.typed===sha(content) && reopened.sent===0);
  log('reopened',{mode,expectedPersisted:next.typed,restored:reopened.restored,version:next.version,peers:count-1});
  if (capacity) assert.ok(adopted.ok && reopened.restored===sha(edited),'full store lost the latest edit on restart');
  assert.ok(reopened.claimed,'missing claim after restart');
  verify('before-explicit-discard');
  assert.ok(!b.exited);
  await finish(b);
  assert.equal(verify('after-explicit-discard').targets.length,0);
}
async function discardUpdate(a,html,verify,count,row,content,bytes) {
  function stillHeld(label) {
    assert.equal(verify(label).targets.length,1);
    assert.equal(record(row,'A',content),bytes);
  }
  const cancel=await command(a,'cancel-tab');
  assert.ok(cancel.sent===2 && cancel.typed===row.typed);
  stillHeld('after-cancel');
  const closed=await command(a,'discard-tab');
  assert.ok(closed.closed && closed.sent===2);
  const choice=closed.events.findIndex(e=>e.op==='discard');
  assert.ok(choice>=cancel.events.length && closed.events.slice(choice+1).some(e=>
    e.op==='check_put' && e.lost && e.samePut && e.ok && e.matches),'missing failed check after discard');
  stillHeld('discard-before-verification');
  const b=await launch('B',html);
  checkHosts(a,b);
  const locked=await command(b,'locked',{id:row.id,version:row.version});
  assert.equal(locked.listed,false);
  rejected(locked.get,'used');
  rejected(locked.drop,'used');
  stillHeld('unconfirmed-discard-peer');
  const result=await command(a,'confirm-discard');
  const {events}=result,online=events.findIndex(e=>e.op==='online');
  const drops=events.filter(e=>e.op==='drop');
  assert.ok(result.sent===2 && result.remaining===count-1 && online>=closed.events.length);
  assert.ok(drops.length===1 && drops[0].ok && drops[0].root && drops[0].exact &&
    drops[0].version===row.version && !events.some(e=>e.op==='release') &&
    events.slice(online+1,events.indexOf(drops[0])).some(e=>
      e.op==='check_put' && e.root && e.ok && e.matches && e.samePut && !e.lost),
    'discard must verify the lost update before retiring exactly that version');
  assert.equal(verify('discard-verified').targets.length,0);
  await finish(a);
  const released=await command(b,'discarded',{id:row.id});
  assert.ok(released.absent && released.remaining===count-1);
  await finish(b);
  assert.equal(verify('discard-after-exit').targets.length,0);
}
async function lostReply(update=false) {
  const html=prepare(),capacity=mode.includes('capacity'),count=capacity?32:1;
  const {original,verify}=seedDrafts(count);
  const initial=expected.A.replace('12;','123;'),edited=update?initial.replace('123;','1234;'):initial;
  const latest=update?edited.replace('1234;','12345;'):edited.replace('123;','1234;');
  const a=await launch('A',html);
  checkHosts(a);
  await preview(a,original,count,expected.A);
  const adopted=await command(a,'accept',{mode:update?'update':mode});
  assert.ok(adopted.claimed && adopted.ok && adopted.sent===1 && adopted.restored===original.typed);
  assert.equal(adopted.replaced,capacity);
  assert.equal(adopted.id===original.id,capacity);
  assert.notEqual(adopted.version,original.version);
  if (update) {
    const store=verify('confirmed-adoption');
    assert.ok(!store.kept && store.targets.length===1);
    log('adopted',{bytes:record(adopted,'A',initial),version:adopted.version});
  }
  // The update cases arm the fault only after the initial ACK and retirement.
  const first=update?await command(a,'update'):adopted;
  const ordinal=update?2:1;
  assert.ok(first.ok && first.sent===ordinal && first.id===adopted.id);
  if (update) assert.notEqual(first.version,adopted.version);
  const bytes=record(first,'A',edited);
  function checkFirst(label) {
    const {kept,targets}=verify(label);
    assert.equal(kept,!capacity && !update);
    assert.equal(targets.length,capacity || update?1:2);
    assert.equal(record(first,'A',edited),bytes);
    log('confirmed-on-disk',{label,bytes,version:first.version,ordinal,inPlace:capacity || update});
  }
  checkFirst('before-lost-ack');
  const outage=await command(a,'lose');
  const firstPut=outage.events.findIndex(e=>e.op==='put');
  if (update) assert.equal(firstPut,0);
  else assert.ok(firstPut>0 && outage.events.slice(0,firstPut).some(e=>e.op==='claim' && e.ok && e.root));
  const [write,...reads]=outage.events.slice(firstPut);
  assert.ok(write.op==='put' && write.write===ordinal && write.fromOriginal===!update && write.root && write.lost &&
    write.ok && write.typed===first.typed && write.version===first.version);
  if (update) assert.ok(write.prior===adopted.version && reads.some(e=>e.op==='check_put' &&
    e.lost && e.samePut && e.ok && e.matches),'update must check its own putId and version');
  assert.ok(outage.sent===ordinal && outage.typed===first.typed && reads.every(e=>e.root &&
    ['list','get','check_put'].includes(e.op)) && reads.some(e=>e.lost && e.ok && e.matches &&
      (e.op==='check_put' ? e.samePut : e.op===(mode.endsWith('-get')?'get':'list'))),
    'missing real failed first readback');
  checkFirst('after-failed-readback');
  if (mode.startsWith('lost-discard')) return discardUpdate(a,html,verify,count,first,edited,bytes);
  const second=await command(a,'continue');
  assert.equal(second.typed,sha(latest));
  const input=second.events.findIndex(e=>e.op==='input');
  const writes=second.events.filter(e=>e.op==='put');
  assert.ok(input>=outage.events.length && second.sent===writes.length+ordinal-1 && writes.length>=2 &&
    writes.slice(1).every(e=>e.order>input+1 && e.root && !e.lost) && writes.at(-1).typed===second.typed &&
    writes.at(-1).ok===second.ok && writes.at(-1).version===second.version,'wrong write order or text');
  if (update) {
    assert.ok(second.sent===3 && writes[1].prior===first.version && !writes[1].fromOriginal &&
      second.events.slice(input+1,second.events.indexOf(writes[1])).some(e=>
        e.op==='check_put' && e.root && e.samePut && e.matches && e.ok && !e.lost),
      'latest write did not use the verified update version');
  }
  // Derive which revision actually survived from disk, including on a red run.
  // Never seed, repair, or replay a write in order to complete the restart.
  const before=verify('after-continued-input');
  const rows=before.targets.sort().map(name=>{
    assert.match(name,/^[a-f0-9]{32}\.draft$/);
    const key=name.slice(0,-6),raw=fs.readFileSync(draftFile(root,key));
    const {content}=JSON.parse(raw.subarray(65));
    assert.ok([expected.A,edited,latest].includes(content),'unexpected draft body');
    const row={id:key,version:raw.toString('utf8',0,64),typed:sha(content)};
    return {...row,content,bytes:record(row,'A',content)};
  });
  const next=rows.find(r=>r.content===latest) || rows.find(r=>r.content===edited);
  assert.ok(next,'no adopted backup survived');
  const confirmed=second.ok && second.id===next.id && second.version===next.version &&
    next.version!==first.version && next.typed===second.typed;
  log('persisted',{confirmed,latest:second.typed,actual:next.typed,bytes:next.bytes,
    stillFirst:next.bytes===bytes,originalKept:before.kept,targets:rows.length});
  assert.ok(!a.exited);
  await finish(a,true);
  assert.deepEqual(verify('after-crash').targets.sort(),before.targets);
  for (const row of rows) assert.equal(record(row,'A',row.content),row.bytes);
  const b=await launch('B',html);
  assert.notEqual(a.view,b.view);
  checkHosts(b);
  await preview(b,next,count-1+rows.length,next.content);
  const reopened=await command(b,'accept',{mode:'reopen'});
  assert.ok(reopened.claimed && reopened.restored===next.typed && reopened.typed===next.typed);
  log('reopened',{mode,expectedPersisted:second.typed,restored:reopened.restored,
    version:next.version,latest:reopened.restored===second.typed,peers:count-1});
  assert.ok(!b.exited);
  await finish(b);
  const remaining=verify('after-explicit-discard');
  assert.ok(confirmed && reopened.restored===second.typed,
    'latest edit missing after lost put ACK and failed first readback');
  assert.ok(!second.warning && rows.length===1 && next.id===first.id && !before.kept,
    'stale backup, duplicate or warning after confirmed update');
  assert.equal(remaining.targets.length,0,'explicit discard left a draft');
}
// Accept only a fresh directory marked by this invocation. All path checks
// and the single removal run together in PowerShell. No prior-run cleanup.
function cleanOwnedFixture(created) {
  const lifetimes=[...hosts.values()].map(h=>{
    assert.ok(h.exited && h.child.pid && h.started<=h.ended);
    return {pid:h.child.pid,start:h.started,end:h.ended};
  });
  const current=fs.lstatSync(dir,{bigint:true});
  assert.ok(path.dirname(dir)===temp && fs.realpathSync(dir)===dir && current.isDirectory() &&
    current.dev===created.dev && current.ino===created.ino && current.birthtimeNs===created.birthtimeNs,
    'fixture identity changed');
  pwsh(String.raw`
    $ErrorActionPreference='Stop'
    $fixture=Get-Item -LiteralPath $env:SHARED_TEST_DIR -Force
    $parent=(Resolve-Path -LiteralPath $env:TEMP).Path
    if (!$fixture.PSIsContainer -or $fixture.FullName -cne $env:SHARED_TEST_DIR -or
        $fixture.Parent.FullName -ne $parent -or $fixture.Name -cnotmatch '^zan-project-check-[a-f0-9]{32}$' -or
        ($fixture.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unverified fixture directory' }
    # Always block a process referencing the actual directory, even if detached.
    # Windows may reuse a PID or retain an older process's numeric parent PID.
    $lives=ConvertFrom-Json -InputObject $env:SHARED_TEST_LIFETIMES -NoEnumerate
    $directory=[regex]::Escape($fixture.FullName)+'(?=[\\"\s]|$)'
    foreach ($p in (Get-CimInstance Win32_Process)) {
      if (([string]$p.ExecutablePath).Replace('/','\') -match $directory -or
          ([string]$p.CommandLine).Replace('/','\') -match $directory) { throw 'Fixture directory in use' }
      foreach ($life in $lives) {
        if ($p.ProcessId -ne $life.pid -and $p.ParentProcessId -ne $life.pid) { continue }
        if (!$p.CreationDate) { throw 'Unknown process lifetime' }
        $born=([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()
        if ($born -ge $life.start -and $born -le $life.end) { throw 'Fixture processes still running' }
      }
    }
    # Inspect each entry before descending. Never follow a link to inspect its target.
    $folders=[Collections.Generic.Stack[string]]::new()
    $folders.Push($fixture.FullName)
    while ($folders.Count) {
      foreach ($entry in (Get-ChildItem -LiteralPath $folders.Pop() -Force)) {
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $entry.LinkType -or
            !$entry.FullName.StartsWith($fixture.FullName+'\',[StringComparison]::Ordinal)) {
          throw 'Linked or out-of-scope fixture entry'
        }
        if ($entry.PSIsContainer) { $folders.Push($entry.FullName) }
      }
    }
    $final=Get-Item -LiteralPath $env:SHARED_TEST_DIR -Force
    if ($final.FullName -cne $fixture.FullName -or $final.CreationTimeUtc -ne $fixture.CreationTimeUtc -or
        ($final.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [IO.File]::ReadAllText((Join-Path $final.FullName '.owner')) -cne $env:SHARED_TEST_OWNER) {
      throw 'Fixture changed or unverified owner'
    }
    Remove-Item -LiteralPath $fixture.FullName -Recurse -Force -ErrorAction Stop
  `,{SHARED_TEST_DIR:dir,SHARED_TEST_OWNER:nonce,SHARED_TEST_LIFETIMES:JSON.stringify(lifetimes)});
  assert.ok(!fs.existsSync(dir));
}
async function run() {
  assert.equal(process.platform,'win32');
  const lost=/^lost(?:-capacity)?(?:-get)?$/.test(mode);
  const update=/^lost-(update|discard)(?:-capacity)?$/.test(mode);
  assert.ok(process.argv.length<=3 && (lost || update ||
    ['live','claim','capacity','disabled','failed','failed-shrink','failed-shrink-pending'].includes(mode)));
  while (!exclusive()) await delay(3000);
  fs.mkdirSync(dir);
  const created=fs.lstatSync(dir,{bigint:true});
  fs.writeFileSync(path.join(dir,'.owner'),nonce,{flag:'wx'});
  let error;
  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    log('case',{mode});
    if (mode==='live') await scenario();
    else if (lost || update) await lostReply(update);
    else await recoverOrphan();
  } catch (e) { error=e; }
  finally {
    for (const host of [...hosts.values()].reverse()) {
      try { await finish(host,mode==='claim' && host.role==='A'); } catch (e) { log('cleanup-error',{role:host.role});error??=e; }
    }
    server.close();
    server.closeAllConnections();
    // WebView2 can still flush profile data after its parent has exited.
    await delay(1200);
    try { cleanOwnedFixture(created); }
    catch (e) { log('cleanup-refused',{fixture:path.basename(dir)});error??=e; }
    log('cleanup',{removed:!fs.existsSync(dir)});
  }
  if (error || failure) throw error || failure;
  log('pass',{sameUser:true,sharedWorkbench:true,independentWebViews:true});
}
run().catch(error=>{console.error(error.stack);process.exitCode=1;});
