// Run via editor.project.ps1 -Tabs [-TabsBaseline | -TabsCompare <baseline/report.json>]
// The host and filesystem are real. Chromium connects to the isolated desktop server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright-core');
const [mode,root,output,compare] = process.argv.slice(2);
const files = [
  'App','Checkout','Invoice','north/Order','Login','仓库/库存','Customer',
  'InternationalPaymentReconciliationController','east/core/Price','Cart','User',
  'east/core/Order','Report','Store','west/core/Price','账务/库存','Tax','Item',
  '跨区域库存调拨与历史对账明细查询服务','west/core/Order','Payment','Audit','Log','MainView'
].map(name=>`src/${name}.zan`);
const [first,middle,last]=[files[0],files[11],files.at(-1)];
const hints = {3:'north',5:'仓库',8:'east/core',11:'east/core',14:'west/core',15:'账务',19:'west/core'};
const digest = bytes=>createHash('sha256').update(bytes).digest('hex');
const read = name=>fs.readFileSync(path.join(root,name));
const legacy = mode==='baseline';
assert.match(path.basename(root),/^zan-project-check-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(require('node:os').tmpdir()));
assert.equal(fs.realpathSync(path.join(root,'src')),path.join(fs.realpathSync(root),'src'));
if (mode==='--prepare') {
  for (const [i,name] of files.entries()) {
    if (i<3) continue;
    const file=path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    assert.equal(fs.realpathSync(path.dirname(file)),path.dirname(file));
    fs.writeFileSync(file,`// ${name}\nclass Example${i} {\n    public int Value() { return ${i}; }\n}\n`,{flag:'wx'});
  }
  return;
}
assert.ok(['baseline','source','packaged'].includes(mode));
const originals=files.map(read);
const report={mode,host:{},files,content:originals.map(digest),measurements:[],screenshots:[],checks:[],issues:[],errors:[]};
for(const name of ['ZanAgent.exe','web_assets.bin','WebView2Loader.dll']) report.host[name]=digest(read('bin/'+name));
const save=()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
const check=(ok,what)=>{if(!ok){report.issues.push(what);console.error('FAIL',what);}};
const pass=what=>{report.checks.push(what);console.log('PASS',what);save();};

// No scrolling or Playwright locator actions before sampling. Count label text, not DOM nodes.
function measure() {
  const bar=document.querySelector('#editorTabsBar');
  let l=0,t=0,r=innerWidth,b=innerHeight;
  for(let el=bar;el;el=el.parentElement){
    const css=getComputedStyle(el),rect=el.getBoundingClientRect();
    const x=rect.left+el.clientLeft,y=rect.top+el.clientTop;
    if(css.overflowX!=='visible'){l=Math.max(l,x);r=Math.min(r,x+el.clientWidth);}
    if(css.overflowY!=='visible'){t=Math.max(t,y);b=Math.min(b,y+el.clientHeight);}
  }
  const inside=q=>q.left>=l-0.6 && q.right<=r+0.6 && q.top>=t-0.6 && q.bottom<=b+0.6;
  function label(el){
    const rect=el.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(el);
    const text=range.getBoundingClientRect(),width=Math.min(rect.width,text.width);
    const visible=width>1 && inside(rect) && el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
      [0.05,0.5,0.95].every(p=>el.contains(document.elementFromPoint(rect.left+width*p,rect.top+rect.height/2)));
    // Chromium can paint an ellipsis even for a fractional pixel of flex shrink.
    // clientWidth and scrollWidth alone round this difference away.
    return {visible,full:visible && text.width<=rect.width && el.scrollWidth<=el.clientWidth,
      textWidth:text.width,available:rect.width};
  }
  const nodes=[...bar.querySelectorAll('.editor-tab[data-path]')];
  const names=nodes.map(el=>el.querySelector('.editor-tab-name').textContent.trim());
  const rows=new Set(), counts={full:0,truncated:0,partial:0,hidden:0,distinct:0};
  const items=nodes.map((el,i)=>{
    const q=el.getBoundingClientRect(),dir=el.querySelector(':scope > .editor-tab-dir');
    const title=label(el.querySelector('.editor-tab-name'));
    const hidden=q.right<=l || q.left>=r || q.bottom<=t || q.top>=b;
    const inView=inside(q);
    const status=hidden?'hidden':!inView||!title.visible?'partial':title.full?'full':'truncated';
    counts[status]++;
    if(inView) rows.add(Math.round(((q.top+q.bottom)/2-t)/q.height-0.5));
    const hint=dir?.textContent.trim()||'',directory=dir?label(dir):null;
    const distinct=status==='full' && (names.indexOf(names[i])===names.lastIndexOf(names[i]) || !!directory?.full);
    if(distinct) counts.distinct++;
    return {path:el.dataset.path,name:names[i],hint,directory,inView,status,distinct,textWidth:title.textWidth,available:title.available,active:el.classList.contains('active'),
      pinned:el.classList.contains('pinned'),dirty:!!el.querySelector('.editor-tab-dirty')};
  });
  const css=getComputedStyle(bar);
  return {viewport:[innerWidth,innerHeight,devicePixelRatio],theme:document.documentElement.dataset.theme,
    panel:document.querySelector('#editorWorkbenchStage').clientWidth,bar:bar.clientWidth,
    rows:rows.size,overflow:[css.overflowX,css.overflowY],scroll:[bar.scrollLeft,bar.scrollTop],
    extent:[bar.scrollWidth-bar.clientWidth,bar.scrollHeight-bar.clientHeight],counts,items};
}

async function exercise(page){
  const loc=s=>page.locator(s),key=k=>page.keyboard.press(k);
  const tab=p=>loc(`#editorTabsBar .editor-tab[data-path="${p}"]`);
  const at=p=>page.waitForFunction(p=>ZanEditor.getActivePath()===p && document.querySelector('.editor-tab.active')?.dataset.path===p,p);
  const open=async p=>{await page.evaluate(p=>ZanEditor.openFile(p),p);await at(p);};
  const focused=el=>el.evaluate(e=>e===document.activeElement);
  const settle=async()=>page.evaluate(async()=>{
    await document.fonts.ready;
    const bar=document.getElementById('editorTabsBar');let prev,stable=0;
    for(let i=0;i<60;i++){
      await new Promise(requestAnimationFrame);
      const pos=[bar.clientWidth,bar.clientHeight,bar.scrollLeft,bar.scrollTop,bar.scrollHeight,bar.scrollWidth].join();
      stable=pos===prev?stable+1:0;prev=pos;if(stable>=4)return;
    }
    throw Error('Tab geometry did not stabilize');
  });
  async function shot(name,height=340){
    const clip=await page.evaluate(h=>({x:0,y:0,width:innerWidth,height:Math.min(innerHeight,h)}),height);
    await page.screenshot({path:path.join(output,name+'.png'),clip});report.screenshots.push(name+'.png');
  }
  await page.waitForFunction(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor.getEditors()[0]?.getModel());
  assert.equal(await page.evaluate(()=>ZanEditor.workspaceRoot().toLowerCase()),root.replaceAll('\\','/').toLowerCase());
  await loc('#btnModeEditor').click();
  for(const [i,p] of files.entries()){
    await open(p);
    const text=await page.evaluate(()=>monaco.editor.getEditors()[0].getValue());
    assert.equal(text.replaceAll('\r\n','\n'),originals[i].toString().replaceAll('\r\n','\n'),p);
  }
  assert.deepEqual(await loc('#editorTabsBar .editor-tab').evaluateAll(els=>els.map(el=>el.dataset.path)),files);
  assert.equal(await loc('#btnOpenTabs').count(),legacy?0:1,'wrong web version for selected mode');
  pass('24 distinct disk files opened through ZanEditor and checked against Monaco');
  await open(first);await tab(first).focus();await key('Shift+F10');
  await loc('#tabMenu [data-action="pin"]').click();await tab(first).locator('.tab-pin').waitFor({state:'attached'});
  await open(middle);
  // One physical key = one undo unit, independent of IME / whitespace grouping.
  await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.focus();ed.setPosition({lineNumber:1,column:4});ed.pushUndoStop();});
  await key('x');
  await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.pushUndoStop();ed.setSelection(new monaco.Selection(2,12,2,7));});
  await tab(middle).locator('.editor-tab-dirty').waitFor({state:'attached'});
  const state=()=>page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0],s=ed.getSelection();
    return {file:ZanEditor.getActivePath(),model:ed.getModel().id,text:ed.getValue(),dirty:ZanEditor.isFileDirty(ZanEditor.getActivePath()),
      selection:[s.selectionStartLineNumber,s.selectionStartColumn,s.positionLineNumber,s.positionColumn],focus:ed.hasTextFocus()};
  });
  const draft=await state();assert.ok(draft.dirty && draft.text.startsWith('// xsrc/') && draft.focus);
  assert.deepEqual(draft.selection,[2,12,2,7]);
  pass('pinned first file and typed an unsaved change with reversed selection');
  const cdp=await page.context().newCDPSession(page);
  const resize=async(width,dpr=1,height=880)=>{
    const viewport={width:Math.round(width/dpr),height:Math.round(height/dpr)};
    await page.setViewportSize(viewport);
    if(dpr!==1)await cdp.send('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:dpr,mobile:false});
    await page.mouse.move(1,1);await settle();
  };
  const theme=async target=>{
    if(await page.evaluate(()=>document.documentElement.dataset.theme)!==target)await loc('#btnToggleTheme').click();
    await page.waitForFunction(v=>document.documentElement.dataset.theme===v,target);await settle();
  };
  const sizes=[['wide',1560,880],['medium',1120,880],['narrow',740,880],['short',1120,560]];
  for(const [size,width,height] of sizes){
    await resize(width,1,height);
    for(const [pos,p] of [['first',first],['middle',middle],['last',last]])await sample(size,pos,p,width,1,height);
  }
  // Low height must keep the single row usable without the new list, on both builds.
  // Move past the visible range by keyboard without locator.click() auto-scrolling.
  await open(first);await settle();await tab(first).focus();
  const start=await page.evaluate(measure);
  for(let i=1;i<=11;i++){
    await key('ArrowRight');assert.ok(await focused(tab(files[i])),`short keyboard focus ${i}`);
  }
  await settle();await at(first);
  const end=await page.evaluate(measure);
  report.shortKeyboard={before:start.scroll,after:end.scroll,target:end.items[11]};
  assert.ok(end.rows===1 && end.scroll[0]>start.scroll[0] && end.scroll[1]===0 && end.items[11].status==='full');
  await shot('short-keyboard',560);
  await key('Enter');await at(middle);assert.deepEqual(await state(),draft);
  pass('1120x560 single row scrolls to keyboard focus without changing the active file before Enter');
  // Visit all three duplicate groups, including titles outside the nine tall viewport samples.
  await resize(740);
  report.duplicates=[];
  for(const [index,hint] of Object.entries(hints)){
    const p=files[index];await open(p);await settle();
    const m=await page.evaluate(measure),item=m.items[index];
    report.duplicates.push({viewport:m.viewport,panel:m.panel,bar:m.bar,item});
    assert.equal(item.active,true);
    if(!legacy)check(item.hint===hint && item.distinct,`active title or directory clipped: ${p}`);
    if(index==='5'||index==='15')await shot(`inventory-${index}`);
  }
  await resize(1560,1.25);
  const other=report.measurements[0].theme==='dark'?'light':'dark';await theme(other);
  await sample('zoom125','middle',middle,1560,1.25);
  await resize(1560);await sample('alternate','middle',middle,1560,1);
  await theme(report.measurements[0].theme);
  async function sample(size,pos,p,width,dpr,height=880){
    await open(p);await settle();
    const m=await page.evaluate(measure);m.id=`${size}-${pos}`;report.measurements.push(m);
    await shot(m.id);save();
    console.log(m.id,m.theme,'panel',m.panel,'bar',m.bar,'rows',m.rows,JSON.stringify(m.counts));
    assert.deepEqual(m.viewport,[Math.round(width/dpr),Math.round(height/dpr),dpr]);
    assert.deepEqual(m.items.map(x=>x.path),files);
    assert.deepEqual(m.items.map(x=>x.name),files.map(p=>path.basename(p)));
    assert.deepEqual(m.items.filter(x=>x.dirty).map(x=>x.path),[middle]);
    assert.deepEqual(m.items.filter(x=>x.pinned).map(x=>x.path),[first]);
    assert.ok(size==='narrow'?m.panel>=400 && m.panel<540:m.panel>=540);
    const single=legacy || size==='short';
    check(m.rows===(single?1:2) && m.extent[single?0:1]>0 && m.extent[single?1:0]<=1 && ['scroll','auto'].includes(m.overflow[single?0:1]),m.id+' wrong scroll axis or rows');
    check(m.items.find(x=>x.active)?.status==='full',m.id+' active title not fully visible');
    if(legacy)return;
    check(m.items.every((x,i)=>x.hint===(hints[i]||'')),m.id+' incorrect directory hints');
    for(const [i,item] of m.items.entries()){
      if(hints[i] && item.inView)check(item.distinct,`${m.id} clipped title or directory: ${item.path}`);
    }
  }
  if(compare){
    const old=JSON.parse(fs.readFileSync(compare,'utf8'));
    assert.equal(old.mode,'baseline');assert.equal(old.ok,true);assert.equal(old.browser,report.browser);
    assert.deepEqual(old.files,files);assert.deepEqual(old.content,report.content);
    report.comparison=report.measurements.map((m,i)=>{
      const a=old.measurements[i];assert.deepEqual([a.id,a.viewport,a.panel,a.theme],[m.id,m.viewport,m.panel,m.theme]);
      return {id:m.id,panel:m.panel,barBefore:a.bar,barAfter:m.bar,before:a.counts.full,after:m.counts.full,delta:m.counts.full-a.counts.full};
    });
    for(const size of ['wide','medium','narrow'])check(report.comparison.filter(x=>x.id.startsWith(size)).reduce((n,x)=>n+x.delta,0)>0,size+' no aggregate gain in fully visible titles');
  }
  save();
  await open(middle);assert.deepEqual(await state(),draft);
  pass('draft, model, focus and selection after resizing, theme and switching');
  if(!legacy){
    const toggle=loc('#btnOpenTabs'),search=loc('#openTabsSearch'),menu=loc('#openTabsMenu');
    const options=loc('#openTabsList .editor-tabs-option[data-path]');
    const paths=()=>options.evaluateAll(els=>els.map(e=>e.dataset.path));
    async function selected(p){
      const row=loc('#openTabsList [aria-selected="true"]');
      assert.ok(await focused(search));assert.equal(await row.getAttribute('data-path'),p);
      assert.equal(await search.getAttribute('aria-activedescendant'),await row.getAttribute('id'));
      assert.ok((await loc('#openTabsPath').textContent()).replaceAll('\\','/').endsWith(p));
      assert.ok(await row.evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return a.top>=b.top-1 && a.bottom<=b.bottom+1;}));
    }
    assert.equal(await loc('#openTabsCount').innerText(),'24');
    await toggle.focus();await key('ArrowDown');await search.waitFor();await selected(middle);
    await shot('list-all',680);assert.deepEqual(await paths(),files);
    assert.equal(await loc('#openTabsList [aria-current="page"]').getAttribute('data-path'),middle);
    assert.equal(await options.nth(11).locator('.editor-tabs-status').innerText(),'未保存');
    assert.equal(await options.first().locator('.tab-pin').count(),1);
    await key('End');await selected(last);await key('ArrowDown');await selected(first);await key('ArrowUp');await selected(last);
    await key('Home');await selected(first);await key('Escape');await menu.waitFor({state:'hidden'});assert.ok(await focused(toggle));await at(middle);
    await toggle.click();await search.fill('Order.zan');assert.deepEqual(await paths(),[files[3],middle,files[19]]);
    await selected(middle);await shot('list-orders',680);
    await search.fill('no-such-file');assert.deepEqual(await paths(),[]);await key('Enter');assert.ok(await focused(search));await at(middle);
    await search.fill('WEST/core/Ord');assert.deepEqual(await paths(),[files[19]]);await selected(files[19]);
    assert.equal(await options.locator('.editor-tab-dir').textContent(),'west/core');await shot('list-path',680);
    await key('Enter');await at(files[19]);assert.ok((await state()).focus);assert.ok(await menu.isHidden());
    await resize(740);await toggle.click();await search.fill('east/core');await shot('list-narrow',680);
    assert.deepEqual(await paths(),[files[8],middle]);await options.last().click();await at(middle);assert.deepEqual(await state(),draft);
    await resize(1120,1,560);await toggle.click();await key('End');await selected(last);await shot('list-short',560);
    assert.ok(await menu.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    await key('Escape');assert.ok(await focused(toggle));await at(middle);
    pass('list count, status, path search, duplicate hints, keyboard, escape and click focus');
  }
  await resize(1120);await open(middle);await tab(middle).focus();
  await key('ArrowLeft');assert.ok(await focused(tab(files[10])));await at(middle);
  await key('Shift+F10');await loc('#tabMenu').waitFor();await key('Escape');assert.ok(await focused(tab(files[10])));
  await key('Enter');await at(files[10]);await tab(files[10]).focus();await key('ArrowRight');await key('Enter');await at(middle);
  assert.deepEqual(await state(),draft);
  await key('Control+w');await loc('#tabCloseDialog').waitFor();assert.ok(await focused(loc('#tabCloseCancel')));
  await key('Escape');await loc('#tabCloseDialog').waitFor({state:'hidden'});assert.deepEqual(await state(),draft);
  await key('Control+z');await page.waitForFunction(p=>!ZanEditor.isFileDirty(p),middle);
  assert.equal((await state()).text,originals[11].toString());
  pass('arrow keys, context menu, Enter, Ctrl+W cancel, focus and Ctrl+Z');
  await open(last);await tab(last).locator('.editor-tab-close').click();await at(files[22]);
  await open(middle);await key('Control+w');await at(files[12]);
  await open(first);await tab(first).locator('.editor-tab-close').click();await at(files[1]);
  assert.deepEqual(await loc('#editorTabsBar .editor-tab').evaluateAll(els=>els.map(el=>el.dataset.path)),files.filter(p=>![first,middle,last].includes(p)));
  if(!legacy)assert.equal(await loc('#openTabsCount').innerText(),'21');
  pass('last, middle and pinned first close with expected successors');
}

async function run(){
  let url;
  for(let i=0;i<100 && !url;i++){
    await new Promise(resolve=>setTimeout(resolve,150));
    url=read('out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1];
  }
  assert.ok(url,'missing isolated desktop server');
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    report.browser=browser.version();
    const page=await browser.newPage({viewport:{width:1560,height:880},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>report.errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
    await page.goto(url,{waitUntil:'domcontentloaded'});
    try{await exercise(page);}
    catch(e){
      await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
      report.failureState=await page.evaluate(()=>({active:window.ZanEditor?.getActivePath(),focused:document.activeElement?.outerHTML.slice(0,170),tab:document.querySelector('.editor-tab.active')?.outerHTML,theme:document.documentElement.dataset.theme})).catch(()=>null);
      throw e;
    }
  }finally{
    await browser.close();
    report.diskChanged=files.filter((p,i)=>!read(p).equals(originals[i]));
    check(!report.diskChanged.length,'disk content changed');
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.issues,[]);
  report.ok=true;pass('24 disk byte comparisons and no page errors');
}
run().catch(error=>{report.ok=false;report.failure=error.stack.replace(/http:\/\/127\.0\.0\.1:\d+\/\w+\//g,'[local]/');console.error(report.failure);process.exitCode=1;}).finally(save);
