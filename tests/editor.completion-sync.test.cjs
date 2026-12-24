// node --test tests/editor.completion-sync.test.cjs
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {setImmediate: drain} = require('node:timers/promises');

const source = name => fs.readFileSync(path.join(__dirname, '../web', name+'.js'), 'utf8');
const getter = name => `public class Factory {\n    public ${name}Row Get() { return new ${name}Row(); }\n}`;
const caller = `class Page {
    void Run(Factory f) {
        var a=f.Get();
        a.Save();
        var first=Show(a.Key);
    }
    public int Show(int n) { return n; }
    public string Show(string s) { return s; }
}`;
const position = {lineNumber:4, column:11, equals:p=>p===position};
const hint = {lineNumber:5, column:29, equals:p=>p===hint};

// Keep the product provider, incremental document sync, local type inference and
// item conversion. Control just the editor surface, clock and remote snapshots.
function fixture() {
  const timers = new Set();
  let now=0, provider, signatureProvider;
  async function advance(ms) {
    const end=now+ms;
    await drain();
    for (;;) {
      const next=[...timers].sort((a,b)=>a.at-b.at)[0];
      if (!next || next.at>end) break;
      timers.delete(next);
      now=next.at;
      next.fn();
      await drain();
    }
    now=end;
  }
  const ui={visible:true, focus:true, position, refreshes:0};
  const win={location:{href:'http://127.0.0.1/'}, ZanMarkdown:{create:()=>({})}, ZanHistory:{create:()=>({})}};
  const context=vm.createContext({window:win, URL, queueMicrotask, performance,
    document:{addEventListener(){}, getElementById:id=>id==='monacoEditorContainer' ?
      {querySelector:()=>({offsetHeight:ui.visible?100:0})} : null},
    getComputedStyle:()=>({visibility:ui.visible?'visible':'hidden'}),
    setTimeout(fn,ms){const timer={fn,at:now+ms};timers.add(timer);return timer;},
    clearTimeout:timer=>timers.delete(timer)});
  for (const name of ['zan-documents','zan-relations','zan-actions','zan-builtins','zan-intellisense-catalog','zan-intellisense-docs','zan-intellisense-providers','zan-intellisense','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai','editor']) {
    vm.runInContext(source(name).replace('global.ZanEditor = {', `
      projectDirs=new Set(['other']);
      global.fixture={state,registerZanMonacoLanguage,scheduleLspChange,flushPendingIndexEdits,detachDocument,
        switchRoot(){state.workspaceRoot='X:/next';workspaceRevision++;}};
      global.ZanEditor = {`),context,{filename:name+'.js'});
  }
  const {state,registerZanMonacoLanguage,scheduleLspChange,flushPendingIndexEdits,detachDocument}=win.fixture;
  const registrations=api=>new Proxy(api,{get:(obj,k)=>obj[k] || (()=>{})});
  const monaco=state.monaco={Range:class {},editor:registrations({}),languages:registrations({
    CompletionItemKind:{Method:0,Field:3,Property:9},CompletionItemInsertTextRule:{InsertAsSnippet:4},
    registerCompletionItemProvider(lang,p){if(lang==='zan'&&!provider)provider=p;},
    registerSignatureHelpProvider(lang,p){if(lang==='zan'&&!signatureProvider)signatureProvider=p;}
  })};
  registerZanMonacoLanguage(monaco);
  state.lspStatus={warmed:true,incrementalSync:true};
  state.workspaceRoot='X:/example';
  const page={path:'Page.zan',content:caller}, factory={path:'Factory.zan',content:getter('Stock')};
  const model={getVersionId:()=>7, getValue:()=>caller, isDisposed:()=>false,
    getLineContent:n=>caller.split('\n')[n-1],getWordAtPosition:()=>({word:'Save',startColumn:11,endColumn:15}),
    getWordUntilPosition:()=>({word:'',startColumn:11,endColumn:11})};
  state.tabs=[page,factory];
  state.activePath=page.path;
  state.modelsByKey['page.zan']=model;
  const intel=win.ZanIntelliSense;
  intel.bindModelPath(model,page.path);
  for (const name of ['Stock','Color']) {
    intel.indexWorkspaceFile(name+'Row.zan',`public class ${name}Row {
    public ${name==='Stock'?'int':'string'} Key;
    public int ${name};
    public void Save() {}
}`);
  }
  const calls=[], remote={text:factory.content,version:6};
  win.zan={async invoke(method,p) {
    if (method==='wb_lsp_change') {
      calls.push(['change',p.path,p.baseVersion]);
      await remote.change;
      if (remote.fail) return {ok:false};
      if (p.range) {
        if (p.baseVersion!==remote.version) return {ok:false};
        const lines=remote.text.split('\n'), {start,end}=p.range;
        lines[1]=lines[1].slice(0,start.character)+p.content+lines[1].slice(end.character);
        remote.text=lines.join('\n');
      } else remote.text=p.content;
      return {ok:true,version:++remote.version};
    }
    if (method==='wb_lsp_signature') {
      const signatures=['int Show(int n)','string Show(string s)'].map(label=>({label}));
      const activeSignature=remote.text===getter('Color')?1:0;
      // Observe the server selection before Monaco reconciles it with the local overload.
      calls.push(['signature',signatures[activeSignature].label,p.documentVersion]);
      await remote.signature;
      return {ok:true,result:{signatures,activeSignature,activeParameter:0}};
    }
    if (method==='wb_lsp_complete') {
      const name=remote.text===getter('Color')?'Color':'Stock';
      calls.push(['complete',name,p.documentVersion]);
      await remote.complete;
      return {ok:true,items:[{label:'Key',kind:5,detail:name==='Stock'?'int':'string'},
        {label:name,kind:5,detail:'int'},{label:'Save',kind:2,detail:'void Save()'}]};
    }
    if (method!=='wb_lsp_diagnostics') calls.push([method,p.path]);
    return {ok:false};
  }};
  for (const tab of state.tabs) {
    intel.indexWorkspaceFile(tab.path,tab.content);
    tab.sync=new win.ZanDocumentSync(tab.path,win.zan.invoke);
    Object.assign(tab.sync,{text:tab.content,version:tab===page?7:6});
  }
  function open() {
    const token={isCancellationRequested:false};
    ui.list=provider.provideCompletionItems(model,position,{},token).suggestions;
    assert.ok(ui.list,'local results available synchronously');
    return token;
  }
  async function signature(token={isCancellationRequested:false}) {
    ui.position=hint;
    const result=await signatureProvider.provideSignatureHelp(model,hint,token);
    if (!result) return null;
    const {value}=result;
    assert.equal(value.activeParameter,0);
    return value.signatures[value.activeSignature].label;
  }
  state.editor={getModel:()=>model,getPosition:()=>ui.position,hasTextFocus:()=>ui.focus,
    getContribution:()=>({triggerSuggest(){ui.refreshes++;open();}})};
  function edit(name) {
    factory.content=getter(name);
    scheduleLspChange(factory);
  }
  function expect(name,server=false) {
    assert.deepEqual(Array.from(ui.list,x=>x.label).sort(),[name,'Key','Save'].sort());
    const type=name==='Stock'?'int':'string';
    assert.equal(ui.list.find(x=>x.label==='Key').detail,server?type:`${type} (${name}Row)`);
  }
  return {advance,ui,remote,calls,edit,open,signature,expect,page,factory,state,flushPendingIndexEdits,detachDocument,
    scheduleLspChange,switchRoot:win.fixture.switchRoot};
}

test('Factory edit and undo keep the open list and same-position reopen on one snapshot',async()=>{
  const f=fixture();
  for (const name of ['Color','Stock']) {
    f.edit(name);
    const start=f.calls.length;
    f.open();
    f.flushPendingIndexEdits(); // e.g. references updated before the debounced didChange
    await f.advance(650);
    f.expect(name,true);
    f.open();
    f.expect(name,true);
    await f.advance(350);
    assert.deepEqual(f.calls.slice(start),[['change','Factory.zan',name==='Color'?6:7],['complete',name,7]]);
  }
});

test('pending dependency is indexed immediately and its in-flight write is shared',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.edit('Color');
  f.open();
  f.expect('Color');
  await f.advance(400);
  assert.deepEqual(f.calls,[['change','Factory.zan',6]]);
  gate.resolve();
  await f.advance(50);
  f.expect('Color',true);
  assert.deepEqual(f.calls,[['change','Factory.zan',6],['complete','Color',7]]);
});

test('a late result cannot replace a newer edit or an undo while the caller stays visible',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.complete=gate.promise;
  f.open();
  await f.advance(130);
  f.edit('Color');
  await f.advance(160);
  f.expect('Color');
  gate.resolve();
  await f.advance(200);
  f.expect('Color',true);
  f.edit('Stock');
  await f.advance(500);
  f.expect('Stock',true);
  assert.equal(f.calls.filter(c=>c[0]==='complete').length,3);
});

test('failed dependency sync falls back to current local members and allows retry',async()=>{
  const f=fixture();
  f.remote.fail=true;
  f.edit('Color');
  f.open();
  await f.advance(500);
  f.expect('Color');
  assert.ok(!f.calls.some(c=>c[0]==='complete'));
  f.remote.fail=false;
  f.open();
  await f.advance(500);
  f.expect('Color',true);
});

test('bounded dependency wait drops a late acknowledgement without issuing a stale query',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.edit('Color');
  f.open();
  await f.advance(3000);
  f.expect('Color');
  assert.ok(!f.page.completion?.promise);
  gate.resolve();
  await f.advance(500);
  assert.deepEqual(f.calls,[['change','Factory.zan',6]]);
  f.open();
  await f.advance(500);
  f.expect('Color',true);
});

test('an undo during a dependency write supersedes the old query and sends the inverse delta once',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.edit('Color');
  f.open();
  await f.advance(150);
  f.edit('Stock');
  await f.advance(200);
  f.expect('Stock');
  gate.resolve();
  await f.advance(500);
  f.expect('Stock',true);
  assert.deepEqual(f.calls,[['change','Factory.zan',6],['change','Factory.zan',7],['complete','Stock',7]]);
});

test('a failed lookup does not leave an open local list stuck on the previous type after undo',async()=>{
  const f=fixture();
  f.remote.fail=true;
  f.edit('Color');
  f.open();
  await f.advance(350);
  f.expect('Color');
  f.edit('Stock');
  await f.advance(350);
  f.expect('Stock');
  assert.ok(!f.calls.some(c=>c[0]==='complete'));
});

test('a timed-out caller write cannot start a delayed completion',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.page.sync.needsFull=true;
  f.open();
  await f.advance(3000);
  gate.resolve();
  await f.advance(100);
  assert.deepEqual(f.calls,[['change','Page.zan',undefined]]);
  assert.equal(f.ui.refreshes,0);
});

test('cancel, focus loss, hidden widget, cursor move and project switch never reopen a list',async()=>{
  for (const leave of [
    (_,token)=>{token.isCancellationRequested=true;},
    f=>{f.ui.focus=false;},
    f=>{f.ui.visible=false;},
    f=>{f.ui.position=null;},
    f=>f.switchRoot()
  ]) {
    const f=fixture(), gate=Promise.withResolvers();
    f.remote.complete=gate.promise;
    f.edit('Color');
    const token=f.open();
    await f.advance(140);
    leave(f,token);
    gate.resolve();
    await f.advance(100);
    assert.equal(f.ui.refreshes,0);
    if (token.isCancellationRequested || !f.ui.position || f.state.workspaceRoot==='X:/next') {
      assert.ok(!f.page.completion?.items);
    }
  }
});

test('closed and out-of-project tabs cannot hold up unrelated completion or receive a write',async()=>{
  const f=fixture(), outside={path:'other/Factory.zan',content:getter('Color')};
  f.state.tabs.push(outside);
  f.scheduleLspChange(outside);
  f.edit('Color');
  f.detachDocument(f.factory);
  f.state.tabs.splice(1,1);
  f.open();
  await f.advance(500);
  f.expect('Stock',true);
  assert.deepEqual(f.calls,[['complete','Stock',7]]);
});

test('first Show signature and reopen observe the acknowledged Factory edit and undo even when local inference is ahead',async()=>{
  const f=fixture();
  for (const [name,expected,base] of [['Color','string Show(string s)',6],['Stock','int Show(int n)',7]]) {
    const start=f.calls.length;
    f.edit(name);
    f.flushPendingIndexEdits();
    assert.equal(await f.signature(),expected);
    await f.advance(350);
    assert.equal(await f.signature(),expected);
    assert.deepEqual(f.calls.slice(start),[
      ['change','Factory.zan',base],['signature',expected,7],['signature',expected,7]
    ]);
  }
});

test('signature joins the existing document write and never queries before its acknowledgement',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.edit('Color');
  await f.advance(300);
  const result=f.signature();
  await f.advance(50);
  assert.deepEqual(f.calls,[['change','Factory.zan',6]]);
  gate.resolve();
  assert.equal(await result,'string Show(string s)');
  assert.deepEqual(f.calls,[['change','Factory.zan',6],['signature','string Show(string s)',7]]);
});

test('moving from completion to signature shares the pending delta and retires the old reader',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.change=gate.promise;
  f.edit('Color');
  f.open();
  await f.advance(140);
  const result=f.signature();
  await f.advance(200);
  assert.deepEqual(f.calls,[['change','Factory.zan',6]]);
  gate.resolve();
  assert.equal(await result,'string Show(string s)');
  await f.advance(100);
  assert.deepEqual(f.calls,[['change','Factory.zan',6],['signature','string Show(string s)',7]]);
  assert.equal(f.ui.refreshes,0);
});

test('a caller still being edited keeps immediate local help with the latest dependency type',async()=>{
  const f=fixture();
  f.page.sync.text='previous caller';
  f.edit('Color');
  assert.equal(await f.signature(),'string Page.Show(string s)');
  assert.deepEqual(f.calls,[]);
});

test('failed or stalled dependency sync gives the new local signature without a late RPC',async()=>{
  for (const fail of [true,false]) {
    const f=fixture(), gate=Promise.withResolvers();
    f.remote.fail=fail;
    if (!fail) f.remote.change=gate.promise;
    f.edit('Color');
    let label;
    const result=f.signature().then(value=>{label=value;});
    await f.advance(1600);
    assert.equal(label,'string Page.Show(string s)');
    gate.resolve();
    await result;
    await f.advance(100);
    assert.ok(!f.calls.some(c=>c[0]==='signature'));
  }
});

test('a dependency edit during a signature read discards both stale remote and local selections',async()=>{
  const f=fixture(), gate=Promise.withResolvers();
  f.remote.signature=gate.promise;
  const result=f.signature();
  await f.advance(10);
  assert.deepEqual(f.calls,[['signature','int Show(int n)',7]]);
  f.edit('Color');
  gate.resolve();
  assert.equal(await result,'string Page.Show(string s)');
});

test('cancel, workspace switch or cursor movement abandons a signature waiting for a dependency',async()=>{
  for (const leave of [(_,token)=>{token.isCancellationRequested=true;},f=>f.switchRoot(),f=>{f.ui.position=position;}]) {
    const f=fixture(), gate=Promise.withResolvers(), token={isCancellationRequested:false};
    f.remote.change=gate.promise;
    f.edit('Color');
    const result=f.signature(token);
    await f.advance(10);
    leave(f,token);
    gate.resolve();
    assert.equal(await result,null);
    assert.deepEqual(f.calls,[['change','Factory.zan',6]]);
  }
});
