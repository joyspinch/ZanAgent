// pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario target-switch [-UseWebSource]
// The launcher owns the temporary host, profile and stdio tee. Only fixture data is edited.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {fileURLToPath} = require('node:url');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {setTimeout:sleep} = require('node:timers/promises');
const [mode,root,output,scenario,assets] = process.argv.slice(2);
const file = name=>path.join(root,name);
const read = name=>fs.readFileSync(file(name));
const save = (name,data)=>fs.writeFileSync(path.join(output,name),JSON.stringify(data,null,2)+'\n');
const load = name=>JSON.parse(fs.readFileSync(path.join(output,name),'utf8'));
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
const sdk = path.resolve(__dirname,'../bin/sdk');
const tool = name=>path.join(sdk,'toolchain',name+'.exe');
assert.ok(['--prepare','--desktop','--verify'].includes(mode));
assert.equal(scenario,'target-switch');
assert.ok(['packaged','source'].includes(assets));
assert.match(path.basename(root),/^zan-semantic-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(require('node:os').tmpdir()));
assert.equal(read('.test/owner').toString(),path.basename(root).slice(-32));
assert.equal(path.basename(output),scenario);
assert.match(path.basename(path.dirname(output)),new RegExp(`^semantic-parity-${assets}-[a-f0-9]{32}$`));

// Only the independent file is named App.zan, so the editor opens it first.
// Each target has a legal Main and its own use of an identically named partial.
const src='src/Run.zan', first='tests/App.zan', second='tests/Other.zan';
const project='name = Example\ntype = console\nentry = src/Run.zan\ncapabilities = []\n';
const specs={
  [src]:['Run','Stock','int','1'],
  [first]:['App','Color','string','"x"'],
  [second]:['Other','Weight','bool','true']
};
function source(p,field=specs[p][1]) {
  const [owner,,type,arg]=specs[p];
  return `public partial class Product {
    public int ${field};
    public ${type} Pick(${type} value) { return value; }
}
class ${owner} {
    public static void Main() {
        Product p = new Product();
        p.${field} = 7;
        ${type} result = p.Pick(${arg});
    }
}
`;
}
const original=Object.fromEntries(Object.keys(specs).map(p=>[p,source(p)]));
const finalFiles={...original,[first]:source(first,'Shade'),[src]:source(src,'Units')};
const background={[first]:source(first,'Hue'),[src]:source(src,'Inventory')};
const sdkDraft='using System.IO;\n'+source(first,'Tint').replace('        Product p',
  '        string extension = Path.GetExtension("demo.zan");\n        Product p');
const host={
  exe:hash(read('bin/ZanAgent.exe')),pack:hash(read('bin/web_assets.bin')),loader:hash(read('bin/WebView2Loader.dll')),
  sdk:fs.readFileSync(path.join(sdk,'VERSION'),'utf8').trim(),
  compiler:hash(fs.readFileSync(tool('zanc'))),lsp:hash(fs.readFileSync(tool('zan-lsp'))),
  runner:hash(fs.readFileSync(__filename)),launcher:hash(fs.readFileSync(path.join(__dirname,'editor.semantic-parity.ps1'))),
  observer:hash(fs.readFileSync(path.join(__dirname,'editor.lsp-tap.cs')))
};
function disk(wanted) {
  const digests={};
  for (const [p,text] of Object.entries({'zan.proj':project,...wanted})) {
    const bytes=read(p);
    assert.ok(bytes.equals(Buffer.from(text)),`Unexpected disk bytes: ${p}`);
    digests[p]=hash(bytes);
  }
  for (const dir of ['src','tests']) assert.deepEqual(fs.readdirSync(file(dir)).sort(),
    Object.keys(wanted).filter(p=>p.startsWith(dir+'/')).map(p=>path.basename(p)).sort());
  return digests;
}
function compile(target) {
  const temp=file('.test/temp'),profile=file('.test/profile');
  const result=spawnSync(tool('zanc'),[target,'--check-only','--auto-stdlib','--pkg-dir',path.join(sdk,'packages'),
    '--package-project',root],{cwd:root,encoding:'utf8',windowsHide:true,timeout:60000,
    env:{...process.env,TEMP:temp,TMP:temp,HOME:profile,USERPROFILE:profile,
      APPDATA:file('.test/appdata'),LOCALAPPDATA:file('.test/localdata'),ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,
      ZAN_TOOLCHAIN_DIR:path.dirname(tool('zanc')),ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),
      ZAN_PACKAGES_PATH:path.join(sdk,'packages'),ZAN_BUILD_CACHE:'0',ZAN_RUNTIME_CACHE_DIR:file('.test/rt_cache')}});
  if (result.error) throw result.error;
  const log=result.stdout+result.stderr;
  const pass=result.status===0 && !/\berror:/i.test(log);
  console.log(pass?'PASS':'FAIL','zanc',target,result.status);
  return {target,exit:result.status,pass,log};
}
if (mode==='--prepare') {
  assert.ok(read('bin/ZanAgent.exe').includes(read('bin/web_assets.bin')),'EXE and asset pack differ');
  fs.mkdirSync(file('tests'));
  for (const [p,text] of Object.entries({'zan.proj':project,...original})) fs.writeFileSync(file(p),text,{flag:'wx'});
  const cases=['src',first,second].map(compile);
  // The deliberately broken diagnostic edit is never written to disk.
  try {
    for (const field of ['Tint','Tone']) {
      fs.writeFileSync(file(first),source(first,field));
      cases.push({...compile(first),field});
    }
    fs.writeFileSync(file(first),sdkDraft);
    cases.push({...compile(first),sdkNavigation:true});
    for (const p of [first,src]) fs.writeFileSync(file(p),background[p]);
    for (const target of ['src',first]) cases.push({...compile(target),background:true});
    for (const p of [first,src]) fs.writeFileSync(file(p),finalFiles[p]);
    for (const target of ['src',first]) cases.push({...compile(target),batch:true});
  } finally {
    for (const p of [first,src]) fs.writeFileSync(file(p),original[p]);
  }
  save('compiler.json',{host,assets,cases,original,finalFiles,disk:disk(original)});
  assert.ok(cases.every(c=>c.pass),'Each target must compile independently');
  return;
}
const meta=load('compiler.json');
assert.deepEqual(meta.host,host);
assert.equal(meta.assets,assets);
assert.ok(meta.cases.length===10 && meta.cases.every(c=>c.pass));

// Read complete stdio frames after the host exits. A successful save RPC
// alone does not prove the right process received didSave for that text.
function wireEvidence(desktop) {
  const sessions=[],saves=[],violations=[],bindings=new Map(),seen=new Set();
  const isolated=desktop.initial?.targetIsolation===true;
  const slotUri=p=>`untitled:Single-${p.lspSession}-${p.targetSeq}.zan`;
  const fail=(reason,detail)=>violations.push({reason,...detail});
  // Only successful editor activations establish an identity. Warmup attempts
  // reuse the reservation and must not issue their own didOpen.
  if (isolated) for (const {id,method,params:p,response:r} of desktop.rpc) {
    if (method!=='wb_lsp_open' || !r?.ok || p.path===src) continue;
    const uri=slotUri(p);
    if (![first,second].includes(p.path) || p.active!==true || p.lspSession!==desktop.initial.lspSession ||
        !Number.isInteger(p.targetSeq) || p.targetSeq<=0 || r.lspSession!==p.lspSession ||
        r.targetSeq!==p.targetSeq || r.path!==p.path || !Number.isInteger(r.version) || r.version<=0 ||
        bindings.has(uri)) fail('invalid or duplicate activation',{id,uri});
    bindings.set(uri,{id,path:p.path,version:r.version,digest:hash(p.content)});
  }
  // The native WebView also navigates to the desktop URL. Its initial open
  // is visible on stdio but not in the separate Chromium page's HTTP events.
  // Require an independently reported reservation before Chromium's first
  // request, then verify its exact bytes and full lifetime on the same pipe.
  const firstOpen=desktop.rpc.find(r=>r.method==='wb_lsp_open');
  const prior=desktop.rpc.findLast(r=>r.id<firstOpen?.id && r.method==='wb_lsp_status' &&
    r.response?.warmed && r.response.targetIsolation && r.response.lspSession===desktop.initial?.lspSession);
  const firstAck=desktop.rpc.find(r=>r.method==='wb_lsp_open' && r.response?.ok);
  let startup;
  if (isolated && prior?.response.targetSeq===1 && firstOpen.params.path===first &&
      firstOpen.params.targetSeq===2 && firstAck?.params.targetSeq===2 && firstAck.params.path===first) {
    const uri=slotUri(prior.response);
    if (!bindings.has(uri)) {
      startup={uri,status:prior.id,next:slotUri(firstAck.params),nextVersion:firstAck.response.version};
      bindings.set(uri,{path:first,digest:hash(original[first]),startup:true});
    }
  }
  for (const name of fs.readdirSync(file('bin')).filter(n=>/^[a-f0-9]{32}\.wire$/i.test(n))) {
    const bytes=read('bin/'+name),events=[],docs=new Map();
    const session={name,events};
    sessions.push(session);
    for (let i=0;i<bytes.length;) {
      const end=bytes.indexOf('\r\n\r\n',i);
      assert.ok(end>=0,'Truncated stdio header');
      const length=Number(/Content-Length:\s*(\d+)/i.exec(bytes.toString('ascii',i,end))?.[1]);
      assert.ok(length>0 && end+4+length<=bytes.length,'Invalid stdio frame');
      i=end+4;
      const {method,params}=JSON.parse(bytes.toString('utf8',i,i+length));
      i+=length;
      if (method==='initialize') {
        if (session.init) fail('duplicate initialize',{name});
        const {rootUri,rootPath,workspaceFolders}=params;
        session.init={rootUri,rootPath,workspaceFolders};
      }
      if (!method?.startsWith('textDocument/')) continue;
      const td=params?.textDocument,uri=td?.uri,slot=bindings.get(uri);
      let p=slot?.path;
      if (uri?.startsWith('file://')) p=path.relative(root,fileURLToPath(uri)).replaceAll('\\','/');
      const event={method:method.slice('textDocument/'.length),uri,path:p,version:td?.version};
      events.push(event);
      if (!Object.hasOwn(specs,p) || (isolated && p!==src && !slot)) {
        fail('unbound or wrong document URI',{name,event});
        continue;
      }
      const target=p===src?'src/':'standalone';
      session.target??=target;
      if (target!==session.target) fail('mixed targets',{name,expected:session.target,event});
      if (event.method==='didOpen') {
        event.digest=hash(td.text);
        if (p!==src && [...docs.keys()].some(open=>open!==uri)) fail('missing didClose',{name,event});
        if (slot) {
          event.rpc=slot.id;
          const versionOK=slot.startup ? Number.isInteger(td.version) && td.version>0 &&
            td.version<startup.nextVersion && events.length===1 : slot.version===td.version;
          if (slot.startup) event.status=startup.status;
          if (seen.has(uri) || !versionOK || slot.digest!==event.digest ||
              !td.text.includes(`class ${specs[p][0]} {`)) fail('wrong activation text, version or reuse',{name,event});
          seen.add(uri);
        }
        docs.set(uri,{text:td.text,version:td.version});
        continue;
      }
      const doc=docs.get(uri);
      if (!doc) {
        fail('traffic before open or after close',{name,event});
        continue;
      }
      if (event.method==='didChange') {
        if (!(td.version>doc.version)) fail('non-increasing document version',{name,event});
        for (const edit of params.contentChanges) {
          const before=doc.text;
          const offset=pos=>before.split('\n').slice(0,pos.line).reduce((n,line)=>n+line.length+1,pos.character);
          doc.text=edit.range?before.slice(0,offset(edit.range.start))+edit.text+before.slice(offset(edit.range.end)):edit.text;
        }
        doc.version=td.version;
        event.digest=hash(doc.text);
      }
      if (event.method==='didSave') {
        event.digest=hash(doc.text);
        event.version=doc.version;
        saves.push(event);
      }
      if (event.method==='didClose') docs.delete(uri);
    }
    if (isolated && session.target==='standalone') {
      if (startup && events.some(e=>e.uri===startup.uri)) {
        const next=events.findIndex(e=>e.uri===startup.next);
        if (next<2 || events[next].method!=='didOpen' || events[next-1].method!=='didClose' ||
            events.slice(0,next).some(e=>e.uri!==startup.uri || ['didChange','didSave'].includes(e.method)) ||
            events.slice(next).some(e=>e.uri===startup.uri)) fail('invalid native startup handoff',{name,startup});
      }
      const init=session.init;
      if (init?.rootUri!==null || init.rootPath!==null || !Array.isArray(init.workspaceFolders) ||
          init.workspaceFolders.length) fail('standalone inherited a workspace',{name,init});
      if (docs.size) fail('standalone still open after returning to src',{name,uris:[...docs.keys()]});
    }
  }
  for (const [uri,slot] of bindings) if (!seen.has(uri)) fail('missing didOpen',{uri,slot});
  for (const p of Object.keys(specs)) {
    if (!sessions.some(s=>s.events.some(e=>e.path===p && e.method==='didOpen'))) fail('missing file',{path:p});
  }
  // Ordered per file, independent of the random names of the two tap logs.
  const expected=[
    [first,source(first,'Tint')],[first,source(first,'Tone')],
    ...(isolated?[[src,background[src]]]:[]),
    [first,finalFiles[first]],[src,finalFiles[src]]
  ].map(([path,text])=>({path,digest:hash(text)}));
  for (const p of Object.keys(specs)) {
    const actual=saves.filter(e=>e.path===p),want=expected.filter(e=>e.path===p);
    if (actual.length!==want.length) fail('wrong didSave count',{path:p,actual:actual.length,want:want.length});
    for (const [i,{digest}] of want.entries()) {
      const event=actual[i];
      if (event?.digest!==digest) fail('missing or stale didSave',{path:p,digest,event});
      const receipt=desktop.receipts?.find(r=>r.path===p && r.digest===digest);
      if (isolated && (!receipt || receipt.baseVersion!==event?.version ||
          (p!==src && slotUri(receipt)!==event?.uri))) fail('didSave does not match save ticket',{receipt,event});
    }
  }
  if (isolated) {
    const trace=desktop.eviction;
    const owner=desktop.rpc[trace?.owner],previous=desktop.rpc[trace?.previous];
    if (!desktop.receipts?.some(r=>r.diskOnly && r.rpc===trace?.save && r.path===first &&
        r.digest===hash(background[first]))) fail('missing evicted disk-only save',{});
    if (!owner || !previous) fail('missing eviction evidence',{});
    else {
      const events=sessions.flatMap(s=>s.events);
      const life=events.filter(e=>e.uri===slotUri(owner.params) && e.method.startsWith('did'));
      if (life.length!==2 || life[0].method!=='didOpen' || life[0].digest!==hash(original[second]) ||
          life[1].method!=='didClose') fail('save touched the replacement slot',{life});
      const old=events.filter(e=>e.uri===slotUri(previous.params));
      const last=old.findLast(e=>e.method==='didOpen' || e.method==='didChange');
      if (last?.digest!==hash(background[first]) || last.version!==previous.response.version ||
          old.at(-1)?.method!=='didClose') fail('background draft was not synchronized and evicted',{last});
    }
  }
  return {sessions,saves,expected,violations,startup};
}
if (mode==='--verify') {
  const errors=[];
  try { save('after.json',{host,disk:disk(finalFiles)}); }
  catch (e) {
    errors.push(e.message);
    save('after.json',{host,error:e.message,actual:Object.fromEntries(['zan.proj',...Object.keys(specs)]
      .map(p=>[p,fs.statSync(file(p),{throwIfNoEntry:false})?.isFile()?hash(read(p)):null]))});
  }
  try {
    const wire=wireEvidence(load('report.json'));
    save('wire.json',wire);
    if (wire.violations.length) errors.push(`${wire.violations.length} LSP stream violations, see wire.json`);
  } catch (e) { errors.push(e.message);save('wire.json',{error:e.stack}); }
  assert.deepEqual(errors,[]);
  return;
}
assert.deepEqual(disk(original),meta.disk);
const report={host,assets,scenario,scripts:{},rpc:[],receipts:[],checks:[],stages:[],errors:[]};
const scripts=['editor.js','zan-documents.js','zan-intellisense.js','zan-relations.js'];
const check=(name,ok)=>{
  report.checks.push({name,pass:!!ok});
  if (!ok) console.error('FAIL',name);
};
async function until(fn,timeout=6000) {
  const end=Date.now()+timeout;
  do { const value=await fn(); if (value) return value; await sleep(35); } while (Date.now()<end);
  return null;
}
function observe(page) {
  const requests=new Map(),pending=new Set();
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('request',req=>{
    if (req.method()!=='POST' || !req.url().endsWith('/api/rpc')) return;
    const {method,params}=req.postDataJSON();
    if (!/^wb_lsp_(start|status|open|change|close|save|save_batch|complete|signature|definition|references|diagnostics)$/.test(method)) return;
    const p=typeof params==='string'?JSON.parse(params):params;
    const r={id:report.rpc.length,method,params:p,at:Date.now()};
    requests.set(req,r);report.rpc.push(r);
  });
  page.on('response',res=>{
    const task=(async()=>{
      const req=res.request(),script=path.basename(new URL(req.url()).pathname);
      if (req.resourceType()==='script' && scripts.includes(script)) {
        const bytes=await res.body();
        assert.ok(assets==='source'?bytes.equals(fs.readFileSync(path.resolve(__dirname,'../web',script))):
          read('bin/web_assets.bin').includes(bytes.map(b=>b^0xa5)),`Unexpected ${script}`);
        report.scripts[script]=hash(bytes);
      }
      const r=requests.get(req);
      if (!r) return;
      r.response=await res.json();r.end=Date.now();
      fs.appendFileSync(path.join(output,'rpc.jsonl'),JSON.stringify(r)+'\n');
    })().catch(e=>report.errors.push(String(e)));
    pending.add(task);task.finally(()=>pending.delete(task));
  });
  return ()=>Promise.all([...pending]);
}

// Read only the child servers of this fixture's test tee. The number of
// lifetime .wire files is not a count of simultaneously running servers.
function servers() {
  const command=`
    $ErrorActionPreference='Stop'
    $taps=@(Get-CimInstance Win32_Process -Filter "Name='LspTap.exe'" |
      Where-Object { $_.ExecutablePath -eq $env:FIXTURE_TAP } | Select-Object -ExpandProperty ProcessId)
    $ids=@(Get-CimInstance Win32_Process -Filter "Name='zan-lsp.exe'" |
      Where-Object { $taps -contains $_.ParentProcessId -and $_.ExecutablePath -eq $env:FIXTURE_LSP } |
      Select-Object -ExpandProperty ProcessId)
    ConvertTo-Json -Compress -InputObject $ids`;
  const run=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,
    timeout:12000,env:{...process.env,FIXTURE_TAP:file('bin/LspTap.exe'),FIXTURE_LSP:tool('zan-lsp')}});
  assert.equal(run.status,0,run.stderr);
  return JSON.parse(run.stdout);
}
const same=(a,b)=>a?.path===b.path && a.line===b.line && a.column===b.column;
const singleton=(rows,point)=>rows?.length===1 && same(rows[0],point);
const locations=r=>r?.response?.locations?.map(l=>({path:l.path,line:l.range.start.line+1,column:l.range.start.character+1}));
const writes=()=>report.rpc.filter(r=>r.method==='wb_lsp_save' || r.method==='wb_lsp_save_batch' && r.params.op==='save');
const latest=p=>report.rpc.findLast(r=>r.params?.path===p && /^wb_lsp_(open|change)$/.test(r.method) && r.response?.ok);
const point=(p,text,needle,skip=0)=>{
  const offset=text.indexOf(needle);
  assert.ok(offset>=0 && offset===text.lastIndexOf(needle),needle);
  const lines=text.slice(0,offset+skip).split('\n');
  return {path:p,line:lines.length,column:lines.at(-1).length+1};
};
function widget() {
  const list=document.querySelector('.suggest-widget.visible .monaco-list');
  if (!list?.offsetHeight) return null;
  const bounds=list.getBoundingClientRect();
  const rows=[...list.querySelectorAll('.monaco-list-row')];
  const labels=rows.map(row=>{
    const label=row.querySelector('.label-name'),rect=label?.getBoundingClientRect();
    return rect?.width && rect.height && rect.top>=bounds.top-1 && rect.bottom<=bounds.bottom+1 &&
      rect.left>=bounds.left-1 && rect.right<=bounds.right+1 ? label.innerText.trim():null;
  });
  const ed=monaco.editor.getEditors()[0],pos=ed.getPosition();
  return {path:ZanEditor.getActivePath(),line:pos.lineNumber,column:pos.column,id:ed.getModel().id,labels,
    full:rows.length>0 && labels.every(Boolean) && rows.every(r=>!r.ariaSetSize || +r.ariaSetSize===rows.length) &&
      list.querySelector('.monaco-list-rows')?.offsetHeight<=list.clientHeight+1};
}
async function exercise(page,url,drain) {
  page.setDefaultTimeout(12000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.ZanEditor?.getActivePath() && window.monaco?.editor.getEditors()[0]?.getModel());
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),first,'Expected the independent App.zan to open first');
  await page.locator('#btnModeEditor').click();
  await page.locator('#lspStatusBadge.lsp-ready').waitFor({state:'attached',timeout:45000});
  const status=()=>page.evaluate(()=>zan.invoke('wb_lsp_status',{}));
  const h=report.workspace=await page.evaluate(async()=>{
    const {rootPath,sdkRoot,zancPath,lspPath}=await zan.invoke('wb_workspace_info',{});
    return {rootPath,sdkRoot,zancPath,lspPath};
  });
  const st=report.initial=await status();
  assert.ok(st.running && st.warmed);
  for (const [got,want] of [[h.rootPath,root],[st.workspaceRoot,root],[h.sdkRoot,sdk],[h.zancPath,tool('zanc')],
    [h.lspPath,file('bin/LspTap.exe')]]) assert.equal(fs.realpathSync(got).toLowerCase(),fs.realpathSync(want).toLowerCase());
  await drain();
  for (const s of scripts) assert.ok(report.scripts[s],s);
  const isolated=st.targetIsolation===true;
  // Keep collecting all user-visible evidence on an older host.
  check('status advertises src target isolation',isolated && st.mainTarget==='src/' &&
    Number.isInteger(st.lspSession) && Number.isInteger(st.targetSeq));
  const models={},buffers={...original},saved={...original};
  const currentWrite=p=>{
    const r=latest(p);
    if (r && report.rpc.some(q=>q.id>r.id && q.method==='wb_lsp_close' && q.params.path===p)) return;
    if (!r || !isolated) return r;
    if (r.params.lspSession!==st.lspSession || r.params.targetSeq!==(p===src?0:
        report.rpc.findLast(q=>q.method==='wb_lsp_open' && q.params.active && q.params.path!==src)?.params.targetSeq)) return;
    return r;
  };
  function diagnostics(p,write) {
    const version=write?.response.version;
    return report.rpc.findLast(r=>r.method==='wb_lsp_diagnostics' && r.params.path===p &&
      r.response?.ok && r.response.path===p && !r.response.pending && version>0 &&
      r.response.version===version && Array.isArray(r.response.diagnostics) &&
      (!isolated || r.params.documentVersion===version && [r.params,r.response].every(d=>
        d.lspSession===st.lspSession && d.targetSeq===write.params.targetSeq)));
  }
  const active=p=>page.waitForFunction(p=>ZanEditor.getActivePath()===p,p);
  const key=k=>page.keyboard.press(k);
  const tab=p=>page.locator(`#editorTabsBar .editor-tab[data-path="${p}"]`);
  const shot=name=>page.screenshot({path:path.join(output,name+'.png')});
  async function select(p) {
    if (await page.evaluate(()=>ZanEditor.getActivePath())!==p) {
      if (await tab(p).count()) await tab(p).click();
      else await page.evaluate(p=>ZanEditor.openFile(p),p);
    }
    await active(p);
    const id=await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id);
    if (models[p]) assert.equal(id,models[p],`Replaced model ${p}`);
    models[p]=id;
    await page.waitForFunction(({p,text})=>ZanRelations.sourceOf(p)===text,{p,text:buffers[p]});
  }
  async function intact() {
    await page.evaluate(({models,buffers,saved})=>{
      for (const [p,id] of Object.entries(models)) {
        const m=monaco.editor.getModels().find(m=>m.id===id);
        if (!m || m.getValue()!==buffers[p] || ZanEditor.isFileDirty(p)!==(buffers[p]!==saved[p]))
          throw Error('Lost model, text or dirty state: '+p);
      }
    },{models,buffers,saved});
    return disk(saved);
  }
  const place=pos=>page.evaluate(({path,line,column})=>{
    const ed=monaco.editor.getEditors()[0];
    if (ZanEditor.getActivePath()!==path) throw Error('Wrong active target');
    ed.setPosition({lineNumber:line,column});ed.focus();
  },pos);
  async function probe(name,p,field,sample=false) {
    await select(p);
    const stage={name,path:p,field,model:models[p],native:{}};
    report.stages.push(stage);
    const [,,type,arg]=specs[p],text=buffers[p];
    const call=point(p,text,`p.Pick(${arg})`,2),decl=point(p,text,`Pick(${type}`),inside={...call,column:call.column+1};
    const hint={...call,column:call.column+`Pick(${arg}`.length};
    const test=(what,ok)=>check(name+' '+what,ok);
    const members=labels=>labels?.includes(field) && labels.includes('Pick') &&
      !['Stock','Units','Inventory','Color','Tint','Tone','Shade','Hue','Weight'].some(f=>f!==field && labels.includes(f));
    const signature=s=>new RegExp(`\\bPick\\s*\\(\\s*${type}\\b`).test(s);
    // The badge can become ready before the independent process. Wait for
    // the editor's own activation, never open or warm a document from here.
    const ready=await until(()=>currentWrite(p),12000);
    test('document ready',ready?.response.version>0);
    // A fresh UI operation must produce its own successful versioned response.
    async function query(method,pos,shortcut,requestPoint=pos) {
      await place(pos);
      const start=report.rpc.length;
      await key(shortcut);
      const r=await until(()=>report.rpc.slice(start).findLast(r=>r.method==='wb_lsp_'+method &&
        r.params.path===p && r.params.line===requestPoint.line-1 && r.params.character===requestPoint.column-1 &&
        r.response?.ok),4500);
      stage.native[method]=r?.id??null;
      const write=currentWrite(p);
      test(method+' acknowledged current document',r && r.params.documentVersion>0 &&
        r.params.documentVersion===write?.response.version && (!isolated ||
          r.params.lspSession===st.lspSession && r.params.targetSeq===write.params.targetSeq));
      return r;
    }
    const snapshot=stage.local=await page.evaluate(({call,decl,hint})=>{
      const m=monaco.editor.getEditors()[0].getModel(),pos=p=>new monaco.Position(p.line,p.column);
      const loc=s=>s && ({path:s.path,line:s.line,column:s.column});
      const tips=ZanIntelliSense.provideSignatureHelp(monaco,m,pos(hint));
      const result={
        labels:ZanIntelliSense.provideCompletions(monaco,m,pos(call),[]).suggestions.map(s=>s.label.label||s.label),
        signature:tips?.value.signatures[tips.value.activeSignature]?.label,
        defs:ZanIntelliSense.definitionAt(m,pos(call)).map(loc),binding:loc(ZanRelations.at(call)?.symbol),
        refs:ZanRelations.at(decl)?.incoming?.map(e=>loc(e.site))
      };
      tips?.dispose();return result;
    },{call,decl,hint});
    test('local members and signature',members(snapshot.labels) && signature(snapshot.signature));
    test('local definition and references',singleton(snapshot.defs,decl) && same(snapshot.binding,decl) && singleton(snapshot.refs,call));
    const complete=await query('complete',call,'Control+Space');
    test('RPC members',members(complete?.response.items?.map(i=>i.label?.label??i.label)));
    await sleep(300);
    const box=stage.completion=await page.evaluate(widget);
    test('Monaco members',box?.full && same(box,call) && box.id===models[p] && members(box.labels));
    await shot(name+'-complete');
    await key('Escape');
    const sig=(await query('signature',hint,'Control+Shift+Space'))?.response.result;
    test('RPC only own overload',signature(sig?.signatures?.[sig.activeSignature??0]?.label) &&
      sig.signatures.every(s=>signature(s.label)));
    stage.signature=await until(()=>page.evaluate(()=>
      document.querySelector('.parameter-hints-widget.visible .signature .parameter.active')?.closest('.signature')?.innerText),2000);
    test('Monaco signature',signature(stage.signature));
    await key('Escape');
    const refs=await query('references',inside,'Shift+F12',call);
    test('RPC references',refs?.params.includeDeclaration===false && singleton(locations(refs),call));
    const panel=()=>page.evaluate(()=>{
      const target=document.querySelector('#referenceTarget');
      return {enabled:!target.disabled,title:target.title,count:document.querySelector('#referenceCount').innerText,
        rows:[...document.querySelectorAll('#editorReferenceResults .search-hit-item')].map(el=>({
          path:el.dataset.path,line:+el.dataset.line,column:+el.dataset.col,word:el.querySelector('mark')?.innerText}))};
    });
    await until(async()=>(await panel()).enabled,2000);
    const view=stage.references=await panel();
    test('Monaco references',view.enabled && view.title.includes(`Product.Pick(${type})`) &&
      view.title.endsWith(`${p}:${decl.line}`) && view.count==='1' && singleton(view.rows,call) && view.rows[0].word==='Pick');
    await shot(name+'-refs');
    const jump=await query('definition',inside,'F12');
    test('RPC definition',singleton(locations(jump),decl));
    const destination=()=>page.evaluate(()=>{
      const pos=monaco.editor.getEditors()[0].getPosition();
      return {path:ZanEditor.getActivePath(),line:pos.lineNumber,column:pos.column,peek:!!document.querySelector('.peekview-widget')};
    });
    await until(async()=>same(await destination(),decl),2000);
    stage.destination=await destination();
    test('Monaco definition',same(stage.destination,decl) && !stage.destination.peek);
    await key('Escape');
    if (stage.destination.path!==p) await select(p);
    const diag=await until(()=>diagnostics(p,currentWrite(p)),3000);
    stage.native.diagnostics=diag?.id??null;
    stage.errors=await page.evaluate(()=>monaco.editor.getModelMarkers({resource:monaco.editor.getEditors()[0].getModel().uri})
      .filter(m=>m.severity===monaco.MarkerSeverity.Error).map(m=>({code:m.code,line:m.startLineNumber,message:m.message})));
    test('valid target diagnostics',diag && !diag.response.diagnostics.some(d=>d.severity===1) && !stage.errors.length);
    if (sample) {
      stage.servers=servers();
      test('stable live server count',stage.servers.length>0 && stage.servers.length<=2);
    }
    stage.disk=await intact();
    save('report.json',report);
    console.log('Observed',name,p,stage.native);
  }

  async function edit(p,field,text=source(p,field)) {
    await select(p);
    const changed=await page.evaluate(({p,text,field})=>{
      const ed=monaco.editor.getEditors()[0],m=ed.getModel();
      if (ZanEditor.getActivePath()!==p) throw Error('Edit would affect the wrong tab');
      ed.focus();ed.pushUndoStop();
      if (!ed.executeEdits('target-switch',[{range:m.getFullModelRange(),text}])) throw Error('Edit rejected');
      ed.pushUndoStop();
      const i=text.indexOf(field);
      ed.setSelection(monaco.Range.fromPositions(m.getPositionAt(i),m.getPositionAt(i+field.length)));
      if (m.getValue()!==text || !ZanEditor.isFileDirty(p)) throw Error('No dirty edit');
      return {at:Date.now(),version:m.getVersionId()};
    },{p,text,field});
    buffers[p]=text;
    return changed;
  }
  async function persist(paths,immediate,evicted) {
    const start=writes().length;
    await key(paths.length===1?'Control+s':'Control+Shift+s');
    if (immediate) immediate.keySent=Date.now();
    await page.waitForFunction(ps=>ps.every(p=>!ZanEditor.isFileDirty(p)),paths);
    await drain();
    const group=writes().slice(start);
    assert.equal(group.length,1,'Expected exactly one write for the shortcut');
    const [r]=group;
    const rows=r.params.files||[r.params],results=r.response?.items||[r.response];
    assert.ok(r.response?.ok && !r.response.conflict);
    assert.deepEqual(rows.map(f=>f.path).sort(),[...paths].sort());
    assert.equal(results.length,paths.length);
    if (paths.length>1) {
      assert.equal(r.method,'wb_lsp_save_batch');
      assert.equal(r.params.editor,true);
    }
    if (immediate) {
      report.quick={...immediate,write:r.id};
      check('immediate shortcut before debounce',immediate.keySent>=immediate.at && immediate.keySent-immediate.at<280);
    }
    for (const row of rows) {
      const p=row.path,reply=results.find(f=>f.path===p);
      assert.equal(row.content,buffers[p]);
      for (const digest of [row.expectedDigest,row.expectedRaw]) assert.equal(digest?.toLowerCase(),hash(saved[p]));
      for (const digest of [reply?.digest,reply?.rawDigest]) assert.equal(digest?.toLowerCase(),hash(buffers[p]));
      assert.equal(reply.bom,false);
      const {baseVersion,lspSession,targetSeq}=row,diskOnly=p===evicted;
      report.receipts.push({rpc:r.id,path:p,digest:hash(row.content),baseVersion,lspSession,targetSeq,diskOnly});
      if (isolated) {
        const write=currentWrite(p);
        check(`save ${r.id} ${p} session`,lspSession===st.lspSession);
        if (diskOnly) {
          check('evicted document has no active save version',!write && baseVersion<=0 &&
            targetSeq!==currentWrite(second)?.params.targetSeq);
        } else {
          check(`save ${r.id} ${p} acknowledged snapshot`,baseVersion>0 && write?.id<r.id &&
            baseVersion===write.response.version && targetSeq===write.params.targetSeq &&
            (p===src?targetSeq===0:targetSeq>0));
        }
      }
      saved[p]=buffers[p];
    }
    await intact();
  }
  async function close(p) {
    await select(p);
    assert.equal(buffers[p],saved[p]);
    assert.ok(await until(()=>currentWrite(p),12000),'Close must exercise an acknowledged open');
    const old=models[p],start=report.rpc.length;
    await key('Control+w');
    await tab(p).waitFor({state:'detached'});
    assert.ok(await page.evaluate(id=>!monaco.editor.getModels().some(m=>m.id===id),old));
    const closed=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_close' &&
      r.params.path===p && r.response?.ok && r.response.sent));
    check('active standalone close acknowledged',closed);
    delete models[p];
    await intact();
    return old;
  }

  // Retain a real, already computed response while changing the selected
  // standalone tab. Release it before waiting for any queued LSP operation.
  async function lateResponse() {
    await select(first);
    const position=point(first,buffers[first],'p.Tint',2);
    await place(position);
    let release,held=false;
    const gate=new Promise(resolve=>{release=resolve;});
    const trace=report.late={},start=report.rpc.length;
    const handler=async route=>{
      const req=route.request(),body=req.method()==='POST' && req.postDataJSON();
      const params=typeof body.params==='string'?JSON.parse(body.params):body.params;
      if (held || body.method!=='wb_lsp_complete' || params.path!==first) return route.fallback();
      held=true;
      const response=await route.fetch({timeout:8000,maxRedirects:0});
      trace.params=params;trace.reply=await response.json();
      await gate;
      trace.released=Date.now();
      await route.fulfill({response});
    };
    await page.route('**/api/rpc',handler);
    try {
      await key('Control+Space');
      assert.ok(await until(()=>trace.reply,10000),'Missing real standalone completion');
      await tab(second).click();
      await active(second);
      trace.switched=Date.now();
    } finally {
      release();
      await page.unroute('**/api/rpc',handler);
    }
    const delivered=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_complete' &&
      r.params.path===first && r.response?.ok));
    assert.ok(delivered && trace.released>=trace.switched,'Response not delivered after tab switch');
    trace.delivered=delivered.id;
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    trace.after=await page.evaluate(()=>({path:ZanEditor.getActivePath(),id:monaco.editor.getEditors()[0].getModel().id,
      popup:!!document.querySelector('.suggest-widget.visible')}));
    check('late completion did not reopen or retarget the popup',trace.after.path===second &&
      trace.after.id===models[second] && !trace.after.popup);
    check('old completion obtained before switching',trace.reply.ok && trace.reply.items?.some(i=>i.label==='Tint'));
    await probe('other-after-late',second,'Weight',true);
    // An old read is safe to replay. No edit, save or open is sent by the test.
    const current=currentWrite(second);
    trace.current=current?.params;
    if (isolated) {
      const previous=trace.params;
      check('standalone sequence advanced',Number.isInteger(previous.targetSeq) && current?.params.targetSeq>previous.targetSeq);
      trace.rejected=await page.evaluate(params=>zan.invoke('wb_lsp_complete',params),previous);
      check('old target rejected',trace.rejected?.staleTarget===true && trace.rejected.ok!==true);
    }
  }

  async function sdkAndDiagnostics() {
    const trace=report.sdkEdit={};
    const markers=()=>page.evaluate(id=>{
      const model=monaco.editor.getModels().find(m=>m.id===id);
      return monaco.editor.getModelMarkers({resource:model.uri,owner:'zan-lsp'})
        .filter(m=>m.severity===monaco.MarkerSeverity.Error)
        .map(m=>({code:m.code,line:m.startLineNumber,column:m.startColumn}));
    },models[first]);
    async function change(text,label) {
      const start=report.rpc.length;
      await edit(first,'Tint',text);
      const packet=await until(()=>{
        const write=currentWrite(first);
        if (write?.id>=start) return diagnostics(first,write);
      },12000);
      assert.ok(packet,`Missing fresh diagnostic response for ${label}`);
      trace[label]=packet.id;
      await intact();
      return packet;
    }
    const broken=sdkDraft.replace('p.Tint = 7;','p.Tint = ;');
    const bad=await change(broken,'broken');
    const token=point(first,broken,'p.Tint = ;','p.Tint = '.length);
    const hasError=rows=>rows.some(m=>m.code==='P0020' && m.line===token.line && m.column===token.column);
    check('syntax error belongs to edited file and token',bad.response.diagnostics.some(d=>
      d.code==='P0020' && d.severity===1 && d.range.start.line===token.line-1 &&
      d.range.start.character===token.column-1));
    check('syntax error visible on edited model',await until(async()=>hasError(await markers())));
    await shot('diagnostic-error');
    if (isolated) {
      // Same real path, previously evicted URI. A stale clean result must
      // not be usable as a diagnostic for the current broken document.
      const previous=report.rpc[report.stages.find(s=>s.name==='draft').native.diagnostics];
      assert.ok(previous && previous.params.path===first && previous.params.targetSeq<bad.params.targetSeq);
      trace.stale=await page.evaluate(p=>zan.invoke('wb_lsp_diagnostics',p),previous.params);
      check('old diagnostic ticket rejected',trace.stale?.staleTarget===true && trace.stale.ok!==true);
      check('new error survives stale diagnostic read',hasError(await markers()));
    }
    const good=await change(sdkDraft,'repaired');
    check('repair clears RPC and model errors',good.response.version>bad.response.version &&
      !good.response.diagnostics.some(d=>d.severity===1) && await until(async()=>!(await markers()).length));

    // F12 can use the SDK index without querying the host. Verify both paths.
    const sdkPath=path.join(sdk,'stdlib/System/IO/Path.zan');
    const lines=fs.readFileSync(sdkPath,'utf8').split(/\r?\n/);
    const line=lines.findIndex(l=>l.includes('public static string GetExtension('));
    assert.ok(line>=0);
    const column=lines[line].indexOf('GetExtension');
    const pos=point(first,sdkDraft,'Path.GetExtension','Path.G'.length);
    const params={...good.params,line:pos.line-1,character:pos.column-1,documentVersion:good.response.version};
    const result=trace.definition=await page.evaluate(p=>zan.invoke('wb_lsp_definition',p),params);
    const loc=result?.locations?.[0];
    check('native definition resolves real SDK path',result?.ok && result.locations?.length===1 &&
      path.normalize(loc.fullPath||'').toLowerCase()===sdkPath.toLowerCase() &&
      loc.range.start.line===line && loc.range.start.character===column);
    await page.waitForFunction(()=>document.querySelector('#editorStatusSdk')?.dataset.files);
    await place(pos);
    await key('F12');
    await page.locator('#sdkPreview').waitFor();
    trace.preview=await page.evaluate(()=>{
      const viewer=monaco.editor.getEditors().find(e=>document.querySelector('#sdkSource').contains(e.getDomNode()));
      return {title:document.querySelector('#sdkTitle').innerText,location:document.querySelector('#sdkLocation').innerText,
        readOnly:viewer.getOption(monaco.editor.EditorOption.readOnly),selection:viewer.getSelection(),
        word:viewer.getModel().getValueInRange(viewer.getSelection()),active:ZanEditor.getActivePath()};
    });
    const v=trace.preview;
    check('F12 selects read-only SDK declaration without replacing the draft',v.readOnly && v.title==='Path.zan' &&
      v.location.includes(`第 ${line+1} 行`) && v.word==='GetExtension' && v.selection.startLineNumber===line+1 &&
      v.selection.startColumn===column+1 && v.active===first);
    await shot('sdk-definition');
    await key('Escape');
    await page.locator('#sdkPreview').waitFor({state:'hidden'});
    const restored=await change(source(first,'Tint'),'restored');
    check('draft restored after SDK navigation',!restored.response.diagnostics.some(d=>d.severity===1) &&
      !(await markers()).length);
  }

  async function saveEvicted() {
    await edit(src,'Inventory');
    await edit(first,'Hue');
    await probe('before-eviction',first,'Hue');
    const previous=currentWrite(first);
    assert.ok(previous?.response.version>0);
    await select(second);
    const owner=await until(()=>currentWrite(second),12000);
    assert.ok(owner?.method==='wb_lsp_open' && owner.params.targetSeq>previous.params.targetSeq && !currentWrite(first));
    const start=report.rpc.length;
    await persist([first,src],null,first);
    const trace=report.eviction={previous:previous.id,owner:owner.id,save:writes().at(-1).id,disk:await intact()};
    check('background save leaves replacement active',currentWrite(second)===owner &&
      await page.evaluate(()=>ZanEditor.getActivePath())===second);
    await probe('after-evicted-save',second,'Weight');
    trace.end=report.rpc.length;
    check('background save never reacquires or changes the standalone slot',
      currentWrite(second)===owner && !report.rpc.slice(start).some(r=>
        /^wb_lsp_(open|change|close)$/.test(r.method) && r.params.path!==src));
    await probe('evicted-reopened',first,'Hue');
    await probe('src-after-eviction',src,'Inventory');
  }

  await probe('first-open',first,'Color',true);
  await probe('src-after-first',src,'Stock');
  await probe('other-open',second,'Weight',true);
  await select(first);
  const start=report.rpc.length;
  await edit(first,'Tint');
  const ack=await until(()=>report.rpc.slice(start).findLast(r=>r.params.path===first &&
    /^wb_lsp_(open|change)$/.test(r.method) && r.response?.ok && r.response.version>0 &&
    (r.params.content===buffers[first] || r.params.range && r.params.content.includes('Tint'))),12000);
  check('acknowledged draft before leaving',ack);
  await probe('src-during-draft',src,'Stock');
  await select(first);
  assert.equal(await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0];return ed.getModel().getValueInRange(ed.getSelection());
  }),'Tint','Selection lost while editing the independent file');
  await probe('draft',first,'Tint');
  await lateResponse();
  await probe('draft-restored',first,'Tint');
  await sdkAndDiagnostics();
  await persist([first]);
  await probe('src-after-save',src,'Stock');

  const quick=await edit(first,'Tone');
  await persist([first],quick);
  await probe('src-after-immediate',src,'Stock');
  if (isolated) await saveEvicted();
  await edit(src,'Units');
  await edit(first,'Shade');
  await persist([first,src]);
  await probe('batch',first,'Shade');
  await probe('src-after-batch',src,'Units',true);
  const closed=await close(first);
  await probe('src-after-close',src,'Units');
  await probe('reopened',first,'Shade',true);
  assert.notEqual(models[first],closed);
  await probe('src-final',src,'Units');
  await drain();
  const opens=report.rpc.filter(r=>r.method==='wb_lsp_open' && r.response?.ok);
  const standalone=opens.filter(r=>[first,second].includes(r.params.path));
  check('first successful editor open is independent',opens[0]?.params.path===first);
  check('single and mixed saves never repeated',writes().filter(r=>r.id!==report.eviction?.save).length===3);
  if (isolated) {
    check('one additional evicted batch only',writes().length===4 && report.receipts.length===6 &&
      report.receipts.filter(r=>r.diskOnly).length===1);
    check('main target has fixed sequence zero',opens.some(r=>r.params.path===src) &&
      opens.filter(r=>r.params.path===src).every(r=>r.params.targetSeq===0 && r.params.lspSession===st.lspSession));
    check('independent active opens carry increasing target sequences',standalone.length>=3 &&
      standalone.every(({params:p},i)=>p.active===true && p.lspSession===st.lspSession &&
        Number.isInteger(p.targetSeq) && p.targetSeq>0 && (!i || p.targetSeq>standalone[i-1].params.targetSeq)));
    const warming=report.rpc.filter(r=>r.method==='wb_lsp_open' && r.response?.warming && r.params.path!==src);
    check('warmup retries reuse the reservation',warming.every(r=>r.params.active===true && standalone.some(q=>q.id>r.id &&
      q.params.path===r.params.path && q.params.targetSeq===r.params.targetSeq && q.params.lspSession===r.params.lspSession)));
    const starts=report.rpc.filter(r=>r.method==='wb_lsp_start' && r.response);
    check('start advertises isolation',starts.length && starts.every(({response:s})=>s.targetIsolation===true &&
      s.mainTarget==='src/' && Number.isInteger(s.targetSeq) && Number.isInteger(s.lspSession)));
  }
  report.finalDisk=disk(finalFiles);
  assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.checks.filter(c=>!c.pass),[]);
  console.log('PASS',scenario,report.checks.length,'checks');
}

async function main() {
  const url=await until(()=>fs.existsSync(file('out.log')) &&
    read('out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1],25000);
  assert.ok(url,'Isolated desktop server unavailable');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
    const drain=observe(page);
    try { await exercise(page,url,drain); }
    catch (error) {
      await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
      throw error;
    }
  } finally { await browser.close(); }
}
main().catch(e=>{report.failure=e.stack;console.error(e);process.exitCode=1;}).finally(()=>save('report.json',report));
