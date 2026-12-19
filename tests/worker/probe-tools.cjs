// ./tests/agent.worker.ps1 -Scenarios probetools
// Reuse WorkerRecovery's commit-request and lease-editor checkpoints. No model.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const {setTimeout: delay} = require('node:timers/promises');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function metadata(file) {
  if (!fs.existsSync(file)) return null;
  const bytes = fs.readFileSync(file);
  return {length:bytes.length,sha256:sha(bytes),bom:bytes.subarray(0,3).equals(Buffer.from('\uFEFF'))};
}
function draftState(draft) {
  return {dirty:draft.dirty,revision:draft.revision,snapshots:draft.snapshots.length,
    paths:Object.keys(draft.changes).sort(),sha256:sha(JSON.stringify(draft))};
}

// Run the actual click handlers with in-memory buttons. This checks presentation
// of a receipt, separately from the native calls below, without a desktop.
async function buttons() {
  const app = fs.readFileSync(path.join(__dirname,'../../web/app.js'),'utf8');
  const start = app.indexOf('function showProbeNotStarted(');
  const end = app.indexOf('const btnZanUiAccept',start);
  assert.ok(start >= 0 && end > start);
  for (const [key,action,label] of [['btnZanCheck','zan_check','语法快检'],['btnZanTest','zan_test','单元测试']]) {
    const button = {addEventListener(event,fn) { assert.equal(event,'click'); this.click = fn; }};
    let receipt, calls = 0, switched = 0, refreshed = 0;
    const messages = [];
    vm.runInNewContext(app.slice(start,end),{
      btnZanCheck:null, btnZanTest:null, [key]:button,
      callNative(method,name) {
        assert.equal(method,'dispatchAction');
        assert.equal(name,action);
        calls++;
        return receipt;
      },
      switchInspectorToConsole() { switched++; },
      fetchState() { refreshed++; },
      showToast(text,level) { messages.push({text,level}); }
    });
    const reason = 'src/change.txt 有未保存的编辑';
    for (receipt of [{ok:false,executed:false,error:reason},
      JSON.stringify({ok:false,executed:false,busy:true,error:'临时验证未启动，'+reason})]) {
      await button.click();
      assert.deepEqual(messages.pop(),{text:label+'未启动。'+reason,level:'warning'});
      assert.equal(button.disabled,false);
      assert.equal(button.textContent,label);
    }
    receipt = {ok:false,busy:true,error:'工程占用'};
    await button.click();
    assert.deepEqual(messages.pop(),{text:'工程占用',level:'warning'});
    assert.equal(switched+refreshed,0);
    receipt = {ok:false,executed:true,exitCode:7};
    await button.click();
    assert.match(messages.pop().text,/ExitCode 7/);
    receipt = {ok:true,exitCode:0};
    await button.click();
    assert.equal(messages.pop().level,'success');
    assert.deepEqual([calls,switched,refreshed,messages.length],[5,2,2,0]);
    console.log(`PASS probetools / ${action} click handler, rejected, busy, exit 7 and success`);
  }
}

async function probe(exe,message,mode,existing=true) {
  const base = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(base,'zan-probetools-'));
  const at = (...parts) => path.join(root,...parts);
  const project = at('project'), temp = at('isolated temp');
  const build = at('project','build'), meta = path.join(build,'ast_meta.json');
  const sentinel = Buffer.from('\uFEFF{"owner":"fixture","value":"用户原稿"}\r\n');
  const blocked = mode==='blocked';
  const sources = {'App.zan':'class App { public static void Main() {} }\n',
    'change.txt':'\uFEFF原稿\r\n','remove.txt':'\uFEFF删除\r\n'};
  const workers = [];
  const write = (file,value) => fs.writeFileSync(file,value,{flag:'wx'});
  const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
  const stamp = file => {
    const {ino,mtimeNs,ctimeNs} = fs.statSync(file,{bigint:true});
    return [ino,mtimeNs,ctimeNs];
  };
  function start(window,request) {
    const file = name => at(window,name);
    write(file('request.json'),JSON.stringify(request));
    const child = spawn(exe,[],{cwd:project,windowsHide:true,stdio:['ignore','pipe','ignore'],env:{...process.env,
      LLM_BASE_URL:'http://127.0.0.1:1/v1',LLM_MODEL:'fixture',LLM_API_KEY:'',
      HOME:at('profile'),USERPROFILE:at('profile'),LOCALAPPDATA:at('local'),APPDATA:at('roaming'),
      TMP:temp,TEMP:temp,TMPDIR:temp,ZAN_RECOVERY_CASE:root.replaceAll('\\','/'),
      ZAN_RECOVERY_WINDOW:window||'none',ZAN_RECOVERY_SERVER:'0',ZAN_RECOVERY_PEER:'0'}});
    let failure, check = '', tail = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      // Keep only the checkpoint name, never a native payload or a project path.
      const lines = (tail+chunk).split(/\r?\n/);
      tail = lines.pop().slice(-160);
      for (const line of lines) {
        const match = /^\[FAIL\] recovery ([a-zA-Z ]{1,80})/.exec(line);
        if (match) check = match[1].trim();
      }
    });
    const checkpoint = name => `${message} ${request.action} ${name} exit=${child.exitCode} ${check}`;
    child.on('error',err=>{failure=err;});
    const closed = new Promise(resolve=>child.once('close',code=>resolve(code)));
    const stop = () => {
      if (child.pid && child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');
    };
    const timer = setTimeout(()=>{failure=new Error(`${message} worker timeout`);stop();},45000);
    closed.then(code=>{
      clearTimeout(timer);
      console.log('worker',JSON.stringify({message,mode,existing,role:request.action,pid:child.pid,
        exit:code,signal:child.signalCode,timeout:!!failure,check}));
    });
    workers.push({stop,closed});
    return {
      async wait(name) {
        while (!fs.existsSync(file(name))) {
          if (failure) throw failure;
          if (child.exitCode!==null || child.signalCode!==null) {
            await closed;
            assert.fail(checkpoint('before '+name));
          }
          await delay(5);
        }
      },
      async finish() {
        write(file('resume'),'resume');
        const code = await closed;
        if (failure) throw failure;
        assert.equal(code,0,checkpoint('after resume'));
        const result = read(file('result.json'));
        assert.equal(result.pending,false);
        return result;
      }
    };
  }
  try {
    for (const dir of ['project/src','profile','local','roaming','edit-a','isolated temp/zan-agent-existing'])
      fs.mkdirSync(at(dir),{recursive:true});
    write(at('project','.worker-fixture'),'recovery');
    write(at('project','zan.proj'),'name = Recovery\ntype = console\n');
    for (const [name,bytes] of Object.entries(sources)) write(at('project','src',name),bytes);
    write(at('project','probe.cjs'),"require('node:fs').writeFileSync('probe-started','1');process.exitCode=7;");
    const other = path.join(temp,'zan-agent-existing','ast_meta.json');
    write(other,sentinel);
    if (existing) { fs.mkdirSync(build); write(meta,sentinel); }
    const astBefore = metadata(meta);
    const stamps = existing && [stamp(build),stamp(meta)];
    let editor;
    if (blocked) {
      editor = start('edit-a',{action:'lease-editor',steps:[{op:'update',paths:['src/change.txt']},{op:'close'}]});
      await editor.wait('ready');
      write(at('edit-a','attempt0'),'attempt');
      await editor.wait('checked0');
      const registration = read(at('edit-a','step0.json'));
      assert.ok(registration.ok && registration.registered && !registration.conflicts.length);
    }
    const agent = start('',{action:'commit-request',op:'send_task_message'});
    await agent.wait('ready');
    const scope = read(at('review.json'));
    assert.ok(scope.projectId && scope.taskId>0 && scope.revision>0);
    assert.match(scope.sessionId,/^sess_[\w-]+$/);
    const history = at('project','.zan','sessions',scope.sessionId+'.jsonl');
    const transcript = () => fs.existsSync(history) ? fs.readFileSync(history) : null;
    const prior = transcript();
    const taskFiles = [at('project','TASKS.md'),at('project','.zan','tasks.wal')];
    const taskBytes = taskFiles.map(file=>fs.readFileSync(file));
    const sourceStamp = stamp(at('project','src'));
    write(at('payload.txt'),JSON.stringify({...scope,message}));
    const {reply,before,after,taskBefore,taskAfter,commands,active,activeAfter} = await agent.finish();
    const {ok,status,executed,committed,finalized,exitCode,error} = reply;
    console.log('probetools', JSON.stringify({message,mode,existing,
      reply:{ok,status,executed,committed,finalized,exitCode,error:error?.replaceAll(root,'<fixture>').replaceAll(root.replaceAll('\\','/'),'<fixture>')},
      commands,before:draftState(before),after:draftState(after),astBefore,astAfter:metadata(meta),
      taskUnchanged:JSON.stringify(taskBefore)===JSON.stringify(taskAfter),sameSession:active===activeAfter,
      tempOwnedLeft:fs.readdirSync(temp).filter(n=>n.startsWith('zan-agent-') && n!=='zan-agent-existing').length}));
    if (editor) {
      write(at('edit-a','attempt1'),'attempt');
      await editor.wait('checked1');
      await editor.finish();
    }
    if (existing) {
      assert.deepEqual(fs.readFileSync(meta),sentinel);
      assert.deepEqual([stamp(build),stamp(meta)],stamps,'project metadata replaced or rewritten');
    } else assert.equal(fs.existsSync(build),false,'AST created a project build directory');
    assert.deepEqual(fs.readFileSync(other),sentinel);
    assert.deepEqual(fs.readdirSync(temp).filter(n=>n.startsWith('zan-agent-')),['zan-agent-existing']);
    assert.deepEqual(fs.readdirSync(at('project','src')).sort(),Object.keys(sources).sort());
    for (const [name,bytes] of Object.entries(sources)) assert.deepEqual(fs.readFileSync(at('project','src',name)),Buffer.from(bytes));
    assert.equal(active,scope.sessionId);
    assert.equal(activeAfter,active);
    assert.ok(before.dirty && before.revision===scope.revision && before.snapshots.length===2);
    assert.deepEqual(after,before);
    assert.deepEqual(taskAfter,taskBefore);
    assert.equal(commands.active,0);
    assert.equal(commands.finished,blocked?0:1);
    assert.equal(commands.failed,mode==='failed'?1:0);
    assert.equal(fs.existsSync(at('project','probe-started')),message==='/test' && !blocked);
    assert.equal(reply.ok,mode==='success');
    if (blocked) {
      const current = transcript();
      assert.ok(prior ? current && prior.equals(current) : current === null,
        'rejected command consumed a chat turn');
      for (const [i,file] of taskFiles.entries()) {
        assert.ok(taskBytes[i].equals(fs.readFileSync(file)),'rejected command changed '+path.basename(file));
      }
      assert.deepEqual(stamp(at('project','src')),sourceStamp,'rejected probe touched source directory');
      assert.deepEqual([reply.executed,reply.committed,reply.finalized],[false,0,false]);
      assert.ok(!('exitCode' in reply) && !reply.status);
      assert.match(reply.error,/未启动/);
      assert.match(reply.error,/src\/change\.txt.*未保存/);
    } else if (message==='/test') {
      assert.equal(reply.executed,true);
      assert.equal(reply.exitCode,7);
    } else if (mode==='success') {
      assert.equal(reply.status,'AST_DONE');
      const entry = JSON.parse(transcript().toString('utf8').trimEnd().split('\n').at(-1));
      assert.equal(entry.role,'agent');
      assert.equal(entry.toolName,'zan_ast');
    }
    else assert.ok(reply.error && reply.status!=='AST_DONE');
    console.log(`PASS probetools / ${message} ${mode} commands=${commands.finished} build=${existing?'unchanged':'absent'} drafts=unchanged temp=clean`);
  } finally {
    for (const worker of workers) worker.stop();
    await Promise.all(workers.map(worker=>worker.closed));
    assert.ok(fs.realpathSync(root)===root && path.dirname(root)===base && path.basename(root).startsWith('zan-probetools-'));
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  }
}

module.exports = async function probeTools(exe) {
  await buttons();
  if (process.platform==='win32') {
    for (const message of ['/ast','/ir','/leaks','/heal','/check','/test','/test ui'])
      await probe(exe,message,'blocked');
  } else console.log('SKIP probetools / Windows edit registration unavailable');
  await probe(exe,'/ast','success');
  await probe(exe,'/ast src/App.zan','success',false);
  await probe(exe,'/ast src/Missing.zan','failed');
  await probe(exe,'/test','failed');
};
