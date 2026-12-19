// ./tests/editor.project.ps1 -NamespaceReturn [-Executable <frozen bin/ZanAgent.exe>]
// Chromium against the real isolated desktop host. No provider or LSP mocks.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');
const [mode, root, output, assets] = process.argv.slice(2);
const sdk = path.resolve('bin/sdk'), compiler = path.join(sdk,'toolchain/zanc.exe');
const file = name => path.join(root,name);
const sha = name => createHash('sha256').update(fs.readFileSync(name)).digest('hex');
const save = (name,value) => fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n');
assert.match(path.basename(root),/^zan-project-check-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(require('node:os').tmpdir()));
assert.equal(fs.realpathSync(file('.test/profile')),path.join(fs.realpathSync(root),'.test/profile'));
assert.match(path.basename(output),/^namespace-return-[a-f0-9]{32}$/);
const catalog='src/Catalog.zan', view='src/View.zan', pageFile='src/Page.zan';
const sources={
  'src/App.zan':'class App { public static void Main() {} }\n',
  [catalog]:`namespace Catalog;
public class Item {
    public int Key;
    public int Stock;
    public void Save() {}
}
public class Factory {
    public Item Get() { return new Item(); }
}
`,
  [view]:`namespace Screen;
public class Row {
    public string Key;
    public int Color;
    public void Save() {}
}
`,
  [pageFile]:`using Catalog;
namespace Screen;
class Page {
    public void Show(int n) {}
    public void Show(string s) {}
    public void Run(Factory f) {
        var a=f.Get();
        a.Save();
        Show(a.Key);
    }
}
`
};
const dirtyView=sources[view].replace('class Row','class Item');
function point(name,needle,offset=0) {
  const text=sources[name], index=text.indexOf(needle);
  assert.ok(index>=0 && index===text.lastIndexOf(needle));
  const prefix=text.slice(0,index+offset).split('\n');
  return {path:name,line:prefix.length,column:prefix.at(-1).length+1};
}
const row=point(view,'Row'), saveCall=point(pageFile,'a.Save',2), saveDecl=point(catalog,'Save');
const showInt=point(pageFile,'Show(int'), showString=point(pageFile,'Show(string'), call=point(pageFile,'Show(a.Key)');
const same=(a,b)=>a?.path===b.path && a.line===b.line && a.column===b.column;
function checkDisk() {
  for (const [name,text] of Object.entries(sources)) assert.ok(fs.readFileSync(file(name)).equals(Buffer.from(text)),name+' changed on disk');
}
function prepare() {
  fs.mkdirSync(file('src'));
  fs.writeFileSync(file('zan.proj'),'name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n',{flag:'wx'});
  for (const [name,text] of Object.entries(sources)) fs.writeFileSync(file(name),text,{flag:'wx'});
  const args=['src','--check-only','--auto-stdlib','--pkg-dir',path.join(sdk,'packages'),'--package-project',root];
  const temp=file('.test/tool temp');
  const env={...process.env,TEMP:temp,TMP:temp,ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,ZAN_TOOLCHAIN_DIR:path.dirname(compiler),
    ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),ZAN_PACKAGES_PATH:path.join(sdk,'packages'),ZAN_BUILD_CACHE:'0',ZAN_RUNTIME_CACHE_DIR:temp};
  const data={assets,exe:sha(file('bin/ZanAgent.exe')),web:sha(file('bin/web_assets.bin')),sdk:fs.readFileSync(path.join(sdk,'VERSION'),'utf8').trim(),
    compiler:sha(compiler),lsp:sha(path.join(sdk,'toolchain/zan-lsp.exe')),args,sources,cases:[]};
  // Only these newly created sources are varied, before the host starts. Restore exact input even on error.
  try {
    for (const [name,viewText,replacement,negative] of [
      ['original',sources[view]], ['shadow',dirtyView],
      ['int-members',dirtyView,'int key=a.Key; int stock=a.Stock; Show(key);'],
      ['no-color',dirtyView,'int bad=a.Color;',"[S0108] type 'Catalog.Item' has no member 'Color'"],
      ['not-string',dirtyView,'string bad=a.Key;',"[S0110] cannot assign value of type 'int' to variable 'bad' of type 'string'"]
    ]) {
      fs.writeFileSync(file(view),viewText);
      fs.writeFileSync(file(pageFile),replacement?sources[pageFile].replace('Show(a.Key);',replacement):sources[pageFile]);
      const result=spawnSync(compiler,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:60000});
      if (result.error) throw result.error;
      const log=result.stdout+result.stderr;
      const pass=negative ? result.status===1 && log.split('\n').some(line=>line.includes(`Page.zan:${call.line}:`) && line.includes(negative)) : result.status===0;
      data.cases.push({name,replacement,status:result.status,pass,log});
      console.log(pass?'PASS':'FAIL','zanc',name,result.status,pass?'':log.slice(-1000));
      save('compiler.json',data);
    }
  } finally {
    for (const name of [view,pageFile]) fs.writeFileSync(file(name),sources[name]);
  }
  checkDisk();
  assert.ok(data.cases.every(c=>c.pass),'Compiler controls failed, see compiler.json');
}
if (mode==='--prepare') { prepare(); return; }
assert.equal(mode,'--desktop');
const report={root,assets:JSON.parse(fs.readFileSync(path.join(output,'compiler.json'),'utf8')).assets,
  scripts:{},stages:[],rpc:[],errors:[],failures:[]};
const scripts=['zan-intellisense.js','zan-relations.js','editor.js'];
const check=(ok,what)=>{ if (!ok) report.failures.push(what); };
async function until(test,ms=5000) {
  const limit=Date.now()+ms;
  do { if (await test()) return true; await sleep(60); } while (Date.now()<limit);
  return false;
}
// Observe the actual UI traffic, including acknowledged changes and the version used for each query.
function observe(page) {
  page.on('response',async response=>{
    const req=response.request();
    try {
      const script=path.basename(new URL(response.url()).pathname);
      if (req.resourceType()==='script' && scripts.includes(script)) {
        report.scripts[script]=createHash('sha256').update(await response.body()).digest('hex');
        return;
      }
      if (!response.url().endsWith('/api/rpc') || req.method()!=='POST') return;
      const {method,params}=req.postDataJSON();
      if (!/^wb_lsp_(open|change|complete|definition|references)$/.test(method)) return;
      const p=typeof params==='string'?JSON.parse(params):params;
      const item={method,path:p.path,documentVersion:p.documentVersion,includeDeclaration:p.includeDeclaration};
      if (p.line!==undefined) Object.assign(item,{line:p.line+1,column:p.character+1});
      if (method.endsWith('_change') || method.endsWith('_open')) Object.assign(item,{content:p.content,range:p.range,baseVersion:p.baseVersion});
      report.rpc.push(item);
      const r=await response.json();
      fs.appendFileSync(path.join(output,'rpc.jsonl'),JSON.stringify({method,params:p,response:r})+'\n');
      Object.assign(item,{version:r.version,error:r.error,stale:r.staleDocument,labels:r.items?.map(i=>i.label),
        locations:r.locations?.map(l=>({path:l.path||l.fullPath,line:l.range.start.line+1,column:l.range.start.character+1})),ok:r.ok});
    } catch(e) { report.errors.push(String(e)); }
  });
}
async function localIndex(page) {
  return page.evaluate(({saveCall,call})=>{
    const model=monaco.editor.getEditors()[0].getModel();
    const pos=new monaco.Position(saveCall.line,saveCall.column);
    const site=s=>s && ({path:s.path,line:s.line,column:s.column,signature:s.signature,owner:s.owner,name:s.name});
    const suggestions=ZanIntelliSense.provideCompletions(monaco,model,pos,[]).suggestions;
    return {labels:suggestions.map(s=>s.label.label||s.label),keyDetail:suggestions.find(s=>(s.label.label||s.label)==='Key')?.detail,
      save:site(ZanRelations.at(saveCall)?.symbol),call:site(ZanRelations.at(call)?.symbol),
      overloads:ZanRelations.list(call.path).filter(r=>r.symbol.name==='Show').map(r=>({declaration:site(r.symbol),uses:r.incoming.map(e=>site(e.site))}))};
  },{saveCall,call});
}
async function exercise(page,url) {
  observe(page);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor.getEditors()[0]?.getModel());
  await page.locator('#btnModeEditor').click();
  await page.locator('#lspStatusBadge.lsp-ready').waitFor({state:'attached',timeout:45000});
  for (const script of scripts) {
    assert.ok(report.scripts[script],`Missing script response: ${script}`);
    if (report.assets==='source') assert.equal(report.scripts[script],sha(path.join('web',script)),`Unexpected source: ${script}`);
  }
  report.host=await page.evaluate(async()=>{
    const {rootPath,sdkRoot,zancPath,lspPath}=await zan.invoke('wb_workspace_info',{});
    const {warmed,running,workspaceRoot,incrementalSync}=await zan.invoke('wb_lsp_status',{});
    return {rootPath,sdkRoot,zancPath,lspPath,warmed,running,workspaceRoot,incrementalSync};
  });
  const h=report.host;
  assert.ok(h.running && h.warmed);
  for (const [actual,expected] of [[h.rootPath,root],[h.workspaceRoot,root],[h.sdkRoot,sdk],[h.zancPath,compiler],[h.lspPath,path.join(sdk,'toolchain/zan-lsp.exe')]]) {
    assert.equal(fs.realpathSync(actual).toLowerCase(),fs.realpathSync(expected).toLowerCase());
  }
  const key=k=>page.keyboard.press(k);
  const shot=name=>page.screenshot({path:path.join(output,name+'.png')});
  const active=p=>page.waitForFunction(p=>ZanEditor.getActivePath()===p,p);
  const tab=async p=>{await page.locator(`#editorTabsBar .editor-tab[data-path="${p}"]`).click();await active(p);};
  const place=async (point,offset=1)=>page.evaluate(({line,column,path})=>{
    const ed=monaco.editor.getEditors()[0];
    if (ZanEditor.getActivePath()!==path) throw Error('Unexpected tab before keyboard action');
    ed.setPosition({lineNumber:line,column});ed.revealLineInCenterIfOutsideViewport(line);ed.focus();
  },{...point,column:point.column+offset});
  const ids={};
  for (const p of [catalog,view,pageFile]) {
    await page.evaluate(p=>ZanEditor.openFile(p),p);await active(p);
    const model=await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];return {id:ed.getModel().id,text:ed.getValue()};});
    assert.equal(model.text,sources[p]);ids[p]=model.id;
  }
  for (const phase of ['before','dirty','undo']) {
    const stage={phase,start:report.rpc.length}; report.stages.push(stage);
    const dirty=phase==='dirty', text=dirty?dirtyView:sources[view];
    if (phase!=='before') {
      await tab(view);
      await page.evaluate(({line,column})=>{
        const ed=monaco.editor.getEditors()[0];ed.focus();ed.pushUndoStop();
        ed.setSelection(new monaco.Range(line,column,line,column+3));
      },row);
      if (dirty) await page.keyboard.insertText('Item'); else await key('Control+z');
      await page.waitForFunction(({text,view,dirty})=>monaco.editor.getEditors()[0].getValue()===text && ZanEditor.isFileDirty(view)===dirty,{text,view,dirty});
      await page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
      await shot(phase+'-view');
    }
    const start=phase==='before'?0:stage.start;
    const synced=()=>report.rpc.slice(start).find(r=>r.ok && r.version>0 && r.path===view &&
      (r.content===text || (r.range && r.content===(dirty?'Item':'Row'))));
    assert.ok(await until(synced,12000),`View.zan LSP acknowledgement missing: ${phase}`);
    stage.viewVersion=synced().version;
    await page.waitForFunction(expected=>Object.entries(expected).every(([p,t])=>ZanRelations.sourceOf(p)===t),{[view]:text,[pageFile]:sources[pageFile],[catalog]:sources[catalog]});
    if (phase!=='before') await tab(pageFile);
    checkDisk();
    const expect=(ok,label)=>check(ok,phase+' '+label);
    let actionStart=report.rpc.length;
    const response=(method,pt,offset=0)=>report.rpc.slice(actionStart).find(r=>r.method==='wb_lsp_'+method && r.path===pt.path && r.line===pt.line && r.column===pt.column+offset && r.ok!==undefined);
    await place(saveCall,0);
    await key('Control+Space');
    await until(()=>response('complete',saveCall));
    stage.native={completion:response('complete',saveCall)};
    // Read only rendered member names. Icons and the focused row's type occupy separate spans.
    // A clipped/virtualized list cannot prove the absence of Color, so flag incomplete sampling separately.
    const completion=()=>page.evaluate(()=>{
      const widget=document.querySelector('.suggest-widget.visible'),list=widget?.querySelector('.monaco-list');
      if (!list) return {labels:[],full:false};
      const bounds=list.getBoundingClientRect(),height=list.querySelector('.monaco-list-rows')?.offsetHeight;
      const visible=el=>{
        const r=el?.getBoundingClientRect();
        return r?.width>0 && r.height>0 && getComputedStyle(el).visibility==='visible' &&
          r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1 && r.left>=bounds.left-1 && r.right<=bounds.right+1;
      };
      const rendered=[...list.querySelectorAll('.monaco-list-row')];
      const rows=rendered.map(row=>{
        const label=row.querySelector('.label-name'), detail=row.querySelector('.details-label');
        return {label:visible(label)?label.innerText.trim():null,detail:visible(detail)?detail.innerText.trim():null,
          focused:row.classList.contains('focused'),size:Number(row.getAttribute('aria-setsize'))};
      });
      return {rows,labels:rows.map(r=>r.label),height,viewport:list.clientHeight,
        full:height>0 && height<=list.clientHeight && rows.length>0 && rows.every(r=>r.label && (!r.size || r.size===rows.length))};
    });
    await until(async()=> (await completion()).full,2500);
    await sleep(300); // allow Monaco's second paint after the native reply
    stage.completion=await completion();await shot(phase+'-completion');
    const {full,labels,rows}=stage.completion;
    if (!full) report.errors.push(phase+' incomplete Monaco list measurement');
    else {
      expect(labels.includes('Stock') && !labels.includes('Color'),'Ctrl+Space Stock without Color');
      const keyRow=rows.find(r=>r.label==='Key');
      if (keyRow?.focused && keyRow.detail) expect(/^int\b/.test(keyRow.detail),'Ctrl+Space Key type');
    }
    actionStart=report.rpc.length;
    await key('Escape');await place(saveCall);await key('F12');
    await until(()=>page.evaluate(p=>ZanEditor.getActivePath()!==p || !!document.querySelector('.peekview-widget'),pageFile));
    stage.definition=await page.evaluate(()=>{
      const pos=monaco.editor.getEditors()[0].getPosition();
      return {path:ZanEditor.getActivePath(),line:pos.lineNumber,column:pos.column,peek:!!document.querySelector('.peekview-widget')};
    });
    await shot(phase+'-definition');
    stage.native.definition=response('definition',saveCall,1);
    expect(same(stage.definition,saveDecl) && !stage.definition.peek,'F12 Catalog.Item.Save');
    await key('Escape');await tab(pageFile);
    for (const [type,decl,count] of [['int',showInt,1],['string',showString,0]]) {
      await place(decl);actionStart=report.rpc.length;await key('Shift+F12');
      const label=`Page.Show(${type})`;
      const refs=()=>page.evaluate(()=>{
        const target=document.querySelector('#referenceTarget');
        return {target:target.textContent,enabled:!target.disabled,summary:document.querySelector('#referenceSummary').innerText,
          count:document.querySelector('#referenceCount').innerText,
          rows:[...document.querySelectorAll('#editorReferenceResults .search-hit-item')].map(el=>({path:el.dataset.path,line:+el.dataset.line,column:+el.dataset.col,
            code:el.querySelector('code').innerText,match:el.querySelector('mark').innerText,caller:el.querySelector('.ref-caller').innerText}))};
      });
      await until(async()=>{const r=await refs();return r.target.endsWith(label) && r.summary && r.enabled;});
      const r=stage[type]=await refs();await shot(phase+'-'+type);
      stage.native[type]=response('references',decl);
      expect(r.enabled && r.target.endsWith(label) && r.summary.includes(`${count} 处引用`) && r.count===String(count) && r.rows.length===count &&
        (!count || (same(r.rows[0],call) && r.rows[0].match==='Show' && r.rows[0].code.includes('Show(a.Key)'))),'Shift+F12 '+label);
    }
    stage.local=await localIndex(page);
    const local=stage.local;
    expect(local.labels.includes('Stock') && !local.labels.includes('Color'),'local completion');
    expect(same(local.save,saveDecl),'local Save');
    const ints=local.overloads.find(o=>same(o.declaration,showInt)),strings=local.overloads.find(o=>same(o.declaration,showString));
    expect(same(local.call,showInt) && ints?.uses.length===1 && same(ints.uses[0],call) && strings?.uses.length===0,'local overloads');
    const native=stage.native;
    expect(Object.values(native).every(r=>r?.ok && r.documentVersion>0),'real versioned LSP responses');
    expect(native.completion?.labels?.includes('Stock') && !native.completion.labels.includes('Color'),'LSP completion');
    expect(native.definition?.locations?.length===1 && same(native.definition.locations[0],saveDecl),'LSP Save');
    expect(native.int?.includeDeclaration===false && native.string?.includeDeclaration===false &&
      native.int.locations?.length===1 && same(native.int.locations[0],call) && native.string.locations?.length===0,'LSP overloads');
    await page.evaluate(({ids,expected,view,dirty})=>{
      for (const [p,id] of Object.entries(ids)) {
        if (monaco.editor.getModels().find(m=>m.id===id)?.getValue()!==expected[p] || ZanEditor.isFileDirty(p)!==(p===view && dirty)) throw Error('Unexpected model state '+p);
      }
    },{ids,expected:{...sources,[view]:text},view,dirty});
    checkDisk();
    console.log(phase,JSON.stringify({completion:stage.completion,definition:stage.definition,int:stage.int.count,string:stage.string.count,failures:report.failures.filter(f=>f.startsWith(phase))}));
    save('report.json',report);
  }
}
async function main() {
  checkDisk();
  let url;
  assert.ok(await until(()=>url=fs.readFileSync(file('out.log'),'utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1],20000),'Desktop server unavailable');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    try { await exercise(page,url); }
    catch(e) { await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw e; }
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failures,[]);
    console.log('PASS namespace return type before, during unsaved rename and after undo');
  } finally { await browser.close(); }
}
main().catch(e=>{report.failure=e.stack;console.error(e);process.exitCode=1;}).finally(()=>save('report.json',report));
