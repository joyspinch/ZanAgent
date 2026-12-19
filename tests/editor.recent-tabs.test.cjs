// node --test tests/editor.recent-tabs.test.cjs
// Exercise the real picker with a small DOM double. Native key delivery and
// Monaco view state belong to the WebView2 scenario.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../web/editor.js'),'utf8');
const bind=source.slice(source.indexOf('  function bindOpenTabs()'),source.indexOf('  function renderTabs()'));

function fixture(native=true) {
  function events() {
    const handlers={};
    return {
      addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
      emit(type,options={}) {
        const e={type,target:document.activeElement,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},...options};
        for(const fn of handlers[type]||[]) fn(e);
        return !!e.defaultPrevented;
      }
    };
  }
  const document={...events(),querySelector:()=>null,querySelectorAll:()=>[]};
  const global={...events(),location:{hostname:'127.0.0.1'},navigator:{platform:'Win32'}};
  global.top=global;
  if(native) global.chrome={webview:{postMessage(){}}};
  const node=()=>({...events(),attrs:{},dataset:{},style:{},value:'',hidden:false,children:[],
    classList:{add(){},remove(){}},contains(n){return n===this;},closest:()=>null,matches:()=>false,
    setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},
    focus(){document.activeElement=this;document.emit('focusin');},getClientRects(){return this.hidden?[]:[{}];},
    getBoundingClientRect:()=>({right:700,bottom:60}),scrollIntoView(){},replaceChildren(){this.children=[];}});
  const menu=node(), list=node(), input=node(), toggle=node(), editor=node(), detail=node();
  document.body=node();
  menu.hidden=true;
  menu.contains=t=>[menu,list,input].includes(t);
  input.parentElement=node();
  list.querySelector=()=>list.children.find(row=>row.attrs['aria-selected']==='true');
  Object.defineProperty(list,'innerHTML',{set(html){
    this.children=Array.from(html.matchAll(/aria-current="([^"]+)" data-path="([^"]+)"/g),([,current,path],i)=>
      ({...node(),current,path,id:`openTabOption${i}`}));
  }});
  const nodes={openTabsMenu:menu,openTabsSearch:input,openTabsList:list,openTabsPath:detail,
    btnOpenTabs:toggle,openTabsCount:node(),editorTabsBar:node(),monacoEditorContainer:node()};
  editor.closest=q=>/editorWorkbenchStage|monacoEditorContainer|textarea|inputarea/.test(q)?editor:null;
  editor.matches=q=>q.includes('inputarea');
  editor.focus();
  const [a,b,c,d]=['a','east','west','d'].map(dir=>({path:dir+'/Order.zan',name:'Order.zan'}));
  const state={workspaceRoot:'X:/one',tabs:[a,b,c,d],editor:{getDomNode:()=>nodes.monacoEditorContainer,hasTextFocus:()=>false}};
  const commits=[];
  function activate(t){state.active=t;picker.update();}
  const context={document,global,state,innerWidth:900,innerHeight:600,workspaceRevision:1,switchingWorkspace:false,
    el:id=>nodes[id],openTabsShortcut:'Ctrl+Alt+T',tabDialogOpen:()=>context.dialog,
    tabDirectoryHints:()=>({dirs:new Map()}),tabNameMarkup:t=>t.name,tabDiagnostics:()=>'',escapeHtml:s=>s,
    pathKey:s=>(s||'').toLowerCase(),getActiveTab:()=>state.active,
    activateFromTabBar(path){commits.push(path);activate(state.tabs.find(t=>t.path===path));}};
  const picker=vm.runInNewContext(bind+'\nbindOpenTabs()',context);
  for(const t of [a,c,d,b,c]) activate(t);
  const down=(key,extra)=>document.emit('keydown',{key,ctrlKey:true,...extra});
  const step=(shiftKey=false)=>assert.equal(down('Tab',{shiftKey}),true);
  const release=()=>document.emit('keyup',{key:'Control',ctrlKey:false});
  return {state,context,picker,a,b,c,d,document,global,editor,menu,list,input,toggle,detail,commits,down,step,release,node};
}

test('recent order is independent of pinning, previews once per step and commits only on Control release',()=>{
  const {a,b,c,d,state,picker,step,release,list,detail,menu,commits,editor,document}=fixture();
  state.tabs=[d,a,b,c];d.pinned=true;picker.update();
  step();
  assert.deepEqual(list.children.map(r=>r.path),[c,b,d,a].map(t=>t.path));
  assert.equal(list.children[0].current,'page');
  assert.equal(list.querySelector().path,b.path);
  step();assert.equal(detail.textContent,d.path);
  step(true);document.emit('keyup',{key:'Shift',ctrlKey:true});
  assert.equal(document.activeElement,editor);
  assert.deepEqual(commits,[]);
  release();release();
  assert.equal(menu.hidden,true);
  step();release();
  step(true);release();
  assert.deepEqual(commits,[b.path,c.path,a.path]);
  assert.deepEqual(state.tabs,[d,a,b,c]);
});

test('cancelled previews never promote the candidate or apply a late keyup',()=>{
  for(const cancel of [
    f=>f.down('Escape'),f=>f.global.emit('blur'),f=>f.document.emit('compositionstart'),
    f=>f.document.emit('pointerdown'),f=>f.node().focus(),f=>f.down('s'),f=>f.document.emit('beforeinput'),
    f=>{f.document.activeElement=f.document.body;}, // blur() without a new focusin
    f=>{f.context.switchingWorkspace=true;},f=>{f.context.workspaceRevision++;},
    f=>{f.state.workspaceRoot='X:/two';},f=>{f.context.dialog=true;},
    f=>{f.state.tabs[1]={...f.b};f.picker.update();},f=>{f.state.active=f.d;f.picker.update();},
    f=>{f.state.tabs[1]={...f.b};},f=>f.down('Control')
  ]) {
    const f=fixture();
    f.step();cancel(f);f.release();
    assert.deepEqual(f.commits,[],String(cancel));
    assert.equal(f.menu.hidden,true,String(cancel));
  }
  const f=fixture();
  f.step();f.step();f.down('Escape');f.release();
  f.step();f.release();assert.deepEqual(f.commits,[f.b.path]);
});

test('renaming tracks the object, closing a different tab never retargets, cycling home is a no-op',()=>{
  const {state,picker,b,step,release,commits,detail}=fixture();
  step();step(true);release();assert.deepEqual(commits,[]);
  step();b.path='renamed.zan';state.tabs.pop();picker.update();
  assert.equal(detail.textContent,b.path);
  release();assert.deepEqual(commits,[b.path]);
});

test('a redrawn focused title keeps its gesture, background restores join only the next gesture',()=>{
  const {state,picker,c,b,node,step,release,commits,menu,list}=fixture();
  function focusTitle() {
    const row=node();
    row.dataset.path=c.path;
    row.closest=q=>q.includes('.editor-tab')||q.includes('#editorWorkbenchStage')?row:null;
    row.focus();
  }
  focusTitle();step();
  const background={path:'background.zan',name:'background.zan'};
  state.tabs.push(background);c.dirty=true;picker.update();focusTitle();
  assert.equal(menu.dataset.mode,'recent');
  assert.equal(list.children.length,4);
  assert.equal(list.querySelector().path,b.path);
  release();assert.equal(menu.dataset.mode,undefined);
  step(true);release();
  assert.deepEqual(commits,[b.path,background.path]);
});

test('browser, IME, text fields and the normal open-files search keep their own shortcuts',()=>{
  assert.equal(fixture(false).down('Tab'),false);
  const {down,document,editor,toggle,menu,input,list,state,node}=fixture();
  for(const extra of [{isComposing:true},{keyCode:229},{altKey:true},{metaKey:true},{ctrlKey:false},
    {getModifierState:k=>k==='AltGraph'}]) assert.equal(down('Tab',extra),false);
  const field=node();
  field.closest=q=>/editorWorkbenchStage|input,/.test(q)?field:null;
  field.focus();assert.equal(down('Tab'),false);
  editor.focus();
  document.emit('compositionstart');assert.equal(down('Tab'),false);document.emit('compositionend');
  assert.equal(down('Tab'),true);assert.equal(input.parentElement.style.display,'none');
  down('Escape');assert.equal(input.parentElement.style.display,'');
  toggle.onclick();assert.equal(document.activeElement,input);
  assert.deepEqual(list.children.map(t=>t.path),state.tabs.map(t=>t.path));
  input.value='west';input.oninput();assert.equal(down('Tab'),false);
  assert.equal(input.value,'west');assert.equal(menu.hidden,false);
  assert.equal(list.children.length,1);
});
