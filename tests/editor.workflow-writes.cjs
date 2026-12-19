// Called only from the isolated -Workflow desktop fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function checkBridgeWrites(page,dir) {
  const root=dir.replaceAll('\\','/');
  assert.match(root,/\/zan-project-check-[a-f0-9]{32}$/);
  assert.equal(path.relative(require('node:os').tmpdir(),path.dirname(root)),'');
  assert.equal(new URL(page.url()).hostname,'127.0.0.1');
  assert.ok(!fs.lstatSync(root).isSymbolicLink() && !fs.lstatSync(root+'/src').isSymbolicLink());
  const workspace=await page.evaluate(()=>ZanEditor.workspaceRoot());
  assert.equal(workspace.replaceAll('\\','/').toLowerCase(),root.toLowerCase());
  const paths=['First','Second','Marker','Copy','Moved'].map(name=>`src/Bridge${name}.txt`);
  const [first,second,marker,copy,moved]=paths;
  for(const path of paths)assert.ok(!fs.existsSync(root+'/'+path),path);
  const disk=(path,text)=>assert.deepEqual(fs.readFileSync(root+'/'+path),Buffer.from(text),path);
  const later=' + 后续输入';
  await page.evaluate(async({workspace,paths})=>{
    if(ZanEditor.workspaceRoot()!==workspace || ZanEditor.hasPendingEdits())throw Error('Unexpected workflow workspace');
    for(const path of paths.slice(0,2)) {
      const result=await zan.invoke('wb_create_item',{rootPath:workspace,path,kind:'file',content:'initial'});
      if(!result.ok || result.path!==path)throw Error('Cannot create '+path);
    }
  },{workspace,paths});

  const observed=[], expected=[];
  for(const batch of [false,true]) {
    const save=batch?'wb_lsp_save_batch':'wb_lsp_save', tree=batch?'wb_rename_file':'wb_copy_file';
    const text=batch?'batch snapshot':'single snapshot';
    const result=await page.evaluate(async({workspace,paths,save,tree,text,later,batch})=>{
      const [first,second,marker,copy,moved]=paths, path=batch?second:first;
      if(ZanEditor.workspaceRoot()!==workspace || !await ZanEditor.openFile(path) ||
         ZanEditor.getActivePath()!==path || ed.getValue()!=='initial')throw Error('Unexpected bridge fixture tab');
      const edit=(range,value)=>{
        ed.pushUndoStop();
        if(!ed.executeEdits('fixture',[{range,text:value}]))throw Error('Edit rejected');
        ed.pushUndoStop();
      };
      edit(ed.getModel().getFullModelRange(),text);
      // Observe enqueue and transport separately. A real native reply is already
      // complete before each pause. Return that same Response, never a replay.
      const invoke=zan.invoke, originalFetch=window.fetch, requested=[], sent=[], replies=[];
      const tracked=new Set(['wb_write_file','wb_lsp_save','wb_lsp_save_batch','wb_copy_file','wb_rename_file']);
      const holds=new Map();
      for(const method of ['wb_write_file',save]) {
        const gate={};
        gate.ready=new Promise(resolve=>{gate.arrived=resolve});
        gate.wait=new Promise(resolve=>{gate.release=resolve});
        holds.set(method,gate);
      }
      const bounded=async(pending,stage)=>{
        let timer;
        const timeout=new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Bridge timeout at '+stage+' sent '+sent.join(','))),10000);
        });
        try {return await Promise.race([pending,timeout]);}
        finally {clearTimeout(timer);}
      };
      let queued;
      const enqueued=new Promise(resolve=>{queued=resolve});
      zan.invoke=function(method,params) {
        const pending=invoke.call(this,method,params);
        if(tracked.has(method))requested.push(method);
        if(method===save)queued();
        return pending;
      };
      window.fetch=async function(url,options) {
        if(typeof url!=='string' || !url.endsWith('/api/rpc') || typeof options?.body!=='string')
          return originalFetch.apply(this,arguments);
        const {method,params}=JSON.parse(options.body);
        if(!tracked.has(method))return originalFetch.apply(this,arguments);
        sent.push(method);
        const response=await originalFetch.apply(this,arguments);
        const reply=await response.clone().json();
        const validBatch=method!=='wb_lsp_save_batch' || (params.op==='save' && params.editor===true &&
          params.files.length===2 && reply.items?.length===2 && [first,second].every((p,i)=>
            params.files[i].path===p && reply.items[i].path===p));
        replies.push([method,response.ok && reply.ok===true && !reply.agentActive && validBatch]);
        const gate=holds.get(method);
        if(gate) {
          gate.arrived();
          await gate.wait;
        }
        return response;
      };
      try {
        // Drain prior LSP work so an unrelated startup request cannot hide
        // an early dispatch. Check progress on an independent read lane too.
        await bounded(zan.invoke('wb_lsp_status'),'prior LSP work');
        const write=zan.invoke('wb_write_file',{path:marker,expectedRoot:workspace,content:text});
        await bounded(holds.get('wb_write_file').ready,'marker reply');
        const saving=batch?ZanEditor.saveAllFiles():ZanEditor.saveActiveFile();
        await bounded(enqueued,'save enqueue');
        const info=await bounded(zan.invoke('wb_workspace_info'),'concurrent read');
        if(!info.ok || info.rootPath!==workspace)throw Error('Unexpected project during save');
        const beforeWriteAck=sent.slice();
        holds.get('wb_write_file').release();
        await bounded(holds.get(save).ready,'save reply');
        // The copy must see the first saved snapshot, not the later edit.
        const transfer=zan.invoke(tree,{rootPath:workspace,oldPath:batch?copy:first,newPath:batch?moved:copy});
        if(ZanEditor.getActivePath()!==path || ed.getValue()!==text)throw Error('Snapshot changed during save');
        const end=ed.getModel().getFullModelRange().getEndPosition();
        edit(monaco.Range.fromPositions(end,end),later);
        await bounded(zan.invoke('wb_workspace_info'),'concurrent read during tree operation');
        const beforeSaveAck=sent.slice();
        holds.get(save).release();
        const [written,clean,transferred]=await bounded(Promise.all([write,saving,transfer]),'write completion');
        return {requested,sent,replies,beforeWriteAck,beforeSaveAck,clean,
          written:written.ok,transferred:transferred.ok,content:ed.getValue(),
          dirty:[first,second].map(p=>ZanEditor.isFileDirty(p))};
      } finally {
        for(const gate of holds.values())gate.release();
        window.fetch=originalFetch;
        zan.invoke=invoke;
      }
    },{workspace,paths,save,tree,text,later,batch});
    const sequence=['wb_write_file',save,tree];
    assert.deepEqual(result.requested,sequence);
    // Collect both interleavings before failing an old bridge.
    observed.push({save,beforeWriteAck:result.beforeWriteAck,beforeSaveAck:result.beforeSaveAck});
    expected.push({save,beforeWriteAck:sequence.slice(0,1),beforeSaveAck:sequence.slice(0,2)});
    assert.deepEqual(result.sent,sequence,'unexpected write or retry');
    assert.deepEqual(result.replies,sequence.map(method=>[method,true]));
    assert.equal(result.written,true);
    assert.equal(result.transferred,true);
    assert.equal(result.clean,false,'save must report the later edit still pending');
    assert.equal(result.content,text+later);
    assert.deepEqual(result.dirty,[!batch,batch]);
    disk(marker,text);
    disk(first,'single snapshot'+(batch?later:''));
    disk(second,batch?text:'initial');
    disk(batch?moved:copy,'single snapshot');
    assert.ok(!fs.existsSync(root+'/'+(batch?copy:moved)));
  }
  assert.equal(await page.evaluate(()=>ZanEditor.saveActiveFile()),true);
  disk(second,'batch snapshot'+later);
  await page.evaluate(async({workspace,paths})=>{
    if(ZanEditor.workspaceRoot()!==workspace || ZanEditor.hasPendingEdits())throw Error('Unexpected pending edits');
    const [first,second,marker,,moved]=paths;
    for(const path of [first,second,marker,moved]) {
      if(!(await zan.invoke('wb_delete_file',{rootPath:workspace,path})).ok)throw Error('Cannot remove '+path);
      ZanEditor.onFileDeleted(path);
    }
  },{workspace,paths});
  for(const path of paths)assert.ok(!fs.existsSync(root+'/'+path),path);
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'src/App.zan');
  assert.deepEqual(observed,expected,'a later write escaped before the preceding native reply was released');
  console.log('PASS native writer order, single and batch snapshots, later edits, copy and rename, no retries');
};
