'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

const original = {'change.txt':'\uFEFF原稿\r\n', 'remove.txt':'\uFEFF删除\r\n'};
const staged = {'change.txt':'agent', 'new.txt':'new'};
const bulk = Array.from({length:180}, (_,i)=>`item${i}.txt`);

// Live ownership can block even inspect. Supply the real version, then cross-check
// it with inspect after the owner exits so stale-version rejection cannot pass.
function stagedVersion(log) {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const body = log.subarray(65);
  assert.equal(log.subarray(0,65).toString(),hash(body)+'\n');
  const {items,kind} = JSON.parse(body.toString());
  assert.equal(kind,'probe');
  const actual = {'src/change.txt':hash(staged['change.txt']),'src/new.txt':hash(staged['new.txt']),'src/remove.txt':'missing'};
  assert.deepEqual(items.map(item=>item.path).sort(),Object.keys(actual).sort());
  return hash([hash(body),...items.map(item=>actual[item.path])].join(':'));
}

// Each subcase owns one project and one sibling profile, including its restarts and peer.
async function fixture(exe, name, initial, test) {
  const base = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(base,'zan-worker-recovery-'));
  const project = path.join(root,'project');
  const src = path.join(project,'src');
  const saves = path.join(root,'local','ZanWorkbench','saves');
  const control = file => path.join(root,file);
  const file = name => path.join(src,name);
  const write = (name,text) => fs.writeFileSync(file(name),text);
  const env = {...process.env, LLM_BASE_URL:'http://127.0.0.1:1/v1', LLM_API_KEY:'local-fixture', LLM_MODEL:'fixture',
    HOME:control('profile'), USERPROFILE:control('profile'), LOCALAPPDATA:control('local'), APPDATA:control('roaming'),
    TMP:control('tmp'), TEMP:control('tmp'), TMPDIR:control('tmp'), ZAN_RECOVERY_CASE:root.replaceAll('\\','/')};

  function disk(expected) {
    assert.deepEqual(fs.readdirSync(src).sort(),Object.keys(expected).sort(),`${name} source files`);
    for (const [key,value] of Object.entries(expected)) assert.deepEqual(fs.readFileSync(file(key)),Buffer.from(value),`${name} bytes ${key}`);
  }
  function journal(pending) {
    const entries = fs.existsSync(saves) ? fs.readdirSync(saves) : [];
    assert.equal(entries.length,Number(pending),`${name} journal ${entries}`);
    if (pending) {
      assert.match(entries[0],/\.pending$/);
      return fs.readFileSync(path.join(saves,entries[0]));
    }
  }

  // Register close before touching the filesystem. Never look up a pid, process name or process tree.
  async function run(request, during) {
    const peer = request.action==='peer';
    const channel = peer ? control('peer') : root;
    const marker = name => path.join(channel,name);
    if (peer) fs.mkdirSync(channel);
    for (const key of ['ready','resume','result.json']) fs.rmSync(marker(key),{force:true});
    fs.writeFileSync(marker('request.json'),JSON.stringify(request));
    const child = spawn(exe,[],{cwd:project,windowsHide:true,env:{...env,ZAN_RECOVERY_PEER:peer?'1':'0'},stdio:['ignore','pipe','pipe']});
    let output = '', failure, closed = false, killed = false;
    for (const stream of [child.stdout,child.stderr]) stream.on('data',data=>{output+=data;});
    child.on('error',err=>{failure=err;});
    const done = new Promise(resolve=>child.once('close',(code,signal)=>{closed=true;resolve({code,signal});}));
    const alive = () => !closed && child.pid > 0 && child.exitCode === null && child.signalCode === null;
    const stop = () => alive() && child.kill('SIGKILL');
    const timer = setTimeout(()=>{failure=new Error('worker timeout');stop();},45000);
    async function waitFor(ready) {
      while (!ready()) {
        if (failure || !alive()) throw failure || new Error('worker exited before checkpoint');
        await delay(1);
      }
    }
    async function terminate() {
      assert.ok(stop(),'isolated worker already exited');
      killed = true;
      const {code,signal} = await done;
      if (failure) throw failure;
      assert.ok(signal==='SIGKILL' || (process.platform==='win32' && code===1),`unexpected forced exit ${code}/${signal}`);
      assert.ok(!fs.existsSync(marker('result.json')),'missed forced shutdown');
      journal(true);
    }
    try {
      if (during) {
        if (during==='partial') {
          await waitFor(()=>fs.existsSync(file('item0.txt')) || fs.existsSync(file('item179.txt')));
        } else {
          await waitFor(()=>fs.existsSync(marker('ready')));
          await during(terminate);
        }
        if (killed) return;
        if (during==='partial' || request.crash) { await terminate(); return; }
        fs.writeFileSync(marker('resume'),'resume');
      }
      const {code,signal} = await done;
      if (failure) throw failure;
      assert.equal(code,0,`exit ${code}/${signal}`);
      const result = JSON.parse(fs.readFileSync(marker('result.json'),'utf8'));
      assert.equal(typeof result.pending,'boolean');
      journal(result.pending);
      return result;
    } catch (err) {
      stop();
      await done;
      throw new Error(`${name} ${request.op || request.action}: ${err.message}\n${output.slice(-2000)}`,{cause:err});
    } finally { clearTimeout(timer); }
  }
  async function batch(op, version, ok=true) {
    const {pending,reply} = await run({action:'batch',op,version});
    assert.equal(reply.ok,ok,`${name} ${op} ${JSON.stringify(reply)}`);
    assert.equal(pending,op==='inspect' ? reply.pending : !ok);
    if (!ok) assert.ok(reply.error);
    else if (op!=='inspect') assert.equal(reply.resolved,true);
    return reply;
  }
  async function inspect(kind, expected, conflict=false) {
    const info = await batch('inspect');
    assert.equal(info.pending,true);
    assert.equal(info.kind,kind);
    assert.equal(info.conflict,conflict);
    assert.ok(info.version);
    assert.equal(info.items.length,Object.keys(expected).length);
    const rows = Object.fromEntries(info.items.map(item=>[item.path,[item.state,item.created,item.deleted ?? false]]));
    assert.deepEqual(rows,expected);
    return info.version;
  }
  async function blocked() {
    const log = journal(true);
    const result = await run({action:'blocked'});
    assert.equal(result.pending,true);
    assert.deepEqual(journal(true),log);
    for (const key of ['probe','test','managed']) {
      const reply = result[key];
      assert.ok(reply.ok===false && reply.pendingSave===true && reply.error,
        `${name} expected pending rejection for ${key}, got ${JSON.stringify(result)}`);
    }
  }
  try {
    for (const dir of [src,env.HOME,env.LOCALAPPDATA,env.APPDATA,env.TMP]) fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(project,'.worker-fixture'),'recovery');
    fs.writeFileSync(path.join(project,'zan.proj'),'name = Recovery\ntype = console\n');
    for (const [key,value] of Object.entries(initial)) write(key,value);
    await test({run,write,file,disk,journal,batch,inspect,blocked});
    journal(false);
    console.log('PASS recovery / '+name);
  } finally {
    const target = fs.realpathSync(root);
    assert.ok(target===root && path.dirname(target)===base && path.basename(target).startsWith('zan-worker-recovery-'));
    fs.rmSync(target,{recursive:true,force:true,maxRetries:4});
  }
}

module.exports = async function recovery(exe) {
  const errors = [];
  async function check(name, initial, test) {
    try { await fixture(exe,name,initial,test); }
    catch (err) { console.error(`FAIL recovery / ${name}`,err); errors.push(err); }
  }
  await check('shared draft A/B/C',{'draft.txt':'A','read.txt':'old'},async ({run,disk})=>{
    assert.equal((await run({action:'shared'})).pending,false);
    disk({'draft.txt':'C','read.txt':'fresh','other.txt':'revised'});
  });
  await check('read A before editor saves C',{'read.txt':'A'},async ({run,disk})=>{
    assert.equal((await run({action:'read-before-edit'})).pending,false);
    disk({'read.txt':'C-revised'});
  });
  await check('partial delete and rollback',{'X.txt':'remove','Y.txt':'original'},async ({run,disk})=>{
    assert.equal((await run({action:'partial-rollback'})).pending,false);
    disk({'Y.txt':'first'});
  });
  // Independent owners let us detect either destructive operation even if the other is broken.
  for (const op of ['restore','keep']) await check(`live peer ${op}`,original,async ({run,disk,journal})=>{
    await run({action:'probe'},async terminateOwner=>{
      disk(staged);
      const log = journal(true);
      const peer = await run({action:'peer',op,version:stagedVersion(log)},async ()=>{
        disk(staged);
        assert.deepEqual(journal(true),log);
        await terminateOwner();
        assert.deepEqual(journal(true),log);
      });
      assert.equal(peer.pending,false);
      disk(original);
    });
  });
  for (const action of ['probe','manual']) await check(action,original,async ({run,disk,write,journal,batch})=>{
    const result = await run({action},()=>{
      disk(staged);
      journal(true);
      if (action==='manual') write('change.txt','user edit');
    });
    const expected = action==='probe' ? original : {...original,'change.txt':'user edit'};
    disk(expected);
    if (action==='manual' && result.pending) {
      const info = await batch('inspect');
      assert.equal(info.kind,'probe');
      assert.equal(info.conflict,true);
      await batch('keep',info.version);
      disk(expected);
    } else assert.equal(result.pending,false);
  });
  const probeRows = {'src/change.txt':['saved',false,false],'src/new.txt':['saved',true,false],'src/remove.txt':['saved',false,true]};
  await check('interrupted probe and version protection',original,async ({run,disk,write,file,journal,inspect,batch})=>{
    await run({action:'probe',crash:true},()=>disk(staged));
    const log = journal(true);
    const version = await inspect('probe',probeRows);
    disk(staged);
    // A stale request must fail even when the changed state has no external conflict.
    write('change.txt',original['change.txt']);
    await batch('restore',version,false);
    disk({...staged,'change.txt':original['change.txt']});
    const external = {'change.txt':'\uFEFFagent','new.txt':'manual addition','remove.txt':'recreated'};
    for (const [key,value] of Object.entries(external)) write(key,value);
    const rows = Object.fromEntries(Object.entries(probeRows).map(([key,[,created,deleted]])=>[key,['external',created,deleted]]));
    const changed = await inspect('probe',rows,true);
    assert.notEqual(changed,version);
    await batch('restore',changed,false);
    disk(external);
    assert.deepEqual(journal(true),log);
    write('change.txt','agent');write('new.txt','new');fs.unlinkSync(file('remove.txt'));
    await batch('restore',await inspect('probe',probeRows));
    disk(original);
    assert.equal((await batch('inspect')).pending,false);
  });
  await check('pending guards and keep',original,async ({run,disk,blocked,inspect,batch,write})=>{
    await run({action:'probe',crash:true},()=>disk(staged));
    await blocked();
    disk(staged);
    write('change.txt','user edit');
    const version = await inspect('probe',{...probeRows,'src/change.txt':['external',false,false]},true);
    await batch('restore',version,false);
    disk({...staged,'change.txt':'user edit'});
    await batch('keep',version);
    disk({...staged,'change.txt':'user edit'});
  });
  await check('commit',original,async ({run,disk})=>{
    assert.equal((await run({action:'commit'})).pending,false);
    disk(staged);
  });
  await check('commit error and retry',original,async ({run,disk,file,journal})=>{
    const target = file('remove.txt');
    fs.chmodSync(target,0o444);
    try {
      const result = await run({action:'fail-commit'},()=>{
        disk(original);
        journal(false);
        fs.chmodSync(target,0o644);
      });
      assert.equal(result.pending,false);
      disk(staged);
    } finally { if (fs.existsSync(target)) fs.chmodSync(target,0o644); }
  });
  for (const kind of ['commit','editor']) await check(`interrupted ${kind}`,{},async ({run,disk,file,blocked,inspect,batch})=>{
    const files = bulk.map(key=>({path:'src/'+key,content:'saved',expectedDigest:'missing'}));
    await run(kind==='commit' ? {action:'interrupt-commit'} : {action:'batch',op:'save',files},'partial');
    const written = bulk.filter(key=>fs.existsSync(file(key)));
    assert.ok(written.length>0 && written.length<bulk.length,`missed partial ${kind}, ${written.length} written`);
    for (const key of written) assert.equal(fs.readFileSync(file(key),'utf8'),'saved');
    const rows = Object.fromEntries(bulk.map(key=>['src/'+key,[written.includes(key)?'saved':'original',true,false]]));
    const version = await inspect(kind,rows);
    await blocked();
    assert.equal(await inspect(kind,rows),version);
    await batch('restore',version);
    disk({});
  });
  if (errors.length) throw new AggregateError(errors,`${errors.length} recovery subcases failed`);
  console.log('PASS recovery');
};
