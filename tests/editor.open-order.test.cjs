// node --test tests/editor.open-order.test.cjs
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {setImmediate:drain}=require('node:timers/promises');
const source=fs.readFileSync(path.join(__dirname,'../web/editor.js'),'utf8');

// Run the real open/activate paths and model listener. Release host replies in
// arbitrary order and record even a transient activation or history write.
function fixture(ready=true) {
  const reads=[],events=[],document=new EventTarget();
  document.getElementById=()=>null;
  const win={location:{href:'http://127.0.0.1/'},addEventListener(){},
    ZanWorkspace:{indent:()=>({})},ZanIntelliSense:{sdkFile:()=>null,bindModelPath(){}},
    ZanHistory:{create:()=>({bind(){},edited(){},capture(){},commit(){events.push('history');}})},
    ZanMarkdown:{create:()=>({focus(){events.push('focus');}})},
    ZanLocalAgent:{capture:e=>events.push('record '+e.path)},
    zan:{invoke(method,{path}) {
      if (method==='wb_read_file') return new Promise(resolve=>reads.push({path,
        release:(content=path)=>resolve(content===null?{ok:false}:{ok:true,path,content})}));
    }}};
  const ctx=vm.createContext({window:win,document,URL,AbortController,performance});
  for (const name of ['editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8'),ctx,{filename:name+'.js'});
  }
  vm.runInContext(source.replace('global.ZanEditor = {',`
    renderTabs=renderProblemsPanel=renderSymbolsPanel=revealActiveTab=checkTabExternalChange=
      updateStatusBar=syncEditorEdits=scheduleLspChange=invalidateDiagnostics=syncLspOpen=
      applyDiagnosticsToModel=appendRunOutput=()=>{};
    indexTab=tab=>global.log('index '+tab.path);
    renderEditorSurface=()=>global.log('show '+state.activePath);
    jumpToCursor=(line,col)=>global.log('jump '+line+':'+col);
    global.fixture={state,activateTab,markEditorReady,getOrCreateModel,beginTabRestore,readFileTab,
      changeRoot(root){state.workspaceRoot=root;workspaceRevision++;}};
    global.ZanEditor = {`),ctx);
  win.log=e=>events.push(e);
  const {state,activateTab,markEditorReady,getOrCreateModel}=win.fixture;
  state.workspaceRoot='X:/one';
  function start() {
    state.monaco={Uri:{file:p=>p},editor:{getModel:()=>null,createModel(text){
      let changed;
      return {updateOptions(){},getValue:()=>text,isDisposed:()=>false,onDidChangeContent(fn){changed=fn;},
        edit(value,isUndoing=false){text=value;changed({changes:[],isUndoing});}};
    }}};
    state.editor={saveViewState:()=>({}),getModel:()=>state.modelsByKey[state.activePath.toLowerCase()]};
    markEditorReady();
  }
  if (ready) start();
  function add(path) {
    const tab={path,content:path,savedContent:path,dirty:false};
    state.tabs.push(tab);
    return getOrCreateModel(tab);
  }
  return {...win.fixture,open:win.ZanEditor.openFile,add,start,reads,events,activateTab,
    input:(type,key)=>document.dispatchEvent(Object.assign(new Event(type),{key}))};
}

test('late tree read cannot replace a newer tab, even after edit and undo',async()=>{
  const f=fixture();
  const model=f.add('B.zan');
  const pending=f.open('A.zan');
  f.activateTab('B.zan');
  model.edit('draft');
  const before=f.events.slice();
  f.reads[0].release();
  assert.equal(await pending,false);
  assert.deepEqual(f.events,before);
  assert.equal(f.state.activePath,'B.zan');
  assert.equal(f.state.tabs.length,1);
  assert.equal(f.state.tabs[0].content,'draft');
  const next=f.open('C.zan');
  model.edit('another draft');
  model.edit('B.zan',true);
  assert.equal(f.state.tabs[0].dirty,false);
  f.reads[1].release();
  assert.equal(await next,false);
  assert.deepEqual(f.events,before);
});

test('existing tab wins over a pending read, sequential opens and explicit positions still work',async()=>{
  const f=fixture();
  f.add('B.zan');
  const first=f.open('A.zan');
  assert.equal(await f.open('B.zan',2,5),true);
  f.reads[0].release();
  assert.equal(await first,false);
  const next=f.open('A.zan',8,4);
  f.input('keydown','Control');
  f.reads[1].release();
  assert.equal(await next,true);
  assert.equal(f.state.tabs.length,2);
  assert.deepEqual(f.events.filter(e=>e.startsWith('jump')),['jump 2:5','jump 8:4']);
});

test('A/B/A distinguishes requests, failed or cancelled B never revives A',async()=>{
  const f=fixture();
  const first=f.open('A.zan',1),middle=f.open('B.zan'),last=f.open('A.zan',7,4);
  f.reads[0].release('older');
  assert.equal(await first,false);
  f.reads[2].release('newer');
  assert.equal(await last,true);
  f.reads[1].release();
  assert.equal(await middle,false);
  assert.equal(f.state.tabs[0].content,'newer');
  assert.deepEqual(f.events,['index A.zan','show A.zan','jump 7:4','record A.zan','history']);
  for (const guard of [null,()=>false]) {
    const a=f.open('C.zan'),b=f.open('D.zan',1,1,false,guard);
    f.reads.at(-1).release(guard?'D':null);
    assert.equal(await b,false);
    f.reads.at(-2).release();
    assert.equal(await a,false);
    assert.equal(f.state.activePath,'A.zan');
  }
});

test('focus, input and direct reselection supersede an open without a path change',async()=>{
  const f=fixture();
  f.add('B.zan');
  f.activateTab('B.zan');
  for (const type of ['pointerdown','input','keydown','reselect']) {
    const pending=f.open('A.zan');
    if (type==='reselect') f.activateTab('B.zan'); else f.input(type);
    f.reads.at(-1).release();
    assert.equal(await pending,false,type);
  }
  assert.equal(f.state.tabs.length,1);
});

test('pre-Monaco choices keep original order and workspace, including guarded opens',async()=>{
  const f=fixture(false);
  const a=f.open('A.zan'),b=f.open('B.zan',1,1,false,()=>({line:8,column:3}));
  f.start();await drain();
  assert.deepEqual(f.reads.map(r=>r.path),['B.zan']);
  f.reads[0].release();
  assert.equal(await a,false);
  assert.equal(await b,true);
  assert.ok(f.events.includes('jump 8:3'));
  const g=fixture(false);
  const stale=g.open('old.zan');
  g.changeRoot('X:/two');g.changeRoot('X:/one');g.start();
  await drain();
  assert.equal(g.reads.length,0);
  assert.equal(await stale,false);
});

test('restore reads and background model edits leave foreground navigation intact',async()=>{
  const f=fixture();
  const other=f.add('Other.zan');
  const restore=f.beginTabRestore(null,0);
  const visible=f.open('A.zan'),background=f.readFileTab('B.zan',f.state.workspaceRoot,0);
  other.edit('background');
  f.reads[1].release();assert.equal((await background).path,'B.zan');
  assert.equal(restore.reads.size,1);
  f.reads[0].release();assert.equal(await visible,true);
  assert.equal(restore.reads.size,0);
  assert.equal(f.state.activePath,'A.zan');
  const old=f.open('C.zan');
  f.changeRoot('X:/two');f.changeRoot('X:/one');
  f.reads[2].release();assert.equal(await old,false);
});
