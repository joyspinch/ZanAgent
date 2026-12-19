'use strict';
// Windows, from the repository root: node tests/editor.recovery-race.cjs
// Build one isolated console host against the same sources as agent.worker.ps1.
// No desktop, HTTP, package installation, model, or SDK copy.
const assert = require('node:assert/strict');
const {spawn,spawnSync} = require('node:child_process');
const {createHash,randomBytes} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');

const id = () => randomBytes(16).toString('hex');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const log = (event,fields={}) => console.log(JSON.stringify({event,...fields}));
const repo = path.resolve(__dirname,'..'), sdk = path.join(repo,'bin/sdk');
const compiler = path.join(sdk,'toolchain/zanc.exe');
const temp = fs.realpathSync(require('node:os').tmpdir());
const normalize = name => name.replaceAll('\\','/');
const source = 'class App { public static void Main() {} } // 积分\r\n';
const bytes = Buffer.from('\uFEFF'+source);
const baseline = {path:'src/App.zan',base:sha(source),rawBase:sha(bytes)};
const put = (key,content,extra={}) => ({op:'put',id:key,...baseline,content,...extra});
const ref = row => ({id:row.id,version:row.version});
const hosts = [];
let dir,project,other,env;
const at = (...names) => path.join(dir,...names);
const storage = root => at('local','ZanWorkbench','recovery',sha(root));
const draft = (key,root=project) => path.join(storage(root),key+'.draft');
const write = (file,data) => fs.writeFileSync(file,data,{flag:'wx'});
const read = file => fs.readFileSync(file);

function build() {
  const src = path.join(repo,'src');
  const files = fs.readdirSync(src,{recursive:true,withFileTypes:true})
    .filter(entry=>entry.isFile() && entry.name.endsWith('.zan'))
    .map(entry=>path.join(entry.parentPath,entry.name)).filter(file=>file!==path.join(src,'App.zan')).sort();
  assert.ok(files.includes(path.join(src,'workbench','EditorRecovery.zan')));
  const inputs = ['RecoveryRace.zan','WorkerRecovery.zan'].map(name=>path.join(__dirname,'worker',name)).concat(files);
  const digest = () => sha(JSON.stringify(inputs.map(file=>[normalize(path.relative(repo,file)),sha(read(file))])));
  const before = digest();
  log('build',{sdk:read(path.join(sdk,'VERSION')).toString().trim(),compiler:sha(read(compiler)),
    inputs:inputs.length,digest:before,script:sha(read(__filename))});
  const result = spawnSync(compiler,[...inputs,'--auto-stdlib','--pkg-dir',path.join(sdk,'packages'),
    '--no-pkg-gen','-o',at('host.exe')],{cwd:dir,env,windowsHide:true,timeout:300000,encoding:'utf8'});
  if (result.error) throw result.error;
  if (result.status!==0) console.error((result.stdout+result.stderr).replaceAll(dir,'<fixture>'));
  assert.equal(result.status,0,'recovery host compilation');
  assert.equal(digest(),before,'native sources changed during compilation');
  log('compiled',{exe:sha(read(at('host.exe')))});
}

// Atomic handoff, one request per host at a time. No retry on missing replies.
async function launch(role) {
  const channel = at(role);
  fs.mkdirSync(channel);
  const child = spawn(at('host.exe'),[],{cwd:project,env:{...env,ZAN_RACE_ROLE:role},
    windowsHide:true,stdio:'ignore'});
  let sequence=0, failure, done=false;
  child.once('error',err=>{failure=err;});
  const closed = new Promise(resolve=>child.once('close',(code,signal)=>{
    done=true;
    log('exit',{role,pid:child.pid,code,signal});
    resolve(code);
  }));
  const kill = () => {
    if (!done && child.pid && child.exitCode===null && child.signalCode===null && !child.killed) child.kill();
  };
  async function receive(file) {
    const end=Date.now()+20000;
    while (!fs.existsSync(file)) {
      if (failure) throw failure;
      assert.ok(!done && Date.now()<end,`${role} stopped or timed out at ${path.basename(file)}`);
      await delay(2);
    }
    const result=read(file).toString('utf8');
    fs.unlinkSync(file);
    return result;
  }
  function send(packet) {
    const slot=path.join(channel,String(++sequence));
    write(slot+'.tmp',JSON.stringify(packet));
    fs.renameSync(slot+'.tmp',slot+'.req');
    return slot;
  }
  async function exchange(request,flags={}) {
    const slot=send({request:{expectedRoot:project,...request},...flags});
    if (flags.race) await receive(slot+'.armed');
    return async()=>{
      const reply=JSON.parse(await receive(slot+'.reply'));
      fs.unlinkSync(slot+'.req');
      assert.equal(typeof reply.result?.ok,'boolean',`${role} invalid ${request.op} receipt`);
      return reply;
    };
  }
  const host={role,child,kill,closed,exchange,
    async call(request,flags) {
      const collect=await exchange(request,flags);
      return (await collect()).result;
    },
    async finish(crash=false) {
      assert.ok(!done,`${role} exited before shutdown`);
      if (crash) kill();
      else send({stop:true});
      const timer=setTimeout(kill,10000);
      try {
        const code=await closed;
        assert.ok(crash ? child.killed : code===0 && !child.killed,`${role} unexpected exit`);
      } finally { clearTimeout(timer); }
    }};
  hosts.push(host);
  await receive(path.join(channel,'ready'));
  log('ready',{role,pid:child.pid});
  return host;
}

function success(reply,label) {
  assert.ok(reply.ok===true,`${label} refused: ${reply.error||'no reason'}`);
  return reply;
}
function refused(reply,label) {
  assert.ok(reply.ok===false && !['content','claimToken','claimNonce'].some(k=>Object.hasOwn(reply,k)),
    label+' must refuse without a payload');
}
function notStored(reply,label) {
  refused(reply,label);
  assert.equal(reply.stored,false,label+' must explicitly reject before publication');
  assert.ok(reply.error,label+' must explain the rejection');
}
function verify(key,version,content,root=project,legacy=false) {
  assert.match(version,/^[0-9a-f]{64}$/);
  const data=read(draft(key,root)), body=data.subarray(65);
  assert.equal(data.subarray(0,65).toString(),version+'\n');
  assert.equal(sha(body),version);
  const doc=JSON.parse(body);
  assert.ok(doc.root===root && doc.path===baseline.path && doc.id===key && doc.content===content);
  assert.equal(doc.base,baseline.base);
  assert.equal(doc.rawBase,legacy?undefined:baseline.rawBase);
  assert.ok(!Object.hasOwn(doc,'claimToken') && !Object.hasOwn(doc,'claimNonce'),'claim data persisted in draft');
  assert.ok(!Object.hasOwn(doc,'putId'),'receipt identifier persisted in draft');
  assert.ok(!Object.hasOwn(doc,'expectedVersion'),'write precondition persisted in draft');
  return sha(data);
}
function inventory(root=project) {
  const store=storage(root);
  if (!fs.existsSync(store)) return [];
  const names=fs.readdirSync(store).sort();
  assert.ok(!names.some(n=>n.endsWith('.part')),'abandoned temporary draft');
  return names.filter(n=>n.endsWith('.draft')).map(n=>{
    assert.match(n,/^[0-9a-f]{32}\.draft$/);
    return [n,sha(read(path.join(store,n)))];
  });
}
async function list(host,root=project) {
  const result=success(await host.call({op:'list',expectedRoot:root}),'list');
  assert.ok(!result.disabled && result.damaged===0 && Array.isArray(result.items));
  assert.ok(result.items.every(row=>!['claimToken','claimNonce','content'].some(k=>Object.hasOwn(row,k))));
  return result;
}
async function ordinary(host,req) {
  const result=success(await host.call(req),'ordinary put');
  const row={id:req.id,version:result.version};
  if (result.id!==undefined) assert.equal(result.id,row.id);
  verify(row.id,row.version,req.content,req.expectedRoot,req.rawBase===undefined);
  return row;
}
async function compat(a,b) {
  const key=id(), first=put(key,'旧版\r\n');
  delete first.rawBase;
  const old=await ordinary(a,first);
  const copy=success(await a.call({op:'get',...old}),'legacy get');
  assert.ok(copy.content===first.content && copy.base===first.base && copy.rawBase===undefined);
  const current=await ordinary(a,put(key,'当前副本\r\n'));
  assert.notEqual(old.version,current.version);
  for (const op of ['get','drop']) {
    refused(await a.call({op,...old}),'old version '+op);
    refused(await b.call({op,...current}),'peer '+op);
  }
  refused(await b.call(put(key,'peer')),'peer overwrite');
  assert.equal((await list(b)).items.length,0);
  verify(key,current.version,'当前副本\r\n');
  success(await a.call({op:'drop',...current}),'ordinary drop');
  assert.equal(inventory().length,0);
  log('compat',{legacy:true,rawBase:true,staleRejected:true});
}

// Use only the identifiers available before sending put. In particular a full
// store may have written a different id. Never send text or a guessed version.
function inquiry({id,putId,claimToken,originalId,expectedRoot=project}) {
  const req={op:'check_put',expectedRoot,id,putId};
  if (claimToken!==undefined) req.claimToken=claimToken;
  if (originalId!==undefined) req.originalId=originalId;
  return req;
}
async function checkPut(host,req,expected,label) {
  // Check both bytes and file identity so an identical atomic rewrite fails.
  const snapshot=()=>[project,other].map(root=>inventory(root).map(([name,hash])=>{
    const stat=fs.statSync(path.join(storage(root),name),{bigint:true});
    return [name,hash,stat.ino,stat.mtimeNs];
  }));
  const before=snapshot();
  const reply=await host.call(req);
  assert.deepEqual(snapshot(),before,label+' changed local drafts');
  if (!expected) {
    refused(reply,label);
    assert.ok(!['id','version','replacedOriginal','items','base','rawBase'].some(k=>Object.hasOwn(reply,k)),
      label+' exposed a receipt');
    return;
  }
  assert.deepEqual(reply,{ok:true,...ref(expected),replacedOriginal:expected.replacedOriginal},label);
}
async function ordinaryChecks(a,b) {
  assert.equal((await list(a)).checkPutSupported,true);
  const key=id(),first=put(key,'普通回执一\r\n',{putId:id()}),q=inquiry(first);
  await checkPut(a,q,null,'never sent');
  notStored(await a.call({...first,putId:'A'.repeat(32)}),'uppercase putId');
  assert.equal(inventory().length,0);
  const row=await ordinary(a,first),saved=read(draft(key));
  const expected={...row,replacedOriginal:false};
  await checkPut(a,q,expected,'ordinary receipt');
  await checkPut(b,q,null,'other host with same identifiers');
  await checkPut(a,{...q,id:id()},null,'wrong target');
  await checkPut(a,{...q,putId:id()},null,'unknown put');
  refused(await a.call({...first,content:'同一 putId 的另一份正文'}),'different bytes with same putId');
  await checkPut(a,q,expected,'repeat read after misses');
  const second=put(key,'普通回执二\r\n',{putId:id()}),latest=inquiry(second);
  const next=await ordinary(a,second);
  assert.notEqual(next.version,row.version);
  await checkPut(a,q,null,'expired ordinary receipt');
  await checkPut(a,latest,{...next,replacedOriginal:false},'latest ordinary receipt');
  // Restore a different, fully valid draft of this id as an external writer.
  // A cached receipt or an existence check cannot establish the current bytes.
  const current=read(draft(key));
  fs.writeFileSync(draft(key),saved);
  verify(key,row.version,first.content);
  await checkPut(a,latest,null,'external version replaced latest');
  await checkPut(a,q,null,'external bytes cannot resurrect an old receipt');
  fs.writeFileSync(draft(key),current);
  const legacy=await ordinary(a,put(key,'无 putId 的旧协议\r\n'));
  await checkPut(a,latest,null,'legacy write supersedes tracked receipt');
  success(await a.call({op:'drop',...legacy}),'ordinary legacy cleanup');
  assert.equal(inventory().length,0);
  log('check_put',{kind:'ordinary',peerRejected:true,externalVersionRejected:true,legacy:true});
}

async function versionedChecks(a,b) {
  assert.equal((await list(a)).putVersionSupported,true);
  const key=id(), file=draft(key);
  const request=(text,expectedVersion)=>put(key,text,{putId:id(),expectedVersion});
  const first=request('首稿 A\r\n','');
  for (const bad of [null,false,0,{},[],key,'A'.repeat(64)]) {
    notStored(await a.call({...first,expectedVersion:bad}),'malformed ordinary version');
  }
  refused(await a.call(request('missing',sha('missing'))),'update without a target');
  assert.deepEqual(inventory(),[]);
  const replay=async(req,ack)=>{
    const prior=fs.statSync(file,{bigint:true});
    assert.deepEqual(await a.call(req),{ok:true,...ack,replacedOriginal:false},'exact retry');
    const after=fs.statSync(file,{bigint:true});
    assert.deepEqual([after.ino,after.mtimeNs],[prior.ino,prior.mtimeNs],'retry republished draft');
  };
  const row=await ordinary(a,first), saved=read(file);
  await replay(first,row);
  refused(await a.call(request('duplicate create','')),'create-only over owned draft');
  refused(await b.call(request('peer',row.version)),'known version is not ownership');
  refused(await a.call({...first,expectedVersion:row.version}),'reused putId with new precondition');
  const second=request('新稿 B\r\n',row.version);
  const next=await ordinary(a,second), current=read(file);
  assert.notEqual(next.version,row.version);
  await replay(second,next);
  for (const [label,late] of [
    ['delayed A after B',first],
    ['competing update from A',request('late',row.version)],
    ['different path with current version',{...request('move',next.version),path:'src/Other.zan'}],
    ['stale drop',{op:'drop',...row}]
  ]) {
    refused(await a.call(late),label);
    assert.ok(current.equals(read(file)),label+' changed B');
  }
  await checkPut(a,inquiry(first),null,'A cannot reclaim B');
  await checkPut(a,inquiry(second),{...next,replacedOriginal:false},'B receipt after stale traffic');
  fs.writeFileSync(file,saved);
  const update=request(second.content,next.version);
  for (const req of [second,update,request('wrong lease',row.version),put(key,'legacy external overwrite')]) {
    refused(await a.call(req),'valid external replacement must survive put');
    assert.ok(saved.equals(read(file)),'external bytes lost');
  }
  await checkPut(a,inquiry(update),null,'unpublished update');
  fs.writeFileSync(file,current);
  notStored(await a.call(request('积'.repeat(350000),next.version)),'oversized ordinary update');
  success(await a.call({op:'configure',disabled:true}),'disable');
  notStored(await a.call(update),'disabled ordinary update');
  success(await a.call({op:'configure',disabled:false}),'enable');
  assert.ok(current.equals(read(file)));
  const same=await ordinary(a,update);
  assert.notEqual(same.version,next.version,'identical body, distinct publication');
  await replay(update,same);
  await checkPut(a,inquiry(update),{...same,replacedOriginal:false},'same text receipt');
  refused(await a.call(second),'delayed update after newer publication');
  const noToken=put(key,'版本保护不依赖回执标识',{expectedVersion:same.version});
  const last=await ordinary(a,noToken);
  await replay(noToken,last);
  success(await a.call({op:'drop',...last}),'versioned cleanup');
  refused(await a.call(noToken),'update cannot recreate a dropped draft');
  assert.deepEqual(inventory(),[]);
  log('ordinaryVersion',{delayedCreate:true,delayedUpdate:true,externalProtected:true,
    sameText:true,exactRetry:true,explicitRefusals:true});
}

async function capacity(a,b) {
  // Keep one of B's ordinary records for crash recovery at full capacity.
  const original=await ordinary(b,put(id(),'original\r\n'));
  const seeds=[];
  const switchId=id();
  for (let i=0;i<30;i++) seeds.push(await ordinary(a,put(id(),`existing ${i}\r\n`,i?{}:{putId:switchId})));
  const fixed=inventory();
  assert.equal(fixed.length,31);
  const rounds=16;
  let winner, overlaps=0;
  for (let round=1;round<=rounds;round++) {
    const pair=[a,b], requests=pair.map(host=>put(id(),host.role+' '+round+' '+ '积'.repeat(90000)));
    const armed=await Promise.all(pair.map((host,i)=>host.exchange(requests[i],{race:round})));
    write(at('go-'+round),'go');
    const replies=await Promise.all(armed.map(collect=>collect()));
    const wins=replies.map(({result})=>result.ok);
    const disk=inventory();
    const hz=replies[0].frequency;
    assert.ok(hz>0 && replies.every(r=>r.frequency===hz && r.finish>=r.start));
    const overlap=Math.min(...replies.map(r=>r.finish))-Math.max(...replies.map(r=>r.start));
    if (overlap>0) overlaps++;
    log('race',{round,wins,count:disk.length,startDeltaMs:Math.abs(replies[0].start-replies[1].start)*1000/hz,
      overlapMs:overlap*1000/hz,busy:replies.map(r=>r.result.retry===true)});
    assert.equal(disk.length,32,'shared quota must include hidden live records');
    assert.equal(wins.filter(Boolean).length,1,'exactly one accepted put');
    const i=wins.indexOf(true), {result}=replies[i];
    winner={id:requests[i].id,version:result.version};
    verify(winner.id,winner.version,requests[i].content);
    assert.ok(!fs.existsSync(draft(requests[1-i].id)));
    assert.deepEqual(disk.filter(([name])=>name!==winner.id+'.draft'),fixed);
    notStored(replies[1-i].result,'directory contention or full quota');
    notStored(await pair[1-i].call(requests[1-i]),'full quota after contention');
    assert.deepEqual(inventory(),disk);
    if (round<rounds) {
      success(await pair[i].call({op:'drop',...winner}),'free winning slot');
      assert.deepEqual(inventory(),fixed);
    }
  }
  assert.ok(overlaps>0,'no observed overlap between native handler calls');
  const full=inventory();
  await b.finish(true);
  assert.deepEqual(inventory(),full);
  const orphan=success(await a.call({op:'get',...original}),'ordinary orphan after crash');
  assert.ok(orphan.content==='original\r\n' && orphan.rawBase===baseline.rawBase);
  log('capacity',{rounds,overlaps,records:full.length,crashRecovery:true});
  return {original,seeds,winner,switchId};
}

async function preview(host,row) {
  const copy=success(await host.call({op:'get',...ref(row)}),'preview');
  assert.ok(copy.id===row.id && copy.version===row.version && !Object.hasOwn(copy,'claimToken'));
  assert.ok(typeof copy.claimNonce==='string' && /^[0-9a-f]{32}$/.test(copy.claimNonce),'invalid preview nonce');
  verify(copy.id,copy.version,copy.content);
  return copy.claimNonce;
}
async function claim(host,row,nonce,token=id()) {
  const ticket={...ref(row),claimToken:token};
  const request={op:'claim',...ticket,claimNonce:nonce ?? await preview(host,row)};
  // Acknowledgement loss: repeat exactly the same request, without another get.
  for (const label of ['claim','duplicate claim']) {
    const result=success(await host.call(request),label);
    assert.ok(result.id===ticket.id && result.version===ticket.version && result.claimToken===ticket.claimToken,
      'claim must echo its exact ticket');
  }
  return ticket;
}
async function locked(peer,row) {
  assert.ok(!(await list(peer)).items.some(item=>item.id===row.id),'peer sees held draft');
  for (const op of ['get','drop']) refused(await peer.call({op,...ref(row)}),'locked '+op);
}
function adoption(original,key,content) {
  return put(key,content,{originalId:original.id,originalVersion:original.version,claimToken:original.claimToken});
}
async function stale(owner,peer,current,expired) {
  const before=inventory();
  refused(await owner.call(put(current.id,'blind overwrite')),'legacy put on claimed draft');
  for (const ticket of [{...ref(current),claimToken:expired.claimToken},ref(current)]) {
    refused(await owner.call(put(current.id,'obsolete',ticket)),'stale put');
    refused(await owner.call({op:'drop',...ticket}),'stale drop');
    refused(await owner.call({op:'release',...ticket}),'stale release');
  }
  await locked(peer,current);
  assert.deepEqual(inventory(),before);
}
async function adopt(owner,peer,row,full) {
  const start=inventory();
  const foreign=await preview(peer,row), old=await preview(owner,row), nonce=await preview(owner,row);
  assert.ok(old!==nonce && foreign!==nonce);
  const request={op:'claim',...ref(row),claimToken:id()};
  refused(await owner.call(request),'missing preview');
  refused(await owner.call({...request,claimNonce:foreign}),'foreign preview');
  refused(await owner.call({...request,claimNonce:old}),'superseded preview');
  const retired=await claim(owner,row,nonce,request.claimToken);
  refused(await peer.call({...request,claimToken:id(),claimNonce:foreign}),'competing valid preview');
  refused(await owner.call({...request,claimNonce:old}),'same token with wrong nonce');
  const rotate={...request,claimToken:id(),claimNonce:nonce};
  refused(await owner.call(rotate),'rotate without new get');
  // Reload in the same host. A new get and a new token replace the owner
  // without changing the file, version, or process holding the native handle.
  const renewed=await preview(owner,row);
  assert.ok(renewed!==nonce);
  const current=await claim(owner,row,renewed,rotate.claimToken);
  refused(await owner.call({...request,claimNonce:nonce}),'old claim after rotation');
  refused(await owner.call({op:'drop',...ref(row),claimNonce:renewed}),'consumed preview');
  const fresh=id();
  refused(await owner.call(adoption(retired,fresh,'obsolete')),'expired initial put');
  refused(await owner.call({...adoption(current,fresh,'mismatch'),originalVersion:sha('wrong')}),'obsolete original');
  await stale(owner,peer,current,retired);
  notStored(await owner.call(adoption(current,fresh,'积'.repeat(350000))),'oversized adoption');
  assert.deepEqual(inventory(),start,'failed adoption changed originals');
  await locked(peer,current);
  const text=full?'满额恢复\r\n':'新副本\r\n';
  const first=adoption(current,fresh,text);
  const reply=success(await owner.call(first),'adopt');
  assert.equal(reply.replacedOriginal,full);
  assert.equal(reply.id,full?row.id:fresh);
  assert.notEqual(reply.version,row.version);
  const actual={...ref(reply),claimToken:current.claimToken};
  verify(actual.id,actual.version,text);
  assert.equal(inventory().length,start.length+Number(!full));
  const published=inventory();
  const replay=success(await owner.call(first),'duplicate adoption');
  assert.ok(replay.id===actual.id && replay.version===actual.version && replay.replacedOriginal===full);
  refused(await owner.call({...first,id:id()}),'second destination after adoption');
  assert.deepEqual(inventory(),published,'duplicate adoption must not publish again');
  if (full) {
    assert.ok(!fs.existsSync(draft(fresh)));
    refused(await owner.call({op:'drop',...current}),'pre-replacement version');
  } else {
    assert.equal(sha(read(draft(row.id))),new Map(start).get(row.id+'.draft'));
    success(await owner.call({op:'drop',...current}),'retire exact original');
    assert.ok(!fs.existsSync(draft(row.id)));
  }
  await stale(owner,peer,actual,retired);
  const updated=success(await owner.call(put(actual.id,text+'继续',actual)),'claimed update');
  assert.equal(updated.id,actual.id);
  assert.notEqual(updated.version,actual.version);
  const next={...ref(updated),claimToken:actual.claimToken};
  refused(await owner.call({op:'release',...actual}),'outdated version release');
  refused(await owner.call(put(actual.id,'stale version',actual)),'outdated version put');
  await locked(peer,next);
  verify(next.id,next.version,text+'继续');
  success(await owner.call({op:'release',...next}),'release current version');
  const available=success(await peer.call({op:'get',...ref(next)}),'get after release');
  assert.ok(available.content===text+'继续' && available.rawBase===baseline.rawBase);
  assert.equal(inventory().length,start.length);
  log('adoption',{full,replacedOriginal:reply.replacedOriginal,staleProtected:true,
    duplicateClaim:true,rotated:true,records:start.length});
  return next;
}

// Use an orphan dated ahead of this host to force the same clock guard as
// two writes in one millisecond. No system clock change or test-only host.
async function clockRollback(owner,row) {
  const file=draft(row.id), doc=JSON.parse(read(file).subarray(65));
  const future=Date.now()+60000;
  doc.time=String(future);
  const body=JSON.stringify(doc), version=sha(body);
  fs.writeFileSync(file,version+'\n'+body);
  verify(row.id,version,doc.content);
  const ticket=await claim(owner,{id:row.id,version});
  const first={...adoption(ticket,id(),doc.content),putId:id()};
  notStored(await owner.call({...first,expectedVersion:''}),'mixed version protocols');
  const ack=success(await owner.call(first),'full quota clock guard');
  assert.ok(ack.id===row.id && ack.replacedOriginal===true && ack.version!==version);
  verify(row.id,ack.version,doc.content);
  const stamp=()=>Number(JSON.parse(read(file).subarray(65)).time);
  assert.ok(stamp()>future,'clock regression on full replacement');
  const prior=stamp();
  const update=put(row.id,doc.content,{...ref(ack),claimToken:ticket.claimToken,putId:id()});
  const next=success(await owner.call(update),'same text after clock rollback');
  assert.ok(next.id===row.id && next.version!==ack.version && next.version!==version && stamp()>prior);
  verify(row.id,next.version,doc.content);
  await checkPut(owner,inquiry(update),next,'monotonic version receipt');
  success(await owner.call({op:'release',...ref(next),claimToken:ticket.claimToken}),'release clock guard');
  log('clockRollback',{fullQuota:true,identicalContent:true,versions:3});
  return ref(next);
}

// Keep adopt() above on the original protocol, including its replay assertions.
// Here we deliberately do not replay put. Only check_put can resolve the ACK.
async function checkedAdoption(owner,peer,row,full) {
  const originalHash=sha(read(draft(row.id)));
  const expired=await claim(owner,row),lease=await claim(owner,row);
  const first={...adoption(lease,id(),full?'满额核对\r\n':'换号核对\r\n'),putId:id()};
  const q=inquiry(first);
  await checkPut(owner,q,null,'adoption not yet sent');
  const ack=success(await owner.call(first),'tracked adoption');
  assert.equal(ack.replacedOriginal,full);
  assert.equal(ack.id,full?row.id:first.id);
  assert.notEqual(ack.version,row.version);
  verify(ack.id,ack.version,first.content);
  await checkPut(owner,q,ack,'first adoption receipt');
  await checkPut(peer,q,null,'foreign adoption receipt');
  await checkPut(owner,{...q,claimToken:expired.claimToken},null,'rotated token');
  await checkPut(owner,inquiry({...first,claimToken:undefined}),null,'missing token');
  await checkPut(owner,inquiry({...first,originalId:undefined}),null,'missing original');
  await checkPut(owner,{...q,originalId:id()},null,'different original');
  await checkPut(owner,{...q,id:id()},null,'different requested id');
  if (full) {
    assert.ok(!fs.existsSync(draft(first.id)));
    await checkPut(owner,{...q,id:ack.id},null,'actual id substituted for requested id');
  } else {
    assert.equal(sha(read(draft(row.id))),originalHash,'check_put retired the original');
    success(await owner.call({op:'drop',...lease}),'retire tracked original');
  }
  await checkPut(owner,q,ack,'repeat after original retirement');
  const ticket={...ref(ack),claimToken:lease.claimToken};
  const update=put(ack.id,first.content+'继续',{...ticket,putId:id()});
  const latest=inquiry(update);
  const next=success(await owner.call(update),'tracked subsequent update');
  assert.equal(next.id,ack.id);
  assert.equal(next.replacedOriginal,false);
  assert.notEqual(next.version,ack.version);
  verify(next.id,next.version,update.content);
  await checkPut(owner,q,null,'previous adoption version');
  const staleWrite=put(ack.id,'过期版本',{...ticket,putId:id()});
  refused(await owner.call(staleWrite),'stale version write');
  await checkPut(owner,inquiry(staleWrite),null,'rejected write has no receipt');
  await checkPut(owner,latest,next,'last successful update');
  await locked(peer,next);
  let current={...ref(next),claimToken:lease.claimToken};
  if (full) {
    const nonce=await preview(owner,next);
    await checkPut(owner,latest,next,'read-only inquiry preserves the preview');
    current=await claim(owner,next,nonce);
    await checkPut(owner,latest,null,'prior token after actual rotation');
    await checkPut(owner,{...latest,claimToken:current.claimToken},null,'new token cannot inherit old receipt');
  }
  success(await owner.call({op:'release',...current}),'release tracked update');
  await checkPut(owner,latest,null,'released ticket');
  verify(next.id,next.version,update.content);
  log('check_put',{kind:'adoption',full,replacedOriginal:ack.replacedOriginal,staleRejected:true,readOnly:true});
  return ref(next);
}

async function reloadDelete(owner,peer) {
  const row=await ordinary(owner,put(id(),'重载删除\r\n'));
  const nonce=await preview(owner,row), ticket=await claim(owner,row,nonce);
  success(await owner.call({op:'release',...ticket}),'cancel claim');
  refused(await owner.call({op:'claim',...ticket,claimNonce:nonce}),'cancelled claim replay');
  await claim(owner,row);
  const before=inventory();
  const old=await preview(owner,row), latest=await preview(owner,row);
  assert.ok(old!==latest);
  refused(await owner.call({op:'drop',...row}),'blind delete of claimed copy');
  refused(await owner.call({op:'drop',...row,claimNonce:old}),'outdated preview delete');
  refused(await owner.call({op:'drop',...ticket,claimNonce:latest}),'stale token cannot use preview fallback');
  await locked(peer,row);
  assert.deepEqual(inventory(),before);
  success(await owner.call({op:'drop',...row,claimNonce:latest}),'reload delete with latest preview');
  assert.ok(!fs.existsSync(draft(row.id)));
  log('reloadDelete',{cancelledReplayRejected:true,latestOnly:true});
}

async function switchRoots(a,b,row,seeds,switchId) {
  const held=await claim(a,row), before=inventory();
  const prior=await preview(a,row);
  const q=inquiry({id:seeds[0].id,putId:switchId});
  await checkPut(a,q,{...seeds[0],replacedOriginal:false},'receipt before switch');
  await locked(b,held);
  const change=async(from,to)=>success(await a.call({expectedRoot:from,path:to},{switchRoot:true}),'switch');
  await change(project,other);
  // No list, get or release in A after the switch until B observes the old root.
  const visible=await list(b);
  assert.equal(visible.items.length,before.length);
  assert.ok(visible.items.some(item=>item.id===held.id && item.version===held.version));
  const peer=await claim(b,held);
  await checkPut(a,q,null,'old expectedRoot');
  await checkPut(a,{...q,expectedRoot:other},null,'old receipt in new workspace');
  const siblingPut=put(held.id,'独立项目',{expectedRoot:other,putId:id()});
  const sibling=await ordinary(a,siblingPut);
  await checkPut(a,inquiry(siblingPut),{...sibling,replacedOriginal:false},'new workspace receipt');
  refused(await a.call({op:'release',...held}),'wrong root release');
  refused(await a.call(put(held.id,'wrong root',held)),'wrong root put');
  refused(await a.call({op:'drop',...sibling}),'wrong root drop with valid sibling version');
  verify(sibling.id,sibling.version,'独立项目',other);
  assert.deepEqual(inventory(),before);
  await change(other,project);
  await checkPut(a,q,null,'switch back must not revive old receipt');
  await checkPut(a,{...inquiry(siblingPut),expectedRoot:project},null,'same id in another project');
  await locked(a,peer);
  success(await b.call({op:'release',...peer}),'release after switch');
  refused(await a.call({op:'claim',...ref(row),claimToken:id(),claimNonce:prior}),'pre-switch preview');
  const renewed=await claim(a,peer);
  await stale(a,b,renewed,held);
  success(await a.call({op:'drop',...renewed}),'final claimed drop');
  assert.equal(inventory().length,seeds.length);
  for (const row of seeds) success(await b.call({op:'drop',...row}),'ordinary orphan drop');
  assert.equal(inventory().length,0);
  verify(sibling.id,sibling.version,'独立项目',other);
  log('switch',{immediateRecovery:true,visible:visible.items.length,otherRootIntact:true});
}

async function main() {
  assert.equal(process.platform,'win32','Windows draft ownership required');
  assert.ok(fs.existsSync(compiler),'bundled compiler required');
  dir=fs.mkdtempSync(path.join(temp,'zan-recovery-race-'));
  const initial=fs.statSync(dir,{bigint:true});
  project=normalize(at('project'));
  other=normalize(at('other'));
  try {
    write(at('fixture'),'recovery-race');
    env={...process.env};
    for (const name of Object.keys(env)) if (/^(ZAN_|LLM_|.*_PROXY$)/i.test(name)) delete env[name];
    for (const name of ['profile','roaming','local','tmp','rt_cache']) fs.mkdirSync(at(name));
    Object.assign(env,{USERPROFILE:at('profile'),HOME:at('profile'),APPDATA:at('roaming'),LOCALAPPDATA:at('local'),
      TMP:at('tmp'),TEMP:at('tmp'),TMPDIR:at('tmp'),ZAN_HOME:sdk,ZAN_RUNTIME_CACHE_DIR:at('rt_cache'),
      ZAN_BUILD_CACHE:'0',ZAN_RACE_ROOT:normalize(dir)});
    for (const root of [project,other]) {
      fs.mkdirSync(path.join(root,'src'),{recursive:true});
      write(path.join(root,'zan.proj'),'name = RecoveryRace\ntype = console\nentry = src/App.zan\n');
      write(path.join(root,baseline.path),bytes);
    }
    build();
    const a=await launch('A'), b=await launch('B');
    assert.notEqual(a.child.pid,b.child.pid);
    await compat(a,b);
    await ordinaryChecks(a,b);
    await versionedChecks(a,b);
    const {original,seeds,winner,switchId}=await capacity(a,b);
    const b2=await launch('B2');
    assert.equal((await list(b2)).claimSupported,true);
    const full=await adopt(b2,a,original,true);
    const guarded=await clockRollback(b2,full);
    const checkedFull=await checkedAdoption(b2,a,guarded,true);
    // A owns the last slot or B left it orphaned. Either way, release exactly that version.
    success(await a.call({op:'drop',...winner}),'free one slot');
    const restored=await adopt(b2,a,checkedFull,false);
    const checked=await checkedAdoption(b2,a,restored,false);
    await switchRoots(a,b2,checked,seeds,switchId);
    await reloadDelete(b2,a);
    assert.equal(inventory().length,0);
    for (const host of [b2,a]) await host.finish();
    for (const root of [project,other]) assert.ok(read(path.join(root,baseline.path)).equals(bytes));
  } finally {
    for (const host of hosts) host.kill();
    await Promise.all(hosts.map(h=>h.closed));
    const actual=fs.lstatSync(dir,{bigint:true});
    assert.ok(path.dirname(dir)===temp && path.basename(dir).startsWith('zan-recovery-race-') &&
      fs.realpathSync(dir)===dir && actual.isDirectory() && actual.ino===initial.ino && actual.dev===initial.dev);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
    assert.ok(!fs.existsSync(dir));
  }
  log('pass',{cleanup:true});
}
main().catch(error=>{console.error(error);process.exitCode=1;});
