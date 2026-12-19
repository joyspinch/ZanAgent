'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

const original = {'change.txt':'\uFEFF原稿\r\n', 'remove.txt':'\uFEFF删除\r\n'};
const staged = {'change.txt':'\uFEFFagent', 'new.txt':'new'};
const hash = value => createHash('sha256').update(value).digest('hex');
const textOf = bytes => bytes.replace(/^\uFEFF/,'');
// Specify the expected disk bytes separately from the unprefixed draft passed to Zan.
const formatBefore = {
  'bom.txt':'\uFEFF原稿😀\r\n末行',
  'plain.txt':'原稿😀\r\n末行',
  'only.txt':'\uFEFF',
  'clear.txt':'\uFEFF清空📝\r\n',
  'lf.txt':'首行🌏\n末行\n'
};
const formatAfter = {
  'bom.txt':'\uFEFF改稿🚀\r\n第二行\r\n无尾换行',
  'plain.txt':'改稿🚀\r\n第二行\r\n无尾换行',
  'only.txt':'\uFEFF首行🌏\r\n',
  'clear.txt':'\uFEFF',
  'lf.txt':'首行🌏\n新末行\n'
};
const formatEdits = Object.keys(formatBefore).map(key=>({
  path:'src/'+key,before:textOf(formatBefore[key]),content:textOf(formatAfter[key])
}));
const bulk = Array.from({length:180}, (_,i)=>`item${i}.txt`);
const manifest = 'name = Recovery\ntype = console\n';
const searchFiles = {'change.txt':'SearchHit original','remove.txt':'SearchHit removed',
  'batch.txt':'before batch','untouched.txt':'unchanged'};

// Live ownership can block even inspect. Supply the real version, then cross-check
// it with inspect after the owner exits so stale-version rejection cannot pass.
function stagedVersion(log, bytes=staged) {
  const body = log.subarray(65);
  assert.equal(log.subarray(0,65).toString(),hash(body)+'\n');
  const {items,kind} = JSON.parse(body.toString());
  assert.equal(kind,'probe');
  const actual = {'src/change.txt':hash(bytes['change.txt']),'src/new.txt':hash(bytes['new.txt']),'src/remove.txt':'missing'};
  assert.deepEqual(items.map(item=>item.path).sort(),Object.keys(actual).sort());
  for (const item of items) assert.equal(item.after,actual[item.path]);
  return hash([hash(body),...items.map(item=>actual[item.path])].join(':'));
}

// Each subcase owns one project and one sibling profile, including its restarts and peer.
async function fixture(exe, name, initial, test, solution=false) {
  const base = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(base,'zan-worker-recovery-'));
  const workspace = path.join(root,'project');
  const project = solution ? path.join(workspace,'server') : workspace;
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
    const peer = ['peer','search-peer','writer-peer','history-peer','history-lock','confirm-peer'].includes(request.action);
    const lease = request.action.startsWith('lease-');
    const window = request.action==='child-window' || lease ? request.window || '' : '';
    if (request.action==='child-window') assert.ok(solution==='parent' && ['server','frontend'].includes(window));
    if (lease) assert.ok(['','edit-a','edit-b'].includes(window) || (solution==='parent' && window==='server'));
    const server = (solution===true && !peer) || window==='server';
    const cwd = window==='frontend' ? path.join(workspace,window) : server ? project : workspace;
    const channel = peer ? control('peer') : window ? control(window) : root;
    const marker = name => path.join(channel,name);
    if (peer || window) fs.mkdirSync(channel);
    for (const key of ['ready','resume','result.json']) fs.rmSync(marker(key),{force:true});
    fs.writeFileSync(marker('request.json'),JSON.stringify(request));
    const child = spawn(exe,[],{cwd,windowsHide:true,
      env:{...env,...(request.action==='commit-request'?{LLM_API_KEY:''}:{}),
        ZAN_RECOVERY_WINDOW:window||'none',ZAN_RECOVERY_PEER:peer?'1':'0',ZAN_RECOVERY_SERVER:server?'1':'0'},
      stdio:['ignore','pipe','pipe']});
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
      journal(!['writer','history-lock','lease-editor'].includes(request.action));
    }
    let step = 0;
    async function attempt(observeProbe) {
      assert.ok(lease && step<request.steps.length && alive(),'unexpected lease operation');
      const index = step++;
      const op = request.steps[index];
      fs.writeFileSync(marker('attempt'+index),'attempt',{flag:'wx'});
      if (op.op==='probe') {
        await waitFor(()=>fs.existsSync(marker('staged'+index)) || fs.existsSync(marker('checked'+index)));
        if (fs.existsSync(marker('staged'+index))) {
          try { observeProbe(journal(true)); }
          finally { fs.writeFileSync(marker('restore'+index),'restore',{flag:'wx'}); }
        }
      }
      await waitFor(()=>fs.existsSync(marker('checked'+index)));
      const result = JSON.parse(fs.readFileSync(marker('step'+index+'.json'),'utf8'));
      journal(request.action==='lease-editor' && (op.duringProbe || op.duringRecovery)===true);
      return result;
    }
    async function checkOpenWindow(afterAppend) {
      assert.ok(['search-peer','writer-peer','child-window','history-window','history-quota','history-confirm'].includes(request.action));
      fs.writeFileSync(marker('staged'),'staged');
      if (request.action==='history-window' && request.append) {
        await waitFor(()=>fs.existsSync(marker('appended')));
        afterAppend();
        fs.writeFileSync(marker('confirm'),'confirm');
      }
      await waitFor(()=>fs.existsSync(marker('checked')));
      return JSON.parse(fs.readFileSync(marker('checks.json'),'utf8'));
    }
    try {
      if (during) {
        if (during==='partial') {
          // Existing format fixtures change length on replacement. Mere existence
          // would kill the owner before it had even opened the journal.
          const published = key => {
            if (!(key in initial)) return fs.existsSync(file(key));
            const stat = fs.statSync(file(key),{throwIfNoEntry:false});
            return stat && stat.size!==Buffer.byteLength(initial[key]);
          };
          await waitFor(()=>published('item0.txt') || published('item179.txt'));
        } else {
          await waitFor(()=>fs.existsSync(marker('ready')));
          await during(terminate,checkOpenWindow,attempt);
          if (lease && !killed && request.steps) assert.equal(step,request.steps.length,'missed lease checkpoint');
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
      if ((['search-peer','history-window','history-quota','history-confirm'].includes(request.action) || window) && fs.existsSync(marker('checks.json'))) {
        output+='\n'+fs.readFileSync(marker('checks.json'),'utf8');
      }
      throw new Error(`${name} ${window || request.op || request.action}: ${err.message}\n${output.slice(-4000)}`,{cause:err});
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
    fs.writeFileSync(path.join(project,'zan.proj'),manifest);
    if (solution) {
      fs.writeFileSync(path.join(workspace,'.worker-fixture'),'recovery');
      fs.mkdirSync(path.join(workspace,'frontend','src'),{recursive:true});
      if (solution==='parent') fs.writeFileSync(path.join(workspace,'frontend','.worker-fixture'),'recovery');
      fs.writeFileSync(path.join(workspace,'frontend','package.json'),'{"name":"frontend","private":true}');
      fs.writeFileSync(path.join(workspace,'frontend','src','change.txt'),'SearchHit sibling');
      fs.writeFileSync(path.join(workspace,'frontend','src','other.txt'),'other');
      fs.writeFileSync(path.join(workspace,'notes.txt'),'notes');
      fs.writeFileSync(path.join(workspace,'more.txt'),'more');
    }
    for (const [key,value] of Object.entries(initial)) write(key,value);
    await test({run,write,file,disk,journal,batch,inspect,blocked,workspace,control});
    journal(false);
    console.log('PASS recovery / '+name);
  } finally {
    const target = fs.realpathSync(root);
    assert.ok(target===root && path.dirname(target)===base && path.basename(target).startsWith('zan-worker-recovery-'));
    fs.rmSync(target,{recursive:true,force:true,maxRetries:4});
  }
}

// The owner stays parked for every request. No retry, stale digest or missing-file
// response can stand in for a positive observation of the held writer.
function checkRefusal(key,reply) {
  assert.ok(reply?.ok===false && typeof reply.error==='string' && reply.error,`${key}: expected refusal`);
  for (const field of ['content','digest','rawDigest','bom','diskDigest','diskRawDigest','diskBom','diskMtime',
    'exists','size','mtime','items','version','hits','totalHits','diff','files','data'])
    assert.ok(!(field in reply),`${key} leaked ${field}`);
  assert.ok(!reply.conflict && !reply.missing,`${key} reported a disk conflict or missing file`);
  assert.doesNotMatch(JSON.stringify(reply),/原稿|删除|\bagent\b|[a-f0-9]{64}/i,`${key} exposed protected data`);
}

function checkGuard(key,reply,live) {
  const launch=['dap','solution','target'].includes(key);
  checkRefusal(key,reply);
  if (live) {
    assert.doesNotMatch(reply.error,/Agent|验证|复测|未完成的保存|Ctrl\+Q/i,`${key} misreported live ownership: ${reply.error}`);
    assert.match(reply.error,/占用/,`${key} missing occupancy notice`);
    assert.ok(reply.agentActive===true && !reply.pendingSave && !reply.retry,`${key} missing live guard`);
    if (key==='diff' || key==='recheck') assert.equal(reply.busy,true);
  } else {
    assert.ok(!reply.agentActive && !reply.busy && !reply.retry,`${key} stale live guard`);
    assert.match(reply.error,/未完成的保存/,`${key} missing recovery notice`);
    if (!launch) assert.equal(reply.pendingSave,true,`${key} missing recovery flag`);
  }
}

function checkGuards(replies,live) {
  const keys=['read','stat','search','write','editor','group','diff','recheck','dap','solution'];
  if (live) keys.push('inspect');
  const errors=[];
  for (const key of keys) {
    try { checkGuard(key,replies[key],live); }
    catch (err) { errors.push(err); }
  }
  if (errors.length) throw new AggregateError(errors,errors.map(e=>e.message).join(' / '));
}

// With the guard gone the same non-launchable requests reach ordinary validation.
function checkIdle({diff,recheck,dap,solution}) {
  assert.equal(diff.ok,true);
  assert.match(recheck.error,/请等待当前运行/);
  for (const reply of [recheck,dap,solution]) {
    assert.ok(reply.ok===false && !reply.agentActive && !reply.pendingSave && !reply.busy && !reply.retry);
  }
  assert.match(dap.error,/调试工程已变化/);
  assert.match(solution.error,/请选择.*启动项目/);
}

async function ordinaryWriter({run,disk,journal},crash) {
  let live;
  // Start the observer first and keep it alive until the writer has actually exited.
  const after=await run({action:'writer-peer'},async (_,checkPeer)=>{
    disk(original);
    journal(false);
    await run({action:'writer',crash},async ()=>{
      disk(original);
      journal(false);
      live=await checkPeer();
      disk(original);
      journal(false);
    });
    disk(original);
    journal(false);
  });
  assert.equal(after.pending,false);
  assert.ok(after.inspect.ok && after.inspect.pending===false);
  assert.ok(after.read.ok && after.read.content===textOf(original['change.txt']));
  assert.equal(after.read.rawDigest,hash(original['change.txt']));
  assert.equal(after.write.ok,true);
  disk({...original,'change.txt':'\uFEFFretry\r\n'});
  journal(false);
  checkIdle(after.idle);
  checkGuards(live,true);
}

function checkOldHits(replies,live) {
  if (live) {
    for (const [key,reply] of Object.entries(replies)) {
      if (reply.ok!==false) continue;
      assert.doesNotMatch(reply.error,/Agent|临时验证|验证临时文件|复测|未完成的保存|Ctrl\+Q/i,
        `${key} misidentified the live owner: ${reply.error}`);
      if (reply.agentActive===true) assert.match(reply.error,/占用/,`${key} should report a busy workspace`);
    }
  }
  for (const key of ['read','stat','deleted','newFile','staleSave','write','editor','mixed']) {
    const reply=replies[key];
    // A disk conflict or missing-file result is not the editor's busy/recovery guard.
    assert.ok(reply.ok===false && reply.error && (reply[live?'agentActive':'pendingSave']===true || reply.retry===true),
      `${key} must reject the ${live?'active':'interrupted'} child probe: ${JSON.stringify(reply)}`);
    for (const field of ['content','digest','rawDigest','diskDigest','diskMtime','exists','size','mtime','items'])
      assert.ok(!(field in reply),`${key} leaked ${field}`);
    assert.ok(!reply.conflict && !reply.missing,`${key} misreported staged bytes as an external change`);
  }
  assert.ok(replies.search.ok===false ? replies.search.error && !replies.search.hits?.length :
    replies.search.ok===true && !replies.search.hits.some(hit=>hit.path.startsWith('server/')),
    `fresh search exposed probe: ${JSON.stringify(replies.search)}`);
  for (const key of ['copyOut','copyIn','copyDir']) {
    assert.ok(replies[key].ok===false && replies[key].error,`${key} ${JSON.stringify(replies[key])}`);
  }
}

// Start the solution first. Its process, active workspace and old hit paths survive
// the server probe, optional owner termination, recovery and successful retry.
async function searchRecovery({run,disk,journal,batch,inspect,workspace},live,dropManifest,siblingsOnly=false) {
  const at = rel=>path.join(workspace,rel);
  const text = rel=>fs.readFileSync(at(rel),'utf8');
  const during = {'change.txt':'agent','new.txt':'new','untouched.txt':'unchanged','batch.txt':'staged batch'};
  const action = dropManifest?'drop-manifest':'search-probe';
  const restored = await run({action:'search-peer',live,dropManifest,siblingsOnly},async (_,useOldHits)=>{
    disk(searchFiles);
    journal(false);
    let log;
    await run({action},async terminate=>{
      disk(during);
      assert.equal(fs.existsSync(at('server/zan.proj')),!dropManifest);
      log=journal(true);
      if (!live) await terminate();
      const replies=await useOldHits();
      assert.equal(replies.sibling.ok,true);
      assert.equal(replies.sibling.content,'SearchHit sibling');
      assert.equal(replies.siblingSave.ok,true);
      assert.equal(replies.unrelated.ok,true);
      assert.equal(replies.unrelated.items.length,2);
      assert.equal(text('notes.txt'),'edited');
      assert.equal(text('more.txt'),'also edited');
      assert.equal(text('frontend/src/other.txt'),'independent');
      if (!siblingsOnly) {
        try { checkOldHits(replies,live); }
        catch (err) {
          const paths=['server/src/change.txt','server/src/new.txt','server/src/remove.txt','server/src/batch.txt',
            'frontend/src/change.txt','frontend/src/out.txt','frontend/imported/change.txt','frontend/src/other.txt','notes.txt'];
          console.error('Actual fixture bytes after old hit access',JSON.stringify(Object.fromEntries(
            paths.map(p=>[p,fs.existsSync(at(p))?text(p):null]))));
          throw err;
        }
      }
      assert.equal(text('frontend/src/change.txt'),'SearchHit sibling','mixed save must be atomic');
      assert.deepEqual(fs.readdirSync(at('frontend/src')).sort(),['change.txt','other.txt']);
      assert.ok(!fs.existsSync(at('frontend/imported')));
      assert.ok(!fs.readdirSync(workspace).some(name=>name.startsWith('.zan-copy-')));
      disk(during);
      assert.deepEqual(journal(true),log,'child recovery record changed during rejected access');
    });
    if (!live) {
      const rows={'src/change.txt':['saved',false,false],'src/new.txt':['saved',true,false],'src/batch.txt':['saved',false,false],
        'src/remove.txt':['saved',false,true]};
      if (dropManifest) rows['zan.proj']=['saved',false,true];
      const version=await inspect('probe',rows);
      assert.deepEqual(journal(true),log);
      await batch('restore',version);
    }
    disk(searchFiles);
    assert.equal(text('server/zan.proj'),manifest);
    journal(false);
  });
  for (const key of ['read','stat','deleted','search','copyOut','copyIn','copyDir','write','editor','mixed'])
    assert.equal(restored[key].ok,true,`after recovery ${key} ${JSON.stringify(restored[key])}`);
  assert.equal(restored.read.content,'SearchHit original');
  assert.equal(restored.stat.exists,true);
  assert.equal(restored.deleted.content,'SearchHit removed');
  assert.equal(restored.search.totalHits,3);
  assert.equal(restored.mixed.items.length,2);
  assert.equal(text('frontend/src/change.txt'),'frontend saved');
  assert.equal(text('frontend/src/other.txt'),'independent');
  assert.equal(text('frontend/src/out.txt'),'SearchHit original');
  assert.deepEqual(fs.readdirSync(at('frontend/imported')).sort(),Object.keys(searchFiles).sort());
  for (const [key,value] of Object.entries(searchFiles)) assert.equal(text('frontend/imported/'+key),value);
  disk({...searchFiles,'change.txt':'server saved','remove.txt':'written','in.txt':'SearchHit sibling'});
  if (!dropManifest && !siblingsOnly) checkGuard('target',restored.target,live);
}

// The only journal belongs to the parent. Keep both original child processes
// alive until a fresh parent process has inspected and restored the exact version.
const launchSource = label=>`using System;\nclass MainApp { public static void Main() { Console.WriteLine("launch-${label}"); } }\n`;
const launchOriginal = {'Main.zan':launchSource('original')};
async function parentProbeLaunch({run,disk,journal,batch,inspect,workspace}) {
  const sibling=path.join(workspace,'frontend');
  fs.writeFileSync(path.join(sibling,'zan.proj'),manifest);
  fs.writeFileSync(path.join(sibling,'src','Main.zan'),launchSource('sibling'));
  const source=launchSource('staged');
  const child=(window,body)=>run({action:'child-window',window,launch:true},body);
  function ran({block,start,status,logs},label,since=0) {
    assert.equal(block,'');
    assert.ok(start.session>0 && status.session===start.session,JSON.stringify(start));
    assert.equal(status.mode,'run');
    assert.equal(status.lastError,'',JSON.stringify(logs));
    assert.equal(status.exitCode,0);
    assert.deepEqual(logs.lines.slice(since).join('').match(/launch-(?:original|sibling|staged)/g),['launch-'+label]);
  }
  let blocked;
  const server=await child('server',async (_,checkServer)=>{
    await child('frontend',async (_,checkSibling)=>{
      await run({action:'parent-probe',source,crash:true},()=>disk({'Main.zan':source}));
      const log=journal(true);
      const version=await inspect('probe',{'server/src/Main.zan':['saved',false,false]});
      blocked=await checkServer();
      ran(await checkSibling(),'sibling');
      disk({'Main.zan':source});
      assert.deepEqual(journal(true),log);
      await batch('restore',version);
      disk(launchOriginal);
    });
  });
  // Finish both positive controls even if the old host ran the staged source.
  ran(server.retry,'original',blocked.logs.lines.length);
  disk(launchOriginal);
  assert.equal(server.pending,false);
  assert.equal(blocked.start.ok,false,`unexpected child launch: ${JSON.stringify(blocked)}`);
  checkGuard('target',blocked.start,false);
  assert.deepEqual(JSON.parse(blocked.block),blocked.start);
  assert.equal(blocked.status.session,0);
  assert.deepEqual(blocked.logs.lines,[]);
}

async function parentRecovery({run,disk,file,journal,batch,inspect,workspace}) {
  const text = rel=>fs.readFileSync(path.join(workspace,rel),'utf8');
  const edit = (path,before,content)=>({path,content,expectedDigest:createHash('sha256').update(before).digest('hex')});
  const changes = {'change.txt':'parent edit','remove.txt':'parent write','batch.txt':'parent batch'};
  const files = [edit('notes.txt','notes','parent notes'),
    ...Object.entries(changes).map(([key,value])=>edit('server/src/'+key,searchFiles[key],value)),
    ...bulk.map(key=>({path:'server/src/'+key,content:'saved',expectedDigest:'missing'}))];
  const success = (replies,keys)=>{
    for (const key of keys) assert.equal(replies[key].ok,true,`${key} ${JSON.stringify(replies[key])}`);
    assert.equal(replies.stat.exists,true);
    if (replies.group) assert.equal(replies.group.items.length,2);
  };
  function siblingBytes() {
    assert.equal(text('frontend/src/change.txt'),'sibling saved');
    assert.equal(text('frontend/src/other.txt'),'also saved');
  }
  const server = await run({action:'child-window',window:'server'},async (_,checkServer)=>{
    const sibling = await run({action:'child-window',window:'frontend'},async (_,checkSibling)=>{
      disk(searchFiles);
      journal(false);
      await run({action:'parent-save',op:'save',editor:true,files},'partial');
      const log = journal(true);
      const written = bulk.filter(key=>fs.existsSync(file(key)));
      assert.ok(written.includes('item0.txt') && written.length<bulk.length,`missed partial parent save, ${written.length} written`);
      function partialBytes() {
        assert.equal(text('notes.txt'),'parent notes');
        for (const [key,value] of Object.entries({...searchFiles,...changes})) assert.equal(text('server/src/'+key),value);
        assert.deepEqual(bulk.filter(key=>fs.existsSync(file(key))),written);
        for (const key of written) assert.equal(text('server/src/'+key),'saved');
        assert.deepEqual(journal(true),log,'parent recovery record changed');
      }
      partialBytes();
      const replies = await checkServer();
      const independent = await checkSibling();
      success(independent,['read','stat','search','editor','group']);
      assert.equal(independent.read.content,'SearchHit sibling');
      assert.equal(independent.search.totalHits,1);
      siblingBytes();
      for (const key of ['read','stat','search','newFile','staleSave','write','editor','group']) {
        const reply = replies[key];
        assert.ok(reply.ok===false && reply.pendingSave===true && reply.error && !reply.conflict && !reply.missing,
          `${key} must reject interrupted parent save: ${JSON.stringify(reply)}`);
        for (const field of ['content','digest','rawDigest','diskDigest','diskMtime','exists','size','mtime','items','hits','totalHits'])
          assert.ok(!(field in reply),`${key} leaked ${field}`);
      }
      partialBytes();
      const rows = Object.fromEntries(files.map(entry=>{
        const created = entry.expectedDigest==='missing';
        const saved = !created || written.includes(path.basename(entry.path));
        return [entry.path,[saved?'saved':'original',created,false]];
      }));
      const version = await inspect('editor',rows);
      partialBytes();
      await batch('restore',version);
      journal(false);
      assert.equal(text('notes.txt'),'notes');
      disk(searchFiles);
      siblingBytes();
    });
    success(sibling,['read','stat']);
    assert.equal(sibling.read.content,'sibling saved');
  });
  success(server,['read','stat','search','write','editor','group']);
  assert.equal(server.read.content,searchFiles['change.txt']);
  assert.equal(server.search.totalHits,2);
  disk({'change.txt':'edited','remove.txt':'written','untouched.txt':'first','batch.txt':'second'});
  siblingBytes();
}

function checkDigests(reply,raw) {
  assert.equal(reply.digest,hash(textOf(raw)),'digest must cover text without BOM');
  assert.equal(reply.rawDigest,hash(raw),'rawDigest must cover all disk bytes');
}

async function interruptedFormatCommit(check,action) {
  const before = {}, after = {};
  const edits = bulk.map(key=>{
    before[key] = `\uFEFF原稿😀\r\n${key}`;
    after[key] = `\uFEFF改稿🚀\r\n第二行\r\n${key}`;
    return {path:'src/'+key,before:textOf(before[key]),content:textOf(after[key])};
  });
  const deferred = action==='format-selected' ? {'deferred.txt':'\uFEFFbefore\r\n'} : {};
  await check(`interrupted ${action}`,{...before,...deferred},async ({run,disk,file,inspect,batch})=>{
    await run({action,edits},'partial');
    const rows = {};
    let written = 0;
    for (const key of bulk) {
      const bytes = fs.readFileSync(file(key));
      const saved = bytes.equals(Buffer.from(after[key]));
      if (saved) written++;
      else assert.deepEqual(bytes,Buffer.from(before[key]),`unexpected partial bytes ${key}`);
      rows['src/'+key]=[saved?'saved':'original',false,false];
    }
    assert.ok(written>0 && written<bulk.length,`missed partial ${action}, ${written} replaced`);
    for (const [key,value] of Object.entries(deferred)) assert.deepEqual(fs.readFileSync(file(key)),Buffer.from(value));
    await batch('restore',await inspect('commit',rows));
    disk({...before,...deferred});
  });
}

async function formatCases(check) {
  for (const crash of [false,true]) await check(`format probe ${crash?'forced exit':'normal'}`,formatBefore,
    async ({run,disk,journal,inspect,batch})=>{
      const result = await run({action:'format-probe',edits:formatEdits,crash},()=>{
        disk(formatAfter);
        const log = journal(true);
        const {items,kind} = JSON.parse(log.subarray(65).toString());
        assert.equal(kind,'probe');
        assert.deepEqual(items.map(item=>item.path).sort(),formatEdits.map(edit=>edit.path).sort());
        for (const item of items) {
          const key = path.basename(item.path);
          assert.equal(item.before,hash(formatBefore[key]),`before ${key}`);
          assert.equal(item.after,hash(formatAfter[key]),`after ${key}`);
          assert.deepEqual(Buffer.from(item.original,'base64'),Buffer.from(formatBefore[key]),`backup ${key}`);
        }
      });
      if (crash) {
        disk(formatAfter);
        const rows = Object.fromEntries(formatEdits.map(edit=>[edit.path,['saved',false,false]]));
        await batch('restore',await inspect('probe',rows));
      } else assert.equal(result.pending,false);
      disk(formatBefore);
      journal(false);
    });
  await check('format selected then remaining', {...formatBefore,'deferred.txt':'\uFEFFbefore\r\n'},async ({run,disk,journal})=>{
    const result = await run({action:'format-selected',edits:formatEdits},()=>{
      disk({...formatAfter,'deferred.txt':'\uFEFFbefore\r\n'});
      journal(false);
    });
    assert.equal(result.pending,false);
    disk({...formatAfter,'deferred.txt':'\uFEFFlater\r\n'});
  });
  await check('format commit all',formatBefore,async ({run,disk})=>{
    assert.equal((await run({action:'format-all',edits:formatEdits})).pending,false);
    disk(formatAfter);
  });
  for (const action of ['format-selected','format-all']) await interruptedFormatCommit(check,action);
  await check('format stale draft after BOM removal',formatBefore,async ({run,disk,write,journal})=>{
    const external = {...formatBefore,'bom.txt':textOf(formatBefore['bom.txt'])};
    const result = await run({action:'format-stale',edits:formatEdits},()=>{
      disk(formatBefore);
      journal(false);
      write('bom.txt',external['bom.txt']);
    });
    assert.equal(result.pending,false);
    disk(external);
  });
  const files = formatEdits.map(({path,before,content})=>({
    path,content,expectedDigest:hash(before),expectedRaw:hash(formatBefore[path.slice('src/'.length)])
  }));
  await check('format text and raw digests',formatBefore,async ({run,disk})=>{
    const {reply:opened} = await run({action:'format-read',path:'src/bom.txt'});
    assert.equal(opened.ok,true);
    assert.equal(opened.content,textOf(formatBefore['bom.txt']));
    checkDigests(opened,formatBefore['bom.txt']);
    const {reply,pending} = await run({action:'batch',op:'save',files});
    assert.equal(reply.ok,true,JSON.stringify(reply));
    assert.equal(pending,false);
    disk(formatAfter);
    assert.deepEqual(reply.items.map(row=>row.path).sort(),files.map(entry=>entry.path).sort());
    for (const row of reply.items) checkDigests(row,formatAfter[path.basename(row.path)]);
  });
  await check('format stale expectedRaw after BOM removal',formatBefore,async ({run,disk,write})=>{
    const plain = textOf(formatBefore['bom.txt']);
    write('bom.txt',plain);
    // The text digest is still correct. Put a valid write first to require atomic rejection.
    const stale = await run({action:'batch',op:'save',files:[files[1],files[0]]});
    assert.equal(stale.reply.ok,false);
    assert.ok(stale.reply.error && stale.reply.error.includes('bom.txt'));
    assert.equal(stale.pending,false);
    disk({...formatBefore,'bom.txt':plain});
    const fresh = await run({action:'batch',op:'save',files:[files[1],{...files[0],expectedRaw:hash(plain)}]});
    assert.equal(fresh.reply.ok,true,JSON.stringify(fresh.reply));
    assert.equal(fresh.pending,false);
    disk({...formatBefore,'bom.txt':textOf(formatAfter['bom.txt']),'plain.txt':formatAfter['plain.txt']});
  });
}

function discardPayload(reset,mode,{projectId,sessionId,revision,other,page}) {
  const request = {projectId,sessionId,revision};
  if (mode==='missing both') return JSON.stringify(request);
  if (reset) Object.assign(request,{historyVersion:page.historyVersion,total:page.total});
  else request.path = 'src/change.txt';
  switch (mode) {
    case 'legacy': return reset ? '' : request.path;
    case 'malformed': return '{';
    case 'wrong project': request.projectId += '-other'; break;
    case 'wrong session': request.sessionId = other; break;
    case 'string revision': request.revision = String(revision); break;
    case 'string total': request.total = String(page.total); break;
    case 'page length': request.total = page.entries.length; break;
    case 'empty version': request.historyVersion = ''; break;
    case 'clean path': request.path = 'src/untouched.txt'; break;
    case 'delete': request.path = 'src/remove.txt'; break;
    case 'create': request.path = 'src/new.txt'; break;
  }
  if (mode.startsWith('missing ')) delete request[mode.slice(8)];
  return JSON.stringify(request);
}

async function discardCases(check) {
  const initial = {...original,'untouched.txt':'clean'};
  const manual = {...initial,'change.txt':'\uFEFF手动保存😀\r\n'};
  const common = ['success','legacy','switch','wrong session','wrong project','edit','task','chat','worker','writer',
    'malformed','missing projectId','missing sessionId','missing revision','string revision'];
  for (const op of ['discard_dirty_file','rollback_and_reset']) {
    const reset = op==='rollback_and_reset';
    const extra = reset ? ['append','forget','missing historyVersion','missing total','missing both','empty version',
      'string total','page length','external history','index failure'] : ['missing path','clean path','delete','create'];
    for (const mode of [...common,...extra]) {
      await check(`${op} / ${mode}`,initial,async ({run,write,disk,workspace,control})=>{
        const wal = path.join(workspace,'.zan','sessions.wal');
        const transcript = id => path.join(workspace,'.zan','sessions',id+'.jsonl');
        // In the append-only case even the working files stay unchanged.
        const appended = mode==='append' || mode==='missing both';
        const expectedDisk = appended || mode==='forget' ? initial : manual;
        let review, targetBytes, otherBytes, index;
        const result = await run({action:'discard',op,mode},()=>{
          review = JSON.parse(fs.readFileSync(control('review.json'),'utf8'));
          const {sessionId,other,page} = review;
          assert.match(sessionId,/^sess_[\w-]+$/);
          assert.match(other,/^sess_[\w-]+$/);
          assert.notEqual(sessionId,other);
          assert.ok(review.projectId && Number.isInteger(review.revision) && review.revision>0);
          assert.ok(typeof page.historyVersion==='string' && page.historyVersion);
          assert.ok(page.offset>0 && page.total===page.offset+page.entries.length);
          disk(initial);
          if (expectedDisk===manual) write('change.txt',manual['change.txt']);
          if (mode==='external history') fs.appendFileSync(transcript(sessionId),'{"role":"user","content":"external"}\n');
          if (mode==='index failure') fs.mkdirSync(wal+'.tmp');
          targetBytes = fs.readFileSync(transcript(sessionId));
          otherBytes = fs.readFileSync(transcript(other));
          index = fs.readFileSync(wal);
          assert.ok(targetBytes.includes('reviewed message 0') && otherBytes.includes('unrelated message'));
          fs.writeFileSync(control('payload.txt'),discardPayload(reset,mode,review));
        });
        const {sessionId,other,revision,page} = review;
        const {before,after,reply} = result;
        const success = ['success','create','delete'].includes(mode);
        const changed = mode==='edit' ? 'after confirmation' : 'latest';
        const changes = {'src/change.txt':changed,'src/remove.txt':false,'src/new.txt':'created'};
        assert.equal(before.active,['switch','legacy'].includes(mode) ? other : sessionId);
        assert.equal(before.draft.dirty,true);
        assert.deepEqual(before.draft.changes,changes);
        assert.deepEqual(before.draft.snapshots.map(s=>s.label),['first turn','second turn']);
        if (mode==='edit') assert.ok(before.draft.revision>revision);
        else assert.equal(before.draft.revision,revision);
        if (mode==='forget') assert.notEqual(before.page.historyVersion,page.historyVersion);
        else assert.equal(before.page.historyVersion,page.historyVersion);
        assert.equal(before.page.total,page.total+Number(appended));
        assert.equal(before.target.entries.length,before.page.total);
        if (appended) {
          assert.equal(before.page.entries.at(-1).content,'after confirmation');
          assert.ok(targetBytes.includes('after confirmation'));
        }
        disk(expectedDisk);
        assert.equal(result.pending,false);
        const detail = JSON.stringify({reply,sessionId,active:after.active,changes:after.draft.changes,
          snapshots:after.draft.snapshots.length,revision:[revision,before.draft.revision,after.draft.revision],
          total:[page.total,before.page.total,after.page.total],other:[before.other.total,after.other.total]});
        assert.equal(reply.ok,success,detail);
        if (['task','chat','worker','writer'].includes(mode)) assert.equal(reply.busy,true,detail);
        if (mode==='writer') assert.equal(reply.agentActive,true,detail);
        assert.equal(after.active,before.active);
        assert.deepEqual(after.other,before.other);
        assert.deepEqual(fs.readFileSync(transcript(other)),otherBytes);
        const record = (state,id) => state.sessions.find(s=>s.id===id);
        assert.deepEqual(record(after,other),record(before,other));
        assert.deepEqual(after.sessions.map(s=>s.id),before.sessions.map(s=>s.id));
        if (!success || !reset) {
          assert.deepEqual(after.target,before.target);
          assert.deepEqual(after.page,before.page);
          assert.deepEqual(after.sessions,before.sessions);
          assert.deepEqual(fs.readFileSync(transcript(sessionId)),targetBytes);
          assert.deepEqual(fs.readFileSync(wal),index);
        }
        if (!success) {
          assert.deepEqual(after.draft,before.draft);
          return;
        }
        assert.ok(after.draft.revision>before.draft.revision,detail);
        const cleanText = textOf(manual['change.txt']);
        if (!reset) {
          const file = JSON.parse(discardPayload(false,mode,review)).path;
          delete changes[file];
          assert.deepEqual(after.draft.changes,changes);
          assert.equal(after.draft.dirty,true);
          assert.equal(after.draft.text,mode==='success' ? cleanText : changed);
          assert.equal(after.draft.removed,mode!=='delete');
          assert.equal(after.draft.created,mode!=='create');
          return;
        }
        // A single Rollback restores the second turn. Neither checkpoint nor
        // the normal undo path may bring a discarded turn back.
        for (const state of [after.draft,result.restored,result.rolled]) {
          assert.deepEqual(state.changes,{},detail);
          assert.deepEqual(state.snapshots,[]);
          assert.equal(state.dirty,false);
          assert.equal(state.text,cleanText);
          assert.ok(!state.removed && !state.created);
        }
        assert.equal(result.restore.ok,false);
        assert.ok(after.target.entries.every(entry=>entry.role==='system'));
        assert.equal(record(after,sessionId).messageCount,0);
        assert.equal(record(after,sessionId).storedBytes,0);
        assert.ok(!fs.existsSync(transcript(sessionId)) || fs.statSync(transcript(sessionId)).size===0);
        const row = (bytes,id) => bytes.toString().split('\n').find(line=>line.startsWith(id+'|'));
        const saved = fs.readFileSync(wal);
        assert.equal(row(saved,other),row(index,other));
        assert.deepEqual(row(saved,sessionId).split('|').slice(4,6),['0','0']);
      });
    }
  }
}

// Set the exact timestamp before the reader opens the project. Restoring a
// rounded JS Date from an arbitrary NTFS timestamp would leave a detectable edit.
function replaceHistoryBytes(file,stamp,from,to) {
  const stat = fs.statSync(file,{bigint:true});
  const bytes = fs.readFileSync(file);
  const at = bytes.indexOf(from);
  assert.ok(at>=0 && at===bytes.lastIndexOf(from));
  assert.equal(Buffer.byteLength(from),Buffer.byteLength(to));
  const edited = Buffer.from(bytes);
  edited.write(to,at);
  fs.writeFileSync(file,edited);
  fs.utimesSync(file,stamp,stamp);
  const after = fs.statSync(file,{bigint:true});
  assert.equal(stat.mtimeNs,BigInt(stamp)*1000000000n);
  assert.equal(after.mtimeNs,stat.mtimeNs);
  assert.equal(after.size,stat.size);
  assert.deepEqual(fs.readFileSync(file),edited);
  assert.notDeepEqual(edited,bytes);
}

function historyStore(workspace) {
  const db = path.join(workspace,'.zan');
  const wal = path.join(db,'sessions.wal');
  const transcripts = path.join(db,'sessions');
  const jsonl = id => path.join(transcripts,`${id}.jsonl`);
  const read = file => fs.readFileSync(file);
  const row = (bytes,id) => bytes.toString().split('\n').find(line=>line.startsWith(id+'|'));
  const snapshot = () => ({
    wal:read(wal),
    files:Object.fromEntries(fs.readdirSync(transcripts).filter(n=>n.endsWith('.jsonl'))
      .map(n=>[n,read(path.join(transcripts,n))]))
  });
  return {db,wal,jsonl,read,row,snapshot};
}

async function historyConflict({run,workspace,control,disk,write},mode,op,append=false) {
  const {target,other} = await run({action:'history-seed'});
  const {db,wal,jsonl,read,row,snapshot} = historyStore(workspace);
  assert.match(target,/^sess_[0-9_]+$/);
  assert.match(other,/^sess_[0-9_]+$/);
  assert.notEqual(target,other);
  const stamp = 1700000000;
  for (const file of [wal,jsonl(target),jsonl(other)]) fs.utimesSync(file,stamp,stamp);
  const initial = snapshot();
  assert.ok(initial.files[target+'.jsonl'].includes('original text'));
  assert.ok(initial.files[other+'.jsonl'].includes('untouched conversation'));
  assert.equal(row(initial.wal,'ACTIVE'),'ACTIVE|'+target);
  const manual = {...original,'change.txt':'\uFEFF手动编辑😀\r\n'};
  const locking = mode==='lock' || mode==='killed lock';
  const retry = mode==='index failure' || mode==='delete failure' || locking;
  let expected, opened, peerId;
  if (mode==='unopened') {
    const result = await run({action:'history-list',other},()=>{
      assert.deepEqual(snapshot(),initial);
      replaceHistoryBytes(jsonl(other),stamp,'untouched conversation','hand-edit conversation');
      expected = snapshot();
    });
    assert.equal(result.reply.ok,false,`unopened delete ${JSON.stringify(result.reply)}, file present=${fs.existsSync(jsonl(other))}`);
    assert.deepEqual(result.remaining.map(s=>s.id),result.sessions.map(s=>s.id));
    assert.deepEqual(result.after,result.active);
    assert.deepEqual(result.remainingDraft,result.draft);
    assert.deepEqual(snapshot(),expected);
    disk(original);
    return;
  }
  function verifyClear(state,saved) {
    assert.equal(row(saved.wal,other),row(initial.wal,other));
    assert.deepEqual(saved.files[other+'.jsonl'],initial.files[other+'.jsonl']);
    assert.equal(saved.files[target+'.jsonl']?.length ?? 0,0);
    assert.deepEqual(state.other,opened.other);
    if (op==='delete_session') {
      assert.equal(row(saved.wal,target),undefined);
      assert.equal(state.active,other);
    } else {
      assert.deepEqual(row(saved.wal,target).split('|').slice(4,6),['0','0']);
      assert.ok(state.target.entries.every(entry=>entry.role==='system'));
    }
    assert.equal(row(saved.wal,'ACTIVE'),'ACTIVE|'+state.active);
    if (op==='rollback_and_reset') {
      assert.deepEqual(state.draft.changes,{});
      assert.deepEqual(state.draft.snapshots,[]);
      assert.equal(state.draft.text,textOf(manual['change.txt']));
    } else assert.deepEqual(state.draft,opened.draft);
  }
  const result = await run({action:'history-window',target,other,op,append,retry},async (_,attempt)=>{
    opened = JSON.parse(read(control('opened.json')).toString());
    assert.equal(opened.active,target);
    assert.equal(opened.target.entries.at(-1).content,'original text');
    assert.equal(opened.other.entries.at(-1).content,'untouched conversation');
    assert.equal(opened.draft.snapshots.length,2);
    assert.deepEqual(opened.draft.changes,{'src/change.txt':'latest','src/remove.txt':false,'src/new.txt':'created'});
    assert.deepEqual(snapshot(),initial);
    disk(original);
    write('change.txt',manual['change.txt']);
    async function checkAction() {
      expected = snapshot();
      // Observe both steps even on the old engine where the append itself
      // already changed the file. Always let the actual delete run.
      let appended;
      const {before,after,reply} = await attempt(()=>{
        appended = snapshot();
        if (mode==='edited suffix') {
          fs.utimesSync(jsonl(target),stamp,stamp);
          replaceHistoryBytes(jsonl(target),stamp,'local after conflict','other after conflict');
        }
      });
      const detail = JSON.stringify({reply,active:after.active,changes:after.draft.changes,
        total:after.page.total,walChanged:!read(wal).equals(expected.wal),targetPresent:fs.existsSync(jsonl(target))});
      if (append) {
        if (mode==='peer' || mode==='clean' || mode==='edited suffix') {
          const prefix = expected.files[target+'.jsonl'];
          const bytes = appended.files[target+'.jsonl'];
          assert.deepEqual(bytes.subarray(0,prefix.length),prefix);
          assert.equal(JSON.parse(bytes.subarray(prefix.length).toString()).content,'local after conflict');
          assert.equal(row(appended.wal,target).split('|')[4],'2');
          assert.equal(row(appended.wal,other),row(expected.wal,other));
          if (peerId) assert.equal(row(appended.wal,peerId),row(expected.wal,peerId));
          assert.deepEqual(appended.files,{...expected.files,[target+'.jsonl']:bytes});
        } else {
          assert.deepEqual(appended,expected,'stale append changed persistent history '+detail);
          assert.ok(before.sessions.find(s=>s.id===target).storageNotice,'memory-only append needs a notice');
        }
        expected = appended;
        if (mode==='edited suffix') {
          const bytes = appended.files[target+'.jsonl'];
          expected.files[target+'.jsonl'] = Buffer.from(bytes.toString().replace('local after conflict','other after conflict'));
        }
      }
      assert.deepEqual(before.draft,opened.draft);
      assert.equal(before.active,target);
      assert.equal(before.page.total,opened.page.total+Number(append));
      if (append) assert.equal(before.target.entries.at(-1).content,'local after conflict');
      else assert.deepEqual(before.target,opened.target);
      disk(manual);
      const saved = snapshot();
      if (mode==='clean') {
        assert.equal(reply.ok,true,detail);
        verifyClear(after,saved);
        expected = saved;
        return;
      }
      if (mode==='peer') {
        // Updates to unrelated rows can merge, including a new session absent
        // from the first window's cached list. Check the row and its bytes.
        assert.equal(reply.ok,true,detail);
        assert.equal(row(saved.wal,peerId),row(expected.wal,peerId),detail);
        assert.deepEqual(saved.files[peerId+'.jsonl'],expected.files[peerId+'.jsonl']);
        if (op==='select_session' || op==='create_session') {
          assert.equal(after.active,op==='select_session' ? other : reply.sessionId);
          assert.equal(row(saved.wal,'ACTIVE'),'ACTIVE|'+after.active);
          assert.equal(row(saved.wal,other),row(initial.wal,other));
          assert.deepEqual(after.draft,opened.draft);
          assert.deepEqual(after.target,before.target);
          if (append) {
            assert.ok(saved.files[target+'.jsonl'].includes('local after conflict'));
            assert.equal(row(saved.wal,target).split('|')[4],'2');
          } else {
            assert.deepEqual(saved.files,expected.files);
            assert.equal(row(saved.wal,target),row(initial.wal,target));
          }
          if (op==='create_session') assert.ok(row(saved.wal,after.active).includes('stale window'));
        } else verifyClear(after,saved);
        expected = saved;
        return;
      }
      assert.equal(reply.ok,false,detail);
      assert.deepEqual(after.draft,opened.draft,detail);
      assert.deepEqual(after.other,opened.other);
      assert.deepEqual(after.target,before.target,detail);
      assert.deepEqual(after.page,before.page);
      assert.equal(after.active,target);
      const metadata = state => state.sessions.map(({storageNotice,...record})=>record);
      assert.deepEqual(metadata(after),metadata(before));
      if (mode!=='edited suffix') {
        const expectedRows = metadata(opened);
        const prior = expectedRows.find(s=>s.id===target);
        if (append && 'deleteVersion' in prior) {
          // Even a memory-only append invalidates a list confirmation. No
          // persisted counters or unrelated row versions may change with it.
          const next = deleteVersion(before,target);
          assert.notEqual(next,prior.deleteVersion);
          prior.deleteVersion = next;
        }
        assert.deepEqual(metadata(before),expectedRows);
      }
      assert.deepEqual(saved,expected,detail);
    }
    if (mode.startsWith('peer')) {
      const peer = await run({action:'history-peer',target,mode},async ()=>{
        const updated = snapshot();
        assert.equal(row(updated.wal,other),row(initial.wal,other));
        assert.deepEqual(updated.files[other+'.jsonl'],initial.files[other+'.jsonl']);
        const added = Object.keys(updated.files).filter(name=>!(name in initial.files));
        assert.equal(added.length,1);
        assert.ok(updated.files[added[0]].includes('second window message'));
        peerId = path.basename(added[0],'.jsonl');
        assert.ok(row(updated.wal,peerId).includes('second window'));
        assert.equal(row(updated.wal,'ACTIVE'),'ACTIVE|'+(mode==='peer deleted' ? peerId : target));
        if (mode==='peer deleted') {
          assert.equal(row(updated.wal,target),undefined);
          assert.equal(updated.files[target+'.jsonl'],undefined);
        } else if (mode==='peer changed') {
          assert.notEqual(row(updated.wal,target),row(initial.wal,target));
          assert.ok(updated.files[target+'.jsonl'].includes('peer added to target'));
        } else {
          assert.equal(row(updated.wal,target),row(initial.wal,target));
          assert.deepEqual(updated.files[target+'.jsonl'],initial.files[target+'.jsonl']);
        }
        await checkAction();
      });
      assert.equal(peer.id,peerId);
    } else if (locking) {
      await run({action:'history-lock'},async terminate=>{
        assert.ok(fs.existsSync(path.join(db,'sessions.lock')));
        await checkAction();
        if (mode==='killed lock') await terminate();
      });
    } else if (mode==='delete failure') {
      // On Windows the read-only transcript remains readable for the digest
      // checks, but deletion after WAL publication fails.
      fs.chmodSync(jsonl(target),0o444);
      try { await checkAction(); }
      finally { if (fs.existsSync(jsonl(target))) fs.chmodSync(jsonl(target),0o644); }
    } else {
      if (mode==='jsonl') replaceHistoryBytes(jsonl(target),stamp,'original text','external text');
      else if (mode==='wal') replaceHistoryBytes(wal,stamp,'local title','other title');
      else if (mode==='index failure') fs.mkdirSync(wal+'.tmp');
      else assert.ok(mode==='clean' || mode==='edited suffix');
      await checkAction();
      if (mode==='index failure') fs.rmdirSync(wal+'.tmp');
    }
    assert.deepEqual(snapshot(),expected);
  });
  assert.equal(result.pending,false);
  disk(manual);
  if (!retry) {
    assert.deepEqual(snapshot(),expected);
    return;
  }
  assert.equal(result.retry.ok,true,JSON.stringify(result.retry));
  verifyClear(result.retried,snapshot());
}

async function historyCases(check) {
  const test = (mode,op,append=false) => check(`history / ${mode} / ${append?'append then ':''}${op}`,
    original,ctx=>historyConflict(ctx,mode,op,append));
  for (const op of ['rollback_and_reset','clear_history','delete_session']) {
    for (const mode of ['jsonl','wal','peer','peer changed','peer deleted','index failure','lock']) await test(mode,op);
    if (process.platform==='win32') await test('delete failure',op);
  }
  for (const mode of ['jsonl','wal','peer changed','peer deleted']) await test(mode,'delete_session',true);
  await test('jsonl','rollback_and_reset',true);
  await test('clean','rollback_and_reset',true);
  await test('edited suffix','rollback_and_reset',true);
  await test('unopened','delete_session');
  for (const op of ['select_session','create_session']) await test('peer',op);
  await test('peer','select_session',true);
  await test('killed lock','rollback_and_reset');
}

function deleteVersion(view,id) {
  const version = view.sessions.find(s=>s.id===id)?.deleteVersion;
  assert.ok(typeof version==='string' && version.trim(),`missing sessions[${id}].deleteVersion`);
  return version;
}

function historyPayload(op,mode,review,target,other) {
  const {projectId,page,active} = review;
  assert.ok(projectId && review.sessions.some(s=>s.id===target));
  const remove = op==='delete_session';
  if (mode==='legacy') return remove ? target : `${projectId}|${target}`;
  const body = {projectId,sessionId:target};
  const version = remove ? 'deleteVersion' : 'historyVersion';
  if (remove) body.deleteVersion = deleteVersion(review,target);
  else {
    assert.equal(active,target);
    assert.ok(typeof page.historyVersion==='string' && page.historyVersion.trim());
    assert.equal(page.total,page.offset+page.entries.length);
    Object.assign(body,{historyVersion:page.historyVersion,total:page.total});
  }
  if (mode.startsWith('missing ')) delete body[mode.slice(8)];
  switch (mode) {
    case 'malformed': return JSON.stringify(body).slice(0,-1);
    case 'wrong project': body.projectId += '-stale'; break;
    case 'wrong session': body.sessionId = other; break;
    case 'wrong version': body[version] = remove ? deleteVersion(review,other) : page.historyVersion+'-stale'; break;
    case 'empty version': body[version] = ' '; break;
    case 'numeric version': body[version] = 1; break;
    case 'string total': body.total = String(page.total); break;
    case 'fractional total': body.total += 0.5; break;
    case 'negative total': body.total = -1; break;
    case 'page length': assert.ok(page.offset>0); body.total = page.entries.length; break;
    case 'mixed fields': body[remove?'historyVersion':'deleteVersion'] = body[version]; break;
  }
  return JSON.stringify(body);
}

async function confirmedHistory({run,workspace,control,disk,write},op,mode) {
  const {target:active,other} = await run({action:'history-seed'});
  const remove = op==='delete_session';
  const inactive = ['inactive','inactive append','unrelated append'].includes(mode);
  const target = inactive ? other : active;
  const keep = inactive ? active : other;
  const {read,wal,row,snapshot,jsonl} = historyStore(workspace);
  const seed = snapshot();
  const second = control('second');
  if (mode==='same id') {
    fs.mkdirSync(path.join(second,'src'),{recursive:true});
    fs.writeFileSync(path.join(second,'zan.proj'),manifest);
    for (const [key,value] of Object.entries(original)) fs.writeFileSync(path.join(second,'src',key),value);
    const twin = historyStore(second);
    fs.mkdirSync(path.dirname(twin.jsonl(active)),{recursive:true});
    fs.copyFileSync(wal,twin.wal);
    for (const id of [active,other]) fs.copyFileSync(jsonl(id),twin.jsonl(id));
    assert.deepEqual(twin.snapshot(),seed);
  }
  const manual = {...original,'change.txt':'\uFEFF手动保留😀\r\n'};
  let review, expected;
  const {before,after,reply,original:returned,pending} = await run({
    action:'history-confirm',op,mode,active,other,target
  },()=>{
    review = JSON.parse(read(control('review.json')));
    assert.equal(review.active,active);
    assert.equal(review.draft.snapshots.length,2);
    assert.equal(review.page.entries.at(-1).content,mode==='paged' || mode==='page length' ? 'page entry 16' : 'original text');
    if (mode==='paged') assert.ok(review.page.offset>0);
    if (mode==='inactive append') assert.equal(review.inactive.entries.at(-1).content,'untouched conversation');
    else if (inactive) assert.equal(review.inactive,undefined);
    write('change.txt',manual['change.txt']);
    expected = snapshot();
    fs.writeFileSync(control('payload.txt'),historyPayload(op,mode,review,target,other));
  });
  disk(manual);
  assert.equal(pending,false);
  assert.deepEqual(after.draft,before.draft);
  assert.equal(after.projectId,before.projectId);
  if (mode==='same id') {
    assert.notEqual(before.projectId,review.projectId);
    assert.equal(before.active,target);
    assert.deepEqual(returned,review);
    assert.deepEqual(historyStore(second).snapshot(),seed);
    for (const [key,value] of Object.entries(original))
      assert.deepEqual(read(path.join(second,'src',key)),Buffer.from(value));
  } else {
    assert.equal(before.projectId,review.projectId);
    assert.deepEqual(before.draft,review.draft);
  }
  if (mode==='switch') assert.equal(before.active,other);
  if (mode==='append' || mode==='inactive append' || mode==='memory append') {
    assert.equal(before.active,active);
    const memory = mode==='memory append';
    if (memory) assert.deepEqual(expected,seed);
    else {
      assert.ok(expected.files[target+'.jsonl'].includes('added after review'));
      assert.equal(row(expected.wal,target).split('|')[4],'2');
    }
    if (remove) assert.notEqual(deleteVersion(before,target),deleteVersion(review,target));
    if (inactive) {
      assert.deepEqual(before.page,review.page);
      assert.equal(before.inactive.entries.at(-1).content,'added after review');
    } else {
      assert.equal(before.page.historyVersion,review.page.historyVersion);
      assert.equal(before.page.total,review.page.total+1);
      assert.equal(before.page.entries.at(-1).content,memory?'unsaved after review':'added after review');
    }
  }
  if (mode==='forget') {
    assert.equal(before.page.total,review.page.total);
    assert.notEqual(before.page.historyVersion,review.page.historyVersion);
    if (remove) assert.notEqual(deleteVersion(before,target),deleteVersion(review,target));
    assert.deepEqual(expected,seed);
  }
  if (mode==='unrelated append') {
    assert.ok(expected.files[active+'.jsonl'].includes('keep this new message'));
    assert.notEqual(deleteVersion(before,active),deleteVersion(review,active));
    assert.equal(deleteVersion(before,target),deleteVersion(review,target));
  }
  const success = ['success','paged','legacy','inactive','unrelated append'].includes(mode);
  assert.equal(reply.ok,success,JSON.stringify(reply));
  const saved = snapshot();
  if (!success) {
    assert.ok(reply.error,JSON.stringify(reply));
    assert.deepEqual(after,before);
    assert.deepEqual(saved,expected);
    return;
  }
  assert.equal(after.active,remove ? keep : active);
  assert.equal(row(saved.wal,'ACTIVE'),'ACTIVE|'+after.active);
  assert.equal(row(saved.wal,keep),row(expected.wal,keep));
  assert.deepEqual(saved.files[keep+'.jsonl'],expected.files[keep+'.jsonl']);
  assert.equal(saved.files[target+'.jsonl']?.length ?? 0,0);
  if (remove) {
    assert.equal(row(saved.wal,target),undefined);
    assert.deepEqual(after.sessions.map(s=>s.id),[keep]);
    if (inactive) assert.deepEqual(after.page,before.page);
    else assert.equal(after.page.entries.at(-1).content,'untouched conversation');
  } else {
    assert.deepEqual(row(saved.wal,target).split('|').slice(4,6),['0','0']);
    assert.ok(after.page.entries.every(e=>e.role==='system'));
    assert.equal(after.sessions.length,2);
    assert.equal(after.sessions.find(s=>s.id===target).storedBytes,0);
    assert.notEqual(after.page.historyVersion,review.page.historyVersion);
  }
}

// Window A has reviewed the active row. Window B removes the first fallback
// row. A must never delete the last disk row or activate the removed fallback.
async function crossedDeletes({run,workspace,control,disk},legacy,three) {
  const {target:active,other,third} = await run({action:'history-seed',third:three});
  const {read,row,snapshot} = historyStore(workspace);
  const initial = snapshot();
  const op = 'delete_session';
  const mode = legacy ? 'legacy' : 'success';
  const request = {op,mode,active,count:three?3:2};
  const survivor = three ? third : active;
  let retained;
  const result = await run({...request,action:'history-confirm',target:active,follow:true},async (_,attempt)=>{
    const a = JSON.parse(read(control('review.json')));
    assert.deepEqual(a.sessions.map(s=>s.id),three ? [other,active,third] : [other,active]);
    fs.writeFileSync(control('payload.txt'),historyPayload(op,mode,a,active,other));
    const peer = await run({...request,action:'confirm-peer',target:other},()=>{
      const b = JSON.parse(read(control('peer/review.json')));
      assert.equal(b.active,active);
      assert.deepEqual(b.sessions.map(s=>s.id),a.sessions.map(s=>s.id));
      assert.deepEqual(snapshot(),initial);
      fs.writeFileSync(control('peer/payload.txt'),historyPayload(op,mode,b,other,active));
    });
    assert.equal(peer.reply.ok,true,JSON.stringify(peer.reply));
    assert.equal(peer.after.active,active);
    assert.deepEqual(peer.after.draft,peer.before.draft);
    assert.deepEqual(peer.after.page,peer.before.page);
    const first = snapshot();
    assert.equal(row(first.wal,other),undefined);
    assert.equal(first.files[other+'.jsonl'],undefined);
    assert.equal(row(first.wal,'ACTIVE'),'ACTIVE|'+active);
    assert.equal(row(first.wal,active),row(initial.wal,active));
    assert.deepEqual(first.files[active+'.jsonl'],initial.files[active+'.jsonl']);
    const {before,reply,after} = await attempt();
    retained = snapshot();
    const detail = JSON.stringify({reply,active:after.active,wal:retained.wal.toString(),files:Object.keys(retained.files)});
    assert.equal(reply.ok,three,detail);
    assert.deepEqual(after.draft,before.draft);
    if (!three) {
      assert.deepEqual(retained,first,detail);
      assert.deepEqual(after.page,before.page);
    } else {
      assert.equal(row(retained.wal,active),undefined);
      assert.equal(retained.files[active+'.jsonl'],undefined);
      assert.equal(after.page.entries.at(-1).content,'third conversation');
    }
    assert.equal(after.active,survivor,detail);
    assert.equal(row(retained.wal,'ACTIVE'),'ACTIVE|'+survivor);
    assert.equal(row(retained.wal,survivor),row(initial.wal,survivor));
    assert.deepEqual(retained.files,{[survivor+'.jsonl']:initial.files[survivor+'.jsonl']});
  });
  const end = snapshot();
  assert.equal(result.continued.active,survivor);
  assert.equal(result.continued.page.entries.at(-1).content,'survivor still writable');
  assert.deepEqual(result.continued.draft,result.before.draft);
  assert.equal(row(end.wal,'ACTIVE'),'ACTIVE|'+survivor);
  assert.equal(row(end.wal,other),undefined);
  if (three) assert.equal(row(end.wal,active),undefined);
  assert.equal(row(end.wal,survivor).split('|')[4],'2');
  assert.deepEqual(Object.keys(end.files),[survivor+'.jsonl']);
  checkSingleAppend(retained,end,survivor,'survivor still writable');
  disk(original);
}

function checkSingleAppend(before,after,id,content) {
  const prefix = before.files[id+'.jsonl'];
  const bytes = after.files[id+'.jsonl'];
  assert.deepEqual(bytes.subarray(0,prefix.length),prefix);
  assert.equal(JSON.parse(bytes.subarray(prefix.length).toString()).content,content);
}

async function historyQuota({run,workspace,control,disk}) {
  const {read,row,snapshot,jsonl} = historyStore(workspace);
  let review,initial;
  const {blocked,after} = await run({action:'history-quota'},async (_,attempt)=>{
    review = JSON.parse(read(control('review.json')));
    const {active,budget} = review;
    assert.equal(budget,4*1024*1024);
    initial = snapshot();
    assert.ok(initial.files[active+'.jsonl'].includes('saved before pressure'));
    assert.equal(row(initial.wal,active).split('|')[4],'1');
    const extra = jsonl('external');
    const filler = Buffer.from('{"role":"user","content":"'+'x'.repeat(budget)+'"}\n');
    fs.writeFileSync(extra,filler,{flag:'wx'});
    const during = await attempt();
    const stored = snapshot();
    assert.ok(stored.files['external.jsonl'].equals(filler),'external transcript changed');
    delete stored.files['external.jsonl'];
    assert.deepEqual(stored,initial,'full project must not change the WAL or append to a nonempty transcript');
    assert.equal(during.blocked.page.entries.at(-1).content,'memory during pressure');
    const rec = during.blocked.sessions.find(s=>s.id===active);
    assert.ok(rec.storageNotice);
    assert.equal(rec.messageCount,1);
    assert.equal(rec.storedBytes,initial.files[active+'.jsonl'].length);
    fs.unlinkSync(extra);
    assert.deepEqual(snapshot(),initial);
  });
  const {active} = review;
  assert.equal(after.active,active);
  assert.deepEqual(blocked.draft,review.draft);
  assert.deepEqual(after.draft,review.draft);
  assert.deepEqual(after.page.entries.slice(-3).map(e=>e.content),
    ['saved before pressure','memory during pressure','saved after release']);
  const final = snapshot();
  assert.equal(row(final.wal,'ACTIVE'),'ACTIVE|'+active);
  assert.equal(row(final.wal,active).split('|')[4],'2');
  checkSingleAppend(initial,final,active,'saved after release');
  const rec = after.sessions.find(s=>s.id===active);
  assert.equal(rec.messageCount,2);
  assert.equal(rec.storedBytes,final.files[active+'.jsonl'].length);
  assert.ok(rec.storageNotice,'the skipped message still needs a notice');
  disk(original);
}

async function historyConfirmationCases(check) {
  const common = ['success','legacy','append','memory append','forget','same id','malformed','missing projectId','missing sessionId',
    'wrong project','wrong session','wrong version','empty version','numeric version','mixed fields'];
  for (const op of ['clear_history','delete_session']) {
    const modes = op==='clear_history'
      ? ['paged','switch','missing historyVersion','missing total','string total','fractional total','negative total','page length']
      : ['inactive','inactive append','unrelated append','missing deleteVersion'];
    for (const mode of [...common,...modes])
      await check(`confirmation / ${op} / ${mode}`,original,ctx=>confirmedHistory(ctx,op,mode));
  }
  for (const legacy of [false,true]) for (const three of [false,true])
    await check(`crossed deletes / ${legacy?'legacy':'JSON'} / ${three?'live third row':'last row'}`,
      original,ctx=>crossedDeletes(ctx,legacy,three));
  await check('history / nonempty transcript / full project then release without WAL change',original,historyQuota);
}

const probeInitial = {...original,'change.txt':'原稿\r\n'};
const probeSaved = {'change.txt':'latest','new.txt':'created'};
function checkProbeDraft(before,mode) {
  const text = mode==='edit' ? 'after confirmation' : 'latest';
  const changes = {'src/change.txt':text,'src/new.txt':'created','src/remove.txt':false};
  if (mode==='discarded') delete changes['src/change.txt'];
  assert.equal(before.dirty,true);
  assert.ok(Number.isInteger(before.revision) && before.revision>0);
  assert.deepEqual(before.changes,changes);
  assert.equal(before.text,mode==='discarded' ? textOf(original['change.txt']) : text);
  assert.ok(before.removed && before.created);
  assert.deepEqual(before.snapshots.map(s=>s.label),mode==='no snapshot' ? [] : ['first turn','second turn']);
}

function installDraftProbe(workspace,exitCode) {
  // Observations are outside src. The command can pass only for the exact
  // staged selection, including a creation and a deletion.
  fs.writeFileSync(path.join(workspace,'probe.cjs'),`
    const fs = require('node:fs');
    const assert = require('node:assert/strict');
    const retry = fs.existsSync('.zan/allow-retry');
    const seen = Object.fromEntries(fs.readdirSync('src').map(name=>[name,fs.readFileSync('src/'+name).toString('base64')]));
    fs.writeFileSync(retry?'.zan/retry.json':'.zan/first.json',JSON.stringify(seen),{flag:'wx'});
    assert.deepEqual(Object.keys(seen).sort(),['change.txt','new.txt']);
    assert.deepEqual(Buffer.from(seen['change.txt'],'base64'),Buffer.from('latest'));
    assert.deepEqual(Buffer.from(seen['new.txt'],'base64'),Buffer.from('created'));
    process.exitCode = retry ? 0 : ${exitCode};
  `);
  const expected = Object.fromEntries(Object.entries(probeSaved).map(([k,v])=>[k,Buffer.from(v).toString('base64')]));
  return name=>assert.deepEqual(JSON.parse(fs.readFileSync(path.join(workspace,'.zan',name),'utf8')),expected);
}

// A file commit can be final even while its task is still open.
function checkReceipt(reply,executed,committed,finalized) {
  const detail=JSON.stringify(reply);
  assert.equal(reply.finalized,finalized,detail);
  assert.equal(reply.committed,committed,detail);
  assert.equal(reply.executed,executed,detail);
}

async function deletionSubset({run,disk}) {
  const {before,partial,recreated,remaining,after,reply,pending}=await run({action:'deletion-subset'});
  assert.equal(reply.ok,true,JSON.stringify(reply));
  assert.equal(pending,false);
  disk({'change.txt':'latest','keep.txt':'untouched'});
  assert.deepEqual(remaining.changes,{'src/new.txt':'created','src/keep.txt':false});
  assert.deepEqual(after.changes,{'src/new.txt':'created','src/keep.txt':'recreated'});
  function checkView(view,dirty,deleted) {
    assert.equal(view.dirtyCount,dirty.length);
    assert.deepEqual([...view.dirtyFiles].sort(),dirty.sort());
    assert.ok(Array.isArray(view.deletedFiles),JSON.stringify(view));
    assert.deepEqual([...view.deletedFiles].sort(),deleted.sort());
    assert.ok(view.deletedFiles.every(file=>view.dirtyFiles.includes(file)));
  }
  checkView(before,['src/change.txt','src/remove.txt','src/new.txt','src/keep.txt'],['src/remove.txt','src/keep.txt']);
  checkView(partial,['src/new.txt','src/keep.txt'],['src/keep.txt']);
  checkView(recreated,['src/new.txt','src/keep.txt'],[]);
  assert.ok(before.revision<partial.revision && partial.revision<recreated.revision);
  checkReceipt(reply,true,2,true);
}

async function retryManualProbe({run,disk,journal,workspace}) {
  const marker = name=>path.join(workspace,'.zan',name);
  const tasks = path.join(workspace,'TASKS.md');
  const observed = installDraftProbe(workspace,7);
  const result = await run({action:'manual-probe',mode:'node retry'},()=>{
    observed('first.json');
    assert.ok(!fs.existsSync(marker('retry.json')));
    disk(probeInitial);
    journal(false);
    assert.doesNotMatch(fs.readFileSync(tasks,'utf8'),/^- \[x\] T-/im);
    assert.doesNotMatch(fs.readFileSync(marker('tasks.wal'),'utf8'),/\|gate:/);
    fs.writeFileSync(marker('allow-retry'),'ready',{flag:'wx'});
  });
  const {before,after,reply,retry,saved,restored,rolled,commands}=result;
  checkProbeDraft(before,'node retry');
  assert.equal(reply.ok,false,JSON.stringify(reply));
  assert.equal(reply.exitCode,7,JSON.stringify(reply));
  assert.equal(commands.finished,1);
  assert.equal(commands.active,0);
  assert.notEqual(result.failedState,3);
  assert.equal(result.failedProof,false);
  assert.deepEqual(after,before,'failed probe changed the live draft or consumed a checkpoint');
  observed('retry.json');
  assert.ok(retry.ok && retry.exitCode===0,JSON.stringify(retry));
  assert.equal(result.savedState,3);
  assert.equal(result.proof,'gate');
  assert.equal(result.review,'');
  assert.match(fs.readFileSync(tasks,'utf8'),new RegExp(`^- \\[x\\] T-0*${result.taskId}: Verify draft files`,'m'));
  assert.match(fs.readFileSync(marker('tasks.wal'),'utf8'),/\|gate:/);
  assert.equal(result.pending,false);
  assert.equal(result.restore.ok,false);
  for (const state of [saved,restored,rolled]) {
    assert.ok(!state.dirty && state.created && state.removed && state.text==='latest');
    assert.deepEqual(state.changes,{});
    assert.deepEqual(state.snapshots,[]);
  }
  disk(probeSaved);
  checkReceipt(reply,true,0,false);
  checkReceipt(retry,true,3,true);
}

function interactivePayload(kind,mode,scope) {
  const {taskId,projectId,sessionId,revision}=scope;
  const body={projectId,sessionId,revision};
  let legacy;
  if (kind==='commit_selected_files') {
    legacy=body.paths='src/change.txt|src/remove.txt';
  } else if (kind==='commit_disk') {
    legacy='';
  } else if (kind.startsWith('/')) {
    legacy=kind;
    body.message=mode==='prefix' ? kind+'xxx' : kind;
    body.taskId=taskId;
  } else if (kind==='run_task_probe') {
    legacy=String(taskId);
    body.taskId=taskId;
    body.finalize=!mode.startsWith('verify only');
  } else {
    body.taskId=taskId;
    body.stepId=kind==='step 2'?2:4;
    legacy=`${taskId}|${body.stepId}`;
  }
  if (mode==='legacy') return legacy;
  if (mode.startsWith('missing ')) delete body[mode.slice(8)];
  if (mode==='wrong project') body.projectId+='-other';
  if (mode==='string revision') body.revision=String(revision);
  if (mode==='wrong task') body.taskId++;
  if (mode==='string finalize') body.finalize='true';
  return JSON.stringify(body);
}

async function interactiveCase({run,control,workspace,disk},kind,mode,initial) {
  const chat=kind.startsWith('/'), step=kind.startsWith('step ');
  const op=chat?'send_task_message':step?'execute_task_step':kind;
  const direct=kind==='commit_disk' || kind==='commit_selected_files';
  const refused=!['success','legacy','failure','verify only','verify only failure'].includes(mode) &&
    !(direct && mode==='missing sessionId');
  const failed=mode.endsWith('failure');
  const observed=installDraftProbe(workspace,failed?7:0);
  const taskFile=path.join(workspace,'TASKS.md'), wal=path.join(workspace,'.zan','tasks.wal');
  let scope,taskBytes,walBytes;
  const result=await run({action:'commit-request',op,mode},()=>{
    scope=JSON.parse(fs.readFileSync(control('review.json'),'utf8'));
    assert.ok(scope.projectId && scope.sessionId && scope.taskId>0 && scope.revision>0);
    disk(initial);
    taskBytes=fs.readFileSync(taskFile);
    walBytes=fs.readFileSync(wal);
    fs.writeFileSync(control('payload.txt'),interactivePayload(kind,mode,scope));
  });
  const {reply,before,after,taskBefore,taskAfter,commands}=result;
  const detail=JSON.stringify({kind,mode,reply,commands,state:taskAfter.state,changes:after.changes});
  checkProbeDraft(before,mode);
  assert.equal(before.revision,scope.revision+Number(mode==='edit'));
  assert.equal(result.active===scope.sessionId,mode!=='switch');
  assert.equal(result.activeAfter,result.active);
  assert.equal(taskBefore.numericId,scope.taskId);
  assert.notEqual(taskBefore.state,'COMPLETED');
  assert.equal(result.pending,false);
  assert.equal(commands.active,0);
  if (refused) {
    // Unknown slash words may be treated as plain chat. They must never
    // invoke the shorter command, start its probe or publish the draft.
    if (mode==='prefix') assert.ok(!['COMMIT_DONE','PROBE_DONE','CHECK_DONE'].includes(reply.status),detail);
    else assert.equal(reply.ok,false,detail);
    assert.equal(reply.committed ?? 0,0,detail);
    assert.equal(commands.finished,0,detail);
    assert.ok(!fs.existsSync(path.join(workspace,'.zan','first.json')));
    assert.deepEqual(taskAfter,taskBefore);
    assert.deepEqual(fs.readFileSync(taskFile),taskBytes);
    assert.deepEqual(fs.readFileSync(wal),walBytes);
    disk(initial);
    assert.deepEqual(after,before);
    if (mode!=='prefix') checkReceipt(reply,false,0,false);
    return;
  }
  const nodeProbe=kind==='run_task_probe' || step || kind==='/test';
  assert.equal(reply.ok,!failed,detail);
  assert.equal(commands.finished,Number(nodeProbe || kind==='/check'),detail);
  assert.equal(commands.failed,Number(failed),detail);
  if (nodeProbe) observed('first.json');
  if (kind==='run_task_probe') assert.equal(reply.exitCode,failed?7:0,detail);
  if (step) {
    const id=kind==='step 2'?2:4;
    assert.equal(reply.stepId,id,detail);
    assert.equal(taskAfter.steps.find(s=>s.stepId===id).status,failed?'failed':'completed');
  }
  const finalize=!failed && (kind==='step 4' || (kind==='run_task_probe' && mode!=='verify only'));
  assert.equal(taskAfter.state==='COMPLETED',finalize,detail);
  if (finalize) {
    assert.equal(taskAfter.evidenceKind,'gate');
    assert.equal(taskAfter.review,'');
    assert.match(fs.readFileSync(taskFile,'utf8'),/^- \[x\] T-/m);
    assert.match(fs.readFileSync(wal,'utf8'),/\|gate:/);
  } else {
    assert.equal(taskAfter.evidenceKind,undefined);
    assert.doesNotMatch(fs.readFileSync(taskFile,'utf8'),/^- \[x\] T-/im);
    assert.doesNotMatch(fs.readFileSync(wal,'utf8'),/\|gate:/);
  }
  if (direct || kind==='/commit') assert.equal(reply.committed,kind==='commit_selected_files'?2:3,detail);
  if (kind==='commit_selected_files') {
    disk({'change.txt':'latest'});
    assert.deepEqual(after.changes,{'src/new.txt':'created'});
  } else if (finalize || direct || kind==='/commit') {
    disk(probeSaved);
    assert.equal(after.dirty,false);
    assert.deepEqual(after.snapshots,[]);
    assert.deepEqual(after.changes,{});
  } else {
    disk(initial);
    assert.deepEqual(after,before,detail);
  }
  const saved=finalize || direct || kind==='/commit';
  checkReceipt(reply,true,saved?(kind==='commit_selected_files'?2:3):0,saved);
}

async function manualCommitCases(check) {
  for (const mode of ['no snapshot','two snapshots','discarded']) {
    await check(`run_task_probe / missing task / ${mode}`,original,async ({run,disk,workspace})=>{
      const {before,after,reply,pending,commands}=await run({action:'manual-probe',mode});
      checkProbeDraft(before,mode);
      assert.equal(reply.ok,false,JSON.stringify(reply));
      assert.equal(commands.finished,0);
      assert.equal(commands.active,0);
      assert.equal(pending,false);
      assert.ok(!fs.existsSync(path.join(workspace,'TASKS.md')));
      disk(original);
      assert.deepEqual(after,before,'missing task changed or resurrected drafts');
      checkReceipt(reply,false,0,false);
    });
  }
  await check('run_task_probe / Node exit 7 then retry in same VFS',probeInitial,retryManualProbe);
  await check('dashboard / deletedFiles after partial commit and recreation',
    {...probeInitial,'keep.txt':'untouched'},deletionSubset);
  for (const kind of ['commit_selected_files','commit_disk','/commit','/test','/check','run_task_probe','step 2','step 4']) {
    const initial=kind==='/check'?{...probeInitial,'App.zan':'class App { public static void Main() {} }\n'}:probeInitial;
    const modes=['success','legacy','edit','switch','wrong project','missing projectId','missing sessionId','missing revision','string revision'];
    if (kind.startsWith('/')) modes.push('prefix');
    if (kind==='run_task_probe') modes.push('verify only','verify only failure','failure','wrong task','missing taskId','missing finalize','string finalize');
    if (kind.startsWith('step ')) modes.push('failure','wrong task','missing taskId','missing stepId');
    if (kind==='/test') modes.push('failure');
    for (const mode of modes) await check(`interactive / ${kind} / ${mode}`,initial,ctx=>interactiveCase(ctx,kind,mode,initial));
  }
}

// Each role is a separate native process. Keep one writer and the same draft
// alive through every refusal, release and retry, including forced editor exit.
async function editLeaseCases(check) {
  const change='src/change.txt', remove='src/remove.txt', added='src/new.txt';
  const saved={'change.txt':'\uFEFFlatest','new.txt':'created'};
  const update=(...paths)=>({op:'update',paths});
  const close={op:'close'}, full={op:'commit_disk'}, worker={op:'worker'}, probe={op:'probe'};
  const selected=(...paths)=>({op:'commit_selected_files',paths:paths.join('|')});
  const editor=(run,window,steps,body)=>run({action:'lease-editor',window,steps},
    (kill,_,next)=>body(next,kill));
  function registration(reply,registered=true,conflicts=[]) {
    const ok=registered && !conflicts.length;
    assert.equal(reply.ok,ok,JSON.stringify(reply));
    assert.equal(reply.registered,registered);
    assert.deepEqual([...reply.conflicts].sort(),[...conflicts].sort());
    if (!ok) assert.ok(reply.error);
  }
  function refused(reply,file) {
    assert.equal(reply.ok,false,JSON.stringify(reply));
    assert.match(reply.error,/未保存/);
    assert.ok(reply.error.includes(file),reply.error);
  }
  async function writer({run,disk,control,file},steps,body,{window='',parent=false}={}) {
    const direct=steps[0].op==='worker';
    const action=direct?'lease-worker':'lease-agent';
    const prefix=parent?'server/':'';
    let previous, index=0;
    await run({action,window,parent,steps},async (_kill,_check,next)=>{
      async function commit(blockedBy='',expected) {
        const step=steps[index++];
        const probing=step.op==='probe';
        // Catch even a transient journal or file replacement followed by rollback.
        const dirs=[path.dirname(file('change.txt')),control('local/ZanWorkbench/saves')];
        const stamps=()=>dirs.map(dir=>fs.statSync(dir,{bigint:true,throwIfNoEntry:false})?.mtimeNs);
        const initial=probing && blockedBy && stamps();
        let observed=false;
        const {before,reply,after}=await next(log=>{
          disk(saved);
          stagedVersion(log,saved);
          observed=true;
        });
        if (previous) assert.deepEqual(before,previous,'draft changed between attempts');
        else {
          assert.deepEqual(before.changes,{[prefix+change]:'latest',[prefix+remove]:false,[prefix+added]:'created'});
          assert.deepEqual(before.snapshots.map(s=>s.label),['first turn','second turn']);
          assert.ok(before.dirty && before.revision>0);
        }
        if (probing) {
          disk(original);
          assert.deepEqual(after,before,'probe changed the draft or checkpoints');
          assert.equal(observed,reply.ok,'probe receipt disagrees with live disk and journal');
          if (blockedBy) {
            assert.ok(!observed,`${blockedBy} registered but all three changes and probe journal appeared before restore`);
            refused(reply,blockedBy);
            assert.deepEqual(stamps(),initial,'blocked probe touched source or journal directory');
          } else assert.equal(reply.ok,true,JSON.stringify(reply));
        } else if (blockedBy) {
          refused(reply,blockedBy);
          if (!direct) checkReceipt(reply,false,0,false);
          assert.deepEqual(after,before,'failed commit changed the draft or checkpoints');
        } else {
          assert.equal(reply.ok,true,JSON.stringify(reply));
          const paths=step.paths?.split('|') ?? Object.keys(before.changes);
          if (direct) assert.equal(reply.committed,paths.length);
          else checkReceipt(reply,true,paths.length,true);
          const remaining={...before.changes};
          for (const file of paths) delete remaining[file];
          assert.deepEqual(after.changes,remaining);
          assert.equal(after.dirty,!!Object.keys(remaining).length);
          assert.ok(after.revision>before.revision);
        }
        previous=after;
        if (!probing) disk(expected ?? (blockedBy?original:saved));
      }
      await body(commit);
    });
  }

  for (const release of ['close','kill']) {
    await check(`edit lease / shared file / last ${release}`,original,async ctx=>{
      await writer(ctx,[full,full,full],commit=>
        editor(ctx.run,'edit-a',[update(change),close],async a=>{
          registration(await a());
          await editor(ctx.run,'edit-b',[update('SRC\\CHANGE.TXT'),close],async (b,kill)=>{
            registration(await b());
            await commit(change);
            if (release==='close') {
              await b();
              await commit(change);
              await a();
            } else {
              await a();
              await commit(change);
              await kill();
            }
            await commit();
          });
        }));
    });
  }

  for (const file of [remove,added]) {
    await check(`edit lease / worker / ${file}`,original,async ctx=>{
      await writer(ctx,[worker,worker],commit=>
        editor(ctx.run,'edit-a',[update(file),update()],async edit=>{
          registration(await edit());
          await commit(file);
          registration(await edit());
          await commit();
        }));
    });
  }

  await check('edit lease / selected delete / commit unrelated file only',original,async ctx=>{
    const partial={...original,'change.txt':saved['change.txt']};
    await writer(ctx,[selected(change,remove),selected(change),full,full],commit=>
      editor(ctx.run,'edit-a',[update(remove),close],async edit=>{
        registration(await edit());
        await commit(remove);
        await commit('',partial);
        await commit(remove,partial);
        await edit();
        await commit();
      }));
  });

  await check('edit lease / reject invalid replacement atomically',original,async ctx=>{
    const partial={...original,'new.txt':'created'};
    await writer(ctx,[full,selected(added),full,full],commit=>
      editor(ctx.run,'edit-a',[update(change),update(added,'../outside.txt'),
        update(added,ctx.file('change.txt')),update()],async edit=>{
        registration(await edit());
        registration(await edit(),false);
        await commit(change);
        registration(await edit(),false);
        await commit('',partial);
        await commit(change,partial);
        registration(await edit());
        await commit();
      }));
  });

  for (const parent of [false,true]) {
    await check(`edit lease / ${parent?'parent':'child'} writer / same file and sibling`,original,async ctx=>{
      const sibling=path.join(ctx.workspace,'frontend',change);
      const target='server/'+change;
      const steps=parent?[update(change),close]:[update(target),update('frontend/'+change)];
      await writer(ctx,[full,full],commit=>
        editor(ctx.run,parent?'server':'edit-a',steps,async edit=>{
          registration(await edit());
          await commit(parent?target:change);
          if (parent) await edit();
          else registration(await edit());
          await commit();
          assert.equal(fs.readFileSync(sibling,'utf8'),'SearchHit sibling');
        }),{parent,window:parent?'':'server'});
    },'parent');
  }

  await check('edit lease / concurrent commit reports conflict and retains registration',original,async ctx=>{
    await editor(ctx.run,'edit-a',[update(change,remove),update(change,remove),close],async edit=>{
      await ctx.run({action:'lease-claim',window:'edit-b'},async ()=>{
        registration(await edit(),true,[change]);
        registration(await edit(),true,[change]);
        ctx.disk(original);
      });
      await writer(ctx,[selected(remove),selected(change),full],async commit=>{
        await commit(remove);
        await commit(change);
        await edit();
        await commit();
      });
    });
  });

  for (const file of [change,added,remove]) {
    await check(`edit lease / block whole probe then retry / ${file}`,original,async ctx=>{
      await writer(ctx,[probe,probe],attempt=>
        editor(ctx.run,'edit-a',[update(file),update()],async edit=>{
          registration(await edit());
          await attempt(file);
          registration(await edit());
          await attempt();
        }));
    });
  }

  await check('edit lease / sibling permits probe and restore',original,async ctx=>{
    await editor(ctx.run,'edit-a',[update('frontend/'+change)],async edit=>{
      registration(await edit());
      await writer(ctx,[probe],attempt=>attempt(),{window:'server'});
      assert.equal(fs.readFileSync(path.join(ctx.workspace,'frontend',change),'utf8'),'SearchHit sibling');
    });
  },'parent');

  await check('edit lease / live probe reports conflicts and restores while editor remains open',original,async ctx=>{
    const files=[change,added,remove];
    await editor(ctx.run,'edit-a',[{...update(...files),duringProbe:true},close],async edit=>{
      let reply;
      await ctx.run({action:'probe'},async ()=>{
        ctx.disk(staged);
        const log=ctx.journal(true);
        stagedVersion(log);
        reply=await edit();
        ctx.disk(staged);
        assert.deepEqual(ctx.journal(true),log);
      });
      ctx.journal(false);
      ctx.disk(original);
      registration(reply,true,files);
      await writer(ctx,[...files.map(file=>selected(file)),probe,full],async commit=>{
        for (const file of files) await commit(file);
        await edit();
        await commit();
        await commit();
      });
    });
  });

  // Use the version issued after actual process death. A stale version or a
  // live writer must not account for rejection by another instance.
  for (const kind of ['probe','commit','editor']) {
    await check(`edit lease / interrupted ${kind} / restore`,kind==='probe'?original:{},async ctx=>{
      let target, rows;
      if (kind==='probe') {
        await ctx.run({action:'probe',crash:true},()=>ctx.disk(staged));
        target=change;
        rows=probeRows;
      } else {
        const partial=await interruptBatch(ctx,kind);
        target='src/'+partial.written[0];
        rows=partial.rows;
      }
      const log=ctx.journal(true);
      const version=await ctx.inspect(kind,rows);
      // Include unpublished staging files from a partially written batch.
      const bytes=()=>Object.fromEntries(fs.readdirSync(path.dirname(ctx.file('change.txt')))
        .map(key=>[key,hash(fs.readFileSync(ctx.file(key)))]));
      const before=bytes();
      const steps=[update(target),close].map(step=>({...step,duringRecovery:true}));
      await editor(ctx.run,'edit-a',steps,async edit=>{
        registration(await edit());
        const {reply,pending}=await ctx.run({action:'batch',op:'restore',version});
        refused(reply,target);
        assert.equal(pending,true);
        assert.deepEqual(bytes(),before);
        assert.deepEqual(ctx.journal(true),log);
        assert.equal(await ctx.inspect(kind,rows),version);
        await edit();
        await ctx.batch('restore',version);
        ctx.disk(kind==='probe'?original:{});
      });
    });
  }

  await check('edit lease / interrupted probe / keep without rewriting',original,async ctx=>{
    await ctx.run({action:'probe',crash:true},()=>ctx.disk(staged));
    const version=await ctx.inspect('probe',probeRows);
    const identity=()=>Object.keys(staged).map(key=>{
      const {ino,mtimeNs}=fs.statSync(ctx.file(key),{bigint:true});
      return [ino,mtimeNs];
    });
    const before=identity();
    await editor(ctx.run,'edit-a',[{...update(change,added,remove),duringRecovery:true}],async edit=>{
      registration(await edit());
      await ctx.batch('keep',version);
      ctx.disk(staged);
      assert.deepEqual(identity(),before);
    });
  });

  await check('edit lease / manual save allowed / stale Agent retry blocked',original,async ctx=>{
    await editor(ctx.run,'edit-a',[update(change),close],async edit=>{
      registration(await edit());
      await ctx.run({action:'lease-agent',steps:[full,full]},async (_kill,_check,next)=>{
        const blocked=await next();
        refused(blocked.reply,change);
        checkReceipt(blocked.reply,false,0,false);
        assert.deepEqual(blocked.before,blocked.after);
        ctx.disk(original);
        const manual={...original,'change.txt':'\uFEFFmanual'};
        await editor(ctx.run,'edit-b',[{op:'manual',raw:hash(original['change.txt'])}],async save=>{
          const reply=await save();
          assert.equal(reply.ok,true,JSON.stringify(reply));
          assert.equal(reply.rawDigest,hash(manual['change.txt']));
          assert.equal(reply.bom,true);
          ctx.disk(manual);
        });
        await edit();
        const retry=await next();
        assert.equal(retry.reply.ok,false);
        checkReceipt(retry.reply,false,0,false);
        assert.match(retry.reply.error,/src\/change\.txt.*外部修改/);
        assert.deepEqual(retry.before,blocked.before);
        assert.deepEqual(retry.after,blocked.before);
        ctx.disk(manual);
      });
    });
  });

  await check('edit lease / TASKS.md / preview and retry same token',original,async ctx=>{
    const file=path.join(ctx.workspace,'TASKS.md'), wal=path.join(ctx.workspace,'.zan','tasks.wal');
    const seed='\uFEFF# 交付记录\r\n- [x] T-01: 计价 (P0)\r\n  > 旧规则\r\n保留说明\r\n';
    const manual=seed.replace('旧规则','新规则');
    fs.writeFileSync(file,seed);
    const steps=[{op:'preview'},{op:'apply'},{op:'apply'}];
    await ctx.run({action:'lease-sync',steps},async (_kill,_check,next)=>{
      await editor(ctx.run,'edit-a',[update('TASKS.md'),close],async edit=>{
        fs.writeFileSync(file,manual);
        registration(await edit());
        const ledger=fs.readFileSync(wal);
        const preview=await next();
        assert.equal(preview.reply.ok,true,JSON.stringify(preview));
        assert.ok(preview.reply.token);
        assert.deepEqual(preview.reply.rows.map(r=>[r.id,r.reason]),[[1,'需求变更']]);
        assert.equal(preview.requirements,'旧规则');
        assert.equal(preview.review,'');
        const blocked=await next();
        refused(blocked.reply,'TASKS.md');
        for (const key of ['requirements','review','revision']) assert.equal(blocked[key],preview[key]);
        assert.deepEqual(fs.readFileSync(wal),ledger);
        assert.deepEqual(fs.readFileSync(file),Buffer.from(manual));
        await edit();
        const applied=await next();
        assert.equal(applied.reply.ok,true,JSON.stringify(applied));
        assert.equal(applied.requirements,'新规则');
        assert.equal(applied.review,'需求变更');
        assert.ok(applied.revision>preview.revision);
        assert.notDeepEqual(fs.readFileSync(wal),ledger);
        assert.deepEqual(fs.readFileSync(file),Buffer.from(manual.replace('[x]','[?]')));
        ctx.disk(original);
      });
    });
  });
}

const probeRows = {'src/change.txt':['saved',false,false],'src/new.txt':['saved',true,false],'src/remove.txt':['saved',false,true]};
async function interruptBatch({run,file},kind) {
  const files = bulk.map(key=>({path:'src/'+key,content:'saved',expectedDigest:'missing'}));
  await run(kind==='commit' ? {action:'interrupt-commit'} : {action:'batch',op:'save',files},'partial');
  const written = bulk.filter(key=>fs.existsSync(file(key)));
  assert.ok(written.length>0 && written.length<bulk.length,`missed partial ${kind}, ${written.length} written`);
  for (const key of written) assert.equal(fs.readFileSync(file(key),'utf8'),'saved');
  const rows = Object.fromEntries(bulk.map(key=>['src/'+key,[written.includes(key)?'saved':'original',true,false]]));
  return {written,rows};
}

module.exports = async function recovery(exe) {
  const errors = [];
  async function check(name, initial, test, solution=false) {
    try { await fixture(exe,name,initial,test,solution); }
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
  await formatCases(check);
  for (const crash of [false,true]) await check(`ordinary writer without journal ${crash?'forced exit':'normal exit'}`,
    original,ctx=>ordinaryWriter(ctx,crash));
  if (process.platform==='win32') for (const collision of [true,false]) {
    await check(collision?'owner name collision':'directory at journal path',original,async ({run,disk,journal})=>{
      const {blocked,idle,pending}=await run({action:'invalid-state',collision});
      disk(original);
      journal(false);
      assert.equal(pending,false);
      checkIdle(idle);
      for (const key of ['read','stat','search','write','editor','group','diff','recheck','dap','solution','inspect']) {
        const reply=blocked[key];
        checkRefusal(key,reply);
        assert.ok(!reply.pendingSave);
        assert.doesNotMatch(reply.error,/Ctrl\+Q|未完成的保存|Agent|复测|验证/i);
        if (key==='diff' || key==='recheck') assert.ok(reply.busy && reply.agentActive);
        else assert.ok(reply.retry && !reply.agentActive && !reply.busy,`${key} expected retry`);
      }
    });
  }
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
      journal(false);
      checkIdle(peer.idle);
      checkGuards(peer.history,false);
      checkGuard('resolve',peer.live.resolve,true);
      checkGuards(peer.live,true);
    });
  });
  for (const live of [true,false]) for (const dropManifest of [false,true]) {
    await check(`solution old hits ${live?'live':'pending'}${dropManifest?' without manifest':''}`,
      searchFiles,ctx=>searchRecovery(ctx,live,dropManifest),true);
  }
  // The broken implementation can overwrite the probe. Exercise recovery independently
  // so a destructive failure above cannot obscure false positives on clean workspaces.
  await check('solution sibling writes and retry after restore',searchFiles,
    ctx=>searchRecovery(ctx,false,true,true),true);
  await check('solution interrupted parent save protects open child',searchFiles,parentRecovery,'parent');
  await check('solution interrupted parent probe blocks child run',launchOriginal,parentProbeLaunch,'parent');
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
  await check('interrupted probe and version protection',original,async ({run,disk,write,file,journal,inspect,batch})=>{
    await run({action:'probe',crash:true},()=>disk(staged));
    const log = journal(true);
    const version = await inspect('probe',probeRows);
    disk(staged);
    // A stale request must fail even when the changed state has no external conflict.
    write('change.txt',original['change.txt']);
    await batch('restore',version,false);
    disk({...staged,'change.txt':original['change.txt']});
    write('change.txt',staged['change.txt']);
    assert.equal(await inspect('probe',probeRows),version);
    write('change.txt','agent');
    const stripped = await inspect('probe',{...probeRows,'src/change.txt':['external',false,false]},true);
    assert.notEqual(stripped,version);
    await batch('restore',stripped,false);
    disk({...staged,'change.txt':'agent'});
    assert.deepEqual(journal(true),log);
    const external = {'change.txt':'agent','new.txt':'manual addition','remove.txt':'recreated'};
    for (const [key,value] of Object.entries(external)) write(key,value);
    const rows = Object.fromEntries(Object.entries(probeRows).map(([key,[,created,deleted]])=>[key,['external',created,deleted]]));
    const changed = await inspect('probe',rows,true);
    assert.notEqual(changed,version);
    await batch('restore',changed,false);
    disk(external);
    assert.deepEqual(journal(true),log);
    write('change.txt',staged['change.txt']);write('new.txt','new');fs.unlinkSync(file('remove.txt'));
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
    const {rows}=await interruptBatch({run,file},kind);
    const version = await inspect(kind,rows);
    await blocked();
    assert.equal(await inspect(kind,rows),version);
    await batch('restore',version);
    disk({});
  });
  await discardCases(check);
  await historyCases(check);
  await historyConfirmationCases(check);
  await manualCommitCases(check);
  if (process.platform==='win32') await editLeaseCases(check);
  if (errors.length) throw new AggregateError(errors,`${errors.length} recovery subcases failed`);
  console.log('PASS recovery');
};
