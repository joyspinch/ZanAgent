// pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario lsp-stall [-UseWebSource]
// Chromium keyboard against the isolated desktop service. WM_NULL samples the host separately.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const [mode,root,output,scenario,assets]=process.argv.slice(2);
const file=p=>path.join(root,p), read=p=>fs.readFileSync(file(p));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const save=(p,value)=>fs.writeFileSync(path.join(output,p),JSON.stringify(value,null,2)+'\n');
const load=p=>JSON.parse(fs.readFileSync(path.join(output,p),'utf8'));
const marker=name=>'bin/symbol-'+name;
const exists=name=>fs.existsSync(file(marker(name)));
const stamp=name=>JSON.parse(read(marker(name+'.json')));
assert.ok(['01-A','02-B','03-B','04-A'].includes(scenario));
assert.equal(path.basename(output),scenario);
assert.ok(['packaged','source'].includes(assets));
assert.match(path.basename(path.dirname(output)),new RegExp(`^semantic-parity-${assets}-[a-f0-9]{32}$`));
assert.match(path.basename(root),/^zan-semantic-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(require('node:os').tmpdir()));
assert.equal(read('.test/owner').toString(),path.basename(root).slice(-32));

const held=scenario.endsWith('B'), interval=3000;
const sdk=path.resolve(__dirname,'../bin/sdk');
const scripts=['editor.js','zan-bridge.js','zan-documents.js'];
const host={assets,exe:hash(read('bin/ZanAgent.exe')),pack:hash(read('bin/web_assets.bin')),
  loader:hash(read('bin/WebView2Loader.dll')),sdk:fs.readFileSync(path.join(sdk,'VERSION'),'utf8').trim(),
  lsp:hash(fs.readFileSync(path.join(sdk,'toolchain/zan-lsp.exe')))};
for (const name of ['editor.semantic-parity.ps1','editor.lsp-stall.cjs','editor.lsp-tap.cs','WindowSampler.cs'])
  host[name]=hash(fs.readFileSync(path.join(__dirname,name)));
const [a,b,c]=['src/App.zan','src/Beta.zan','src/Gamma.zan'];
const original={
  [a]:'class StallAnchor\n{\n    public static void Main() {}\n}\n',
  [b]:'class Beta\n{\n    public int Stock;\n}\n',
  [c]:'class Gamma\n{\n    public int Weight;\n}\n'
};
const project='name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n';
const append=(text,suffix)=>text.replace('\n',suffix+'\n');
const committed={...original,[a]:append(original[a],'Edit')};
const disk=()=>Object.fromEntries([a,b,c,'zan.proj'].map(p=>[p,hash(read(p))]));
const expected=texts=>Object.fromEntries(Object.entries({...texts,'zan.proj':project}).map(([p,s])=>[p,hash(s)]));
if (mode==='--prepare') {
  assert.ok(read('bin/ZanAgent.exe').includes(read('bin/web_assets.bin')),'EXE and pack mismatch');
  for (const [p,s] of Object.entries({...original,'zan.proj':project})) fs.writeFileSync(file(p),s,{flag:'wx'});
  save('inputs.json',{host,disk:disk()});
  return;
}
assert.deepEqual(load('inputs.json'),{host,disk:expected(original)});
if (mode==='--verify') {
  const after={disk:disk(),frames:0,saves:[],matches:[]};
  try {
    const wires=fs.readdirSync(file('bin')).filter(n=>n.endsWith('.wire'));
    assert.equal(wires.length,1,'Expected one continuous src language server');
    const wire=read('bin/'+wires[0]), id=stamp('ready').id;
    let version=0;
    for (let i=0;i<wire.length;) {
      const end=wire.indexOf('\r\n\r\n',i);
      assert.ok(end>=i,'Truncated LSP header');
      const n=Number(/Content-Length:\s*(\d+)/i.exec(wire.toString('ascii',i,end))?.[1]);
      i=end+4;
      assert.ok(n>0 && i+n<=wire.length,'Truncated LSP frame');
      const frame=JSON.parse(wire.toString('utf8',i,i+n));
      i+=n;after.frames++;
      const uri=frame.params?.textDocument?.uri;
      const doc=[a,b,c].find(p=>uri?.toLowerCase().endsWith('/'+p.toLowerCase()));
      if (frame.id===id) after.matches.push({id,method:frame.method,doc});
      if (doc===a && ['textDocument/didOpen','textDocument/didChange'].includes(frame.method))
        version=frame.params.textDocument.version;
      if (frame.method==='textDocument/didSave') after.saves.push({doc,version});
    }
    assert.deepEqual(after.matches,[{id,method:'textDocument/documentSymbol',doc:a}]);
    // LspClient.Saved checks the live version, not the version at Ctrl+S.
    const {events,writes}=load('report.json'), base=writes[0].baseVersion;
    const sent=events.findIndex(e=>e.kind==='fetch-save');
    assert.ok(sent>=0 && base>0);
    after.versionAtSend=events.slice(0,sent).findLast(e=>e.kind==='version' && e.ok)?.version;
    assert.ok(after.versionAtSend>=base);
    assert.deepEqual(after.saves,after.versionAtSend===base?[{doc:a,version:base}]:[]);
    assert.deepEqual(after.disk,expected(committed),'Wrong bytes after host exit');
    assert.deepEqual(fs.readdirSync(file('src')).sort(),['App.zan','Beta.zan','Gamma.zan']);
    after.pass=true;
  } finally { save('exit.json',after); }
  return;
}
assert.equal(mode,'--desktop');
const report={scenario,held,interval,scripts:{},steps:[],writes:[],reads:[],failures:[]};
function check(ok,reason) { if (!ok) report.failures.push(reason); }
async function until(test,timeout,reason) {
  const end=performance.now()+timeout;
  do {
    const result=test();
    if (result) return result;
    await sleep(10);
  } while (performance.now()<end);
  throw Error(reason);
}

// Pass through the original promises. The bridge can accept a save well before fetch runs.
function observeEditor(a) {
  const ed=monaco.editor.getEditors()[0], events=[], ticks=[];
  const log=(kind,data={})=>events.push({at:Date.now(),kind,...data});
  const editorPath=()=>ZanEditor.getActivePath();
  let last=performance.now();
  const timer=setInterval(()=>{const t=performance.now();ticks.push([Date.now(),t-last]);last=t;},16);
  window.addEventListener('keydown',e=>{
    if (e.ctrlKey && e.code==='KeyS') log('ctrl+s',{path:editorPath(),trusted:e.isTrusted});
  },true);
  window.addEventListener('zan-delivery-saved',e=>log('accepted',{path:e.detail}));
  ed.onDidChangeModel(()=>log('model',{path:editorPath()}));
  ed.onDidChangeModelContent(e=>log(e.isUndoing?'undo':'input',{path:editorPath(),version:ed.getModel().getVersionId()}));
  const invoke=zan.invoke, fetch=window.fetch;
  window.fetch=function(url,options) {
    if (typeof url==='string' && url.endsWith('/api/rpc') && typeof options?.body==='string') {
      const {method,params}=JSON.parse(options.body);
      if (params?.path===a && (method==='wb_lsp_change' || method==='wb_lsp_save'))
        log(method==='wb_lsp_save'?'fetch-save':'fetch-change',{baseVersion:params.baseVersion});
    }
    return fetch.apply(this,arguments);
  };
  zan.invoke=function(method,p,...rest) {
    const save=method==='wb_lsp_save', symbol=method==='wb_lsp_symbols' && p.path===a;
    if (save || symbol) log(save?'submit':'symbols',{path:p.path,version:p.documentVersion??p.baseVersion});
    const seq=events.length;
    const result=invoke.call(this,method,p,...rest);
    if (save || symbol) result.then(r=>log(save?'receipt':'symbolsReply',{
      seq,ok:r?.ok,stale:r?.staleDocument,anchor:r?.symbols?.some(s=>s.name==='StallAnchor'),latest:r?.symbols?.some(s=>s.name==='StallAnchorEditMore')
    }),()=>log('rejected',{method}));
    if (method==='wb_lsp_change' && p.path===a) result.then(r=>log('version',{ok:r?.ok,version:r?.version}),()=>{});
    return result;
  };
  window.stallProbe={events,ticks,stop:()=>{clearInterval(timer);zan.invoke=invoke;window.fetch=fetch;}};
}

async function exercise(page,url) {
  page.setDefaultTimeout(10000);
  const resources=[],pack=read('bin/web_assets.bin');
  page.on('pageerror',e=>report.failures.push('Page error: '+e.name));
  page.on('response',res=>{
    const name=path.basename(new URL(res.url()).pathname);
    if (res.request().resourceType()!=='script' || !scripts.includes(name)) return;
    resources.push(res.body().then(bytes=>{
      report.scripts[name]=hash(bytes);
      check(assets==='source'?bytes.equals(fs.readFileSync(path.resolve(__dirname,'../web',name))):
        pack.includes(bytes.map(b=>b^165)),`Wrong resource ${name}`);
    }).catch(()=>report.failures.push('Unreadable script '+name)));
  });
  page.on('request',req=>{
    if (req.method()!=='POST' || !req.url().endsWith('/api/rpc')) return;
    const {method,params:p}=req.postDataJSON();
    if (method==='wb_read_file' && p.path===c && p.withDigest) report.reads.push(Date.now());
    if (method!=='wb_lsp_save' && !(method==='wb_lsp_save_batch' && p.op==='save') &&
        !(method==='wb_write_file' && [a,b,c].includes(p.path))) return;
    const row={sent:Date.now(),released:exists('released.json'),method,path:p.path,
      baseVersion:p.baseVersion,content:hash(p.content??''),expected:p.expectedRaw?.toLowerCase()};
    report.writes.push(row);
    req.response().then(async res=>{
      row.headers=Date.now();
      const r=await res.json();
      Object.assign(row,{reply:Date.now(),ok:r.ok,conflict:!!r.conflict,digest:r.rawDigest?.toLowerCase(),
        afterRelease:exists('released.json')});
    }).catch(()=>{row.failed=true;});
  });
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(p=>window.ZanEditor?.getActivePath()===p,a);
  await page.locator('#btnModeEditor').click();
  await page.locator('#lspStatusBadge.lsp-ready').waitFor({state:'attached',timeout:45000});
  const {info,status}=await page.evaluate(async()=>({info:await zan.invoke('wb_workspace_info',{}),
    status:await zan.invoke('wb_lsp_status',{})}));
  for (const [got,want] of [[info.rootPath,root],[info.sdkRoot,sdk],[info.lspPath,file('bin/LspTap.exe')]])
    assert.equal(fs.realpathSync(got).toLowerCase(),fs.realpathSync(want).toLowerCase());
  assert.ok(status.running && status.warmed);
  await Promise.all(resources);
  for (const name of scripts) assert.ok(report.scripts[name],name);
  const key=k=>page.keyboard.press(k);
  const tab=p=>page.locator(`#editorTabsBar .editor-tab[data-path="${p}"] .editor-tab-name`);
  const tree=p=>page.locator(`#projectFilesList [data-path="${p.toLowerCase()}"] > .file-tree-row`);
  const models={}, wanted={...original};
  async function inspect(stage,p,saved=original) {
    const view=await page.evaluate(({models,wanted,saved})=>{
      const ed=monaco.editor.getEditors()[0], active=ZanEditor.getActivePath(), m=ed.getModel();
      const wrong=[];
      for (const [path,id] of Object.entries({...models,[active]:models[active]??m.id})) {
        const model=monaco.editor.getModels().find(x=>x.id===id);
        if (!model || model.getValue()!==wanted[path] ||
            (saved && ZanEditor.isFileDirty(path)!==(wanted[path]!==saved[path]))) wrong.push(path);
      }
      return {at:Date.now(),active,id:m.id,wrong,focus:ed.hasTextFocus() && ed.getDomNode().contains(document.activeElement),
        column:ed.getPosition().column,selection:m.getValueInRange(ed.getSelection()).length};
    },{models,wanted,saved});
    report.steps.push({stage,...view});
    assert.equal(view.active,p,stage+' active');
    assert.ok(view.focus,stage+' focus');
    assert.deepEqual(view.wrong,[],stage+' text or dirty');
    models[p]??=view.id;
    assert.equal(view.id,models[p],stage+' model');
    return view;
  }
  async function select(p,first=false) {
    const start=Date.now();
    await (first?tree(p):tab(p)).click();
    await page.waitForFunction(p=>ZanEditor.getActivePath()===p,p);
    return start;
  }
  async function type(p,suffix) {
    await key('Control+Home');await key('End');
    const start=Date.now();
    await page.keyboard.type(suffix,{delay:20});
    await key('Escape');
    wanted[p]=append(wanted[p],suffix);
    return start;
  }
  await page.locator('#tabNavFiles').click();
  await page.locator('#fileTreeSearch').fill('Gamma.zan');
  await tree(c).waitFor();
  await page.evaluate(p=>ZanEditor.openFile(p),b);
  await inspect('warm-b',b);
  assert.equal(await tab(c).count(),0);
  await page.evaluate(()=>zan.invoke('wb_lsp_status',{}));
  assert.deepEqual(disk(),expected(original));
  await page.evaluate(observeEditor,a);
  fs.writeFileSync(file(marker('arm')),scenario,{flag:'wx'});
  await select(a);
  await until(()=>exists('ready.json'),8000,'No App documentSymbol response captured');
  const ready=report.ready=stamp('ready');
  const end=ready.at+interval;
  // This timer never awaits the page or an RPC. The tap also releases on its own if Node stalls.
  const release=setTimeout(()=>{
    try { report.beforeRelease=disk(); } catch { report.failures.push('Disk unreadable at release'); }
    report.releaseRequested=Date.now();
    fs.writeFileSync(file(marker('release')),'go',{flag:'wx'});
    save('interval.json',report);
  },Math.max(0,end-Date.now()+20));
  try {
    await inspect('anchor',a);
    report.typeA=await type(a,'Edit');
    await key('Shift+ArrowLeft');
    const selection=await inspect('edit-a',a);
    assert.equal(selection.selection,1);
    report.switchB=await select(b);
    await inspect('switch-b',b);
    report.typeB=await type(b,'Draft');
    await inspect('edit-b',b);
    report.openC=await select(c,true);
    await inspect('first-c',c);
    report.typeC=await type(c,'Draft');
    await inspect('edit-c',c);
    await key('Control+z');wanted[c]=original[c];
    await inspect('undo-c',c);
    await type(c,'Draft');
    report.switchA=await select(a);
    const back=await inspect('return-a',a);
    assert.equal(back.selection,1);assert.equal(back.column,selection.column);
    assert.deepEqual(disk(),expected(original));
    await key('ArrowRight');
    await key('Control+s');
    // Keep the workload independent of whether save is queued. A bounded
    // gap gives the normal arm time to report the clean disk checkpoint.
    await sleep(Math.max(0,end-950-Date.now()));
    report.afterShortcut={at:Date.now(),disk:disk(),clean:await page.evaluate(p=>!ZanEditor.isFileDirty(p),a)};
    check(report.afterShortcut.clean && report.afterShortcut.disk[a]===hash(committed[a]),'No clean saved snapshot before continuing');
    report.more=await type(a,'More');
    const draft=await inspect('continued-input',a,committed);
    check(draft.at<end,'Interaction did not complete inside the observation window');
    await until(()=>exists('released.json') && exists('release'),5500,'No tap release');
    report.released=stamp('released');
    await until(()=>report.writes[0]?.reply,10000,'No save HTTP receipt');
    await page.waitForFunction(()=>stallProbe.events.some(e=>e.kind==='accepted'));
    await inspect('after-save',a,committed);
    assert.deepEqual(disk(),expected(committed));
    await page.waitForFunction(({a,text})=>ZanRelations.sourceOf(a)===text &&
      stallProbe.events.some(e=>e.kind==='symbolsReply' && e.ok && e.latest),{a,text:wanted[a]});
    await inspect('current-symbols',a,committed);
    await page.screenshot({path:path.join(output,'draft.png')});
    await key('Control+z');wanted[a]=committed[a];
    await inspect('undo-to-saved',a,committed);
    for (const p of [b,c]) {
      await select(p);await inspect('return-draft',p,committed);
      await key('Control+z');wanted[p]=original[p];
      await inspect('undo-other',p,committed);
    }
    await select(a);await inspect('final',a,committed);
    assert.ok(await page.evaluate(()=>!ZanEditor.hasPendingEdits()));
    assert.deepEqual(disk(),expected(committed));
  } finally {
    // Also finish the observation interval on a functional assertion failure.
    await sleep(Math.max(0,end-Date.now()+45));
    clearTimeout(release);
    if (!exists('release')) fs.writeFileSync(file(marker('release')),'cleanup');
    if (exists('released.json')) report.released=stamp('released');
    const samples=await page.evaluate(()=>{stallProbe.stop();return {events:stallProbe.events,ticks:stallProbe.ticks};});
    report.events=samples.events;
    const ticks=samples.ticks.filter(([at,gap])=>at>=ready.at && at-gap<=end);
    report.page={samples:ticks.length,maxGapMs:Math.max(0,...ticks.map(t=>t[1]))};
    validate();
  }
}

function validate() {
  const {ready,released,writes,events}=report, limit=ready.at+interval;
  const times=kind=>events.filter(e=>e.kind===kind);
  const [ctrl]=times('ctrl+s'),[submit]=times('submit'),[receipt]=times('receipt'),[accepted]=times('accepted');
  const [write]=writes;
  check(released?.id===ready.id && !released.fallback && (held?
    released.at>=limit && released.at<limit+1000:released.at-ready.at<200),'Wrong tap interval or watchdog release');
  const query=times('symbols')[0], reply=times('symbolsReply').find(r=>r.seq===events.indexOf(query)+1);
  // WorkbenchRouter.CheckReply rejects a captured symbol list once a newer version is acknowledged.
  const changed=times('version').some(e=>e.ok && e.version>query?.version && e.at<released?.at);
  check(query?.version>0 && reply && (changed?reply.stale && !reply.ok:reply.anchor && reply.ok) &&
    (!held || reply.at>=released?.at),'Missing or misbound symbol reply');
  check(report.page.samples>=10 && report.page.maxGapMs<200,'Page heartbeat insufficient or stalled');
  const firstC=report.steps.find(s=>s.stage==='first-c')?.at;
  check(firstC<limit && report.reads.some(at=>at>=report.openC && at<=firstC && at>=ready.at),
    'No digest read between Gamma tree click and first activation');
  check(times('ctrl+s').length===1 && ctrl?.trusted && ctrl.path===a && ctrl.at<limit,'Ctrl+S not observed in time');
  check(times('submit').length===1 && submit?.path===a && submit.at>=ctrl?.at && submit.at<limit,'Save not submitted in time');
  check(writes.length===1 && write?.method==='wb_lsp_save' && write.path===a &&
    write.content===hash(committed[a]) && write.expected===hash(original[a]),'Wrong or repeated save');
  check(times('fetch-save').length===1 && times('fetch-save')[0].at<limit &&
    write?.sent<limit && (!held || !write.released),'Save HTTP dispatch blocked');
  check(write?.ok && !write.conflict && write.digest===hash(committed[a]) &&
    write.reply<limit && (!held || !write.afterRelease),'Save HTTP receipt failed or blocked');
  check(times('receipt').length===1 && receipt?.ok && receipt.at<limit &&
    times('accepted').length===1 && accepted?.path===a && accepted.at<limit,'Editor save acknowledgement blocked');
  check(report.beforeRelease?.[a]===hash(committed[a]),'Disk commit blocked before release');
}

async function main() {
  const url=await until(()=>fs.existsSync(file('out.log')) &&
    read('out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}\/index\.html)/)?.[1],
    25000,'No isolated desktop URL');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
    try { await exercise(page,url); }
    finally {
      if (report.failures.length || !report.steps.some(s=>s.stage==='final'))
        await page.screenshot({path:path.join(output,'failure.png'),timeout:3000}).catch(()=>{});
    }
  } finally { await browser.close(); }
}
main().catch(e=>report.failures.push(String(e.stack).replace(/https?:\/\/\S+/g,'[local]'))).finally(()=>{
  save('report.json',report);
  console.log(scenario,report.failures.length?'FAIL':'PASS',report.failures);
  if (report.failures.length) process.exitCode=1;
});
