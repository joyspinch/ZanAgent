// node --test tests/editor.models.test.cjs
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash,webcrypto}=require('node:crypto');
const {setImmediate:drain}=require('node:timers/promises');
const js=name=>fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const root='X:/workspace', note=i=>`src/note${i}.txt`;
const body=p=>`正文 😀 ${p}`;
function disk(path,content=body(path)) {
  return {ok:true,path,content,digest:sha(content),rawDigest:sha('\uFEFF'+content),bom:true};
}

// Use the workbench restore, activation, history, editing and disposal paths.
// The mock tracks live URI ownership separately from the editor's model map.
function fixture() {
  const live=new Map(),reads=[],indexed=new Map(),sync=[],bindings=[],markers=[],nodes={};
  const document={addEventListener(){},getElementById:id=>nodes[id],body:{}};
  for (const id of ['modalPublishStudio','modalProjectConfig','pubStudioLog','classFilter']) nodes[id]={style:{}};
  const win={location:{href:'http://127.0.0.1/'},addEventListener(){},crypto:webcrypto,
    ZanWorkspace:{indent:()=>({})},ZanMarkdown:{create:()=>({activate(){},focus(){},changed(){}})},
    ZanIntelliSense:{sdkFile:()=>null,bindModelPath:(m,p)=>bindings.push([m,p]),
      indexWorkspaceFile:(p,text)=>indexed.set(p,text),removeWorkspaceFile:p=>indexed.delete(p),
      clearWorkspaceIndex:()=>indexed.clear()},
    ZanRelations:{sourceOf:p=>indexed.get(p),onChange(){}},require:()=>({UndoRedoGroup:class{}}),
    zan:{invoke(method,args){
      if (method==='wb_list_files') return {ok:true,rootPath:state.workspaceRoot,files:win.files.map(path=>({path}))};
      if (method==='wb_read_file') {reads.push(args);return win.read?.(args)??disk(args.path);}
    }}};
  const ctx=vm.createContext({window:win,document,performance,URL,AbortController,TextEncoder,
    setTimeout,clearTimeout,queueMicrotask,crypto:webcrypto});
  for (const name of ['zan-history','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai']) vm.runInContext(js(name),ctx);
  vm.runInContext(js('editor').replace('global.ZanEditor = {',`
    renderTabs=renderProblemsPanel=renderSymbolsPanel=revealActiveTab=checkTabExternalChange=
      updateStatusBar=syncEditorEdits=scheduleLspChange=invalidateDiagnostics=syncNavigation=
      queueProjectCheck=renderWatches=updateEditorDecorations=renderRunControls=renderDebugPanel=
      renderBreakpoints=renderSearchHits=resetProjectCheck=()=>{};
    projectDirs=new Set();
    syncLspOpen=tab=>global.synced(tab.path);
    recovery={adopt(){},edited(){},clear(){},dispose(){},release:lease=>global.released=lease};
    global.fixture={state,markEditorReady,openInitialOrPersistedFiles,disposeTabs,commitRename,restoreDraft,
      ensureModelsForPaths,applyDiskRead,navigation,clearReferences,registerZanMonacoLanguage,queryDocument,
      reference(model){relationsMod.setReferenceQuery({model,anchor:'ref'});}};
    global.ZanEditor = {`),ctx);
  const ed=win.ZanEditor, {state,markEditorReady,openInitialOrPersistedFiles}=win.fixture;
  ed.refreshWorkspaceSymbolIndex=()=>{};
  win.synced=p=>sync.push(p);
  state.workspaceRoot=root;
  let active,seq=0,peak=0,cursor=1;
  class Selection {
    constructor(a,b,c,d){Object.assign(this,{selectionStartLineNumber:a,selectionStartColumn:b,positionLineNumber:c,positionColumn:d});}
    getStartPosition(){return {lineNumber:this.selectionStartLineNumber,column:this.selectionStartColumn};}
    getEndPosition(){return {lineNumber:this.positionLineNumber,column:this.positionColumn};}
  }
  function createModel(text,language,uri){
    assert.ok(!live.has(uri),'duplicate URI '+uri);
    let changed,version=1,disposed=false;
    const marks=new Map();
    const model={id:++seq,uri,updateOptions(){},getValue:()=>text,getVersionId:()=>version,
      isDisposed:()=>disposed,isAttachedToEditor:()=>active===model,
      canUndo:()=>false,canRedo:()=>false,getLineContent:()=>text,getLinesContent:()=>[text],
      getLanguageId:()=>language,getFullModelRange:()=>({}),pushStackElement(){},
      getOptions:()=>({tabSize:4,insertSpaces:true}),getPositionAt:i=>i,
      deltaDecorations(old,add){
        assert.ok(!disposed);old.forEach(id=>marks.delete(id));
        return add.map(({range})=>{const id=Symbol();marks.set(id,range);return id;});
      },
      getDecorationRange(id){assert.ok(!disposed);return marks.get(id);},
      dispose(){assert.ok(!disposed);disposed=true;live.delete(uri);if(active===model)active=null;},
      onDidChangeContent(fn){assert.ok(!changed);changed=fn;},
      setValue(s){text=s;version++;changed?.({changes:[],isFlush:true});},
      edit(s,undo=false){text=s;version++;changed({changes:[],isUndoing:undo});},
      pushEditOperations(_,ops,cb,group){this.group=group;this.edit(ops[0].text);}
    };
    live.set(uri,model);peak=Math.max(peak,live.size);
    return model;
  }
  win.monaco=state.monaco={Selection,Range:class{},Uri:{file:p=>p},editor:{createModel,
    getModel:uri=>live.get(uri),setModelLanguage(){},setModelMarkers:m=>markers.push(m),
    TrackedRangeStickiness:{NeverGrowsWhenTypingAtEdges:1}}};
  state.editor={getModel:()=>active,getContribution(){},trigger(){},layout(){},
    setModel(m){active=m;cursor=1;},saveViewState:()=>({cursorState:cursor}),
    restoreViewState:v=>{cursor=v.cursorState;},getSelection:()=>active?new Selection(1,cursor,1,cursor):null};
  markEditorReady();
  const model=p=>state.modelsByKey[p.toLowerCase()];
  const tab=p=>state.tabs.find(t=>t.path===p);
  async function restore(files,activePath=files[0]){
    win.files=files;
    await openInitialOrPersistedFiles(root,0,{tabs:files,pinned:[files[0]],activePath});
  }
  async function open(start,end){
    for(let i=start;i<end;i++) assert.equal(await ed.openFile(note(i)),true);
  }
  return {...win.fixture,win,live,reads,indexed,sync,bindings,markers,ed,open,model,tab,restore,
    peak:()=>peak,created:()=>seq,cursor:()=>cursor,select:n=>{cursor=n;}};
}

test('121 restored models remain resident; 257 foreground opens keep tabs, URI identity, history and view',async()=>{
  const f=fixture(),files=Array.from({length:121},(_,i)=>note(i));
  await f.restore(files,note(120));
  assert.equal(f.live.size,121);
  const first=f.model(note(0));
  await f.open(121,128);
  assert.equal(f.model(note(0)),first);
  await f.ed.openFile(note(0));f.select(6);
  await f.open(128,129);
  assert.equal(f.model(note(0)),first,'revisited tab was the most recent');
  assert.equal(f.model(note(1)),undefined);
  await f.open(129,257);
  assert.equal(f.state.tabs.length,257);
  assert.equal(f.live.size,128);assert.ok(f.peak()<=129);
  assert.ok(first.isDisposed());
  assert.equal(f.tab(note(0)).pinned,true);
  assert.equal(f.navigation.entries().length,100);
  await f.ed.openFile(note(0));
  assert.equal(f.reads.length,257);
  assert.equal(f.cursor(),6);
  assert.equal(f.model(note(0)).getValue(),body(note(0)));
  assert.equal(f.live.size,128);
});

test('peek keeps all requested URIs available even if every previous model has undo history',async()=>{
  const f=fixture(),files=Array.from({length:132},(_,i)=>note(i));
  await f.restore(files);
  for(const m of f.live.values())m.canUndo=()=>true;
  const targets=files.slice(-2);
  await f.ensureModelsForPaths(targets);
  for(const p of targets)assert.equal(f.model(p)?.getValue(),body(p));
  await f.ed.openFile(files[0]);
  assert.equal(f.live.size,128);
});

function language(f){
  const m=f.state.monaco,commands=new Map();
  let actions;
  const api=obj=>new Proxy(obj,{get:(o,k)=>o[k]??(()=>{})});
  m.languages=api({CodeActionTriggerType:{Invoke:1},registerCodeActionProvider:(lang,p)=>{if(lang==='zan')actions=p;}});
  m.editor=api({...m.editor,registerCommand:(id,fn)=>commands.set(id,fn)});
  m.Range.fromPositions=x=>x;
  f.registerZanMonacoLanguage(m);
  return {commands,actions};
}

test('generate method retains the clean source until recomputing the edit on a cold target',async()=>{
  const f=fixture(),files=Array.from({length:129},(_,i)=>`src/T${i}.zan`);
  await f.restore(files);
  const source=f.model(files[0]),target=files.at(-1);
  for(const model of f.live.values())if(model!==source)model.canUndo=()=>true;
  const {commands}=language(f);
  const fix={path:target,signature:'exact',start:0,text:'method',placeholder:'method'};
  f.win.ZanActions={generateMethod(){assert.ok(!source.isDisposed());return fix;}};
  Object.assign(f.state.editor,{pushUndoStop(){},setSelection(){},focus(){},revealRangeInCenter(){},
    executeEdits(_,ops){this.getModel().edit(ops[0].text);return true;}});
  await commands.get('zan.generateMethod')(null,{root,path:files[0],modelId:source.id,version:1,fix});
  assert.equal(f.tab(target).content,'method');
  assert.ok(source.isDisposed(),'source released after the command');
});

test('LSP bulk edits resolve a cold open URI with its version for the lifetime of the action list',async()=>{
  const f=fixture(),files=Array.from({length:130},(_,i)=>`src/T${i}.zan`);
  await f.restore(files);
  const {actions}=language(f),src=files[0],path=files.at(-1);
  f.state.lspStatus.warmed=true;
  f.state.indexing=true;
  f.win.ZanIntelliSense.syntaxForModel=()=>({meta:{safe:false}});
  f.tab(src).sync={query:async()=>({ok:true,actions:[{title:'fix',files:[{path,edits:[{range:{},newText:'updated'}]}]}]})};
  const list=await actions.provideCodeActions(f.model(src),{startLineNumber:1,startColumn:1},{trigger:1},{});
  const [edit]=list.actions[0].edit.edits;
  const target=f.model(path);
  assert.ok(target && f.live.get(edit.resource)===target);
  assert.equal(edit.versionId,target.getVersionId());
  await f.open(130,270);
  assert.equal(f.model(path),target);
  list.dispose();
  await f.open(270,271);
  assert.ok(target.isDisposed());
});

test('a late language-service read on a cold page cannot outlive its first edit and undo',async()=>{
  const f=fixture(),files=Array.from({length:129},(_,i)=>`src/T${i}.zan`),path=files.at(-1);
  await f.restore(files);
  f.state.lspStatus.warmed=true;
  let reply;
  f.tab(path).sync={query:()=>new Promise(r=>{reply=r;})};
  const pending=f.queryDocument('wb_lsp_symbols',{path});
  await f.ed.openFile(path);
  f.model(path).edit('new');f.model(path).edit(body(path),true);
  reply({ok:true,symbols:[]});
  assert.equal(await pending,null);
});

test('cold draft recovery checks version through claim, including edit and undo',async()=>{
  for(const edit of [true,false]){
    const f=fixture(),p=note(139);
    await f.restore(Array.from({length:140},(_,i)=>note(i)));
    const doc={root,path:p,content:'recovered',base:disk(p).digest,rawBase:disk(p).rawDigest};
    const claim=async()=>{
      const model=f.model(p);
      await f.open(140,276);
      assert.equal(f.model(p),model);
      if(edit){model.edit('typed');model.edit(body(p),true);}
      return {id:1};
    };
    const done=f.restoreDraft(doc,()=>true,claim);
    if(edit)await assert.rejects(done,/文件或工程已变化/);
    else await done;
    assert.equal(f.tab(p).content,edit?body(p):'recovered');
    assert.equal(f.tab(p).dirty,!edit);
    assert.equal(f.win.released?.id,edit?1:undefined);
    if(!edit)assert.equal(f.ed.getActivePath(),p);
  }
});

test('Agent can update or delete a cold tab without loading a model, then rename and switch root',async()=>{
  const f=fixture(),files=Array.from({length:140},(_,i)=>`src/T${i}.zan`),[p,q]=files.slice(-2);
  await f.restore(files);
  const plan=f.ed.prepareAgentCommit(root,[p,q]);
  f.win.read=({path})=>path===p?disk(p,'changed'):{path,ok:false,missing:true};
  const before=f.created(),result=await f.ed.finishAgentCommit(plan.ticket,'committed');
  assert.deepEqual([...result.updated],[p]);
  assert.deepEqual([...result.deleted],[q]);
  assert.equal(f.indexed.get(p),'changed');assert.ok(!f.tab(q));
  const renamed='src/Moved.zan';
  await f.ed.onFileRenamed(p,renamed);
  assert.equal(f.tab(renamed).content,'changed');
  assert.equal(f.created(),before);
  f.win.files=[];f.win.read=null;
  await f.ed.onWorkspaceChanged('X:/other');
  assert.equal(f.state.tabs.length,0);assert.equal(f.live.size,0);
  await f.open(0,128);
  assert.equal(f.live.size,128);
});

test('large restore reads every buffer once, indexes and syncs cold tabs; peek and activation use the live buffer',async()=>{
  const f=fixture(),files=Array.from({length:256},(_,i)=>`src/T${i}.zan`),cold=files[230];
  await f.restore(files,files.at(-1));
  assert.deepEqual(Array.from(f.state.tabs,t=>t.path),files);
  assert.equal(f.ed.getActivePath(),files.at(-1));
  assert.ok(f.created()<=129);assert.equal(f.live.size,128);
  assert.equal(f.reads.length,256);
  assert.deepEqual(new Set(f.sync),new Set(files));
  assert.equal(f.indexed.get(cold),body(cold));
  assert.equal(f.model(cold),undefined);
  f.applyDiskRead(f.tab(cold),disk(cold,'new text'));
  assert.equal(f.model(cold),undefined);
  f.indexed.set(cold,'stale index');
  await f.ensureModelsForPaths([root+'/'+cold]);
  const model=f.model(cold);
  assert.equal(model.getValue(),'new text');
  assert.ok(f.markers.includes(model));
  await f.ed.openFile(cold);
  assert.equal(f.model(cold),model);
  assert.equal(f.bindings.filter(([m])=>m===model).length,1);
  assert.equal(f.reads.length,256);
  f.ed.onFileDeleted(files[235],true);
  assert.equal(f.tab(files[235]),undefined);assert.ok(!f.indexed.has(files[235]));
  f.disposeTabs([...f.state.tabs],false);
  assert.equal(f.live.size,0);
});

test('pressure protects edits, saved and undone history, in-flight operations, attached models and reference anchors',async()=>{
  const f=fixture();await f.open(0,12);
  const tabs=Array.from(f.state.tabs),models=tabs.map(t=>f.model(t.path));
  models[0].edit('dirty');
  models[1].edit('saved');Object.assign(tabs[1],{dirty:false,savedContent:'saved'});
  models[2].edit('temp');models[2].edit(body(note(2)),true);
  f.reference(models[3]);
  tabs[4].saving=Promise.resolve();
  tabs[5].recoveryPoint={};
  tabs[6].diskChanged=true;
  models[7].canUndo=()=>true;
  models[8].canRedo=()=>true;
  models[9].isAttachedToEditor=()=>true;
  tabs[10].saveUncertain=true;
  await f.open(12,270);
  for(let i=0;i<=10;i++)assert.equal(f.model(note(i)),models[i],note(i));
  assert.equal(f.model(note(11)),undefined);
  assert.equal(f.live.size,128);
  f.clearReferences();await f.open(270,271);
  assert.ok(models[3].isDisposed());
});

test('a cold Agent target opened while the disk read is pending keeps generation and undo checks',async()=>{
  for(const edit of [false,true]){
    const f=fixture(),p=note(150);
    await f.restore(Array.from({length:160},(_,i)=>note(i)));
    assert.equal(f.model(p),undefined);
    const plan=f.ed.prepareAgentCommit(root,[p]);assert.ok(plan.ok);
    let release;
    f.win.read=({path})=>path===p?new Promise(r=>{release=r;}):disk(path);
    const done=f.ed.finishAgentCommit(plan.ticket,'committed');
    await f.ed.openFile(p);
    const model=f.model(p);
    if(edit){model.edit('typed');model.edit(body(p),true);}
    await f.open(160,300);
    assert.equal(f.model(p),model);
    release(disk(p,'from Agent'));
    const result=await done;
    assert.equal(result.skipped.length,0);
    assert.equal(result.conflicts.length,Number(edit));
    assert.equal(result.updated.length,Number(!edit));
    assert.equal(model.getValue(),edit?body(p):'from Agent');
    assert.equal(f.tab(p).dirty,edit);
  }
});

test('workflow pins every cold open target before awaiting any reply and rejects edit then undo',async()=>{
  const f=fixture(),paths=[note(137),note(138)];
  await f.restore(Array.from({length:145},(_,i)=>note(i)));
  const edits=paths.map((path,i)=>({path,key:path,step:i+1,root,revision:0,...disk(path)}));
  assert.equal(f.model(paths[1]),undefined);
  let release;
  f.win.read=({path})=>path===paths[0]?new Promise(r=>{release=r;}):disk(path);
  const done=f.ed.verifyWorkflowEdits(edits,()=>true);
  const rejected=assert.rejects(done,/第 2 步/);
  const other=f.model(paths[1]);assert.ok(other);
  await f.open(145,285);
  assert.equal(f.model(paths[1]),other);
  other.edit('temp');other.edit(body(paths[1]),true);
  release(disk(paths[0]));
  await rejected;
  f.win.read=null;
  await f.ed.verifyWorkflowEdits(edits,()=>true);
  await f.open(285,420);
  assert.equal(f.model(paths[0]),undefined,'verification released its temporary hold');
});

test('first workflow verification on a cold tab checks the raw BOM and rejects a stale workspace',async()=>{
  const f=fixture(),path=note(129);
  await f.restore(Array.from({length:130},(_,i)=>note(i)));
  const edit={key:path,step:4,root,revision:0,...disk(path)};
  f.win.read=({path})=>({...disk(path),rawDigest:edit.digest,bom:false});
  await assert.rejects(f.ed.verifyWorkflowEdits([{...edit,revision:1}],()=>true),/第 4 步/);
  assert.equal(f.model(path),undefined);
  assert.equal(f.reads.length,130);
  await assert.rejects(f.ed.verifyWorkflowEdits([edit],()=>true),/第 4 步/);
  assert.equal(f.reads.length,131);
  assert.equal(f.tab(path).rawDigest,edit.rawDigest);
  assert.equal(f.tab(path).dirty,false);
});

test('cross-file edits materialize cold tabs as one undo group without losing the active view',async()=>{
  const f=fixture(),files=Array.from({length:150},(_,i)=>`src/T${i}.zan`);
  await f.restore(files);
  const plans=files.slice(-2).map(path=>({path,tab:f.tab(path),edits:[{range:{},newText:'draft '+path}]}));
  assert.ok(plans.every(file=>!f.model(file.path)));
  f.commitRename(plans);
  await drain();
  assert.ok(plans[0].model.group && plans[0].model.group===plans[1].model.group);
  for(const file of plans){
    assert.ok(file.tab.dirty);assert.equal(file.tab.content,'draft '+file.path);
    assert.equal(f.model(file.path),file.model);
  }
  assert.equal(f.ed.getActivePath(),files[0]);
});
