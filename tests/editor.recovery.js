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
      await phase('ready');
      return;
    }
    if(step==='reopen'){
      await until(()=>el('editorRecovery').title.includes('1 份副本校验失败'));
      check((await items()).length===3,'damaged record hid valid drafts');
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
      await selected(other,changed);
      window.confirm=()=>false;
      click('recoveryRestore');await until(()=>el('recoveryNotice').textContent.includes('已取消'));
      window.confirm=()=>true;
      await restore();
      check(ed.getValue()===changed && !await ZanEditor.saveAllFiles(),'conflicting batch');
      window.confirm=()=>false;
      check(!await ZanEditor.saveActiveFile() && (await read(other)).content==='class External {}','stale overwrite');
      ZanEditor.closeTab(other);click('tabCloseDiscard');
      await selected(missing,deleted);
      window.confirm=()=>true;
      await restore();
      check(ed.getValue()===deleted && !(await read(missing)).ok,'automatic recreation');
      window.confirm=msg=>msg.includes('重新创建');
      check(await ZanEditor.saveActiveFile(),'explicit recreation');
      await until(async()=>!(await items()).length);
      await edit(app,'class DiscardOnExit {}');
      await until(async()=> (await items()).length===1);
      await phase('ready');
      click('btnClose');await until(()=>el('tabCloseDialog').open);click('tabCloseDiscard');
      return;
    }
    check(!(await items()).length && !ZanEditor.hasDirtyFiles(),'stale recovery after discard');
    const details={id:'1'.repeat(32),path:app,base:'a'.repeat(64)};
    const first=await recovery('put',{...details,content:'first'});
    const second=await recovery('put',{...details,content:'second'});
    check(first.ok && second.ok && first.version!==second.version,'overwrite same slot');
    check(!(await recovery('drop',{...details,version:first.version})).ok,'deleted another revision');
    check(!(await recovery('put',{...details,content:'字'.repeat(360000)})).ok,'oversize draft admitted');
    check((await recovery('get',{...details,version:second.version})).content==='second','lost previous good copy');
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
    await phase('ready');click('btnClose');
  } catch(e) {
    await phase('FAIL '+step+' '+e.message+' '+el('editorRecovery')?.title+' '+el('recoveryNotice')?.textContent);
  }
})();
