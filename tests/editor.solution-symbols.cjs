// Real -Solution workspace, native search, Monaco and the shipped symbol picker.
'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

module.exports=async function checkSolutionSymbols({page,root,rpc,select}) {
  assert.match(root,/\/zan-project-check-[a-f0-9]{32}$/i);
  assert.equal(path.relative(require('node:os').tmpdir(),path.dirname(root)),'');
  assert.equal(new URL(page.url()).hostname,'127.0.0.1');
  assert.equal((await rpc('wb_workspace_info')).rootPath,root);
  for (const dir of [root,root+'/.test/profile',root+'/server',root+'/server/src']) {
    assert.ok(fs.lstatSync(dir).isDirectory());
  }
  assert.ok(fs.existsSync(root+'/server/zan.proj') && !fs.existsSync(root+'/zan.proj'));
  const box='PointsBox.zan', caller='PointsUse.zan', server='src/'+box, foreign='server/'+server;
  const nested='apps/client/src/'+caller, sibling='server-tools/RateTable.zan';
  for (const dir of ['apps','apps/client','apps/client/src']) assert.ok(fs.lstatSync(root+'/'+dir).isDirectory());
  const declaration=(side,points)=>`namespace Loyalty;
public class PointsBox<T> {
    public int Pick(int id) { return ${points}; }
    public int Pick(string name) { return 0; }
    public int ${side}Rate() { return ${points}; }
}`;
  const use=`namespace Loyalty;
public class PointsUse {
    public int Total(PointsBox<int> box) {
        int paid = box.Pick(37);
        int gift = box.Pick("gift");
        return paid + gift;
    }
}`;
  const sources=new Map([[box,declaration('Root',37)],[caller,use],[foreign,declaration('Server',81)],
    [nested,use],[sibling,'class RateTable { public int SiblingRate() { return 9; } }']]);
  const created=[];
  // Count actual HTTP requests independently of the two lost replies below.
  const unexpected=[], saves=[], writes=[];
  const monitor=request=>{
    if (request.method()!=='POST' || !request.url().endsWith('/api/rpc')) return;
    const {method,params}=request.postDataJSON();
    if (method==='wb_lsp_save_batch' && params.op==='save') {
      saves.push({editor:params.editor,paths:params.files.map(f=>f.path)});
      writes.push([method,params.expectedRoot,params.editor,...params.files.map(f=>f.path)]);
    } else if (method==='wb_lsp_save' || method==='wb_write_file') {
      writes.push([method,params.expectedRoot,params.path]);
    }
    if (method?.startsWith('wb_lsp_') && /^(?:server|apps\/client)\//i.test(params?.path || params?.warmFile || ''))
      unexpected.push(method);
  };
  const diskUnchanged=()=>{
    for (const [name,text] of sources) assert.ok(fs.readFileSync(root+'/'+name).equals(Buffer.from(text)),name);
  };
  const key=k=>page.keyboard.press(k);
  const focus=()=>page.evaluate(()=>monaco.editor.getEditors()[0].focus());
  const tab=name=>page.locator(`.editor-tab[data-path="${name}"]`);
  const at=(name,line,column)=>page.waitForFunction(([name,line,column])=>{
    const p=monaco.editor.getEditors()[0].getPosition();
    return ZanEditor.getActivePath()===name && p?.lineNumber===line && p.column===column;
  },[name,line,column]);
  const close=async name=>{
    assert.equal(await page.evaluate(name=>ZanEditor.isFileDirty(name),name),false);
    await tab(name).locator('.editor-tab-close').click();
    await tab(name).waitFor({state:'detached'});
  };

  // Match the exact declaration coordinates shown to the user, including both
  // overloads. A missing root result must not pass a check for no foreign rows.
  async function picker(stage) {
    await focus();
    await key('Control+t');
    const result={};
    for (const member of ['Pick(int)','Pick(string)','RootRate()','ServerRate()','ServerDraft()']) {
      await page.fill('#quickOpenInput','Loyalty.PointsBox<T>.'+member);
      result[member]=await page.locator('#quickOpenList .quick-open-path').allTextContents();
    }
    await key('Escape');
    console.log('Solution Ctrl+T',stage,result);
    return result;
  }
  const expected=name=>({
    'Pick(int)':[`${name}:3:16`],'Pick(string)':[`${name}:4:16`],
    'RootRate()':name===box?[`${box}:5:16`]:[],
    'ServerRate()':name===server?[`${server}:5:16`]:[],'ServerDraft()':[]
  });

  async function navigate(dirty) {
    // Use the same saved call before/after inserting another int call above it.
    const line=dirty?5:4, column=use.split('\n')[3].indexOf('Pick')+1;
    await page.evaluate(([lineNumber,column])=>{
      const ed=monaco.editor.getEditors()[0];
      ed.focus();ed.setPosition({lineNumber,column});
    },[line,column]);
    await key('Control+Space');
    const widget=page.locator('.suggest-widget.visible').filter({hasText:'RootRate'});
    await widget.waitFor();
    assert.doesNotMatch(await widget.innerText(),/ServerRate|ServerDraft/);
    await key('Escape');
    await key('ArrowRight');
    await key('F12');
    await at(box,3,16);
    await key('Shift+F12');
    const rows=page.locator('#editorReferenceResults .search-hit-item');
    await rows.first().waitFor();
    const hits=await rows.evaluateAll(nodes=>nodes.map(({dataset:d})=>[d.path,+d.line,+d.col]));
    console.log('Solution Shift+F12',dirty?'dirty':'clean',hits);
    assert.deepEqual(hits,(dirty?[4,5]:[4]).map(n=>[caller,n,column]));
    assert.equal(await page.innerText('#referenceCount'),String(hits.length));
    await rows.last().click();
    await at(caller,line,column);
  }

  // Keep one undo step in each real editor model. Check the background model
  // as well as the active one so opening a new copy cannot hide lost input.
  async function insert(name,line,text) {
    const id=await page.evaluate(([name,line,text])=>{
      if (ZanEditor.getActivePath()!==name) throw Error('Unexpected active tab');
      const ed=monaco.editor.getEditors()[0];
      ed.pushUndoStop();
      ed.executeEdits('solution',[{range:new monaco.Range(line,1,line,1),text:text+'\n'}]);
      ed.pushUndoStop();
      return ed.getModel().id;
    },[name,line,text]);
    const lines=sources.get(name).split('\n');
    lines.splice(line-1,0,text);
    // RateTable starts as one line without an EOL. Its first line break
    // uses Monaco's Windows default. The other fixtures already contain LF.
    return {name,id,text:lines.join(name===sibling?'\r\n':'\n')};
  }
  async function retained(...drafts) {
    assert.equal((await rpc('wb_workspace_info')).rootPath,root);
    assert.ok(await page.evaluate(({root,drafts})=>ZanEditor.workspaceRoot()===root && drafts.every(({name,id,text})=>
      ZanEditor.isFileDirty(name) && monaco.editor.getModels().find(m=>m.id===id)?.getValue()===text
    ),{root,drafts}));
    diskUnchanged();
  }
  async function undo({name,id}) {
    await tab(name).click();
    await focus();
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id),id);
    await key('Control+z');
    await page.waitForFunction(([name,text])=>!ZanEditor.isFileDirty(name) &&
      ZanEditor.getActivePath()===name && ZanEditor.getActiveFile().content===text,[name,sources.get(name)]);
  }

  async function checkChildCommands() {
    // The caller is identical to the parent one, but this project has no
    // PointsBox. A parent fallback would open a completely unrelated file.
    assert.ok(await page.evaluate(name=>ZanEditor.openFile(name,4,25),nested));
    await at(nested,4,25);
    assert.match(await page.textContent('#editorStatusDiags'),/切换到子项目/);
    // Monaco registers Go to Definition as a command, outside getAction().
    // Wait for its actual result before asserting that the caret stayed put.
    await focus();
    await key('F12');
    await page.locator('.monaco-editor-overlaymessage').filter({
      hasText:/未找到“Pick”的任何定义|No definition found for 'Pick'/
    }).waitFor();
    await at(nested,4,25);
    await key('Escape');
    await page.evaluate(()=>monaco.editor.getEditors()[0].getAction('zan.rename').run());
    await page.locator('#workbenchToast').filter({hasText:'请先切换到该文件所属的子项目'}).waitFor();
    assert.equal(await page.locator('#extractDialog').isVisible(),false);
    await focus();
    await key('Shift+F12');
    await page.locator('#editorReferenceResults').filter({hasText:'切换'}).waitFor();
    assert.equal(await page.locator('#editorReferenceResults .search-hit-item').count(),0);
    await close(nested);
  }

  async function checkChildSave() {
    assert.ok(await page.evaluate(name=>ZanEditor.openFile(name),foreign));
    const saved=await insert(foreign,3,'    public int ServerSaved() { return 82; }');
    const save=async text=>{
      await focus();
      await key('Control+s');
      await page.waitForFunction(name=>!ZanEditor.isFileDirty(name),foreign);
      assert.ok(fs.readFileSync(root+'/'+foreign).equals(Buffer.from(text)));
    };
    await save(saved.text);
    await key('Control+z');
    await page.waitForFunction(([name,text])=>ZanEditor.isFileDirty(name) &&
      ZanEditor.getActiveFile().content===text,[foreign,sources.get(foreign)]);
    await save(sources.get(foreign));
    await close(foreign);
    diskUnchanged();
    assert.deepEqual(saves,[{editor:false,paths:[foreign]},{editor:false,paths:[foreign]}]);
  }

  const hash=value=>createHash('sha256').update(value).digest('hex');
  const single=name=>['wb_lsp_save_batch',root,false,name];
  const edit=async name=>{
    assert.ok(await page.evaluate(name=>ZanEditor.openFile(name),name));
    return insert(name,1,'// 积分变动');
  };
  async function saveBytes(name,bytes,dirty=false) {
    assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),name);
    await focus();
    await key('Control+s');
    await tab(name).locator('.editor-tab-saving').waitFor({state:'detached'});
    assert.equal(await page.evaluate(name=>ZanEditor.isFileDirty(name),name),dirty);
    assert.ok(fs.readFileSync(root+'/'+name).equals(Buffer.from(bytes)),name);
  }

  async function checkChildConflict() {
    const file=root+'/'+foreign, original=sources.get(foreign), bom='\uFEFF';
    const marked=bom+original, external=bom+original.replace('return 81;', 'return 83;');
    fs.writeFileSync(file,marked);
    const draft=await edit(foreign);
    const verifyDraft=async()=>{
      await page.waitForFunction(()=>document.querySelector('#editorRecovery').textContent==='草稿已备份');
      const list=await rpc('wb_editor_recovery',{expectedRoot:root,op:'list'});
      const copies=list.items.filter(item=>item.path===foreign);
      assert.equal(copies.length,1);
      const [{id,version}]=copies;
      const copy=await rpc('wb_editor_recovery',{expectedRoot:root,op:'get',id,version});
      assert.ok(copy.ok && copy.root===root && copy.path===foreign && copy.content===draft.text);
      assert.equal(copy.base.toLowerCase(),hash(original));
      assert.equal(copy.rawBase.toLowerCase(),hash(marked));
      assert.ok(await page.evaluate(({name,id,text})=>ZanEditor.getActivePath()===name &&
        monaco.editor.getEditors()[0].getModel().id===id && ZanEditor.getActiveFile().content===text,draft));
    };
    await verifyDraft();
    const prompts=[], attempts=[];
    let allow=false, changeAgain=false;
    const confirm=dialog=>{
      const valid=dialog.type()==='confirm' && dialog.message().includes(box) && /覆盖/.test(dialog.message());
      prompts.push(valid);
      const accept=allow && valid;
      allow=false;
      return accept ? dialog.accept() : dialog.dismiss();
    };
    // Wait until the confirmed request is on the wire before changing disk.
    // The body and response still go through the real native transaction.
    const race=async route=>{
      const req=route.request();
      const {method,params}=req.method()==='POST' ? req.postDataJSON() : {};
      if (method==='wb_lsp_save_batch' && params.op==='save' && params.files[0]?.path===foreign) {
        const {expectedDigest,expectedRaw}=params.files[0];
        attempts.push([expectedDigest?.toLowerCase(),expectedRaw?.toLowerCase()]);
        if (changeAgain && attempts.length===3) {
          changeAgain=false;
          fs.writeFileSync(file,external);
        }
      }
      await route.continue();
    };
    const start=writes.length;
    page.on('dialog',confirm);
    await page.route('**/api/rpc',race);
    try {
      fs.writeFileSync(file,original); // only the signature changed
      await saveBytes(foreign,original,true);
      assert.deepEqual(prompts,[true]);
      await verifyDraft();
      allow=changeAgain=true;
      await saveBytes(foreign,external,true);
      assert.equal(changeAgain,false);
      assert.deepEqual(prompts,[true,true]);
      await verifyDraft();
      allow=true;
      await saveBytes(foreign,bom+draft.text);
      assert.deepEqual(prompts,[true,true,true]);
      const base=[hash(original),hash(marked)];
      assert.deepEqual(attempts,[base,base,[hash(original),hash(original)],base,[hash(external.slice(1)),hash(external)]]);
      assert.deepEqual(writes.slice(start),Array(5).fill(single(foreign)));
    } finally {
      page.off('dialog',confirm);
      await page.unroute('**/api/rpc',race);
    }
    await page.waitForFunction(async ([expectedRoot,path])=>{
      const res=await zan.invoke('wb_editor_recovery',{expectedRoot,op:'list'});
      return res.ok && !res.items.some(item=>item.path===path);
    },[root,foreign],{polling:100});

    // Undo the saved edit. Lose only a successful receipt, after native commit.
    await focus();
    await key('Control+z');
    await page.waitForFunction(([name,text])=>ZanEditor.isFileDirty(name) &&
      ZanEditor.getActiveFile().content===text,[foreign,original]);
    await page.evaluate(name=>{
      const invoke=zan.invoke, events=[];
      window.solutionReceipt=()=>{zan.invoke=invoke;delete window.solutionReceipt;return events;};
      zan.invoke=async(method,p)=>{
        const reply=await invoke(method,p);
        if (!events.length && method==='wb_lsp_save_batch' && p.op==='save' && p.files[0]?.path===name && reply?.ok) {
          const row=reply.items[0];
          events.push(['lost',row.bom,row.rawDigest.toLowerCase()]);
          throw Error('lost child save receipt');
        }
        if (events.length && method==='wb_read_file' && p.path===name && p.withDigest)
          events.push(['read',reply.bom,reply.rawDigest?.toLowerCase()]);
        if (events.length && method==='wb_lsp_save_batch' && p.op==='inspect')
          events.push(['inspect',reply.ok,reply.pending]);
        return reply;
      };
    },foreign);
    let events;
    try { await saveBytes(foreign,marked); }
    finally { events=await page.evaluate(()=>window.solutionReceipt()); }
    assert.deepEqual(events,[['lost',true,hash(marked)],['read',true,hash(marked)],['inspect',true,false]]);
    assert.deepEqual(writes.slice(start+5),[single(foreign)]);
    await close(foreign);
    fs.writeFileSync(file,original);
    diskUnchanged();
    console.log('PASS child BOM-only cancel, second change rejected, durable draft retained then cleared, confirmed BOM and lost receipt read back once');
  }

  async function checkColdSave(listed) {
    await select('server');
    // Discard the first real parent listing on return. This leaves an empty
    // editor with no trusted child roots, batch flag or recovery capability.
    await page.evaluate(root=>{
      const invoke=zan.invoke;
      let dropped=false;
      window.solutionListing=()=>{zan.invoke=invoke;delete window.solutionListing;return dropped;};
      zan.invoke=async(method,params)=>{
        const reply=await invoke(method,params);
        if (method==='wb_list_files' && !dropped && reply?.ok && reply.rootPath===root) {
          dropped=true;
          throw Error('lost workspace listing');
        }
        return reply;
      };
    },root);
    let dropped;
    try { await select(''); }
    finally { dropped=await page.evaluate(()=>window.solutionListing()); }
    assert.ok(dropped);
    assert.deepEqual(await page.evaluate(()=>[ZanEditor.getActivePath(),document.querySelector('#projectFilesList').inert]),['',true]);
    const start=writes.length, direct=['wb_lsp_save',root,box];
    const top=await edit(box), child=await edit(foreign);
    assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),false);
    assert.equal(writes.length,start);
    await retained(top,child);
    await tab(box).click();
    await saveBytes(box,top.text);
    await key('Control+z');
    await page.waitForFunction(text=>ZanEditor.getActiveFile().content===text,sources.get(box));
    await saveBytes(box,sources.get(box));
    await close(box);
    await tab(foreign).click();
    assert.match(await page.textContent('#editorStatusDiags'),/等待工程文件树/);
    await saveBytes(foreign,child.text);
    await key('Control+z');
    await page.waitForFunction(text=>ZanEditor.getActiveFile().content===text,sources.get(foreign));
    await saveBytes(foreign,sources.get(foreign));
    await close(foreign);
    const local=await edit(sibling);
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().getEOL()),'\r\n');
    await saveBytes(sibling,local.text);
    assert.deepEqual(writes.slice(start),[direct,direct,single(foreign),single(foreign),single(sibling)]);
    assert.equal(await page.evaluate(name=>ZanRelations.sourceOf(name),sibling),undefined);
    // Restore the ordinary save path without recreating the editor or undo stack.
    await page.click('#btnRefreshFiles');
    await page.waitForFunction(({name,text})=>!document.querySelector('#projectFilesList').inert &&
      ZanRelations.sourceOf(name)===text,local);
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id),local.id);
    await focus();
    await key('Control+z');
    await page.waitForFunction(text=>ZanEditor.getActiveFile().content===text,sources.get(sibling));
    await saveBytes(sibling,sources.get(sibling));
    assert.deepEqual(writes.slice(start+5),[['wb_lsp_save',root,sibling]]);
    await close(sibling);
    await page.waitForFunction(names=>names.every(name=>ZanRelations.sourceOf(name)!==undefined),listed);
    diskUnchanged();
    console.log('PASS lost listing blocks multi-save, Ctrl+S saves root and guarded nested files, refresh restores local indexing and undo');
  }

  fs.mkdirSync(root+'/server-tools');
  try {
    for (const [name,text] of sources) {
      fs.writeFileSync(root+'/'+name,text,{flag:'wx'});
      created.push(name);
    }
    await page.click('#btnModeEditor');
    await select('server');
    await page.waitForFunction(name=>ZanRelations.sourceOf(name)!==undefined,server);
    assert.deepEqual(await picker('server'),expected(server));
    await select('');
    await page.waitForFunction(names=>names.every(name=>ZanRelations.sourceOf(name)!==undefined),[box,caller,sibling]);
    page.on('request',monitor);
    const listed=(await rpc('wb_list_files')).files.filter(f=>f.isZan).map(f=>f.path).sort();
    assert.deepEqual(listed,[box,caller,sibling]);
    assert.ok(await page.evaluate(name=>ZanEditor.openFile(name),caller));
    const baseline=await picker('root');
    assert.deepEqual(baseline,expected(box));
    await navigate(false);
    const local=await insert(caller,4,'        int more = box.Pick(8);');
    await focus();
    await key('Control+Shift+f');
    await page.fill('#editorProjectSearchInput','ServerRate');
    await key('Enter');
    await page.locator(`#editorSearchResults .search-hit-item[data-path="${foreign}"]`).click();
    await at(foreign,5,16);
    await retained(local);
    await tab(caller).click();
    assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),caller);
    const opened=await picker('root after search');
    await tab(foreign).click();
    const child=await insert(foreign,3,'    public int ServerDraft() { return Pick(99); }');
    await tab(caller).click();
    assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),caller);
    const edited=await picker('root with both drafts');
    await retained(local,child);
    await page.evaluate(()=>ZanEditor.refreshWorkspaceSymbolIndex());
    const refreshed=await picker('root after refresh');
    await retained(local,child);
    console.log('PASS root and server draft models, contents, dirty flags and disk bytes retained through symbol search and refresh');
    try {
      assert.deepEqual({opened,edited,refreshed},{opened:baseline,edited:baseline,refreshed:baseline});
      await page.evaluate(files=>ZanEditor.refreshWorkspaceSymbolIndex(files,'server'),(await rpc('wb_list_files')).files);
      assert.deepEqual(await picker('root after incremental refresh'),baseline);
      await checkChildCommands();
      await tab(caller).click();
      assert.deepEqual(await page.evaluate(()=>ZanRelations.documents().map(d=>d.path).sort()),listed);
      await navigate(true);
      await retained(local,child);
    } finally {
      // Also unwind the two edits on a picker regression, before removing fixtures.
      await undo(child);
      await close(foreign);
      await retained(local);
      await undo(local);
    }
    assert.deepEqual(await picker('root after closing child'),baseline);
    await navigate(false);
    await close(box);
    await close(caller);
    diskUnchanged();
    await checkChildSave();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(await page.evaluate(()=>ZanRelations.documents().map(d=>d.path).sort()),listed);
    await checkChildConflict();
    assert.deepEqual(await page.evaluate(()=>ZanRelations.documents().map(d=>d.path).sort()),listed);
    await checkColdSave(listed);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(await page.evaluate(()=>ZanRelations.documents().map(d=>d.path).sort()),listed);
    console.log('PASS nested project commands isolated, sibling retained, detached Ctrl+S, undo and no child document RPC');
    console.log('PASS solution same-name generic overloads, search, completion, F12, references, independent drafts and undo');
  } finally {
    page.off('request',monitor);
    for (const name of created) fs.unlinkSync(root+'/'+name);
    fs.rmdirSync(root+'/server-tools');
  }
  await page.evaluate(()=>ZanEditor.refreshWorkspaceSymbolIndex());
};
