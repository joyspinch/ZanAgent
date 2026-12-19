// Only the isolated host's packaged entry loads this probe. All input stays in the page.
(async () => {
  'use strict';
  const {fixture, root} = document.currentScript.dataset;
  const pathKey = path => path.replaceAll('\\','/').toLowerCase();
  const expected = pathKey(decodeURIComponent(root));
  if (!window.chrome?.webview?.postMessage || !/^zan-project-check-[a-f0-9]{32}$/.test(fixture) ||
      !expected.endsWith('/' + fixture)) return;
  const report = {native:true, stage:'startup', opened:0, errors:0};
  const fault = () => report.errors++;
  window.addEventListener('error', fault, true);
  window.addEventListener('unhandledrejection', fault);
  const el = id => document.getElementById(id), wait = ms => new Promise(r => setTimeout(r,ms));
  const check = (ok,reason) => {
    if (report.errors) report.stage+='-page-error';
    else if (!ok && reason) report.stage+='-'+reason;
    if (!ok || report.errors) throw Error(report.stage);
  };
  async function until(fn) {
    for (let i=0; i<400; i++) { if (fn()) return; await wait(50); }
    check(false);
  }
  await until(() => window.zan?.invoke);
  const info = await zan.invoke('wb_workspace_info',{});
  if (!info?.ok || !info.hasZanProj || pathKey(info.rootPath) !== expected) return;
  const rpc = (method,params={}) => zan.invoke(method,{...params,expectedRoot:info.rootPath});
  const send = status => rpc('wb_write_file',{path:'timing.json',content:JSON.stringify({...report,status})});
  try {
    check(typeof (await rpc('__get_window_state')).isMaximized === 'boolean');
    const first='src/App.zan', middle='src/east/core/Order.zan', last='src/MainView.zan';
    await until(() => window.ZanEditor?.getActivePath()===first && window.monaco?.editor);
    const ed = monaco.editor.getEditors().find(e => e.getModel()?.uri.path.endsWith('/'+first));
    const inFixture = () => pathKey(ZanEditor.workspaceRoot())===expected;
    check(ed && inFixture());
    el('btnModeEditor').click();
    const bar=el('editorTabsBar'), toggle=el('btnOpenTabs'), search=el('openTabsSearch'), list=el('openTabsList');
    const row = path => bar.querySelector(`.editor-tab[data-path="${path}"]`);
    const active = path => ZanEditor.getActivePath()===path && row(path)?.classList.contains('active');
    const editorFocus = () => ed.getDomNode().contains(document.activeElement);
    // Page events exercise the shipped handlers, not OS keyboard delivery or
    // native Tab traversal. Check DOM focus even when document.hasFocus() is false.
    report.input='page-events';
    const key = (key,options={}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
      {key,shiftKey:key==='F10',bubbles:true,cancelable:true,...options}));
    const paths = parent => [...parent.children].map(e=>e.dataset.path).join('|');
    // Same order as editor.tabs.cjs --prepare, including three duplicate-name groups.
    const files = ['App','Checkout','Invoice','north/Order','Login','仓库/库存','Customer',
      'InternationalPaymentReconciliationController','east/core/Price','Cart','User',
      'east/core/Order','Report','Store','west/core/Price','账务/库存','Tax','Item',
      '跨区域库存调拨与历史对账明细查询服务','west/core/Order','Payment','Audit','Log','MainView'
    ].map(name=>`src/${name}.zan`);
    report.stage='open';
    for (const path of files) {
      const disk=await rpc('wb_read_file',{path});
      check(disk.ok && await ZanEditor.openFile(path) && active(path) &&
        ed.getValue().replaceAll('\r\n','\n')===disk.content.replaceAll('\r\n','\n'));
      report.opened++;
    }
    check(paths(bar)===files.join('|') && el('openTabsCount').textContent==='24');
    report.stage='layout';
    await document.fonts.ready;
    report.viewport=[innerWidth,innerHeight,devicePixelRatio];
    report.bar=[bar.clientWidth,bar.clientHeight,bar.scrollWidth,bar.scrollHeight];
    const hints={3:'north',5:'仓库',8:'east/core',11:'east/core',14:'west/core',15:'账务',19:'west/core'};
    files.forEach((path,i)=>check(row(path).querySelector('.editor-tab-name').textContent===path.split('/').pop() &&
      row(path).querySelector('.editor-tab-dir')?.textContent===hints[i]));
    for (const path of [last,first,middle]) {
      check(await ZanEditor.openFile(path));
      await until(() => {
        const r=row(path).getBoundingClientRect(), b=bar.getBoundingClientRect();
        return active(path) && r.width>0 && r.height>0 && r.left>=b.left-1 && r.right<=b.right+1 &&
          r.top>=b.top-1 && r.bottom<=b.bottom+1 && row(path).contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      for (const label of row(path).querySelectorAll('.editor-tab-name,.editor-tab-dir')) {
        const text=document.createRange(), box=label.getBoundingClientRect();
        text.selectNodeContents(label);
        check(text.getBoundingClientRect().width<=box.width && label.scrollWidth<=label.clientWidth &&
          label.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)));
      }
    }
    report.stage='pin';
    row(first).focus(); key('F10');
    const rowOption=()=>el('tabMenu').querySelector('[data-action="more-rows"]');
    const offersRows=!!rowOption();
    el('tabMenu').querySelector('[data-action="pin"]').click();
    check(row(first).querySelector('.tab-pin') && active(middle));
    // Let tab activation transfer focus. The hidden document can lack OS focus.
    report.documentFocused=document.hasFocus();
    row(first).click(); check(active(first) && editorFocus(),'first-focus');
    row(middle).click(); check(active(middle) && editorFocus(),'middle-focus');
    report.stage='edit';
    const model=ed.getModel(), original=ed.getValue(), selection=new monaco.Selection(2,12,2,7);
    ed.pushUndoStop();
    check(ed.executeEdits('native-tabs',[{range:new monaco.Range(1,4,1,4),text:'x'}]),'rejected');
    ed.pushUndoStop(); ed.setSelection(selection);
    const draft = (expectEditorFocus=true) => {
      check(active(middle) && ed.getModel()===model,'model');
      if (expectEditorFocus) check(editorFocus(),'focus');
      check(ed.getValue()==='// x'+original.slice(3),'content');
      check(ZanEditor.isFileDirty(middle) && row(middle).querySelector('.editor-tab-dirty'),'dirty');
      check(selection.equalsSelection(ed.getSelection()),'selection');
    };
    draft();
    report.stage='list';
    const selected = path => {
      const item=list.querySelector('[aria-selected="true"]');
      const r=item?.getBoundingClientRect(), b=list.getBoundingClientRect();
      return document.activeElement===search && item?.dataset.path===path && r.height>0 && r.top>=b.top-1 && r.bottom<=b.bottom+1 &&
        search.getAttribute('aria-activedescendant')===item.id && el('openTabsPath').textContent.replaceAll('\\','/').endsWith(path);
    };
    toggle.focus(); key('ArrowDown');
    check(selected(middle) && paths(list)===files.join('|') && list.firstElementChild.querySelector('.tab-pin') &&
      list.children[11].querySelector('.editor-tabs-status')?.textContent==='未保存');
    key('End'); check(selected(last)); key('ArrowDown'); check(selected(first));
    key('ArrowUp'); check(selected(last)); key('Home'); check(selected(first));
    key('Escape'); check(el('openTabsMenu').hidden && document.activeElement===toggle && active(middle));
    report.stage='filter';
    const filter = value => { search.value=value; search.dispatchEvent(new Event('input',{bubbles:true})); };
    toggle.click(); filter('Order.zan');
    check(paths(list)===[files[3],middle,files[19]].join('|') && selected(middle));
    filter('no-such-file'); key('Enter');
    check(!list.children.length && document.activeElement===search && active(middle));
    filter('WEST/core/Ord'); check(selected(files[19]) && list.children.length===1);
    key('Enter'); check(active(files[19]) && editorFocus() && el('openTabsMenu').hidden);
    toggle.click(); filter('east/core'); check(paths(list)===[files[8],middle].join('|'));
    list.lastElementChild.click(); draft();
    report.stage='keyboard';
    row(middle).focus(); key('ArrowLeft'); check(document.activeElement===row(files[10]) && active(middle));
    key('F10'); check(!el('tabMenu').hidden); key('Escape'); check(document.activeElement===row(files[10]));
    key('Enter'); check(active(files[10])); row(files[10]).focus(); key('ArrowRight'); key('Enter'); draft();
    report.stage='tab-stops';
    const stops=[...bar.querySelectorAll('.editor-tab,.editor-tab-close')].filter(node=>node.tabIndex>=0);
    check(stops.length===1 && stops[0]===row(middle) && bar.querySelectorAll('.editor-tab-close').length===24 &&
      toggle.tabIndex===0 && !toggle.disabled,'single');
    const visible = node => {
      const r=node.getBoundingClientRect(), b=bar.getBoundingClientRect();
      const left=b.left+bar.clientLeft, top=b.top+bar.clientTop;
      return r.width>0 && r.height>0 && r.left>=left-1 && r.right<=left+bar.clientWidth+1 &&
        r.top>=top-1 && r.bottom<=top+bar.clientHeight+1 &&
        node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    };
    const focusedTab = path => {
      check(document.activeElement===row(path) && visible(row(path)),'focused-title');
      check(active(middle) && ed.getModel()===model && selection.equalsSelection(ed.getSelection()) &&
        ZanEditor.isFileDirty(middle) && ed.getValue()==='// x'+original.slice(3),'draft');
    };
    report.stage='wrapped-keys';
    const sourceInput=document.activeElement;
    let inputBlurs=0;
    const countBlur=()=>inputBlurs++;
    sourceInput.addEventListener('blur',countBlur);
    row(middle).focus();
    for (const [edge,path,direction,step] of [['Home',first,'ArrowDown',1],['End',last,'ArrowUp',-1]]) {
      check(!key(edge),'edge');
      focusedTab(path);
      const from=row(path).getBoundingClientRect();
      const distance=r=>Math.abs((r.left+r.right-from.left-from.right)/2);
      const adjacent=[...bar.children].map(node=>({node,rect:node.getBoundingClientRect()}))
        .filter(({rect})=>Math.abs(rect.top-from.top-step*from.height)<1);
      check(adjacent.length>0 && !key(direction),'adjacent');
      const hit=adjacent.find(({node})=>node===document.activeElement);
      check(hit && distance(hit.rect)===Math.min(...adjacent.map(({rect})=>distance(rect))),'nearest');
      focusedTab(hit.node.dataset.path);
    }
    report.wrappedKeys=true;
    report.stage='list-shortcut';
    // The hidden host need not grant Monaco text focus. Start on a real
    // background title so Escape must restore that title, not the active file.
    key('Home'); focusedTab(first);
    const shortcut={code:'KeyT',ctrlKey:true,altKey:true}, menu=el('openTabsMenu');
    check(key('t',{...shortcut,isComposing:true}) && menu.hidden,'ime');
    check(key('ArrowDown',{...shortcut,code:'ArrowDown'}) && menu.hidden,'down');
    focusedTab(first);
    check(!key('t',shortcut) && !menu.hidden && selected(middle) && paths(list)===files.join('|'),'open');
    filter('WEST/core/Ord');
    check(list.children.length===1 && selected(files[19]),'filter');
    check(key('Escape',{isComposing:true}) && selected(files[19]) && !menu.hidden,'ime-escape');
    check(!key('Escape') && menu.hidden && !search.value && toggle.getAttribute('aria-expanded')==='false','escape');
    focusedTab(first);
    report.shortcut=true;
    const query=el('commandQuery'), hub=el('ideHub');
    const traceFocus = stage => {
      report.stage=stage;
      const target=document.activeElement;
      const owner=editorFocus()?'editor':target===query?'command':target===search?'search':
        target===toggle?'toggle':target===row(first)?'first':target===row(middle)?'middle':
        target===document.body?'body':bar.contains(target)?'tab':'other';
      (report.focus??=[]).push({stage,owner,document:document.hasFocus(),text:ed.hasTextFocus(),active:active(middle)});
    };
    sourceInput.removeEventListener('blur',countBlur);
    report.inputBlurs=inputBlurs;
    traceFocus('direct-before');
    row(middle).click(); traceFocus('direct-after');
    // Freeze the original same-document result now. Check it at the end so
    // command recovery and cleanup get their own evidence even on failure.
    const directFocus=editorFocus();
    report.directFocus=directFocus;
    check(active(middle) && ed.getModel()===model && selection.equalsSelection(ed.getSelection()) &&
      ZanEditor.isFileDirty(middle) && row(middle).querySelector('.editor-tab-dirty') &&
      ed.getValue()==='// x'+original.slice(3),'draft');
    // Establish an independent command origin by switching actual models.
    row(first).click(); traceFocus('command-switch');
    check(active(first) && ed.getModel()!==model && editorFocus(),'focus');
    row(middle).click(); traceFocus('command-initial'); draft();
    check(!key('q',{ctrlKey:true,code:'KeyQ'}) && hub.open && document.activeElement===query,'open');
    traceFocus('command-query');
    query.value='所有打开的文件'; query.dispatchEvent(new Event('input',{bubbles:true}));
    const command=el('commandResults').querySelector('[aria-selected="true"]');
    check(command?.querySelector('span')?.textContent===query.value &&
      command.querySelector('kbd')?.textContent==='Ctrl+Alt+T','binding');
    key('Enter'); traceFocus('command-list'); check(!hub.open && !menu.hidden && selected(middle),'choose');
    key('Escape'); traceFocus('command-return'); check(menu.hidden,'escape'); draft();
    report.command=true;
    // Control only: supply the blur event a foreground page sends when
    // leaving Monaco. This does not replace the unassisted result above.
    const controlInput=document.activeElement;
    row(first).focus(); focusedTab(first);
    traceFocus('control-before');
    controlInput.dispatchEvent(new FocusEvent('blur',{relatedTarget:row(first)}));
    traceFocus('control-blur');
    check(document.activeElement===row(first) && !ed.hasTextFocus(),'state');
    check(!key('t',shortcut) && selected(middle),'open');
    filter('WEST/core/Ord'); check(selected(files[19]),'filter');
    check(!key('Escape') && menu.hidden,'escape'); focusedTab(first);
    row(middle).click(); traceFocus('control-after'); draft();
    report.stage='cancel';
    const close = path => row(path).querySelector('.editor-tab-close').click();
    close(middle);
    check(el('tabCloseDialog').open && document.activeElement===el('tabCloseCancel') && el('tabCloseList').textContent===middle);
    el('tabCloseCancel').click(); check(!el('tabCloseDialog').open); draft();
    report.stage='background-close';
    // A programmatic click alone does not focus the close button. Remove
    // the actual focus owner and check recovery before doing any further focus().
    const background=row(last).querySelector('.editor-tab-close');
    background.focus(); check(document.activeElement===background && active(middle),'before');
    background.click();
    check(!background.isConnected && !row(last) && el('openTabsCount').textContent==='23','removed');
    focusedTab(middle);
    key('F10'); check(!el('tabMenu').hidden,'context');
    key('Escape'); focusedTab(middle);
    check(await ZanEditor.openFile(last) && active(last) && paths(bar)===files.join('|') &&
      el('openTabsCount').textContent==='24','reopen');
    row(middle).click(); draft();
    report.backgroundClose=true;
    report.stage='sidebar';
    el('tabNavFiles').click();
    const only=el('btnOpenFilesOnly'), treeSearch=el('fileTreeSearch');
    check(only?.getAttribute('aria-pressed')==='false','toggle');
    only.click();
    const side=el('openFilesList'), sideRows=()=>[...side.querySelectorAll('[data-path]')].filter(r=>r.getClientRects().length);
    const sideCurrent=p=>side.querySelectorAll('[aria-current="page"]').length===1 &&
      side.querySelector('[aria-current="page"]').dataset.path===p && active(p);
    const sideFilter=(value,expected)=>{
      treeSearch.value=value; treeSearch.dispatchEvent(new Event('input',{bubbles:true}));
      check(sideRows().map(r=>r.dataset.path).join('|')===expected.join('|'),'matches');
    };
    check(only.getAttribute('aria-pressed')==='true' && sideCurrent(middle) &&
      sideRows().map(r=>r.dataset.path).join('|')===files.join('|') &&
      sideRows()[0].querySelector('.tab-pin') && sideRows()[11].querySelector('[aria-label="未保存"]'),'rows');
    const stopsInList=()=>sideRows().filter(r=>r.tabIndex>=0);
    check(stopsInList().length===1,'tab-stop');
    sideFilter('库存.zan',[files[5],files[15]]);
    sideFilter('Order.zan',[files[3],middle,files[19]]);
    check(stopsInList().length===1,'filtered-stop');
    let focusEvents=0;
    side.addEventListener('focus',()=>focusEvents++,true);
    stopsInList()[0].focus();
    for (const [k,i] of [['Home',0],['ArrowDown',1],['End',2],['ArrowUp',1]]) {
      report.stage='sidebar-'+k.toLowerCase();
      const before=focusEvents;
      key(k,{code:k});
      check(document.activeElement===sideRows()[i],'position');
      check(stopsInList().length===1,'count');
      check(stopsInList()[0]===document.activeElement,document.hasFocus()?'stop':focusEvents===before?'hidden-no-focus':'hidden-stop');
      check(sideCurrent(middle) && ed.getModel()===model && selection.equalsSelection(ed.getSelection()),'draft');
    }
    const tabMenu=el('tabMenu'), sideRow=p=>sideRows().find(r=>r.dataset.path===p);
    const sideFocus=(p,step,before)=>{
      const target=sideRow(p), focus=document.activeElement, stops=stopsInList();
      const ok=tabMenu.hidden && focus===target && stops.length===1 && stops[0]===focus;
      if (!ok) report.sideFocusFailure={
        step, active:ZanEditor.getActivePath(), documentFocus:document.hasFocus(), focusEvents,
        focusDelta:before===undefined?null:focusEvents-before,
        target:{path:p, present:!!target, tabIndex:target?.tabIndex??null, pinned:!!target?.querySelector('.tab-pin')},
        focus:{tag:focus?.tagName, id:focus?.id||null, path:focus?.dataset.path??null,
          inList:side.contains(focus), isTarget:focus===target},
        stops:stops.map(r=>({path:r.dataset.path,tabIndex:r.tabIndex})),
        uniqueStopIsFocus:stops.length===1 && stops[0]===focus,
        menu:{hidden:tabMenu.hidden, focused:tabMenu.contains(focus), action:focus?.dataset.action??null,
          target:tabMenu.querySelector('.tree-menu-title')?.textContent??null}
      };
      check(ok,'return');
    };
    const sideMenu=(p,k)=>{
      sideFocus(p,'before-'+k);
      check(!key(k,{code:k}) && !tabMenu.hidden && tabMenu.querySelector('.tree-menu-title')?.textContent===p &&
        document.activeElement===tabMenu.querySelector('[data-action="pin"]'),'menu');
    };
    report.stage='sidebar-escape';
    key('End'); sideMenu(files[19],'F10');
    const beforeEscape=focusEvents;
    check(!key('Escape') && treeSearch.value==='Order.zan' && sideCurrent(middle),'escape');
    sideFocus(files[19],'after-escape',beforeEscape); draft(false);
    // The first unpinned tab stays at the boundary in either direction.
    // Check both surfaces after redraw without moving focus back ourselves.
    report.stage='sidebar-pin';
    sideFilter('',files); key('Home'); key('ArrowDown');
    for (const pinned of [true,false]) {
      sideMenu(files[1],'ContextMenu');
      const beforePin=focusEvents;
      tabMenu.querySelector('[data-action="pin"]').click();
      sideFocus(files[1],pinned?'after-pin':'after-unpin',beforePin);
      check(!!sideRow(files[1]).querySelector('.tab-pin')===pinned &&
        !!row(files[1]).querySelector('.tab-pin')===pinned && sideCurrent(middle),'target');
      draft(false);
    }
    report.stage='sidebar';
    // Scripted keydown cannot exercise the browser's trusted Enter activation.
    // TabsMany covers that path. Use the actual sidebar click handler here.
    sideFilter('WEST\\core\\Ord',[files[19]]);
    sideRows()[0].click(); check(sideCurrent(files[19]) && editorFocus(),'switch');
    report.stage='sidebar-cancel';
    const west=ed.getModel(), westSelection=new monaco.Selection(1,10,1,4);
    ed.setSelection(westSelection);
    sideFilter('Order.zan',[files[3],middle,files[19]]);
    stopsInList()[0].focus(); key('Home'); key('ArrowDown');
    sideMenu(middle,'F10');
    tabMenu.querySelector('[data-action="close"]').click();
    check(tabMenu.hidden && el('tabCloseDialog').open && document.activeElement===el('tabCloseCancel') &&
      el('tabCloseList').textContent===middle && sideCurrent(files[19]) && ed.getModel()===west,'dialog');
    const beforeCancel=focusEvents;
    el('tabCloseCancel').click();
    sideFocus(middle,'after-cancel',beforeCancel);
    check(!el('tabCloseDialog').open && sideCurrent(files[19]) && ed.getModel()===west &&
      westSelection.equalsSelection(ed.getSelection()) && ZanEditor.isFileDirty(middle) &&
      sideRow(middle).querySelector('[aria-label="未保存"]') && paths(bar)===files.join('|'),'preserve');
    sideFilter('east/core/Order',[middle]);
    sideRows()[0].click(); draft();
    report.sidebarMenu={escape:true,pin:true,unpin:true,cancel:true};
    report.stage='sidebar';
    sideFilter('',files);
    only.click();
    check(only.getAttribute('aria-pressed')==='false' && (!side.isConnected ||
      (!side.getClientRects().length && !side.querySelector('[data-path]'))),'unmount');
    report.openFilesOnly={rows:files.length,filteredKeys:4,restoredDraft:true};
    draft();
    report.stage='rows-menu';
    // Count whole visible titles, including the directory needed to tell
    // duplicate names apart. A tooltip or an ellipsized suffix doesn't count.
    const fullLabel=node=>{
      const range=document.createRange(), box=node.getBoundingClientRect();
      range.selectNodeContents(node);
      const r=range.getBoundingClientRect();
      return r.width>0 && r.height>0 && node.scrollWidth<=node.clientWidth &&
        r.left>=box.left-.5 && r.right<=box.right+.5 &&
        [.05,.5,.95].every(x=>node.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height/2)));
    };
    const measure=()=>{
      const all=[...bar.children], shown=all.filter(visible);
      const lines=items=>new Set(items.map(t=>Math.round(t.getBoundingClientRect().top))).size;
      const full=shown.filter(t=>fullLabel(t.querySelector('.editor-tab-name')) &&
        (!t.querySelector('.editor-tab-dir') || fullLabel(t.querySelector('.editor-tab-dir'))));
      return {rows:lines(shown),totalRows:lines(all),visible:shown.length,full:full.length};
    };
    const more=report.moreRows={status:'pending',before:measure()};
    if (!offersRows) {
      // Only the known pre-feature handler (31 / 32A, normalized line endings)
      // can omit this check. A missing command in a changed build must fail.
      const source=Function.prototype.toString.call(ZanTabs.create).replaceAll('\r\n','\n');
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
      const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
      check(hash==='3c3c25352f6c6b91d4e90086bf1814096f25eeaa25f007f4ba10ccd92d8a201b','missing');
      more.status='not-tested-legacy';
    } else {
      const origin=document.activeElement;
      let switches=0;
      const watch=ed.onDidChangeModel(()=>switches++);
      const unchanged=()=>{
        draft();
        check(!switches && document.activeElement===origin && visible(row(middle)),'active');
        check(paths(bar)===files.join('|') && row(first).querySelector('.tab-pin'),'order');
      };
      const toggleRows=async checked=>{
        // Use a hit-tested background tab in the same line as the draft. No
        // scrolling, reactivation or corrective editor focus in this probe.
        const y=row(middle).getBoundingClientRect().top;
        const target=[...bar.children].find(t=>t!==row(middle) && visible(t) &&
          Math.abs(t.getBoundingClientRect().top-y)<1);
        check(target,'background');
        const rect=target.querySelector('.editor-tab-name').getBoundingClientRect();
        const clientX=rect.left+rect.width/2, clientY=rect.top+rect.height/2;
        const hit=document.elementFromPoint(clientX,clientY);
        check(target.contains(hit),'hit');
        const right=type=>hit.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,button:2,clientX,clientY}));
        check(!right('mousedown') && !right('contextmenu') && !tabMenu.hidden &&
          tabMenu.querySelector('.tree-menu-title')?.textContent===target.dataset.path,'target');
        const item=rowOption();
        check(item?.getAttribute('role')==='menuitemcheckbox' && item.textContent.trim()==='展开更多标签行' &&
          item.getAttribute('aria-checked')===String(checked) && !item.disabled,'checkbox');
        check(!key('ArrowDown') && document.activeElement===item,'arrow');
        const box=item.getBoundingClientRect();
        check(item.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)),'option-hit');
        draft(false);
        item.click();
        check(tabMenu.hidden,'hide');
        unchanged();
        await wait(50); // Allow the layout observer and scroll snap to settle, also on a hidden host.
        unchanged();
      };
      try {
        check(innerHeight>=720 && more.before.rows===2 && more.before.totalRows>2 && more.before.full>0,'viewport');
        report.stage='rows-expand';
        await toggleRows(false);
        more.expanded=measure();
        check(more.expanded.rows===Math.min(innerHeight>=800?4:3,more.expanded.totalRows) &&
          more.expanded.rows>more.before.rows && more.expanded.full>more.before.full,'gain');
        report.stage='rows-type';
        // Monaco's public type command replaces the backward selection. It
        // exercises the live undo stack, without claiming trusted OS input.
        const text=ed.getValue(), from=model.getOffsetAt(selection.getStartPosition()), to=model.getOffsetAt(selection.getEndPosition());
        ed.pushUndoStop();
        ed.trigger('keyboard','type',{text:'Z'});
        ed.pushUndoStop();
        check(editorFocus() && ed.getModel()===model && active(middle) && ZanEditor.isFileDirty(middle) &&
          ed.getValue()===text.slice(0,from)+'Z'+text.slice(to),'replace');
        await model.undo();
        unchanged();
        more.typedAndUndone=true;
        report.stage='rows-collapse';
        await toggleRows(true);
        more.after=measure();
        check(more.after.rows===more.before.rows && more.after.totalRows===more.before.totalRows &&
          more.after.full<more.expanded.full,'restore');
        more.modelSwitches=switches;
        more.status='passed';
      } finally { watch.dispose(); }
    }
    report.stage='undo';
    await model.undo();
    check(ed.getValue()===original && !ZanEditor.hasPendingEdits() && editorFocus());
    report.stage='close';
    for (const [path,next] of [[last,files[22]],[middle,files[12]],[first,files[1]]]) {
      check(await ZanEditor.openFile(path));
      const closing=ed.getModel();
      close(path); check(closing.isDisposed() && active(next) && editorFocus());
    }
    report.remaining=bar.children.length;
    check(paths(bar)===files.filter(p=>![first,middle,last].includes(p)).join('|') &&
      el('openTabsCount').textContent==='21' && !ZanEditor.hasPendingEdits() && inFixture());
    report.stage='direct-active';
    check(directFocus,'focus');
    report.stage='done';
    check((await send('ready')).ok);
    for (let i=0;i<150;i++) {
      await wait(100);
      if ((await rpc('wb_read_file',{path:'timing.json'})).content==='close') {
        check(!ZanEditor.hasPendingEdits()); el('btnClose').click(); return;
      }
    }
    check(false);
  } catch { await send('failed'); }
})();
