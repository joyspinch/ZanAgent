// node --test tests/editor.close-index.test.cjs
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {setImmediate:drain} = require('node:timers/promises');

const more = 'src/Product.More.zan', page = 'src/Page.zan';
const saved = 'partial class Product { public int Color; public string Pick(string code) { return code; } }';
const draft = saved.replace('Color','Ghost').replace('Pick','Other');
const caller = 'class Page { void Run(Product p) { p.Color = 1; p.Pick("x"); p.Pick(1); } }';

// Keep the model listener, debounce, close dialog, project index and binding graph.
// Control only Monaco, the renderer, the clock and the host replies.
function fixture() {
  const timers = new Map(), calls = [], writes = [], nodes = {};
  function element() {
    return {style:{},classList:{remove(){}},addEventListener(){},replaceChildren(){},focus(){},
      showModal(){this.open=true;},close(){this.open=false;}};
  }
  for (const id of ['tabMenu','tabCloseDialog','tabCloseList','tabCloseSave','tabCloseDiscard','tabCloseCancel',
    'tabCloseHint','tabCloseTitle','modalPublishStudio','modalProjectConfig','pubStudioLog','classFilter']) nodes[id]=element();
  nodes.modalPublishStudio.style.display='none';
  const document = {getElementById:id=>nodes[id],addEventListener(){},createElement:element};
  const win = {location:{href:'http://127.0.0.1/'},addEventListener(){},ZanWorkspace:{indent:()=>({})},
    ZanMarkdown:{create:()=>({changed(){},activate(){},focus(){}})},
    ZanHistory:{create:()=>({bind(){},detach(){},edited(){},removeIf(){},reset(){}})},
    zan:{invoke(method,p){calls.push([method,p.path]);return win.reply?.(method,p);}}};
  const ctx = vm.createContext({window:win,document,URL,performance,queueMicrotask,requestAnimationFrame:()=>1,
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn)});
  for (const name of ['zan-tabs','zan-relations','zan-builtins','zan-intellisense-catalog','zan-intellisense-docs','zan-intellisense-providers','zan-intellisense','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai','editor']) {
    const js=fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8');
    vm.runInContext(js.replace('global.ZanEditor = {',`
      projectDirs=new Set(['other']);
      clearReferences=()=>{};
      renderBreakpoints=renderDebugPanel=renderRunControls=openInitialOrPersistedFiles=()=>{};
      global.fixture={state,getOrCreateModel,checkTabExternalChange,onWorkspaceChanged,flushPendingIndexEdits,
        mount(bar){return tabActions=global.ZanTabs.create({bar,tabs:()=>state.tabs,active:getActiveTab,
          dispose:disposeTabs,notify() {}});}};
      global.ZanEditor = {`),ctx,{filename:name+'.js'});
  }
  const {state,getOrCreateModel,mount}=win.fixture, tabs=mount(element());
  const intel=win.ZanIntelliSense, rel=win.ZanRelations, ed=win.ZanEditor;
  state.workspaceRoot='X:/project';
  state.monaco={Uri:{file:p=>p},editor:{getModel:()=>null,setModelMarkers(){},createModel(value){
    let changed, disposed=false;
    return {getValue:()=>value,isDisposed:()=>disposed,dispose(){disposed=true;},updateOptions(){},deltaDecorations:()=>[],
      onDidChangeContent(fn){changed=fn;},edit(text,isUndoing){value=text;changed({isUndoing,changes:[]});}};
  }}};
  const put=intel.indexWorkspaceFile;
  intel.indexWorkspaceFile=(p,text,...rest)=>{writes.push([p,text]);return put(p,text,...rest);};
  function open(path,source) {
    const tab={path,name:path.split('/').pop(),content:source,savedContent:source,dirty:false};
    state.tabs.push(tab);
    state.activePath=path;
    put(path,source);
    const model=getOrCreateModel(tab);
    return {tab,model,edit:text=>model.edit(text,false),undo:()=>model.edit(source,true)};
  }
  function tick(tab) {
    const fn=tab.changeTimer;
    assert.equal(timers.get(fn),280);
    timers.delete(fn);
    return fn();
  }
  put('src/Product.zan','partial class Product { public int Stock; public int Pick(int id) { return id; } }');
  put(page,caller);
  const position={lineNumber:1,column:caller.indexOf('Color')+1};
  const model={getValue:()=>caller,getVersionId:()=>1,getLineContent:()=>caller,
    getWordUntilPosition:()=>({word:'',startColumn:position.column,endColumn:position.column}),
    getWordAtPosition:({column})=>{
      const word=/^\w+/.exec(caller.slice(column-1))?.[0];
      return word && {word,startColumn:column,endColumn:column+word.length};
    }};
  intel.bindModelPath(model,page);
  const monaco={Range:class {},languages:{CompletionItemKind:{Method:0,Field:3},CompletionItemInsertTextRule:{InsertAsSnippet:4}}};
  const labels=()=>Array.from(intel.provideCompletions(monaco,model,position,[]).suggestions,s=>s.label).sort();
  const definitions=token=>Array.from(intel.definitionAt(model,{lineNumber:1,column:caller.indexOf(token)+1}),d=>d.path);
  const hit=token=>rel.at({path:page,line:1,column:caller.indexOf(token)+1})?.symbol;
  const names=()=>Array.from(intel.searchSymbols('Product.'),s=>s.name).sort();
  return {win,state,ed,tabs,open,tick,hit,names,labels,definitions,timers,calls,writes,rel,nodes};
}

test('undo and close before the 280ms callback restores the physical part and both overloads immediately',async()=>{
  const f=fixture();
  f.open(page,caller);
  const part=f.open(more,saved);
  part.edit(draft);
  await f.tick(part.tab);
  assert.deepEqual(f.labels(),['Ghost','Other','Pick','Stock']);
  assert.deepEqual(f.names(),['Ghost','Other','Pick','Stock']);
  assert.equal(f.hit('Pick("x")'),undefined);
  part.undo();
  const pending=part.tab.changeTimer;
  assert.equal(part.tab.dirty,false);
  assert.equal(f.timers.get(pending),280);
  f.writes.length=0;
  f.ed.closeTab(more);
  assert.ok(part.model.isDisposed());
  assert.ok(!f.timers.has(pending));
  assert.equal(f.state.activePath,page);
  assert.equal(f.rel.sourceOf(more),saved);
  assert.deepEqual(f.labels(),['Color','Pick','Stock']);
  assert.deepEqual(f.names(),['Color','Pick','Pick','Stock']);
  assert.equal(f.hit('Color').path,more);
  for (const [token,target] of [['Pick("x")',more],['Pick(1)','src/Product.zan']]) {
    assert.deepEqual(f.definitions(token),[target]);
    const symbol=f.hit(token);
    assert.equal(symbol.path,target);
    const refs=f.rel.at(symbol).incoming;
    assert.equal(refs.length,1);
    assert.equal(refs[0].site.path,page);
    assert.equal(refs[0].site.column,caller.indexOf(token)+1);
  }
  assert.deepEqual(f.writes,[[more,saved]]);
  assert.deepEqual(f.calls,[['wb_lsp_close',more]]);
});

test('cancel protects the dirty model; discard indexes only its saved baseline',async()=>{
  const f=fixture(), part=f.open(more,saved);
  part.edit(draft);
  await f.tick(part.tab);
  part.edit(draft+' ');
  f.ed.closeTab(more);
  assert.ok(f.nodes.tabCloseDialog.open);
  f.nodes.tabCloseCancel.onclick();
  assert.equal(part.tab.content,draft+' ');
  assert.ok(f.timers.has(part.tab.changeTimer));
  assert.equal(f.rel.sourceOf(more),draft);
  f.ed.closeTab(more);
  f.nodes.tabCloseDiscard.onclick();
  assert.equal(f.rel.sourceOf(more),saved);
  assert.equal(f.state.tabs.length,0);
});

test('batch close repairs only stale parts and leaves other unsaved work pending',async()=>{
  const f=fixture(), a=f.open(more,saved), b=f.open('src/B.zan','class B {}');
  const clean=f.open('src/C.zan','class C {}'), keep=f.open('src/Keep.zan','class Keep {}');
  a.edit(draft); await f.tick(a.tab); a.undo();
  b.edit('class Dirty {}'); await f.tick(b.tab);
  keep.edit('class Unsaved {}');
  const pending=keep.tab.changeTimer;
  f.writes.length=0;
  f.tabs.requestClose([a.tab,b.tab,clean.tab]);
  f.nodes.tabCloseDiscard.onclick();
  assert.deepEqual(f.writes,[[more,saved],[b.tab.path,b.tab.savedContent]]);
  assert.equal(f.state.tabs.length,1);
  assert.equal(f.state.tabs[0],keep.tab);
  assert.equal(keep.tab.content,'class Unsaved {}');
  assert.ok(keep.tab.dirty && f.timers.has(pending));
});

test('clean deletion by tree, background notification or stat never republishes the removed part',async()=>{
  for (const mode of ['tree','background','stat']) {
    const f=fixture(), part=f.open(more,saved);
    part.edit(draft); await f.tick(part.tab); part.undo();
    f.writes.length=0;
    if (mode==='stat') {
      f.win.reply=()=>({ok:true,path:more,exists:false});
      await f.win.fixture.checkTabExternalChange(part.tab);
    } else f.ed.onFileDeleted(more,mode==='background');
    assert.equal(f.rel.sourceOf(more),undefined);
    assert.deepEqual(f.writes,[],mode);
    assert.equal(f.state.tabs.length,0);
  }
});

test('deletion during an edit keeps the draft until discard and never restores missing disk content',async()=>{
  const f=fixture(), part=f.open(more,saved);
  part.edit(draft);
  f.ed.onFileDeleted(more,true);
  assert.ok(part.tab.dirty && part.tab.diskChanged && !part.model.isDisposed());
  assert.equal(f.rel.sourceOf(more),draft);
  f.win.reply=()=>({ok:false,missing:true});
  f.ed.closeTab(more);
  f.nodes.tabCloseDiscard.onclick();
  await drain();
  assert.equal(f.rel.sourceOf(more),undefined);
  assert.ok(f.calls.some(([op])=>op==='wb_read_file'));
});

test('closing clean tabs with no timer or an already flushed undo never reindexes',()=>{
  const f=fixture(), a=f.open(more,saved), b=f.open('src/B.zan','class B {}');
  a.edit(draft); f.win.fixture.flushPendingIndexEdits(); a.undo(); f.win.fixture.flushPendingIndexEdits();
  assert.ok(a.tab.changeTimer && !b.tab.changeTimer);
  f.writes.length=0;
  const revision=f.rel.revision;
  f.tabs.requestClose([a.tab,b.tab]);
  assert.equal(f.rel.revision,revision);
  assert.deepEqual(f.writes,[]);
});

test('switching roots cancels the old undo without publishing it over the new project',async()=>{
  const f=fixture(), part=f.open(more,saved);
  part.edit(draft); await f.tick(part.tab); part.undo();
  const pending=part.tab.changeTimer;
  f.writes.length=0;
  await f.win.fixture.onWorkspaceChanged('X:/next');
  assert.ok(!f.timers.has(pending));
  assert.deepEqual(f.writes,[]);
  assert.equal(f.rel.sourceOf(more),undefined);
  f.open(more,'class NewProject {}');
  await pending();
  assert.equal(f.rel.sourceOf(more),'class NewProject {}');
});
