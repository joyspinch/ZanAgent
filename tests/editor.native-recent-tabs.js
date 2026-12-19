// editor.project.ps1 -NativeRecentTabs. Only the isolated WebView2 document
// receives events. This cannot establish Windows accelerator delivery.
(async () => {
  'use strict';
  const {fixture,root}=document.currentScript.dataset;
  const norm=p=>p.replaceAll('\\','/').toLowerCase();
  const home=norm(decodeURIComponent(root)), next=home+'/next';
  if (window!==top || location.hostname!=='127.0.0.1' || !window.chrome?.webview?.postMessage ||
      !/^zan-project-check-[a-f0-9]{32}$/.test(fixture) || !home.endsWith('/'+fixture)) return;
  const report={native:true,stage:'startup',input:'page-events',errors:0,steps:[]};
  const fault=()=>report.errors++;
  window.addEventListener('error',fault,true);
  window.addEventListener('unhandledrejection',fault);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function check(ok,reason) {
    if (!ok || report.errors) {
      report.reason=report.errors?'page-error':reason;
      throw Error(report.stage);
    }
  }
  async function until(test,reason) {
    for (let i=0;i<400;i++) { if (test()) return; await wait(50); }
    check(false,reason);
  }
  await until(()=>window.zan?.invoke,'bridge');
  async function workspace() {
    const info=await zan.invoke('wb_workspace_info',{});
    if (!info?.ok || !info.hasZanProj || ![home,next].includes(norm(info.rootPath))) throw Error('workspace');
    return info.rootPath;
  }
  const initial=await workspace();
  if (norm(initial)!==home) return;
  async function send(status) {
    const expectedRoot=await workspace();
    const path=norm(expectedRoot)===home?'next/timing.json':'timing.json';
    return zan.invoke('wb_write_file',{expectedRoot,path,content:JSON.stringify({...report,status})});
  }
  try {
    const app='src/App.zan', checkout='src/Checkout.zan', invoice='src/Invoice.zan';
    const east='src/east/core/Order.zan', west='src/west/core/Order.zan';
    const el=id=>document.getElementById(id);
    await until(()=>window.ZanEditor?.getActivePath()===app && window.monaco?.editor,'initial-tab');
    const ed=monaco.editor.getEditors().find(e=>e.getModel()?.uri.path.endsWith('/'+app));
    check(ed && norm(ZanEditor.workspaceRoot())===home,'editor');
    el('btnModeEditor').click();
    const bar=el('editorTabsBar');
    const row=path=>bar.querySelector(`.editor-tab[data-path="${path}"]`);
    const active=path=>ZanEditor.getActivePath()===path && row(path)?.classList.contains('active') &&
      ed.getModel()?.uri.path.endsWith('/'+path);
    const focused=()=>ed.getDomNode().contains(document.activeElement);
    async function open(path) {
      check(await ZanEditor.openFile(path) && active(path),'open');
    }
    report.stage='open';
    for (const path of [checkout,east,west,checkout,east]) await open(path);
    report.opened=bar.children.length;
    check([...bar.children].map(t=>t.dataset.path).join('|')===[app,checkout,east,west].join('|'),'strip');
    report.documentFocused=document.hasFocus();
    const model=ed.getModel(), original=model.getValue(), selection=new monaco.Selection(2,12,2,7);
    const disk=()=>zan.invoke('wb_read_file',{expectedRoot:initial,path:east});
    const before=await disk();
    check(before.ok && before.content.replaceAll('\r\n','\n')===original.replaceAll('\r\n','\n'),'baseline');
    ed.pushUndoStop();
    check(ed.executeEdits('recent-tabs',[{range:new monaco.Range(1,4,1,4),text:'草稿🙂'}]),'edit');
    ed.pushUndoStop();
    ed.setSelection(selection);
    function draft() {
      check(active(east) && ed.getModel()===model && focused(),'editor-focus');
      check(selection.equalsSelection(ed.getSelection()),'selection');
      check(model.getValue()===original.slice(0,3)+'草稿🙂'+original.slice(3) &&
        ZanEditor.isFileDirty(east) && row(east).querySelector('.editor-tab-dirty'),'draft');
    }
    draft();

    // Model transitions are observable even if an eager preview is later undone.
    let changes=0, ctrl=false, shift=false;
    ed.onDidChangeModel(()=>changes++);
    function key(key,down) {
      if (key==='Control') ctrl=down;
      if (key==='Shift') shift=down;
      const code=({Control:'ControlLeft',Shift:'ShiftLeft'})[key] || key;
      const keyCode={Control:17,Shift:16,Tab:9,Escape:27}[key];
      const event=new KeyboardEvent(down?'keydown':'keyup',{key,code,keyCode,which:keyCode,
        ctrlKey:ctrl,shiftKey:shift,bubbles:true,cancelable:true,composed:true});
      report.trusted=event.isTrusted;
      document.activeElement.dispatchEvent(event);
      return event.defaultPrevented;
    }
    function step(reverse=false) {
      if (reverse!==shift) key('Shift',reverse);
      const handled=key('Tab',true);
      key('Tab',false);
      check(handled,'tab-not-consumed');
    }
    const menu=el('openTabsMenu'), list=el('openTabsList');
    let order=[east,checkout,west,app];
    const closed=()=>menu.hidden && menu.dataset.mode!=='recent';
    async function begin(stage,directions,hold=false) {
      report.stage=stage;
      const from=ZanEditor.getActivePath(), count=changes;
      let index=0;
      report.origin={path:from,editor:focused(),text:ed.hasTextFocus(),document:document.hasFocus()};
      key('Control',true);
      for (const reverse of directions) {
        step(reverse);
        // Give a deferred picker and any unintended activation time to run.
        if (hold) await wait(250);
        check(changes===count && active(from),'premature-switch');
        index=(index+order.length+(reverse?-1:1))%order.length;
        const rows=[...list.children];
        const selected=rows.filter(r=>r.getAttribute('aria-selected')==='true');
        const current=rows.filter(r=>r.getAttribute('aria-current')==='page');
        (report.previews??=[]).push({stage,selected:selected[0]?.dataset.path,current:current[0]?.dataset.path});
        check(!menu.hidden && menu.dataset.mode==='recent' && menu.getClientRects().length &&
          rows.map(r=>r.dataset.path).join('|')===order.join('|'),'recent-order');
        check(selected.length===1 && selected[0]===rows[index] &&
          current.length===1 && current[0].dataset.path===from && focused(),'preselection');
      }
      if (shift) key('Shift',false);
      check(changes===count && active(from),'shift-release');
    }
    async function release(target,commit) {
      const count=changes;
      key('Control',false);
      await wait(80);
      report.steps.push({stage:report.stage,path:ZanEditor.getActivePath(),changes:changes-count});
      check(active(target) && changes-count===(commit?1:0),'release');
      check(closed(),'menu-after-release');
      if (commit) check(focused(),'return-focus');
    }
    async function cycle(stage,directions,target) {
      await begin(stage,directions,directions.length>1);
      await release(target,true);
      order=[target,...order.filter(p=>p!==target)];
      if (target===east) draft();
    }
    // Most recent first: east, Checkout, west, App. Neither strip order
    // nor duplicate basenames can identify all the right targets.
    await cycle('previous',[false],checkout);
    await cycle('toggle',[false],east);
    report.toggle=true;
    await cycle('held',[false,false],west);
    await cycle('return',[false],east);
    report.cycle=true;
    await cycle('reverse',[true],app);
    await cycle('reverse-return',[false],east);
    await cycle('change-direction',[false,false,true],app);
    await cycle('back-to-draft',[false],east);
    report.reverse=true;

    for (const stage of ['escape','blur']) {
      await begin(stage,[false,false],true);
      const count=changes;
      if (stage==='escape') {
        key('Escape',true);
        key('Escape',false);
      } else window.dispatchEvent(new FocusEvent('blur'));
      check(changes===count && active(east) && closed(),'cancel');
      await release(east,false);
      draft();
      report[stage]=true;
    }
    // Cancellation must not promote the highlighted file.
    await cycle('after-cancel',[false],app);
    await cycle('restore-draft',[false],east);
    report.stage='undo';
    const after=await disk();
    check(after.ok && after.content===before.content,'disk');
    await model.undo();
    check(model.getValue()===original && !ZanEditor.hasPendingEdits(),'undo');
    report.undo=true;

    // Switch through the normal folder-picked handler after undo. Reuse the
    // old candidate's relative path in the new project before the late keyup.
    await open(checkout);
    await open(east);
    order=[east,checkout,app,west];
    await begin('root-cancel',[false],true);
    window.__zan_event_dispatch('folder_picked',{path:initial.replaceAll('\\','/')+'/next',name:'Next'});
    await until(()=>norm(ZanEditor.workspaceRoot())===next && ZanEditor.getActivePath() &&
      !el('projectFilesList').hasAttribute('aria-busy'),'switch');
    const second=await workspace();
    check(norm(second)===next && model.isDisposed() && closed(),'native-root');
    await open(checkout);
    check(ed.getValue().includes('class NextCheckout'),'new-target');
    await open(invoice);
    const current=ed.getModel();
    await release(invoice,false);
    check(ed.getModel()===current && ed.getValue().includes('class NextInvoice') &&
      bar.children.length===2 && !ZanEditor.hasPendingEdits(),'new-root');
    order=[invoice,checkout];
    await cycle('new-history',[false],checkout);
    report.rootCancel=true;
    report.stage='done';
    check((await send('ready')).ok,'report');
    for (let i=0;i<150;i++) {
      await wait(100);
      const reply=await zan.invoke('wb_read_file',{expectedRoot:second,path:'timing.json'});
      if (reply.content==='close') {
        check(!ZanEditor.hasPendingEdits(),'pending');
        el('btnClose').click();
        return;
      }
    }
    check(false,'close');
  } catch (error) {
    report.reason??=error.name;
    await send('failed');
  }
})();
