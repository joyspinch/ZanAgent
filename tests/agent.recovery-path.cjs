'use strict';
// Windows: node tests/agent.recovery-path.cjs
// Agent/editor replacement and rollback: node tests/agent.recovery-path.cjs --blocked-commit [frozen-src]
// Only restricted child tab reads: node tests/agent.recovery-path.cjs --restore-child
// Optional --baseline <pre-fix EditorSaveBatch.zan> uses a second host
// built against that exact SHA-256 for cross-version recovery.
// Lengths count UTF-16 code units without the terminator. Keep the old
// WriteLog name as the ruler even when the implementation shortens it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');

const repo = path.resolve(__dirname,'..'), sdk = path.join(repo,'bin/sdk');
const sha = value => createHash('sha256').update(value).digest('hex');
const read = file => fs.readFileSync(file);
const slash = file => file.replaceAll('\\','/');
const log = data => console.log(JSON.stringify(data));
const original = '\uFEFF原稿😀\r\n', edited = '\uFEFF新稿🚀\r\n';
const second = 'second\r\n';
const oldSuffix = `/ZanWorkbench/saves/${'0'.repeat(64)}.pending.${'0'.repeat(32)}.part`;
assert.equal(oldSuffix.length,130);

// WorkerRecovery fixes both the profile location and the deleted file name.
// This entry separates those axes. No changes to production or shared tests.
const entry = String.raw`
using System;
using System.IO;
using Zan.Json;

class RecoveryPath {
    public static void Main() {
        string dir = Environment.GetEnvironmentVariable("ZAN_PATH_CASE");
        string local = Environment.GetEnvironmentVariable("LOCALAPPDATA").Replace("\\", "/");
        string root = Directory.GetCurrentDirectory().Replace("\\", "/");
        if (!Path.IsPathRooted(dir) || !local.StartsWith(dir + "/") ||
            ProjectLocations.SettingsFile().Replace("\\", "/") != local + "/ZanWorkbench/project-locations.json" ||
            File.ReadAllText(dir + "/fixture") != root) throw new IOException("isolated case required");
        AgentEngine.Initialize();
        if (WorkbenchRouter.GetActiveProjectRoot() != root || AgentEngine.llmDriver.HasApiKey())
            throw new IOException("unexpected workspace or model configuration");
        JsonValue req = JsonValue.Parse(File.ReadAllText(dir + "/request.json"));
        string reply;
        if (req.Str("op", "") == "wb_read_file") {
            // Pass through the original payload, including absent or stale expectedRoot.
            reply = WorkbenchRouter.ReadProjectFileJson(req.Str("payload", ""));
        } else if (req.Str("op", "") == "exists") {
            EditorSaveBatch scope = new EditorSaveBatch();
            JsonValue result = JsonValue.NewObject();
            try {
                string full = root + "/" + req.Str("path", "");
                string blocked = scope.OpenFile(root, full, false, false);
                if (blocked != "") throw new IOException(blocked);
                result.PutBool("exists", scope.ProjectFileExists(full));
                result.PutBool("ok", true);
            } catch (Exception ex) {
                result.PutBool("ok", false);
                result.PutStr("error", ex.Message);
            } finally { scope.Close(); }
            reply = result.ToJson();
        } else if (req.Str("op", "") == "interrupt") {
            MemVfs vfs = new MemVfs(root);
            vfs.trackOriginals = true;
            vfs.Delete(req.Str("path", ""));
            if (req.Has("other")) vfs.Delete(req.Str("other", ""));
            JsonValue result = JsonValue.NewObject();
            try {
                VfsStagedBackup probe = vfs.StageToDiskForProbe();
                result.PutBool("ok", probe != null && EditorSaveBatch.AgentActive(root));
            } catch (Exception ex) {
                result.PutBool("ok", false);
                result.PutStr("error", ex.Message);
            }
            result.PutBool("dirty", vfs.HasPendingChanges());
            reply = result.ToJson();
            // Exit without FinishProbe. Only the on-disk journal survives.
        } else {
            req.PutStr("expectedRoot", root);
            reply = EditorSaveBatch.Handle(req);
        }
        File.WriteAllText(dir + "/reply.json", reply);
    }
}`;

function build(base,env,baseline,host,src=path.join(repo,'src')) {
  const compiler = path.join(sdk,'toolchain/zanc.exe');
  const main = host || path.join(base,'RecoveryPath.zan'), exe = path.join(base,baseline?'old.exe':'host.exe');
  if (!baseline && !host) fs.writeFileSync(main,entry,{flag:'wx'});
  const batch=path.join(src,'workbench/EditorSaveBatch.zan');
  if (baseline) {
    assert.equal(path.basename(baseline),'EditorSaveBatch.zan');
    assert.equal(sha(read(baseline)),'e9e7270d4389a6a208b1cabbafb4fdad0deea66a132ea250d4a402a5a24faefe');
  }
  const inputs = [main,...fs.readdirSync(src,{recursive:true,withFileTypes:true})
    .filter(e=>e.isFile() && e.name.endsWith('.zan'))
    .map(e=>path.join(e.parentPath,e.name)).filter(p=>p!==path.join(src,'App.zan')).sort()
    .map(p=>p===batch && baseline?baseline:p)];
  const fingerprint = () => sha(JSON.stringify(inputs.map(p=>[path.basename(p),sha(read(p))])));
  const digest = fingerprint();
  log({event:'build',sdk:read(path.join(sdk,'VERSION')).toString().trim(),compiler:sha(read(compiler)),
    test:sha(read(__filename)),batch:sha(read(baseline||batch)),others:sha(JSON.stringify(inputs.filter(p=>p!==(baseline||batch)).map(p=>sha(read(p))))),
    inputs:inputs.length,digest,priority:os.getPriority()});
  const run = spawnSync(compiler,[...inputs,'--auto-stdlib','--pkg-dir',path.join(sdk,'packages'),
    '--no-pkg-gen','-o',exe],{cwd:base,env,windowsHide:true,timeout:360000,encoding:'utf8'});
  if (run.error) throw run.error;
  if (run.stdout || run.stderr) console.error(run.stdout+run.stderr);
  assert.equal(run.status,0,'host compilation');
  assert.equal(fingerprint(),digest,'native inputs changed during compilation');
  log({event:'compiled',exe:sha(read(exe))});
  return exe;
}

function nested(parent,length) {
  assert.ok(length>parent.length+1);
  while (length-parent.length>34) parent=path.join(parent,'d'.repeat(24));
  const result=path.join(parent,'p'.repeat(length-parent.length-1));
  assert.equal(result.length,length);
  fs.mkdirSync(result,{recursive:true});
  return result;
}

function fixture(base,env,exe,name,shortRoot) {
  const dir=path.join(base,name), root=shortRoot||path.join(dir,'Project'), src=path.join(root,'src');
  fs.mkdirSync(dir);
  fs.mkdirSync(src,{recursive:true});
  fs.writeFileSync(path.join(dir,'fixture'),slash(root));
  fs.writeFileSync(path.join(root,'zan.proj'),'name = RecoveryPath\ntype = console\n');
  const local=path.join(dir,'local');
  fs.mkdirSync(local);
  function profile(folder) {
    const saves=path.join(folder,'ZanWorkbench','saves');
    const journal=key=>path.join(saves,sha(key)+'.pending');
    const pending=journal(slash(root).toLowerCase()), legacy=journal(slash(root));
    assert.notEqual(legacy,pending);
    function call(req,host=exe) {
      const response=path.join(dir,'reply.json');
      assert.ok(!fs.existsSync(response));
      fs.writeFileSync(path.join(dir,'request.json'),JSON.stringify(req));
      const run=spawnSync(host,[],{cwd:root,windowsHide:true,timeout:30000,encoding:'utf8',
        env:{...env,ZAN_PATH_CASE:slash(dir),LOCALAPPDATA:folder}});
      if (run.error) throw run.error;
      assert.equal(run.status,0,`${req.op} ${run.stdout} ${run.stderr}`);
      const result=JSON.parse(read(response));
      fs.unlinkSync(response);
      assert.equal(typeof result.ok,'boolean');
      if (!result.ok) assert.ok(result.error,'refusal without a reason');
      return result;
    }
    function records(expected) {
      const names=fs.existsSync(saves)?fs.readdirSync(saves):[];
      assert.deepEqual(names,expected?[path.basename(expected)]:[],'unexpected save records or temporary files');
    }
    return {saves,pending,legacy,call,records};
  }
  return {dir,root,src,profile,short:profile(local)};
}

function restoreChild(ctx) {
  const root=slash(ctx.root), a='apps/shop', b='apps/shop-admin', leaf='src/Order.ts';
  const files=new Map();
  function put(rel,data=second) {
    const full=path.join(ctx.root,rel);
    fs.mkdirSync(path.dirname(full),{recursive:true});
    fs.writeFileSync(full,data,{flag:'wx'});
    files.set(rel,Buffer.from(data));
    return rel;
  }
  const marker=put(`${a}/package.json`,'{"name":"shop"}\n');
  put(`${b}/package.json`,'{"name":"shop-admin"}\n');
  const first=put(`${a}/${leaf}`,original), other=put(`${b}/${leaf}`,'管理端\r\n');
  const local=put(leaf), nested=put(`${a}/tools/${leaf}`);
  put(`${a}/tools/zan.proj`,'name = Tools\ntype = console\n');
  const request={restoreChild:a,expectedRoot:root,path:first,withDigest:true};
  const call=req=>ctx.short.call({op:'wb_read_file',payload:typeof req==='string'?req:JSON.stringify(req)});
  function accept(name,req) {
    const rel=typeof req==='string'?req:req.path, bytes=files.get(rel);
    const text=bytes.toString('utf8'), bom=text.startsWith('\uFEFF'), content=bom?text.slice(1):text;
    const result=call(req);
    assert.ok(result.ok,`${name}: ${result.error}`);
    assert.equal(result.missing,undefined,name);
    assert.equal(result.restoreExcluded,undefined,name);
    if (req.restoreChild) assert.equal(result.restoredChild,true,name);
    else assert.equal(result.restoredChild,undefined,name);
    assert.equal(result.path,rel,name);
    assert.equal(result.fullPath,`${root}/${rel}`,name);
    assert.equal(result.size,String(bytes.length),name);
    assert.equal(result.content,content,name);
    assert.equal(result.bom,bom,name);
    if (req.withDigest) {
      assert.equal(result.digest,sha(content),name);
      assert.equal(result.rawDigest,sha(bytes),name);
    }
    log({event:'restore-child',name,path:rel,restoredChild:result.restoredChild===true,bytes:bytes.length,ok:true});
  }
  function reject(name,fields,reason='restoreExcluded') {
    const result=call({...request,...fields});
    assert.equal(result.ok,false,name);
    assert.notEqual(result.retry,true,name);
    assert.equal(result.restoredChild,undefined,name);
    assert.equal(result.restoreExcluded,reason==='restoreExcluded'?true:undefined,name);
    assert.equal(result.missing,reason==='missing'?true:undefined,name);
    if (reason==='missing') assert.equal(result.path,fields.path,name);
    if (reason==='switched') assert.equal(result.error,'工程已切换',name);
    for (const key of ['content','digest','rawDigest']) assert.ok(!Object.hasOwn(result,key),`${name}: ${key}`);
    log({event:'restore-child',name,refused:result.error,missing:result.missing,restoreExcluded:result.restoreExcluded,ok:true});
  }
  accept('ordinary-path',local);
  accept('ordinary-child',{expectedRoot:root,path:first,withDigest:true});
  accept('shop',request);
  accept('shop-admin',{...request,restoreChild:b,path:other});
  accept('empty-file',{...request,path:put(`${a}/src/Empty.ts`,'')});
  accept('chinese-name',{...request,path:put(`${a}/src/订单/明细.ts`,'订单明细\r\n')});
  // Zan measures UTF-8 bytes. The BOM counts only against the raw read limit.
  const limit='a'.repeat(399997)+'中';
  assert.equal(Buffer.byteLength(limit),400000);
  accept('body-400000',{...request,path:put(`${a}/src/Limit.ts`,limit)});
  accept('body-400000-bom',{...request,path:put(`${a}/src/LimitBom.ts`,'\uFEFF'+limit)});
  const over=put(`${a}/src/Over.ts`,limit+'x');
  reject('body-400001',{path:over});
  accept('ordinary-over-limit',{expectedRoot:root,path:over,withDigest:true});
  reject('raw-400004',{path:put(`${a}/src/OverBom.ts`,'\uFEFF'+limit+'x')});
  reject('missing-file',{path:`${a}/src/Missing.ts`},'missing');
  reject('wrong-root',{expectedRoot:`${root}/${a}`},'switched');
  reject('missing-root',{expectedRoot:undefined});
  reject('empty-child',{restoreChild:''});
  reject('invalid-child',{restoreChild:true});
  reject('absolute-child',{restoreChild:`${root}/${a}`});
  reject('missing-path',{path:undefined});
  reject('absolute-file',{path:`${root}/${first}`});
  reject('parent-segment',{path:`${a}/../shop/${leaf}`});
  reject('root-file',{path:local});
  reject('sibling-prefix',{path:other});
  reject('nested-project',{path:nested});
  reject('nested-as-child',{restoreChild:`${a}/tools`,path:nested});
  reject('hidden-file',{path:put(`${a}/src/.secret.ts`)});
  reject('hidden-directory',{path:put(`${a}/.private/${leaf}`)});
  reject('ignored-directory',{path:put(`${a}/node_modules/${leaf}`)});
  reject('non-editable',{path:put(`${a}/src/Order.bin`)});
  reject('oversize',{path:put(`${a}/src/Large.ts`,Buffer.alloc(4*1024*1024+1,65))});
  reject('invalid-utf8',{path:put(`${a}/src/Invalid.ts`,Buffer.from([0xc3,0x28]))});
  reject('nul',{path:put(`${a}/src/Binary.ts`,'a\0b')});
  // Remove only files created above, after proving that both tabs could be restored.
  fs.unlinkSync(path.join(ctx.root,marker));
  files.delete(marker);
  reject('lost-manifest',{});
  accept('ordinary-without-manifest',{path:first,withDigest:true});
  fs.unlinkSync(path.join(ctx.root,other));
  files.delete(other);
  reject('deleted-file',{restoreChild:b,path:other},'missing');
  assert.ok(!fs.existsSync(path.join(ctx.root,marker)) && !fs.existsSync(path.join(ctx.root,other)));
  for (const [rel,bytes] of files) assert.deepEqual(read(path.join(ctx.root,rel)),bytes,rel);
  ctx.short.records();
}

function probeRestore(ctx,mode) {
  const file=path.join(ctx.src,'探针稿.txt'),external=Buffer.from('\uFEFF用户外改🔒\r\n');
  fs.writeFileSync(file,original,{flag:'wx'});
  const result=ctx.short.call({op:'restore-probe',probe:mode,content:edited.slice(1),
    external:mode==='external'?external.toString('base64'):undefined});
  log({event:'probe-restore',mode,...result});
  assert.ok(result.fileBytes>0);
  assert.equal(result.recordLength,result.fileBytes);
  assert.equal(result.utf8Bytes,result.fileBytes);
  const brief=mode==='brief'||mode==='shared';
  assert.equal(result.gui,0);
  if (mode!=='held' && mode!=='prior') assert.ok(result.heldUs>=5000);
  if (brief) {
    assert.equal(result.error,'');
    assert.equal(result.sameFile,false);
    assert.equal(result.pending,false);
    assert.deepEqual(Buffer.from(result.bytes,'base64'),Buffer.from(original));
  } else {
    assert.match(result.error,/Ctrl\+Q/);
    assert.ok(result.pending);
    assert.equal(result.sameFile,!['replace','missing','prior'].includes(mode));
    if (mode!=='journal') assert.equal(result.conflict,mode==='external'||mode==='missing');
    if (mode==='missing') assert.equal(result.bytes,'missing');
    else assert.deepEqual(Buffer.from(result.bytes,'base64'),mode==='external'?external:Buffer.from(edited));
    if (mode==='held') {
      assert.match(result.error,/Could not move file/);
      assert.ok(result.restore.resolved);
    } else if (mode==='journal') assert.ok(read(ctx.short.pending).includes('外部稿.txt'));
    else if (mode==='stage') assert.deepEqual(Buffer.from(result.foreignStage,'base64'),Buffer.from(original));
    else if (mode==='missing'||mode==='external') assert.match(result.restore.error,/外部修改/);
  }
  if (mode==='missing') assert.ok(!fs.existsSync(file));
  else assert.deepEqual(read(file),mode==='external'?external:Buffer.from(brief||mode==='held'?original:edited));
  ctx.short.records(brief||mode==='held'?undefined:ctx.short.pending);
}

function blockedCommit(ctx,blockUndo=false,editor=false,change='') {
  const external=Buffer.from('\uFEFF外部修改🔒\r\nexternal\r\n');
  const edits=Array.from({length:180},(_,i)=>{
    const name=`item${i}.txt`, before=`原稿😀 original\r\n${name}`, content=`改稿🚀 edited\r\n第二行\r\n${name}`;
    fs.writeFileSync(path.join(ctx.src,name),'\uFEFF'+before,{flag:'wx'});
    return {path:'src/'+name,before,content,expectedRaw:sha('\uFEFF'+before),expectedDigest:sha(before)};
  });
  const saved=change==='after'?Object.fromEntries(edits.map(e=>[e.path,Buffer.from('\uFEFF'+e.content).toString('base64')])):undefined;
  const result=ctx.short.call({op:editor?'save':'commit_disk',edits,blockUndo,editor,saved,
    change:change==='external'?external.toString('base64'):change});
  const {failed,retry,rows,middle,revision,snapshots}=result;
  log({event:'blocked',blockUndo,editor,change,failed,middle,revision,snapshots});
  assert.equal(middle,90);
  assert.equal(rows.length,edits.length);
  assert.deepEqual(rows.map(row=>row.path).sort(),edits.map(edit=>edit.path).sort());
  assert.equal(failed.ok,false);
  if (!editor) {
    assert.equal(failed.executed,false);
    assert.equal(failed.finalized,false);
    assert.equal(failed.committed,0);
  } else if (change) assert.ok(!Object.hasOwn(failed,'saveRejected'));
  else assert.equal(failed.saveRejected,true);
  assert.match(failed.error,/Could not move file: .*\.tmp -> /);
  const middleTarget=' -> '+slash(ctx.root)+'/'+rows[middle].path;
  assert.ok(failed.error.includes(middleTarget));
  assert.equal(snapshots.length,1);
  assert.equal(snapshots[0].dirtyCount,edits.length);
  const byPath=new Map(edits.map(edit=>[edit.path,edit]));
  if (blockUndo || change) {
    const {journal,inspect,locked,stale,restore,after}=result;
    const firstTarget=' -> '+slash(ctx.root)+'/'+rows[0].path;
    log({event:'pending',version:inspect.version,locked,stale,restore,after});
    assert.ok(failed.error.includes(middleTarget+'，请按 Ctrl+Q 处理未完成的保存'));
    assert.doesNotMatch(failed.error,/本组未提交|本组未暂存/);
    if (blockUndo) {
      assert.ok(failed.error.includes(firstTarget));
      assert.equal(locked.ok,false);
      assert.ok(locked.error.includes(firstTarget));
    } else {
      assert.equal(result.blocked.ok,false);
      assert.match(result.blocked.error,/未完成的保存/);
      if (change==='unreadable') assert.equal(result.denied.ok,false);
      else {
        assert.equal(result.previous.ok,false);
        assert.match(result.previous.error,/保存记录或文件已变化/);
        assert.ok(result.fresh.pending && !result.fresh.conflict);
        assert.notEqual(result.fresh.version,inspect.version);
      }
      if (change==='external') {
        assert.equal(result.refused.ok,false);
        assert.match(result.refused.error,/外部修改/);
      }
    }
    assert.equal(stale.ok,false);
    assert.match(stale.error,/保存记录或文件已变化/);
    assert.ok(restore.ok && restore.resolved);
    assert.deepEqual(after,{ok:true,pending:false});
    const body=journal.slice(65),plan=JSON.parse(body);
    assert.equal(journal.slice(0,65),sha(body)+'\n');
    assert.equal(plan.kind,editor?'editor':'commit');
    assert.equal(plan.root,slash(ctx.root));
    assert.deepEqual(plan.items.map(item=>item.path),rows.map(row=>row.path));
    assert.ok(inspect.ok && inspect.pending);
    assert.equal(inspect.conflict,change==='external');
    assert.equal(inspect.kind,plan.kind);
    assert.equal(inspect.items.length,rows.length);
    let state=sha(body);
    for (const [i,row] of rows.entries()) {
      const edit=byPath.get(row.path),item=plan.items[i];
      const before=Buffer.from('\uFEFF'+edit.before),saved=Buffer.from('\uFEFF'+edit.content);
      assert.deepEqual(Buffer.from(item.original,'base64'),before,row.path);
      assert.equal(item.before,sha(before));
      assert.equal(item.after,sha(saved));
      assert.match(row.partialId,/^[a-f0-9]{48}$/i);
      assert.equal(row.partialId!==row.initial,i<middle,`partial boundary ${row.path}`);
      assert.equal(row.partialId!==row.restored,blockUndo && i===0,`manual restore boundary ${row.path}`);
      const partial=Buffer.from(i===middle && result.observed || row.partialBytes,'base64');
      const status=blockUndo && i===0 || change==='after' && i===middle?'saved':
        change==='external' && i===middle?'external':'original';
      assert.deepEqual(partial,status==='saved'?saved:status==='external'?external:before,row.path);
      assert.equal(inspect.items[i].path,row.path);
      assert.equal(inspect.items[i].state,status);
      state+=':'+sha(partial);
    }
    assert.equal(inspect.version,sha(state));
    log({event:'versioned-restore',editor,change,journal:sha(journal),backups:rows.length,
      originals:inspect.items.filter(x=>x.state==='original').length,blockedState:inspect.items[middle].state,
      autoRestored:middle-Number(blockUndo),manualRestored:Number(blockUndo),first:rows[0],ok:true});
  } else assert.ok(failed.error.includes(middleTarget+'，本组未提交'));
  // File IDs are sampled only before the commit and after it returns. A
  // preflight refusal leaves all IDs intact and must not pass this case.
  for (const [i,row] of rows.entries()) {
    const edit=byPath.get(row.path);
    assert.match(row.initial,/^[a-f0-9]{48}$/i);
    assert.match(row.restored,/^[a-f0-9]{48}$/i);
    assert.equal(row.initial!==row.restored,i<middle,`replacement boundary ${row.path}`);
    assert.deepEqual(Buffer.from(row.bytes,'base64'),Buffer.from('\uFEFF'+edit.before),row.path);
    assert.deepEqual(read(path.join(ctx.root,row.path)),Buffer.from('\uFEFF'+edit.content),row.path);
  }
  if (editor) {
    assert.ok(retry.ok && retry.items.length===edits.length);
    for (const [i,row] of retry.items.entries()) {
      assert.equal(row.path,edits[i].path);
      assert.equal(row.bom,true);
      assert.equal(row.rawDigest,sha('\uFEFF'+edits[i].content));
    }
  } else assert.ok(retry.ok && retry.executed && retry.finalized && retry.committed===edits.length);
  assert.deepEqual(fs.readdirSync(ctx.src).sort(),edits.map(e=>path.basename(e.path)).sort());
  ctx.short.records();
  log({event:'rollback-and-retry',blockUndo,editor,change,replaced:middle,unchangedIds:rows.length-middle,originals:rows.length,
    first:rows[0],lastReplaced:rows[middle-1],blocked:rows[middle],retry:editor?retry.items.length:retry.committed,ok:true});
}

function savePair(ctx,store,row,dir=ctx.src) {
  const a=path.join(dir,'first.txt'), b=path.join(dir,'second.txt');
  fs.writeFileSync(a,original); fs.writeFileSync(b,second);
  const files=[{path:slash(path.relative(ctx.root,a)),content:edited.slice(1),expectedRaw:sha(original),expectedDigest:sha(original.slice(1))},
    {path:slash(path.relative(ctx.root,b)),content:'saved',expectedRaw:sha(second),expectedDigest:sha(second)}];
  const disk=(first,last)=>{
    assert.deepEqual(fs.readdirSync(dir).sort(),['first.txt','second.txt']);
    assert.deepEqual(read(a),Buffer.from(first));
    assert.deepEqual(read(b),Buffer.from(last));
    store.records();
  };
  const before=fs.statSync(a,{bigint:true}).ino;
  fs.chmodSync(b,0o444);
  let denied;
  try { denied=store.call({op:'save',files}); }
  finally { fs.chmodSync(b,0o644); }
  assert.equal(denied.ok,false,'read-only second target silently accepted');
  disk(original,second);
  row.firstReplacedAndRestored=before!==fs.statSync(a,{bigint:true}).ino;
  row.denial=denied.error;
  const reply=store.call({op:'save',files});
  row.saved=reply.ok;
  if (!reply.ok) {
    disk(original,second);
    row.error=reply.error;
    const match=reply.error.match(/[a-z]:[\\/][^\r\n]*?\.pending\.[a-f0-9]{32}\.part/i);
    if (match) assert.equal(row.observedPart=match[0].length,row.oldPart);
    row.originalsIntact=true;
    return;
  }
  disk(edited,'saved');
  assert.deepEqual(reply.items.map(x=>[x.path,x.rawDigest]),[[files[0].path,sha(edited)],[files[1].path,sha('saved')]]);
  assert.equal(row.firstReplacedAndRestored,true,'failure did not exercise rollback of the first replacement');
}

function interrupt(ctx,store,file,host) {
  fs.writeFileSync(file,original,{flag:'wx'});
  const rel=slash(path.relative(ctx.root,file));
  const staged=store.call({op:'interrupt',path:rel},host);
  assert.equal(staged.dirty,true,'probe lost the draft');
  if (!staged.ok) {
    assert.deepEqual(read(file),Buffer.from(original));
    store.records();
    return staged;
  }
  assert.ok(!fs.existsSync(file),'probe did not delete the target');
  store.records(store.pending);
  const raw=read(store.pending), body=raw.subarray(65), plan=JSON.parse(body);
  assert.equal(raw.subarray(0,65).toString(),sha(body)+'\n');
  assert.equal(plan.kind,'probe');
  assert.equal(plan.root,slash(ctx.root));
  assert.equal(plan.items.length,1);
  const item=plan.items[0];
  assert.equal(item.path,rel);
  assert.equal(item.before,sha(original));
  assert.equal(item.after,'missing');
  assert.deepEqual(Buffer.from(item.original,'base64'),Buffer.from(original));
  return {ok:true,raw,rel};
}

function inspect(store,record,backup) {
  const info=store.call({op:'inspect'});
  store.records(record);
  assert.deepEqual(read(record),backup.raw,'inspect changed the journal');
  if (info.pending===true && info.ok) {
    assert.equal(info.kind,'probe');
    assert.equal(info.conflict,false);
    assert.equal(info.items[0].path,backup.rel);
    assert.equal(info.items[0].deleted,true);
    assert.match(info.version,/^[0-9a-f]{64}$/);
  }
  return info;
}

function recover(store,file,record,backup,row) {
  const intact=()=>{
    store.records(record);
    assert.deepEqual(read(record),backup.raw,'recovery record changed');
    assert.deepEqual(fs.readdirSync(path.dirname(file)),[],'unexpected replacement or leftover stage');
  };
  intact();
  const info=inspect(store,record,backup);
  row.inspect=info;
  if (!info.ok || !info.pending) {
    intact();
    row.backupIntact=true;
    assert.equal(info.ok,false,'existing journal silently ignored');
    return;
  }
  assert.equal(store.call({op:'restore',version:sha('stale')}).ok,false);
  intact();
  const reply=store.call({op:'restore',version:info.version});
  row.restored=reply.ok;
  if (!reply.ok) {
    intact();
    row.recoveryError=reply.error;
    row.backupIntact=true;
    return;
  }
  assert.equal(reply.resolved,true);
  assert.deepEqual(read(file),Buffer.from(original));
  assert.deepEqual(fs.readdirSync(path.dirname(file)),[path.basename(file)]);
  store.records();
  assert.deepEqual(store.call({op:'inspect'}),{ok:true,pending:false});
}

function cases(base,env,exe,old) {
  const failures=[];
  function check(name,fields,fn,shortRoot) {
    const row={name,...fields};
    try { fn(fixture(base,env,exe,name,shortRoot),row); row.ok=true; }
    catch (error) { row.ok=false; failures.push(name); row.failure=error.message; console.error(error.stack); }
    log(row);
  }
  for (const oldPart of [247,259,260,270,297,298,320]) {
    const localLength=oldPart-oldSuffix.length;
    check('log'+oldPart,{oldPart,localLength},(ctx,row)=>{
      const local=nested(ctx.dir,localLength), store=ctx.profile(local);
      row.pending=store.pending.length;
      assert.equal(row.pending+38,oldPart);
      savePair(ctx,store,row);
      const probeDir=path.join(ctx.root,'probe');
      fs.mkdirSync(probeDir);
      const file=path.join(probeDir,'deleted.txt');
      const staged=interrupt(ctx,store,file);
      row.probe=staged.ok;
      if (!staged.ok) row.probeError=staged.error;
      // Exercise the historical exact-case key with a genuine interrupted
      // probe even when the long profile failed before publishing a journal.
      const historyDir=path.join(ctx.root,'history');
      fs.mkdirSync(historyDir);
      const backup=staged.ok?staged:interrupt(ctx,ctx.short,path.join(historyDir,'history.txt'));
      assert.ok(backup.ok,backup.error);
      fs.mkdirSync(store.saves,{recursive:true});
      if (!staged.ok) fs.renameSync(ctx.short.pending,store.pending);
      row.current=inspect(store,store.pending,backup);
      fs.renameSync(store.pending,store.legacy);
      recover(store,path.join(ctx.root,backup.rel),store.legacy,backup,row);
      // Beyond the limit of the final .pending path, an explicit refusal
      // with the original bytes preserved is safe. "No journal" never is.
      if (row.pending>=260) {
        assert.ok(!row.saved && !row.probe && !row.current.ok && !row.inspect.ok);
        for (const msg of [row.error,row.probeError,row.current.error,row.inspect.error]) assert.match(msg,/保存记录路径过长/);
        assert.ok(row.backupIntact && row.originalsIntact && !row.firstReplacedAndRestored);
        for (const op of ['keep','restore']) {
          assert.equal(store.call({op,version:sha('stale')}).ok,false);
          store.records(store.legacy);
          assert.deepEqual(read(store.legacy),backup.raw);
        }
        fs.renameSync(store.legacy,ctx.short.pending);
        const retry={};
        recover(ctx.short,path.join(ctx.root,backup.rel),ctx.short.pending,backup,retry);
        assert.equal(row.recoveredAfterShortening=retry.restored,true);
        row.refusedSafely=true;
        return;
      }
      assert.ok(row.current.ok && row.current.pending,'canonical journal not recognized');
      assert.equal(row.saved,true,'ordinary save unavailable');
      assert.equal(row.probe,true,'probe unavailable');
      assert.equal(row.restored,true,'legacy journal recovery unavailable');
    });
  }
  for (const length of [222,223,259]) {
    check('delete'+length,{target:length,oldStage:length+37},(ctx,row)=>{
      const leaf=length===259?'原稿😀.txt':'removed.txt';
      const file=path.join(nested(ctx.src,length-leaf.length-1),leaf);
      assert.equal(file.length,length);
      const backup=interrupt(ctx,ctx.short,file);
      row.probe=backup.ok;
      assert.ok(backup.ok,backup.error);
      recover(ctx.short,file,ctx.short.pending,backup,row);
      assert.equal(row.restored,true,'deleted file could not be restored');
    });
  }
  check('pairDeep',{},(ctx,row)=>{
    const dir=nested(ctx.src,248);
    savePair(ctx,ctx.short,row,dir);
    assert.ok(row.saved && row.firstReplacedAndRestored,'long sibling stages or rollback failed');
  });
  check('target260',{},(ctx,row)=>{
    const dir=nested(ctx.src,249);
    savePair(ctx,ctx.short,row,dir);
    assert.ok(!row.saved && row.originalsIntact && !row.firstReplacedAndRestored,'overlong second target touched first');
    const file=path.join(dir,'delete.txt');
    assert.equal(file.length,260);
    const denied=interrupt(ctx,ctx.short,file);
    assert.equal(denied.ok,false,'unreadable target reported a successful deletion');
    row.refused=denied.error;
  });
  check('exists260',{},(ctx,row)=>{
    const dir=nested(ctx.src,249);
    for (const leaf of ['first.txt','second.txt']) {
      const file=path.join(dir,leaf);
      fs.writeFileSync(file,original);
      const result=ctx.short.call({op:'exists',path:slash(path.relative(ctx.root,file))});
      row[file.length]=result;
      if (file.length===259) assert.ok(result.ok && result.exists);
      else assert.ok(!result.ok && /路径过长/.test(result.error) && !('exists' in result));
      assert.deepEqual(read(file),Buffer.from(original));
    }
  });
  for (const problem of ['stage','backup']) {
    check('mixed-'+problem,{},(ctx,row)=>{
      const store=ctx.short, dir=nested(ctx.src,211);
      const files=['removed.txt','removed2.txt'].map(leaf=>path.join(dir,leaf));
      for (const file of files) fs.writeFileSync(file,original);
      const [first,other]=files.map(file=>slash(path.relative(ctx.root,file)));
      const result=store.call({op:'interrupt',path:first,other});
      assert.ok(result.ok && result.dirty,result.error);
      const valid=read(store.pending), plan=JSON.parse(valid.subarray(65));
      assert.equal(plan.items.length,2);
      const [blocked,early]=plan.items.map(x=>path.join(ctx.root,x.path)+'.'+plan.token+'.tmp');
      fs.writeFileSync(early,original,{flag:'wx'});
      if (problem==='stage') fs.writeFileSync(blocked,'external',{flag:'wx'});
      else {
        plan.items[0].original=Buffer.from('corrupt').toString('base64');
        const body=JSON.stringify(plan);
        fs.writeFileSync(store.pending,sha(body)+'\n'+body);
      }
      const frozen=read(store.pending), info=store.call({op:'inspect'});
      assert.ok(info.ok && info.pending && !info.conflict);
      for (const op of problem==='stage'?['restore','keep']:['restore']) {
        const reply=store.call({op,version:info.version});
        assert.equal(reply.ok,false);
        row[op]=reply.error;
        assert.deepEqual(read(store.pending),frozen);
        assert.ok(files.every(file=>!fs.existsSync(file)),'partial restore');
        assert.deepEqual(read(early),Buffer.from(original),'partial cleanup');
        if (problem==='stage') assert.deepEqual(read(blocked),Buffer.from('external'));
      }
      if (problem==='stage') fs.unlinkSync(blocked);
      else fs.writeFileSync(store.pending,valid);
      const retry=store.call({op:'inspect'});
      assert.equal(store.call({op:'restore',version:retry.version}).resolved,true);
      for (const file of files) assert.deepEqual(read(file),Buffer.from(original));
      assert.equal(fs.readdirSync(dir).length,2);
      store.records();
    });
  }
  // A 219-unit leaf fits only with a very short root. Give this case its
  // own mkdtemp root, with the same identity checks as the main fixture.
  isolated('r',root=>check('leaf219',{},(ctx,row)=>{
    const store=ctx.short, leaf='x'.repeat(215)+'.txt', file=path.join(root,leaf);
    assert.ok(file.length<=259,'use a TEMP of at most 31 UTF-16 units for the legacy leaf case');
    row.target=file.length;
    row.component=leaf.length+37;
    const denied=interrupt(ctx,store,file);
    assert.equal(denied.ok,false,'new probe must reject an impossible stage before deletion');
    row.denial=denied.error;
    assert.match(denied.error,/暂存文件名过长/);
    fs.unlinkSync(file);
    for (const op of ['restore','keep']) {
      // Optionally generate the record with the exact pre-fix implementation.
      // Standalone runs substitute the leaf of a real short-name probe.
      const sample=interrupt(ctx,store,old?file:path.join(root,'sample.txt'),old);
      assert.ok(sample.ok,sample.error);
      const plan=JSON.parse(sample.raw.subarray(65));
      if (!old) {
        plan.items[0].path=leaf;
        const body=JSON.stringify(plan);
        fs.writeFileSync(store.pending,sha(body)+'\n'+body);
      } else {
        row.legacyHost=true;
        const info=store.call({op:'inspect'},old);
        const failed=store.call({op:'restore',version:info.version},old);
        assert.equal(failed.ok,false);
        row.oldError=failed.error;
        assert.deepEqual(read(store.pending),sample.raw);
        assert.ok(!fs.existsSync(file));
      }
      const user=path.join(root,'.'+plan.token+'.tmp');
      fs.writeFileSync(user,original,{flag:'wx'});
      const before=fs.readdirSync(root).sort();
      const info=store.call({op:'inspect'});
      assert.ok(info.ok && info.pending && !info.conflict);
      const reply=store.call({op,version:info.version});
      row[op]=reply;
      assert.ok(reply.ok && reply.resolved,reply.error);
      assert.deepEqual(read(user),Buffer.from(original));
      if (op==='restore') {
        assert.deepEqual(read(file),Buffer.from(original));
        fs.unlinkSync(file);
      }
      assert.deepEqual(fs.readdirSync(root).sort(),before);
      store.records();
    }
  },root));
  for (const op of ['restore','keep']) {
    check('legacy-'+op,{},(ctx,row)=>{
      const store=ctx.short, dir=nested(ctx.src,211), file=path.join(dir,'removed.txt');
      const backup=interrupt(ctx,store,file,old);
      row.legacyHost=!!old;
      assert.ok(backup.ok,backup.error);
      const {token}=JSON.parse(backup.raw.subarray(65));
      assert.match(token,/^[0-9a-f]{32}$/);
      const stage=file+'.'+token+'.tmp';
      assert.equal(stage.length,260);
      fs.renameSync(store.pending,store.legacy);
      const user=path.join(dir,'.'+token+'.tmp');
      fs.writeFileSync(user,original,{flag:'wx'});
      fs.writeFileSync(stage,'unrelated user file',{flag:'wx'});
      const info=inspect(store,store.legacy,backup);
      assert.ok(info.ok && info.pending);
      const blocked=store.call({op,version:info.version});
      assert.equal(blocked.ok,false,'accepted foreign stage');
      row.blocked=blocked.error;
      assert.deepEqual(read(store.legacy),backup.raw);
      assert.deepEqual(read(user),Buffer.from(original));
      assert.deepEqual(read(stage),Buffer.from('unrelated user file'));
      assert.ok(!fs.existsSync(file));
      // Simulate a second interruption after writing the exact original.
      fs.writeFileSync(stage,original);
      const result=store.call({op,version:info.version});
      assert.ok(result.ok && result.resolved,result.error);
      assert.deepEqual(read(user),Buffer.from(original));
      assert.ok(!fs.existsSync(stage));
      if (op==='restore') assert.deepEqual(read(file),Buffer.from(original));
      else assert.ok(!fs.existsSync(file));
      assert.equal(fs.readdirSync(dir).length,op==='restore'?2:1);
      store.records();
    });
  }
  log({event:'results',failures});
  if (failures.length) process.exitCode=1;
}

function isolated(prefix,run) {
  const temp=fs.realpathSync(os.tmpdir());
  const relative=path.relative(fs.realpathSync(repo),temp);
  assert.ok(relative.startsWith('..'+path.sep) || path.isAbsolute(relative),'temporary directory inside repository');
  assert.ok(temp.length<85,'use a short temporary directory outside the repository');
  assert.ok(prefix==='r'||prefix==='zan-rpath-');
  const base=fs.mkdtempSync(path.join(temp,prefix));
  const initial=fs.lstatSync(base,{bigint:true});
  try {
    run(base);
  } finally {
    const actual=fs.lstatSync(base,{bigint:true});
    assert.ok(path.dirname(base)===temp && new RegExp('^'+prefix+'[\\w-]{6}$').test(path.basename(base)) &&
      fs.realpathSync(base)===base && actual.isDirectory() && actual.dev===initial.dev && actual.ino===initial.ino);
    for (const item of fs.readdirSync(base,{recursive:true,withFileTypes:true})) {
      assert.ok(!item.isSymbolicLink() && (item.isFile() || item.isDirectory()),'unexpected fixture entry');
    }
    fs.rmSync(base,{recursive:true,force:true,maxRetries:5});
    assert.ok(!fs.existsSync(base));
    log({event:'cleanup',prefix,removed:true});
  }
}

function main() {
  assert.equal(process.platform,'win32');
  os.setPriority(os.constants.priority.PRIORITY_LOW);
  isolated('zan-rpath-',base=>{
    const env={...process.env};
    for (const k of Object.keys(env)) if (/^(ZAN_|ZANC|LLM_|.*_PROXY$)/i.test(k)) delete env[k];
    for (const [key,sub] of Object.entries({HOME:'home',USERPROFILE:'home',APPDATA:'roaming',LOCALAPPDATA:'local',
      TMP:'tmp',TEMP:'tmp',TMPDIR:'tmp',ZAN_RUNTIME_CACHE_DIR:'cache'})) {
      env[key]=path.join(base,sub);
      fs.mkdirSync(env[key],{recursive:true});
    }
    Object.assign(env,{ZAN_HOME:sdk,ZAN_BUILD_CACHE:'0',LLM_BASE_URL:'http://127.0.0.1:1/v1'});
    if (process.argv.length<=4 && process.argv[2]==='--blocked-commit') {
      env.ZAN_PACKAGE_CENTER_FILE=path.join(base,'catalog.json');
      fs.writeFileSync(env.ZAN_PACKAGE_CENTER_FILE,JSON.stringify({schema:1,packages:[]}),{flag:'wx'});
      const host=path.join(__dirname,'worker','BlockedCommit.zan');
      const exe=build(base,env,undefined,host,process.argv[3] && fs.realpathSync(process.argv[3]));
      for (const name of ['blocked1','blocked2']) blockedCommit(fixture(base,env,exe,name));
      for (const name of ['double1','double2']) blockedCommit(fixture(base,env,exe,name),true);
      blockedCommit(fixture(base,env,exe,'editor'),false,true);
      const failures=[];
      for (const editor of [false,true]) for (const change of ['external','after','unreadable']) {
        const name=(editor?'editor-':'commit-')+change;
        try { blockedCommit(fixture(base,env,exe,name),false,editor,change); }
        catch (error) { failures.push(name); console.error(name,error); }
      }
      for (const mode of ['held','external','prior','replace','missing','stage','journal','brief','brief','brief','shared']) {
        const name=`探针-${mode}-${fs.readdirSync(base).length}`;
        try { probeRestore(fixture(base,env,exe,name),mode); }
        catch (error) { failures.push(name); console.error(name,error); }
      }
      assert.deepEqual(failures,[]);
      return;
    }
    const exe=build(base,env);
    if (process.argv.length===3 && process.argv[2]==='--restore-child') {
      restoreChild(fixture(base,env,exe,'restore-child'));
      return;
    }
    assert.ok(process.argv.length===2 || (process.argv.length===4 && process.argv[2]==='--baseline'));
    const old=process.argv[3]?build(base,env,path.resolve(process.argv[3])):undefined;
    cases(base,env,exe,old);
  });
}
main();
