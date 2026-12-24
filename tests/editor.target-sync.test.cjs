// node --test tests/editor.target-sync.test.cjs
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const {setImmediate:drain} = require('node:timers/promises');

const root='X:/project', main='src/Page.zan', dep='src/domain/tests/Row.zan';
const a='tests/A.zan', b='tests/B.zan', single='Main.zan';
const code='class Page { void Run(Row row) { row.Save(); } }';
const row='class Row { public int Stock; public void Save() {} }';
const texts=new Map([[main,code],[dep,row],[a,'class A { void Run() { this.One(); } void One() {} }'],
  [b,'class B { void Run() { this.Two(); } void Two() {} }'],[single,'class App {}']]);
const hash=text=>createHash('sha256').update(text).digest('hex');
const diskReply=(path,content)=>({ok:true,path,content,digest:hash(content),rawDigest:hash(content),bom:false});
const range=(character,width)=>({start:{line:0,character},end:{line:0,character:character+width}});
const token=()=>({isCancellationRequested:false});
const stale={ok:false,staleDocument:true,staleTarget:true};
const isolated={targetIsolation:true,mainTarget:'src/',lspSession:31,targetSeq:70};

// Use the editor's actual startup, restored tabs, model listener, providers, sync,
// save and close paths. The host is deliberately permissive: it records exactly
// what the editor sent, never supplies a missing lease or repairs an old request.
async function fixture({tabs=[main,dep,a,b],active=tabs[0],legacy=false,status={},reply,
  sources=texts,projects=['src/nested']}={}) {
  const events={}, timers=new Set(), calls=[], providers={}, disk=new Map();
  for (const file of tabs) disk.set(file,sources.get(file) ?? 'class Example {}');
  let now=0, version=100, visible, cursor, refreshes=0;
  async function advance(ms) {
    await drain();
    const end=now+ms;
    for (let n=0;n<500;n++) {
      const next=[...timers].sort((x,y)=>x.at-y.at)[0];
      if (!next || next.at>end) { now=end; return; }
      now=next.at;
      timers.delete(next);
      next.fn();
      await drain();
    }
    assert.fail('unbounded timer loop');
  }
  const start={workspaceRoot:root,running:true,initialized:true,warming:false,warmed:true,
    incrementalSync:true,...(legacy?{}:isolated),...status};
  const host={reply,status:start};
  function respond(method,p) {
    const echo={path:p.path,lspSession:p.lspSession,targetSeq:p.targetSeq};
    switch (method) {
      case 'start': case 'status': return {...host.status};
      case 'open': return {ok:true,...echo,version:++version,openVersion:version};
      case 'change': return {ok:true,...echo,version:++version};
      case 'close': return {ok:true,sent:true,...echo};
      case 'diagnostics': return {ok:true,...echo,version:p.documentVersion,sequence:1,diagnostics:[]};
      case 'symbols': return {ok:true,...echo,symbols:[]};
      case 'complete': return {ok:true,...echo,items:[{label:'Stock',kind:5,detail:'remote stock'}]};
      case 'signature': return {ok:true,...echo,result:{activeSignature:0,activeParameter:0,signatures:[{label:'void Save()'}]}};
      case 'definition': case 'references': return {ok:true,...echo,locations:[]};
      case 'save': disk.set(p.path,p.content);return diskReply(p.path,p.content);
      case 'save_batch': return {ok:true,items:p.files.map(f=>{disk.set(f.path,f.content);return diskReply(f.path,f.content);})};
      default: return {ok:false};
    }
  }
  const win={location:{href:'http://127.0.0.1/'},addEventListener(){},dispatchEvent(){},CustomEvent:class {},
    localStorage:{getItem:()=>JSON.stringify({tabs,activePath:active}),setItem(){}},
    ZanMarkdown:{create:()=>({changed(){},activate(){},focus(){}})},
    ZanHistory:{create:()=>({bind(){},detach(){},edited(){},removeIf(){},reset(){},capture(){},commit(){}})},
    zan:{on:(name,cb)=>events[name]=cb,updateEditorEdits:async()=>({ok:true,registered:true,conflicts:[]}),
      async invoke(name,p) {
        if (name==='wb_list_files') return {ok:true,rootPath:root,projects:projects.map(path=>({path})),
          saveBatch:true,files:tabs.map(path=>({path,isZan:true}))};
        if (name==='wb_read_file') return disk.has(p.path)?diskReply(p.path,disk.get(p.path)):{ok:false};
        if (!name.startsWith('wb_lsp_')) return null;
        const method=name.slice('wb_lsp_'.length);
        calls.push({method,...structuredClone(p)});
        return host.reply?.(method,p,()=>respond(method,p)) ?? respond(method,p);
      }}};
  const ctx=vm.createContext({window:win,document:{addEventListener(){},getElementById:id=>
    id==='monacoEditorContainer'?{querySelector:()=>({offsetHeight:10})}:null},
    URL,performance,queueMicrotask,requestAnimationFrame:()=>1,CustomEvent:win.CustomEvent,getComputedStyle:()=>({visibility:'visible'}),
    setTimeout(fn,ms=0){const t={fn,at:now+ms};timers.add(t);return t;},clearTimeout:t=>timers.delete(t)});
  for (const name of ['zan-documents','zan-relations','zan-actions','zan-builtins','zan-intellisense-catalog','zan-intellisense-docs','zan-intellisense-providers','zan-intellisense',
    'zan-refactor','zan-workspace','zan-diagnostics','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai','editor']) {
    const js=fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8');
    vm.runInContext(js.replace('global.ZanEditor = {',`
      bindEvents=renderTabs=renderProblemsPanel=renderSymbolsPanel=renderWatches=updateStatusBar=
        updateAiContextBadges=updateEditorDecorations=revealActiveTab=shiftBreakpointsOnModelChanges=()=>{};
      global.fixture={state,init,markEditorReady,activateTab,registerZanMonacoLanguage,queryDocument,
        planRename,startLspStatusPoll};
      global.ZanEditor = {`),ctx,{filename:name+'.js'});
  }
  const api=win.fixture, {state}=api, ed=win.ZanEditor;
  win.ZanWorkspace.indent=()=>({});
  // Restoration itself indexes the open buffers. No filesystem crawler here.
  ed.refreshWorkspaceSymbolIndex=()=>{};
  const stub=api=>new Proxy(api,{get:(obj,k)=>obj[k] || (()=>{})});
  state.monaco={Range:class {constructor(line,column){this.startLineNumber=line;this.startColumn=column;}},
    Uri:{file:p=>p},MarkerSeverity:{Error:8},languages:stub({
      CompletionItemKind:{Method:0,Field:3,Property:9},CompletionItemInsertTextRule:{InsertAsSnippet:4},
      registerCompletionItemProvider(lang,p){if(lang==='zan'&&!providers.completion)providers.completion=p;},
      registerSignatureHelpProvider(lang,p){if(lang==='zan'&&!providers.signature)providers.signature=p;},
      registerDefinitionProvider(lang,p){if(lang==='zan'&&!providers.definition)providers.definition=p;},
      registerReferenceProvider(lang,p){if(lang==='zan'&&!providers.references)providers.references=p;}
    }),editor:stub({getModel:()=>null,createModel(value,lang,uri){
      let changed, disposed=false, revision=1;
      const line=n=>value.split('\n')[n-1];
      return {uri,getValue:()=>value,getVersionId:()=>revision,getLineContent:line,
        isDisposed:()=>disposed,dispose(){disposed=true;},updateOptions(){},deltaDecorations:()=>[],
        getWordUntilPosition:({column})=>({word:'',startColumn:column,endColumn:column}),
        getWordAtPosition:({lineNumber,column})=>{
          const match=[...line(lineNumber).matchAll(/\w+/g)].find(m=>m.index<column && column<=m.index+1+m[0].length);
          return match && {word:match[0],startColumn:match.index+1,endColumn:match.index+1+match[0].length};
        },
        onDidChangeContent(fn){changed=fn;},
        edit(text,isUndoing=false){value=text;revision++;changed({isUndoing,changes:[]});}};
    }})};
  state.editor={getModel:()=>visible,setModel:m=>visible=m,saveViewState:()=>({}),restoreViewState(){},
    trigger(){},layout(){},getPosition:()=>cursor,hasTextFocus:()=>true,
    getContribution:()=>({triggerSuggest(){refreshes++;}})};
  api.registerZanMonacoLanguage(state.monaco);
  api.markEditorReady();
  await api.init();
  await drain();
  assert.equal(state.activePath,active);
  assert.equal(state.tabs.length,tabs.length);
  const tab=file=>state.tabs.find(t=>t.path===file);
  const model=file=>state.modelsByKey[file.toLowerCase()];
  const select=async file=>{api.activateTab(file);await drain();};
  const sent=(method,file)=>calls.filter(c=>c.method===method && (!file || c.path===file));
  function position(word,offset=0) {
    const at=visible.getValue().indexOf(word);
    assert.notEqual(at,-1,word);
    const prefix=visible.getValue().slice(0,at+offset).split('\n');
    return cursor={lineNumber:prefix.length,column:prefix.at(-1).length+1,equals(p){return p===this;}};
  }
  return {api,ed,win,state,tab,model,select,sent,calls,host,advance,disk,events,providers,position,
    refreshes:()=>refreshes,query:(method,file)=>api.queryDocument('wb_lsp_'+method,{path:file,line:0,character:0})};
}

function scoped(call,seq,session=isolated.lspSession) {
  assert.ok(call,'missing RPC');
  assert.equal(call.expectedRoot,root,call.method+' '+call.path);
  assert.equal(call.lspSession,session,call.method+' session');
  assert.equal(call.targetSeq,seq,call.method+' target');
}
function lease(f,file) {
  const open=f.sent('open',file).at(-1);
  assert.ok(open?.active===true,'only foreground open may acquire '+file);
  assert.ok(Number.isInteger(open.targetSeq) && open.targetSeq>isolated.targetSeq,'resume above host high-water mark');
  scoped(open,open.targetSeq);
  return open.targetSeq;
}

test('legacy host still opens all workspace tabs and repairs an ordinary stale document once',async()=>{
  const f=await fixture({legacy:true});
  assert.deepEqual(f.sent('open').map(c=>c.path).sort(),[main,dep,a,b].sort());
  f.host.reply=m=>m==='hover' ? (f.sent('hover').length===1 ? {ok:false,staleDocument:true}:{ok:true}) : undefined;
  assert.equal((await f.query('hover',a))?.ok,true);
  assert.equal(f.sent('hover').length,2);
  assert.equal(f.sent('change',a).length,1);
  assert.equal(f.sent('change',a)[0].content,texts.get(a));
  f.ed.closeTab(a);
  assert.deepEqual(f.sent('close',a),[{method:'close',path:a}]);
  for (const c of f.calls) {
    assert.equal(c.targetSeq,undefined);
    assert.equal(c.lspSession,undefined);
    assert.equal(c.active,undefined);
    assert.equal(c.openVersion,undefined);
  }
});

test('restore and warm broadcast retain all src documents without opening background standalone tabs',async()=>{
  const tabs=[main,dep,a,b,single,'src/nested/Child.zan',...Array.from({length:30},(_,n)=>`tools/T${n}.zan`)];
  const f=await fixture({tabs,status:{warming:true,warmed:false}});
  assert.equal(f.sent('open').length,0);
  f.events.lsp_status({...f.host.status,warming:false,warmed:true});
  await f.advance(500);
  assert.deepEqual(f.sent('open').map(c=>c.path).sort(),[main,dep].sort());
  for (const c of f.sent('open')) scoped(c,0);
  assert.equal(f.sent('start').length,1);
});

test('start high-water, active A → B → A, main reads and close successor ownership',async()=>{
  const f=await fixture({tabs:[a,b,main],active:a});
  const first=lease(f,a);
  assert.equal(f.sent('open',b).length,0);
  await f.select(b);
  const second=lease(f,b);
  assert.ok(second>first);
  await f.select(main);
  await f.query('definition',main);
  scoped(f.sent('definition',main)[0],0);
  assert.equal(f.sent('open',main).length,1);
  await f.select(a);
  const third=lease(f,a);
  assert.ok(third>second);
  f.ed.closeTab(a);
  await drain();
  assert.equal(f.state.activePath,b);
  scoped(f.sent('close',a).at(-1),third);
  assert.ok(lease(f,b)>third);
  assert.equal(f.sent('start').length,1);
});

test('no src main target still provides the full service for one standalone file at a time',async()=>{
  const f=await fixture({tabs:[single,a,b,main],status:{mainTarget:''}});
  assert.deepEqual(f.sent('open').map(c=>c.path),[single]);
  const first=lease(f,single);
  await f.select(a);
  assert.ok(lease(f,a)>first);
  assert.equal(f.sent('start').length,1);
  f.host.reply=()=>({ok:true,result:'active'});
  for (const method of ['hover','format','semantic_tokens','inlay_hints','folding','highlight','code_actions']) {
    assert.equal((await f.query(method,a))?.result,'active');
    const c=f.sent(method,a).at(-1);
    scoped(c,lease(f,a));
    assert.equal(c.documentVersion,f.tab(a).sync.version);
  }
});

test('warming retries only the current foreground open with the same sequence and newest text',async()=>{
  const f=await fixture({tabs:[main,a,b],reply:(m,p)=>m==='open' && p.path!==main ?
    {ok:false,warming:true,lspSession:p.lspSession,targetSeq:p.targetSeq}:undefined});
  await f.select(a);
  f.model(a).edit(texts.get(a)+' // draft');
  await f.select(b);
  f.host.reply=undefined;
  await f.advance(6000);
  assert.equal(f.sent('open',a).length,1);
  assert.equal(f.sent('open',b).length,2);
  const seq=lease(f,b);
  assert.equal(f.sent('open',b)[0].targetSeq,seq);
  assert.equal(f.tab(b).sync.text,texts.get(b));
  assert.equal(f.sent('change',a).length,0);
  assert.equal(f.win.ZanRelations.sourceOf(a),f.tab(a).content);
  await f.select(a);
  assert.ok(lease(f,a)>seq);
  assert.equal(f.sent('open',a).at(-1).content,f.model(a).getValue());
  assert.ok(f.tab(a).dirty);
});

test('no staleTarget read repair, incremental fallback or automatic reacquisition',async()=>{
  for (const method of ['hover','change']) {
    const f=await fixture({tabs:[a]});
    f.host.reply=m=>m===method?stale:undefined;
    if (method==='hover') assert.ok(!(await f.query(method,a))?.ok);
    else f.model(a).edit(texts.get(a)+' ');
    await f.advance(3000);
    assert.equal(f.sent('change',a).length,method==='change'?1:0);
    assert.equal(f.sent('open',a).length,1);
    assert.equal(f.sent(method,a).length,1);
  }
});

test('late A query cannot reach the reopened A, even after edit and undo to identical text',async()=>{
  const f=await fixture({tabs:[a,b]}), gate=Promise.withResolvers();
  f.host.reply=m=>m==='hover'?gate.promise:undefined;
  const m=f.model(a), request=f.query('hover',a);
  await drain();
  assert.equal(f.sent('hover').length,1);
  await f.select(b);
  await f.select(a);
  gate.resolve({ok:true,result:'old A'});
  assert.ok(!(await request)?.ok);
  assert.equal(f.model(a),m);
  m.edit(texts.get(a)+' ');
  await f.advance(300);
  m.edit(texts.get(a),true);
  await f.advance(300);
  const changes=f.sent('change',a);
  assert.equal(changes.length,2);
  for (const c of changes) scoped(c,lease(f,a));
  assert.ok(changes[1].baseVersion>changes[0].baseVersion);
  assert.equal(f.tab(a).dirty,false);
  assert.equal(f.tab(a).sync.text,texts.get(a));
});

test('late opening receipt never publishes diagnostics or symbols after switching targets',async()=>{
  const gate=Promise.withResolvers();
  const f=await fixture({tabs:[a,b],reply:(m,p)=>m==='open' && p.path===a?gate.promise:undefined});
  await f.select(b);
  const old=f.sent('open',a)[0];
  scoped(f.sent('close',a)[0],old.targetSeq);
  assert.equal(f.sent('close',a)[0].openVersion,undefined);
  gate.resolve({ok:true,path:a,version:500,lspSession:old.lspSession,targetSeq:old.targetSeq});
  await f.advance(1000);
  assert.equal(f.sent('symbols',a).length,0);
  assert.equal(f.sent('diagnostics',a).length,0);
  assert.equal(f.sent('symbols',b).length,1);
  assert.equal(f.tab(b).sync.text,texts.get(b));
  assert.equal(f.sent('close',a).length,1);
});

test('close before src didOpen receipt is fenced by the old first version after a fast reopen',async()=>{
  const gate=Promise.withResolvers();
  const f=await fixture({tabs:[main,dep],reply:(m,p,ok)=>{
    if (m==='open' && p.path===main) {
      const first=ok();
      return gate.promise.then(()=>first);
    }
  }});
  const old=f.tab(main).sync;
  f.ed.closeTab(main);
  assert.equal(f.sent('close',main).length,0,'no unfenced close of a shared source path');
  f.host.reply=undefined;
  assert.ok(await f.ed.openFile(main));
  await drain();
  const current=f.tab(main).sync;
  assert.notEqual(current,old);
  assert.ok(current.version>101);
  gate.resolve();
  await drain();
  const close=f.sent('close',main);
  assert.equal(close.length,1);
  scoped(close[0],0);
  assert.equal(close[0].openVersion,101);
  assert.equal(close[0].documentVersion,101);
  assert.equal(f.sent('diagnostics',main).length,1);
  assert.equal(f.sent('symbols',main).length,1);
  assert.equal(f.tab(main).sync,current);
  assert.equal(current.closed,false);
});

test('delta, full repair and close during an unacknowledged change retain the original openVersion',async()=>{
  for (const file of [main,a]) {
    const f=await fixture({tabs:[file,b]}), gate=Promise.withResolvers();
    const first=f.tab(file).sync.version, seq=file===main?0:lease(f,file);
    f.model(file).edit(texts.get(file)+' ');
    await f.advance(300);
    f.host.reply=m=>m==='hover'?(f.sent('hover').length===1?{ok:false,staleDocument:true}:{ok:true}):undefined;
    assert.equal((await f.query('hover',file)).ok,true);
    const confirmed=f.tab(file).sync.version;
    assert.ok(confirmed>first);
    f.host.reply=(m,p,ok)=>m==='change'?gate.promise.then(ok):undefined;
    f.model(file).edit(texts.get(file),true);
    await f.advance(300);
    const changes=f.sent('change',file);
    assert.equal(changes.length,3);
    assert.equal(changes[0].baseVersion,first);
    assert.equal(changes[1].range,undefined);
    assert.equal(changes[2].baseVersion,confirmed);
    for (const c of changes) assert.equal(c.openVersion,first);
    f.ed.closeTab(file);
    const close=f.sent('close',file)[0];
    scoped(close,seq);
    assert.equal(close.openVersion,first);
    assert.equal(close.documentVersion,confirmed);
    gate.resolve();
    await drain();
    assert.equal(f.sent('change',file).length,3);
    assert.equal(f.sent('close',file).length,1);
  }
});

test('saving while standalone warms does not wait for retries or publish an unconfirmed base',async()=>{
  const f=await fixture({tabs:[a],reply:(m,p)=>m==='open'?
    {ok:false,warming:true,lspSession:p.lspSession,targetSeq:p.targetSeq}:undefined});
  const text=texts.get(a)+' // latest';
  f.model(a).edit(text);
  const save=f.ed.saveAllFiles();
  await drain();
  const saved=f.sent('save',a)[0];
  scoped(saved,lease(f,a));
  assert.equal(saved.baseVersion,0);
  assert.equal(saved.openVersion,undefined);
  assert.equal(await save,true);
  assert.equal(f.disk.get(a),text);
  f.host.reply=undefined;
  await f.advance(100);
  assert.equal(f.sent('open',a).at(-1).content,text);
  await f.advance(400);
  assert.equal(f.tab(a).sync.text,text);
  assert.equal(f.sent('change',a).length,0);
});

test('warm retry includes foreground edits made before the debounce even without a save',async()=>{
  const f=await fixture({tabs:[a],reply:(m,p)=>m==='open'?
    {ok:false,warming:true,lspSession:p.lspSession,targetSeq:p.targetSeq}:undefined});
  const text=texts.get(a)+' // typing';
  f.model(a).edit(text);
  f.host.reply=undefined;
  await f.advance(100);
  assert.equal(f.sent('open',a)[1].content,text);
  await f.advance(300);
  assert.equal(f.sent('change',a).length,0);
  assert.equal(f.sent('diagnostics',a).length,1);
});

test('a higher status ticket retires cached data without auto-reclaiming another active document',async()=>{
  const f=await fixture({tabs:[a,main]});
  const old=f.tab(a).sync;
  f.events.lsp_status({...f.host.status,targetSeq:101});
  assert.ok(old.closed);
  assert.equal(f.tab(a).symbols,null);
  assert.equal(await f.query('hover',a),null);
  assert.equal(f.sent('hover').length,0);
  assert.equal(f.sent('open',a).length,1);
  assert.equal(f.sent('open',main).length,1);
  await f.select(a);
  assert.ok(lease(f,a)>101);
});

test('staleTarget alone or a mismatched success cannot trigger fallback or keep stale results',async()=>{
  for (const response of [{ok:false,staleTarget:true},{ok:true,lspSession:30,targetSeq:71,version:999}]) {
    const f=await fixture({tabs:[a]});
    const sync=f.tab(a).sync;
    f.host.reply=m=>m==='change'?response:undefined;
    f.model(a).edit(texts.get(a)+' ');
    await f.advance(300);
    assert.ok(sync.closed);
    assert.equal(f.sent('change').length,1);
    assert.equal(await f.query('hover',a),null);
    assert.equal(f.tab(a).symbols,null);
    assert.equal(f.sent('open').length,1);
  }
});

test('restart replays unsaved src dependencies before a new reference query, without changing undo state',async()=>{
  const f=await fixture(), gate=Promise.withResolvers(), model=f.model(dep);
  model.edit(row+' ');
  await f.advance(300);
  f.host.reply=(m,p,ok)=>m==='open' && p.path===dep?gate.promise.then(ok):undefined;
  f.events.lsp_status({...f.host.status,lspSession:32,targetSeq:0});
  await drain();
  const read=f.providers.references.provideReferences(f.model(main),f.position('Save'),{includeDeclaration:true},token());
  await drain();
  assert.equal(f.sent('references').length,0);
  gate.resolve();
  await read;
  scoped(f.sent('references')[0],0,32);
  assert.equal(f.sent('open',dep).at(-1).content,row+' ');
  assert.equal(f.model(dep),model);
  model.edit(row,true);
  await f.advance(300);
  scoped(f.sent('change',dep).at(-1),0,32);
  assert.equal(f.tab(dep).dirty,false);
});

test('wrong target or session never wins against a current diagnostics push, including equal versions',async()=>{
  const f=await fixture({tabs:[a]});
  const seq=f.sent('open',a)[0].targetSeq ?? 71;
  const packet={path:a,version:f.tab(a).sync.version,lspSession:31,targetSeq:seq,sequence:10,
    diagnostics:[{range:range(0,5),message:'current'}]};
  const push=f.events.lsp_diagnostics;
  push(packet);
  const message=()=>f.state.diagnosticsByPath[a.toLowerCase()]?.[0]?.message;
  assert.equal(message(),'current');
  for (const wrong of [{targetSeq:seq-1},{lspSession:30},{sequence:9}]) {
    push({...packet,sequence:11,...wrong,diagnostics:[{range:range(0,5),message:'late'}]});
    assert.equal(message(),'current');
  }
  scoped(f.sent('diagnostics',a)[0],seq);
});

test('status polling resumes above retained targetSeq, rejects old broadcasts and reopens on session replacement',async()=>{
  const f=await fixture({tabs:[main,a,b]});
  f.host.status={...f.host.status,targetSeq:105};
  f.api.startLspStatusPoll();
  await f.advance(1600);
  f.events.lsp_status({...f.host.status,targetSeq:72});
  await f.select(a);
  assert.ok(lease(f,a)>105);
  const old=f.tab(a).sync;
  f.events.lsp_status({...f.host.status,lspSession:32,targetSeq:0});
  await drain();
  f.events.lsp_status({...f.host.status,lspSession:31,warmed:false});
  f.events.lsp_status({...f.host.status,workspaceRoot:'X:/foreign',lspSession:33});
  assert.equal(f.state.lspStatus.lspSession,32);
  assert.ok(old.closed);
  assert.notEqual(old,f.tab(a).sync);
  assert.equal(f.sent('open',a).at(-1).lspSession,32);
  assert.equal(f.sent('open',main).at(-1).lspSession,32);
  assert.equal(f.sent('open',b).length,0);
});

test('pending src dependency precedes real completion and signature, background standalone edits stay local',async()=>{
  for (const method of ['complete','signature']) {
    const f=await fixture(),gate=Promise.withResolvers();
    f.host.reply=(m,p,ok)=>m==='change' && p.path===dep?gate.promise.then(ok):undefined;
    f.model(a).edit(texts.get(a)+' ');
    f.model(dep).edit(row+' ');
    const read=method==='complete'?
      f.providers.completion.provideCompletionItems(f.model(main),f.position('Save'),{},token()):
      f.providers.signature.provideSignatureHelp(f.model(main),f.position('Save(',5),token());
    await f.advance(150);
    assert.equal(f.sent('change',dep).length,1);
    assert.equal(f.sent(method).length,0);
    gate.resolve();
    await f.advance(400);
    await read;
    assert.equal(f.sent(method).length,1);
    assert.equal(f.sent('change',a).length,0);
    scoped(f.sent(method)[0],0);
    assert.equal(f.sent(method)[0].documentVersion,f.tab(main).sync.version);
    assert.equal(f.sent('change',dep).length,1);
  }
});

// Recorded zan-lsp signatureHelp payload for the two-lists calls. Keep the
// broken types on the wire so that the editor's provider does the reconciliation.
const generic=require('./editor.generic-overload.cjs');
const listReply={signatures:[
  {label:'Screen.Hit Pick(<error> value)',parameters:[{label:'<error> value'}]},
  {label:'Screen.Fallback Pick(<error> value)',parameters:[{label:'<error> value'}]}
],activeSignature:0,activeParameter:0};
async function signatureFixture(name='two-lists',result=listReply,change=src=>src) {
  const src=change({...generic.variants.find(([key])=>key===name)[1]});
  const f=await fixture({tabs:[main,...Object.keys(src).filter(p=>p!==main)],sources:new Map(Object.entries(src)),projects:[]});
  f.host.reply=(m,p,ok)=>m==='signature'?{...ok(),result}:undefined;
  const request=(call,t=token())=>f.providers.signature.provideSignatureHelp(f.model(main),f.position(call,call.length),t);
  return {...f,request,src};
}

test('signature help: two lists resolve the exact overload even when both stdio labels say <error>',async()=>{
  const f=await signatureFixture();
  for (const [call,index,label] of [['Pick(c',1,'Fallback Router.Pick(List<Catalog.Item> value)'],
      ['Pick(b',0,'Hit Router.Pick(List<Screen.Item> value)']]) {
    const {value}=await f.request(call),rpc=f.sent('signature').at(-1);
    scoped(rpc,0);
    assert.deepEqual([rpc.line,rpc.character],[index?5:3,22]);
    assert.equal(value.activeSignature,index);
    assert.equal(value.signatures[index].label,label);
    assert.equal(value.signatures[index].parameters[0].label,label.slice(label.indexOf('(')+1,-1));
    assert.equal(value.signatures[1-index].label,listReply.signatures[1-index].label);
  }
  assert.equal(f.sent('signature').length,2);
});

test('signature help: repair only the corresponding slot in server order, retaining documentation and argument index',async()=>{
  const result={activeSignature:1,activeParameter:1,signatures:[
    {label:'Screen.Fallback Pick(<error> value, string text)',documentation:{kind:'markdown',value:'server summary'},
      parameters:[{label:'<error> value',documentation:'collection'},{label:'string text',documentation:'caption'}]},
    {label:'Screen.Hit Pick(List<Screen.Item> value, int id)',documentation:'other member',
      parameters:[{label:'List<Screen.Item> value'},{label:'int id'}]}
  ]};
  const before=structuredClone(result),f=await signatureFixture('second-argument',result);
  const {value}=await f.request('Pick(c, label');
  assert.deepEqual([value.activeSignature,value.activeParameter],[0,1]);
  assert.equal(value.signatures[0].label,'Fallback Router.Pick(List<Catalog.Item> value, string text)');
  assert.equal(value.signatures[0].documentation.value,'server summary');
  assert.deepEqual(Array.from(value.signatures[0].parameters,p=>[p.label,p.documentation]),
    [['List<Catalog.Item> value','collection'],['string text','caption']]);
  assert.deepEqual(structuredClone(value.signatures[1]),before.signatures[1]);
  assert.deepEqual(result,before);
});

test('signature help: healthy overloads, qualified server types and unrelated errors stay intact',async()=>{
  const valid={label:'Screen.Fallback Pick(object value)',parameters:[{label:'object value'}],documentation:'keep me'};
  const result={...listReply,signatures:[listReply.signatures[0],valid]};
  const f=await signatureFixture('foreign',result);
  const {value}=await f.request('Pick(b');
  assert.equal(value.activeSignature,1);
  assert.deepEqual(structuredClone(value.signatures[1]),valid);
  assert.equal(value.signatures[0].label,result.signatures[0].label);
  const qualified={...listReply,activeSignature:1,signatures:[listReply.signatures[0],
    {label:'Screen.Fallback Pick(Screen.Box<Catalog.Item> value)',documentation:'qualified'}]};
  const g=await signatureFixture('two-lists',qualified,src=>{
    for (const file of [main,generic.router]) src[file]=src[file].replaceAll('List<','Box<');
    src[generic.router]+='public class Box<T> { public T Value; }\n';
    return src;
  });
  const box=(await g.request('Pick(c')).value;
  assert.equal(box.signatures[box.activeSignature].label,qualified.signatures[1].label);
  assert.equal(box.signatures[1].documentation,'qualified');
});

test('signature help: no guessing for empty or unknown arguments, wrong members and ambiguous correspondence',async()=>{
  const f=await signatureFixture('two-lists',listReply,src=>({...src,[main]:src[main].replace('Pick(c)','Pick(unknown)')}));
  for (const call of ['Pick(','Pick(unknown']) {
    const {value}=await f.request(call);
    assert.equal(value.activeSignature,0);
    assert.deepEqual(Array.from(value.signatures,s=>s.label),listReply.signatures.map(s=>s.label));
  }
  const broken=listReply.signatures[1];
  for (const signatures of [
    [broken,structuredClone(broken)], [listReply.signatures[0]],
    [{...broken,label:'Screen.Fallback Other(<error> value)'}],
    [{...broken,label:'Screen.Fallback Pick(<error> other)'}],
    [{...broken,parameters:[{label:[21,34]}]}],
    [{...broken,label:'Screen.Fallback Pick(<error> other)',parameters:[{label:'<error> other'}]}]
  ]) {
    const g=await signatureFixture('two-lists',{...listReply,signatures});
    const {value}=await g.request('Pick(c');
    assert.deepEqual(Array.from(value.signatures,s=>s.label),signatures.map(s=>s.label));
  }
});

test('signature help: an exact call does not identify a damaged row shared by two local declarations',async()=>{
  const result={...listReply,signatures:[listReply.signatures[0]]};
  const f=await signatureFixture('two-lists',result,src=>({...src,
    [generic.router]:src[generic.router].replace('Fallback Pick','Hit Pick').replace('new Fallback()','new Hit()')}));
  const local=f.win.ZanIntelliSense.provideSignatureHelp(f.state.monaco,f.model(main),f.position('Pick(c',6));
  assert.equal(local.exactOverload,true);
  assert.equal(local.value.activeSignature,1);
  assert.equal((await f.request('Pick(c')).value.signatures[0].label,result.signatures[0].label);
});

test('signature help: late broken labels cannot bypass cancellation, a moved cursor or a changed dependency',async()=>{
  for (const action of ['cancel','move','edit']) {
    const f=await signatureFixture(),gate=Promise.withResolvers(),t=token();
    f.host.reply=(m,p,ok)=>m==='signature'?gate.promise.then(()=>({...ok(),result:listReply})):undefined;
    const pending=f.request('Pick(c',t);await drain();
    assert.equal(f.sent('signature').length,1);
    if (action==='cancel') t.isCancellationRequested=true;
    if (action==='move') f.position('Pick(b',6);
    if (action==='edit') f.model(generic.router).edit(f.src[generic.router].replace('Fallback Pick','Hit Pick'));
    gate.resolve();
    const hint=await pending;
    if (action!=='edit') assert.equal(hint,null);
    else assert.equal(hint.value.signatures[hint.value.activeSignature].label,'Hit Router.Pick(List<Catalog.Item> value)');
  }
});

test('references wait for the same-target write, exclude standalone locations and keep src navigation',async()=>{
  const f=await fixture(), gate=Promise.withResolvers();
  f.model(a).edit('class A { void Save() {} }');
  f.model(dep).edit(row+' ');
  f.host.reply=(m,p,ok)=>{
    if (m==='change' && p.path===dep) return gate.promise.then(ok);
    if (m==='references') return {...ok(),locations:[a,dep].map(path=>({path,range:range(f.tab(path).content.indexOf('Save'),4)}))};
  };
  const read=f.providers.references.provideReferences(f.model(main),f.position('Save'),{includeDeclaration:true},token());
  await drain();
  assert.equal(f.sent('references').length,0);
  assert.equal(f.sent('change',dep).length,1);
  gate.resolve();
  const refs=await read;
  assert.equal(f.sent('references').length,1);
  assert.ok(refs.some(h=>h.uri===root+'/'+dep));
  assert.ok(!refs.some(h=>h.uri===root+'/'+a));
  assert.equal(f.sent('change',a).length,0);
});

test('rename preflight uses only the active standalone target and keeps its prepare/rename pair together',async()=>{
  const f=await fixture({tabs:[a,b,main]});
  f.model(b).edit(texts.get(b)+' ');
  f.model(main).edit(code+' ');
  const text=texts.get(a),character=text.lastIndexOf('One');
  f.host.reply=(m,p)=>{
    if (m==='prepare_rename') return {ok:true,result:{range:range(character,3),placeholder:'One'}};
    if (m==='rename') return {ok:true,files:[{path:a,edits:[text.indexOf('One'),character].map(c=>({range:range(c,3),newText:'Next'}))}]};
  };
  const plan=await f.api.planRename({path:a,line:0,character},'One','Next',()=>true);
  assert.equal(plan[0].path,a);
  assert.equal(plan[0].edits.length,2);
  assert.equal(f.sent('change').length,0);
  for (const m of ['prepare_rename','rename']) scoped(f.sent(m)[0],lease(f,a));
  assert.equal(f.disk.get(a),text);
});

test('saving in the background does not reopen an evicted target or lose edits after the save snapshot',async()=>{
  const f=await fixture({tabs:[a,b,main]}), gate=Promise.withResolvers();
  const saved=texts.get(a)+' // first', next=saved+' and later';
  f.model(a).edit(saved);
  await f.select(b);
  f.host.reply=(m,p,ok)=>m==='save'?gate.promise.then(ok):undefined;
  const job=f.ed.saveAllFiles();
  await drain();
  assert.equal(f.sent('save',a).length,1);
  f.model(a).edit(next);
  gate.resolve();
  assert.equal(await job,false);
  await f.advance(400);
  assert.equal(f.sent('change',a).length,0);
  assert.equal(f.sent('open',a).length,1);
  assert.equal(f.disk.get(a),saved);
  assert.equal(f.tab(a).savedContent,saved);
  assert.equal(f.tab(a).dirty,true);
  assert.equal(f.model(a).getValue(),next);
  const save=f.sent('save',a)[0];
  assert.equal(save.lspSession,31);
  assert.ok(Number.isInteger(save.targetSeq) && save.baseVersion<=0);
  assert.equal(save.expectedRaw,hash(texts.get(a)));
});

test('batch carries each matching base version and never allocates a slot for unsynced files',async()=>{
  const f=await fixture({tabs:[a,b,main]});
  for (const path of [a,b,main]) f.model(path).edit(texts.get(path)+' // edit');
  assert.equal(await f.ed.saveAllFiles(),true);
  assert.equal(f.sent('open',b).length,0);
  const batch=f.sent('save_batch')[0];
  assert.equal(batch.expectedRoot,root);
  assert.equal(batch.files.length,3);
  for (const item of batch.files) {
    assert.equal(item.lspSession,31);
    assert.ok(Number.isInteger(item.targetSeq));
    if (item.path===b) assert.ok(item.baseVersion<=0);
    else {
      assert.equal(item.baseVersion,f.tab(item.path).sync.version);
      assert.equal(item.targetSeq,item.path===main?0:lease(f,a));
    }
    assert.equal(f.disk.get(item.path),item.content);
  }
});

// The solution root owns both ordinary sources even though its language
// server opens only one of them. Its nested projects own their own copies.
const box='PointsBox.zan', caller='PointsUse.zan', child='server/src/PointsUse.zan';
const points=`namespace Loyalty;
public class PointsBox<T> {
    public int Pick(int id) { return 37; }
    public int Pick(string name) { return 0; }
    public int RootRate() { return 37; }
}`;
const use=`namespace Loyalty;
public class PointsUse {
    public int Total(PointsBox<int> box) {
        int paid = box.Pick(37);
        int gift = box.Pick("gift");
        return paid + gift;
    }
}`;
const draft=use.replace('        int paid','        int more = box.Pick(8);\n        int paid');
const pointsFixture=(options={})=>fixture({tabs:[caller,box,child],projects:['server'],status:{mainTarget:''},
  sources:new Map([[box,points],[caller,use],[child,use]]),...options});
const coords=rows=>Array.from(rows || [],r=>[r.uri,r.range.startLineNumber,r.range.startColumn]);
const definitions=async(f,file,lineNumber,column)=>coords(await f.providers.definition.provideDefinition(
  f.model(file),{lineNumber,column},token()));
const references=async(f,file,lineNumber,column)=>coords(await f.providers.references.provideReferences(
  f.model(file),{lineNumber,column},{includeDeclaration:false},token()));

test('no src: local generic overload definitions survive empty standalone RPC and an unopened declaration',async()=>{
  const f=await pointsFixture({tabs:[caller]});
  f.win.ZanIntelliSense.indexWorkspaceFile(box,points);
  const rel=f.win.ZanRelations;
  const target=rel.at({path:box,line:3,column:16}).symbol;
  assert.equal(rel.at({path:caller,line:4,column:25}).symbol,target);
  assert.deepEqual(await definitions(f,caller,4,25),[[root+'/'+box,3,16]]);
  assert.deepEqual(await definitions(f,caller,5,25),[[root+'/'+box,4,16]]);
  assert.deepEqual(await definitions(f,caller,3,24),[[root+'/'+box,2,14]]);
  f.model(caller).edit(draft);
  assert.deepEqual(await definitions(f,caller,5,25),[[root+'/'+box,3,16]]);
  assert.deepEqual(await definitions(f,caller,6,25),[[root+'/'+box,4,16]]);
  assert.equal(f.sent('change',caller).length,1);
  scoped(f.sent('change',caller)[0],lease(f,caller));
  assert.equal(f.sent('open').length,1);
  assert.equal(f.sent('open',box).length,0);
  assert.equal(f.state.activePath,caller);
});

test('no src: Shift+F12 follows exact local calls through unsaved insert, background switch and undo',async()=>{
  const f=await pointsFixture();
  const model=f.model(caller),call=(line)=>[root+'/'+caller,line,24];
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[call(4)]);
  await f.select(caller);
  model.edit(draft);
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[call(4),call(5)]);
  assert.deepEqual(await references(f,box,4,16),[call(6)]);
  assert.equal(f.tab(caller).dirty,true);
  assert.equal(f.disk.get(caller),use);
  assert.equal(f.sent('change',caller).length,0);
  await f.select(caller);
  assert.equal(f.model(caller),model);
  model.edit(use,true);
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[call(4)]);
  assert.equal(f.tab(caller).dirty,false);
  assert.equal(f.sent('open',child).length,0);
});

test('no src: reject unbound RPC locations, foreign projects and cross-file rename edits',async()=>{
  const other='Other.zan', unrelated='class Other { public void Pick() {} }';
  const f=await pointsFixture({tabs:[caller,box,child,other],
    sources:new Map([[caller,use],[box,points],[child,use],[other,unrelated]])});
  const fake={path:other,range:range(unrelated.indexOf('Pick'),4)};
  f.host.reply=m=>{
    if (m==='references' || m==='definition') return {ok:true,locations:[fake]};
    if (m==='prepare_rename') return {ok:true,result:{range:{start:{line:2,character:15},end:{line:2,character:19}}}};
    if (m==='rename') return {ok:true,files:[{path:caller,edits:[]}]};
  };
  await f.select(child);
  assert.deepEqual(await definitions(f,child,4,25),[]);
  assert.deepEqual(await references(f,child,4,25),[]);
  assert.equal(f.calls.filter(c=>c.path===child).length,0);
  await f.select(box);
  assert.ok(!(await references(f,box,3,16)).some(([uri])=>uri===root+'/'+other));
  await assert.rejects(f.api.planRename({path:box,line:2,character:15},'Pick','Choose',()=>true),/其他编译目标/);
  assert.equal(f.sent('save').length+f.sent('save_batch').length,0);
  assert.equal(f.disk.get(caller),use);
});

test('no src: a matching word at a remote-only location cannot supply an unresolved definition or reference',async()=>{
  const unresolved=use.replace('PointsBox<int> box','Missing<int> box');
  const f=await pointsFixture({tabs:[caller,box],sources:new Map([[caller,unresolved],[box,points]]),
    reply:m=>m==='definition'||m==='references'?{ok:true,locations:[{path:box,range:{start:{line:2,character:15}}}]}:undefined});
  assert.equal(f.win.ZanRelations.at({path:caller,line:4,column:25}),null);
  assert.deepEqual(await definitions(f,caller,4,25),[]);
  assert.deepEqual(await references(f,caller,4,25),[]);
  assert.equal(f.sent('definition',caller).length,1);
  assert.equal(f.sent('references',caller).length,1);
});

test('no src: standalone partial declarations cannot bind through a local or RPC fallback',async()=>{
  const split=points.replace('public class','public partial class');
  const f=await pointsFixture({tabs:[caller,box],sources:new Map([[caller,use],[box,split]]),
    reply:m=>m==='definition'?{ok:true,locations:[{path:box,range:{start:{line:2,character:15}}}]}:undefined});
  assert.equal(f.win.ZanRelations.at({path:caller,line:4,column:25}),null);
  assert.deepEqual(await definitions(f,caller,4,25),[]);
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[]);
});

test('no src: two partial declarations in different files never become a shared receiver',async()=>{
  const split=points.replace('public class','public partial class');
  const ownPart=use+'\npublic partial class PointsBox<T> { public int Other() { return 1; } }';
  const f=await pointsFixture({tabs:[caller,box],sources:new Map([[caller,ownPart],[box,split]])});
  assert.deepEqual(await definitions(f,caller,4,25),[]);
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[]);
});

test('with src: a precise ordinary binding in another target cannot override target isolation',async()=>{
  const f=await pointsFixture({status:{mainTarget:'src/'}});
  assert.ok(f.win.ZanRelations.at({path:caller,line:4,column:25}));
  assert.deepEqual(await definitions(f,caller,4,25),[]);
  await f.select(box);
  assert.deepEqual(await references(f,box,3,16),[]);
});

const lib=require('./editor.library-scope.cjs');
const app='src/App.zan', other='src/Other.zan', storePath=root+'/'+lib.library;
async function libraryFixture() {
  const f=await fixture({tabs:[app,other,child],projects:['server'],
    sources:new Map([[app,lib.caller],[other,lib.original],[child,lib.store]])});
  const intel=f.win.ZanIntelliSense, pkg=intel.createSdkIndex('windows-x64',lib.name);
  pkg.add(storePath,lib.store);
  intel.setPackageIndexes([lib.name],[pkg.snapshot()]);
  return f;
}
async function background(f,path,text,undo=false) {
  const active=f.state.activePath, model=f.model(path);
  await f.select(path);
  model.edit(text,undo);
  await f.select(active);
  await f.advance(500);
  assert.equal(f.model(path),model);
  assert.equal(f.tab(path).dirty,!undo);
  assert.equal(f.model(path).getValue(),text);
}

test('library scope: unimported namesake cannot steal package calls, overloads or aliases',async()=>{
  const f=await libraryFixture(), rel=f.win.ZanRelations, snapshots=[];
  for (const phase of ['original','dirty','undo']) {
    if (phase!=='original') await background(f,other,phase==='dirty'?lib.collision:lib.original,phase==='undo');
    const data=rel.libraryAt({path:app,line:6,column:12});
    const labels=f.win.ZanIntelliSense.provideCompletions(f.state.monaco,f.model(app),{lineNumber:6,column:12},[]);
    snapshots.push({labels:Array.from(labels.suggestions,x=>x.label).sort(),
      put:await definitions(f,app,6,13),alias:await definitions(f,app,9,15),text:await definitions(f,app,7,13),
      group:data?.symbol.path,sites:Array.from(data?.incoming||[],e=>e.site.line),
      local:rel.at({path:app,line:6,column:12})?.symbol.path});
  }
  assert.equal(f.disk.get(other),lib.original);
  assert.equal(f.calls.filter(c=>c.path===child).length,0);
  assert.deepEqual(snapshots,Array(3).fill({labels:['Put','Stock'],put:[[storePath,4,16]],alias:[[storePath,4,16]],
    text:[[storePath,5,19]],group:storePath,sites:[6,9],local:undefined}));
});

test('library scope: reject offline and self-consistent wrong online F2 targeting the foreign Store',async()=>{
  const f=await libraryFixture();
  await background(f,other,lib.collision);
  const ws=f.win.ZanWorkspace, origin={path:app,line:6,column:12};
  const edit=(line,column)=>({range:{start:{line:line-1,character:column-1}}});
  const wrong=[{path:other,edits:[edit(4,16)]},{path:app,edits:[edit(6,12),edit(9,14)]}];
  const outcomes=[()=>ws.localRename(origin,'Put','Send'),()=>ws.checkRenameCoverage(wrong,origin,'Put','Send')].map(run=>{
    try { run(); return 'allowed'; } catch(e) { return e.message; }
  });
  assert.deepEqual(outcomes.map(m=>/需要语言服务|无法确认|其他声明|遗漏/.test(m)),[true,true],outcomes.join(' / '));
});

for (const prefix of ['','src/']) test(`library scope: ${prefix||'no src'} exact Add calls survive draft and undo, never include foreign or unbound hits`,async()=>{
  const first=prefix+'App.zan', next=prefix+'Second.zan', unrelated=prefix+'Unbound.zan', outside='tests/Outside.zan';
  const sources=new Map([[first,lib.listSource('App')],[next,lib.second],[child,lib.listSource('Child')],
    [unrelated,lib.listSource('Bad').replace(/List<\w+>/g,'Missing')],[outside,lib.listSource('Outside')]]);
  if (!prefix) sources.delete(outside); // With src/, an independent file must stay independent.
  const f=await fixture({tabs:[...sources.keys()],sources,projects:['server'],status:{mainTarget:prefix},
    reply:m=>m==='references'?{ok:true,locations:[child,unrelated].map(path=>({path,range:{start:{line:3,character:14}}}))}:undefined});
  const observations=[];
  for (const phase of ['original','dirty','undo']) {
    if (phase!=='original') await background(f,next,phase==='dirty'?lib.draft:lib.second,phase==='undo');
    assert.equal(f.win.ZanRelations.sourceOf(child),undefined);
    observations.push({strings:await references(f,first,4,16),ints:await references(f,first,5,14)});
  }
  assert.equal(f.calls.filter(c=>c.path===child).length,0);
  assert.equal(f.disk.get(next),lib.second);
  const hit=(p,line,col)=>[root+'/'+p,line,col];
  const base={strings:[hit(first,4,15),hit(next,4,15)],ints:[hit(first,5,13),hit(next,5,13)]};
  assert.deepEqual(observations,[base,{strings:[hit(first,4,15),hit(next,5,14),hit(next,6,14)],
    ints:[hit(first,5,13),hit(next,7,13)]},base]);
});
