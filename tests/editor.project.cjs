// Launched by editor.project.ps1 against an isolated desktop build.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

async function checkTreeRefresh(page,dir) {
  const idle=()=>page.waitForFunction(()=>!document.getElementById('projectFilesList').hasAttribute('aria-busy'));
  await page.locator('#tabNavFiles').click();
  await idle();
  const added='tree-refresh-added.md';
  assert.match(dir,/[\\/]zan-project-check-[a-f\d]{32}$/i);
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot().toLowerCase()),dir.replaceAll('\\','/').toLowerCase());
  await page.evaluate(added=>{
    const invoke=zan.invoke, index=ZanEditor.refreshWorkspaceSymbolIndex, build=ZanTreeView.build;
    const app=monaco.editor.getModels().find(m=>m.uri.path.endsWith('/src/App.zan'));
    const text=app.getValue();
    const t=window.treeCheck={calls:0,fallback:0,mounts:0,indexed:[],built:[],
      dirty:()=>ZanEditor.isFileDirty('src/App.zan') && app.getValue()===text && text.includes('receipts.Value.Price(3)'),
      restore(){zan.invoke=invoke;ZanEditor.refreshWorkspaceSymbolIndex=index;ZanTreeView.build=build;}};
    const gate=new Promise(resolve=>t.release=resolve);
    zan.invoke=async(method,params)=>{
      if (method==='dispatchAction' && String(params).startsWith('add_project:')) {
        t.mounts++;return {ok:false,error:'unexpected mount'};
      }
      if (method==='dispatchAction' && params==='get_project_files') {
        t.fallback++;return {files:[{path:'truncated.md'}]};
      }
      if (method!=='wb_list_files') return invoke(method,params);
      const n=++t.calls;
      if (t.failure==='error') return {ok:false,error:'test listing failure'};
      if (t.failure==='root') return {ok:true,rootPath:ZanEditor.workspaceRoot()+'/other',files:[]};
      const result=await invoke(method,params);
      if (n===1) {
        // Pause after the real snapshot, outside the bridge's serialized files lane.
        t.held=!!result?.ok && !result.files.some(f=>f.path===added);
        await gate;
      }
      return result;
    };
    ZanTreeView.build=(entries,current)=>{
      t.built.push(entries.some(f=>f.path===added));
      return build(entries,current);
    };
    ZanEditor.refreshWorkspaceSymbolIndex=(files,...args)=>{
      t.indexed.push(files.some(f=>f.path===added));
      return index(files,...args);
    };
    t.locate=ZanFileTree.reveal(added);
  },added);
  try {
    await page.waitForFunction(()=>treeCheck.held!==undefined);
    assert.equal(await page.evaluate(()=>treeCheck.held),true,'first listing precedes the new file');
    fs.writeFileSync(dir+'/'+added,'added between snapshots\n',{flag:'wx'});
    await page.locator('#fileTreeSearch').fill('tree-refresh');
    await page.evaluate(()=>{
      for (let i=0;i<3;i++) document.getElementById('btnRefreshFiles').click();
      treeCheck.release();
    });
    await idle();
    await page.evaluate(()=>treeCheck.locate);
    assert.deepEqual(await page.evaluate(added=>{
      const t=treeCheck;
      t.row=document.querySelector(`#projectFilesList [data-path="${added}"] .file-tree-row`);
      return [t.calls,t.built,t.indexed,!!t.row,document.activeElement.id,t.dirty()];
    },added),[2,[true],[true],true,'fileTreeSearch',true]);
    for (const [i,failure] of ['error','root'].entries()) {
      await page.evaluate(failure=>{
        treeCheck.failure=failure;
        treeCheck.row.focus();
        document.getElementById('treeNotice').hidden=true;
        document.getElementById('btnRefreshFiles').click();
      },failure);
      await idle();
      assert.deepEqual(await page.evaluate(()=>{
        const t=treeCheck;
        return [t.calls,t.fallback,t.built,t.indexed,t.row.isConnected,document.activeElement===t.row,
          document.getElementById('fileTreeSearch').value,t.dirty()];
      }),[3+i,0,[true],[true],true,true,'tree-refresh',true],failure);
      assert.match(await page.locator('#treeNotice:visible').innerText(),/刷新失败/);
    }
    assert.deepEqual(await page.evaluate(async()=>{
      const t=treeCheck, confirm=window.confirm, root=ZanEditor.workspaceRoot();
      let prompts=0;
      try {
        window.confirm=()=>{prompts++;return false;};
        window.__zan_event_dispatch('folder_picked',{path:root+'/src',name:'src'});
        await new Promise(requestAnimationFrame);
      } finally {window.confirm=confirm;}
      return [prompts,t.mounts,t.calls,ZanEditor.workspaceRoot()===root,document.activeElement===t.row,t.dirty()];
    }),[1,0,4,true,true,true],'cancelled mount leaves the current workspace untouched');
    assert.deepEqual(await page.evaluate(async()=>{
      const t=treeCheck;
      t.failure=null;
      let reject;
      const pending=ZanFileTree.opening(ZanEditor.workspaceRoot(),new Promise((_,fail)=>reject=fail));
      document.getElementById('btnRefreshFiles').click();
      reject(Error('rejected listing'));
      await pending;
      return [t.calls,t.indexed,t.fallback,t.row===document.activeElement,t.dirty()];
    }),[5,[true,true],0,true,true],'a rejected promise must still drain the queued manual refresh');
    console.log('PASS tree refresh after a mid-scan write, stale reveal, failed and wrong-root lists, mount cancellation, focus and unsaved edits');
  } finally {
    await page.evaluate(()=>{treeCheck.release();treeCheck.restore();delete window.treeCheck;});
  }
}

// A fresh browser context keeps the original dirty-buffer assertions independent.
async function checkTreeSwitch(page,url,dir) {
  const root=dir.replaceAll('\\','/'), target=root+'/src';
  let stripped=false;
  await page.route('**/api/rpc',async route=>{
    const request=route.request();
    if (!stripped && request.method()==='POST' && request.postDataJSON().method==='wb_lsp_start') {
      stripped=true;
      const response=await route.fetch();
      return route.fulfill({response,json:{...await response.json(),workspaceRoot:''}});
    }
    await route.continue();
  });
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.ZanEditor?.getActivePath()==='src/App.zan' &&
    !document.getElementById('projectFilesList').hasAttribute('aria-busy'));
  assert.ok(stripped);
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot()),root);
  assert.deepEqual(await page.evaluate(async()=>{
    const invoke=zan.invoke, calls=[];
    try {
      zan.invoke=async(method,params)=>{
        if (method!=='wb_lsp_save_batch') return invoke(method,params);
        calls.push([params.op,params.expectedRoot]);
        return {ok:true,items:[]};
      };
      await ZanEditor.commitFiles(ZanEditor.workspaceRoot(),[]);
      return calls;
    } finally {zan.invoke=invoke;}
  }),[['save',root]],'batch support enabled for the resolved root, no save sent');
  await page.keyboard.press('Control+q');
  await page.locator('#commandQuery').fill('本地代码草稿与恢复');
  await page.keyboard.press('Enter');
  await page.locator('#recoveryDialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#recoveryDialog').waitFor({state:'hidden'});
  await page.evaluate(target=>{
    const invoke=zan.invoke;
    const t=window.mountCheck={lists:0,info:0,failed:0,restore:()=>{zan.invoke=invoke;}};
    zan.invoke=async(method,params)=>{
      if (method==='getDashboardState') {t.failed++;return {ok:false,error:'dashboard unavailable'};}
      if (method==='wb_workspace_info') t.info++;
      if (method==='wb_list_files') t.lists++;
      return invoke(method,params);
    };
    window.__zan_event_dispatch('folder_picked',{path:target,name:'src'});
  },target);
  await page.waitForFunction(target=>ZanEditor.workspaceRoot()===target && ZanEditor.getActivePath()==='App.zan' &&
    document.querySelector('#projectFilesList [data-path="app.zan"]') &&
    !document.getElementById('projectFilesList').hasAttribute('aria-busy'),target);
  assert.deepEqual(await page.evaluate(async target=>{
    window.__zan_event_dispatch('workspace_changed',{rootPath:target});
    await ZanEditor.onWorkspaceChanged(target);
    const t=mountCheck;
    t.restore();
    return [t.failed>0,t.info,t.lists,document.getElementById('projectFilesList').inert,
      !!document.querySelector('#projectFilesList [data-path="src/app.zan"]')];
  },target),[true,1,1,false,false],'late workspace event must join the completed mount');
  console.log('PASS empty LSP root, batch capability, recovery dialog and real mount with unavailable dashboard and delayed event');
}

// Run after the isolated mount, before the failed-listing scenarios. Node owns
// the external changes so the editor's own encoding policy cannot mask them.
async function checkBomSaves(page,dir) {
  const root=dir.replaceAll('\\','/')+'/src';
  assert.match(root,/\/zan-project-check-[a-f\d]{32}\/src$/i);
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot()),root);
  assert.ok(!fs.lstatSync(root).isSymbolicLink());
  const a='WithBom.txt', b='Plain.txt';
  const file=path=>root+'/'+path;
  const bytes=(text,bom)=>Buffer.from((bom?'\uFEFF':'')+text,'utf8');
  const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
  const version=(text,bom)=>({digest:hash(text),rawDigest:hash(bytes(text,bom)),bom});
  const checkVersion=(reply,text,bom)=>{
    assert.ok(reply,'Missing file version');
    assert.deepEqual({digest:reply.digest?.toLowerCase(),rawDigest:reply.rawDigest?.toLowerCase(),bom:reply.bom},
      version(text,bom),'Text and byte versions must match the exact file');
  };
  const disk=(path,text,bom)=>assert.deepEqual(fs.readFileSync(file(path)),bytes(text,bom),path+' exact UTF-8 bytes');
  const stamp=new Date(Math.floor(Date.now()/1000)*1000-60000);
  const create=(path,text,bom)=>{
    fs.writeFileSync(file(path),bytes(text,bom),{flag:'wx'});
    fs.utimesSync(file(path),stamp,stamp);
  };
  const flip=(path,text,wasBom)=>{
    disk(path,text,wasBom);
    const time=fs.statSync(file(path)).mtime;
    fs.writeFileSync(file(path),bytes(text,!wasBom));
    fs.utimesSync(file(path),time,time);
    assert.equal(fs.statSync(file(path)).mtime.getTime(),time.getTime());
    disk(path,text,!wasBom);
  };
  const edit=async(path,text)=>{
    assert.ok(await page.evaluate(async({path,text})=>{
      if (!await ZanEditor.openFile(path)) return false;
      const ed=monaco.editor.getEditors()[0];
      ed.setValue(text);ed.setSelection(new monaco.Selection(1,1,1,3));ed.focus();
      return ed.getValue()===text && ZanEditor.isFileDirty(path);
    },{path,text}));
  };
  const buffers=()=>page.evaluate(()=>Object.fromEntries(ZanEditor.httpBuffers()));
  const discard=async path=>{
    await page.evaluate(path=>ZanEditor.closeTab(path),path);
    await page.locator('#tabCloseDiscard').click();
    await page.locator('#tabCloseDialog').waitFor({state:'hidden'});
  };
  const source='第一行\r\n第二行\r\n', one='改动一\r\n第二行\r\n', two='改动二\r\n第二行\r\n';
  create(a,source,true);create(b,source,false);
  await page.evaluate(()=>{
    const invoke=zan.invoke;
    const p=window.bomProbe={restore(){zan.invoke=invoke;p.release?.();delete window.bomProbe;},writes:[],reads:[]};
    zan.invoke=async(method,args)=>{
      const batch=method==='wb_lsp_save_batch' && args.op==='save';
      const write=batch || method==='wb_lsp_save' || method==='wb_write_file';
      const entry=write && {method,files:batch?args.files:[args],force:!!args.force};
      if (write) p.writes.push(entry);
      const result=await invoke(method,args);
      if (method==='wb_read_file' && args.withDigest) p.reads.push({...result,requestedPath:args.path});
      if (write) {
        entry.reply=result;
        if (p.drop && result?.ok) {
          p.drop=false;
          await new Promise(resolve=>p.release=resolve);
          throw Error('lost real save receipt');
        }
      }
      return result;
    };
  });
  const reset=drop=>page.evaluate(drop=>{
    Object.assign(window.bomProbe,{writes:[],reads:[],drop,release:null,done:false});
  },drop);
  const writes=()=>page.evaluate(()=>window.bomProbe.writes);
  const dialogs=[];
  let onConfirm,dialogError;
  const handleDialog=async dialog=>{
    dialogs.push([dialog.type(),dialog.message()]);
    const action=onConfirm;
    onConfirm=null;
    if (action && dialog.type()==='confirm' && /覆盖/.test(dialog.message())) {
      try { action(); } catch (error) { dialogError=error;return dialog.dismiss(); }
      return dialog.accept();
    }
    return dialog.dismiss();
  };
  page.on('dialog',handleDialog);
  try {
    for (const [path,bom] of [[a,true],[b,false]]) {
      for (const [before,after] of [[source,one],[one,two]]) {
        await reset(false);
        await edit(path,after);
        await page.keyboard.press('Control+s');
        await page.waitForFunction(()=>bomProbe.writes.length && !document.querySelector('.editor-tab-saving'));
        disk(path,after,bom);
        const calls=await writes();
        assert.equal(calls.length,1);
        const [{method,files:[request],reply}]=calls;
        assert.equal(method,'wb_lsp_save');
        assert.equal(request.path,path);
        assert.equal(request.expectedDigest?.toLowerCase(),hash(before));
        assert.equal(request.expectedRaw?.toLowerCase(),hash(bytes(before,bom)));
        assert.equal(reply.ok,true);
        checkVersion(reply,after,bom);
        if (before===source) checkVersion(await page.evaluate(path=>bomProbe.reads.find(r=>r.path===path),path),source,bom);
        assert.deepEqual(await buffers(),{});
      }
    }
    assert.deepEqual(dialogs,[]);
    console.log('PASS two real Ctrl+S saves each with and without a UTF-8 BOM, exact CRLF and separate text/raw digests');

    // Set a representable mtime before opening the next conflict baseline.
    for (const path of [a,b]) {
      await page.evaluate(path=>ZanEditor.closeTab(path),path);
      fs.utimesSync(file(path),stamp,stamp);
    }
    await edit(a,one);
    flip(a,two,true);
    await page.evaluate(path=>ZanEditor.checkExternalChanges([path]),a);
    await reset(false);
    assert.ok(!await page.evaluate(()=>ZanEditor.saveActiveFile()));
    assert.equal(dialogs.length,1);
    assert.equal(dialogs[0][0],'confirm');
    assert.match(dialogs[0][1],/覆盖/);
    const cancelled=await writes();
    assert.equal(cancelled.length,1);
    assert.equal(cancelled[0].reply.diskRawDigest?.toLowerCase(),hash(two));
    disk(a,two,false);
    assert.deepEqual(await buffers(),{[a]:one});
    assert.deepEqual(await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0], selection=ed.getSelection();
      return [ed.hasTextFocus(),selection.startColumn,selection.endColumn];
    }),[true,1,3]);
    // Change only the BOM while the browser's actual confirmation is open.
    onConfirm=()=>flip(a,two,false);
    const stale=await page.evaluate(()=>ZanEditor.saveActiveFile());
    if (dialogError) throw dialogError;
    assert.ok(!stale);
    const calls=await writes();
    assert.equal(calls.length,3);
    assert.ok(calls[2].force && calls[2].reply.conflict);
    assert.equal(calls[2].files[0].expectedRaw?.toLowerCase(),hash(two));
    assert.equal(calls[2].reply.diskRawDigest?.toLowerCase(),hash(bytes(two,true)));
    assert.equal(dialogs.length,2,'Stale overwrite must stop without prompting a second time');
    disk(a,two,true);
    assert.deepEqual(await buffers(),{[a]:one});
    await discard(a);
    console.log('PASS same-time BOM removal, refresh, cancel and BOM-only change during overwrite confirmation');

    await edit(a,one);await edit(b,one);
    flip(b,two,false);
    await reset(false);
    assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),false);
    const batch=await writes();
    assert.deepEqual(batch.map(c=>c.method),['wb_lsp_save_batch']);
    assert.ok(batch[0].reply.ok===false && batch[0].reply.conflict);
    assert.equal(batch[0].reply.diskRawDigest?.toLowerCase(),hash(bytes(two,true)));
    assert.match(batch[0].reply.error,/Plain\.txt/);
    assert.deepEqual(batch[0].files.map(f=>[f.path,f.expectedDigest?.toLowerCase(),f.expectedRaw?.toLowerCase()]),
      [[a,hash(two),hash(bytes(two,true))],[b,hash(two),hash(two)]]);
    disk(a,two,true);disk(b,two,true);
    assert.deepEqual(await buffers(),{[a]:one,[b]:one});
    assert.equal(dialogs.length,2);
    const plan=await page.evaluate(()=>zan.invoke('wb_lsp_save_batch',{op:'inspect',expectedRoot:ZanEditor.workspaceRoot()}));
    assert.ok(plan.ok && plan.pending===false);
    // A fresh confirmation must bind the BOM-bearing version, not just the text.
    await reset(false);
    onConfirm=()=>{};
    assert.ok(await page.evaluate(()=>ZanEditor.saveActiveFile()));
    const accepted=await writes();
    assert.equal(dialogs.length,3);
    assert.equal(accepted.length,2);
    assert.ok(accepted[1].force && accepted[1].reply.ok);
    assert.equal(accepted[1].files[0].expectedRaw?.toLowerCase(),hash(bytes(two,true)));
    checkVersion(accepted[1].reply,one,true);
    disk(b,one,true);disk(a,two,true);
    assert.deepEqual(await buffers(),{[a]:one});
    await discard(a);
    console.log('PASS same-time BOM addition rejects the whole batch, confirmed single overwrite inherits the current BOM');

    for (const group of [false,true]) {
      await edit(a,one);
      if (group) await edit(b,two);
      await reset(true);
      await page.evaluate(group=>{
        const p=window.bomProbe;
        p.result=(group?ZanEditor.saveAllFiles():ZanEditor.saveActiveFile()).finally(()=>p.done=true);
      },group);
      await page.waitForFunction(()=>!!bomProbe.release || bomProbe.done);
      assert.ok(await page.evaluate(()=>!!bomProbe.release),'The real native save must succeed before dropping its reply');
      disk(a,one,true);
      if (group) disk(b,two,true);
      flip(a,one,true);
      const result=await page.evaluate(async group=>{
        if (group) monaco.editor.getEditors()[0].setValue('继续输入\r\n');
        bomProbe.release();
        return bomProbe.result;
      },group);
      assert.equal(result,false);
      assert.deepEqual((await writes()).map(c=>c.method),[group?'wb_lsp_save_batch':'wb_lsp_save']);
      assert.ok(await page.evaluate(path=>bomProbe.reads.some(r=>r.path===path && r.ok && r.bom===false),a));
      assert.deepEqual(await buffers(),group?{[a]:one,[b]:'继续输入\r\n'}:{[a]:one});
      disk(a,one,false);
      if (group) {disk(b,two,true);await discard(b);}
      await discard(a);
      if (!group) fs.writeFileSync(file(a),bytes(two,true));
    }
    assert.equal(dialogs.length,3);
    console.log('PASS lost single and batch receipts reject BOM-only readback changes without replay or losing new edits');
    await checkEditorBytes(page,dir,{root,file,bytes,hash,stamp,create,edit,discard,reset,writes,buffers,disk,checkVersion});
    assert.equal(dialogs.length,3,'Invalid bytes must never offer an overwrite confirmation');
  } finally {
    page.off('dialog',handleDialog);
    await page.evaluate(()=>window.bomProbe?.restore());
  }
  await checkBomDraft(page,{create,edit,version,flip,disk,buffers,discard});
}

async function checkEditorBytes(page,dir,{root,file,bytes,hash,stamp,create,edit,discard,reset,writes,buffers,disk,checkVersion}) {
  const saves=dir+'/.test/localdata/ZanWorkbench/saves';
  const invoke=(method,args)=>page.evaluate(({method,args})=>zan.invoke(method,args),
    {method,args:{...args,expectedRoot:root}});
  const noResidue=async()=>{
    const plan=await invoke('wb_lsp_save_batch',{op:'inspect'});
    assert.ok(plan.ok && plan.pending===false,'Unexpected pending save');
    assert.deepEqual(fs.readdirSync(root).filter(name=>/\.tmp$/i.test(name)),[]);
    if (fs.existsSync(saves)) assert.deepEqual(fs.readdirSync(saves).filter(name=>/\.(pending|part)$/i.test(name)),[]);
  };
  const rejected=(reply,reason)=>{
    assert.ok(reply,'Missing native rejection for '+reason);
    assert.equal(reply.ok,false);
    assert.match(reply.error,reason);
    assert.ok(!reply.conflict && reply.content===undefined,'Invalid text must not be offered for editing or overwrite');
  };
  const guard='ByteGuard.txt', pending='保留第一份输入\r\n';
  create(guard,'original',true);
  await edit(guard,pending);
  for (const {path,bom,bad,input,reason} of [
    {path:'DiskNul.txt',bom:false,bad:Buffer.from('a\0c'),reason:/NUL/},
    {path:'Truncated.txt',bom:false,bad:Buffer.from([0x61,0xe4,0xb8]),reason:/UTF-8/},
    {path:'DiskUtf8.txt',bom:true,bad:Buffer.from([0xef,0xbb,0xbf,0x61,0xc3,0x28]),reason:/UTF-8/},
    {path:'InputNul.txt',bom:false,input:'a\0b',reason:/NUL/},
    {path:'UnmarkedFeff.txt',bom:false,input:'\uFEFF输入',reason:/U\+FEFF/},
    {path:'InputFeff.txt',bom:true,input:'\uFEFF输入',reason:/U\+FEFF/}
  ]) {
    create(path,'abc',bom);
    const text=input ?? '未保存的修改';
    // Inserting into an existing model keeps Monaco from consuming the first
    // U+FEFF as a file signature during model construction or setValue().
    await edit(path,text.startsWith('\uFEFF')?text.slice(1):text);
    if (text.startsWith('\uFEFF')) {
      assert.ok(await page.evaluate(()=>{
        const ed=monaco.editor.getEditors()[0];
        return ed.executeEdits('typing',[{range:new monaco.Range(1,1,1,1),text:'\uFEFF'}]);
      }));
    }
    assert.deepEqual(await buffers(),{[guard]:pending,[path]:text});
    if (bad) {
      // Preserve both size and timestamp of the valid file opened above.
      assert.equal(bad.length,fs.statSync(file(path)).size);
      fs.writeFileSync(file(path),bad);
      fs.utimesSync(file(path),stamp,stamp);
    }
    const intact=async()=>{
      assert.deepEqual(fs.readFileSync(file(path)),bad ?? bytes('abc',bom),path);
      disk(guard,'original',true);
      await noResidue();
    };
    for (const group of [false,true]) {
      await reset(false);
      assert.equal(await page.evaluate(group=>group?ZanEditor.saveAllFiles():ZanEditor.saveActiveFile(),group),false,path);
      const calls=await writes();
      assert.deepEqual(calls.map(c=>c.method),[group?'wb_lsp_save_batch':'wb_lsp_save']);
      assert.deepEqual(calls[0].files.map(f=>[f.path,f.content]),group?[[guard,pending],[path,text]]:[[path,text]]);
      rejected(calls[0].reply,reason);
      await intact();
      assert.deepEqual(await buffers(),{[guard]:pending,[path]:text});
    }
    await discard(path);
    if (bad) {
      await reset(false);
      const opened=await page.evaluate(async path=>{
        const ed=monaco.editor.getEditors()[0], model=ed.getModel();
        const ok=await ZanEditor.openFile(path);
        return [ok,ZanEditor.getActivePath(),ed.getModel()===model,ed.getValue(),
          [...document.querySelectorAll('.editor-tab')].some(tab=>tab.dataset.path===path)];
      },path);
      assert.deepEqual(opened,[false,guard,true,pending,false]);
      rejected(await page.evaluate(path=>bomProbe.reads.find(r=>r.requestedPath===path),path),reason);
      rejected(await invoke('wb_read_file',{path}),reason);
      // No stale digest can be responsible for rejecting these two requests.
      rejected(await invoke('wb_write_file',{path,content:text}),reason);
      await intact();
      rejected(await invoke('wb_lsp_save_batch',{op:'save',editor:true,files:[
        {path:guard,content:pending,expectedDigest:hash('original'),expectedRaw:hash(bytes('original',true))},
        {path,content:text,expectedDigest:hash(bad.subarray(bom?3:0)),expectedRaw:hash(bad)}
      ]}),reason);
      await intact();
    }
    assert.deepEqual(await buffers(),{[guard]:pending});
    fs.unlinkSync(file(path));
  }
  await discard(guard);
  fs.unlinkSync(file(guard));
  console.log('PASS invalid disk bytes and unsafe editor input reject single and batch saves with no partial writes or residue');

  const pair=[['Empty.txt',false],['OnlyBom.txt',true]];
  const body='正文\uFEFF内部\uFFFD字符\r\n';
  const openExact=async(path,text,bom)=>{
    await reset(false);
    disk(path,text,bom);
    assert.ok(await page.evaluate(path=>ZanEditor.openFile(path),path));
    const read=await page.evaluate(path=>bomProbe.reads.find(r=>r.path===path),path);
    assert.ok(read?.ok && read.content===text,path+' exact native text');
    checkVersion(read,text,bom);
    assert.deepEqual(await page.evaluate(()=>ZanEditor.getActiveFile()),{path,content:text});
  };
  for (const [path,bom] of pair) {
    create(path,'',bom);
    await openExact(path,'',bom);
    await edit(path,body);
  }
  await reset(false);
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),true);
  const batch=await writes();
  assert.deepEqual(batch.map(c=>c.method),['wb_lsp_save_batch']);
  assert.equal(batch[0].reply.ok,true);
  assert.deepEqual(batch[0].reply.items.map(r=>r.path),pair.map(([path])=>path));
  assert.deepEqual(await buffers(),{});
  for (const [i,[path,bom]] of pair.entries()) {
    checkVersion(batch[0].reply.items[i],body,bom);
    await page.evaluate(path=>ZanEditor.closeTab(path),path);
    await openExact(path,body,bom);
    await edit(path,'');
    assert.equal(await page.evaluate(()=>ZanEditor.saveActiveFile()),true);
    const single=await writes();
    assert.deepEqual(single.map(c=>c.method),['wb_lsp_save']);
    assert.equal(single[0].reply.ok,true);
    checkVersion(single[0].reply,'',bom);
    await page.evaluate(path=>ZanEditor.closeTab(path),path);
    await openExact(path,'',bom);
    assert.deepEqual(await buffers(),{});
    await page.evaluate(path=>ZanEditor.closeTab(path),path);
    fs.unlinkSync(file(path));
  }
  await noResidue();
  console.log('PASS empty and BOM-only files round-trip interior U+FEFF, literal U+FFFD and CRLF through batch and single saves');
}

// Cross a real page reload with a native draft. Only the BOM changes between
// the durable copy and recovery. The separate -Recovery suite kills the host.
async function checkBomDraft(page,{create,edit,version,flip,disk,buffers,discard}) {
  const draft='BomDraft.zan';
  const original='class BomDraft {}\r\n', pending='class BomDraft { /* 输入 */ }\r\n';
  create(draft,original,true);
  await edit(draft,pending);
  await page.waitForFunction(()=>document.getElementById('editorRecovery').textContent==='草稿已备份');
  const copy=await page.evaluate(async path=>{
    const recovery=(op,args)=>zan.invoke('wb_editor_recovery',{op,expectedRoot:ZanEditor.workspaceRoot(),...args});
    const {id,version}=(await recovery('list')).items.find(item=>item.path===path);
    return recovery('get',{id,version});
  },draft);
  assert.equal(copy.content,pending);
  const baseline=version(original,true);
  assert.equal(copy.base.toLowerCase(),baseline.digest);
  assert.equal(copy.rawBase?.toLowerCase(),baseline.rawDigest);
  flip(draft,original,true);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(path=>window.ZanEditor?.getActivePath()===path,draft);
  await page.locator('#editorRecovery').click();
  await page.locator('#recoveryList').selectOption(copy.id);
  await page.waitForFunction(text=>document.getElementById('recoveryPreview').value===text &&
    !document.getElementById('recoveryRestore').disabled,pending.replaceAll('\r',''));
  const prompts=[];
  const cancel=async d=>{prompts.push(d.message());await d.dismiss();};
  page.on('dialog',cancel);
  try {
    await page.locator('#recoveryRestore').click();
    await page.locator('#recoveryNotice').filter({hasText:'已取消'}).waitFor();
    assert.equal(prompts.length,1);
    assert.match(prompts[0],/变化/);
    assert.deepEqual(await page.evaluate(()=>[ZanEditor.getActiveFile().content,ZanEditor.hasDirtyFiles()]),[original,false]);
    disk(draft,original,false);
  } finally {page.off('dialog',cancel);}
  page.once('dialog',d=>{prompts.push(d.message());return d.accept();});
  await page.locator('#recoveryRestore').click();
  await page.locator('#recoveryDialog').waitFor({state:'hidden'});
  assert.deepEqual(prompts,[prompts[0],prompts[0]],'Recovery must ask again after cancellation');
  assert.deepEqual(await buffers(),{[draft]:pending});
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),false);
  assert.deepEqual(await buffers(),{[draft]:pending});
  disk(draft,original,false);
  await discard(draft);
  console.log('PASS native draft rawBase survives reload, BOM-only recovery conflict allows cancel and blocks silent save');
}

async function mountWithFailedListing(page,root,originals) {
  assert.match(root,/\/zan-project-check-[a-f\d]{32}\/Listing(Recovery|Guard)$/i);
  fs.mkdirSync(root);
  for (const [path,text] of Object.entries(originals)) fs.writeFileSync(root+'/'+path,text,{flag:'wx'});
  await page.evaluate(root=>{
    const invoke=zan.invoke;
    const t=window.listCheck={lists:0,writes:[],draftLists:[],puts:[]};
    const gate=new Promise(resolve=>t.release=resolve);
    zan.invoke=async(method,p)=>{
      if (method==='wb_list_files') {
        const n=++t.lists;
        if (n===1) return {ok:false,error:'first listing unavailable'};
        const res=await invoke(method,p);
        if (n===2) {t.held=true;await gate;}
        return res;
      }
      if (method==='wb_lsp_save' || method==='wb_write_file') t.writes.push([method,p.path]);
      if (method==='wb_lsp_save_batch' && p.op==='save')
        t.writes.push([method,p.expectedRoot,p.editor,p.files.map(f=>f.path)]);
      if (method==='wb_editor_recovery' && p.op==='list') t.draftLists.push(p.expectedRoot);
      const result=await invoke(method,p);
      if (method==='wb_editor_recovery' && p.op==='put' && result?.ok) t.puts.push([p.expectedRoot,p.path,p.content]);
      return result;
    };
    window.__zan_event_dispatch('folder_picked',{path:root,name:root.split('/').at(-1)});
  },root);
  await page.waitForFunction(root=>ZanEditor.workspaceRoot()===root && listCheck.lists===1 &&
    !monaco.editor.getEditors()[0].getOption(monaco.editor.EditorOption.readOnly),root);
  await page.waitForFunction(()=>!document.getElementById('projectFilesList').hasAttribute('aria-busy'));
  assert.deepEqual(await page.evaluate(()=>[ZanEditor.getActivePath(),document.getElementById('projectFilesList').inert,
    listCheck.draftLists]),['',true,[]]);
}

async function checkListingRecovery(page,dir) {
  const base=dir.replaceAll('\\','/'), root=base+'/ListingRecovery', guard=base+'/ListingGuard';
  assert.match(base,/\/zan-project-check-[a-f\d]{32}$/i);
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot()),base+'/src');
  assert.ok(!fs.lstatSync(base).isSymbolicLink());
  const originals={'First.zan':'class First {}','Second.zan':'class Second {}'};
  const edits={'First.zan':'class First { /* 未保存 */ }','Second.zan':'class Second { /* 保留 */ }'};
  const external='class Second { /* 外部修改 */ }\r\n';
  const checkDisk=(target,second)=>{
    assert.deepEqual(fs.readFileSync(target+'/First.zan'),Buffer.from(originals['First.zan']));
    assert.deepEqual(fs.readFileSync(target+'/Second.zan'),Buffer.from(second));
  };
  const idle=()=>page.waitForFunction(()=>!document.getElementById('projectFilesList').hasAttribute('aria-busy'));
  const editBoth=()=>page.evaluate(async edits=>{
    for (const [path,text] of Object.entries(edits)) {
      if (!await ZanEditor.openFile(path)) throw Error('cannot open '+path);
      monaco.editor.getEditors()[0].setValue(text);
    }
  },edits);
  const refresh=async()=>{
    await page.locator('#btnRefreshFiles').click();
    await page.waitForFunction(()=>listCheck.held);
    try { await page.locator('#fileTreeSearch').fill('Second'); }
    finally { await page.evaluate(()=>listCheck.release()); }
    await idle();
    assert.equal(await page.evaluate(()=>document.getElementById('projectFilesList').inert),false);
  };
  await mountWithFailedListing(page,root,originals);
  await refresh();
  await editBoth();
  fs.writeFileSync(root+'/Second.zan',external);
  await page.locator('#btnEditorMore').click();
  await page.locator('#btnEditorSaveAll').click();
  // Capture the actual disk outcome even when a regression used individual saves.
  const result=page.locator('#editorRunOutput .run-output-line').filter({hasText:/\[(关联保存失败|保存冲突)\].*Second\.zan/});
  await result.first().waitFor({state:'attached'});
  console.log('Listing conflict',await result.allTextContents(),await page.evaluate(()=>[listCheck.writes,listCheck.draftLists]),
    Object.keys(edits).map(path=>[path,fs.readFileSync(root+'/'+path,'utf8')]));
  checkDisk(root,external);
  assert.match(await result.first().textContent(),/\[关联保存失败\].*Second\.zan 已被外部修改/);
  assert.deepEqual(await page.evaluate(()=>[listCheck.writes,ZanEditor.getActivePath(),Object.fromEntries(ZanEditor.httpBuffers())]),
    [[['wb_lsp_save_batch',root,true,Object.keys(edits)]],'Second.zan',edits],'one real conflicting batch, both buffers retained');
  await page.waitForFunction(()=>document.getElementById('editorRecovery').textContent==='草稿已备份');

  // Reload just the page. The isolated native profile owns the real drafts.
  let lists=0;
  await page.route('**/api/rpc',async route=>{
    const request=route.request();
    if (request.method()==='POST' && request.postDataJSON().method==='wb_list_files' && ++lists===1)
      return route.fulfill({json:{ok:false,error:'startup listing unavailable'}});
    await route.continue();
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#projectFilesList').filter({hasText:'获取工作区文件失败'}).waitFor();
  await page.waitForFunction(()=>window.monaco?.editor?.getEditors()[0]);
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot()),root);
  await page.locator('#btnModeEditor').click();
  await page.locator('#btnRefreshFiles').click();
  await idle();
  await page.locator('#editorRecovery').filter({hasText:'恢复草稿 2'}).waitFor();
  assert.equal(lists,2);
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'','refresh must not reopen persisted tabs');
  await page.locator('#editorRecovery').click();
  const first=page.locator('#recoveryList option').filter({hasText:'First.zan'});
  await first.waitFor({state:'attached'});
  await page.locator('#recoveryList').selectOption(await first.getAttribute('value'));
  await page.waitForFunction(text=>document.getElementById('recoveryPreview').value===text &&
    !document.getElementById('recoveryRestore').disabled,edits['First.zan']);
  await page.locator('#recoveryRestore').click();
  await page.locator('#recoveryDialog').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>[ZanEditor.getActiveFile(),ZanEditor.isFileDirty('First.zan'),
    monaco.editor.getEditors()[0].hasTextFocus()]),[{path:'First.zan',content:edits['First.zan']},true,true]);
  checkDisk(root,external);
  await page.evaluate(()=>ZanEditor.closeTab('First.zan'));
  await page.locator('#tabCloseDiscard').click();
  await mountWithFailedListing(page,guard,originals);
  await editBoth();
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),false);
  await page.evaluate(()=>ZanEditor.requestExit(()=>{listCheck.approved=true;},()=>({text:'',attachments:[]})));
  await page.locator('#tabCloseSave').click();
  await page.locator('#tabCloseHint.invalid').waitFor();
  await page.locator('#tabCloseCancel').click();
  assert.deepEqual(await page.evaluate(()=>[listCheck.writes,!!listCheck.approved,Object.fromEntries(ZanEditor.httpBuffers())]),
    [[],false,edits],'before a valid listing neither save-all nor exit may write files individually');
  checkDisk(guard,originals['Second.zan']);
  await refresh();
  await page.waitForFunction(()=>listCheck.puts.length>=2);
  assert.deepEqual(await page.evaluate(()=>[document.activeElement.id,document.getElementById('fileTreeSearch').value,
    ZanEditor.getActivePath(),Object.fromEntries(ZanEditor.httpBuffers()),listCheck.puts.slice().sort()]),
    ['fileTreeSearch','Second','Second.zan',edits,Object.entries(edits).map(([path,text])=>[guard,path,text])],
    'refresh must back up both existing edits without changing input, focus or active tab');
  await page.locator('#btnRefreshFiles').click();
  await idle();
  assert.deepEqual(await page.evaluate(()=>[listCheck.lists,listCheck.draftLists]),[3,[guard]],'one recovery session per root');
  checkDisk(guard,originals['Second.zan']);
  console.log('PASS failed switch/startup lists, blocked save and exit, refresh with live edits, atomic conflict and draft restore without disk changes');
}

async function run(dir) {
  let url;
  for(let i=0; i<80 && !url; i++) {
    await wait(200);
    url = fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  }
  assert.ok(url,'Desktop web server did not start');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  let page = await browser.newPage({viewport:{width:1480,height:910}});
  page.setDefaultTimeout(17000);
  const errors=[];
  if (process.env.ZAN_TRACE_CHECK) page.on('response',async response=>{
    if((response.request().postData()||'').includes('wb_project_diagnostics') || response.url().includes('wb_project_diagnostics')) console.log('RPC',response.request().postData(), (await response.text()).slice(0,500));
  });
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  const disk=()=>fs.readFileSync(dir+'/src/Invoice.zan','utf8');
  const initial=disk();
  const state=page.locator('#problemProjectState');
  const waitCheck=()=>page.waitForFunction(()=>document.getElementById('problemProjectState')?.textContent==='工程已检查' || document.getElementById('problemProjectState')?.classList.contains('problem-incomplete'),null,{timeout:35000});
  const invoice=page.locator('#problemRows .problem-item').filter({hasText:'Invoice.zan'});
  try {
    // Wait for the listener before navigating, so an automatic browser error-page
    // reload cannot interrupt the actual test.
    for(let attempt=0;;attempt++) {
      try {
        const response=await page.request.get(url,{timeout:2500});
        assert.equal(response.status(),200);
        break;
      } catch(error) {
        if(attempt>=20 || !/ECONNREFUSED|ECONNRESET|socket hang up/.test(error.message)) throw error;
        await wait(200);
      }
    }
    // Hold only the first editor read. Ctrl+Q can run before Monaco has a visible file.
    const execution=process.argv[3]==='execution';
    const firstRead=request=>{
      if(!request.url().endsWith('/api/rpc') || request.method()!=='POST') return false;
      const body=request.postDataJSON();
      return body.method==='wb_read_file' && body.params?.path==='src/App.zan';
    };
    let release,startupLists=0;
    const gate=new Promise(resolve=>release=resolve);
    const hold=async route=>{
      if(route.request().method()==='POST' && route.request().postDataJSON().method==='wb_list_files') startupLists++;
      if(firstRead(route.request())) await gate;
      await route.continue();
    };
    if(!execution) await page.route('**/api/rpc',hold);
    await Promise.all([
      execution?null:page.waitForRequest(firstRead),
      page.goto(url,{waitUntil:'domcontentloaded'})
    ]);
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    if (execution) {
      await require('./editor.execution.cjs')(page,dir);
      assert.deepEqual(errors,[]);
      return;
    }
    const openRecovery=async()=>{
      await page.keyboard.press('Control+q');
      await page.locator('#commandQuery').fill('本地代码草稿与恢复');
      await page.keyboard.press('Enter');
      await page.locator('#recoveryDialog[open]').waitFor();
      await page.waitForFunction(()=>!document.querySelector('#recoveryEnabled').disabled);
      assert.equal(await page.isChecked('#recoveryEnabled'),true);
      assert.equal(await page.isVisible('#recoveryRestore'),false);
    };
    const escapeRecovery=async()=>{
      await page.keyboard.press('Escape');
      await page.locator('#recoveryDialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>monaco.editor.getEditors()[0].hasTextFocus());
    };
    try {
      await openRecovery();
      assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'');
    } finally {
      release();
    }
    await page.waitForFunction(()=>ZanEditor.getActivePath()==='src/App.zan');
    await page.unroute('**/api/rpc',hold);
    assert.equal(startupLists,1,'editor and tree share the initial workspace listing');
    await page.locator('#projectFilesList [data-path="src/app.zan"]').waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>document.activeElement.closest('dialog')?.id),'recoveryDialog');
    await escapeRecovery();
    console.log('PASS Ctrl+Q recovery Escape returns focus when the first file loads under the dialog');
    // The close event is queued. A newer focus target must win before it is delivered.
    await openRecovery();
    await page.evaluate(()=>{
      const dialog=document.getElementById('recoveryDialog');
      dialog.addEventListener('close',()=>{window.focusAfterClose=document.activeElement.id},{once:true});
      document.getElementById('recoveryClose').click();
      document.getElementById('ideLauncher').focus();
    });
    await page.waitForFunction(()=>window.focusAfterClose!==undefined);
    assert.equal(await page.evaluate(()=>window.focusAfterClose),'ideLauncher');
    console.log('PASS recovery close preserves a newer focus target');
    await openRecovery();
    await escapeRecovery();
    console.log('PASS Ctrl+Q local recovery settings, empty list, Escape and editor focus');
    await page.keyboard.press('Control+Shift+m');
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile()?.path),'src/App.zan');
    assert.equal(await page.evaluate(()=>monaco.editor.getModels().some(m=>m.uri.path.endsWith('/Invoice.zan'))),false);
    assert.ok(await page.locator('#zanNavigation').isVisible());
    await page.locator('#zanMemberSelect').selectOption({index:1});
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber),2);
    assert.equal(await invoice.count(),1);
    assert.match(await invoice.innerText(),/工程 · src\/Invoice.zan/);
    const expected=initial.split(/\r?\n/)[2].indexOf('unitsx')+1;
    assert.equal(await invoice.getAttribute('data-col'),String(expected));
    await page.locator('#tabNavFiles').click();
    const folder = page.locator('.file-tree-node[data-path="src"] > .file-tree-row');
    const badge = folder.locator('.tree-problems');
    const fileBadge = page.locator('.file-tree-node[data-path="src/invoice.zan"] .tree-problems');
    await fileBadge.waitFor();
    assert.match(await badge.getAttribute('title'),/1 个错误/);
    assert.match(await fileBadge.getAttribute('title'),/1 个错误/);
    if(process.env.SHOT_DIR) {
      const box=await page.locator('#projectFilesList').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree.png',clip:{...box,height:Math.min(180,box.height)}});
    }
    await folder.locator('.file-tree-label').click();
    assert.ok(await fileBadge.isHidden());
    await page.locator('#problemCurrentOnly').check();
    assert.equal(await invoice.count(),0);
    assert.ok(await badge.isVisible());
    await page.locator('#problemCurrentOnly').uncheck();
    if(process.env.SHOT_DIR) await page.locator('#editorProblemsList').screenshot({path:process.env.SHOT_DIR+'/zan-project.png'});
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('F8');
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Invoice.zan');
    assert.deepEqual(await page.evaluate(()=>{const p=monaco.editor.getEditors()[0].getPosition();return [p.lineNumber,p.column]}),[3,expected]);
    assert.match(await page.locator('#zanTypeSelect').getAttribute('title'),/Invoice/);
    assert.match(await page.locator('#zanMemberSelect').getAttribute('title'),/Price\(int units\)/);
    await page.waitForFunction(()=>document.getElementById('lspStatusBadge')?.classList.contains('lsp-ready'),null,{timeout:30000});
    await page.waitForFunction(()=>!document.getElementById('problemSummary').textContent.includes('正在检查'));
    assert.equal(await invoice.count(),1);
    // F8 reveals the file by default. With tracking disabled a folder badge
    // must navigate to the same diagnostic without expanding its parent.
    const follow=page.locator('#btnFollowFile');
    assert.equal(await follow.getAttribute('aria-pressed'),'true');
    await fileBadge.waitFor();await follow.click();
    assert.equal(await follow.getAttribute('aria-pressed'),'false');
    await folder.locator('.file-tree-label').click();assert.ok(await fileBadge.isHidden());
    const fix=()=>page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setValue(ed.getValue().replace('unitsx','units'));ed.focus()});
    await fix();
    await invoice.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.getElementById('problemSummary').textContent.includes('0 个错误'));
    assert.equal(await state.innerText(),'工程按保存版本检查');
    assert.equal(disk(),initial);
    await badge.waitFor({state:'detached'});
    await page.evaluate(()=>ZanEditor.closeTab('src/Invoice.zan',true));
    await invoice.waitFor();
    await badge.click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Invoice.zan');
    assert.ok(await fileBadge.isHidden());
    await follow.click();await fileBadge.waitFor();
    console.log('PASS F8 and directory error badge honor both file tracking modes');
    await fix();
    await page.keyboard.press('Control+s');
    for (let i=0;i<80 && disk()===initial;i++) await wait(100);
    assert.equal(disk().replaceAll('\r',''),initial.replace('unitsx','units').replaceAll('\r',''));
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    await page.evaluate(()=>ZanEditor.closeTab('src/Invoice.zan',true));
    assert.equal(await invoice.count(),0);
    await badge.waitFor({state:'detached'});
    await page.evaluate(async()=>{
      await ZanEditor.openFile('src/Invoice.zan',2,18);
      monaco.editor.getEditors()[0].focus();
    });
    await page.keyboard.press('Alt+Shift+i');
    const panel=page.locator('#editorRelations');
    const impacts=panel.locator('.rel-impact-list');
    await impacts.waitFor();
    assert.match(await impacts.innerText(),/2 个文件 · 直接 1 · 间接 1/);
    await impacts.locator('.rel-expand').click();
    const path=impacts.locator('.impact-path button');
    assert.deepEqual(await path.allTextContents(),['App.Main()','Checkout.Pay(int)','Invoice.Price(int)']);
    if(process.env.SHOT_DIR) await panel.screenshot({path:process.env.SHOT_DIR+'/zan-impact.png'});
    await path.nth(1).click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Checkout.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===4);
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:1,column:9});ed.focus()});
    await page.keyboard.press('Alt+Shift+h');
    await panel.locator('[data-relation=dependents]').waitFor();
    assert.match(await panel.locator('[data-relation=dependents]').innerText(),/App/);
    assert.match(await panel.locator('[data-relation=dependencies]').innerText(),/Invoice/);
    if(process.env.SHOT_DIR) await panel.screenshot({path:process.env.SHOT_DIR+'/zan-dependencies.png'});
    await panel.locator('.rel-impact').click();
    assert.match(await impacts.innerText(),/直接 1 · 间接 0/);
    await page.evaluate(()=>ZanEditor.openFile('src/App.zan',1,1));
    const savedApp=fs.readFileSync(dir+'/src/App.zan','utf8');
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.pushUndoStop();
      ed.executeEdits('test',[{range:ed.getModel().getFullModelRange(),text:'class App { public static void Main() {} }'}]);
      ed.pushUndoStop();
      ed.focus();
    });
    await impacts.getByText('当前索引中没有找到上游依赖').waitFor();
    await page.keyboard.press('Control+z');
    await impacts.locator('.rel-name').filter({hasText:'App'}).waitFor();
    assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),savedApp);
    await page.keyboard.press('Control+Shift+m');
    // A completed pass is still available if another window starts a new one.
    const previous = await page.evaluate(async()=>{
      const start = await zan.invoke('wb_project_diagnostics',{ticket:0});
      let result, retries=60;
      do {
        await new Promise(resolve=>setTimeout(resolve,200));
        result=await zan.invoke('wb_project_diagnostics',{ticket:start.ticket});
      } while(result.pending && --retries);
      const next=await zan.invoke('wb_project_diagnostics',{ticket:0});
      return [start, next, result, await zan.invoke('wb_project_diagnostics',{ticket:start.ticket})];
    });
    assert.ok(previous[1].ticket>previous[0].ticket && previous[2].ok);
    assert.deepEqual(previous[2],previous[3]);
    await page.locator('#problemProject').uncheck();
    assert.equal(await state.innerText(),'');
    await page.locator('#problemProject').check();
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    assert.equal(await invoice.count(),0);
    // Refresh also sees a newly added closed document, even after a clean pass.
    fs.writeFileSync(dir+'/src/Tax.zan','class Tax { public int Amount() { return missingTax; } }');
    await page.locator('#problemRecheck').click();
    await waitCheck();
    const added=page.locator('#problemRows .problem-item').filter({hasText:'Tax.zan'});
    await added.waitFor();
    assert.match(await added.innerText(),/missingTax/);
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'src/App.zan');
    // Use the packaged providers and a real language service on an unsaved buffer.
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setValue(`class Box<T> {
    public T Value;
    public void Store(T item) { Value = item; }
}
class Receipts : Box<Invoice> {}
class App {
    public static void Main() {
        Receipts receipts = new Receipts();
        receipts.Store(new Invoice());
        int amount = receipts.Value.Price(3);
    }
}`);
      ed.setPosition({lineNumber:9,column:24});
      ed.focus();
    });
    await page.waitForFunction(()=>ZanRelations.outline('src/App.zan')?.types.length===3);
    await page.keyboard.press('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'Invoice item'}).first().waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>ZanRelations.at({path:'src/App.zan',line:10,column:39})?.symbol.owner),'Invoice');
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:10,column:39});ed.focus()});
    await page.keyboard.press('Alt+F12');
    const peek = page.locator('.peekview-widget:visible');
    await peek.waitFor();
    await page.waitForFunction(()=>monaco.editor.getEditors().some(e=>e.getModel()?.uri.path.endsWith('Invoice.zan') &&
      e.getOption(monaco.editor.EditorOption.readOnly) && e.getPosition().lineNumber===2));
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'src/App.zan');
    await page.keyboard.press('Escape');
    await peek.waitFor({state:'hidden'});
    await page.keyboard.press('Control+Alt+c');
    await page.locator('#classFilter').fill('Box.Store');
    assert.match(await page.locator('#classMembers').innerText(),/Store\(T item\)/);
    await page.locator('#classFilter').fill('Invoice.Price');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Invoice.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===2);
    await page.keyboard.press('Alt+Shift+F12');
    await peek.waitFor();
    await peek.getByText('Checkout.zan',{exact:false}).first().waitFor();
    await page.keyboard.press('Escape');
    await peek.waitFor({state:'hidden'});
    await page.keyboard.press('Shift+F12');
    await page.locator('#editorReferenceResults details').filter({hasText:'Checkout.zan'}).locator('.search-hit-item').first().waitFor();
    await page.locator('.codelens-decoration a[title^="Invoice.Price(int)"]').filter({hasText:'处引用'}).click();
    const checkoutHit = page.locator('#editorReferenceResults details').filter({hasText:'Checkout.zan'}).locator('button');
    await checkoutHit.click();
    await page.waitForFunction(()=>{
      const ed=monaco.editor.getEditors()[0];
      return ZanEditor.getActiveFile().path==='src/Checkout.zan' && ed.getPosition().lineNumber===4 &&
        ed.getPosition().column===ed.getModel().getLineContent(4).indexOf('Price')+1;
    });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Invoice.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===2);
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setPosition({lineNumber:3,column:ed.getModel().getLineContent(3).indexOf('units')+2});ed.focus();
    });
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>{
      const ed=monaco.editor.getEditors()[0];
      return ed.getPosition().lineNumber===2 && ed.getPosition().column===ed.getModel().getLineContent(2).indexOf('units')+1;
    });
    await page.keyboard.press('Shift+F12');
    const parameter=page.locator('#editorReferenceResults .search-hit-item').filter({hasText:'读取 · Invoice.Price'});
    await parameter.waitFor();
    assert.equal(await parameter.getAttribute('data-line'),'3');
    assert.equal(await parameter.getAttribute('data-col'),String(expected));
    const savedInvoice=disk(), savedCheckout=fs.readFileSync(dir+'/src/Checkout.zan','utf8');
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setPosition({lineNumber:2,column:ed.getModel().getLineContent(2).indexOf('Price')+2});ed.focus();
    });
    await page.keyboard.press('Control+q');
    await page.locator('#commandQuery').fill('新增方法参数');await page.keyboard.press('Enter');
    await page.locator('#signatureName').fill('factor');await page.locator('#signatureValue').fill('2');
    await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelectorAll('#batchPreview details').length===3);
    assert.match(await page.locator('#batchPreview').innerText(),/Price\(3, 2\)/);
    await page.locator('#batchSubmit').click();
    const changed=n=>page.waitForFunction(n=>monaco.editor.getModels().filter(m=>/Price\((?:int units, int factor|units, 2|3, 2)\)/.test(m.getValue())).length===n,n);
    await changed(3);await page.keyboard.press('Control+z');await changed(0);
    assert.ok(await page.evaluate(()=>monaco.editor.getModels().some(m=>m.getValue().includes('receipts.Value.Price(3);'))));
    assert.equal(disk(),savedInvoice);assert.equal(fs.readFileSync(dir+'/src/Checkout.zan','utf8'),savedCheckout);
    console.log('PASS packaged Ctrl+Q signature command, two callers including unsaved generic receiver, group undo and no disk writes');
    assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),savedApp);
    await checkTreeRefresh(page,dir);
    assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),savedApp);
    await page.close();
    page=await browser.newPage({viewport:{width:1480,height:910}});
    page.setDefaultTimeout(17000);
    page.on('pageerror',e=>errors.push(e.stack || e.message));
    await checkTreeSwitch(page,url,dir);
    await checkBomSaves(page,dir);
    await checkListingRecovery(page,dir);
    assert.deepEqual(errors,[]);
    console.log('PASS desktop class view, inline previews, local parameter definition and references, generic parameter hints, indirect call resolution, tree counts, collapsed folder navigation, type dependencies, shortest impact path, unsaved edits, undo, project check, UTF-8 to UTF-16, filters, F8, live handoff, discard, save, recheck and toggle');
  } catch(err) {
    console.log('Focus',await page.evaluate(()=>({active:document.activeElement.id||document.activeElement.tagName,
      dialog:document.querySelector('dialog[open]')?.id,editor:window.monaco?.editor.getEditors()[0]?.hasTextFocus()})));
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree-failure.png'});
    console.log(await page.evaluate(()=>[document.getElementById('problemProjectState')?.title,document.getElementById('editorProblemsList')?.innerText,window.ZanEditor?.getActiveFile()?.path]),errors);
    throw err;
  } finally { await browser.close(); }
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});
