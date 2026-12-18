// Executed only in the isolated -SaveBatch WebView2 fixture.
(async()=>{
  const rpc=(method,params)=>zan.invoke(method,params);
  const root=(await rpc('wb_workspace_info',{})).rootPath;
  const fixture=root.replaceAll('\\','/').match(/^(.*\/zan-project-check-[a-f\d]{32})\/(editor|peer|LegacyEditor|probe|commit)$/i);
  if (!fixture) return;
  const read=path=>rpc('wb_read_file',{path,withDigest:true,expectedRoot:root});
  const write=(path,content)=>rpc('wb_write_file',{path,content,expectedRoot:root});
  const send=(op,args={})=>rpc('wb_lsp_save_batch',{op,expectedRoot:root,...args});
  const check=(ok,message)=>{if (!ok) throw Error(message)};
  const until=async test=>{for(let i=0;i<250;i++){if(await test())return;await new Promise(r=>setTimeout(r,30));}throw Error('timeout '+test)};
  // A damaged or foreign record can block workspace I/O, including phase.txt.
  // Signal from the isolated local profile until PowerShell restores valid bytes.
  const signal=(op,args)=>rpc('wb_editor_recovery',{op,expectedRoot:root,id:'b'.repeat(32),...args});
  const phase=async content=>{
    if (content!=='rejected' && !(fixture[2]==='peer' && content==='done') && (await write('phase.txt',content)).ok) return;
    const result=await signal('put',{path:'FixtureSignal.zan',base:'0'.repeat(64),content});
    check(result.ok,'profile signal failed');
    return result.version;
  };
  const checkpoint=async(name,blockedBy)=>{
    const version=await phase(name);
    if (blockedBy) await until(async()=>(await send('inspect')).error?.includes(blockedBy));
    else await until(async()=>(await read('ready.txt')).content===name);
    if (version) check((await signal('drop',{version})).ok,'profile signal cleanup');
  };
  const first='src/A.txt', second='src/B.txt';
  const restore='处理未完成的保存 · 还原整组文件', keep='保留磁盘版本并清除保存记录';
  const selectRecovery=(command,search=command)=>{
    document.getElementById('ideLauncher').click();
    const query=document.getElementById('commandQuery');
    query.value=search;
    query.dispatchEvent(new Event('input'));
    const row=[...document.querySelectorAll('#commandResults [role=option]')].find(r=>r.textContent.includes(command));
    check(row,'command missing '+command);
    row.click();
  };
  const promptRecovery=async(command,accept)=>{
    const confirm=window.confirm;
    let prompted='',valid=false;
    try {
      window.confirm=message=>{
        prompted=message;
        valid=message.includes('编辑器关联保存中断') && message.includes(first) && message.includes('181') && (command===keep ?
          /保留.*磁盘.*(删除|清除).*备份/.test(message) && message.includes('外部修改') &&
          /src\/Created0\.txt.*已(写入|创建)/.test(message) : message.includes('整组文件还原'));
        return valid && accept;
      };
      selectRecovery(command);
      await until(()=>prompted);
      check(valid,'wrong recovery preview '+prompted);
    } finally {window.confirm=confirm}
  };
  const pending=async()=>{
    const list=await rpc('wb_list_files',{});
    check(list.ok && list.rootPath===root && list.saveBatch,'missing batch support');
    return list.pendingSave;
  };
  const rejected=async(ops,args,reason)=>{
    for (const op of ops) {
      const reply=await send(op,args);
      check(reply.ok===false && reply.error?.includes(reason) && !reply.items && !reply.resolved,
        op+' expected '+reason+' '+JSON.stringify(reply).slice(0,180));
    }
  };
  // UI coverage with a synthetic local journal. The worker tests own actual Agent interruptions.
  const verifyAgentPreview=async kind=>{
    const plan=await send('inspect');
    const [deleted,created]=plan.items??[];
    check(plan.ok && plan.pending && plan.kind===kind && plan.version && plan.conflict===false &&
      plan.items.length===2 && deleted.path===first && deleted.deleted===true && deleted.state==='saved' &&
      created.path==='src/Created0.txt' && created.created===true && created.state==='saved',
      'wrong simulated '+kind+' plan '+JSON.stringify(plan).slice(0,350));
    const search=kind==='probe'?'验证暂存':'正式提交';
    const title=kind==='probe'?'Agent 临时验证暂存':'Agent 正式提交';
    const risk=kind==='probe'?/仅供验证的临时内容.*保留.*留在工程/:/正式提交.*一部分.*保留.*版本不一致/;
    const checkSummary=text=>{
      check(text.includes(title+'中断') && text.includes(root) && risk.test(text) &&
        /已删除 1 个文件.*还原将恢复原件.*保留将维持删除/.test(text) &&
        /删除\s+src\/A\.txt\s+已删除.*还原将恢复原文件/.test(text) &&
        /新增\s+src\/Created0\.txt\s+已(创建|写入).*还原将删除新文件/.test(text),
        'wrong '+kind+' summary '+text);
    };
    const ed=monaco.editor.getEditors()[0], draft=`// ${kind} 保留当前输入`;
    ed.setValue(draft);
    const preview='预览未完成的保存 · 查看文件清单';
    const output=document.getElementById('editorRunOutput');
    const confirm=window.confirm, invoke=zan.invoke, prompts=[], writes=[];
    window.confirm=message=>{prompts.push(message);return false};
    zan.invoke=(method,args)=>{
      if (method==='wb_lsp_save_batch' && args.op!=='inspect') writes.push(args.op);
      return invoke(method,args);
    };
    try {
      for (const command of [preview,restore,keep]) {
        const start=output.childElementCount, count=prompts.length;
        selectRecovery(command,search);
        if (command===preview) {
          await until(()=>output.childElementCount>start && document.querySelector('.editor-drawer-tab.active[data-dtab="output"]'));
          check(output.getClientRects().length && prompts.length===count,'preview hidden or prompted');
          checkSummary([...output.children].slice(start).find(row=>row.textContent.includes(first))?.textContent??'');
        } else {
          await until(()=>prompts.length>count);
          const message=prompts[count];
          checkSummary(message);
          check(prompts.length===count+1 && (command===restore ? message.includes('整组文件还原') :
            /保留当前磁盘版本.*清除.*备份.*无法.*还原/.test(message)),'wrong cancellation prompt '+message);
        }
        const current=await send('inspect');
        check(current.pending && current.version===plan.version && await pending()===true && !writes.length &&
          ZanEditor.getActivePath()==='src/App.zan' && ZanEditor.isFileDirty('src/App.zan') && ed.getValue()===draft,
          command+' changed journal or input, writes='+writes);
      }
    } finally {
      window.confirm=confirm;
      zan.invoke=invoke;
    }
    document.getElementById('btnClose').click();
    await until(()=>document.getElementById('tabCloseDialog').open);
    await phase('done');
    document.getElementById('tabCloseDiscard').click();
  };
  try {
    const step=(await read('step.txt')).content;
    const project={crash:'editor',reopen:'editor',keep:'editor',legacy:'LegacyEditor',peer:'peer',probe:'probe',commit:'commit'};
    check(fixture[2]===project[step],'wrong project for '+step);
    await until(()=>window.ZanEditor?.getActivePath() && (step==='keep' || ZanEditor.getActivePath()==='src/App.zan'));
    if (step==='probe' || step==='commit') return await verifyAgentPreview(step);
    if (step==='peer') {
      const ops=['inspect','restore','keep'];
      check((await send('inspect')).pending===false && await pending()===false,'foreign pending flag');
      await rejected(ops,{expectedRoot:fixture[1]+'/editor'},'工程已切换');
      const file={path:first,content:'peer saved',expectedDigest:(await read(first)).digest};
      check((await send('save',{files:[file]})).ok && (await read(first)).content===file.content,'peer blocked');
      await checkpoint('peer-saved','保存记录与工程不符');
      // The other project's intact journal is now also in this project's slot.
      check(await pending()===true,'foreign copy not installed');
      await rejected(ops,{},'保存记录与工程不符');
      check(await pending()===true,'foreign copy disappeared');
      await phase('done');
      document.getElementById('btnClose').click();
      return;
    }
    if (step==='crash') {
      const a=await read(first), b=await read(second);
      const files=[{path:first,content:'新文本',expectedDigest:a.digest},{path:second,content:'new',expectedDigest:b.digest}];
      for (const args of [{expectedRoot:root+'/another',files},{files:[files[0],files[0]]},
          {files:[files[0],{...files[1],path:'../bad'}]},{files:[files[0],{...files[1],expectedDigest:'missing'}]}]) {
        check(!(await send('save',args)).ok && (await read(first)).content===a.content,'preflight bypass');
      }
      const locked=await send('save',{files});
      check(!locked.ok && locked.error.includes('本组未提交') && (await read(first)).content===a.content &&
        (await read(second)).content===b.content && !(await send('inspect')).pending,'rollback '+JSON.stringify(locked));
      const group=[files[0],...Array.from({length:180},(_,i)=>({path:`src/Created${i}.txt`,content:'v'+i+'x'.repeat(1600),expectedDigest:'missing'}))];
      await checkpoint('rollback');
      const result=await send('save',{files:group});
      throw Error('missed interruption '+JSON.stringify(result).slice(0,160));
    }
    const plan=await send('inspect');
    check(plan.ok && plan.pending && plan.kind==='editor' && plan.version && plan.items.length===181 && plan.items[0].path===first &&
      plan.items[1].state==='saved' && plan.items[180].state==='original','missing partial journal '+JSON.stringify(plan).slice(0,200));
    check(await pending()===true,'startup flag absent');
    if (step==='legacy') {
      check(!plan.conflict && plan.items[0].state==='saved','legacy conflict');
      await promptRecovery(restore,false);
      check((await send('inspect')).version===plan.version,'legacy cancellation lost journal');
      await checkpoint('legacy-cancelled');
      await promptRecovery(restore,true);
      await until(()=>document.getElementById('workbenchToast')?.textContent.includes('已还原这组文件'));
      check((await send('inspect')).pending===false && await pending()===false,'legacy record still pending');
      await phase('done');
      document.getElementById('btnClose').click();
      return;
    }
    if (step==='keep') {
      check(plan.conflict && plan.items[0].state==='external','missing external conflict');
      await ZanEditor.openFile(first);
      const ed=monaco.editor.getEditors()[0], draft='只在编辑器里的输入';
      check(ZanEditor.getActivePath()===first && ed.getValue().includes('external 修改'),'wrong external buffer');
      ed.setValue(draft);
      const intact=()=>ZanEditor.getActivePath()===first && ZanEditor.isFileDirty(first) && ed.getValue()===draft;
      await promptRecovery(keep,false);
      check((await send('inspect')).version===plan.version && await pending()===true && intact(),'cancel lost record or input');
      await checkpoint('cancelled');
      await promptRecovery(keep,true);
      await until(()=>document.getElementById('workbenchToast')?.textContent.includes('已保留磁盘版本'));
      check((await send('inspect')).pending===false && await pending()===false && intact(),'keep pending or lost input');
      document.getElementById('btnClose').click();
      await until(()=>document.getElementById('tabCloseDialog').open);
      await phase('done');
      document.getElementById('tabCloseDiscard').click();
      return;
    }
    check(step==='reopen' && !plan.conflict && plan.items[0].state==='saved','unexpected recovery state');
    for (const method of ['wb_build_check_start','wb_run_start','wb_dap_start','wb_publish_start','wb_project_test']) {
      check((await rpc(method,{expectedRoot:root})).error?.includes('未完成的保存'),'unresolved build '+method);
    }
    await checkpoint('verified','保存记录校验失败');
    await rejected(['inspect','restore','keep'],{version:plan.version},'保存记录校验失败');
    const confirm=window.confirm;
    let asked=false;
    try {
      window.confirm=()=>{asked=true;return false};
      selectRecovery(restore);
      await until(()=>document.getElementById('workbenchToast')?.textContent.includes('已保留原件'));
      check(!asked && await pending()===true,'damaged journal prompted or disappeared');
    } finally {window.confirm=confirm}
    await checkpoint('rejected');
    check((await send('inspect')).version===plan.version,'verified journal not restored');
    const original=(await read(first)).content;
    await write(first,'external');
    await rejected(['restore','keep'],{version:plan.version},'已变化');
    const conflict=await send('inspect');
    check(conflict.conflict && !(await send('restore',{version:conflict.version})).ok &&
      (await read(first)).content==='external','conflict restore');
    await write(first,original);
    await promptRecovery(restore,false);
    check((await send('inspect')).version===plan.version,'restore cancellation');
    await promptRecovery(restore,true);
    await until(async()=>(await send('inspect')).pending===false);
    check((await read(first)).content==='原文本','restore via command');
    const windowFile={rootPath:root,kind:'window',path:'src/NewForm.zan',content:'class NewForm {}',html:'<body></body>'};
    check((await rpc('wb_create_item',windowFile)).ok && !(await rpc('wb_create_item',{...windowFile,html:'other'})).ok &&
      (await read('src/NewForm.html')).content===windowFile.html && (await read(windowFile.path)).content===windowFile.content,'window pair');
    const ed=monaco.editor.getEditors()[0];
    await ZanEditor.openFile(first);ed.setValue('界面保存');
    await ZanEditor.openFile(second);ed.setValue('第二份');
    await write(second,'other');
    check(!await ZanEditor.saveAllFiles() && ZanEditor.isFileDirty(first) && ZanEditor.isFileDirty(second) &&
      (await read(first)).content==='原文本' && (await read(second)).content==='other','partial save');
    await write(second,'old');
    const invoke=zan.invoke;
    let count=0;
    zan.invoke=async(method,params)=>{
      const result=await invoke(method,params);
      if (method==='wb_lsp_save_batch' && params.op==='save' && result.ok) {
        count++;ed.setValue('继续输入');throw Error('lost reply');
      }
      return result;
    };
    check(!await ZanEditor.saveAllFiles() && count===1 && !ZanEditor.isFileDirty(first) && ZanEditor.isFileDirty(second) &&
      (await read(first)).content==='界面保存' && (await read(second)).content==='第二份' && ed.getValue()==='继续输入','readback/new edit '+count);
    zan.invoke=invoke;
    await ZanEditor.openFile(first);ed.setValue('退出保存');
    document.getElementById('btnClose').click();
    await until(()=>document.getElementById('tabCloseDialog').open);
    await phase('done');
    document.getElementById('tabCloseSave').click();
  } catch(error) {await phase('FAIL '+error.message+' '+document.getElementById('workbenchToast')?.textContent);}
})();
