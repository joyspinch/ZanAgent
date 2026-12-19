// Only loaded by the isolated -Recovery WebView2 test.
(async()=>{
  const rpc=(method,p)=>zan.invoke(method,p), read=path=>rpc('wb_read_file',{path});
  const root=(await rpc('wb_workspace_info',{})).rootPath;
  if (!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/'))) return;
  const step=(await read('step.txt')).content;
  if (!['crash','reopen','verify'].includes(step)) return;
  const phase=content=>rpc('wb_write_file',{path:step+'.txt',content});
  const el=id=>document.getElementById(id), click=id=>el(id).click();
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async fn=>{for(let i=0;i<150;i++){if(await fn())return;await wait(50)}throw Error('timeout '+fn)};
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const recovery=(op,p)=>rpc('wb_editor_recovery',{op,expectedRoot:root,...p});
  const items=async()=> (await recovery('list')).items;
  const app='src/App.zan', other='src/Checkout.zan', missing='src/Invoice.zan';
  const draft='class Recovered { /* 积分 */ }', changed='class DontOverwrite {}', deleted='class Recreated {}';
  const bomPath='src/BomOnly.zan', original='class BomOnly { /* 原件 */ }\r\n', pending='class BomOnly { /* 未保存 */ }';
  const branch='src/RecoveryBranch.zan', continued='class BranchDraft {} // confirmed // continued';
  const peer='src/RecoveryPeer.zan', peerOriginal='class RecoveryPeer {}', peerEdit=peerOriginal+' // 同组输入';
  const sha=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
    n=>n.toString(16).padStart(2,'0')).join('');
  const exact=async(path,text,bom,receipt)=>{
    const file=await rpc('wb_read_file',{path,expectedRoot:root,withDigest:true});
    const digest=await sha(text), rawDigest=bom?await sha('\uFEFF'+text):digest;
    check(file.ok && file.content===text && [file,...(receipt?[receipt]:[])].every(r=>
      r.path===path && r.bom===bom && r.digest===digest && r.rawDigest===rawDigest),
      'group bytes '+JSON.stringify({path,bom,rawDigest,actual:file.rawDigest,receipt:receipt?.rawDigest}));
    return file;
  };
  const bomDisk=async marked=>{
    const disk=await rpc('wb_read_file',{path:bomPath,expectedRoot:root,withDigest:true});
    check(disk.ok && disk.content===original && disk.bom===marked && !!disk.rawDigest &&
      (disk.digest!==disk.rawDigest)===marked,'wrong BOM-only original');
    return disk;
  };
  const bomCopy=async(row,base)=>{
    check(row?.path===bomPath,'missing BOM recovery record');
    const doc=await recovery('get',{id:row.id,version:row.version});
    check(doc.ok && doc.version===row.version && doc.path===bomPath && doc.content===pending &&
      doc.base===base && doc.rawBase===base,'lost pending input or rebased the original byte version');
  };
  try {
    await until(()=>window.ZanEditor?.getActivePath()===app);
    click('btnModeEditor');
    const ed=monaco.editor.getEditors()[0];
    const edit=async(path,text)=>{await ZanEditor.openFile(path);ed.setValue(text)};
    check(!(await recovery('list',{expectedRoot:root+'/other'})).ok,'cross-project list');
    check(!(await recovery('put',{id:'0'.repeat(32),path:'../bad.zan',base:'a'.repeat(64),content:'bad'})).ok,'unsafe path');
    if(step==='crash'){
      await edit(app,'intermediate');
      ed.setValue(draft);
      await edit(other,changed);
      await edit(missing,deleted);
      await until(async()=> (await items()).length===3);
      check((await read(app)).content.includes('Pay(3)'),'draft saved into source');
      await edit(bomPath,pending);
      await until(async()=> (await items()).length===4);
      await bomCopy((await items()).find(row=>row.path===bomPath),(await bomDisk(false)).digest);
      await ZanEditor.openFile(app);
      await phase('ready');
      return;
    }
    if(step==='reopen'){
      await until(()=>el('editorRecovery').title.includes('1 份副本校验失败'));
      const copies=await items();
      check(copies.length===4,'damaged record hid valid drafts');
      const saved=copies.find(row=>row.path===app);
      const copy=await recovery('get',{id:saved.id,version:saved.version});
      const source=await rpc('wb_read_file',{path:app,expectedRoot:root,withDigest:true});
      check(copy.ok && copy.content===draft && source.ok && source.bom===false && !!source.rawDigest &&
        copy.base===source.digest && copy.rawBase===source.rawDigest && copy.base===copy.rawBase,
        'native restart lost the original text or byte version');
      check(!ZanEditor.hasDirtyFiles() && ed.getValue().includes('Pay(3)'),'automatic replacement');
      const selected=async(path,text)=>{
        click('editorRecovery');
        await until(()=>!el('recoveryList').hidden && el('recoveryList').options.length);
        const list=el('recoveryList');
        list.value=[...list.options].find(o=>o.text.startsWith(path+' ·')).value;
        list.dispatchEvent(new Event('change'));
        await until(()=>el('recoveryPreview').value===text && !el('recoveryRestore').disabled);
      };
      const restore=async()=>{
        click('recoveryRestore');
        await until(()=>!el('recoveryDialog').open);
      };
      const disk=await bomDisk(true), row=copies.find(item=>item.path===bomPath);
      await bomCopy(row,disk.digest);
      const confirm=window.confirm, invoke=zan.invoke, prompts=[], writes=[];
      try {
        zan.invoke=async(method,args)=>{
          const result=await invoke(method,args);
          if (method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save'))
            writes.push({method,args,result});
          return result;
        };
        await selected(bomPath,pending);
        window.confirm=msg=>{prompts.push(msg);return false;};
        click('recoveryRestore');
        await until(()=>el('recoveryNotice').textContent.includes('已取消'));
        check(prompts.length===1 && prompts[0].includes('变化') && el('recoveryDialog').open &&
          el('recoveryPreview').value===pending && ZanEditor.getActivePath()===app && !ZanEditor.hasDirtyFiles(),
          'cancelling BOM conflict replaced a buffer or lost the preview');
        await bomCopy(row,disk.digest);
        await bomDisk(true);
        window.confirm=msg=>{prompts.push(msg);return msg===prompts[0];};
        await restore();
        check(prompts.length===2 && !writes.length && ZanEditor.getActivePath()===bomPath && ed.hasTextFocus() &&
          ed.getValue()===pending && ZanEditor.isFileDirty(bomPath),'BOM recovery must only restore the editor');
        window.confirm=msg=>{prompts.push(msg);return false;};
        check(!await ZanEditor.saveAllFiles() && prompts.length===2,'save all silently accepted the new BOM');
        check(!await ZanEditor.saveActiveFile() && prompts.length===3 && prompts[2].includes('覆盖'),
          'single save did not ask before overwriting the changed original');
        check(writes.length===2 && writes.every(({method,args,result})=>method==='wb_lsp_save' &&
          args.path===bomPath && args.content===pending && !args.force && args.expectedRaw===disk.digest &&
          result?.ok===false && result.conflict && result.diskRawDigest===disk.rawDigest),'missing native BOM conflict');
        check(ZanEditor.isFileDirty(bomPath) && ed.getValue()===pending,'cancelled overwrite lost recovered input');
        await bomDisk(true);
        // Wait for the restored tab's own durable copy, including retirement of the crash copy.
        let adopted;
        await until(async()=>{
          const rows=(await items()).filter(item=>item.path===bomPath);
          if (rows.length!==1 || rows[0].id===row.id) return false;
          adopted=rows[0];return true;
        });
        await bomCopy(adopted,disk.digest);
        ZanEditor.closeTab(bomPath);
        await until(()=>el('tabCloseDialog').open);
        click('tabCloseDiscard');
        await until(async()=>!(await items()).some(item=>item.path===bomPath));
        const remaining=await items();
        check(remaining.length===3 && copies.filter(item=>item!==row).every(item=>
          remaining.some(r=>r.id===item.id && r.version===item.version)),'discard affected another crash copy');
        check(writes.length===2 && !ZanEditor.hasDirtyFiles(),'discard saved or retained the recovered input');
        await bomDisk(true);
        await ZanEditor.openFile(app);
      } finally {zan.invoke=invoke;window.confirm=confirm;}
      ed.setValue('class StillEditing {}');
      await selected(app,draft);click('recoveryRestore');
      await until(()=>el('recoveryNotice').textContent.includes('已有修改'));
      check(ed.getValue()==='class StillEditing {}','overwrote live input');
      click('recoveryClose');
      ZanEditor.closeTab(app);click('tabCloseDiscard');
      await selected(app,draft);await restore();
      check(ed.getValue()===draft && ed.hasTextFocus() && ZanEditor.isFileDirty(app) && (await read(app)).content.includes('Pay(3)'),'recover buffer only');
      ed.trigger('keyboard','undo');
      check(ed.getValue().includes('Pay(3)') && !ZanEditor.isFileDirty(app),'undo restored draft');
      ed.trigger('keyboard','redo');
      check(ed.getValue()===draft && ZanEditor.isFileDirty(app),'redo restored draft');
      check(await ZanEditor.saveActiveFile(),'save recovered');
      const versioned=path=>rpc('wb_read_file',{path,expectedRoot:root,withDigest:true});
      const seedConflict=async(path,content,base,rawBase)=>{
        const put=await recovery('put',{id:crypto.randomUUID().replaceAll('-',''),path,content,base,rawBase,expectedVersion:''});
        check(put.ok && put.version,'failed to prepare independent recovery control '+path);
        await selected(path,content);
        const questions=[];
        window.confirm=msg=>{questions.push(msg);return msg.includes('仅恢复到编辑器');};
        try {await restore();} finally {window.confirm=confirm;}
        check(questions.length===1 && questions[0].includes('变化') && ed.getValue()===content &&
          ZanEditor.getActivePath()===path && ZanEditor.isFileDirty(path),'expected conflicting restore '+path);
      };
      const undoRestore=async(path,before)=>{
        check(ZanEditor.getActivePath()===path && before.ok && before.rawDigest,'missing disk version '+path);
        ed.trigger('keyboard','undo');
        await until(()=>ed.getValue()===before.content && !ZanEditor.isFileDirty(path));
        check((await versioned(path)).rawDigest===before.rawDigest,'undo changed disk '+path);
      };
      // Fork the undo stack with a real new edit. Keeping every conflict forever
      // would make the redo checks pass but break this legitimate save.
      const fresh='class FreshBranch {}';
      const create=await rpc('wb_write_file',{path:branch,expectedRoot:root,expectedRaw:'missing',content:'class CurrentBranch {}'});
      check(create.ok && create.rawDigest!==copy.rawBase,'branch setup');
      await seedConflict(branch,draft,copy.base,copy.rawBase);
      await undoRestore(branch,await versioned(branch));
      ed.pushUndoStop();
      ed.executeEdits('recovery-branch',[{range:ed.getModel().getFullModelRange(),text:fresh}]);
      ed.pushUndoStop();
      const unexpected=[];
      window.confirm=msg=>{unexpected.push(msg);return false;};
      try {
        check(ed.getValue()===fresh && ZanEditor.isFileDirty(branch) && !ed.getModel().canRedo() &&
          await ZanEditor.saveActiveFile() && !unexpected.length && !ZanEditor.isFileDirty(branch) &&
          (await versioned(branch)).content===fresh,'fresh edit after undo falsely conflicted');
      } finally {window.confirm=confirm;}
      ZanEditor.closeTab(branch);
      await until(async()=>!(await items()).some(item=>item.path===branch));

      const redoConflict=async(path,text,base,rawBase)=>{
        const before=await versioned(path);
        check(before.rawDigest!==rawBase && ed.getValue()===text && ZanEditor.isFileDirty(path),'missing conflict '+path);
        await undoRestore(path,before);
        ed.trigger('keyboard','redo');
        await until(()=>ed.getValue()===text && ZanEditor.isFileDirty(path));
        const calls=[], questions=[];
        window.confirm=msg=>{questions.push(msg);return false;};
        zan.invoke=async(method,args)=>{
          const result=await invoke(method,args);
          if (method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save'))
            calls.push({method,args,result});
          return result;
        };
        try {
          for (const mode of ['all','single']) {
            const saved=mode==='all'?await ZanEditor.saveAllFiles():await ZanEditor.saveActiveFile();
            const after=await versioned(path), {method,args,result}=calls[0] || {};
            const intact=after.ok && after.content===before.content && after.rawDigest===before.rawDigest;
            const retained=ed.getValue()===text && ZanEditor.isFileDirty(path);
            check(!saved && intact && retained && calls.length===1 && method==='wb_lsp_save' &&
              args.path===path && args.content===text && !args.force && args.expectedDigest===base &&
              args.expectedRaw===rawBase && result?.ok===false && result.conflict &&
              result.diskRawDigest===before.rawDigest && (mode==='all'?questions.length===0:
                questions.length===1 && questions[0].includes('覆盖')),
              'redo conflict '+JSON.stringify({path,mode,freshBranchPassed:true,saved,intact,retained,
                prompts:questions.length,writes:calls.length,method,force:args?.force,conflict:result?.conflict,
                oldRaw:rawBase,expectedRaw:args?.expectedRaw,diskBefore:before.rawDigest,diskAfter:after.rawDigest}));
            calls.length=0;
          }
        } finally {zan.invoke=invoke;window.confirm=confirm;}
      };
      const checkout=copies.find(item=>item.path===other);
      const old=await recovery('get',{id:checkout.id,version:checkout.version});
      check(old.ok && old.rawBase && old.content===changed,'missing original Checkout draft');
      await selected(other,changed);
      window.confirm=()=>false;
      click('recoveryRestore');await until(()=>el('recoveryNotice').textContent.includes('已取消'));
      window.confirm=()=>true;
      await restore();
      check(ed.getValue()===changed && !await ZanEditor.saveAllFiles(),'conflicting batch');
      window.confirm=()=>false;
      check(!await ZanEditor.saveActiveFile() && (await read(other)).content==='class External {}','stale overwrite');
      await redoConflict(other,changed,old.base,old.rawBase);
      ZanEditor.closeTab(other);click('tabCloseDiscard');
      // The first BOM case above independently verifies explicit discard.
      // Use a new id so its original cleanup assertions remain unchanged.
      await seedConflict(bomPath,pending,disk.digest,disk.digest);
      await redoConflict(bomPath,pending,disk.digest,disk.digest);
      await bomDisk(true);
      ZanEditor.closeTab(bomPath);click('tabCloseDiscard');
      await selected(missing,deleted);
      window.confirm=()=>true;
      await restore();
      check(ed.getValue()===deleted && !(await read(missing)).ok,'automatic recreation');
      window.confirm=msg=>msg.includes('重新创建');
      check(await ZanEditor.saveActiveFile(),'explicit recreation');
      await until(async()=>!(await items()).length);

      // Reuse the control file's two real disk versions. A fork above the
      // restore must keep the conflict, unlike the fork below it tested earlier.
      const current=await versioned(branch), restored='class BranchDraft {}';
      check(current.ok && current.content===fresh && current.rawDigest!==create.rawDigest,'branch disk baseline');
      await seedConflict(branch,restored,create.digest,create.rawDigest);
      const model=ed.getModel(), firstEdit=restored+' // first', secondEdit=firstEdit+' // second';
      const approved=restored+' // confirmed';
      const assertBranch=(text,dirty,label)=>check(ZanEditor.getActivePath()===branch && ed.getModel()===model &&
        ed.getValue()===text && ZanEditor.isFileDirty(branch)===dirty,label);
      const replaceBranch=text=>{
        ed.pushUndoStop();
        ed.executeEdits('recovery-history',[{range:model.getFullModelRange(),text}]);
        ed.pushUndoStop();
        check(ed.getValue()===text,'branch replacement');
      };
      const change=text=>{
        replaceBranch(text);
        assertBranch(text,true,'branch edit');
        check(!model.canRedo(),'fork retained redo history');
      };
      const history=async(action,text,dirty=true)=>{
        ed.trigger('keyboard',action);
        await until(()=>ed.getValue()===text);
        assertBranch(text,dirty,'branch '+action);
      };
      const backup=async(text,baseline)=>{
        await until(async()=>{
          const rows=(await items()).filter(item=>item.path===branch);
          if (rows.length!==1) return false;
          const {id,version}=rows[0], doc=await recovery('get',{id,version});
          if (!doc.ok || doc.version!==version || doc.content!==text) return false;
          check(doc.path===branch && doc.base===baseline.digest && doc.rawBase===baseline.rawDigest,
            'branch backup used wrong disk version');
          return true;
        });
      };
      // Matching the disk by editing is not an undo of the restore.
      replaceBranch(current.content);
      check(await ZanEditor.saveActiveFile() && (await versioned(branch)).rawDigest===current.rawDigest,'saving matching disk text failed or changed bytes');
      replaceBranch('class TemporaryBranch {}');
      ed.trigger('keyboard','undo');
      await until(()=>ed.getValue()===current.content);
      await history('undo',restored);
      check(!await ZanEditor.saveAllFiles() && (await versioned(branch)).rawDigest===current.rawDigest,
        'undo through manually matched disk text lost the recovery conflict');
      assertBranch(restored,true,'save all lost the recovered branch');
      change(firstEdit);change(secondEdit);
      await history('undo',firstEdit);
      await history('undo',restored);
      await undoRestore(branch,current);
      await history('redo',restored);
      await history('redo',firstEdit);
      await history('redo',secondEdit);
      const calls=[], questions=[];
      let allow=false;
      window.confirm=msg=>{questions.push(msg);return allow && msg.includes('覆盖') && msg.includes('RecoveryBranch.zan');};
      zan.invoke=async(method,args)=>{
        const result=await invoke(method,args);
        if (method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save'))
          calls.push({method,args,result});
        return result;
      };
      const request=(index,text,baseline,force,ok)=>{
        const {method,args,result}=calls[index] || {};
        check(method==='wb_lsp_save' && args.path===branch && args.content===text && args.force===force &&
          args.expectedDigest===baseline.digest && args.expectedRaw===baseline.rawDigest && result?.ok===ok &&
          (ok || (result.conflict && result.diskRawDigest===current.rawDigest)),'branch save request '+index);
      };
      try {
        check(!await ZanEditor.saveAllFiles() && calls.length===1 && !questions.length &&
          (await versioned(branch)).rawDigest===current.rawDigest,'multi-step redo overwrote disk');
        request(0,secondEdit,create,false,false);
        await history('undo',firstEdit);
        change(approved);
        check(!await ZanEditor.saveActiveFile() && calls.length===2 && questions.length===1 &&
          questions[0].includes('覆盖') && (await versioned(branch)).rawDigest===current.rawDigest,
          'fork from recovered edit bypassed cancellation');
        request(1,approved,create,false,false);
        assertBranch(approved,true,'cancel lost branch');
        await backup(approved,create);
        allow=true;
        check(await ZanEditor.saveActiveFile() && questions.length===2 && calls.length===4,'confirmed branch save');
        allow=false;
        request(2,approved,create,false,false);
        request(3,approved,current,true,true);
        const saved=await versioned(branch);
        check(saved.ok && saved.content===approved && saved.rawDigest===calls[3].result.rawDigest,'confirmed bytes');
        assertBranch(approved,false,'confirmed branch still dirty');
        // Crossing previously conflicted edits after acceptance must not revive
        // the old baseline or cause a second overwrite confirmation.
        await history('undo',firstEdit);
        await history('undo',restored);
        await history('redo',firstEdit);
        await history('redo',approved,false);
        change(continued);
        await backup(continued,saved);
        check(await ZanEditor.saveActiveFile() && questions.length===2 && calls.length===5,
          'edit after confirmed save prompted or retried');
        request(4,continued,saved,false,true);
        const last=await versioned(branch);
        check(last.ok && last.content===continued && last.rawDigest===calls[4].result.rawDigest,'continued bytes');
        assertBranch(continued,false,'continued edit still dirty');
      } finally {zan.invoke=invoke;window.confirm=confirm;}
      ZanEditor.closeTab(branch);
      await until(async()=>!(await items()).length);
      // Exercise a real multi-file transaction, not save-all's one-tab fallback.
      const created=await rpc('wb_write_file',{path:peer,expectedRoot:root,expectedRaw:'missing',content:peerOriginal});
      check(created.ok,'create recovery peer');
      const plain=await exact(peer,peerOriginal,false,created);
      await ZanEditor.openFile(peer);
      const normal=ed.getModel();
      const replace=text=>{
        ed.pushUndoStop();
        check(ed.executeEdits('recovery-group',[{range:ed.getModel().getFullModelRange(),text}]),'group edit');
        ed.pushUndoStop();
      };
      replace(peerEdit);
      await seedConflict(bomPath,pending,disk.digest,disk.digest);
      const conflicted=ed.getModel();
      await undoRestore(bomPath,disk);
      ed.trigger('keyboard','redo');
      await until(()=>ed.getValue()===pending && ZanEditor.isFileDirty(bomPath));
      await ZanEditor.openFile(peer);
      ed.setSelection(new monaco.Selection(1,15,1,7));
      const selection=ed.getSelection().toString();
      const group=[peer,bomPath], rows=()=>[...document.querySelectorAll('#editorTabsBar .editor-tab')];
      const marker=path=>rows().find(t=>t.dataset.path===path)?.querySelector('.editor-tab-dirty')?.title;
      const copiesOf=async expected=>{
        await until(async()=>{
          const list=await items();
          if (list.length!==expected.length) return false;
          for (const [path,content,base,raw] of expected) {
            const row=list.find(r=>r.path===path);
            if (!row) return false;
            const doc=await recovery('get',{id:row.id,version:row.version});
            if (!doc.ok || doc.version!==row.version || doc.content!==content) return false;
            check(doc.path===path && doc.base===base && doc.rawBase===raw,'wrong group copy baseline '+path);
          }
          return true;
        });
      };
      const peerCopy=[peer,peerEdit,plain.digest,plain.rawDigest], conflictCopy=[bomPath,pending,disk.digest,disk.digest];
      const kept=async stage=>{
        check(ed.getModel()===normal && ZanEditor.getActivePath()===peer && ed.getSelection().toString()===selection &&
          normal.getValue()===peerEdit && conflicted.getValue()===pending &&
          group.every(path=>ZanEditor.isFileDirty(path) && marker(path)),stage+' lost input, selection or dirty flag');
        await exact(peer,peerOriginal,false);
        await exact(bomPath,original,true);
        await copiesOf([peerCopy,conflictCopy]);
      };
      const closeAll=()=>{
        rows().find(t=>t.classList.contains('active')).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
        const all=el('tabMenu').querySelector('[data-action="all"]');
        check(!el('tabMenu').hidden && all && !all.disabled,'missing close all');
        all.click();
        const listed=[...el('tabCloseList').children].map(li=>li.textContent);
        check(el('tabCloseDialog').open && listed.length===2 && group.every(p=>listed.includes(p)) &&
          document.activeElement===el('tabCloseCancel'),'wrong close targets '+listed);
      };
      const batchCalls=[], confirmations=[];
      const batch=(index,expected,success)=>{
        const {method,args,result}=batchCalls[index] || {};
        check(batchCalls.length===index+1 && method==='wb_lsp_save_batch' && args.editor===true &&
          args.expectedRoot===root && args.files.length===2 && expected.every(([path,content,base,raw])=>
            args.files.some(f=>f.path===path && f.content===content && f.expectedDigest===base && f.expectedRaw===raw && !f.force)) &&
          result?.ok===success && (success?result.items?.length===2:result.conflict && result.path===bomPath &&
            result.diskRawDigest===disk.rawDigest && result.diskDigest===disk.digest && result.diskBom===true),
          'group request '+JSON.stringify({index,method,writes:batchCalls.length,files:args?.files?.map(
            ({path,expectedRaw})=>({path,expectedRaw})),result}));
        return result;
      };
      await kept('initial');
      let approve=false;
      window.confirm=msg=>{confirmations.push(msg);return approve && msg.includes('覆盖') && msg.includes('BomOnly.zan');};
      zan.invoke=async(method,args)=>{
        const result=await invoke(method,args);
        if (method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save'))
          batchCalls.push({method,args,result});
        return result;
      };
      try {
        check(!await ZanEditor.saveAllFiles(),'group overwrote BOM conflict');
        batch(0,[peerCopy,conflictCopy],false);
        await kept('save all');
        closeAll();click('tabCloseCancel');
        check(!el('tabCloseDialog').open && batchCalls.length===1,'close cancel wrote');
        await kept('cancel');
        closeAll();click('tabCloseSave');
        await until(()=>!el('tabCloseDialog').open || !el('tabCloseCancel').disabled);
        batch(1,[peerCopy,conflictCopy],false);
        check(el('tabCloseDialog').open && el('tabCloseHint').classList.contains('invalid') &&
          document.activeElement===el('tabCloseCancel') && !confirmations.length,'close failed to retain group');
        click('tabCloseCancel');
        await kept('save and close');
        ed.trigger('keyboard','undo');
        await until(()=>normal.getValue()===peerOriginal);
        const unchanged=await exact(peer,peerOriginal,false);
        check(!ZanEditor.isFileDirty(peer) && !marker(peer),'group peer undo '+JSON.stringify({
          batches:batchCalls.map(c=>({method:c.method,conflict:c.result.conflict,path:c.result.path})),
          path:peer,modelMatchesDisk:normal.getValue()===unchanged.content,rawBefore:plain.rawDigest,rawAfter:unchanged.rawDigest,
          dirty:ZanEditor.isFileDirty(peer),marker:marker(peer),conflictDirty:ZanEditor.isFileDirty(bomPath)}));
        await copiesOf([conflictCopy]);
        ed.trigger('keyboard','redo');
        await until(()=>normal.getValue()===peerEdit && ZanEditor.isFileDirty(peer));
        await copiesOf([peerCopy,conflictCopy]);
        await ZanEditor.openFile(bomPath);
        check(!await ZanEditor.saveActiveFile() && confirmations.length===1 && batchCalls.length===3 &&
          conflicted.getValue()===pending && ZanEditor.isFileDirty(bomPath),'group overwrite cancel');
        await exact(bomPath,original,true);
        approve=true;
        check(await ZanEditor.saveActiveFile() && confirmations.length===2 && batchCalls.length===5,'group overwrite consent');
        approve=false;
        for (const i of [2,3,4]) {
          const {method,args,result}=batchCalls[i];
          check(method==='wb_lsp_save' && args.path===bomPath && args.content===pending && args.force===(i===4) &&
            args.expectedDigest===disk.digest && args.expectedRaw===(i===4?disk.rawDigest:disk.digest) &&
            (i===4?result.ok:!result.ok && result.conflict && result.diskRawDigest===disk.rawDigest),'group single '+i);
        }
        const accepted=await exact(bomPath,pending,true,batchCalls[4].result);
        await exact(peer,peerOriginal,false);
        await copiesOf([peerCopy]);
        // Return the original marked bytes through a new edit and successful group close.
        replace(original);
        const finalCopy=[bomPath,original,accepted.digest,accepted.rawDigest];
        await copiesOf([peerCopy,finalCopy]);
        closeAll();click('tabCloseSave');
        await until(()=>!el('tabCloseDialog').open || !el('tabCloseCancel').disabled);
        const done=batch(5,[peerCopy,finalCopy],true);
        check(!el('tabCloseDialog').open && !rows().length && !ZanEditor.hasDirtyFiles() &&
          confirmations.length===2 && normal.isDisposed() && conflicted.isDisposed(),'group close incomplete');
        for (const [path,text,bom] of [[peer,peerEdit,false],[bomPath,original,true]]) {
          const receipt=done.items.find(r=>r.path===path);
          check(receipt,'missing group receipt '+path);
          await exact(path,text,bom,receipt);
        }
        await copiesOf([]);
      } finally {zan.invoke=invoke;window.confirm=confirm;}
      await edit(app,'class DiscardOnExit {}');
      await until(async()=> (await items()).length===1);
      await phase('ready');
      click('btnClose');await until(()=>el('tabCloseDialog').open);click('tabCloseDiscard');
      return;
    }
    check(!(await items()).length && !ZanEditor.hasDirtyFiles(),'stale recovery after discard');
    await exact(peer,peerEdit,false);
    check((await read(branch)).content===continued,'continued edit missing on second restart');
    await bomDisk(true);
    check(await ZanEditor.openFile(bomPath) && ed.getValue()===original && !ZanEditor.isFileDirty(bomPath),
      'discarded BOM draft reappeared on second restart');
    ZanEditor.closeTab(bomPath);
    await ZanEditor.openFile(app);
    const details={id:'1'.repeat(32),path:app,base:'a'.repeat(64)};
    const first=await recovery('put',{...details,content:'first'});
    const second=await recovery('put',{...details,content:'second'});
    check(first.ok && second.ok && first.version!==second.version,'overwrite same slot');
    check(!(await recovery('drop',{...details,version:first.version})).ok,'deleted another revision');
    check(!(await recovery('put',{...details,content:'字'.repeat(360000)})).ok,'oversize draft admitted');
    const legacy=await recovery('get',{...details,version:second.version});
    check(legacy.content==='second','lost previous good copy');
    check(legacy.base===details.base && legacy.rawBase===undefined,'legacy draft invented a byte version');
    for(let i=2;i<=32;i++) {
      const result=await recovery('put',{...details,id:String(i).padStart(32,'0'),content:'bounded'});
      check(result.ok,'unexpected quota '+i);
    }
    check(!(await recovery('put',{...details,id:'a'.repeat(32),content:'excess'})).ok,'unbounded draft count');
    const rows=await items();
    check(rows.length===32,'recovery count');
    for(const row of rows) check((await recovery('drop',row)).ok,'cleanup');
    ed.setValue('class DisableBackup {}');
    await until(()=>el('editorRecovery').textContent==='草稿待备份');
    click('editorRecovery');await until(()=>!el('recoveryEnabled').disabled);
    click('recoveryEnabled');await until(()=>!el('recoveryEnabled').disabled);
    click('recoveryClose');await wait(1000);
    check((await recovery('list')).disabled && !(await items()).length,'opt-out ignored');
    click('editorRecovery');await until(()=>!el('recoveryEnabled').disabled);
    click('recoveryEnabled');await until(()=>!el('recoveryEnabled').disabled);
    click('recoveryClose');
    await until(async()=> (await items()).length===1);
    ed.setValue(draft);
    await until(async()=> !(await items()).length);
    check(!ZanEditor.hasDirtyFiles(),'return to disk text left dirty state');
    const invoke=zan.invoke;
    let release;
    zan.invoke=async(method,p)=>{
      const result=await invoke(method,p);
      if(method==='wb_editor_recovery' && p.op==='put'){
        await new Promise(resolve=>release=resolve);
        throw Error('simulated dropped recovery acknowledgement');
      }
      return result;
    };
    ed.setValue('class LateCopy {}');
    await until(()=>release);
    ZanEditor.closeTab(app);click('tabCloseDiscard');
    zan.invoke=invoke;release();
    await until(async()=> !(await items()).length);
    let answer, continueBackup;
    window.confirm=msg=>{answer=msg;return false;};
    zan.invoke=async(method,p)=>{
      if(method==='wb_editor_recovery' && p.op==='put') await new Promise(resolve=>continueBackup=resolve);
      return invoke(method,p);
    };
    await edit(app,'class HoldExit {}');
    await until(()=>continueBackup);
    click('btnClose');await until(()=>el('tabCloseDialog').open);click('tabCloseDiscard');
    await until(()=>answer && !el('tabCloseDialog').open);
    check(answer.includes('超时') && ed.getValue()==='class HoldExit {}' && ZanEditor.hasDirtyFiles(),'hung cleanup lost buffer');
    zan.invoke=invoke;continueBackup();
    await until(()=>el('editorRecovery').textContent==='草稿已备份');
    ed.setValue(draft);
    await until(async()=> !(await items()).length);

    // Make an interior U+FEFF the first character by deleting its prefix.
    // Loading a whole string can instead let Monaco consume it as a BOM.
    const insert=(range,text)=>check(ed.executeEdits('recovery-rejection',[{range,text}]),'rejection edit');
    check(ZanEditor.getActivePath()===app && ed.getValue()===draft && !ZanEditor.hasDirtyFiles(),'rejection setup');
    const invalid=ed.getModel(), invalidText='\uFEFF'+draft, peerText=peerEdit+' // retry';
    ed.pushUndoStop();
    insert(new monaco.Range(1,1,1,1),'x\uFEFF');
    insert(new monaco.Range(1,1,1,2),'');
    ed.pushUndoStop();
    check(invalid.getValue()===invalidText && ZanEditor.isFileDirty(app),'Monaco lost leading U+FEFF');
    await ZanEditor.openFile(peer);
    check(ZanEditor.getActivePath()===peer && ed.getValue()===peerEdit,'rejection peer setup');
    ed.pushUndoStop();
    insert(ed.getModel().getFullModelRange(),peerText);
    ed.pushUndoStop();
    const writes=[];
    zan.invoke=async(method,args)=>{
      const result=await invoke(method,args);
      if (method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save'))
        writes.push({method,args,result});
      return result;
    };
    try {
      check(!await ZanEditor.saveAllFiles(),'accepted leading U+FEFF');
      const {method,args,result}=writes[0] || {};
      check(writes.length===1 && method==='wb_lsp_save_batch' && args.expectedRoot===root && args.editor===true &&
        args.files.length===2 && args.files.some(f=>f.path===app && f.content===invalidText) &&
        args.files.some(f=>f.path===peer && f.content===peerText) && result?.ok===false && !result.conflict &&
        result.error?.includes('U+FEFF'),'missing native encoding rejection '+JSON.stringify({method,result}));
      check(ed.getValue()===peerText && invalid.getValue()===invalidText &&
        ZanEditor.isFileDirty(app) && ZanEditor.isFileDirty(peer),'rejection lost input');
      ed.trigger('keyboard','undo');
      const clean=ed.getValue()===peerEdit && !ZanEditor.isFileDirty(peer);
      await exact(app,draft,false);
      await exact(peer,peerEdit,false);
      const plan=await rpc('wb_lsp_save_batch',{op:'inspect',expectedRoot:root});
      check(plan.ok && plan.pending===false && writes.length===1,'encoding rejection left a journal or replayed a write');
      check(clean && ZanEditor.isFileDirty(app) && invalid.getValue()===invalidText,
        'encoding rejection peer undo '+JSON.stringify({result,peerRestored:ed.getValue()===peerEdit,clean}));
      check(result.saveRejected===true,'missing definitive save rejection');
      await ZanEditor.openFile(app);
      ed.trigger('keyboard','undo');
      check(ed.getValue()===draft && !ZanEditor.hasDirtyFiles(),'encoding rejection undo left dirty tabs');
      await until(async()=> !(await items()).length);
    } finally {zan.invoke=invoke;}
    await phase('ready');click('btnClose');
  } catch(e) {
    await phase('FAIL '+step+' '+e.message+' '+el('editorRecovery')?.title+' '+el('recoveryNotice')?.textContent);
  }
})();
