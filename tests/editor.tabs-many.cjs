// ./tests/editor.project.ps1 -TabsMany [-UseWebSource] [-TabsManyShortcut Control+Alt+t]
// Set ZAN_TABS_MANY_CAPACITY=1 to include the 257-file capacity case.
// A normal run reports capacity as not requested, never as passed.
// Separate from the 24-file comparison. PowerShell owns the host and fixture cleanup.
// prepare(root) follows editor.tabs.cjs --prepare in a fresh isolated project.
// await exercise(page,{root,output,shortcut}) uses a fresh Chromium page on that host.
// verifyDisk(root) can also be called after closing the host, before removing the fixture.
// Separate native restart check: node tests/editor.tabs-many.cjs --restart [bin/ZanAgent.exe]
// Three real WebView2 launches, one private profile. JSONL evidence goes to stdout.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {createHash} = require('node:crypto');
const {exercise:exerciseActivation,toggleRows} = require('./editor.tab-activation.cjs');

const base = [
  'App','Checkout','Invoice','north/Order','Login','仓库/库存','Customer',
  'InternationalPaymentReconciliationController','east/core/Price','Cart','User',
  'east/core/Order','Report','Store','west/core/Price','账务/库存','Tax','Item',
  '跨区域库存调拨与历史对账明细查询服务','west/core/Order','Payment','Audit','Log','MainView'
].map(name=>`src/${name}.zan`);
const orders = ['east','west'].map(side=>`src/release-module-2026-${side}/shared/Order.zan`);
const files = base.concat(Array.from({length:96},(_,i)=>{
  const n=i+25;
  return n===60 ? orders[0] : n===61 ? orders[1] : `src/many/Page${String(n).padStart(3,'0')}.zan`;
}));
const drafts=[files[30],files[107]];
// Add these only after the original 120-file run, including both undo checks.
const labels=[
  ...['Server','Client'].map(token=>({token,file:`${base[7].slice(4,-4)}.${token}.zan`})),
  ...['服务端','客户端'].map(token=>({token,file:`${base[18].slice(4,-4)}.${token}.zan`})),
  ...['alpha','bravo'].flatMap(group=>['east','west'].map(token=>({
    group,token,file:`${group}-release-module-2026-${token}/shared/Order.zan`
  })))
].map(item=>({...item,p:'src/label-cases/'+item.file}));
function labelFiles(root,create=false) {
  isolated(root);
  const dir=path.join(root,'src/label-cases');
  if (create) fs.mkdirSync(dir);
  for (const [i,{p,group,file}] of labels.entries()) {
    const text=`// ${p}\nclass TitleCase${i} {}\n`;
    if (create) {
      if (group) {
        const folder=path.join(dir,file.split('/')[0]);
        fs.mkdirSync(folder);fs.mkdirSync(path.join(folder,'shared'));
      }
      fs.writeFileSync(path.join(root,p),text,{flag:'wx'});
    }
    assert.equal(read(root,p).toString(),text);
  }
}
const manifest='.test/tabs-many.json';
const normalize=text=>text.replaceAll('\r\n','\n');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function isolated(root) {
  assert.match(path.basename(root),/^zan-project-check-[a-f0-9]{32}$/);
  const real=fs.realpathSync(root);
  assert.equal(path.dirname(real),fs.realpathSync(tmpdir()));
  assert.equal(path.basename(real),path.basename(root));
  for (const dir of ['src','.test','.test/profile']) assert.equal(fs.realpathSync(path.join(root,dir)),path.join(real,dir));
}
function read(root,p) {
  const file=path.join(root,p);
  assert.equal(fs.realpathSync(file),path.join(fs.realpathSync(root),p));
  return fs.readFileSync(file);
}
function prepare(root) {
  isolated(root);
  const hashes=base.map(p=>digest(read(root,p)));
  // Each new top-level directory must be absent. Never follow existing nested links.
  for (const name of ['many','release-module-2026-east','release-module-2026-west']) {
    const dir=path.join(root,'src',name);
    fs.mkdirSync(dir);
    if (name!=='many') fs.mkdirSync(path.join(dir,'shared'));
  }
  for (let i=base.length;i<files.length;i++) {
    const p=files[i], text=`// ${p}\nclass Document${i+1} {\n    public int Value() { return ${i+1}; }\n}\n`;
    fs.writeFileSync(path.join(root,p),text,{flag:'wx'});
    hashes.push(digest(text));
  }
  fs.writeFileSync(path.join(root,manifest),JSON.stringify({files,hashes}),{flag:'wx'});
  verifyDisk(root);
}
function verifyDisk(root) {
  isolated(root);
  const expected=JSON.parse(read(root,manifest));
  assert.deepEqual(expected.files,files);
  const originals=files.map(p=>read(root,p));
  assert.deepEqual(files.filter((_,i)=>digest(originals[i])!==expected.hashes[i]),[],'source bytes changed');
  return originals;
}

// Added only after the original 120-file checks. Same relative path, different project and bytes.
const childFiles={'next/zan.proj':'name = NextOnly\ntype = console\nentry = src/App.zan\ncapabilities = []\n',
  'next/src/App.zan':'class NextOnly { public static void Main() {} }\n'};
function childProject(root,create=false) {
  isolated(root);
  if (create) for (const dir of ['next','next/src']) fs.mkdirSync(path.join(root,dir));
  for (const [p,text] of Object.entries(childFiles)) {
    if (create) fs.writeFileSync(path.join(root,p),text,{flag:'wx'});
    assert.equal(read(root,p).toString(),text);
  }
}

const overflow=Array.from({length:257},(_,i)=>`next/src/limits/note${i}.txt`);
function limitFiles(root,create=false) {
  childProject(root);
  if (create) fs.mkdirSync(path.join(root,'next/src/limits'));
  for (const [i,p] of overflow.entries()) {
    const text=`ChildRestoreLimit_${i}_end\n`;
    if (create) fs.writeFileSync(path.join(root,p),text,{flag:'wx'});
    assert.equal(read(root,p).toString(),text);
  }
}

// Sample before a locator action could scroll the element into view.
function exposed(el) {
  const r=el.getBoundingClientRect(), b=el.closest('#openFilesList,#projectFilesList')?.getBoundingClientRect();
  return r.width>0 && r.height>0 && (!b || (r.top>=b.top-1 && r.bottom<=b.bottom+1)) &&
    [.05,.5,.95].every(x=>el.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height/2)));
}

// Sample without focusing or scrolling any locator. A tooltip or an off-screen suffix
// does not disambiguate two labels. Measure the distinguishing glyphs in the clip.
function strip(probe) {
  const bar=document.getElementById('editorTabsBar'), box=bar.getBoundingClientRect();
  const left=box.left+bar.clientLeft,top=box.top+bar.clientTop;
  const right=left+bar.clientWidth,bottom=top+bar.clientHeight;
  const inside=r=>r.width>0 && r.height>0 && r.left>=left-.5 && r.right<=right+.5 &&
    r.top>=top-.5 && r.bottom<=bottom+.5;
  const readable=(el,token)=>{
    if (!el || !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
    const range=document.createRange();
    range.selectNodeContents(el);
    if (token) {
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      let node,index;
      while ((node=walker.nextNode()) && (index=node.data.indexOf(token))<0) {}
      if (!node) return false;
      range.setStart(node,index);range.setEnd(node,index+token.length);
      el=node.parentElement;
    }
    const bounds=el.getBoundingClientRect();
    const r=range.getBoundingClientRect(),style=getComputedStyle(el);
    // Overflow ellipses cover part of the text range even when its coordinates fit.
    const ellipsis=el.scrollWidth>el.clientWidth && style.textOverflow==='ellipsis'?parseFloat(style.fontSize):0;
    const rtl=style.direction==='rtl';
    return inside(r) && r.left>=bounds.left+(rtl?ellipsis:0)-.01 && r.right<=bounds.right-(rtl?0:ellipsis)+.01 &&
      [.05,.5,.95].every(f=>el.contains(document.elementFromPoint(r.left+r.width*f,r.top+r.height/2)));
  };
  const rows=[...bar.querySelectorAll('.editor-tab[data-path]')];
  const focused=document.activeElement,ed=monaco.editor.getEditors()[0],s=ed.getSelection();
  const items=rows.map(row=>{
    const rect=row.getBoundingClientRect(),p=row.dataset.path;
    const item={path:p,y:Math.round(rect.top-top+bar.scrollTop),height:rect.height,
      visible:inside(rect),active:row.classList.contains('active'),focus:row===focused};
    if (item.visible || item.active || item.focus) {
      const title=row.querySelector('.editor-tab-name'),hint=row.querySelector(':scope > .editor-tab-dir');
      item.title=title?.textContent;
      item.full=readable(title);
      if (p===probe?.p) {
        const target=probe.group?hint:title;
        item.token=probe.token;
        item.readable=readable(target,probe.token);
        item.titleWidth=title.getBoundingClientRect().width;
        item.dirty=readable(row.querySelector('.editor-tab-dirty'));
        item.pinned=!!row.querySelector('.tab-pin');
      }
      if (p===probe?.peer?.p) item.readable=readable(title,probe.peer.token);
      if (hint) {
        item.hint=hint.textContent;
        item.hintFull=readable(hint);
        item.east=readable(hint,'east');
        item.west=readable(hint,'west');
      }
    }
    return item;
  });
  return {active:items.find(t=>t.active),focus:items.find(t=>t.focus),visible:items.filter(t=>t.visible),
    scroll:[bar.scrollLeft,bar.scrollTop],extent:[bar.scrollWidth,bar.scrollHeight],size:[bar.clientWidth,bar.clientHeight],
    count:items.length,badge:document.getElementById('openTabsCount').innerText,
    tabStops:rows.filter(t=>t.tabIndex>=0).map(t=>t.dataset.path),
    closeStops:[...bar.querySelectorAll('.editor-tab-close:enabled')].filter(b=>b.tabIndex>=0).length,
    button:focused===document.getElementById('btnOpenTabs'),focusedElement:focused.id||focused.className||focused.tagName,
    editor:{path:ZanEditor.getActivePath(),model:ed.getModel().id,text:ed.getValue(),focus:ed.hasTextFocus(),
      selection:[s.selectionStartLineNumber,s.selectionStartColumn,s.positionLineNumber,s.positionColumn],
      dirty:rows.filter(r=>ZanEditor.isFileDirty(r.dataset.path)).map(r=>r.dataset.path)}};
}

async function exercise(page,{root,output,shortcut,host}) {
  const originals=verifyDisk(root);
  const report={ok:false,host,files,hashes:originals.map(digest),shortcut,opened:0,checks:[],samples:{},errors:[],failures:[]};
  const capacity=report.capacity={requested:process.env.ZAN_TABS_MANY_CAPACITY==='1',stage:'not-requested'};
  if (capacity.requested) capacity.stage='waiting';
  const save=()=>fs.writeFileSync(path.join(output,'tabs-many.json'),JSON.stringify(report,null,2)+'\n');
  const screenshot=name=>page.screenshot({path:path.join(output,`tabs-many-${name}.png`)});
  const loc=s=>page.locator(s),key=k=>page.keyboard.press(k);
  const tab=p=>loc(`#editorTabsBar .editor-tab[data-path="${p}"]`);
  const menu=loc('#openTabsMenu'),search=loc('#openTabsSearch'),button=loc('#btnOpenTabs');
  const options=loc('#openTabsList .editor-tabs-option[data-path]');
  const paths=rows=>rows.evaluateAll(els=>els.map(e=>e.dataset.path));
  const at=p=>page.waitForFunction(p=>ZanEditor.getActivePath()===p &&
    document.querySelector('#editorTabsBar .editor-tab.active')?.dataset.path===p,p);
  const open=async p=>{await page.evaluate(p=>ZanEditor.openFile(p),p);await at(p);};
  const sample=async (name,probe)=>{
    await page.evaluate(async()=>{
      await document.fonts.ready;
      const bar=document.getElementById('editorTabsBar');
      let previous,stable=0;
      for (let frame=0;frame<90;frame++) {
        await new Promise(requestAnimationFrame);
        const now=[bar.scrollLeft,bar.scrollTop,bar.scrollWidth,bar.scrollHeight,bar.clientWidth,bar.clientHeight].join();
        stable=now===previous?stable+1:0;
        if (stable>=4) return;
        previous=now;
      }
      throw Error('Tab layout did not settle');
    });
    return report.samples[name]=await page.evaluate(strip,probe);
  };
  const active=(state,p)=>{
    assert.equal(state.active?.path,p);
    assert.equal(state.editor.path,p);
    assert.equal(state.active.title,path.basename(p));
    assert.ok(state.active.visible && state.active.full,`Active title clipped or hidden: ${p}`);
  };
  const saved=new Map();
  function unchanged(state,p,focus=false) {
    const {focus:editorFocus,...model}=state.editor;
    assert.deepEqual(model,saved.get(p),`Draft, selection or model changed: ${p}`);
    if (focus) assert.ok(editorFocus,'Editor did not regain text focus');
  }
  const issue=e=>String(e.stack||e).replace(/http:\/\/127\.0\.0\.1:\d+\/\w+\//g,'[local]/');
  const pageError=e=>{
    const index=report.errors.push(issue(e))-1;
    if (capacity.events) capacity.events.push({stage:capacity.stage,errorIndex:index});
  };
  async function check(name,action) {
    try {
      await action();
      report.checks.push(name);console.log('PASS tabs-many',name);
    } catch(e) {
      report.failures.push({name,error:issue(e)});
      console.error('FAIL tabs-many',name,issue(e));
      await screenshot(name+'-failed').catch(()=>{});
      if (await menu.isVisible() || await loc('#tabMenu').isVisible() || await loc('#ideHub[open]').isVisible()) await key('Escape');
    }
    save();
  }
  async function selected(p) {
    const row=loc('#openTabsList [aria-selected="true"]');
    assert.equal(await row.getAttribute('data-path'),p);
    assert.ok(await search.evaluate(e=>e===document.activeElement));
    assert.equal(await search.getAttribute('aria-activedescendant'),await row.getAttribute('id'));
    assert.ok((await loc('#openTabsPath').innerText()).replaceAll('\\','/').endsWith(p));
    assert.ok(await row.evaluate(el=>{
      const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();
      return a.height>0 && a.top>=b.top-1 && a.bottom<=b.bottom+1 &&
        el.contains(document.elementFromPoint(a.left+a.width/2,a.top+a.height/2));
    }),`Selected list row is hidden: ${p}`);
  }
  page.on('pageerror',pageError);
  try {
    await page.setViewportSize({width:1440,height:880});
    await page.waitForFunction(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor.getEditors()[0]?.getModel());
    assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot().replaceAll('\\','/').toLowerCase()),root.replaceAll('\\','/').toLowerCase());
    await loc('#btnModeEditor').click();
    const models=new Set();
    for (const [i,p] of files.entries()) {
      await open(p);
      const {id,text}=await page.evaluate(()=>{
        const model=monaco.editor.getEditors()[0].getModel();return {id:model.id,text:model.getValue()};
      });
      assert.equal(normalize(text),normalize(originals[i].toString()),p);
      assert.ok(!models.has(id),`Reused model for ${p}`);models.add(id);
      report.opened++;
    }
    const allTabs=loc('#editorTabsBar .editor-tab[data-path]');
    assert.deepEqual(await paths(allTabs),files);
    const live=new Set(await page.evaluate(()=>monaco.editor.getModels().map(m=>m.id)));
    assert.ok([...models].every(id=>live.has(id)),'An opened model was evicted');
    const loaded=await sample('loaded');
    assert.equal(loaded.badge,String(files.length));
    assert.ok(loaded.extent[1]>loaded.size[1]*3 && loaded.size[1]>=loaded.active.height*2);
    active(loaded,files.at(-1));
    await screenshot('loaded');
    report.checks.push('120 disk files and distinct models');
    await check('tab-activation',async()=>{
      await loc('#tabNavFiles').click();
      await open(files[0]);
      await exerciseActivation(page,{root,file:files[0],other:files[1]});
      assert.deepEqual(await paths(allTabs),files);
      verifyDisk(root);
    });

    for (const p of drafts) {
      await open(p);
      await page.evaluate(()=>{
        const ed=monaco.editor.getEditors()[0];ed.focus();ed.setPosition({lineNumber:1,column:4});ed.pushUndoStop();
      });
      await key('x');
      await page.evaluate(()=>{
        const ed=monaco.editor.getEditors()[0];ed.pushUndoStop();ed.setSelection(new monaco.Selection(2,12,2,7));
      });
      await tab(p).locator('.editor-tab-dirty').waitFor({state:'attached'});
      const {focus,...state}=(await sample('edit-'+files.indexOf(p))).editor;
      assert.ok(focus && state.dirty.includes(p));
      assert.equal(state.text,originals[files.indexOf(p)].toString().replace('// ','// x'));
      assert.deepEqual(state.selection,[2,12,2,7]);
      saved.set(p,{...state,dirty:drafts});
    }
    const current=drafts[1];
    await check('expand-tab-rows',async()=>{
      const p=drafts[0], counts=report.completeTitles={};
      await open(p);
      const measure=async(name,rows)=>{
        const state=await sample('rows-'+name);
        unchanged(state,p,true);
        active(state,p);
        assert.deepEqual(await paths(allTabs),files);
        assert.equal(state.size[1],rows*state.active.height,name);
        assert.equal(new Set(state.visible.map(t=>t.y)).size,rows);
        assert.deepEqual(state.tabStops,[p]);
        const area=await loc('#editorPanes').boundingBox();
        assert.ok(area?.height>100,`No room to edit at ${name}`);
        counts[name]={viewport:page.viewportSize(),rows,editorHeight:area.height,
          full:state.visible.filter(t=>t.full && (!t.hint || t.hintFull)).length};
        return state;
      };
      const before=await measure('auto',2);
      const background=before.visible.find(t=>t.path!==p && t.full).path;
      const capture=name=>el=>el.screenshot({path:path.join(output,`tabs-many-rows-${name}.png`)});
      await capture('auto')(loc('#editorTabsRow'));
      await toggleRows(page,background,false,'mouse',capture('menu'));
      await measure('expanded',4);
      assert.deepEqual(counts.auto.viewport,counts.expanded.viewport);
      assert.ok(counts.expanded.full>counts.auto.full,'Expansion did not expose more complete titles');
      await capture('expanded')(loc('#editorTabsRow'));
      // Use the restored focus and reversed selection without clicking the editor.
      await key('z');
      const typed=(await sample('rows-typed')).editor;
      const lines=saved.get(p).text.split('\n');
      lines[1]=lines[1].slice(0,6)+'z'+lines[1].slice(11);
      assert.equal(typed.text,lines.join('\n'));
      assert.ok(typed.focus);
      await key('Control+z');unchanged(await sample('rows-undo'),p,true);
      for (const [height,rows] of [[760,3],[640,2],[560,1],[880,4]]) {
        await page.setViewportSize({width:1440,height});
        await measure(String(height),rows);
      }
      await toggleRows(page,p,true,'Enter',capture('checked'));
      const folded=await sample('rows-keyboard');
      assert.equal(folded.size[1],2*folded.active.height);
      assert.ok(folded.focus?.visible && folded.focus.path===p);
      unchanged(folded,p);
      await key('Enter');
      await measure('folded',2);
      await page.setViewportSize({width:1440,height:560});
      await measure('short-auto',1);
      assert.equal(counts['short-auto'].editorHeight,counts['560'].editorHeight);
      await page.setViewportSize({width:1440,height:880});
      await measure('auto-return',2);
      // A blocked preference write must leave both the new layout and the draft usable.
      const storage=await page.evaluateHandle(()=>{
        const proto=Storage.prototype, original=proto.setItem, blocked=[];
        proto.setItem=function(k,v) {
          if (k!=='zan.expandedTabRows') return original.call(this,k,v);
          blocked.push(v);throw new DOMException('Blocked','QuotaExceededError');
        };
        return {blocked,restore(){proto.setItem=original;}};
      });
      try {
        await toggleRows(page,p,false);await measure('blocked-on',4);
        await toggleRows(page,p,true);await measure('blocked-off',2);
        assert.deepEqual(await storage.evaluate(s=>s.blocked),['on','off']);
      } finally {
        await storage.evaluate(s=>s.restore());await storage.dispose();
      }
    });
    await check('multi-cursor',async()=>{
      const p=files[90];
      await open(p);
      await page.evaluate(()=>{
        const ed=monaco.editor.getEditors()[0];
        ed.setPosition({lineNumber:2,column:5});ed.focus();
      });
      await key('Control+Alt+ArrowDown');
      const cursors=await page.evaluate(()=>monaco.editor.getEditors()[0].getSelections()
        .map(s=>[s.positionLineNumber,s.positionColumn,s.isEmpty()]).sort((a,b)=>a[0]-b[0]));
      report.cursors=cursors;
      await screenshot('multi-cursor');
      assert.deepEqual(cursors,[[2,5,true],[3,5,true]]);
      assert.ok(await menu.isHidden());await at(p);
      await key('Escape');
      assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getSelections().length),1);
    });
    await check('tab-stop',async()=>{
      await open(current);
      await tab(current).focus();await key('Tab');
      const forward=await sample('forward');
      await key('Shift+Tab');
      const back=await sample('back');
      assert.ok(forward.button,'One Tab should reach the document count');
      assert.equal(back.focus?.path,current);
      assert.deepEqual(back.tabStops,[current]);assert.equal(back.closeStops,0);
      active(back,current);unchanged(back,current);
    });
    await check('home-end',async()=>{
      await open(current);await tab(current).focus();
      for (const [k,p] of [['Home',files[0]],['End',files.at(-1)]]) {
        await key(k);
        const state=await sample(k);
        assert.equal(state.focus?.path,p);
        assert.ok(state.focus.visible && state.focus.full);
        unchanged(state,current);
      }
      await key('Enter');await at(files.at(-1));
    });
    await check('adjacent-rows',async()=>{
      await open(current);await tab(current).focus();
      let previous=await sample('row-start');
      for (const [i,k] of ['ArrowUp','ArrowUp','ArrowDown'].entries()) {
        await key(k);
        const state=await sample('row-'+i);
        assert.ok(state.focus?.visible && state.focus.full);
        assert.equal(state.focus.y-previous.focus.y,(k==='ArrowUp'?-1:1)*previous.focus.height);
        unchanged(state,current);
        previous=state;
      }
      await key('Enter');await at(previous.focus.path);
    });
    if (!shortcut) report.errors.push('Fixture configuration missing the open-list shortcut');
    else await check('shortcut',async()=>{
      await open(current);unchanged(await sample('shortcut-start'),current,true);
      await key(shortcut);await search.waitFor({timeout:3000});await selected(current);
      assert.deepEqual(await paths(options),files);
      assert.deepEqual(await paths(options.filter({has:loc('.editor-tabs-status')})),drafts);
      await key('Home');await selected(files[0]);
      await key('End');await selected(files.at(-1));
      await screenshot('list-end');
      await key('Escape');await menu.waitFor({state:'hidden'});
      const after=await sample('escape');
      active(after,current);unchanged(after,current,true);
    });
    await check('command-search',async()=>{
      await open(current);unchanged(await sample('command-start'),current,true);
      await key('Control+q');
      const title='所有打开的文件',query=loc('#commandQuery');
      await query.waitFor({timeout:3000});await query.fill(title);
      await screenshot('command');
      assert.deepEqual(await loc('#commandResults [aria-selected="true"] span').allTextContents(),[title]);
      await key('Enter');await search.waitFor({timeout:3000});await selected(current);
      await key('Escape');await menu.waitFor({state:'hidden'});
      const after=await sample('command-escape');
      active(after,current);unchanged(after,current,true);
    });
    await check('single-row-wheel',async()=>{
      try {
        await page.setViewportSize({width:900,height:560});await open(current);
        const before=await sample('wheel-before');
        active(before,current);unchanged(before,current,true);
        assert.equal(before.size[1],before.active.height);
        assert.ok(before.extent[0]-before.size[0]>before.scroll[0]+160);
        const bar=loc('#editorTabsBar'),rect=await bar.boundingBox();
        await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
        for (const [direction,delta] of [['forward',120],['reverse',-120]]) {
          const start=await bar.evaluate(b=>b.scrollLeft);
          await page.mouse.wheel(0,delta);
          await page.waitForFunction(({start,delta})=>
            (document.getElementById('editorTabsBar').scrollLeft-start)*delta>0,{start,delta},{timeout:2000});
          const after=await sample('wheel-'+direction);
          assert.ok((after.scroll[0]-start)*delta>0);
          assert.equal(after.scroll[1],0);unchanged(after,current,true);
        }
        await screenshot('wheel');
      } finally {
        await page.mouse.move(1,1);await page.setViewportSize({width:1440,height:880});
      }
    });
    for (const [i,p] of orders.entries()) {
      const side=i?'west':'east';
      await check('order-'+side,async()=>{
        await open(p);
        const state=await sample(side);
        await screenshot(side);
        active(state,p);
        assert.ok(state.active[side] && !state.active[i?'east':'west'],`Cannot see ${side} in directory hint`);
      });
    }
    await check('order-search',async()=>{
      await open(current);await button.click();await search.fill('release-module-2026-');
      assert.deepEqual(await paths(options),orders);await selected(orders[0]);
      await key('ArrowDown');await selected(orders[1]);await screenshot('list-orders');
      await search.fill('2026-west/shared/Order');assert.deepEqual(await paths(options),[orders[1]]);
      await key('Enter');await at(orders[1]);assert.ok((await sample('order-selected')).editor.focus);
    });
    await check('show-open-files-in-sidebar',async()=>{
      const show=menu.getByRole('button',{name:'在侧栏显示',exact:true});
      const toggle=loc('#btnOpenFilesOnly'), input=loc('#fileTreeSearch'), tree=loc('#projectFilesList');
      const side=loc('#openFilesList'), visible=side.locator('[data-path]:visible');
      const left=loc('#btnToggleLeftSidebar'), filesTab=loc('#tabNavFiles');
      const trace=report.showSidebar={stage:'entry'};
      await open(current);await button.click();await selected(current);
      assert.equal(await show.count(),1,'Missing 在侧栏显示 in the open-files picker');
      assert.ok(await show.evaluate(exposed));await screenshot('show-sidebar-button');
      await key('Tab');assert.ok(await show.evaluate(e=>document.activeElement===e));
      await key('Escape');assert.ok(await menu.isHidden() && await button.evaluate(e=>document.activeElement===e));
      await filesTab.click();await input.fill('src/');
      const anchor=()=>tree.evaluate(t=>t.scrollTop);
      const follow=await loc('#btnFollowFile').getAttribute('aria-pressed');
      const expectSidebar=async (name,query,expected)=>{
        assert.ok(await menu.isHidden() && await side.isVisible() && await tree.isHidden());
        assert.equal(await toggle.getAttribute('aria-pressed'),'true');
        assert.equal(await input.inputValue(),query);
        assert.deepEqual(await paths(visible),expected);
        assert.deepEqual(await paths(allTabs),files);
        const state=await sample(name);unchanged(state,current,true);active(state,current);
      };
      try {
        trace.stage='collapsed';
        await tree.evaluate(t=>{t.scrollTop=Math.round(t.scrollHeight/2);});
        trace.top=await anchor();assert.ok(trace.top>0);
        await loc('#tabNavTasks').click();await left.click();
        assert.equal(await left.getAttribute('aria-expanded'),'false');
        await button.click();await search.fill('Order.zan');await show.click();
        await expectSidebar('show-sidebar-click','',files);
        assert.ok(await side.locator('[aria-current="page"]').evaluate(exposed));
        await screenshot('show-sidebar-all');
        // Send the next key without focusing any locator. Undo must restore
        // the original reversed selection and both pre-existing drafts.
        trace.stage='continue-editing';
        const expected=await page.evaluate(()=>{
          const ed=monaco.editor.getEditors()[0],m=ed.getModel(),s=ed.getSelection(),text=m.getValue();
          if (!ed.getDomNode().contains(document.activeElement)) throw Error('Lost DOM focus');
          ed.pushUndoStop();
          return text.slice(0,m.getOffsetAt(s.getStartPosition()))+'q'+text.slice(m.getOffsetAt(s.getEndPosition()));
        });
        await key('q');
        const typed=(await sample('show-sidebar-typed')).editor;
        assert.equal(typed.model,saved.get(current).model);assert.equal(typed.text,expected);
        assert.deepEqual(typed.dirty,drafts);assert.equal(await input.inputValue(),'');
        await key('Control+z');unchanged(await sample('show-sidebar-undo'),current,true);
        await input.click();await page.keyboard.type('release-module-2026-');
        assert.equal(await input.inputValue(),'release-module-2026-');
        assert.ok(await input.evaluate(e=>document.activeElement===e));
        assert.deepEqual(await paths(visible),orders);
        await toggle.click();
        assert.equal(await input.inputValue(),'src/');assert.equal(await anchor(),trace.top);
        trace.stage='tree-focus';
        await tree.evaluate(e=>e.focus({preventScroll:true}));
        assert.ok(await tree.evaluate(e=>document.activeElement===e));
        await key(shortcut);await selected(current);await key('Tab');await key('Enter');
        await expectSidebar('show-sidebar-tree-focus','release-module-2026-',orders);
        await toggle.click();
        assert.equal(await input.inputValue(),'src/');assert.equal(await anchor(),trace.top);
        trace.stage='keyboard';
        await tab(current).click();await key(shortcut);await search.fill('Page031');
        await selected(drafts[0]);
        await key('Tab');assert.ok(await show.evaluate(e=>document.activeElement===e));
        await key('Shift+Tab');await selected(drafts[0]);
        await key('Tab');await key('Enter');
        await expectSidebar('show-sidebar-key','release-module-2026-',orders);
        await screenshot('show-sidebar-filtered');
        trace.stage='existing';
        const row=await visible.first().elementHandle();
        await key(shortcut);await selected(current);await key('Tab');await key('Space');
        await expectSidebar('show-sidebar-again','release-module-2026-',orders);
        assert.ok(await row.evaluate(r=>r.isConnected));await row.dispose();
        trace.stage='explicit-focus';
        await button.click();
        await show.evaluate(btn=>{
          const api=window.ZanFileTree,original=api.showOpenFiles;
          api.showOpenFiles=function(...args){
            const result=original.apply(this,args);
            document.getElementById('fileTreeSearch').focus();
            return result;
          };
          try {btn.click();} finally {api.showOpenFiles=original;}
        });
        unchanged(await sample('show-sidebar-explicit-focus'),current);
        assert.ok(await menu.isHidden() && await input.evaluate(e=>document.activeElement===e));
        assert.equal(await input.inputValue(),'release-module-2026-');
        assert.equal(await loc('#btnFollowFile').getAttribute('aria-pressed'),follow);
        trace.stage='done';
      } finally {
        if (await menu.isVisible()) await key('Escape');
        if (await left.getAttribute('aria-expanded')==='false') await left.click();
        if (!await input.isVisible()) await filesTab.click();
        if (await toggle.getAttribute('aria-pressed')==='true') {await input.fill('');await toggle.click();}
        await input.fill('');
      }
    });
    // Pick an already visible neighbour. Locator auto-scroll must not manufacture a pass.
    const neighbour=async name=>{
      await open(current);
      const state=await sample(name+'-before');active(state,current);unchanged(state,current,true);
      const other=state.visible.find(t=>t.path!==current && !drafts.includes(t.path) && t.path.startsWith('src/many/'));
      assert.ok(other,'No visible background document');
      return other.path;
    };
    const order=files.slice();
    await check('background-pin',async()=>{
      const p=await neighbour('pin');
      await tab(p).click({button:'right'});await loc('#tabMenu [data-action="pin"]').click();
      await tab(p).locator('.tab-pin').waitFor({state:'attached'});
      const state=await sample('pin-after');await screenshot('pin');
      order.splice(order.indexOf(p),1);order.unshift(p);
      assert.deepEqual(await paths(allTabs),order);
      active(state,current);unchanged(state,current);
    });
    await check('background-close',async()=>{
      const p=await neighbour('close');
      await tab(p).locator('.editor-tab-close').click();await tab(p).waitFor({state:'detached'});
      const state=await sample('close-after');await screenshot('close');
      order.splice(order.indexOf(p),1);
      assert.deepEqual(await paths(allTabs),order);assert.equal(state.badge,String(order.length));
      active(state,current);unchanged(state,current);
      // Exercise the surviving focus without calling focus() or clicking a replacement.
      if (state.editor.focus) {
        await key('Control+w');await loc('#tabCloseDialog').waitFor({timeout:3000});
        await key('Escape');await loc('#tabCloseDialog').waitFor({state:'hidden'});
        unchanged(await sample('close-cancel'),current,true);
      } else if (state.button) {
        await key('ArrowDown');await selected(current);await key('Escape');
        assert.ok((await sample('close-button')).button);
      } else {
        assert.ok(state.focus?.visible,'No usable focus after background close');
        await key('Shift+F10');await loc('#tabMenu').waitFor({timeout:3000});
        assert.equal(await loc('#tabMenu .tree-menu-title').innerText(),state.focus.path);
        await key('Escape');assert.equal((await sample('close-tab')).focus?.path,state.focus.path);
      }
    });
    for (const p of drafts) {
      await open(p);unchanged(await sample('restore-'+files.indexOf(p)),p,true);
    }
    for (const p of drafts) {
      await open(p);await key('Control+z');
      await page.waitForFunction(p=>!ZanEditor.isFileDirty(p),p);
      const state=await sample('undo-'+files.indexOf(p));
      assert.equal(state.editor.model,saved.get(p).model);
      assert.equal(state.editor.text,originals[files.indexOf(p)].toString());
      assert.equal(await tab(p).locator('.editor-tab-dirty').count(),0);
    }
    report.checks.push('two independent undo histories and reversed selections');
    verifyDisk(root);
    labelFiles(root,true);
    for (const {p} of labels) await open(p);
    const layout=async (name,width,height,dirty,cdp)=>{
      await page.setViewportSize({width,height});
      if (cdp) await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1.25,mobile:false});
      await page.mouse.move(1,1);
      const seen=[],missing=[];
      for (const [i,probe] of labels.entries()) {
        const {p,group,token}=probe;
        await open(p);
        if (dirty && name==='single') {
          await tab(p).click({button:'right'});await loc('#tabMenu [data-action="pin"]').click();
          await open(p);await key('Control+Home');await key('x');
          await tab(p).locator('.editor-tab-dirty').waitFor({state:'attached'});
        }
        const peer=!group && i%2?labels[i-1]:null;
        const id=`${name}-${i}`,state=await sample(id,{...probe,peer}),row=state.active;
        assert.equal(row.path,p);assert.equal(row.title,path.basename(p));
        if (!group) assert.equal(await tab(p).getByRole('group',{name:path.basename(p),exact:true}).count(),1);
        assert.ok((await tab(p).getAttribute('title')).replaceAll('\\','/').endsWith(p));
        assert.equal(row.dirty,dirty);assert.equal(row.pinned,dirty);
        if (!row.visible || !row.readable || (group && !row.hintFull)) missing.push(`${p} (${token})`);
        if (group) seen.push(row.hint);
        if (cdp) {
          state.viewport=await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]);
          assert.deepEqual(state.viewport,[width,height,1.25]);
          if (i%2 || !row.readable) {
            const shot=await cdp.send('Page.captureScreenshot',{format:'png'});
            fs.writeFileSync(path.join(output,`tabs-many-${id}.png`),Buffer.from(shot.data,'base64'));
          }
        } else if (i%2 || !row.readable) await screenshot(id);
      }
      assert.deepEqual(missing,[],'Distinguishing text clipped or hidden');
      assert.equal(new Set(seen).size,4,'Directory labels must be distinct');
    };
    await check('titles-narrow',()=>layout('narrow',740,880,false));
    await check('titles-pairs',async()=>{
      for (const i of [1,3]) {
        const state=report.samples[`narrow-${i}`];
        assert.equal(state.size[1],2*state.active.height);
        const peer=state.visible.find(t=>t.path===labels[i-1].p);
        assert.ok(peer?.readable && state.active.readable && peer.y===state.active.y,
          `${labels[i-1].token} and ${labels[i].token} should fit on the same row in ${state.size[0]}px`);
      }
    });
    await check('expanded-long-and-duplicate-titles',async()=>{
      const p=labels.at(-1).p;
      await toggleRows(page,p,false,'Space');
      try {
        await layout('expanded',740,880,false);
        for (let i=0;i<labels.length;i++) {
          const state=report.samples[`expanded-${i}`];
          assert.equal(state.size[1],4*state.active.height);
        }
      } finally {
        await toggleRows(page,p,true);
      }
    });
    await check('titles-single-pinned-dirty',()=>layout('single',900,560,true));
    await check('titles-zoom-pinned-dirty',async()=>{
      const cdp=await page.context().newCDPSession(page);
      try {
        await layout('zoom',690,760,true,cdp);
        const p=labels.at(-1).p;
        await toggleRows(page,p,false);
        try {
          await layout('zoom-expanded',690,760,true,cdp);
          for (let i=0;i<labels.length;i++) {
            const state=report.samples[`zoom-expanded-${i}`];
            assert.equal(state.size[1],3*state.active.height);
            assert.deepEqual(state.editor,report.samples[`zoom-${i}`].editor);
          }
        } finally {
          await toggleRows(page,p,true);
        }
      } finally {
        await cdp.send('Emulation.clearDeviceMetricsOverride');await cdp.detach();
        await page.setViewportSize({width:900,height:560});
      }
    });
    await check('titles-search',async()=>{
      for (const [i,{p,group}] of labels.entries()) {
        await key(shortcut);await search.waitFor();
        await search.fill(group?p.replaceAll('/','\\'):path.basename(p));
        assert.deepEqual(await paths(options),[p]);await selected(p);
        assert.equal(await options.locator('.quick-open-name').textContent(),path.basename(p));
        assert.equal(await menu.getByRole('option',{name:path.basename(p)}).count(),1,await options.ariaSnapshot());
        assert.equal(await options.locator('.editor-tabs-status').innerText(),'未保存');
        if (i===1 || i===3 || i===7) await screenshot(`list-title-${i}`);
        await key('Enter');await at(p);
        const state=await sample(`chosen-${i}`);
        assert.ok(state.editor.focus && state.editor.dirty.includes(p) && state.editor.text.startsWith(`x// ${p}`));
      }
      for (const {p} of labels) {
        await open(p);await key('Control+z');
        await page.waitForFunction(p=>!ZanEditor.isFileDirty(p),p);
      }
    });
    labelFiles(root);report.extraUnchanged=labels.length;
    await check('late-open-keeps-newer-tab-input',async()=>{
      const a=files[47],b=files[30],other=files[31];
      await page.setViewportSize({width:1440,height:880});
      await open(a);await key('Control+w');await tab(a).waitFor({state:'detached'});
      await open(b);
      const initial=(await sample('late-initial')).editor;
      assert.equal(initial.text,originals[files.indexOf(b)].toString());
      assert.deepEqual(initial.dirty,[]);
      await open(other);
      await loc('#tabNavFiles').click();
      await loc('#fileTreeSearch').fill(path.basename(a));
      const row=loc(`#projectFilesList [data-path="${a.toLowerCase()}"] .file-tree-label`);
      await row.waitFor();
      // Let the real bridge finish the read and release its lane. Hold only
      // delivery to openFile, so B's stat and all other RPCs remain unblocked.
      const gate=await page.evaluateHandle(a=>{
        const invoke=window.zan.invoke, g={reads:0,switches:[]};
        const wait=new Promise(resolve=>{g.release=resolve;});
        window.zan.invoke=function(method,p,...args) {
          const result=invoke.call(this,method,p,...args);
          if (method!=='wb_read_file' || p?.path!==a || !p.withDigest || ++g.reads!==1) return result;
          return result.then(async reply=>{
            g.reply=reply;
            await wait;
            g.delivered=true;
            return reply;
          });
        };
        g.watch=()=>{g.listener=monaco.editor.getEditors()[0].onDidChangeModel(()=>g.switches.push(ZanEditor.getActivePath()));};
        g.dispose=()=>{g.release();g.listener?.dispose();window.zan.invoke=invoke;};
        return g;
      },a);
      try {
        await row.click();
        await page.waitForFunction(g=>Object.hasOwn(g,'reply'),gate);
        const reply=await gate.evaluate(g=>g.reply);
        assert.ok(reply?.ok && reply.path===a);
        const trace=report.lateOpen={a,b,replyHash:digest(reply.content)};
        assert.equal(trace.replyHash,digest(originals[files.indexOf(a)]));
        await at(other);assert.equal(await tab(a).count(),0);
        await tab(b).locator('.editor-tab-name').click();await at(b);
        await key('Control+Home');
        for (let i=0;i<3;i++) await key('ArrowRight');
        await key('x');await key('Shift+ArrowLeft');
        const before=(await sample('late-typed')).editor;
        assert.deepEqual(before,{...initial,focus:true,text:initial.text.replace('// ','// x'),
          selection:[1,5,1,4],dirty:[b]});
        await gate.evaluate(g=>{g.watch();g.release();});
        await page.waitForFunction(g=>g.delivered,gate);
        const after=await sample('late-released');
        Object.assign(trace,await gate.evaluate(g=>({reads:g.reads,delivered:g.delivered,switches:g.switches})));
        assert.equal(trace.reads,1);
        assert.equal(after.active?.path,b,'Late file-tree read displaced the newer tab');
        assert.deepEqual(trace.switches,[]);
        assert.deepEqual(after.editor,before,'Late open changed the model, focus, input or selection');
        await key('Control+z');
        await page.waitForFunction(p=>!ZanEditor.isFileDirty(p),b);
        const undo=(await sample('late-undo')).editor;
        assert.equal(undo.model,initial.model);assert.equal(undo.text,initial.text);
        assert.ok(undo.focus);assert.deepEqual(undo.dirty,[]);
      } finally {
        await gate.evaluate(g=>g.dispose());
        await gate.dispose();
      }
    });
    await check('open-files-sidebar',async()=>{
      const trace=report.sidebar={stage:'mount'}, toggle=loc('#btnOpenFilesOnly[aria-pressed]');
      const tree=loc('#projectFilesList'), input=loc('#fileTreeSearch'), side=loc('#openFilesList');
      const rows=side.locator('[data-path]:visible'), item=p=>side.locator(`[data-path="${p}"]`);
      const current=async p=>{
        await at(p);
        assert.deepEqual(await paths(side.locator('[aria-current="page"]')),[p]);
      };
      const off=async()=>{
        assert.equal(await toggle.getAttribute('aria-pressed'),'false');
        assert.ok(await tree.isVisible() && !await side.isVisible());
        assert.equal(await side.locator('[data-path]').count(),0);
      };
      const enter=async()=>{
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'),'true');
        assert.ok(await side.isVisible() && !await tree.isVisible());
      };
      const filter=async (q,expected)=>{
        await input.fill(q);
        assert.deepEqual(await paths(rows),expected);
      };
      assert.equal(await toggle.count(),1,'Missing sidebar toggle');
      await off();
      // Undo the extra title layout and delayed-open fixture changes, retaining the pin.
      assert.ok(!await page.evaluate(()=>ZanEditor.hasPendingEdits()));
      for (const {p} of labels) await tab(p).locator('.editor-tab-close').click();
      const remaining=await paths(allTabs);
      for (const p of files) if (!remaining.includes(p)) await open(p);
      const order=await paths(allTabs), a=drafts[0], b=files[19];
      assert.deepEqual([...order].sort(),[...files].sort());
      await open(a);
      const initial=(await sample('sidebar-start')).editor;
      await page.setViewportSize({width:740,height:880});
      assert.ok(await toggle.evaluate(exposed));
      await input.fill('src/');
      const east=tree.locator('[data-path="src/east"] [role="treeitem"]');
      await east.locator('.file-tree-label').click();
      assert.equal(await east.getAttribute('aria-expanded'),'false');
      const anchor=()=>tree.evaluate(async tree=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const top=tree.getBoundingClientRect().top;
        const first=[...tree.querySelectorAll('.file-tree-node')].find(n=>n.getBoundingClientRect().bottom>top);
        return {scroll:tree.scrollTop,path:first.dataset.path,offset:first.getBoundingClientRect().top-top};
      });
      await tree.evaluate(t=>{t.scrollTop=Math.round(t.scrollHeight/2);});
      trace.tree=await anchor();
      assert.ok(trace.tree.scroll>0 && trace.tree.path.startsWith('src/many/'));
      await enter();
      assert.equal(await input.inputValue(),'');
      assert.deepEqual(await paths(rows),order);
      await current(a);
      assert.ok(await item(a).evaluate(exposed));
      assert.deepEqual(await paths(rows.filter({has:loc('.tab-pin')})),[order[0]]);
      await screenshot('sidebar-120');

      trace.stage='names';
      for (const [name,hints] of [['库存.zan',['仓库','账务']],['Order.zan',['north','east/core','west/core','east','west']]]) {
        const matches=order.filter(p=>path.basename(p)===name);
        await filter(name,matches);
        const dirs=rows.locator('.editor-tab-dir');
        const text=await dirs.allInnerTexts();
        assert.equal(new Set(text).size,hints.length);
        for (const [i,token] of hints.entries()) {
          assert.ok(text[i].includes(token) && await dirs.nth(i).evaluate(exposed));
          assert.ok((await rows.nth(i).getAttribute('title')).replaceAll('\\','/').endsWith('/'+matches[i]));
        }
        trace[name]=text;
        await screenshot(name==='Order.zan'?'sidebar-orders':'sidebar-stock');
      }
      await filter('no-such-file',[]);
      await filter(path.join(root,b),[b]);
      await filter('WEST\\core\\Ord',[b]);
      await toggle.click();await off();
      assert.equal(await input.inputValue(),'src/');
      assert.deepEqual(await anchor(),trace.tree);
      await tree.evaluate(t=>{t.scrollTop=0;});
      assert.equal(await east.getAttribute('aria-expanded'),'false');
      assert.equal(await tree.locator('[data-path="src/many"] [role="treeitem"]').getAttribute('aria-expanded'),'true');
      await input.fill('Order.zan');
      await enter();
      assert.equal(await input.inputValue(),'WEST\\core\\Ord');
      await filter('',order);
      await item(a).click();await current(a);
      await key('Control+Home');
      for (let i=0;i<3;i++) await key('ArrowRight');
      const stop=()=>page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
      trace.stage='typing';
      await stop();await key('x');await stop();
      await item(a).locator('[aria-label="未保存"]').waitFor();
      assert.equal(await rows.count(),120);
      const held=await side.evaluateHandle(list=>({list,input:document.querySelector('#fileTreeSearch'),
        rows:[...list.querySelectorAll('[data-path]')].map(r=>[r,r.firstElementChild]),top:list.scrollTop}));
      try {
        await key('y');await stop();await key('Shift+ArrowLeft');
        const typed=(await sample('sidebar-input')).editor;
        assert.deepEqual(typed,{...initial,text:initial.text.replace('// ','// xy'),selection:[1,6,1,5],dirty:[a],focus:true});
        trace.retained=await held.evaluate(({list,input,rows,top})=>{
          const live=document.querySelectorAll('#openFilesList [data-path]');
          return list===document.querySelector('#openFilesList') && input===document.querySelector('#fileTreeSearch') &&
            list.scrollTop===top ? rows.filter(([r,label],i)=>r===live[i] && label===r.firstElementChild).length : 0;
        });
        assert.equal(trace.retained,120);
      } finally {await held.dispose();}
      trace.stage='keyboard';
      const typed=report.samples['sidebar-input'].editor;
      const stops=()=>side.evaluate(list=>[...list.querySelectorAll('button,a,input,[tabindex]')]
        .filter(e=>e.tabIndex>=0 && !e.disabled && e.getClientRects().length).map(e=>e.dataset.path));
      assert.deepEqual(await stops(),[a]);
      const navigate=async (k,p)=>{
        await key(k);
        assert.deepEqual(await stops(),[p]);
        assert.ok(await item(p).evaluate(e=>document.activeElement===e) && await item(p).evaluate(exposed));
        await current(a);
        assert.deepEqual((await sample('sidebar-key-'+trace.keys.length)).editor,{...typed,focus:false});
        trace.keys.push([k,p]);
      };
      trace.keys=[];
      await input.click();await key('Tab');
      assert.ok(await item(a).evaluate(e=>document.activeElement===e));
      await navigate('End',order.at(-1));
      await navigate('Home',order[0]);
      await key('Shift+Tab');
      assert.ok(await input.evaluate(e=>document.activeElement===e));
      const matches=order.filter(p=>p.endsWith('/Order.zan'));
      await filter('Order.zan',matches);
      assert.equal((await stops()).length,1);
      await key('Tab');
      assert.equal(await side.locator('[data-path]:focus').count(),1);
      for (const [k,i] of [['End',4],['Home',0],['ArrowDown',1],['ArrowDown',2],['ArrowUp',1],['ArrowDown',2]])
        await navigate(k,matches[i]);
      await key('Enter');await current(b);
      assert.ok((await sample('sidebar-enter')).editor.focus);
      await filter('',order);
      await item(a).click();await current(a);
      assert.deepEqual((await sample('sidebar-return')).editor,typed);
      await key('Control+w');await loc('#tabCloseDialog').waitFor();
      await loc('#tabCloseCancel').click();await current(a);
      assert.deepEqual((await sample('sidebar-cancel')).editor,typed);
      await tab(b).locator('.editor-tab-close').click();
      assert.deepEqual(await paths(rows),order.filter(p=>p!==b));
      await current(a);
      await loc('#btnLocateFile').click();await off();
      assert.equal(await input.inputValue(),'');
      const located=tree.locator('[aria-current="page"]:focus');
      assert.ok(await located.evaluate(exposed));
      assert.equal(await located.evaluate(e=>e.closest('[data-path]').dataset.path),a.toLowerCase());
      await screenshot('sidebar-located');
      trace.stage='switch';
      await page.setViewportSize({width:1440,height:880});
      childProject(root,true);
      const target=loc('#solutionTarget'), parent=root.replaceAll('\\','/'), child=parent+'/next';
      await loc('#btnRefreshFiles').click();
      await target.locator(`option[value="${child}"]`).waitFor({state:'attached'});
      await enter();await filter('Page031',[a]);
      let prompt;
      page.once('dialog',async dialog=>{prompt=dialog.message();await dialog.dismiss();});
      await target.selectOption(child);
      await page.waitForFunction(()=>!document.querySelector('#solutionTarget').disabled);
      assert.match(prompt,/未保存/);
      assert.equal(await target.inputValue(),parent);
      await current(a);
      await item(a).click();
      assert.deepEqual((await sample('sidebar-switch-cancel')).editor,typed);
      await key('Control+z');await key('Control+z');
      const undo=(await sample('sidebar-undo')).editor;
      assert.equal(undo.text,initial.text);assert.equal(undo.model,initial.model);assert.deepEqual(undo.dirty,[]);
      await open(b);await open(files[0]);
      const before=(await sample('sidebar-before-switch')).editor;
      const restored=await paths(allTabs);
      const change=async destination=>{
        await target.selectOption(destination);
        await page.waitForFunction(p=>!document.querySelector('#solutionTarget').disabled &&
          ZanEditor.workspaceRoot()===p && ZanEditor.getActivePath()==='src/App.zan',destination,{timeout:30000});
        assert.equal(await page.evaluate(async()=>(await zan.invoke('wb_workspace_info',{})).rootPath),destination);
        await off();assert.equal(await input.inputValue(),'');
        await enter();assert.equal(await input.inputValue(),'');
        await current(files[0]);
      };
      await change(child);
      assert.deepEqual(await paths(side.locator('[data-path]')),[files[0]]);
      const next=(await sample('sidebar-child')).editor;
      assert.notEqual(next.model,before.model);assert.equal(next.text,childFiles['next/src/App.zan']);
      await screenshot('sidebar-child');
      await filter('App.zan',[files[0]]);
      await change(parent);
      assert.deepEqual(await paths(rows),restored);
      assert.equal((await sample('sidebar-parent')).editor.text,before.text);
      await toggle.click();await off();
      childProject(root);trace.stage='done';
    });
    // Separate pass after restoring the parent. Keep the original 120-file run intact.
    if (report.sidebar?.stage==='done') {
      const side=loc('#openFilesList'), input=loc('#fileTreeSearch'), popup=loc('#tabMenu');
      const row=p=>side.locator(`[data-path="${p}"]`), visible=side.locator('[data-path]:visible');
      const [east,west]=orders, current=drafts[0], query='Order.zan';
      const trace=report.sidebarActions={menus:[],closed:[]};
      const edit=async p=>{
        await open(p);await key('Control+Home');
        await page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
        await key('x');await key('Shift+ArrowLeft');
        const state=(await sample('actions-edit-'+files.indexOf(p))).editor;
        assert.equal(state.text,'x'+originals[files.indexOf(p)].toString());
        assert.deepEqual(state.selection,[1,2,1,1]);
        return state;
      };
      await page.setViewportSize({width:740,height:880});
      const background=await edit(west), typed=await edit(current);
      assert.deepEqual([...typed.dirty].sort(),[current,west].sort());
      await loc('#btnOpenFilesOnly').click();await input.fill(query);
      const initial=await paths(allTabs), pinned=allTabs.filter({has:loc('.tab-pin')});
      const pins=await paths(pinned);
      const watcher=await page.evaluateHandle(()=>{
        const changes=[];
        const sub=monaco.editor.getEditors()[0].onDidChangeModel(()=>changes.push(ZanEditor.getActivePath()));
        return {changes,sub};
      });
      const verify=async name=>{
        const state=await sample('actions-'+name);
        assert.deepEqual(await watcher.evaluate(w=>w.changes),[],'Background action switched the editor');
        assert.deepEqual(state.editor,{...typed,focus:false});
        assert.equal(state.active.path,current);
        assert.equal(await input.inputValue(),query);
        const all=await paths(allTabs), expected=initial.filter(p=>!trace.closed.includes(p));
        assert.deepEqual([...all].sort(),[...expected].sort());
        assert.deepEqual(await paths(visible),all.filter(p=>p.endsWith('/'+query)));
        assert.deepEqual(await paths(pinned),pins);
        assert.equal(await row(west).locator('[aria-label="未保存"]').count(),1);
      };
      const focused=async p=>{
        assert.deepEqual(await paths(side.locator('[data-path]:focus')),[p]);
        assert.equal(await row(p).evaluate(exposed),true);
      };
      const show=async(p,via)=>{
        if (via==='right') await row(p).click({button:'right'});
        else {await row(p).focus();await key(via);}
        const actions=await popup.locator('button[data-action]:visible:enabled').evaluateAll(bs=>bs.map(b=>b.dataset.action));
        trace.menus.push({p,via,actions});
        assert.ok(await popup.isVisible(),`No sidebar menu via ${via}`);
        assert.equal(await popup.locator('.tree-menu-title').textContent(),p);
        assert.ok(actions.includes('pin') && actions.includes('close'));
        assert.equal(await popup.locator('[role=menuitemcheckbox],[data-action="more-rows"]').count(),0);
        assert.deepEqual(actions.filter(id=>['others','right','unpinned','all'].includes(id)),[]);
        assert.equal(await popup.locator('[role=menuitem]:focus').count(),1);
      };
      try {
        await check('sidebar-directory-labels',async()=>{
          await verify('start');
          trace.dirs=await visible.locator('.editor-tab-dir').allInnerTexts();
          await screenshot('sidebar-full-orders');
          for (const p of orders) {
            const dir=row(p).locator('.editor-tab-dir');
            assert.ok((await dir.innerText()).endsWith(path.posix.dirname(p).slice(4)),p);
            assert.ok(await dir.evaluate(exposed) && await dir.evaluate(e=>
              e.scrollHeight<=e.clientHeight+1 && e.scrollWidth<=e.clientWidth+1));
          }
        });
        for (const via of ['Shift+F10','ContextMenu']) await check('sidebar-'+via,async()=>{
          await show(west,via);await screenshot('sidebar-'+via);
          await key('Escape');await focused(west);assert.ok(await popup.isHidden());
          await verify(via);
        });
        await check('sidebar-background-pin',async()=>{
          await show(east,'right');await popup.locator('[data-action=pin]').click();
          pins.push(east);
          await verify('pin');await focused(east);
          assert.equal(await row(east).locator('.tab-pin').count(),1);
          await screenshot('sidebar-pin');
        });
        await check('sidebar-dirty-cancel',async()=>{
          await show(west,'right');await popup.locator('[data-action=close]').click();
          const dialog=loc('#tabCloseDialog');
          await dialog.waitFor();assert.deepEqual(await loc('#tabCloseList li').allTextContents(),[west]);
          assert.equal(await loc('#tabCloseCancel:focus').count(),1);
          await screenshot('sidebar-cancel-close');await loc('#tabCloseCancel').click();
          await dialog.waitFor({state:'hidden'});await focused(west);await verify('cancel');
        });
        for (const [via,p] of [['right',base[11]],['middle',base[19]]]) await check('sidebar-close-'+via,async()=>{
          const before=await paths(visible), i=before.indexOf(p);
          if (via==='middle') await row(p).click({button:'middle'});
          else {await show(p,via);await popup.locator('[data-action=close]').click();}
          await tab(p).waitFor({state:'detached',timeout:1500});
          trace.closed.push(p);
          await verify(via);await focused(before[i+1]||before[i-1]);
        });
      } finally {
        await watcher.evaluate(w=>w.sub.dispose());await watcher.dispose();
      }
      await check('sidebar-draft-undo',async()=>{
        await row(west).click();await at(west);
        assert.deepEqual((await sample('actions-return')).editor,{...background,dirty:typed.dirty});
        for (const p of [west,current]) {
          if (p===current) await open(p);
          await key('Control+z');
          const after=(await sample('actions-undo-'+files.indexOf(p))).editor;
          assert.equal(after.text,originals[files.indexOf(p)].toString());
          assert.ok(!after.dirty.includes(p));
        }
        await input.fill('');assert.deepEqual(await paths(visible),await paths(allTabs));
      });
    }
    assert.deepEqual(report.failures,[]);assert.deepEqual(report.errors,[]);
    // Separate from the strip and sidebar checks. Only the setup may reopen missing tabs.
    await check('nested-project-restore',async()=>{
      const trace=report.nestedProject={stage:'setup'}, parent=root.replaceAll('\\','/'), child=parent+'/next';
      const app=files[0], nested='next/'+app, text=childFiles[nested], query='class NextOnly';
      const target=loc('#solutionTarget'), pins=allTabs.filter({has:loc('.tab-pin')});
      const toggle=loc('#btnOpenFilesOnly');
      await page.setViewportSize({width:1440,height:880});
      if (await toggle.getAttribute('aria-pressed')==='true') await toggle.click();
      childProject(root);
      assert.ok(!await page.evaluate(()=>ZanEditor.hasPendingEdits()));
      for (const p of [base[11],base[19]]) await open(p);
      await open(app);
      const prior=await paths(allTabs), pinned=await paths(pins);
      assert.deepEqual([...prior].sort(),[...files].sort());
      assert.ok(pinned.length && !pinned.includes(app));
      const expected=[...prior];
      expected.splice(pinned.length,0,nested);
      const contents=new Map(files.map((p,i)=>[p,normalize(originals[i].toString())]));
      contents.set(nested,text);
      const verify=async(stage,isChild=false,dirty=false)=>{
        trace.stage=stage;
        const workspace=isChild?child:parent;
        const snapshot=trace[stage]=await page.evaluate(({app,nested})=>{
          const tabs=[...document.querySelectorAll('#editorTabsBar .editor-tab[data-path]')];
          const ed=monaco.editor.getEditors()[0], active=ed.getModel();
          const types=name=>ZanIntelliSense.searchSymbols(name,80,'type').filter(s=>s.name===name).map(s=>s.path);
          return {order:tabs.map(t=>t.dataset.path),pins:tabs.filter(t=>t.querySelector('.tab-pin')).map(t=>t.dataset.path),
            selected:tabs.filter(t=>t.classList.contains('active')).map(t=>t.dataset.path),
            active:ZanEditor.getActivePath(),modelPath:ZanEditor.relativePath(active.uri.fsPath),
            dirty:tabs.filter(t=>ZanEditor.isFileDirty(t.dataset.path)).map(t=>t.dataset.path),
            appTypes:types('App'),nextTypes:types('NextOnly'),nestedIndexed:ZanRelations.sourceOf(nested)!==undefined,
            appSource:ZanRelations.sourceOf(app),workspace:ZanEditor.workspaceRoot()};
        },{app,nested});
        snapshot.hostRoot=await page.evaluate(async()=>(await zan.invoke('wb_workspace_info',{})).rootPath);
        await screenshot('nested-'+stage);
        assert.equal(snapshot.workspace,workspace);assert.equal(snapshot.hostRoot,workspace);
        assert.equal(await target.inputValue(),workspace);
        assert.deepEqual(snapshot.order,isChild?[app]:expected,`${stage}: restored tab order`);
        assert.deepEqual(snapshot.pins,isChild?[]:[...pinned,nested]);
        assert.deepEqual(snapshot.selected,[isChild?app:nested]);
        assert.equal(snapshot.active,snapshot.selected[0]);assert.equal(snapshot.modelPath,snapshot.active);
        assert.deepEqual(snapshot.dirty,dirty?[nested]:[]);
        assert.deepEqual(snapshot.appTypes,isChild?[]:[app]);
        assert.deepEqual(snapshot.nextTypes,isChild?[app]:[]);
        assert.equal(snapshot.nestedIndexed,false);
        assert.equal(typeof snapshot.appSource,'string',`${stage}: missing ${app} in the local index`);
        assert.equal(normalize(snapshot.appSource),isChild?text:contents.get(app));
        // Match full relative paths, never the common /src/App.zan suffix.
        const models=await page.evaluate(order=>{
          const byPath=new Map(monaco.editor.getModels().map(m=>[ZanEditor.relativePath(m.uri.fsPath),m]));
          return order.map(p=>byPath.get(p)?.getValue());
        },snapshot.order);
        for (const [i,p] of snapshot.order.entries()) {
          const wanted=isChild?text:dirty && p===nested?text+'// pending':contents.get(p);
          assert.equal(typeof models[i],'string',`${stage}: missing Monaco model for ${p}`);
          assert.equal(normalize(models[i]),wanted,`${stage}: Monaco content for ${p}`);
        }
        snapshot.modelsChecked=models.length;
        childProject(root);verifyDisk(root);
      };
      trace.stage='search';
      await key('Control+Shift+f');
      const input=loc('#editorProjectSearchInput'), hits=loc('#editorSearchResults .search-hit-item');
      assert.ok(await input.evaluate(e=>e===document.activeElement));
      await input.fill(query);await key('Enter');
      await hits.first().waitFor();
      assert.deepEqual(await paths(hits),[nested]);
      assert.ok((await hits.innerText()).includes(query));
      await hits.click();await at(nested);
      assert.deepEqual(await paths(allTabs),[...prior,nested]);
      await tab(nested).click({button:'right'});await loc('#tabMenu [data-action=pin]').click();
      await verify('pinned');

      trace.stage='cancel';
      await tab(nested).click();await key('Control+End');
      // Like sidebar-undo, use two explicit groups. Monaco already separates
      // the space-led suffix from "//" even with a single browser insertText.
      const probe=await page.evaluateHandle(()=>{
        const ed=monaco.editor.getEditors()[0], model=ed.getModel(), keys=[], changes=[];
        const onKey=e=>{
          if (e.ctrlKey && e.code==='KeyZ') keys.push({trusted:e.isTrusted,inEditor:ed.getDomNode().contains(e.target)});
        };
        document.addEventListener('keydown',onKey,true);
        const sub=model.onDidChangeContent(e=>changes.push({undo:e.isUndoing,version:e.versionId,
          edits:e.changes.map(c=>[c.rangeOffset,c.rangeLength,c.text.length])}));
        return {snapshot:stop=>({stop:stop?ed.pushUndoStop():null,keys,changes,text:ed.getValue(),eol:model.getEOL(),
          same:ed.getModel()===model,id:model.id,focus:ed.hasTextFocus(),selection:ed.getSelection().toString(),
          dirty:ZanEditor.isFileDirty(ZanEditor.getActivePath()),canUndo:model.canUndo(),canRedo:model.canRedo(),
          hint:document.querySelector('#editorTabsBar .active .editor-tab-dirty')?.title??null}),
          close(){sub.dispose();document.removeEventListener('keydown',onKey,true);}};
      });
      const history=trace.history=[];
      const capture=async(stop=false)=>{
        const state=await probe.evaluate((p,s)=>p.snapshot(s),stop);
        history.push(state);
        assert.ok(state.same && state.focus);assert.equal(state.eol,'\n');
        return state;
      };
      await capture(true);await page.keyboard.type('//');await capture(true);
      await page.keyboard.type(' pending');await capture(true);
      const typed=(await sample('nested-draft')).editor;
      assert.ok(typed.focus);assert.equal(typed.text,text+'// pending');assert.deepEqual(typed.dirty,[nested]);
      page.once('dialog',async d=>{trace.prompt=d.message();await d.dismiss();});
      await target.selectOption(child);
      await page.waitForFunction(()=>!document.querySelector('#solutionTarget').disabled);
      assert.match(trace.prompt,/未保存/);
      await verify('cancelled',false,true);
      await tab(nested).click();
      assert.deepEqual((await sample('nested-retained')).editor,typed);
      await capture();
      for (const [i,remaining] of ['//',''].entries()) {
        await key('Control+z');
        const after=await capture();
        assert.equal(after.keys.length,i+1);assert.ok(after.keys[i].trusted && after.keys[i].inEditor);
        assert.equal(after.changes.filter(c=>c.undo).length,i+1);
        assert.equal(after.text,text+remaining);assert.equal(after.dirty,!!remaining);
      }
      await probe.evaluate(p=>p.close());await probe.dispose();
      await verify('undo');
      const ready=destination=>page.waitForFunction(p=>window.ZanEditor?.workspaceRoot()===p &&
        document.querySelector('#solutionTarget:enabled') && ZanEditor.getActivePath() &&
        document.querySelector('#editorTabsBar .editor-tab.active'),destination,{timeout:30000});
      // Wait for a completed switch, not for the desired tab to appear. A dropped
      // active tab must leave a useful snapshot of the fallback and remaining pins.
      trace.stage='switch-child';
      await toggleRows(page,nested,false);
      await target.selectOption(child);await ready(child);await verify('child',true);
      const sparse=await sample('rows-child');
      assert.equal(sparse.size[1],sparse.active.height,'A single tab must not reserve extra rows');
      trace.stage='switch-parent';
      await target.selectOption(parent);await ready(parent);await verify('returned');
      trace.stage='reload';
      const origin=new URL(page.url()).origin;
      await page.reload({waitUntil:'domcontentloaded'});await ready(parent);
      assert.equal(new URL(page.url()).origin,origin);
      await verify('reloaded');
      const expanded=await sample('rows-reloaded');
      assert.equal(expanded.size[1],4*expanded.active.height);
      await toggleRows(page,nested,true);
      const collapsed=await sample('rows-restored');
      assert.equal(collapsed.size[1],2*collapsed.active.height);
      assert.deepEqual(await paths(allTabs),expected);
      assert.deepEqual(await paths(pins),[...pinned,nested]);
      assert.deepEqual(collapsed.editor,expanded.editor);
      trace.stage='done';
    });
    assert.deepEqual(report.failures,[]);assert.deepEqual(report.errors,[]);
    // Continue with the actual tab history from the preceding checks,
    // never seeding or transferring localStorage from the test runner.
    const parent=root.replaceAll('\\','/'), nested='next/src/App.zan', child=parent+'/next';
    const {order:originalOrder,pins:originalPins}=report.nestedProject.reloaded;
    const without=originalOrder.filter(p=>p!==nested), parentPins=originalPins.filter(p=>p!==nested);
    const evidence=report.restoreCases={};
    const target=loc('#solutionTarget');
    await page.addInitScript(({parent,nested})=>{
      if (window!==top) return;
      const mode=sessionStorage.getItem('tabs-many-once');
      if (!mode) return;
      sessionStorage.removeItem('tabs-many-once');
      document.addEventListener('DOMContentLoaded',()=>{
        const invoke=zan.invoke, state=window.childCheck={reads:[],invalid:[],mode};
        let resume;
        const wait=new Promise(resolve=>{resume=resolve;});
        state.stop=()=>{resume();zan.invoke=invoke;};
        zan.invoke=function(method,p,...args) {
          const reply=invoke.call(this,method,p,...args);
          if (method!=='wb_read_file' || p?.expectedRoot!==parent || p.restoreChild!=='next') return reply;
          state.reads.push(p.path);
          return reply.then(async r=>{
            if (!p.withDigest || !r?.ok || !r.restoredChild || !r.digest || r.path!==p.path) state.invalid.push(p.path);
            if (p.path===nested && state.reads.length===1) {
              // The real RPC already released its lane. Only delivery is altered.
              if (mode==='fail') return {ok:false,retry:true};
              if (mode==='hold') { state.held=true;await wait;state.delivered=true; }
            }
            return r;
          });
        };
      },{once:true,capture:true});
    },{parent,nested});
    const reload=async mode=>{
      await page.evaluate(m=>sessionStorage.setItem('tabs-many-once',m),mode);
      await page.reload({waitUntil:'domcontentloaded'});
      await loc('#btnModeEditor').click();
      await page.waitForFunction(hold=>window.childCheck && (hold?childCheck.held:
        window.ZanEditor?.getActivePath() && document.querySelector('#editorTabsBar .editor-tab.active')),
        mode==='hold',{timeout:60000});
    };
    const finish=async(name,wanted)=>{
      const result=evidence[name]=await page.evaluate(async()=>{
        const s=window.childCheck;
        s.stop();
        // Flush the promise chain through restoreListedTabs before sampling.
        await new Promise(resolve=>setTimeout(resolve,0));
        return {mode:s.mode,reads:s.reads,invalid:s.invalid,delivered:!!s.delivered};
      });
      assert.deepEqual(result.invalid,[]);assert.deepEqual(result.reads,wanted);
      if (result.mode==='hold') assert.ok(result.delivered);
    };
    const verifyTabs=async(expected,fixed,active)=>{
      assert.deepEqual(await paths(allTabs),expected);
      assert.deepEqual(await paths(allTabs.filter({has:loc('.tab-pin')})),fixed);
      assert.deepEqual(await paths(loc('#editorTabsBar .editor-tab.active')),[active]);
      const model=await page.evaluate(()=>{
        const m=monaco.editor.getEditors()[0].getModel();
        return [ZanEditor.getActivePath(),ZanEditor.relativePath(m.uri.fsPath),m.getValue(),ZanEditor.hasPendingEdits()];
      });
      assert.deepEqual(model,[active,active,normalize(read(root,active).toString()),false]);
      assert.ok(await page.evaluate(p=>ZanRelations.sourceOf(p)===undefined,nested));
    };
    const warning=async(name,reason)=>{
      const toast=loc('#workbenchToast[data-level=warning]').filter({hasText:reason});
      await toast.waitFor();
      evidence[name]=await toast.innerText();
      assert.match(evidence[name],/已保留恢复记录.*搜索结果手动打开/);
      await screenshot(name);
    };
    const searchOpen=async(query,p)=>{
      await loc('.editor-drawer-tab[data-dtab=search]').click();
      await loc('#editorProjectSearchInput').fill(query);await key('Enter');
      const hits=loc('#editorSearchResults .search-hit-item');
      await hits.first().waitFor();assert.deepEqual(await paths(hits),[p]);
      await hits.click();await at(p);
    };
    await check('nested-transient-retry',async()=>{
      await reload('fail');await warning('child-retry','1 个暂时无法核对或读取');
      await finish('failed',[nested]);await verifyTabs(without,parentPins,without.at(-1));
      await reload('observe');await finish('retried',[nested]);await verifyTabs(originalOrder,originalPins,nested);
    });
    if (!report.failures.length) await check('nested-late-after-switch',async()=>{
      const change=async dest=>{
        await target.selectOption(dest);
        await page.waitForFunction(p=>ZanEditor.workspaceRoot()===p && ZanEditor.getActivePath() &&
          document.querySelector('#solutionTarget:enabled'),dest,{timeout:30000});
        assert.equal(await page.evaluate(async()=>(await zan.invoke('wb_workspace_info',{})).rootPath),dest);
      };
      await reload('hold');
      await change(child);
      const app=files[0];
      await tab(app).click();await key('Control+End');await key('x');await key('Shift+ArrowLeft');
      const before=(await sample('child-before-late')).editor;
      assert.equal(before.text,childFiles[nested]+'x');assert.ok(before.focus);assert.deepEqual(before.dirty,[app]);
      await finish('switched',[nested]);
      assert.deepEqual((await sample('child-after-late')).editor,before);
      assert.deepEqual(await paths(allTabs),[app]);assert.equal(await target.inputValue(),child);
      await key('Control+z');await page.waitForFunction(()=>!ZanEditor.hasPendingEdits());
      assert.equal((await sample('child-after-undo')).editor.text,childFiles[nested]);
      await change(parent);await verifyTabs(originalOrder,originalPins,nested);
    });
    if (!report.failures.length) await check('nested-foreground-close',async()=>{
      await reload('hold');await searchOpen('class NextOnly',nested);
      assert.equal(await tab(nested).locator('.tab-pin').count(),1);
      await tab(nested).locator('.editor-tab-close').click();await tab(nested).waitFor({state:'detached'});
      const before=(await sample('child-closed')).editor;
      assert.ok(without.includes(before.path));
      await finish('closed',[nested]);assert.deepEqual((await sample('child-close-late')).editor,before);
      await verifyTabs(without,parentPins,before.path);
      await reload('observe');await finish('afterClose',[]);await verifyTabs(without,parentPins,before.path);
    });
    assert.deepEqual(report.failures,[]);assert.deepEqual(report.errors,[]);
    if (capacity.requested) await check('nested-restore-limit',async()=>{
      capacity.stage='close-previous';
      capacity.events=[];
      const edited=overflow[0], clean=overflow.slice(1,4);
      const census=()=>page.evaluate(({edited,clean})=>{
        const models=monaco.editor.getModels(), active=ZanEditor.getActivePath();
        const notes=models.map(m=>ZanEditor.relativePath(m.uri.fsPath)).filter(p=>p.startsWith('next/src/limits/'));
        return {tabs:document.querySelectorAll('#editorTabsBar .editor-tab[data-path]').length,models:models.length,
          notes:notes.length,background:notes.filter(p=>p!==active && p!==edited).length,
          early:clean.map(p=>notes.includes(p)),edited:notes.includes(edited)};
      },{edited,clean});
      const closeAll=async()=>{
        assert.ok(!await page.evaluate(()=>ZanEditor.hasPendingEdits()));
        await loc('#editorTabsBar .editor-tab.active').click({button:'right'});
        await loc('#tabMenu [data-action=all]').click();
        assert.equal(await allTabs.count(),0);
        assert.ok(!await page.evaluate(()=>ZanEditor.getActivePath() || ZanEditor.hasPendingEdits()));
        return census();
      };
      capacity.before=await closeAll();
      limitFiles(root,true);
      const last=overflow.at(-1), deferred=overflow.at(-2), first=overflow.slice(0,255);
      const expectNote=async(p,suffix='',selection)=>{
        await at(p);
        const state=await page.evaluate(()=>{
          const ed=monaco.editor.getEditors()[0],m=ed.getModel(),s=ed.getSelection();
          return {id:m.id,path:ZanEditor.relativePath(m.uri.fsPath),text:m.getValue(),focus:ed.hasTextFocus(),
            selection:[s.selectionStartLineNumber,s.selectionStartColumn,s.positionLineNumber,s.positionColumn],
            redo:m.canRedo(),undo:m.canUndo(),dirty:ZanEditor.isFileDirty(ZanEditor.getActivePath())};
        });
        assert.equal(state.path,p);assert.ok(state.focus,p);
        assert.equal(state.text,normalize(read(root,p).toString())+suffix,p);
        assert.equal(state.dirty,!!suffix,p);
        if (selection) assert.deepEqual(state.selection,selection,p);
        const {text,...snapshot}=state;
        return snapshot;
      };
      // A clean document with a redo branch must survive pressure. Leave
      // three other early pages untouched, each with a distinct selection.
      capacity.stage='open-257';
      await open(edited);await key('Control+End');
      const stop=()=>page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
      await stop();await key('x');await stop();
      const history=capacity.history={typed:await expectNote(edited,'x')};
      assert.ok(history.typed.undo);
      await key('Control+z');history.undone=await expectNote(edited);
      assert.ok(history.undone.redo);
      const marks=capacity.selections=[];
      for (const [i,p] of clean.entries()) {
        await open(p);
        const selection=i===1?[1,3,1,11]:[1,15+i,1,4+i];
        await page.evaluate(s=>monaco.editor.getEditors()[0].setSelection(new monaco.Selection(...s)),selection);
        marks.push({initial:await expectNote(p,'',selection)});
      }
      // Exercise actual activation and content, even for rows outside the strip.
      await page.evaluate(async paths=>{
        const ed=monaco.editor.getEditors()[0];
        for (const [p,text] of paths) {
          if (!await ZanEditor.openFile(p) || ZanEditor.getActivePath()!==p ||
              ZanEditor.relativePath(ed.getModel().uri.fsPath)!==p || ed.getValue()!==text) throw Error('Open failed '+p);
        }
      },overflow.slice(1+clean.length).map(p=>[p,normalize(read(root,p).toString())]));
      await verifyTabs(overflow,[],last);
      capacity.opened=await census();
      capacity.stage='revisit';
      for (const [i,p] of clean.entries()) {
        await open(p);
        marks[i].revisited=await expectNote(p,'',marks[i].initial.selection);
      }
      await key('Alt+ArrowLeft');
      marks[1].back=await expectNote(clean[1],'',marks[1].initial.selection);
      await key('Alt+ArrowRight');
      marks[2].forward=await expectNote(clean[2],'',marks[2].initial.selection);
      await open(edited);
      history.revisited=await expectNote(edited,'',history.undone.selection);
      assert.ok(history.revisited.redo);
      await key('Control+y');history.redone=await expectNote(edited,'x');
      assert.ok(history.redone.undo);
      await key('Control+z');history.clean=await expectNote(edited);
      assert.ok(history.clean.redo);
      await open(last);await verifyTabs(overflow,[],last);limitFiles(root);
      // Preserve the original reload order, active priority and manual fallback.
      capacity.stage='restore-256';
      await reload('observe');await warning('child-limit','1 个因自动打开数量达到上限而跳过');
      await finish('limit',[last,...first]);await verifyTabs([...first,last],[],last);
      capacity.restored=await census();
      capacity.stage='manual-257';
      await searchOpen('ChildRestoreLimit_255_end',deferred);
      await verifyTabs([...first,last,deferred],[],deferred);
      capacity.manual=await census();
      capacity.stage='close-all';
      capacity.closed=await closeAll();
      assert.equal(capacity.closed.notes,0,'Closing all left child note models alive');
      limitFiles(root);
      for (const phase of ['opened','restored','manual'])
        assert.ok(capacity[phase].background<=128,`${phase}: more than 128 inactive never-edited note models`);
      capacity.stage='checked';
    });
    assert.deepEqual(report.failures,[]);assert.deepEqual(report.errors,[]);
  } catch(e) {
    report.failure=issue(e);await screenshot('failure').catch(()=>{});throw e;
  } finally {
    page.off('pageerror',pageError);
    try { verifyDisk(root);report.unchanged=files.length;report.ok=!report.failure && !report.errors.length && !report.failures.length; }
    catch(e) { report.diskError=issue(e);throw e; }
    finally { save(); }
  }
  return report;
}

module.exports={prepare,exercise,verifyDisk};

// Runs inside the packaged entry, like -NativeTabs. Only the first launch receives
// an open plan. Neither control nor treatment reads or populates browser storage.
async function restartPage(home,phase,seed) {
  const norm=p=>p.replaceAll('\\','/').toLowerCase();
  if (window!==top || !window.chrome?.webview?.postMessage || location.hostname!=='127.0.0.1' ||
      !/\/zan-project-check-[a-f0-9]{32}$/.test(norm(home))) return;
  const report={phase,port:Number(location.port),stage:'bridge',errors:0};
  // Observe the product's own requests through the pre-close snapshot only.
  // Return the identical promise. Never send a diagnostic load (it would
  // establish a new native write baseline), or retain path lists or errors.
  report.tabRpc=[];
  document.addEventListener('DOMContentLoaded',()=>{
    const invoke=zan.invoke;
    zan.invoke=function(method,p,...args) {
      const result=invoke.call(this,method,p,...args);
      if (method==='wb_workspace_tabs' && ['load','save'].includes(p?.action)) {
        const event={action:p.action,rootMatch:norm(p.expectedRoot)===norm(home),count:p.tabs?.length};
        report.tabRpc.push(event);
        result.then(r=>{
          event.ok=r?.ok===true;
          if (p.action==='load') { event.found=r?.found;event.count=r?.tabs?.length; }
        },()=>{event.ok=false;});
      }
      return result;
    };
  },{once:true,capture:true});
  const fault=()=>report.errors++;
  addEventListener('error',fault,true);
  addEventListener('unhandledrejection',fault);
  async function until(test) {
    for (let i=0;i<600;i++) {
      if (test()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('timeout');
  }
  await until(()=>window.zan?.invoke);
  const info=await zan.invoke('wb_workspace_info',{});
  if (!info?.ok || !info.hasZanProj || norm(info.rootPath)!==norm(home)) return;
  const el=id=>document.getElementById(id);
  try {
    report.native=typeof (await zan.invoke('__get_window_state')).isMaximized==='boolean';
    report.stage='restore';
    // Wait for an attached editor, never for a desired count or desired path.
    await until(()=>window.ZanEditor?.getActivePath() && document.querySelector('#editorTabsBar .editor-tab.active') &&
      window.monaco?.editor.getEditors()[0]?.getModel());
    if (norm(ZanEditor.workspaceRoot())!==norm(home)) throw Error('root');
    const bar=el('editorTabsBar'), row=p=>bar.querySelector(`.editor-tab[data-path="${p}"]`);
    if (seed) {
      report.stage='open';
      el('btnModeEditor').click();
      for (const p of seed.paths) {
        if (!await ZanEditor.openFile(p) || ZanEditor.getActivePath()!==p) throw Error('open');
      }
      report.stage='pin';
      for (const p of seed.pins) {
        row(p).focus();
        row(p).dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
        el('tabMenu').querySelector('[data-action="pin"]').click();
        if (!row(p).querySelector('.tab-pin')) throw Error('pin');
      }
      row(seed.active).click();
    }
    report.stage='snapshot';
    const rows=[...bar.querySelectorAll('.editor-tab[data-path]')];
    const paths=selector=>rows.filter(t=>t.matches(selector)).map(t=>t.dataset.path);
    const relative=m=>ZanEditor.relativePath(m.uri.fsPath);
    const models=new Map(monaco.editor.getModels().map(m=>[relative(m),m]));
    report.order=paths('*');
    report.pins=paths(':has(.tab-pin)');
    report.selected=paths('.active');
    report.active=ZanEditor.getActivePath();
    report.model=relative(monaco.editor.getEditors()[0].getModel());
    report.dirty=ZanEditor.hasPendingEdits();
    const text=report.order.map(p=>models.get(p).getValue().replaceAll('\r\n','\n'));
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(text)));
    report.contentHash=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    report.stage='done';
  } catch (e) { report.failure=e.name; }
  const result=await zan.invoke('wb_write_file',{expectedRoot:info.rootPath,path:'timing.json',content:JSON.stringify(report)});
  if (result?.ok && !ZanEditor.hasPendingEdits()) el('btnClose').click();
}

async function restart(executable='bin/ZanAgent.exe') {
  const {spawn,execFileSync}=require('node:child_process');
  const {randomBytes,randomInt}=require('node:crypto');
  const {once}=require('node:events');
  assert.equal(process.platform,'win32');
  const source=fs.realpathSync(executable), sdk=fs.realpathSync('bin/sdk');
  assert.equal(path.basename(source),'ZanAgent.exe');
  const temp=fs.realpathSync(tmpdir()), name='zan-project-check-'+randomBytes(16).toString('hex');
  const root=path.join(temp,name), local=p=>path.join(root,p);
  const userName='zan-tabs-user-'+randomBytes(16).toString('hex'), user=path.join(temp,userName);
  const owned=[];
  const log=(event,data)=>console.log(JSON.stringify({event,...data}));
  try {
    for (const dir of [root,user]) { fs.mkdirSync(dir);owned.push(dir); }
    // .test/profile is only the empty sentinel required by isolated(). All
    // writable app settings and WebView2 data belong to the sibling user root.
    for (const dir of ['src','bin','.test','.test/profile','.test/web']) fs.mkdirSync(local(dir));
    for (const dir of ['local','roaming','tmp','cache']) fs.mkdirSync(path.join(user,dir));
    isolated(root);
    const write=(p,text)=>fs.writeFileSync(local(p),text,{flag:'wx'});
    write('zan.proj','name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n');
    for (const p of base.slice(0,3)) write(p,`class ${path.basename(p,'.zan')} {${p===base[0]?' public static void Main() {} ':''}}\n`);
    execFileSync(process.execPath,[path.join(__dirname,'editor.tabs.cjs'),'--prepare',root],{windowsHide:true});
    prepare(root);childProject(root,true);
    const project=digest(read(root,'zan.proj'));
    const hashes={};
    for (const file of ['ZanAgent.exe','WebView2Loader.dll','web_assets.bin']) {
      const from=path.join(path.dirname(source),file);
      fs.copyFileSync(from,local('bin/'+file),fs.constants.COPYFILE_EXCL);
      hashes[file]=digest(read(root,'bin/'+file));
      assert.equal(hashes[file],digest(fs.readFileSync(from)));
    }
    // Only the extracted entry and this probe are loose. All product JS comes
    // from the matched binary, including the bridge and persistence logic.
    const pack=read(root,'bin/web_assets.bin');
    assert.ok(read(root,'bin/ZanAgent.exe').includes(pack),'EXE / web asset mismatch');
    const blob=pack.map(b=>b^165), tag='<script src="zan-bridge.js">';
    const at=blob.indexOf(tag), start=blob.lastIndexOf('<!DOCTYPE html>',at), end=blob.indexOf('</html>',at);
    assert.ok(at>=0 && at===blob.lastIndexOf(tag) && start>=0 && end>at);
    const html=blob.toString('utf8',start,end+7);
    write('.test/web/index.html',html.replace(tag,'<script src="restart.js"></script>'+tag));
    write('.test/packages.json','{"schema":1,"packages":[]}');
    const env={};
    for (const key of ['SystemRoot','WINDIR','SystemDrive','ComSpec','PATH','PATHEXT','PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramData'])
      if (process.env[key]) env[key]=process.env[key];
    Object.assign(env,{HOME:user,USERPROFILE:user,TEMP:path.join(user,'tmp'),TMP:path.join(user,'tmp'),
      LOCALAPPDATA:path.join(user,'local'),APPDATA:path.join(user,'roaming'),
      ZAN_WEBROOT:local('.test/web'),ZAN_RUNTIME_CACHE_DIR:path.join(user,'cache'),ZAN_BUILD_CACHE:'0',
      ZAN_PACKAGE_CENTER_FILE:local('.test/packages.json'),ZAN_AGENT_EXTERNAL_SDK:'1',ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,
      ZAN_TOOLCHAIN_DIR:path.join(sdk,'toolchain'),ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),ZAN_PACKAGES_PATH:path.join(sdk,'packages'),
      ZAN_LSP_PATH:fs.realpathSync(path.join(sdk,'toolchain/zan-lsp.exe')),ZANC_PATH:fs.realpathSync(path.join(sdk,'toolchain/zanc.exe')),
      ZAN_KNOWLEDGE_PATH:path.join(sdk,'knowledge/symbols.json'),NO_PROXY:'127.0.0.1,localhost'});
    const child='next/src/App.zan', pins=[orders[1],base[11],child], active=files[47];
    const paths=[...files,child], order=[...pins,...paths.filter(p=>!pins.includes(p))];
    const contentHash=digest(JSON.stringify(order.map(p=>normalize(read(root,p).toString()))));
    const expected={order,pins,active,selected:[active],model:active,dirty:false,contentHash};
    log('fixture',{name,userName,hashes,entry:digest(html),test:digest(fs.readFileSync(__filename)),expected});
    const failures=[];
    let first,profileId;
    for (const phase of ['seed','same-port','changed-port']) {
      isolated(root);
      assert.equal(fs.realpathSync(user),user);
      assert.equal(path.dirname(user),path.dirname(root));assert.notEqual(user,root);
      for (const dir of [env.LOCALAPPDATA,env.APPDATA,env.TEMP,env.ZAN_RUNTIME_CACHE_DIR])
        assert.equal(fs.realpathSync(dir),dir);
      const seed=phase==='seed'?{paths,pins,active}:null;
      fs.writeFileSync(local('.test/web/restart.js'),`(${restartPage})(${JSON.stringify(root)},${JSON.stringify(phase)},${JSON.stringify(seed)});`);
      fs.writeFileSync(local('timing.json'),'{}');
      const requested=phase==='seed'?randomInt(45000,60000):phase==='same-port'?first:45000+(first-45000+1)%15000;
      const host=spawn(local('bin/ZanAgent.exe'),[],{cwd:root,windowsHide:true,
        env:{...env,ZAN_DEV_PORT:String(requested)},stdio:['ignore','pipe','ignore']});
      let startup='',port,forced=false;
      host.stdout.on('data',chunk=>{
        if (port) return;
        startup=(startup+chunk).slice(-8192);
        port=Number(startup.match(/dev server: http:\/\/127\.0\.0\.1:(\d+)\/\w+\/index\.html/)?.[1]);
      });
      // Wait for normal title-bar shutdown and the end of stdout before
      // reading the report. No polling of a file while it's being replaced.
      const timer=setTimeout(()=>{
        if (host.exitCode===null && host.signalCode===null) { forced=true;host.kill(); }
      },75000);
      let code;
      try {
        [code]=await once(host,'exit');
        if (!host.stdout.readableEnded) await once(host.stdout,'end',{signal:AbortSignal.timeout(5000)});
      } finally { clearTimeout(timer); }
      const actual=JSON.parse(read(root,'timing.json').toString());
      log('exit',{phase,pid:host.pid,requested,port,code,forced,actual});
      assert.equal(code,0);assert.equal(forced,false);
      assert.ok(port && actual.port===port && actual.phase===phase && actual.native);
      if (phase==='seed') first=port;
      if (phase==='same-port') assert.equal(port,first,'same-port control could not bind');
      if (phase==='changed-port') assert.notEqual(port,first,'host did not change ports');
      assert.equal(actual.stage,'done');assert.equal(actual.errors,0);
      // WebSecurity clears WEBVIEW2_USER_DATA_FOLDER. Check the actual SDK
      // directory under LOCALAPPDATA, including identity across all launches.
      const profile=path.join(env.LOCALAPPDATA,'ZanGui/WebView2/default');
      assert.equal(fs.realpathSync(profile),profile);
      assert.ok(fs.readdirSync(profile).length,'empty WebView2 profile');
      const id=fs.statSync(profile,{bigint:true}).ino.toString();
      profileId??=id;
      assert.equal(id,profileId);
      // Observe only the browser child of our exited host. Never close a
      // process found by PID/name, or let a lingering browser bridge two runs.
      assert.ok(Number.isSafeInteger(host.pid) && host.pid>0);
      execFileSync('pwsh',['-NoProfile','-NonInteractive','-Command',`
        $ErrorActionPreference='Stop'
        for ($i=0;$i -lt 25;$i++) {
          if (!(Get-CimInstance Win32_Process -Filter "ParentProcessId=${host.pid} AND Name='msedgewebview2.exe'" -Property ProcessId -OperationTimeoutSec 3)) { exit 0 }
          Start-Sleep -Milliseconds 200
        }
        throw 'Fixture WebView2 still running'
      `],{windowsHide:true,timeout:12000});
      verifyDisk(root);childProject(root);assert.equal(digest(read(root,'zan.proj')),project);
      const mismatch=Object.keys(expected).filter(k=>!require('node:util').isDeepStrictEqual(actual[k],expected[k]));
      assert.deepEqual(fs.readdirSync(local('.test/profile')),[]);
      const setting=path.join(env.LOCALAPPDATA,'ZanWorkbench/workspace-tabs.json');
      const nativeSettings=fs.existsSync(setting);
      let stored;
      if (nativeSettings) {
        assert.equal(fs.realpathSync(setting),setting);
        const rows=JSON.parse(fs.readFileSync(setting,'utf8')), row=rows[0];
        stored={rows:rows.length,count:row?.tabs?.length,pins:row?.pinned?.length,
          orderMatch:require('node:util').isDeepStrictEqual(row?.tabs,order),
          pinsMatch:require('node:util').isDeepStrictEqual(row?.pinned,pins),activeMatch:row?.activePath===active};
      }
      log('compare',{phase,profileId,nativeSettings,stored,browserChildExited:true,mismatch,opened:actual.order.length,
        pinned:actual.pins.length,active:actual.active,unchanged:paths.length});
      if (phase==='seed') assert.deepEqual(mismatch,[],'invalid initial tab set');
      if (mismatch.length) failures.push({phase,mismatch});
    }
    assert.deepEqual(failures,[],'native restart lost editor state');
  } finally {
    for (const dir of owned) {
      const leaf=path.basename(dir);
      assert.ok(/^(zan-project-check|zan-tabs-user)-[a-f0-9]{32}$/.test(leaf));
      assert.equal(fs.realpathSync(dir),path.join(temp,leaf));
      assert.ok(!fs.lstatSync(dir).isSymbolicLink());
      fs.rmSync(dir,{recursive:true,maxRetries:15,retryDelay:120});
      log('cleanup',{name:leaf,removed:!fs.existsSync(dir)});
    }
  }
}

async function main() {
  const [action,root,output,shortcut,mode]=process.argv.slice(2);
  if (action==='--restart') {
    assert.ok(process.argv.length<=4);
    return restart(root);
  }
  assert.ok([undefined,'','0','1'].includes(process.env.ZAN_TABS_MANY_CAPACITY),'Use ZAN_TABS_MANY_CAPACITY=1 or 0');
  if (action==='--prepare') return prepare(root);
  if (action==='--verify') {
    const originals=verifyDisk(root);
    console.log(`PASS tabs-many ${originals.length} source files unchanged after host exit`);
    labelFiles(root);
    console.log(`PASS tabs-many ${labels.length} additional title files unchanged after host exit`);
    childProject(root);
    console.log('PASS tabs-many nested project manifest and source unchanged after host exit');
    if (process.env.ZAN_TABS_MANY_CAPACITY==='1' || fs.existsSync(path.join(root,'next/src/limits'))) {
      limitFiles(root);
      console.log('PASS tabs-many 257 limit documents unchanged after host exit');
    }
    return;
  }
  assert.equal(action,'--desktop');
  assert.ok(['source','packaged'].includes(mode) && shortcut);
  isolated(root);
  const host={mode,scripts:{}};
  for (const name of ['ZanAgent.exe','web_assets.bin','WebView2Loader.dll']) host[name]=digest(read(root,'bin/'+name));
  let url;
  for (let n=0;n<120 && !url;n++) {
    await new Promise(resolve=>setTimeout(resolve,150));
    if (fs.existsSync(path.join(root,'out.log'))) {
      url=read(root,'out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1];
    }
  }
  assert.ok(url,'Missing isolated desktop server');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    host.browser=browser.version();
    const page=await browser.newPage({viewport:{width:1440,height:880},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
    const scripts=['editor.js','zan-tabs.js','style.css','app.js','zan-file-tree.js','index.html'];
    const loaded=scripts.map(name=>page.waitForResponse(r=>r.url().split('?')[0]===new URL(name,url).href));
    const [, ...responses]=await Promise.all([page.goto(url,{waitUntil:'domcontentloaded'}),...loaded]);
    for (const [i,response] of responses.entries()) {
      const name=scripts[i];
      host.scripts[name]=digest(await response.body());
      if (mode==='source') assert.equal(host.scripts[name],digest(fs.readFileSync(path.join('web',name))),name);
    }
    await exercise(page,{root,output,shortcut,host});
  } finally { await browser.close(); }
}
if (require.main===module) main().catch(e=>{
  console.error(String(e.stack||e).replace(/http:\/\/127\.0\.0\.1:\d+\/\w+\//g,'[local]/'));
  process.exitCode=1;
});
