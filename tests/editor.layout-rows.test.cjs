// node --test tests/editor.layout-rows.test.cjs
// Exercise the shipped menu and layout scripts without starting a desktop host.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const paneKey = 'zan.panes.v1', rowsKey = 'zan.expandedTabRows';

function page({read={}, cache={}, write=()=>true, blocked=false}={}) {
  const calls=[], actions={}, handlers={};
  let timer, frame, reads=0;
  const element=()=>{
    const classes=new Set();
    return {dataset:{},isConnected:true,style:{},classList:{
      add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k),
      toggle:(k,on)=>on?classes.add(k):classes.delete(k)
    },focus(){document.activeElement=this},setAttribute(k,v){this[k]=v},append(){},
    setPointerCapture(){},hasPointerCapture(){return false}};
  };
  const left=element(), right=element(), bar=element(), row=element(), menu=element(), editor=element();
  for(const pane of [left,right]){
    pane.parentElement={clientWidth:1440};
    pane.querySelector=()=>null;
    pane.append=grip=>pane.grip=grip;
    pane.getBoundingClientRect=()=>({width:parseInt(pane.style.width)||300});
    pane.style={getPropertyValue:k=>pane.style[k]||'',setProperty:(k,v)=>pane.style[k]=v,removeProperty:k=>delete pane.style[k]};
  }
  const tab={path:'src/Order.zan',name:'Order.zan'};
  row.dataset.path=tab.path;row.closest=()=>row;
  bar.children=[row];bar.addEventListener=(key,fn)=>handlers[key]=fn;
  Object.assign(menu,{replaceChildren(){},append(b){actions[b.dataset.action]=b},querySelector:()=>actions.pin});
  const document={activeElement:editor,createElement:element,addEventListener(){},body:{dataset:{},removeAttribute(){}},
    getElementById:id=>id==='tabMenu'?menu:element(),
    querySelector:key=>({'.sidebar-left':left,'.sidebar-right':right,'#editorTabsBar':bar,
      '#tabMenu [data-action="more-rows"]':actions['more-rows']})[key]};
  const localStorage={
    getItem(k){if(blocked)throw Error('denied');return cache[k]??null},
    setItem(k,v){if(blocked)throw Error('quota');cache[k]=v}
  };
  const window={addEventListener(){},localStorage,zan:{invoke(method,data){
    assert.equal(method,'workbenchLayout');
    if(data==='read'){reads++;return read}
    const snapshot=structuredClone(data);
    calls.push(snapshot);
    return write(snapshot);
  }}};
  const context=vm.createContext({window,document,localStorage,innerWidth:1440,innerHeight:880,
    ResizeObserver:class{observe(){}},requestAnimationFrame(fn){frame=fn;return 1},cancelAnimationFrame(){frame=null},
    setTimeout(fn,ms){assert.equal(ms,120);timer=fn;return 1},clearTimeout(){timer=null}});
  for(const file of ['zan-tabs.js','zan-layout.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../web',file),'utf8'),context,{filename:file});
  window.ZanTabs.create({bar,tabs:()=>[tab],active:()=>tab,activate(){assert.fail('tab activated')}});
  const open=()=>{
    handlers.contextmenu({target:row,clientX:5,clientY:10,preventDefault(){}});
    return actions['more-rows'];
  };
  const toggle=async()=>{
    const b=open(),checked=b['aria-checked'];
    await b.onclick();
    assert.equal(document.activeElement,editor);
    assert.equal(bar.classList.contains('expanded-rows'),checked==='false');
  };
  return {left,right,open,toggle,cache,calls,rows:()=>bar.classList.contains('expanded-rows')?4:2,
    set:window.ZanLayout.setTabRows,reads:()=>reads,flush:()=>timer?.(),frame:()=>frame(),
    key:(pane,key)=>pane.grip.onkeydown({key,preventDefault(){},stopPropagation(){}})};
}

test('new origin loads native rows even with an older pane cache and updates an open menu',async()=>{
  const p=page({cache:{[paneKey]:'{"left":312}',[rowsKey]:'off'},read:{left:380,tabRows:4}});
  const menu=p.open();
  assert.equal(menu['aria-checked'],'false');
  await tick();
  assert.equal(menu['aria-checked'],'true');
  assert.equal(p.rows(),4);
  assert.equal(p.left.style.width,'312px');
  await menu.onclick();await tick();
  assert.equal(p.rows(),2);
  assert.equal(p.reads(),1);
  assert.deepEqual(p.calls,[{left:312,patch:{tabRows:2}}]);
  const other=page({read:{left:380,tabRows:2},cache:{[rowsKey]:'on'}});
  await tick();
  assert.equal(other.rows(),2);
  assert.equal(other.left.style.width,'380px');
  assert.deepEqual(other.calls,[]);
});

test('old layouts retain the local fallback, invalid row counts never turn into preferences',async()=>{
  for(const value of [undefined,null,0,1,3,5,4.5,'4',true,{},[4]]){
    const p=page({read:{left:285,tabRows:value},cache:{[rowsKey]:'on'}});
    await tick();p.set(value);await tick();
    assert.equal(p.rows(),4);assert.equal(p.left.style.width,'285px');
    assert.deepEqual(p.calls,[]);
  }
  const p=page({read:{right:372}});
  await tick();assert.equal(p.rows(),2);
  await p.toggle();await tick();
  assert.equal(p.cache[rowsKey],'on');
  assert.deepEqual(p.calls,[{right:372,patch:{tabRows:4}}]);
});

test('late read cannot undo a toggle, resize or reset, untouched panes join the cached snapshot',async()=>{
  for(const reset of [false,true]){
    const read=Promise.withResolvers(),p=page({read:read.promise});
    p.key(p.left,reset?'Enter':'ArrowRight');
    await p.toggle();await tick();
    assert.equal(p.rows(),4);assert.equal(p.calls.length,0);
    read.resolve({tabRows:2,left:328,right:370});
    await tick();
    assert.equal(p.rows(),4);assert.equal(p.left.style.width,reset?undefined:'308px');
    assert.equal(p.right.style.width,'370px');
    const sizes=reset?{right:370}:{left:308,right:370};
    assert.deepEqual(JSON.parse(p.cache[paneKey]),sizes);
    assert.deepEqual(p.calls,[{...sizes,patch:{left:reset?0:308,tabRows:4}}]);
    assert.equal(p.reads(),1);
  }
});

test('one held write coalesces repeated toggles and interleaved committed resizes into one final write',async()=>{
  const hold=Promise.withResolvers(),disk={left:320,right:360};
  let active=0,peak=0;
  const p=page({read:{...disk},async write({patch}){
    peak=Math.max(peak,++active);
    if(p.calls.length===1)await hold.promise;
    Object.assign(disk,patch);active--;return true;
  }});
  await tick();await p.toggle();await tick();
  p.key(p.left,'ArrowRight');p.flush();
  for(let i=0;i<51;i++)await p.toggle();
  p.key(p.left,'ArrowRight');p.flush();await tick();
  assert.equal(p.rows(),2);assert.equal(p.calls.length,1);
  disk.right=391; // a second client changed an unrelated field
  hold.resolve();await tick();
  assert.equal(peak,1);assert.equal(p.reads(),1);
  assert.deepEqual(p.calls.map(c=>c.patch),[{tabRows:4},{left:336,tabRows:2}]);
  assert.deepEqual(disk,{left:336,right:391,tabRows:2});
});

test('drag frames cannot leak into a row write, cancel restores the old size, release commits once',async()=>{
  const p=page({read:{left:320}});
  await tick();
  const g=p.left.grip,point=clientX=>({button:0,pointerId:2,clientX,preventDefault(){}});
  g.onpointerdown(point(0));g.onpointermove(point(24));p.frame();
  assert.equal(p.left.style.width,'344px');assert.equal(p.calls.length,0);
  p.set(4);await tick();
  assert.deepEqual(p.calls,[{left:320,patch:{tabRows:4}}]);
  g.onpointercancel();assert.equal(p.left.style.width,'320px');
  g.onpointerdown(point(0));g.onpointerup(point(40));p.flush();await tick();
  assert.equal(p.left.style.width,'360px');
  assert.deepEqual(p.calls[1],{left:360,patch:{left:360}});
});

test('load during a drag leaves the pointer in charge and supplies the cancel baseline',async()=>{
  const read=Promise.withResolvers(),p=page({read:read.promise}),g=p.left.grip;
  g.onpointerdown({button:0,pointerId:1,clientX:0,preventDefault(){}});
  g.onpointermove({pointerId:1,clientX:24});p.frame();
  p.set(4);
  read.resolve({left:350,tabRows:2});await tick();
  assert.equal(p.left.style.width,'324px');
  assert.deepEqual(p.calls,[{left:350,patch:{tabRows:4}}]);
  g.onpointercancel();
  assert.equal(p.left.style.width,'350px');
  assert.equal(p.rows(),4);
});

test('an older write failure cannot drop newer commits or start another write ahead of a pending drag release',async()=>{
  const hold=Promise.withResolvers(),p=page({write:()=>p.calls.length===1?hold.promise:true});
  p.set(4);await tick();
  p.set(2);p.key(p.right,'ArrowLeft');
  hold.reject(Error('blocked'));await tick();
  assert.equal(p.calls.length,1);
  p.flush();await tick();
  assert.equal(p.rows(),2);
  assert.deepEqual(p.calls.map(c=>c.patch),[{tabRows:4},{tabRows:2,right:308}]);
});

test('rejected or failed writes leave the current layout usable without retries or stale rollback',async()=>{
  for(const fail of [()=>false,()=>null,()=>Promise.reject(Error('offline')),()=>{throw Error('busy')}]){
    const p=page({blocked:true,read:Promise.reject(Error('read')),write:fail});
    await tick();await p.toggle();await tick();
    assert.equal(p.rows(),4);assert.equal(p.calls.length,1);
    await p.toggle();await tick();assert.equal(p.rows(),2);
    assert.deepEqual(p.calls.map(c=>c.patch),[{tabRows:4},{tabRows:2}]);
    assert.equal(p.reads(),1);
  }
});
