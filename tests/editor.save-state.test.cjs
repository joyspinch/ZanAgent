// node --test tests/editor.save-state.test.cjs
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash,webcrypto}=require('node:crypto');
const {setImmediate:drain}=require('node:timers/promises');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const js=name=>fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8');
const sha=text=>createHash('sha256').update(text).digest('hex');
const version=(path,content,bom=false)=>({ok:true,path,content,bom,digest:sha(content),rawDigest:sha((bom?'\ufeff':'')+content)});
const saved=files=>({ok:true,items:files.map(f=>version(f.path,f.content,f.expectedRaw!==f.expectedDigest))});
function gate(){
  let release;
  const promise=new Promise(resolve=>{release=resolve;});
  return {promise,release};
}

// Keep the actual editor model listener, save and close paths. Supply the DOM,
// Monaco version transitions and native responses at the test boundary only.
function fixture(storage=new Map(),native=false){
  const calls=[],messages=[],nodes={};
  const element=()=>({classList:{add(){},remove(){}},style:{},addEventListener(){},replaceChildren(){},closest(){},
    focus(){document.activeElement=this;},showModal(){this.open=true;},close(){this.open=false;}});
  for(const id of ['tabMenu','tabCloseDialog','tabCloseList','tabCloseSave','tabCloseDiscard','tabCloseCancel',
    'tabCloseHint','tabCloseTitle','modalPublishStudio','modalProjectConfig','pubStudioLog','classFilter'])nodes[id]=element();
  const listeners=new Map();
  const document={
    addEventListener(type,handler){const list=listeners.get(type)||[];list.push(handler);listeners.set(type,list);},
    dispatch(type,event={}){for(const handler of listeners.get(type)||[]) handler(event);},
    getElementById:id=>nodes[id],createElement:element
  };
  const win={location:{href:'http://127.0.0.1/'},crypto:webcrypto,
    addEventListener(type,fn){document.addEventListener('window:'+type,fn);},
    dispatch(type,event){document.dispatch('window:'+type,event);},dispatchEvent(){},CustomEvent,
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    showToast:message=>messages.push(message),log:line=>messages.push(line),confirm:()=>true,
    ZanWorkspace:{indent:()=>({})},ZanIntelliSense:{bindModelPath(){},sdkFile:()=>null,retainWorkspaceFiles(){},clearWorkspaceIndex(){}},
    ZanDebug:{validWatch:()=>true},
    ZanHistory:{create:()=>({bind(){},detach(){},edited(){},capture(){},commit(){},removeIf(){},reset(){}})},
    ZanMarkdown:{create:()=>({focus(){messages.push('focus');},activate(){},changed(){}})},
    zan:{invoke(method,p){calls.push({method,...p});return win.reply?.(method,p);}}};
  if(native){
    win.top=win;win.location.hostname='127.0.0.1';win.chrome={webview:{postMessage(){}}};
    nodes.editorStatusCursor={before(node){nodes[node.id]=node;}};
  }
  const ctx=vm.createContext({window:win,document,URL,performance,AbortController,TextEncoder,crypto:webcrypto,
    CustomEvent,Event,clearTimeout,setTimeout,queueMicrotask});
  for (const name of ['zan-tabs','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai']) vm.runInContext(js(name),ctx);
  vm.runInContext(js('editor').replace('global.ZanEditor = {',`
    const externalCheck=checkTabExternalChange;
    if(!global.chrome) checkTabExternalChange=()=>{};
    renderTabs=renderProblemsPanel=renderSymbolsPanel=revealActiveTab=
      renderEditorSurface=updateStatusBar=scheduleLspChange=invalidateDiagnostics=syncLspOpen=
      renderRunControls=renderDebugPanel=renderBreakpoints=renderSearchHits=
      applyDiagnosticsToModel=queueProjectCheck=refreshSymbols=indexTab=renderWatches=syncNavigation=()=>{};
    clearReferences=()=>{};
    appendRunOutput=global.log;
    saveMode='batch';projectDirs=new Set();
    global.test={state,getOrCreateModel,restoreDraft,activateTab,disposeTabs,saveBaseline,markEditorReady,
      observeTabs(record){
        checkTabExternalChange=externalCheck;
        renderTabs=()=>record('tabs');
        renderEditorSurface=()=>record('surface');
        syncLspOpen=()=>record('lsp');
        markdown.focus=()=>record('focus');
      },
      bindWindowFocus(){bindEditorWindowFocus();},
      interceptRpc(handler){const invoke=rpcInvoke;rpcInvoke=(...args)=>handler(invoke,...args);},
      bindEditorInputIntent:typeof bindEditorInputIntent==='function' ? bindEditorInputIntent : ()=>{},
      init:()=>openInitialOrPersistedFiles(state.workspaceRoot),persistWorkspaceState,
      changeRoot(root){workspaceRevision++;state.workspaceRoot=root;state.tabs=[];state.activePath='';
        state.modelsByKey={};beginTabRestore(loadPersistedWorkspaceState(root),workspaceRevision);},
      mount(bar){
        recovery={edited(){},clear(){},adopt(){},dispose(){},settle:async()=>true};
        return tabActions=global.ZanTabs.create({bar,tabs:()=>state.tabs,active:getActiveTab,dispose:disposeTabs,
          activate:activateFromTabBar,saveGroup:(entries,...rest)=>needsSaveGroup(entries)?saveGroup(entries,...rest):null,
          save:tab=>saveTab(tab,true),notify:global.log});
      }};
    global.ZanEditor = {`),ctx);
  const {state,getOrCreateModel,mount,markEditorReady}=win.test;
  const root=state.workspaceRoot='X:/fixture',tabs=mount(element());
  win.ZanEditor.refreshWorkspaceSymbolIndex=()=>{};
  const editorRoot=element();
  state.editor={saveViewState:()=>({}),getModel:()=>state.modelsByKey[state.activePath.toLowerCase()],getDomNode:()=>editorRoot,
    hasTextFocus:()=>true,getRawOptions:()=>({}),updateOptions(){},getContribution(){}};
  state.monaco={Uri:{file:p=>p},editor:{getModel:()=>null,createModel(value,lang,id){
    let change,seq=1,alt=1,disposed=false;
    return {id,updateOptions(){},isDisposed:()=>disposed,dispose(){disposed=true;},onDidChangeContent(fn){change=fn;},
      getValue:()=>value,getVersionId:()=>seq,getAlternativeVersionId:()=>alt,getFullModelRange:()=>({}),
      isAttachedToEditor:()=>false,canUndo:()=>seq>1,canRedo:()=>false,
      pushStackElement(){},pushEditOperations(_,ops){this.edit(ops[0].text);},
      edit(text,alternative){value=text;seq++;const prior=alt;alt=alternative??seq;
        change({changes:[],isUndoing:alt<prior,isRedoing:alternative!==undefined && alt>prior});}};
  }}};
  markEditorReady();
  function open(path,content='A',bom=false){
    const tab={...version(path,content,bom),name:path,savedContent:content,dirty:false,diskChanged:false};
    state.tabs.push(tab);state.activePath=path;
    const model=getOrCreateModel(tab);
    return {tab,model,edit:(...args)=>model.edit(...args)};
  }
  return {win,ed:win.ZanEditor,root,state,open,tabs,nodes,document,calls,messages,storage,...win.test};
}

function protectedWindow(){
  const f=fixture(undefined,true),reports=[];
  f.win.zan.updateEditorEdits=(root,paths)=>{
    const ack=gate();
    reports.push({root,paths:Array.from(paths),ack});
    return ack.promise;
  };
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,path:p.path,exists:true,mtime:'7'}:version(p.path,'A');
  async function confirm(i,reply={ok:true,registered:true,conflicts:[]}){
    reports[i].ack.release(reply);await drain();
  }
  const status=()=>f.nodes.editorStatusEdits?.hidden?'':f.nodes.editorStatusEdits?.textContent || '';
  return {...f,reports,confirm,status};
}

// Exercise the strip's actual delegated click and focus hand-off. Unlike a
// native window, a browser has no admission reader to do the disk comparison.
function tabStrip(f=fixture()){
  const events=[],handlers={},text={matches:()=>false},preview={matches:()=>false};
  f.mount({addEventListener(type,fn){handlers[type]=fn;}});
  f.observeTabs(event=>{
    events.push(event);
    if(event==='focus')f.document.activeElement=f.nodes.editorPanes?.dataset.view==='preview'?preview:text;
  });
  function click(path){
    const title={dataset:{path},matches:s=>s==='#editorTabsBar > .editor-tab',
      closest:s=>s==='.editor-tab'?title:null};
    f.document.activeElement=title;
    handlers.click({target:title});
  }
  const io=()=>f.calls.map(c=>c.method);
  return {...f,click,io,events,text,preview};
}

test('strip reselect: ten clicks on a dirty browser tab only refocus, activation and explicit checks still compare bytes',async()=>{
  const f=tabStrip(),a=f.open('A.zan'),b=f.open('B.txt');
  let bom=false;
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,exists:true,path:p.path,mtime:'7'}:version(p.path,'A',bom);
  a.tab.mtime='7';a.edit('draft');
  f.click(a.tab.path);await drain();
  const pair=['wb_stat_file','wb_read_file'];
  assert.deepEqual(f.io(),pair);
  assert.ok(f.events.includes('surface') && f.events.includes('lsp'));
  const selection={startLineNumber:1,startColumn:2,endLineNumber:1,endColumn:4};
  f.state.editor.getSelection=()=>selection;
  f.state.editor.setSelection=()=>assert.fail('reselection moved the cursor');
  f.events.length=f.calls.length=0;
  for(let i=0;i<10;i++){f.click(a.tab.path);await drain();assert.equal(f.document.activeElement,f.text);}
  assert.deepEqual(f.io(),[]);
  assert.deepEqual(f.events,Array(10).fill('focus'));
  assert.equal(f.state.editor.getSelection(),selection);
  assert.equal(a.model.getValue(),'draft');
  assert.ok(a.tab.dirty && !a.tab.diskChanged);
  await f.ed.checkExternalChanges([a.tab.path]);
  assert.deepEqual(f.io(),pair);
  bom=true;
  await f.ed.checkExternalChanges(); // same no-argument check as window focus
  assert.deepEqual(f.io(),[...pair,...pair]);
  assert.ok(a.tab.diskChanged && a.tab.dirty);
  assert.equal(a.tab.rawDigest,sha('A'));
  bom=false;f.click(a.tab.path);await drain();
  assert.deepEqual(f.io().slice(4),pair);
  assert.ok(!a.tab.diskChanged && a.tab.dirty);
  f.click(b.tab.path);await drain();f.calls.length=0;
  bom=true;f.click(a.tab.path);await drain();
  assert.deepEqual(f.io(),pair);
  assert.ok(a.tab.diskChanged && a.tab.dirty);
  assert.equal(a.model.getValue(),'draft');
});

test('strip reselect: a preview keeps its position and beats a late foreground open',async()=>{
  const f=tabStrip(),a=f.open('A.md'),hold=gate();
  f.nodes.editorPanes={dataset:{view:'preview'}};
  a.tab.mdView='preview';a.tab.mdScroll=410;
  f.win.reply=()=>hold.promise;
  const opening=f.ed.openFile('later.txt');await drain();
  f.click(a.tab.path);
  assert.equal(f.document.activeElement,f.preview);
  hold.release(version('later.txt','late'));
  assert.equal(await opening,false);
  assert.equal(f.state.activePath,'A.md');
  assert.equal(a.tab.mdScroll,410);
  assert.deepEqual(f.io(),['wb_read_file']);
  assert.deepEqual(f.events,['focus']);
});

test('strip reselect: retry failed foreground stat and body, then stop without relying on mtime',async()=>{
  const f=tabStrip(),a=f.open('A.txt');
  a.tab.mtime='7';a.edit('mine');
  const replies=[{ok:false,retry:true,error:'busy'},{ok:true,exists:true,mtime:'7'},null,
    {ok:true,exists:true,mtime:'7'},version('A.txt','A')];
  f.win.reply=()=>replies.shift();
  await f.ed.checkExternalChanges();
  f.click('A.txt');await drain();
  assert.deepEqual(f.io(),['wb_stat_file','wb_stat_file','wb_read_file']);
  f.click('A.txt');await drain();
  assert.deepEqual(f.io().slice(3),['wb_stat_file','wb_read_file']);
  f.click('A.txt');await drain();
  assert.equal(f.calls.length,5);
  assert.ok(a.tab.dirty && !a.tab.diskChanged);
  assert.equal(a.model.getValue(),'mine');
});

for(const phase of ['wb_stat_file','wb_read_file']){
  test(`strip reselect: ${phase} rejection releases the in-flight check for the next click`,async()=>{
    const f=tabStrip(),a=f.open('A.txt'),hold=gate();
    a.edit('mine');
    const attempts=[];
    let failures=0;
    f.interceptRpc(async(invoke,method,p)=>{
      attempts.push(method);
      // Exercise rejection even outside the bridge's normal error conversion.
      if(method===phase && ++failures===1){await hold.promise;throw Error('transport down');}
      return invoke(method,p);
    });
    f.win.reply=(method,p)=>{
      if(method===phase && failures===2)throw Error('bridge offline');
      return method==='wb_stat_file'?{ok:true,path:p.path,exists:true}:version(p.path,'A');
    };
    const checking=f.ed.checkExternalChanges(['A.txt']);await drain();
    const pair=['wb_stat_file','wb_read_file'],failed=phase===pair[0]?[phase]:pair;
    for(let i=0;i<10;i++)f.click('A.txt');
    assert.deepEqual(attempts,failed);
    hold.release();await assert.rejects(checking,/transport down/);
    f.click('A.txt');await drain();
    assert.deepEqual(attempts,[...failed,...failed]);
    f.click('A.txt');await drain();
    assert.deepEqual(attempts,[...failed,...failed,...pair]);
    f.click('A.txt');await drain();
    assert.equal(attempts.length,failed.length*2+2);
    assert.ok(a.tab.dirty && !a.tab.diskChanged);
    assert.equal(a.model.getValue(),'mine');
  });
}

test('strip reselect: window focus and external notification check a displayed draft despite a late reply',async()=>{
  const f=tabStrip(),a=f.open('A.txt'),hold=gate();
  f.bindWindowFocus();
  a.tab.mtime='7';a.edit('mine');
  let reads=0;
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,path:p.path,exists:true,mtime:'7'}:
    ++reads===1?hold.promise:version(p.path,'A',reads===2);
  const older=f.ed.checkExternalChanges(['A.txt']);await drain();
  f.click('A.txt');await drain();
  assert.equal(reads,1);
  f.win.dispatch('focus');await drain();
  assert.equal(reads,2);
  assert.ok(a.tab.diskChanged && a.tab.dirty,'focus must notice a BOM-only change');
  hold.release(version('A.txt','A'));await older;
  assert.ok(a.tab.diskChanged,'the older no-change reply cannot clear a conflict');
  await f.ed.checkExternalChanges(['A.txt']);
  assert.equal(reads,3);
  assert.ok(!a.tab.diskChanged && a.tab.dirty);
  assert.equal(a.model.getValue(),'mine');
  assert.equal(f.document.activeElement,f.text);
});

test('strip reselect: a confirmed native draft needs no more lease, layout or reads',async()=>{
  const f=tabStrip(protectedWindow()),a=f.open('A.txt');
  a.edit('draft');await f.confirm(0);
  assert.deepEqual(f.io(),['wb_read_file']);
  f.events.length=0;
  for(let i=0;i<10;i++){f.click('A.txt');await drain();}
  assert.equal(f.reports.length,1);
  assert.deepEqual(f.io(),['wb_read_file']);
  assert.deepEqual(f.events,Array(10).fill('focus'));
  assert.ok(a.tab.dirty && !a.tab.agentReadPending);
  assert.equal(a.model.getValue(),'draft');
});

test('strip reselect: take over pending admission retry once, keep selection during input and retire old root',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=tabStrip(protectedWindow()),a=f.open('A.txt'),hold=gate();
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,exists:true,path:p.path}:
    f.calls.length===1?{ok:false,retry:true}:hold.promise;
  a.edit('first');await f.confirm(0);
  assert.ok(a.tab.agentReadPending);
  f.click('A.txt');await drain();
  assert.deepEqual(f.io(),['wb_read_file','wb_stat_file','wb_read_file']);
  a.edit('later');f.click('A.txt');t.mock.timers.tick(1000);await drain();
  assert.equal(f.calls.length,3);
  assert.equal(a.model.getValue(),'later');
  f.changeRoot('X:/other');
  const b=f.open('A.txt','other');f.events.length=0;
  hold.release(version('A.txt','stale'));await drain();
  assert.equal(b.model.getValue(),'other');
  assert.ok(!b.tab.diskChanged && !b.tab.dirty);
  assert.deepEqual(f.events,[]);
});

function editorTarget(f,widget='',inputarea=true){
  return f.document.activeElement={
    matches:selector=>inputarea && selector==='textarea.inputarea',
    closest:selector=>selector==='.monaco-editor'?f.state.editor.getDomNode():
      selector==='#monacoEditorContainer' || (widget && selector.includes(widget))?{}:null
  };
}

function deleteFixture(content='A'){
  const f=protectedWindow(),a=f.open('A.txt',content),target=editorTarget(f);
  f.bindEditorInputIntent();
  f.document.querySelector=()=>null;
  f.document.querySelectorAll=()=>[];
  const selection=(positionColumn,positionLineNumber=1,empty=true)=>({positionColumn,positionLineNumber,isEmpty:()=>empty});
  f.state.editor.getSelections=()=>[selection(1)];
  a.model.getLineCount=()=>1;
  a.model.getLineMaxColumn=()=>content.length+1;
  const press=(key,extra={})=>f.document.dispatch('keydown',{target,key,...extra});
  return {...f,...a,target,selection,press};
}

for(const key of ['Backspace','Delete'])test(`plain ${key} reserves the clean model during keydown without beforeinput`,async()=>{
  const f=deleteFixture(),editor=f.state.editor;
  const selections=[f.selection(key==='Backspace'?2:1)];
  editor.getSelections=()=>selections;
  const value=f.model.getValue;
  let copies=0;
  f.model.getValue=()=>{copies++;return value();};
  f.press(key);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt']]);
  assert.equal(f.model.getVersionId(),1);
  assert.equal(copies,0);
  assert.ok(!f.tab.dirty && f.tab.editIntent);
  f.press(key,{repeat:true});
  f.edit('');
  await f.confirm(0);
  f.press(key);
  assert.equal(copies,1);
  assert.ok(f.tab.dirty && !f.tab.editIntent);
  assert.equal(f.calls.length,1);
  assert.equal(f.reports.length,1);
  assert.equal(f.document.activeElement,f.target);
  assert.equal(editor.getSelections(),selections);
  f.edit('A',1);
  await f.confirm(1);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt'],[]]);
});

test('delete key intent respects file boundaries, line breaks, nonempty and multiple selections',async()=>{
  const empty=deleteFixture('');
  empty.press('Backspace');empty.press('Delete');
  assert.equal(empty.reports.length,0);
  for(const key of ['Backspace','Delete']){
    const f=deleteFixture(),editor=f.state.editor,back=key==='Backspace';
    const edge=f.selection(back?1:2);
    editor.getSelections=()=>[edge];
    f.press(key);
    editor.getSelections=()=>[];
    f.press(key);
    assert.equal(f.reports.length,0);
    editor.getSelections=()=>[edge,f.selection(back?1:2,1,false)];
    f.press(key);
    assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt']]);
    f.document.dispatch('focusout',{target:f.target});
    await f.confirm(0);await f.confirm(1);
    f.model.getLineCount=()=>2;
    editor.getSelections=()=>[f.selection(back?1:2,back?2:1)];
    f.press(key);
    assert.deepEqual(f.reports[2]?.paths,['A.txt']);
    f.document.dispatch('focusout',{target:f.target});
    await f.confirm(2);await f.confirm(3);
    assert.equal(f.calls.length,0);
  }
});

test('delete key intent ignores consumed keys, shortcuts, IME, read-only targets and popups',()=>{
  const f=deleteFixture(),editor=f.state.editor;
  editor.getSelections=()=>[f.selection(1,1,false)];
  for(const key of ['Enter','Tab','ArrowLeft','Escape','x'])f.press(key);
  for(const key of ['Backspace','Delete']){
    for(const flag of ['ctrlKey','shiftKey','altKey','metaKey','defaultPrevented','isComposing','repeat'])
      f.press(key,{[flag]:true});
    f.press(key,{keyCode:229});
    f.press(key,{getModifierState:name=>name==='AltGraph'});
    f.target.classList={contains:name=>name==='ime-input'};f.press(key);delete f.target.classList;
    f.target.readOnly=true;f.press(key);f.target.readOnly=false;
    f.tab.readOnly=true;f.press(key);f.tab.readOnly=false;
    editor.getRawOptions=()=>({readOnly:true});f.press(key);editor.getRawOptions=()=>({});
    for(const surface of ['dialog[open]','.suggest-widget.visible','.find-widget.visible','#openTabsMenu','[role="menu"]']){
      f.document.querySelector=selector=>selector.includes(surface)?{}:null;
      f.press(key);
    }
    f.document.querySelector=()=>null;
    f.press(key,{target:editorTarget(f,'.rename-box')});
    f.document.activeElement=f.target;
  }
  assert.equal(f.reports.length,0);
  assert.ok(!f.tab.editIntent && !f.tab.dirty);
});

test('late-cancelled deletion releases one reservation even with a repeated key and beforeinput',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=deleteFixture();
  f.press('Delete');
  const intent=f.tab.editIntent;
  assert.ok(intent);
  f.press('Delete',{repeat:true});
  f.document.dispatch('beforeinput',{target:f.target,inputType:'deleteContentForward'});
  assert.equal(f.tab.editIntent,intent);
  t.mock.timers.tick(1);
  assert.ok(!f.tab.editIntent && !f.tab.dirty);
  await f.confirm(0);await f.confirm(1);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt'],[]]);
  assert.equal(f.calls.length,0);
  assert.equal(f.model.getVersionId(),1);
});

test('composition input reserves only its current tab before Monaco changes the model',async()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  f.bindEditorInputIntent();
  const target=editorTarget(f);
  f.document.dispatch('compositionstart',{target});
  assert.equal(f.reports.length,1,'composition must enter the existing edit lease path');
  assert.deepEqual(f.reports[0].paths,['A.txt']);
  await f.confirm(0);
  f.document.dispatch('compositionend',{target});
  await drain();
  assert.deepEqual(f.reports.at(-1).paths,[],'an unchanged composition must release its intent');
  assert.equal(a.model.getValue(),'A');
});

test('committed composition keeps the dirty model protected after compositionend',async()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  f.bindEditorInputIntent();
  const target=editorTarget(f);
  f.document.dispatch('compositionstart',{target});
  a.edit('composition text');
  assert.equal(a.tab.dirty,true);
  assert.deepEqual(f.reports[0].paths,['A.txt']);
  await f.confirm(0);
  f.document.dispatch('compositionend',{target});
  await drain();
  assert.equal(f.reports.length,1);
  assert.equal(a.model.getValue(),'composition text');
  assert.equal(a.tab.dirty,true);
});

test('cancelled editor beforeinput releases its lightweight intent without changing the model',async()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  f.bindEditorInputIntent();
  f.document.dispatch('beforeinput',{target:editorTarget(f),inputType:'insertText',isComposing:false});
  assert.deepEqual(f.reports[0].paths,['A.txt']);
  await f.confirm(0);
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual(f.reports.at(-1).paths,[]);
  assert.equal(a.model.getValue(),'A');
});

test('intent skips find, replace, rename, nested and read-only inputs',()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  f.bindEditorInputIntent();
  const start=target=>f.document.dispatch('compositionstart',{target});
  for(const widget of ['.find-widget','.replace-input','.rename-box','.peekview-widget'])
    start(editorTarget(f,widget));
  start(editorTarget(f,'',false));
  const nested=editorTarget(f);
  nested.closest=()=>({});
  start(nested);
  a.tab.readOnly=true;start(editorTarget(f));a.tab.readOnly=false;
  f.state.editor.getRawOptions=()=>({readOnly:true});start(editorTarget(f));
  f.state.editor.getRawOptions=()=>({});f.state.editor.hasTextFocus=()=>false;start(editorTarget(f));
  assert.equal(f.reports.length,0);
  assert.ok(!a.tab.editIntent);
});

test('intent does not copy text or resync per dirty key and survives the beforeinput microtask checkpoint',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),target=editorTarget(f);
  let copies=0,syncs=0;
  const value=a.model.getValue;
  a.model.getValue=()=>{copies++;return value();};
  f.win.ZanDesigner={getPendingPaths(){syncs++;return [];}};
  f.bindEditorInputIntent();
  const type=()=>f.document.dispatch('beforeinput',{target,inputType:'insertText'});
  type();await Promise.resolve();
  assert.ok(a.tab.editIntent,'the default action still has to run');
  assert.equal(copies,0);
  a.edit('first');await f.confirm(0);
  const afterFirst=syncs;
  copies=0;
  for(let i=0;i<40;i++){type();a.edit('draft '+i);}
  await drain();
  assert.equal(syncs,afterFirst);
  assert.equal(copies,40,'one existing model listener read per edit');
  assert.equal(f.reports.length,1);
  assert.equal(f.calls.length,1);
  assert.ok(!a.tab.editIntent && a.tab.dirty);
});

test('dirty beforeinput adds no copies or lease syncs even with a failed admission read',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),target=editorTarget(f);
  f.bindEditorInputIntent();
  f.win.reply=()=>({ok:false,pendingSave:true,error:'busy'});
  a.edit('draft');await f.confirm(0);
  let copies=0,syncs=0;
  const value=a.model.getValue;
  a.model.getValue=()=>{copies++;return value();};
  f.win.ZanDesigner={getPendingPaths(){syncs++;return [];}};
  for(let i=0;i<40;i++){
    f.document.dispatch('beforeinput',{target,inputType:'insertText'});
    a.edit('draft '+i);
  }
  await drain();
  assert.deepEqual({copies,syncs,reads:f.calls.length},{copies:40,syncs:0,reads:1});
  assert.ok(a.tab.dirty && a.tab.agentReadPending && !a.tab.editIntent);
});

test('intent ends on blur, hidden page and root switch, and ignores late composition events',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),target=editorTarget(f);
  f.bindEditorInputIntent();
  const start=timeStamp=>f.document.dispatch('compositionstart',{target,timeStamp});
  start(1);await f.confirm(0);
  f.win.dispatch('blur');await drain();
  assert.deepEqual(f.reports.at(-1).paths,[]);await f.confirm(1);
  f.document.dispatch('beforeinput',{target,isComposing:true,inputType:'insertCompositionText',timeStamp:2});
  assert.equal(f.reports.length,2,'a late IME update must not re-arm a released lease');
  start(5);await f.confirm(2);
  f.document.dispatch('compositionend',{target,timeStamp:3});
  assert.ok(a.tab.editIntent);
  f.document.hidden=true;f.document.dispatch('visibilitychange');await drain();
  assert.ok(!a.tab.editIntent);await f.confirm(3);
  f.document.hidden=false;start(6);await f.confirm(4);
  const switching=f.ed.duringWorkspaceSwitch(async()=>true);
  await drain();
  assert.deepEqual(f.reports[5]?.paths,[]);
  await f.confirm(5);assert.equal(await switching,true);
  assert.ok(!a.tab.editIntent && !a.tab.dirty);
  assert.equal(f.document.activeElement,target);
});

test('an idle IME expires only after its last update and cannot clear the next dirty model',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=protectedWindow(),a=f.open('A.txt'),target=editorTarget(f);
  f.bindEditorInputIntent();
  f.document.dispatch('compositionstart',{target,timeStamp:1});await f.confirm(0);
  t.mock.timers.tick(25000);
  f.document.dispatch('compositionupdate',{target,timeStamp:25000});
  t.mock.timers.tick(6000);
  assert.ok(a.tab.editIntent);
  t.mock.timers.tick(25000);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt'],[]]);
  assert.equal(f.calls.length,0,'cancelled IME has no draft to compare');
  await f.confirm(1);
  f.document.dispatch('compositionstart',{target,timeStamp:57000});await f.confirm(2);
  a.edit('committed after admission');await drain();
  t.mock.timers.tick(60000);
  assert.ok(a.tab.dirty && !a.tab.editIntent);
  assert.equal(f.reports.length,3);
  assert.deepEqual(f.calls.map(x=>x.path),['A.txt']);
});

test('pending read survives a rejected transport without overlapping explicit disk checks',async()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  let reads=0;
  f.win.reply=(method,p)=>{
    if(method==='wb_stat_file')return {ok:true,path:p.path,exists:true};
    reads++;
    if(reads===1)return {ok:false,pendingSave:true,error:'busy'};
    if(reads===2)throw Error('offline');
    return version(p.path,'A');
  };
  a.edit('draft');await f.confirm(0);
  await f.ed.checkExternalChanges();await drain();
  assert.equal(reads,2);
  assert.ok(a.tab.dirty && a.tab.agentReadPending);
  await f.ed.checkExternalChanges(['A.txt']);await drain();
  assert.equal(reads,3);
  assert.ok(a.tab.dirty && !a.tab.agentReadPending && !a.tab.diskChanged);
});

test('persistent read failure keeps the original retry budget and one attempt per later focus',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=protectedWindow(),a=f.open('A.txt');
  f.open('other.txt');
  let reads=0;
  f.win.reply=(method,p)=>{
    if(method==='wb_stat_file')return {ok:true,path:p.path,exists:true};
    assert.equal(p.path,'A.txt');
    reads++;
    return Promise.reject(Error('offline'));
  };
  a.edit('draft');await f.confirm(0);
  for(const delay of [200,600,1600,4000]){
    const before=reads;
    f.ed.designerEditsChanged();await f.ed.checkExternalChanges();await drain();
    assert.equal(reads,before);
    t.mock.timers.tick(delay);await drain();
    assert.equal(reads,before+1);
  }
  assert.equal(reads,5);
  for(let i=0;i<10;i++)f.ed.designerEditsChanged();
  t.mock.timers.tick(60000);await drain();
  assert.equal(reads,5);
  await f.ed.checkExternalChanges();await drain();
  t.mock.timers.tick(60000);await drain();
  assert.equal(reads,6);
  assert.ok(a.tab.dirty && a.tab.agentReadPending && !a.tab.diskChanged);
  a.edit('A',1);await f.confirm(1);
  await f.ed.checkExternalChanges();await drain();
  assert.equal(reads,6,'undo retires the background comparison');
});

test('a retired admission read cannot overwrite or clear the next same-path draft',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),old=gate();
  let reads=0;
  f.win.reply=(method,p)=>{
    if(method==='wb_stat_file')return {ok:true,path:p.path,exists:true};
    if(++reads===1)return old.promise;
    if(reads===2)return {ok:false,pendingSave:true,error:'busy'};
    return version('A.txt','A',true);
  };
  a.edit('draft');await f.confirm(0);
  a.edit('A',1);await f.confirm(1);
  f.disposeTabs([a.tab],false);
  const b=f.open('A.txt');
  b.edit('other draft');await f.confirm(2);
  old.release(version('A.txt','obsolete'));await drain();
  assert.equal(reads,2);
  assert.ok(b.tab.dirty && !b.tab.diskChanged && b.tab.agentReadPending);
  f.open('other.txt');await f.ed.checkExternalChanges();await drain();
  assert.equal(reads,3);
  assert.ok(b.tab.diskChanged && b.tab.dirty && !b.tab.agentReadPending);
  assert.equal(b.model.getValue(),'other draft');
  assert.equal(b.tab.rawDigest,sha('A'));
});

test('pending dirty reads stay bounded across unchanged syncs, activation and concurrent focus',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),b=f.open('B.txt'),hold=gate();
  let reads=0;
  const fail={ok:false,pendingSave:true,error:'pending'};
  f.win.reply=(method,p)=>{
    if(method==='wb_stat_file')return {ok:true,path:p.path,exists:true,mtime:'1'};
    if(p.path==='A.txt')return [fail,hold.promise,version(p.path,'external')][reads++] || fail;
    return version(p.path,'A');
  };
  a.edit('dirty');await f.confirm(0);
  assert.ok(a.tab.dirty && a.tab.agentReadPending);
  for(let i=0;i<10;i++){f.ed.designerEditsChanged();await drain();}
  assert.equal(reads,1,'same set must not restart a failed read');
  f.activateTab(b.tab.path);await drain();
  assert.equal(reads,1,'activation only retries its own path');
  f.activateTab(a.tab.path);await drain();
  assert.equal(reads,2);
  const focus=Promise.all([f.ed.checkExternalChanges(),f.ed.checkExternalChanges()]);
  await drain();
  assert.equal(reads,2,'do not race an active readback');
  hold.release(fail);await focus;await drain();
  assert.equal(reads,2);
  f.state.activePath=b.tab.path;
  await f.ed.checkExternalChanges();await drain();
  assert.equal(reads,3);
  assert.ok(a.tab.dirty && a.tab.diskChanged && !a.tab.agentReadPending);
  assert.equal(a.tab.content,'dirty');
  await f.ed.checkExternalChanges();await drain();
  assert.equal(reads,3);
});

test('focus retries an unresolved readback for an inactive dirty tab only',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),b=f.open('B.txt');
  f.state.activePath='A.txt';
  let bReads=0;
  f.win.reply=(method,p)=>{
    if(method==='wb_read_file' && p.path==='B.txt') {
      bReads++;
      return bReads===1
        ? {ok:false,path:'B.txt',pendingSave:true,error:'temporary'}
        : version('B.txt','A');
    }
    if(method==='wb_read_file') return version(p.path,'A');
    if(method==='wb_stat_file') return {ok:true,path:p.path,exists:true,mtime:'7'};
    return {ok:true};
  };
  a.edit('draft');b.edit('draft');
  await f.confirm(0);await f.confirm(1);
  assert.equal(bReads,1,'the first registered readback must be attempted');
  assert.equal(b.tab.agentReadPending,true);
  await f.ed.checkExternalChanges();
  await drain();
  assert.equal(bReads,2,'focus must retry the inactive unresolved tab');
  assert.equal(b.tab.agentReadPending,false);
});

test('edit protection checks equal-time bytes after undo before the first acknowledgement',async()=>{
  const f=protectedWindow(),a=f.open('A.txt');
  a.tab.mtime='7';
  a.edit('draft');a.edit('A',1);
  await f.confirm(0);await f.confirm(1);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt'],[]]);
  assert.equal(f.calls.length,0,'undo releases the lease without a background read');
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,path:p.path,exists:true,mtime:'7'}:version(p.path,'A',true);
  await f.ed.checkExternalChanges();
  assert.deepEqual(f.calls.map(c=>c.method),['wb_stat_file','wb_read_file']);
  assert.equal(a.tab.rawDigest,sha('\ufeffA'));
  assert.ok(!a.tab.dirty && !a.tab.agentReadPending);
  assert.equal(a.model.getAlternativeVersionId(),1);
  await f.ed.checkExternalChanges();
  assert.equal(f.calls.length,3,'resume the stat fast path after verification');
});

test('edit protection keeps the latest snapshot visibly unconfirmed through delayed admission and failure',async()=>{
  const f=protectedWindow(),a=f.open('A.txt'),b=f.open('B.txt');
  f.document.activeElement=f.nodes.editorStatusCursor;
  a.edit('draft');const first=f.status();
  for(let i=0;i<100;i++)a.edit('later '+i);
  b.edit('second');
  assert.equal(f.reports.length,1);
  await f.confirm(0);
  const changed=f.status();
  await f.confirm(1,{ok:false,registered:false,conflicts:[],error:'transport'});
  const failed=f.status();
  assert.ok(f.messages.some(m=>m.includes('transport')));
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.txt','B.txt']).conflicts.length,2);
  const other=f.ed.prepareAgentCommit(f.root,['unrelated.txt']);
  assert.ok(other.ok);await f.ed.finishAgentCommit(other.ticket,'rejected');
  b.edit('A',1);
  await f.confirm(2);
  assert.deepEqual(f.reports.map(r=>r.paths),[['A.txt'],['A.txt','B.txt'],['A.txt']]);
  assert.equal(a.tab.content,'later 99');assert.equal(a.tab.rawDigest,sha('A'));
  assert.match(first,/编辑保护.*确认/);
  assert.match(changed,/编辑保护.*确认/);
  assert.match(failed,/编辑保护.*未确认/);
  assert.equal(f.status(),'');
  assert.equal(f.document.activeElement,f.nodes.editorStatusCursor);
});

test('edit protection retains the equal-time check for an undone tail behind a blocked large batch',async()=>{
  const f=protectedWindow(),hold=gate();
  const files=Array.from({length:130},(_,i)=>f.open(`src/t${i}.txt`));
  const last=files.at(-1);last.tab.mtime='7';
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,path:p.path,exists:true,mtime:'7'}:
    p.path===files[0].tab.path?hold.promise:version(p.path,'A',p.path===last.tab.path);
  for(const file of files)file.edit('draft');
  await f.confirm(0);await f.confirm(1);
  assert.deepEqual(f.reports[1].paths,files.map(t=>t.tab.path));
  assert.equal(f.calls.length,1);
  last.edit('A',1);await f.confirm(2);
  assert.equal(f.reports[2].paths.length,129);
  hold.release(version(files[0].tab.path,'A'));await drain();
  assert.equal(f.calls.length,129);
  assert.ok(files.slice(0,-1).every(t=>t.tab.dirty && !t.model.isDisposed() && !t.tab.diskChanged));
  await f.ed.checkExternalChanges();
  assert.equal(last.tab.rawDigest,sha('\ufeffA'));
  assert.equal(f.reports.length,3);
});

test('edit protection ignores a pre-edit read and keeps new input during the next focus check',async()=>{
  const f=protectedWindow(),a=f.open('A.txt','A',true),old=gate(),later=gate();
  a.tab.mtime='7';
  let reads=0;
  f.win.reply=(method,p)=>method==='wb_stat_file'?{ok:true,path:p.path,exists:true,mtime:'7'}:
    (++reads===1?old:later).promise;
  const pending=f.ed.checkExternalChanges(['A.txt']);await drain();
  assert.equal(reads,1);
  a.edit('draft');a.edit('A',1);
  await f.confirm(0);await f.confirm(1);
  old.release(version('A.txt','A',true));await pending;
  const focus=f.ed.checkExternalChanges();await drain();
  assert.equal(reads,2);
  a.edit('later input');
  later.release(version('A.txt','C'));await focus;
  await f.confirm(2,{ok:false,registered:true,conflicts:['A.txt']});
  assert.equal(a.model.getValue(),'later input');
  assert.equal(a.tab.savedContent,'A');assert.equal(f.saveBaseline(a.tab).expectedRaw,sha('\ufeffA'));
  assert.ok(a.tab.diskChanged && a.tab.dirty);
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.txt']).ok,false);
  assert.ok(f.calls.every(c=>c.expectedRoot===f.root && ['wb_stat_file','wb_read_file'].includes(c.method)));
});

test('edit protection on a cold model ignores old document and clear replies through the real bridge',async()=>{
  const f=protectedWindow(),a=f.open('cold.txt'),messages=[];
  for(let i=0;i<129;i++)f.open(`other${i}.txt`);
  await drain();
  assert.ok(a.model.isDisposed());
  assert.equal(f.reports.length,0);
  const invoke=f.win.zan.invoke;
  f.win.chrome.webview.postMessage=m=>messages.push(m);
  vm.runInNewContext(js('zan-bridge'),{window:f.win,document:f.document,setTimeout,clearTimeout,console});
  f.win.zan.invoke=invoke;
  const receive=f.win.__zan_editor_edits;
  const updates=()=>messages.filter(m=>m!=='zan-edits\thello').map(m=>JSON.parse(m.split('\t')[1])).filter(m=>m.type==='update');
  const receipt=async(seq,generation=2)=>{
    receive({generation,seq,ok:true,registered:true,conflicts:[]});await drain();
  };
  const model=f.getOrCreateModel(a.tab);
  model.edit('draft');
  assert.deepEqual(messages,['zan-edits\thello']);
  receive({type:'challenge',generation:2,ticket:'a'.repeat(32),root:f.root});
  receive({type:'ready',generation:2,retained:true});
  await receipt(1,1);
  assert.match(f.status(),/编辑保护.*确认/);
  assert.equal(f.calls.length,0);
  await receipt(1);
  model.edit('A',1);
  model.edit('new input');
  await receipt(2);
  await receipt(2); // duplicate clear must not acknowledge the new registration
  assert.match(f.status(),/编辑保护.*确认/);
  assert.equal(f.calls.length,1);
  await receipt(3);
  assert.deepEqual(updates().map(u=>[u.generation,u.seq,u.paths]),[[2,1,['cold.txt']],[2,2,[]],[2,3,['cold.txt']]]);
  assert.equal(f.status(),'');assert.equal(f.calls.length,2);
  assert.equal(a.tab.content,'new input');
  assert.ok(a.tab.dirty && !a.tab.diskChanged);
  assert.ok(f.messages.some(m=>m.includes('重载前')));
  assert.doesNotMatch(messages.join(''),/draft|new input/);
});

test('a rejected close batch keeps both drafts, identifies only the conflict and releases a clean sibling on undo',async()=>{
  const f=fixture(),a=f.open('A.zan'),b=f.open('B.zan','A',true);
  a.edit('first');b.edit('second');
  f.win.reply=()=>({ok:false,conflict:true,path:'B.zan',diskDigest:sha('A'),diskRawDigest:sha('A'),
    diskBom:false,error:'B.zan 已被外部修改'});
  f.tabs.requestClose(f.state.tabs);
  await f.nodes.tabCloseSave.onclick();
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].files[1].expectedRaw,sha('\ufeffA'));
  assert.equal(f.nodes.tabCloseDialog.open,true);
  assert.equal(f.state.tabs.length,2);
  assert.deepEqual([a.tab.content,b.tab.content],['first','second']);
  assert.ok(!a.tab.saveUncertain && !b.tab.saveUncertain,'confirmed rejection is not a lost receipt');
  assert.ok(!a.tab.diskChanged && b.tab.diskChanged);
  assert.match(f.nodes.tabCloseHint.textContent,/B\.zan.*单独保存/);
  assert.equal(f.document.activeElement,f.nodes.tabCloseCancel);
  f.nodes.tabCloseCancel.onclick();
  a.edit('A',1);
  assert.equal(a.tab.dirty,false);
  const plan=f.ed.prepareAgentCommit(f.root,['A.zan']);
  assert.ok(plan.ok);
  assert.equal(f.ed.prepareAgentCommit(f.root,['B.zan']).ok,false);
  await f.ed.finishAgentCommit(plan.ticket,'rejected');
  assert.equal(f.calls.length,1);
});

test('a probe rejection does not turn a concurrent undo into a stale lease or retry a write',async()=>{
  const f=fixture(),a=f.open('A.zan'),b=f.open('B.zan'),ack=gate();
  a.edit('draft');b.edit('save me');
  f.win.reply=()=>ack.promise;
  const saving=f.ed.saveAllFiles();await drain();
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.zan']).ok,false);
  a.edit('A',1);
  ack.release({ok:false,agentActive:true,error:'probe busy'});
  assert.equal(await saving,false);
  assert.equal(f.calls.length,1);
  assert.equal(a.tab.dirty,false);
  assert.ok(b.tab.dirty && !b.tab.saveUncertain);
  assert.equal(b.tab.digest,sha('A'));
});

test('save during close uses the submitted snapshot, keeps late typing and never closes a new tab',async()=>{
  const f=fixture(),a=f.open('A.zan'),b=f.open('B.zan'),ack=gate();
  a.edit('first');b.edit('second');
  f.win.reply=()=>ack.promise;
  f.tabs.requestClose(f.state.tabs);
  const closing=f.nodes.tabCloseSave.onclick();await drain();
  a.edit('after');const c=f.open('C.zan');c.edit('new');
  ack.release(saved(f.calls[0].files));await closing;
  assert.equal(f.calls.length,1);
  assert.deepEqual([a.tab.content,a.tab.savedContent,a.tab.dirty,b.tab.dirty,c.tab.dirty],['after','first',true,false,true]);
  assert.equal(f.state.tabs.length,3);
  assert.equal(f.state.activePath,'C.zan');
  assert.equal(f.nodes.tabCloseDialog.open,true);
  assert.match(f.nodes.tabCloseHint.textContent,/已保存.*新编辑/);
  assert.ok(f.nodes.tabCloseDiscard.disabled);
});

test('an unknown batch outcome still protects every buffer and never resubmits',async()=>{
  const f=fixture(),a=f.open('A.zan'),b=f.open('B.zan');
  a.edit('first');b.edit('second');
  f.win.reply=method=>method==='wb_read_file'?{ok:false,retry:true}:null;
  assert.equal(await f.ed.saveAllFiles(),false);
  assert.deepEqual(f.calls.map(c=>c.method),['wb_lsp_save_batch','wb_read_file']);
  a.edit('A',1);
  assert.ok(a.tab.saveUncertain && a.tab.dirty && b.tab.saveUncertain);
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.zan']).ok,false);
});

test('explicit ordinary batch rejection keeps drafts and prior uncertainty but releases an otherwise clean undo',async()=>{
  const f=fixture(),a=f.open('A.txt'),b=f.open('B.txt'),c=f.open('C.txt'),ack=gate();
  a.edit('one');b.edit('two');c.edit('three');c.tab.saveUncertain=true;
  f.win.reply=method=>method==='wb_read_file'?{ok:false,retry:true}:ack.promise;
  f.tabs.requestClose(f.state.tabs);
  const closing=f.nodes.tabCloseSave.onclick();await drain();
  a.edit('A',1);c.edit('A',1);
  ack.release({ok:false,saveRejected:true,error:'其他窗口正在编辑 B.txt'});await closing;
  assert.equal(f.calls.length,1);
  assert.ok(!a.tab.dirty && !a.tab.saveUncertain);
  assert.ok(b.tab.dirty && !b.tab.saveUncertain && b.tab.content==='two');
  assert.ok(c.tab.dirty && c.tab.saveUncertain);
  assert.equal(f.state.tabs.length,3);
  assert.ok(f.nodes.tabCloseDialog.open);
  assert.match(f.nodes.tabCloseHint.textContent,/其他窗口正在编辑 B\.txt/);
  f.nodes.tabCloseCancel.onclick();
  const plan=f.ed.prepareAgentCommit(f.root,['A.txt']);
  assert.ok(plan.ok);await f.ed.finishAgentCommit(plan.ticket,'rejected');
  assert.equal(f.ed.prepareAgentCommit(f.root,['C.txt']).ok,false);
});

for(const [label,reply] of [
  ['legacy error',{ok:false,error:'本组未提交'}],
  ['missing receipt',null],
  ['unconfirmed rollback',{ok:false,saveRejected:false,error:'回滚不完整'}],
  ['missing ok',{saveRejected:true}],
  ['string flag',{ok:false,saveRejected:'true'}],
  ['success with rejection',{ok:true,saveRejected:true}],
  ['failure with results',{ok:false,saveRejected:true,items:[]}],
  ['pending with rejection',{ok:false,saveRejected:true,pending:true}]
])test(`uncertain batch stays protected after undo without a definitive receipt (${label})`,async()=>{
  const f=fixture(),a=f.open('A.txt'),b=f.open('B.txt');
  a.edit('one');b.edit('two');
  f.win.reply=(method,p)=>method==='wb_read_file'?{ok:false,pendingSave:true}:
    reply?.ok?{...saved(p.files),...reply}:reply;
  assert.equal(await f.ed.saveAllFiles(),false);
  a.edit('A',1);b.edit('A',1);
  assert.ok(a.tab.dirty && a.tab.saveUncertain && b.tab.dirty && b.tab.saveUncertain);
  assert.equal(f.calls.filter(c=>c.op==='save').length,1);
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.txt']).ok,false);
});

test('detached child save honors explicit rejection and never reads a matching temporary copy as success',async()=>{
  const f=workspace([], {row:history(['app/A.zan'])},['app']);
  await f.init();const tab=f.state.tabs[0],model=f.getOrCreateModel(tab);
  model.edit('mine');f.calls.length=0;
  f.win.reply=(method,p)=>method==='wb_read_file'?version(p.path,'mine'):
    p.op==='inspect'?{ok:true,pending:false}:{ok:false,saveRejected:true,error:'写入被拒绝'};
  assert.equal(await f.ed.saveActiveFile(),false);
  assert.deepEqual(f.calls.map(c=>[c.method,c.editor]),[['wb_lsp_save_batch',false]]);
  assert.ok(tab.dirty && !tab.saveUncertain && tab.savedContent==='private buffer');
});

test('matching readbacks with an unfinished journal cannot certify an interrupted batch',async()=>{
  const f=fixture(),a=f.open('A.txt'),b=f.open('B.txt');
  a.edit('one');b.edit('two');
  f.win.reply=(method,p)=>method==='wb_read_file'?version(p.path,p.path==='A.txt'?'one':'two'):
    p.op==='inspect'?{ok:true,pending:true}:{ok:false,error:'写入失败'};
  assert.equal(await f.ed.saveAllFiles(),false);
  assert.deepEqual(f.calls.map(c=>c.op||c.path),['save','A.txt','B.txt','inspect']);
  assert.ok(a.tab.saveUncertain && b.tab.saveUncertain);
  assert.equal(a.tab.savedContent,'A');assert.equal(b.tab.savedContent,'A');
});

test('a newer deletion survives a late successful batch receipt without tainting its sibling',async()=>{
  const f=fixture(),a=f.open('A.txt'),b=f.open('B.txt'),ack=gate();
  a.edit('one');b.edit('two');f.win.reply=()=>ack.promise;
  const saving=f.ed.saveAllFiles();await drain();
  f.ed.onFileDeleted('A.txt',true);ack.release(saved(f.calls[0].files));
  assert.equal(await saving,false);
  assert.ok(a.tab.dirty && a.tab.diskChanged && a.tab.content==='one');
  assert.equal(a.tab.savedContent,'A');
  assert.ok(!b.tab.dirty && b.tab.savedContent==='two');
  assert.equal(f.ed.prepareAgentCommit(f.root,['A.txt']).ok,false);
  assert.equal(f.calls.length,1);
});

for(const batch of [false,true])test(`redo of a recovered conflict retains its raw base across an earlier undo save (${batch?'batch':'single'})`,async()=>{
  const f=fixture(),a=f.open('A.zan');
  // The clean model already has history before adopting the recovered draft.
  a.edit('older');a.edit('A');
  f.win.reply=()=>version('A.zan','A');
  await f.restoreDraft({root:f.root,path:'A.zan',content:'recovered',base:sha('A'),rawBase:sha('\ufeffA')},()=>true);
  a.edit('A',3);a.edit('older',2);
  assert.ok(!a.tab.recoveryBase);
  if(batch)f.open('B.zan').edit('other');
  const ack=gate();
  f.win.reply=()=>ack.promise;
  const saving=batch?f.ed.saveAllFiles():f.ed.saveActiveFile();await drain();
  const call=f.calls.at(-1);
  assert.equal((batch?call.files[0]:call).expectedRaw,sha('A'));
  if(batch){a.edit('A',3);a.edit('recovered',4);}
  ack.release(batch?saved(call.files):version('A.zan','older'));
  assert.equal(await saving,!batch);
  if(!batch){a.edit('A',3);a.edit('recovered',4);}
  assert.equal(a.tab.savedContent,'older');
  assert.equal(a.tab.content,'recovered');
  assert.equal(f.saveBaseline(a.tab).expectedRaw,sha('\ufeffA'));
  assert.equal(a.tab.diskChanged,true);
  assert.equal(f.calls.length,2);
});

test('confirmed close retires only the listed buffers, never a new buffer opened during the write',async()=>{
  const f=fixture(),ack=gate();
  f.open('A.txt').edit('first');f.open('B.txt').edit('second');
  f.win.reply=()=>ack.promise;
  f.tabs.requestClose(f.state.tabs);
  const closing=f.nodes.tabCloseSave.onclick();await drain();
  const c=f.open('C.txt');c.edit('new');
  ack.release(saved(f.calls[0].files));await closing;
  assert.equal(f.state.tabs.length,1);
  assert.equal(f.state.tabs[0],c.tab);
  assert.ok(c.tab.dirty && !f.nodes.tabCloseDialog.open);
});

test('a lost batch receipt reconciles BOM and later input once, a pending Agent ticket blocks the next save',async()=>{
  const f=fixture(),a=f.open('A.txt','A',true),b=f.open('B.txt'),ack=gate();
  a.edit('one\r\n');b.edit('two');
  f.win.reply=(method,p)=>method==='wb_read_file'?version(p.path,p.path==='A.txt'?'one\r\n':'two',p.path==='A.txt'):
    p.op==='inspect'?{ok:true,pending:false}:ack.promise;
  const saving=f.ed.saveAllFiles();await drain();a.edit('three');ack.release(null);
  assert.equal(await saving,false);
  assert.deepEqual([a.tab.savedContent,a.tab.content,a.tab.dirty,b.tab.dirty],['one\r\n','three',true,false]);
  assert.equal(f.saveBaseline(a.tab).expectedRaw,sha('\ufeffone\r\n'));
  const ticket=f.ed.prepareAgentCommit(f.root,['B.txt']);assert.ok(ticket.ok);
  b.edit('later');
  assert.equal(await f.ed.saveAllFiles(),false);
  await f.ed.finishAgentCommit(ticket.ticket,'rejected');
  assert.deepEqual(f.calls.map(c=>c.op||c.path),['save','A.txt','B.txt','inspect']);
});

// Share storage only for pages at the same origin. A port change carries
// just the host row. Keep the normal listing and guarded child reads.
const history=(tabs,pinned=[],activePath=tabs.at(-1)||'')=>({tabs,pinned,activePath});
function workspace(files,host={},projects=[],storage){
  const f=fixture(storage),key='zan_wb_state_v1::'+f.root.toLowerCase();
  f.win.reply=(method,p)=>{
    if(method==='wb_workspace_tabs'){
      if(p.action==='load')return host.load?.(p)??{ok:true,found:!!host.row,...(host.row||history([]))};
      if(host.save)return host.save(p);
      host.row=history([...p.tabs],[...p.pinned],p.activePath);
      return {ok:true};
    }
    if(method==='wb_list_files')return host.list||{ok:true,rootPath:f.state.workspaceRoot,saveBatch:true,
      restoreChildTabs:true,projects:projects.map(path=>({path})),files:files.map(path=>({path}))};
    if(method==='wb_read_file')return {...version(p.path,'private buffer'),restoredChild:!!p.restoreChild};
  };
  return {...f,local:()=>JSON.parse(f.storage.get(key)??'null'),seed:row=>f.storage.set(key,JSON.stringify(row)),
    saves:()=>f.calls.filter(c=>c.action==='save'),loads:()=>f.calls.filter(c=>c.action==='load'),
    paths:()=>Array.from(f.state.tabs,t=>t.path),flush:()=>f.ed.duringWorkspaceSwitch(()=>true)};
}

function versioned(row){
  const host={row,version:row?sha(JSON.stringify(row)):'',
    load(){return {ok:true,found:!!host.row,version:host.version,...(host.row||history([]))};},
    save(p){
      const next=history([...p.tabs],[...p.pinned],p.activePath);
      if(p.expectedVersion!==host.version && JSON.stringify(next)!==JSON.stringify(host.row))
        return {ok:false,changed:true,error:'历史已变化'};
      host.row=next;
      host.version=sha(JSON.stringify(host.row));
      return {ok:true,version:host.version};
    }};
  return host;
}

// Use a shared exclusive lock queue, including the asynchronous hand-off
// between browsing contexts. The callbacks come from editor.js.
function sharedLocks(...windows){
  let tail=Promise.resolve();
  const locks={request(key,run){
    assert.match(key,/^zan_wb_state_v1::/);
    return tail=tail.then(run);
  }};
  for(const f of windows)f.win.navigator={locks};
  return {hold(promise){tail=tail.then(()=>promise);}};
}

test('an explicit guide survives a switch that outlasts the origin lock, without reviving an old write',async()=>{
  await Promise.all(['native','local','new-local','new-native'].map(async mode=>{
    const files=['package.json','page.ts'],server='X:/server',host=versioned();
    const f=workspace(files,host),locks=sharedLocks(f),reply=f.win.reply;
    f.win.reply=(m,p)=>m==='wb_workspace_tabs' && (mode==='local' || p.expectedRoot===server)
      ? {ok:false,error:'profile unavailable'}:reply(m,p);
    const select=root=>f.ed.duringWorkspaceSwitch(async()=>{await f.ed.onWorkspaceChanged(root);return true;});
    await f.init();await f.flush();
    if(mode==='local')assert.equal(f.local()?.tabs,undefined);
    await f.ed.openFile('page.ts');await f.ed.openFile('package.json');await f.flush();
    const before=f.local(),writes=f.saves().length,hold=gate();
    locks.hold(hold.promise);
    files.push('Restore.md');
    assert.ok(await f.ed.openFile('Restore.md'));
    assert.ok(await select(server)); // Let the real bounded switch wait expire.
    hold.release();await drain();
    assert.deepEqual(f.local(),before);assert.equal(f.saves().length,writes);
    if(mode==='new-local')f.seed(history(['page.ts']));
    if(mode==='new-native')host.save({...history(['page.ts']),expectedVersion:host.version});
    assert.ok(await select(f.root));await f.flush();
    const expected=mode==='new-local'?['page.ts']:mode==='new-native'?before.tabs:files;
    assert.deepEqual(f.paths(),expected,mode);
    assert.equal(f.state.activePath,mode==='new-native'?'package.json':expected.at(-1),mode);
    assert.deepEqual(f.local().tabs,expected,mode);
    if(mode==='new-native')assert.deepEqual(host.row,history(['page.ts']));
    if(mode==='local')assert.equal(f.saves().length,0);
  }));
});

test('two pages at the same origin cannot replace the new pin order with a stale close-all',async()=>{
  const files=['A.txt','B.txt','C.txt'],store=new Map(),host=versioned(history(['A.txt']));
  const a=workspace(files,host,[],store),b=workspace(files,host,[],store);
  await Promise.all([a.init(),b.init()]);
  await a.ed.openFile('B.txt');
  const pin=a.state.tabs.pop();pin.pinned=true;a.state.tabs.unshift(pin);a.persistWorkspaceState();
  await a.flush();
  const winner=history(['B.txt','A.txt'],['B.txt'],'B.txt');
  b.ed.closeTab('A.txt');await b.flush();
  assert.deepEqual(a.local().tabs,winner.tabs);
  assert.deepEqual(a.local().pinned,winner.pinned);
  assert.deepEqual(host.row,winner);
  assert.equal(b.saves().length,0);
  assert.equal(b.state.tabs.length,0);
  await b.ed.openFile('C.txt');b.getOrCreateModel(b.state.tabs[0]).edit('keep typing');
  assert.equal(b.state.tabs[0].content,'keep typing');
  assert.deepEqual(a.local().tabs,winner.tabs);
  assert.ok(b.messages.some(m=>/变化|窗口|页面/.test(m)));
  assert.equal(a.saves().length,1);
});

test('same-origin pages serialize the local comparison before issuing RPCs, including on an unversioned host',async()=>{
  for(const host of [versioned(history(['A.txt'])),{row:history(['A.txt'])}]){
    const store=new Map(),files=['A.txt','B.txt'],a=workspace(files,host,[],store),b=workspace(files,host,[],store);
    const locks=sharedLocks(a,b);
    await Promise.all([a.init(),b.init()]);await Promise.all([a.flush(),b.flush()]);
    const hold=gate();locks.hold(hold.promise);
    await a.ed.openFile('B.txt');b.ed.closeTab('A.txt');
    const writing=Promise.all([a.flush(),b.flush()]);await drain();
    assert.deepEqual(a.local().tabs,['A.txt']);assert.equal(a.saves().length+b.saves().length,0);
    hold.release();await writing;
    assert.deepEqual(host.row,history(files));assert.deepEqual(a.local().tabs,files);
    assert.equal(a.saves().length,1);assert.equal(b.saves().length,0);
  }
});

test('a late native conflict cannot invalidate a different same-origin page’s newer local history',async()=>{
  const store=new Map(),files=['A.txt','B.txt','C.txt'],hold=gate(),host=versioned(history(['A.txt']));
  const a=workspace(files,host,[],store),b=workspace(files,host,[],store);
  sharedLocks(a,b);
  await a.init();await a.flush();host.save=()=>hold.promise;
  await a.ed.openFile('B.txt');const writing=a.flush();await drain();
  await b.init();await b.ed.openFile('C.txt');await drain();
  assert.deepEqual(b.local().tabs,files);
  hold.release({ok:false,changed:true});await writing;
  assert.deepEqual(b.local().tabs,files);
  b.changeRoot('X:/next');
});

test('a delayed origin lock from a retired workspace never changes its history or sends a save',async()=>{
  const host=versioned(history(['A.txt'])),f=workspace(['A.txt','B.txt'],host),locks=sharedLocks(f);
  await f.init();await f.flush();
  const hold=gate();locks.hold(hold.promise);
  await f.ed.openFile('B.txt');const switching=f.flush();await drain();
  f.changeRoot('X:/other');f.changeRoot(f.root);await f.init();
  hold.release();assert.equal(await switching,false);await f.flush();
  assert.deepEqual(f.local().tabs,['A.txt']);assert.deepEqual(f.paths(),['A.txt']);assert.equal(f.saves().length,0);
});

test('a save response cannot release a queued stale write before the next origin comparison',async()=>{
  const store=new Map(),files=['A.txt','B.txt','C.txt'],ack=gate(),hold=gate();
  const host=versioned(history(['A.txt'])),save=host.save,f=workspace(files,host,[],store),locks=sharedLocks(f);
  host.save=async p=>{await ack.promise;return save(p);};
  await f.init();await f.flush();
  await f.ed.openFile('B.txt');const writing=f.flush();await drain();
  assert.equal(f.saves().length,1);
  locks.hold(hold.promise);await f.ed.openFile('C.txt');
  const other=history(['B.txt'],['B.txt']);
  f.seed(other);ack.release();await drain();
  assert.equal(f.saves().length,1);
  hold.release();await writing;
  assert.deepEqual(f.local(),other);
  assert.equal(f.saves().length,1);assert.equal(f.state.activePath,'C.txt');
});

test('versioned writes never fall back to an unguarded save on a missing reply version or a blocked cache',async()=>{
  const host=versioned(history(['A.txt'])),f=workspace(['A.txt','B.txt','C.txt'],host);
  Object.defineProperty(f.win,'localStorage',{get(){throw Error('blocked');}});
  const original=host.version;host.save=()=>({ok:true});
  await f.init();await f.ed.openFile('B.txt');await f.flush();
  await f.ed.openFile('C.txt');await f.flush();
  assert.deepEqual(f.saves().map(c=>c.expectedVersion),[original,original]);
  assert.deepEqual(f.paths(),['A.txt','B.txt','C.txt']);
  assert.ok(f.messages.some(m=>/未能保存/.test(m)));
});

test('two origins bind the version seen by each page, drop queued stale saves and keep dirty input on conflict',async()=>{
  const files=['A.txt','B.txt','C.txt'],host=versioned(history(['A.txt'])),first=host.version;
  const a=workspace(files,host),b=workspace(files,host),hold=gate();
  await Promise.all([a.init(),b.init()]);
  await a.ed.openFile('B.txt');await a.flush();
  const save=host.save;
  host.save=async p=>{await hold.promise;return save(p);};
  b.ed.closeTab('A.txt');const flushing=b.flush();await drain();
  await b.ed.openFile('C.txt');b.getOrCreateModel(b.state.tabs[0]).edit('still mine');
  hold.release();await flushing;
  assert.deepEqual(a.saves().map(c=>c.expectedVersion),[first]);
  assert.deepEqual(b.saves().map(c=>c.expectedVersion),[first]);
  assert.deepEqual(host.row,history(['A.txt','B.txt']));
  assert.equal(b.state.tabs[0].content,'still mine');assert.ok(b.state.tabs[0].dirty);
  assert.equal(b.state.activePath,'C.txt');
  assert.equal(b.loads().length,1);
  const reopen=workspace(files,host,[],b.storage);
  await reopen.init();assert.deepEqual(reopen.paths(),['A.txt','B.txt']);
});

test('first create sends empty expectedVersion and the coalesced follow-up uses the returned version',async()=>{
  const host=versioned(),save=host.save,hold=gate(),f=workspace(['A.txt','B.txt','C.txt'],host);
  host.save=async p=>{await hold.promise;return save(p);};
  await f.init();const writing=f.flush();await drain();
  await f.ed.openFile('B.txt');await f.ed.openFile('C.txt');hold.release();await writing;
  assert.deepEqual(f.saves().map(c=>c.expectedVersion),['',sha(JSON.stringify(history(['A.txt'])))]);
  assert.deepEqual(host.row,history(['A.txt','B.txt','C.txt']));
  assert.ok(f.saves().every(c=>Object.keys(c).sort().join(',')===
    'action,activePath,expectedRoot,expectedVersion,method,pinned,tabs'));
});

test('A to B to A never borrows a late success version from a previous generation',async()=>{
  const host=versioned(history(['A.txt'])),hold=gate(),save=host.save,first=host.version;
  const f=workspace(['A.txt','B.txt','C.txt'],host);
  await f.init();host.save=()=>hold.promise;
  await f.ed.openFile('B.txt');const pending=f.flush();await drain();
  f.changeRoot('X:/other');await f.init();
  f.changeRoot(f.root);await f.init();
  host.save=save;hold.release({ok:true,version:sha('stale')});await pending;
  await f.ed.openFile('C.txt');await f.flush();
  assert.deepEqual(f.saves().map(c=>[c.expectedRoot,c.expectedVersion]),[[f.root,first],[f.root,first]]);
  assert.deepEqual(host.row,history(['A.txt','B.txt','C.txt']));
});

test('a real load timeout cannot seed the default page over history, even after a local watch update',async()=>{
  const files=['A.txt','B.txt','C.txt'],host=versioned(history(['B.txt','C.txt'],['B.txt']));
  const f=workspace(files,host),read=gate(),load=host.load;
  host.load=()=>read.promise;
  await f.init();assert.deepEqual(f.paths(),['A.txt']);
  f.state.watches=['private'];f.persistWorkspaceState();await f.flush();
  assert.equal(f.local()?.tabs,undefined);
  assert.deepEqual(f.local().watches,['private']);
  host.load=load;read.release(load());await drain();
  assert.deepEqual(f.paths(),['A.txt']);assert.equal(f.saves().length,0);
  const next=workspace(files,host,[],f.storage);await next.init();
  assert.deepEqual(next.paths(),['B.txt','C.txt']);assert.equal(next.state.activePath,'C.txt');
  assert.deepEqual(next.local().watches,['private']);
});

test('unknown host history never persists an automatic home, explicit opens, pins and closes still work',async()=>{
  for(const result of [{ok:false,error:'busy'},null,{ok:true,found:true,version:'',tabs:[],pinned:[],activePath:''}]){
    const host={load:async()=>result},f=workspace(['A.txt','B.txt'],host);
    await f.init();f.persistWorkspaceState();
    assert.equal(f.local()?.tabs,undefined);
    f.state.tabs[0].pinned=true;f.persistWorkspaceState();
    assert.deepEqual(f.local().pinned,['A.txt']);
    f.state.tabs[0].pinned=false;f.persistWorkspaceState();
    assert.deepEqual(f.local().pinned,[]);
    await f.ed.openFile('B.txt');assert.deepEqual(f.local().tabs,['A.txt','B.txt']);
    f.ed.closeTab('B.txt');f.ed.closeTab('A.txt');
    assert.deepEqual(f.local().tabs,[]);await f.flush();assert.equal(f.saves().length,0);
  }
});

test('new foreground input during failed load remains active and persists only metadata',async()=>{
  const read=gate(),host={load:()=>read.promise},f=workspace(['A.txt','B.txt'],host);
  const pending=f.init();await drain();await f.ed.openFile('B.txt');
  f.getOrCreateModel(f.state.tabs[0]).edit('private draft');
  const before=f.messages.length;read.release({ok:false});await pending;
  assert.equal(f.messages.length,before);assert.deepEqual(f.paths(),['B.txt']);
  assert.equal(f.state.tabs[0].content,'private draft');assert.ok(f.state.tabs[0].dirty);
  assert.deepEqual(f.local().tabs,['B.txt']);assert.doesNotMatch(JSON.stringify(f.local()),/private draft/);
  assert.equal(f.saves().length,0);
});

test('a new port restores the pinned order, selection and verified child paths without copying local debug state',async()=>{
  const host={},files=['A.txt','B.txt'],child='app/C.txt',row=history([child,...files],[child],'B.txt');
  const f=workspace(files,host,['app']);
  f.seed({...row,watches:['secret'],breakpoints:{'A.txt':[5]},bpOptions:{'a.txt':{5:'secret'}}});
  await f.init();await f.flush();
  assert.equal(f.loads().length,1);
  assert.deepEqual(f.local().watches,['secret']);
  assert.deepEqual(f.local().breakpoints,{'A.txt':[5]});
  assert.deepEqual(JSON.parse(JSON.stringify(f.saves())),[{method:'wb_workspace_tabs',expectedRoot:f.root,action:'save',...row}]);
  host.row.watches=['foreign'];
  const g=workspace(files,host,['app']);await g.init();await g.flush();
  assert.deepEqual(g.paths(),row.tabs);
  assert.equal(g.state.tabs[0].pinned,true);
  assert.equal(g.state.activePath,row.activePath);
  assert.deepEqual(g.local().watches,[]);
  assert.equal(g.calls.filter(c=>c.restoreChild==='app' && c.expectedRoot===g.root).length,1);
  assert.equal(g.saves().length,0);
});

test('existing local tabs win without writing them over a newer native record on return',async()=>{
  const host={row:history(['B.txt'])},f=workspace(['A.txt','B.txt'],host);
  f.seed(history(['A.txt']));
  await f.init();await f.flush();
  assert.deepEqual(f.paths(),['A.txt']);
  assert.equal(f.loads().length,1);assert.equal(f.saves().length,0);
  f.changeRoot('X:/other');await f.init();
  f.changeRoot(f.root);await f.init();await f.flush();
  assert.deepEqual(f.paths(),['A.txt']);
  assert.deepEqual(f.loads().map(c=>c.expectedRoot),[f.root,'X:/other',f.root]);
  assert.equal(f.saves().length,0);
  await f.ed.openFile('B.txt');await f.flush();
  assert.deepEqual(host.row,history(['A.txt','B.txt']));
});

test('a delayed native load cannot revive closed paths, replace input or take back focus',async()=>{
  const read=gate(),host={load:()=>read.promise},f=workspace(['A.txt','B.txt','C.txt'],host);
  const init=f.init();await drain();
  await f.ed.openFile('A.txt');f.ed.closeTab('A.txt');
  await f.ed.openFile('C.txt');f.getOrCreateModel(f.state.tabs.at(-1)).edit('mine');
  const focused=f.messages.filter(m=>m==='focus').length;
  read.release({ok:true,found:true,...history(['B.txt','A.txt'],['B.txt'])});await init;
  assert.deepEqual(f.paths(),['B.txt','C.txt']);
  assert.equal(f.state.activePath,'C.txt');
  assert.equal(f.state.tabs.at(-1).content,'mine');
  assert.equal(f.messages.filter(m=>m==='focus').length,focused);
  assert.equal(f.calls.filter(c=>c.path==='A.txt').length,1);
  assert.deepEqual(f.local().tabs,['B.txt','C.txt']);
});

test('A to B to A drops a late load even when the root matches again',async()=>{
  const read=gate(),host={load:()=>read.promise},f=workspace(['A.txt','B.txt'],host);
  const first=f.init();await drain();
  delete host.load;host.row=history(['B.txt']);
  f.changeRoot('X:/other');await f.init();
  f.changeRoot(f.root);await f.init();
  read.release({ok:true,found:true,...history(['A.txt'])});await first;await f.flush();
  assert.deepEqual(f.paths(),['B.txt']);
  assert.equal(f.calls.filter(c=>c.path==='A.txt').length,0);
  assert.equal(f.saves().length,0);
});

test('a quick switch waits for the foreground choice and preserves the pending native tabs',async()=>{
  const read=gate(),host={load:()=>read.promise},f=workspace(['A.txt','B.txt'],host);
  const init=f.init();await drain();
  await f.ed.openFile('B.txt');
  let switched=false;
  const switching=f.ed.duringWorkspaceSwitch(()=>{switched=true;return true;});
  await drain();assert.equal(switched,false);
  read.release({ok:true,found:true,...history(['A.txt'],['A.txt'])});
  await init;assert.ok(await switching);
  assert.deepEqual(host.row,history(['A.txt','B.txt'],['A.txt']));
});

test('a late save cannot flush an old selection into a reopened root or notify its new window',async()=>{
  const ack=gate(),host={save:()=>ack.promise},f=workspace(['A.txt','B.txt'],host);
  await f.init();const switching=f.flush();await drain();
  await f.ed.openFile('B.txt');
  f.changeRoot('X:/other');host.row=history(['B.txt']);await f.init();
  f.changeRoot(f.root);await f.init();
  ack.release({ok:false,error:'stale failure'});assert.equal(await switching,false);
  assert.equal(f.saves().length,1);
  assert.ok(!f.messages.includes('stale failure'));
  assert.equal(f.state.activePath,'B.txt');
});

test('unavailable local storage still restores native history, explicit last close records an empty set',async()=>{
  const host={row:history(['B.txt'])},f=workspace(['A.txt','B.txt'],host);
  Object.defineProperty(f.win,'localStorage',{get(){throw Error('denied');}});
  await f.init();assert.deepEqual(f.paths(),['B.txt']);
  f.ed.closeTab('B.txt');await f.flush();
  assert.deepEqual(host.row,history([]));assert.equal(f.saves().length,1);
});

test('failed listing, empty startup and unsupported hosts never clear existing native state',async()=>{
  for(const host of [{row:history(['B.txt']),list:{ok:false}},{row:history(['gone.txt'])},
    {load:()=>({ok:false,error:'unsupported'})}]){
    const f=workspace(host.load?['A.txt']:[],host);await f.init();await f.flush();
    if(host.load)assert.deepEqual(f.paths(),['A.txt']);
    assert.equal(f.saves().length,0);assert.deepEqual(f.messages.filter(m=>m!=='focus'),[]);
  }
});

test('invalid history paths and transient initialization empties never reach native storage',async()=>{
  const host={row:history(['A.txt'])},f=workspace(['A.txt','B.txt'],host);
  f.seed(history(['old.txt']));
  host.list={ok:false};await f.init();f.persistWorkspaceState();await f.flush();
  assert.equal(f.saves().length,0);
  const g=workspace(['A.txt','B.txt'],host);delete host.list;
  await g.init();await g.ed.openFile('B.txt');
  for(const path of ['../C.txt','X:/outside.txt','/absolute','bad\\path','zan-builtin:/x','./alias','a//b','bad\nname'])
    g.state.tabs.push({path,pinned:true});
  g.persistWorkspaceState();await g.flush();
  assert.deepEqual(host.row,history(['A.txt','B.txt']));
});

test('one in-flight save coalesces changes, switch and explicit exit drain only the last snapshot',async()=>{
  const ack=gate(),host={save:()=>ack.promise},f=workspace(['A.txt','B.txt','C.txt'],host);
  await f.init();const switched=f.flush();await drain();
  assert.equal(f.saves().length,1);
  await f.ed.openFile('B.txt');await f.ed.openFile('C.txt');
  for(let i=0;i<20;i++)f.activateTab(i%2?'B.txt':'C.txt');
  assert.equal(f.saves().length,1);
  ack.release({ok:true});assert.ok(await switched);
  assert.deepEqual(f.saves().map(c=>c.activePath),['A.txt','B.txt']);
  f.activateTab('A.txt');f.activateTab('C.txt');
  let approved=false;f.ed.requestExit(()=>{approved=true;},()=>({text:'',attachments:[]}));
  await drain();assert.ok(approved);
  assert.deepEqual(f.saves().map(c=>c.activePath),['A.txt','B.txt','C.txt']);
});

test('a user edit while the exit snapshot is pending cancels approval',async()=>{
  const ack=gate(),host={save:()=>ack.promise},f=workspace(['A.txt'],host);
  await f.init();let approved=false;
  f.ed.requestExit(()=>{approved=true;},()=>({text:'',attachments:[]}));
  await drain();assert.equal(f.saves().length,1);assert.equal(approved,false);
  const tab=f.state.tabs[0];f.getOrCreateModel(tab).edit('new input');
  ack.release({ok:true});await drain();
  assert.equal(approved,false);
  assert.ok(tab.dirty && tab.content==='new input');
  assert.ok(f.messages.some(m=>/已变化/.test(m)));
});

test('native limits preserve active and pinned paths in order, full local history stays intact',async()=>{
  for(const name of ['x','长'.repeat(150)]){
    const files=Array.from({length:300},(_,i)=>`${i}/${name}.txt`),row=history(files,files.slice(0,8));
    const host={},f=workspace(files,host);f.seed(row);await f.init();await f.flush();
    assert.deepEqual(f.paths(),files);assert.deepEqual(f.local().tabs,files);
    assert.equal(f.saves().length,1);
    assert.ok(host.row.tabs.length<=256 && host.row.tabs.length>120);
    if(name==='x')assert.equal(host.row.tabs.length,256);
    assert.equal(host.row.activePath,files.at(-1));assert.equal(host.row.tabs.at(-1),files.at(-1));
    assert.deepEqual(host.row.pinned,row.pinned);
    assert.ok(Buffer.byteLength(JSON.stringify({key:'0'.repeat(64),...host.row}))<=131072);
    assert.ok(f.messages.some(m=>/跨端口/.test(m)));
  }
});
