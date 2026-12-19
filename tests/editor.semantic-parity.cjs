// Entry: pwsh -NoProfile -File tests/editor.semantic-parity.ps1 [-Scenario qualified|hot|mixed-overload|generic-overload|generic-rename|generic-highlight|generic-guard|partial|partial-close|partial-discard|partial-target|library-scope] [-UseWebSource]
// Chromium observes the real desktop service. No replacement providers, synthetic RPC replies or product delays.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {setTimeout:sleep} = require('node:timers/promises');
const [mode,root,output,scenario,assets] = process.argv.slice(2);
const file = name => path.join(root,name);
const read = name => fs.readFileSync(file(name));
const save = (name,data) => fs.writeFileSync(path.join(output,name),JSON.stringify(data,null,2)+'\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sdk = path.resolve(__dirname,'../bin/sdk');
const tool = name => path.join(sdk,'toolchain',name+'.exe');
const hot = scenario==='hot';
const renameOnly = scenario==='generic-rename';
const highlightOnly = scenario==='generic-highlight';
const stdio = scenario==='generic-stdio';
const guard = scenario==='generic-guard';
const generic = scenario==='generic-overload' || renameOnly || highlightOnly || stdio || guard;
const mixed = guard ? require('./editor.generic-overload.guard.cjs') : generic ? require('./editor.generic-overload.cjs') :
  scenario==='mixed-overload' && require('./editor.mixed-overload.cjs');
const library = ['library-package','library-root'].includes(scenario) && require('./editor.library-scope.cjs').fixture(scenario);
const discardPartial = scenario==='partial-discard';
const closePartial = scenario==='partial-close' || discardPartial;
const targetDir=new Map([
  ['partial-target-domain','src/domain/detail'],
  ['partial-target-src-tests','src/tests'],
  ['partial-target','tests']
]).get(scenario);
const outside=targetDir==='tests';
const partial = !!targetDir || closePartial || scenario==='partial' || scenario==='partial-single';
const genericEdits=generic && !guard?['foreign','two-lists','foreign-short']:[];
const controlCount=library?library.count:mixed?mixed.controlCount+genericEdits.length:targetDir?4:partial?5:hot?8:7;
assert.ok(hot || mixed || partial || library || scenario==='qualified');
assert.equal(mode==='--stdio',stdio);
assert.ok(stdio ? assets==='stdio' : ['packaged','source'].includes(assets));
assert.match(path.basename(root),/^zan-semantic-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(require('node:os').tmpdir()));
assert.equal(read('.test/owner').toString(),path.basename(root).slice(-32));
assert.equal(path.basename(output),scenario);
assert.match(path.basename(path.dirname(output)),/^semantic-parity-(packaged|source|stdio)-[a-f0-9]{32}$/);
const pageFile='src/Page.zan', factory='src/Factory.zan';
const stock=hot?'src/StockRow.zan':'src/Catalog.zan', color=hot?'src/ColorRow.zan':'src/View.zan';
const project=['name = Example','type = console','entry = src/App.zan','capabilities = []',''].join(generic?'\r\n':'\n');
const getter = type => `public ${type} Get() { return new ${type}(); }`;
const product='src/Product.zan', more=`${targetDir || 'src'}/Product.More.zan`;
function partialSources() {
  const first=`    public int Stock;
    public int Pick(int id) { return id; }`;
  const second=`    public int Color;
    public string Pick(string code) { return code; }`;
  const wrap=body=>`public partial class Product {\n${body}\n}\n`;
  return {
    ...(scenario==='partial-single' ? {[product]:wrap(first+'\n'+second)} : {[product]:wrap(first),[more]:wrap(second)}),
    [pageFile]:`class Page {
    public void Run(Product p) {
        int number=p.Pick(1);
${targetDir?'        int stock=p.Stock;\n        int color=p.Color;\n':''}        string text=p.Pick("x");
    }
}
`
  };
}
const declarations=mixed ? mixed.files : partial ? partialSources() : {
  [stock]:`${hot?'':'namespace Catalog;\n'}public class ${hot?'StockRow':'Item'} {
    public int Key;
    public int Stock;
    public void Save() {}
}
`,
  [color]:`${hot?'':'namespace Screen;\n'}public class ${hot?'ColorRow':'Item'} {
    public string Key;
    public int Color;
    public void Save() {}
}
`,
  [pageFile]:`${hot?'':'namespace Screen;\n'}class Page {
    public int Show(int n) { return n; }
    public string Show(string s) { return s; }
    public void Run(${hot?'Factory f':'Catalog.Item a, Item b'}) {
        ${hot?'var a=f.Get();':'int stock=a.Stock;'}
        a.Save();
        var first=Show(a.Key);
${hot?'':`        int color=b.Color;
        b.Save();
        var second=Show(b.Key);
`}    }
}
`
};
// Match the generic compiler controls byte for byte, including the entry point and project EOL.
const appSource=generic?'class App { static void Main() {} }\n':'class App { public static void Main() {} }\n';
const sources=library ? library.sources(project) : {'src/App.zan':appSource,...declarations};
if (hot) sources[factory]=`public class Factory {\n    ${getter('StockRow')}\n}\n`;
const edited=hot ? sources[factory].replace(getter('StockRow'),getter('ColorRow')) : null;
const expected = dirty => dirty ? {...sources,[factory]:edited} : sources;
const manifest = () => ({
  sdk:fs.readFileSync(path.join(sdk,'VERSION'),'utf8').trim(),
  compiler:hash(fs.readFileSync(tool('zanc'))),lsp:hash(fs.readFileSync(tool('zan-lsp'))),
  runner:hash(fs.readFileSync(__filename)),launcher:hash(fs.readFileSync(path.join(__dirname,'editor.semantic-parity.ps1'))),
  ...(mixed?{fixture:hash(fs.readFileSync(require.resolve('./editor.mixed-overload.cjs')))}:{}),
  ...(generic?{genericFixture:hash(fs.readFileSync(require.resolve('./editor.generic-overload.cjs')))}:{}),
  ...(guard?{guardFixture:hash(fs.readFileSync(require.resolve('./editor.generic-overload.guard.cjs')))}:{}),
  ...(library?{fixture:hash(fs.readFileSync(require.resolve('./editor.library-scope.cjs')))}:{}),
  ...(stdio ? {client:hash(fs.readFileSync(require.resolve('./editor.lsp.cjs')))} :
    {exe:hash(read('bin/ZanAgent.exe')),web:hash(read('bin/web_assets.bin')),loader:hash(read('bin/WebView2Loader.dll'))})
});
function checkDisk() {
  const digests={};
  for (const [p,text] of Object.entries(library?sources:{'zan.proj':project,...sources})) {
    const bytes=read(p);
    assert.ok(bytes.equals(Buffer.from(text)),`Disk bytes changed: ${p}`);
    digests[p]=hash(bytes);
  }
  if (library) {
    assert.equal(fs.existsSync(file('src')),!library.standalone);
    assert.equal(fs.existsSync(file('zan.proj')),!library.standalone);
    for (const dir of new Set(Object.keys(sources).map(p=>path.posix.dirname(p)))) {
      // The host creates a .zan metadata directory when it opens the workspace.
      const entries=fs.readdirSync(file(dir),{withFileTypes:true})
        .filter(e=>e.name.endsWith('.zan') && !(e.name==='.zan' && e.isDirectory())).map(e=>e.name).sort();
      assert.deepEqual(entries,Object.keys(sources).filter(p=>p.endsWith('.zan') && path.posix.dirname(p)===dir)
        .map(p=>path.posix.basename(p)).sort());
    }
  } else if (targetDir) {
    // Check the entire fixture tree, including both levels of src/domain/detail.
    const paths=Object.keys(sources), dirs=new Set(['src']);
    for (let dir=targetDir;dir!=='.';dir=path.posix.dirname(dir)) dirs.add(dir);
    for (const dir of dirs) {
      const children=[...paths,...dirs].filter(p=>path.posix.dirname(p)===dir);
      assert.deepEqual(fs.readdirSync(file(dir)).sort(),children.map(p=>path.posix.basename(p)).sort());
    }
  } else assert.deepEqual(fs.readdirSync(file('src')).sort(),Object.keys(sources).map(p=>path.basename(p)).sort());
  return digests;
}
function point(p,needle,offset=0,src=sources) {
  const text=src[p], index=text.indexOf(needle);
  assert.ok(index>=0 && index===text.lastIndexOf(needle),`Nonunique fixture point ${p} ${needle}`);
  const lines=text.slice(0,index+offset).split('\n');
  return {path:p,line:lines.length,column:lines.at(-1).length+1};
}
const at = (needle,offset=0) => point(pageFile,needle,offset);
const shift = (p,n=1) => ({...p,column:p.column+n});
function overloadProbes() {
  const {router}=mixed;
  return ['v','u'].map((v,i)=>({
    v,mixed:true,good:i?'Other':'Exact',bad:i?'Exact':'Other',
    save:at(`${v}.Save`,2),call:at(`Pick(${i?'c':'b'})`),
    target:point(router,i?'Pick(object':generic?'Pick(List<Screen.Item>':'Pick(Screen.Item'),
    saveDecl:point(router,i?'Other; public void Save':'Exact; public void Save','Exact; public void '.length)
  }));
}
const label = item => item?.label?.label ?? item?.label;
const overloadMembers = (labels,c) => labels?.includes(c.good) && labels.includes('Save') && !labels.includes(c.bad);
const show = partial || mixed || library ? null : {int:at('Show(int'),string:at('Show(string')};
function targetControls(compile) {
  // All three layouts use identical bytes. Keep line numbers fixed when
  // isolating either expected error, and compile the exact IDE input last.
  const field='int color=p.Color;', call='string text=p.Pick("x");';
  const missing={line:at(field).line,code:'S0108',detail:"type 'Product' has no member 'Color'"};
  const overload={line:at(call).line,code:'S0114',detail:"no matching overload for 'Pick' with 1 argument(s)"};
  for (const [name,color,text] of [['base',false,false],['field',true,false],['overload',false,true],['original',true,true]]) {
    let page=sources[pageFile];
    if (!color) page=page.replace(field,'');
    if (!text) page=page.replace(call,'');
    compile(name,{...sources,[pageFile]:page},outside?[color && missing,text && overload].filter(Boolean):[]);
  }
}
function targetResult(status,log,expected) {
  const errors=log.split(/\r?\n/).filter(line=>/\berror:/i.test(line) && !/^error: compilation failed with \d+ errors?$/i.test(line.trim()));
  return status===(expected.length?1:0) && errors.length===expected.length && expected.every(e=>
    errors.some(line=>line.replaceAll('\\','/').includes(`src/Page.zan:${e.line}:`) &&
      line.includes(`error: [${e.code}] ${e.detail}`)));
}
function partialControls(compile) {
  compile('original',sources);
  const replace=(token,stmt)=>({...sources,[pageFile]:sources[pageFile].replace(token,stmt)});
  const number='int number=p.Pick(1);', text='string text=p.Pick("x");';
  compile('both-fields',replace(number,`int stock=p.Stock; int color=p.Color; ${number}`));
  compile('missing-member',replace(number,'int bad=p.Missing;'),
    {line:at(number).line,code:'S0108',detail:"has no member 'Missing'"});
  for (const [token,type,wrong] of [[number,'int','string'],[text,'string','int']]) {
    compile('wrong-'+type+'-return',replace(token,`${wrong} bad=${token.split('=')[1]}`),
      {line:at(token).line,code:'S0110',detail:`cannot assign value of type '${type}' to variable 'bad' of type '${wrong}'`});
  }
}
const compilerArgs=(dir,target='src')=>[target,'--check-only','--auto-stdlib','--pkg-dir',path.join(sdk,'packages'),'--package-project',dir];
function sdkEnvironment() {
  return {...process.env,TEMP:file('.test/temp'),TMP:file('.test/temp'),HOME:file('.test/profile'),
    USERPROFILE:file('.test/profile'),LOCALAPPDATA:file('.test/localdata'),APPDATA:file('.test/appdata'),
    ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,ZAN_TOOLCHAIN_DIR:path.dirname(tool('zanc')),ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),
    ZAN_PACKAGES_PATH:path.join(sdk,'packages'),ZAN_BUILD_CACHE:'0',ZAN_RUNTIME_CACHE_DIR:file('.test/rt_cache')};
}
function runCompiler(dir,target) {
  const result=spawnSync(tool('zanc'),compilerArgs(dir,target),{cwd:dir,env:sdkEnvironment(),windowsHide:true,encoding:'utf8',timeout:60000});
  if (result.error) throw result.error;
  return {exit:result.status,log:result.stdout+result.stderr};
}
function prepare() {
  const meta={scenario,assets,host:manifest(),sources,edited,cases:[],args:compilerArgs(root)};
  assert.equal(meta.host.sdk,'0.2.22');
  assert.ok(read('bin/ZanAgent.exe').includes(read('bin/web_assets.bin')),'EXE and resource pack mismatch');
  if (!library) fs.writeFileSync(file('zan.proj'),project,{flag:'wx'});
  else {
    delete meta.args; // Each independent target records its own complete invocation.
    for (const p of Object.keys(sources)) fs.mkdirSync(path.dirname(file(p)),{recursive:true});
  }
  if (targetDir) fs.mkdirSync(file(targetDir),{recursive:true});
  for (const [p,text] of Object.entries(sources)) fs.writeFileSync(file(p),text,{flag:'wx'});
  function compile(name,src,negative) {
    const inputs=mixed?[pageFile,mixed.catalog,mixed.router]:[pageFile,...(hot?[factory]:[])];
    for (const p of inputs) fs.writeFileSync(file(p),src[p]);
    const {exit,log}=runCompiler(root);
    const pass=mixed ? targetResult(exit,log,negative?[negative]:[]) :
      targetDir ? targetResult(exit,log,negative) : negative ? exit===1 && log.split(/\r?\n/).some(line=>
      line.includes(`Page.zan:${negative.line}:`) && line.includes(`[${negative.code}]`) &&
      line.includes(negative.detail)) : exit===0;
    meta.cases.push({name,negative,page:src[pageFile],factory:src[factory],
      ...(mixed?{catalog:src[mixed.catalog],router:src[mixed.router]}:{}),exit,log,pass});
    save('compiler.json',meta);
    console.log(pass?'PASS':'FAIL',scenario,'zanc',name,exit,pass?'':log.slice(-900));
  }
  try {
    if (library) for (const c of library.controls(sources)) {
      for (const [p,text] of Object.entries(c.inputs)) fs.writeFileSync(file(p),text);
      const result=runCompiler(root,c.target);
      const pass=library.accept(c,result);
      meta.cases.push({...c,args:compilerArgs(root,c.target),...result,pass});
      save('compiler.json',meta);
      console.log(pass?'PASS':'FAIL',scenario,'zanc',c.name,result.exit,pass?'':result.log.slice(-700));
    }
    else if (mixed) {
      mixed.compilerControls(compile);
      // Compile the actual unsaved variants too, without the oracle's typed probes.
      for (const id of genericEdits) compile(id,mixed.variants.find(([name])=>name===id)[1]);
    }
    else if (targetDir) targetControls(compile);
    else if (partial) partialControls(compile);
    else for (const dirty of hot?[false,true]:[false]) {
      const src=expected(dirty), phase=dirty?'dirty':'original';
      compile(phase,src);
      const variants=hot?[['a',dirty]]:[['a',false],['b',true]];
      for (const [v,isColor] of variants) {
        const type=isColor?'string':'int', wrong=isColor?'int':'string';
        const good=isColor?'Color':'Stock',bad=isColor?'Stock':'Color';
        const token=`${v}.Save();`, line=at(token).line;
        const replace=stmt=>({...src,[pageFile]:src[pageFile].replace(token,stmt)});
        compile(`${phase}-${v}-members`,replace(`int valid=${v}.${good}; ${type} typed=Show(${v}.Key);`));
        compile(`${phase}-${v}-wrong-member`,replace(`int bad=${v}.${bad};`),
          {line,code:'S0108',detail:`has no member '${bad}'`});
        compile(`${phase}-${v}-wrong-overload`,replace(`${wrong} bad=Show(${v}.Key);`),
          {line,code:'S0110',detail:`cannot assign value of type '${type}' to variable 'bad' of type '${wrong}'`});
      }
    }
  } finally {
    for (const [p,text] of Object.entries(sources)) fs.writeFileSync(file(p),text);
    meta.disk=checkDisk();
    save('compiler.json',meta);
  }
  assert.ok(meta.cases.length===controlCount && meta.cases.every(c=>c.pass),'Compiler controls do not establish the fixture semantics');
}
// One fresh server per input. Only didOpen carries the variants, so no previous
// query, incremental edit, browser or host can influence overload selection.
async function directLsp() {
  const {pathToFileURL}=require('node:url');
  const uri=p=>pathToFileURL(file(p)).href;
  const position=p=>({line:p.line-1,character:p.column-1});
  const location=p=>({uri:uri(p.path),range:{start:position(p),end:position(shift(p,4))}}); // Pick, Save
  const results={scenario,inputs:manifest(),stages:[],failures:[],errors:[]};
  const persist=()=>save('report.json',results);
  const probes=overloadProbes();
  try {
    for (const [p,text] of Object.entries({'zan.proj':project,...sources}))
      fs.writeFileSync(file(p),text,{flag:'wx'});
    results.disk=checkDisk();
    const center=file('.test/center.json');
    fs.writeFileSync(center,'{"schema":1,"packages":[]}',{flag:'wx'});
    // editor.lsp.cjs resolves ZAN_HOME once, at import.
    Object.assign(process.env,sdkEnvironment(),{ZAN_PACKAGE_CENTER_FILE:center,LLM_API_KEY:'',LLM_BASE_URL:''});
    const {start}=require('./editor.lsp.cjs');
    for (const [phase,variant,foreign] of [['before',mixed.files],...genericEdits.map(id=>mixed.variants.find(v=>v[0]===id))]) {
      const texts={...sources,...variant};
      const stage={phase,documents:Object.fromEntries(Object.entries(texts).map(([p,text])=>[p,hash(text)])),checks:[]};
      results.stages.push(stage);
      const server=start(root);
      const {send}=server;
      async function query(name,kind,p,expected) {
        const params={textDocument:{uri:uri(p.path)},position:position(p)};
        if (kind==='references') params.context={includeDeclaration:false};
        const check={name,method:'textDocument/'+kind,params,expected,pass:false};
        stage.checks.push(check);
        const result=check.result=await send(check.method,params);
        if (kind==='completion') {
          const items=result?.items ?? result;
          check.pass=Array.isArray(items) && !!overloadMembers(items.map(label),expected);
        } else {
          const actual=Array.isArray(result)?result:result?[result]:[];
          const equal=require('node:util').isDeepStrictEqual;
          check.pass=actual.length===expected.length && expected.every(target=>actual.some(loc=>
            loc?.uri===target.uri && equal(loc.range,target.range)));
        }
        if (!check.pass) results.failures.push(`${phase} ${name}`);
      }
      try {
        await send('initialize',{rootUri:uri(''),rootPath:root,processId:null,capabilities:{
          textDocument:{completion:{completionItem:{snippetSupport:true}},definition:{},references:{}}}});
        send('initialized',{},true);
        for (const [p,text] of Object.entries(texts)) send('textDocument/didOpen',{
          textDocument:{uri:uri(p),languageId:'zan',version:1,text}},true);
        for (const {v,call,save,target} of probes) {
          const binding=probes[foreign || v==='u'?1:0];
          const calls=foreign ? (v==='u'?probes.map(p=>p.call):[]) : [call];
          await query(v+'-complete','completion',save,{good:binding.good,bad:binding.bad});
          await query(v+'-pick','definition',shift(call),[location(binding.target)]);
          await query(v+'-save','definition',shift(save),[location(binding.saveDecl)]);
          await query(v+'-refs','references',target,calls.map(location));
        }
        console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/8');
      } finally {
        await server.stop();
        stage.closed=true;
        persist();
      }
    }
    assert.deepEqual(manifest(),results.inputs);
    assert.deepEqual(checkDisk(),results.disk);
    results.unchanged=true;
  } catch (error) {
    results.errors.push(error.stack);
    throw error;
  } finally {
    const checks=results.stages.flatMap(s=>s.checks);
    results.passed=checks.filter(c=>c.pass).length;
    results.total=checks.length;
    results.ok=!!results.unchanged && checks.length===32 && results.passed===checks.length;
    persist();
    if (!results.ok) process.exitCode=1;
  }
}
if (stdio) { directLsp().catch(error=>{console.error(error);process.exitCode=1;}); return; }
if (mode==='--prepare') { prepare(); return; }
const meta=JSON.parse(fs.readFileSync(path.join(output,'compiler.json'),'utf8'));
assert.equal(meta.scenario,scenario);
assert.equal(meta.assets,assets);
assert.deepEqual(manifest(),meta.host);
assert.deepEqual(checkDisk(),meta.disk);
if (mode==='--verify') {
  const after={host:manifest(),disk:checkDisk()};
  save('after.json',after);
  if (mixed && !highlightOnly && !guard) {
    // Compile the actual Monaco buffers only after shutdown, never in the live src/.
    const actual=JSON.parse(fs.readFileSync(path.join(output,'report.json'),'utf8'));
    assert.equal(actual.scenario,scenario);
    assert.equal(actual.assets,assets);
    assert.deepEqual(actual.host,meta.host);
    const models=actual.rename?.applied?.models;
    if (!models) {
      after.rename='No applied Monaco buffers captured. Compilation not run.';
      save('after.json',after);
    }
    assert.deepEqual(models,mixed.renamed,'Missing or incorrect applied buffers');
    const dir=file('.test/rename-check');
    fs.mkdirSync(dir);
    fs.mkdirSync(path.join(dir,'src'));
    for (const [p,text] of Object.entries({'zan.proj':project,...sources,...models}))
      fs.writeFileSync(path.join(dir,p),text,{flag:'wx'});
    const {exit,log}=runCompiler(dir);
    const pass=targetResult(exit,log,[]);
    const name=generic?'generic-applied':'mixed-applied';
    after.cases=[{name,args:compilerArgs(dir),exit,log,pass}];
    after.disk=checkDisk();
    save('after.json',after);
    console.log(pass?'PASS':'FAIL',scenario,'zanc',name,exit);
    assert.ok(pass,'Applied Monaco buffers failed compiler verification');
  }
  return;
}
assert.equal(mode,'--desktop');
assert.equal(meta.cases.length,controlCount);
assert.ok(meta.cases.every(c=>c.pass));
const report={scenario,assets,host:meta.host,scripts:{},stages:[],rpc:[],failures:[],errors:[]};
const same = (a,b) => a && b && a.path===b.path && a.line===b.line && a.column===b.column;
const sameSet = (items,targets) => items?.length===targets.length && targets.every(t=>items.some(i=>same(i,t)));
const members = (labels,c) => mixed ? overloadMembers(labels,c) : outside ?
  labels?.includes('Stock') && labels.includes('Pick') && !labels.includes('Color') : c.pick ?
  ['Stock','Color','Pick'].every(name=>labels?.includes(name)) && !labels.includes('Missing') :
  labels?.includes(c.good) && !labels.includes(c.bad) && labels.includes('Save') && labels.includes('Key');
const localKey = c => `${c.type} (${c.good}Row)`;
const serverMembers = (items,c) => members(items?.map(label),c) &&
  (!hot || (items.length===3 && items.find(i=>label(i)==='Key')?.detail===c.type));
function visibleMembers(box,c) {
  if (!box?.full || !members(box.labels,c)) return false;
  if (!hot) return true;
  const key=box.rows.find(r=>r.name==='Key');
  return box.rows.length===3 && [c.type,localKey(c)].includes(key?.detail);
}
const signature = (text,c) => c.pick ?
  new RegExp(`^\\s*${c.type}\\s+(?:Product\\.)?Pick\\s*\\(\\s*${c.type}\\s+${c.param}\\s*\\)`).test(text) :
  new RegExp(`\\bShow\\s*\\(\\s*${c.type}\\s+${c.type==='int'?'n':'s'}\\s*\\)`).test(text);
function serverSignature(result,c) {
  return signature(result?.signatures?.[result?.activeSignature??0]?.label,c) && (result?.activeParameter??0)===0;
}
const scripts=['editor.js','zan-intellisense.js','zan-relations.js','zan-documents.js'];
if (mixed || library) scripts.push('zan-workspace.js','zan-refactor.js');
if (library) scripts.push('zan-packages.js','zan-references.js','zan-builtins.js');
const now=()=>Math.round(performance.now());
async function until(fn,timeout=5000) {
  const end=now()+timeout;
  do { const value=await fn(); if (value) return value; await sleep(35); } while (now()<end);
  return null;
}
function observe(page) {
  const requests=new Map(),pending=new Set();
  // Request/response events can share a millisecond. Reading JSON in Node
  // finishes independently of the editor receiving the acknowledgement.
  let order=0;
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('request',req=>{
    if (!req.url().endsWith('/api/rpc') || req.method()!=='POST') return;
    const {method,params}=req.postDataJSON();
    if (!/^wb_lsp_(open|change|complete|signature|definition|references)$/.test(method) &&
        !(guard && method==='wb_lsp_inlay_hints') &&
        !(library && (/^wb_lsp_/.test(method) || method==='wb_write_file')) &&
        !(mixed && /^wb_lsp_(prepare_rename|rename)$/.test(method)) &&
        !(closePartial && method==='wb_lsp_close') &&
        !((discardPartial || mixed) && /^wb_(lsp_save|lsp_save_batch|write_file)$/.test(method))) return;
    const p=typeof params==='string'?JSON.parse(params || '{}'):params || {};
    if (library && !p.path && !p.warmFile && !/^wb_(lsp_save_batch|write_file)$/.test(method)) return;
    const r={id:report.rpc.length,method,started:now(),requestOrder:++order,params:p};
    if (p.line!==undefined) r.point={path:p.path,line:p.line+1,column:p.character+1};
    requests.set(req,r); report.rpc.push(r);
  });
  page.on('response',response=>{
    const task=(async()=>{
      const req=response.request(), script=path.basename(new URL(req.url()).pathname);
      if (req.resourceType()==='script' && scripts.includes(script)) {
        const bytes=await response.body();
        report.scripts[script]=hash(bytes);
        assert.ok(assets==='source'?bytes.equals(fs.readFileSync(path.resolve(__dirname,'../web',script))):
          read('bin/web_assets.bin').includes(bytes.map(b=>b^0xa5)),`Unexpected script ${script}`);
      }
      const r=requests.get(req);
      if (!r) return;
      r.received=now(); r.responseOrder=++order;
      r.response=await response.json(); r.ended=now();
      fs.appendFileSync(path.join(output,'rpc.jsonl'),JSON.stringify(r)+'\n');
    })().catch(e=>report.errors.push(String(e)));
    pending.add(task);task.finally(()=>pending.delete(task));
  });
  return ()=>Promise.all([...pending]);
}
function cases(dirty) {
  if (partial) return ['int','string'].map(type=>{
    const numeric=type==='int', argument=numeric?'1':'"x"', param=numeric?'id':'code';
    const call=at(`p.Pick(${argument})`,2);
    const declaration=numeric || scenario==='partial-single' ? product : more;
    return {v:`pick-${type}`,pick:true,type,param,call,hint:shift(call,`Pick(${argument}`.length),
      target:point(declaration,`Pick(${type} ${param})`)};
  });
  return (hot?['a']:['a','b']).map(v=>{
    const isColor=dirty || v==='b',type=isColor?'string':'int',p=isColor?color:stock;
    const call=at(`Show(${v}.Key)`),save=at(`${v}.Save`,2);
    return {v,type,good:isColor?'Color':'Stock',bad:isColor?'Stock':'Color',save,call,
      hint:shift(call,`Show(${v}.Key`.length),saveDecl:point(p,'Save'),showDecl:show[type],
      typeUse:hot?null:at(`Item ${v}`),typeDecl:hot?null:point(p,'class Item',6)};
  });
}

// Require a complete small list. A recycled or clipped row cannot establish absence.
function widget(kind) {
  const visible=el=>{
    const r=el?.getBoundingClientRect();
    return !!(r?.width && r.height && getComputedStyle(el).visibility==='visible' &&
      r.left>=-1 && r.top>=-1 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1);
  };
  if (kind==='signature') {
    const box=document.querySelector('.parameter-hints-widget.visible .signature');
    if (!visible(box)) return null;
    return {text:box.innerText,active:box.querySelector('.parameter.active')?.innerText};
  }
  const list=document.querySelector('.suggest-widget.visible .monaco-list');
  if (!visible(list)) return null;
  const bounds=list.getBoundingClientRect();
  const inside=el=>{
    const rect=el?.getBoundingClientRect();
    return visible(el) && rect.top>=bounds.top-1 && rect.bottom<=bounds.bottom+1 &&
      rect.left>=bounds.left-1 && rect.right<=bounds.right+1;
  };
  const rows=[...list.querySelectorAll('.monaco-list-row')].map(el=>{
    const name=el.querySelector('.label-name'), detail=el.querySelector('.details-label');
    return {name:inside(name)?name.innerText.trim():null,detail:detail?.textContent.trim(),
      visibleDetail:inside(detail)?detail.innerText.trim():null,focused:el.classList.contains('focused'),
      size:Number(el.getAttribute('aria-setsize'))};
  });
  const height=list.querySelector('.monaco-list-rows')?.offsetHeight;
  const ed=monaco.editor.getEditors()[0], model=ed.getModel(), pos=ed.getPosition();
  const cursor={path:ZanEditor.getActivePath(),line:pos.lineNumber,column:pos.column,model:model.id,version:model.getVersionId()};
  return {cursor,labels:rows.map(r=>r.name),rows,full:height>0 && height<=list.clientHeight+1 &&
    rows.length>0 && rows.every(r=>r.name && (!r.size || r.size===rows.length))};
}
function localSnapshot(c) {
  const m=monaco.editor.getEditors()[0].getModel();
  const pos=p=>new monaco.Position(p.line,p.column);
  const site=s=>s && ({path:s.path,line:s.line,column:s.column,name:s.name,signature:s.signature});
  const sym=p=>site(ZanRelations.at(p)?.symbol);
  const hints=c.hint && ZanIntelliSense.provideSignatureHelp(monaco,m,pos(c.hint));
  const suggestions=ZanIntelliSense.provideCompletions(monaco,m,pos(c.pick?c.call:c.save),[]).suggestions;
  const snapshot={revision:ZanRelations.revision,labels:suggestions.map(s=>s.label.label||s.label),
    keyDetail:suggestions.find(s=>(s.label.label||s.label)==='Key')?.detail,
    save:c.save && sym(c.save),call:sym(c.call),type:c.typeUse && sym(c.typeUse),
    signature:hints?.value.signatures[hints.value.activeSignature]?.label,parameter:hints?.value.activeParameter};
  if (c.pick || c.mixed) snapshot.definitions=ZanIntelliSense.definitionAt(m,pos(c.call)).map(site);
  hints?.dispose();
  return snapshot;
}
function referencePanel() {
  const target=document.querySelector('#referenceTarget');
  return {enabled:!target.disabled,title:target.title,label:target.textContent,
    summary:document.querySelector('#referenceSummary').innerText,count:document.querySelector('#referenceCount').innerText,
    rows:[...document.querySelectorAll('#editorReferenceResults .search-hit-item')].map(el=>({
      path:el.dataset.path,line:+el.dataset.line,column:+el.dataset.col,match:el.querySelector('mark')?.innerText,
      code:el.querySelector('code')?.innerText,caller:el.querySelector('.ref-caller')?.innerText}))};
}
function changeText(before,p) {
  if (!p.range) return p.content;
  const offset=({line,character})=>before.split('\n').slice(0,line).reduce((n,l)=>n+l.length+1,character);
  return before.slice(0,offset(p.range.start))+p.content+before.slice(offset(p.range.end));
}
const lastWrite=p=>report.rpc.findLast(r=>r.params.path===p && /^wb_lsp_(open|change)$/.test(r.method) &&
  r.response?.ok && r.response.version>0);
const locations=r=>r?.response?.locations?.map(l=>({path:l.path||l.fullPath,line:l.range.start.line+1,column:l.range.start.character+1}));
async function exercise(page,url) {
  page.setDefaultTimeout(12000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(p=>window.ZanEditor?.getActivePath()===p && window.monaco?.editor.getEditors()[0]?.getModel(),
    library?.app || 'src/App.zan');
  await page.locator('#btnModeEditor').click();
  await page.locator('#lspStatusBadge.lsp-ready').waitFor({state:'attached',timeout:45000});
  assert.ok(await until(()=>scripts.every(s=>report.scripts[s])),'Missing script hash');
  // Loading a local package can replace the first ready server session.
  if (scenario==='library-package') assert.ok(await until(()=>page.evaluate(async name=>{
    const s=await zan.invoke('wb_lsp_status',{});
    return s.running && s.warmed && s.packages?.includes(name);
  },require('./editor.library-scope.cjs').name),15000),'Package session not ready');
  const h=report.workspace=await page.evaluate(async()=>{
    const {rootPath,sdkRoot,zancPath,lspPath}=await zan.invoke('wb_workspace_info',{});
    const {warmed,running,workspaceRoot,incrementalSync}=await zan.invoke('wb_lsp_status',{});
    return {rootPath,sdkRoot,zancPath,lspPath,warmed,running,workspaceRoot,incrementalSync};
  });
  assert.ok(h.running && h.warmed);
  for (const [actual,want] of [[h.rootPath,root],[h.workspaceRoot,root],[h.sdkRoot,sdk],[h.zancPath,tool('zanc')],[h.lspPath,tool('zan-lsp')]]) {
    assert.equal(fs.realpathSync(actual).toLowerCase(),fs.realpathSync(want).toLowerCase());
  }
  const ids={};
  const active=p=>page.waitForFunction(p=>ZanEditor.getActivePath()===p,p);
  const key=k=>page.keyboard.press(k);
  const button=p=>page.locator(`#editorTabsBar .editor-tab[data-path="${p}"]`);
  const tab=async p=>{await button(p).click();await active(p);};
  const place=p=>page.evaluate(({path,line,column})=>{
    const ed=monaco.editor.getEditors()[0];
    if (ZanEditor.getActivePath()!==path) throw Error('Unexpected tab '+ZanEditor.getActivePath());
    ed.setPosition({lineNumber:line,column});ed.revealLineInCenterIfOutsideViewport(line);ed.focus();
  },p);
  const files=library ? [] : partial || mixed ? Object.keys(sources).filter(p=>p!=='src/App.zan') : [stock,color,...(hot?[factory]:[]),pageFile];
  async function openModel(p) {
    await page.evaluate(p=>ZanEditor.openFile(p),p);await active(p);
    ids[p]=await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id);
  }
  for (const p of files) {
    if (outside && p===more) continue; // First observe the workspace listing without opening tests/.
    // The inlay provider has a workspace-wide 300 ms gate. Let the previous
    // tab finish before measuring the single real opening of the caller.
    if (guard && p===pageFile) {
      const opened=now();
      assert.ok(await until(()=>{
        const last=report.rpc.findLast(r=>r.method==='wb_lsp_inlay_hints');
        return (!last || last.ended) && now()-Math.max(opened,last?.started??0)>300;
      },5000),'Prior inlay request did not settle');
    }
    await openModel(p);
    assert.ok(await until(()=>lastWrite(p)?.params.content===sources[p],12000),`Missing open acknowledgement ${p}`);
  }
  const checkModels=async (dirty,wanted=expected(dirty),capture=false)=>{
    const state=await page.evaluate(({ids,wanted,sources,capture})=>{
      const models={},versions={},dirty=[];
      for (const [p,id] of Object.entries(ids)) {
        const model=monaco.editor.getModels().find(m=>m.id===id);
        if (!model || model.getValue()!==wanted[p] || ZanEditor.isFileDirty(p)!==(wanted[p]!==sources[p]))
          throw Error('Changed model, contents or dirty state: '+p);
        if (capture) {
          models[p]=model.getValue();
          versions[p]=model.getVersionId();
          if (ZanEditor.isFileDirty(p)) dirty.push(p);
        }
      }
      if (capture) {
        const ed=monaco.editor.getEditors()[0];
        return {models,versions,dirty,active:ZanEditor.getActivePath(),model:ed.getModel().id,focus:ed.hasTextFocus()};
      }
    },{ids,wanted,sources,capture});
    assert.deepEqual(checkDisk(),meta.disk);
    return state;
  };
  const indexed=dirty=>page.waitForFunction(want=>Object.entries(want).every(([p,text])=>ZanRelations.sourceOf(p)===text),expected(dirty));
  let stage;
  const shot=name=>mixed && !guard && !['v-complete','v-pick','v-refs','rename','applied','undone'].includes(name) &&
    !(generic && ['v-save','u-refs'].includes(name)) ? null :
    page.screenshot({path:path.join(output,`${stage.phase}-${name}.png`)});
  const check=(layer,ok,what)=>{
    const item={layer,what,pass:!!ok};
    stage.checks.push(item);
    if (!ok) {
      report.failures.push({phase:stage.phase,...item});
      console.error('FAIL',stage.phase,layer,what);
    }
  };
  const query=(method,p,start)=>report.rpc.slice(start).findLast(r=>r.method==='wb_lsp_'+method && same(r.point,p));
  async function native(method,p,start,name) {
    // Only count traffic emitted by this UI operation, never a direct test RPC.
    await until(()=>query(method,p,start)?.response,3500);
    const r=query(method,p,start);
    stage.native[name]=r?.id ?? null;
    check('rpc',r?.response?.ok && r.params.documentVersion>0 &&
      r.params.documentVersion===lastWrite(p.path)?.response.version,`${name} versioned ${method}`);
    return r;
  }
  const position=(c,kind)=>kind==='complete'?(c.pick?c.call:c.save):c.hint;
  const shortcut=kind=>kind==='complete'?'Control+Space':'Control+Shift+Space';
  const visible=async kind=>await until(async()=>{
    const result=await page.evaluate(widget,kind);
    return kind==='complete'?result?.full && result:result?.text && result;
  },2500);
  const checkList=(box,c,name)=>{
    check('Monaco',visibleMembers(box,c),outside?`${name} Stock and Pick without Color`:c.pick?`${name} Stock, Color and Pick`:
      `${name} ${c.good} without ${c.bad}${hot?`, Key ${c.type}`:''}`);
  };
  async function checkKeyDetail(box,c,name) {
    // Monaco only displays the focused row's detail. Color can sort before
    // Key locally. Do not move selection until both original samples are saved.
    const row=box?.rows.findIndex(r=>r.name==='Key'), focus=box?.rows.findIndex(r=>r.focused);
    if (box?.full && row>=0 && focus>=0 && row!==focus) {
      for (let n=0;n<Math.abs(row-focus);n++) await key(row>focus?'ArrowDown':'ArrowUp');
      box=stage.ui[name].focusedKey=await page.evaluate(widget,'complete');
      await shot(name+'-key');
    }
    const detail=box?.rows.find(r=>r.name==='Key')?.visibleDetail;
    check('Monaco',visibleMembers(box,c) && [c.type,localKey(c)].includes(detail),`${name} visible Key ${c.type}`);
  }
  async function popup(c,kind,reopen=false) {
    const name=`${c.v}-${kind}${reopen?'-reopen':''}`, p=position(c,kind);
    // Escape followed by the shortcut, without resetting the cursor or focus.
    if (!reopen) await place(p);
    const start=report.rpc.length;
    if (reopen) stage.quick.reopenIndex=start;
    await key(shortcut(kind));
    const first=await visible(kind);
    if ((hot || targetDir || mixed) && kind==='complete') checkList(first,c,`${name} first`);
    // A same-position reopen may reuse the first request. Audit both together
    // after sampling the UI, before switching tabs for a fresh query.
    const reuse=reopen && kind==='complete';
    const rpc=reuse ? null : await native(kind,p,start,name);
    if (kind==='complete') await sleep(300);
    const current=await page.evaluate(widget,kind);
    stage.ui[name]={first,current};
    await shot(name);
    if (kind==='complete') {
      checkList(current,c,name);
      if (generic) check('Monaco',[first,current].every(box=>same(box?.cursor,p) &&
        box.cursor.model===ids[pageFile] && box.cursor.version===first.cursor.version),`${name} same caller and cursor`);
      if (reuse) {
        const original=stage.quick.first?.cursor;
        check('Monaco',original && [original,first?.cursor,current?.cursor].every(pos=>
          same(pos,p) && pos.model===ids[p.path] && pos.version===original.version),`${name} unchanged caller and cursor`);
        stage.native[name]=query(kind,p,start)?.id ?? 'no new request on same-position reopen';
      } else check('LSP',serverMembers(rpc?.response?.items,c),hot?`${name} Key ${c.type}`:name);
      if (hot) await checkKeyDetail(current,c,name);
    } else {
      check('Monaco',signature(current?.text,c) && !!current?.active,`${name} ${c.pick?'Pick':'Show'}(${c.type})`);
      check('LSP',serverSignature(rpc?.response?.result,c),name);
    }
    await key('Escape');
    await page.waitForFunction(kind=>!document.querySelector(kind==='complete'?'.suggest-widget.visible':'.parameter-hints-widget.visible'),kind);
  }
  async function definition(name,from,target) {
    const p=shift(from);
    await place(p);
    const start=report.rpc.length;
    await key('F12');
    const r=await native('definition',p,start,name);
    await until(()=>page.evaluate(p=>{
      const ed=monaco.editor.getEditors()[0];
      return ZanEditor.getActivePath()!==p.path || ed.getPosition().lineNumber!==p.line || !!document.querySelector('.peekview-widget');
    },p),2500);
    const dest=stage.ui[name]=await page.evaluate(()=>{
      const pos=monaco.editor.getEditors()[0].getPosition();
      return {path:ZanEditor.getActivePath(),line:pos.lineNumber,column:pos.column,peek:!!document.querySelector('.peekview-widget')};
    });
    check('Monaco',same(dest,target===null?p:target) && !dest.peek,`${name} F12`);
    check('LSP',sameSet(locations(r),target===null?[]:[target]),`${name} F12`);
    await shot(name);
    await key('Escape');
    if (dest.path!==pageFile) await tab(pageFile);
  }
  async function references(name,decl,word,targets,expectedLabel,from=decl,texts=sources) {
    if (from.path!==pageFile) await tab(from.path);
    const p=shift(from);
    await place(p);
    const start=report.rpc.length;
    await key('Shift+F12');
    // The pinned reference query uses the beginning of the word, not the cursor inside it.
    const r=await native('references',from,start,name);
    await until(async()=>{
      const v=await page.evaluate(referencePanel);
      return v.enabled && v.summary && v.title.endsWith(`${decl.path}:${decl.line}`);
    },2500);
    const view=stage.ui[name]=await page.evaluate(referencePanel);
    expectedLabel ??= word==='Show'?`Page.Show(${name.slice('show-'.length)})`:word==='Save'?'.Save()':word;
    check('Monaco',view.enabled && view.label.endsWith(expectedLabel) && view.title.endsWith(`${decl.path}:${decl.line}`) &&
      view.count===String(targets.length) && view.summary.includes(`${targets.length} 处引用`) &&
      sameSet(view.rows,targets) && view.rows.every(row=>row.match===word &&
        texts[row.path].split('\n')[row.line-1].trim()===row.code.trim()),`${name} Shift+F12`);
    check('LSP',r?.params.includeDeclaration===false && sameSet(locations(r),targets),`${name} Shift+F12`);
    const sites=stage.local[name]=await page.evaluate(p=>{
      const data=ZanRelations.at(p);
      return (data?.typeSites || data?.incoming?.map(e=>e.site))?.map(({path,line,column})=>({path,line,column}));
    },decl);
    check('index',sameSet(sites,targets),`${name} reference ownership`);
    await shot(name);
    if (from.path!==pageFile) await tab(pageFile);
  }
  async function quickSwitch(c,dirty,kind) {
    await tab(factory);
    const edit=point(factory,getter('StockRow'));
    await page.evaluate(({line,column,length,dirty})=>{
      const ed=monaco.editor.getEditors()[0];
      ed.focus();ed.pushUndoStop();
      if (dirty) ed.setSelection(new monaco.Range(line,column,line,column+length));
    },{...edit,length:getter('StockRow').length,dirty});
    const previous=lastWrite(factory);
    const trace=stage.quick={kind,previous:previous.id,started:now()};
    // Typing the closing brace can start a second undo group. Make the fixture
    // replacement a single Monaco operation, then exercise real Ctrl+Z below.
    if (dirty) await page.evaluate(text=>{
      const ed=monaco.editor.getEditors()[0];
      if (!ed.executeEdits('semantic-parity',[{range:ed.getSelection(),text}])) throw Error('Getter edit rejected');
      ed.pushUndoStop();
    },getter('ColorRow'));
    else await key('Control+z');
    trace.edited=now();
    await tab(pageFile);
    const p=position(c,kind);
    await place(p);
    trace.startIndex=report.rpc.length;
    trace.requested=now();
    await key(shortcut(kind));
    trace.keySent=now();
    trace.first=await visible(kind);
    trace.sampled=now();
    if (kind==='complete') checkList(trace.first,c,'immediate first');
    else check('Monaco',signature(trace.first?.text,c) && !!trace.first?.active,`immediate first Show(${c.type})`);
    const text=expected(dirty)[factory];
    const ack=await until(()=>report.rpc.find(r=>r.id>previous.id && r.params.path===factory &&
      /^wb_lsp_(open|change)$/.test(r.method) && r.response?.ok && r.response.version>previous.response.version &&
      (!r.params.range || r.params.baseVersion===previous.response.version) &&
      changeText(expected(!dirty)[factory],r.params)===text),12000);
    assert.ok(ack,'Missing acknowledged factory edit or undo');
    trace.ack=ack.id;
    trace.beforeAck=trace.keySent<ack.received;
    trace.beforeWrite=trace.keySent<ack.started;
    trace.firstBeforeAck=trace.sampled<ack.received;
    check('timing',trace.beforeAck,`${kind} shortcut before factory acknowledgement`);
    await indexed(dirty);
    trace.indexed=now();
    await checkModels(dirty);
    const early=query(kind,p,trace.startIndex);
    if (early) await until(()=>early.response,3500);
    trace.rpc=early?.id ?? null;
    // Keep the popup open through the acknowledgement and second paint, without changing the caller.
    await sleep(350);
    trace.settled=await page.evaluate(widget,kind);
    trace.settledAt=now();
    await shot(`immediate-${kind}`);
    if (kind==='complete') checkList(trace.settled,c,'open after dependency sync');
    else check('Monaco',signature(trace.settled?.text,c) && !!trace.settled?.active,`open ${kind} after dependency sync`);
    await key('Escape');
    await page.waitForFunction(kind=>!document.querySelector(kind==='complete'?'.suggest-widget.visible':'.parameter-hints-widget.visible'),kind);
    await popup(c,kind,true);
    // Monaco can correct an obsolete activeSignature locally. Audit the raw
    // first response and every retry even if the subsequent reopen succeeds.
    const reads=report.rpc.slice(trace.startIndex).filter(r=>r.method==='wb_lsp_'+kind && same(r.point,p));
    const operation=kind==='complete'?'completion':'signature';
    trace[operation+'s']=reads.map(r=>r.id);
    check('timing',reads.some(r=>r.id<trace.reopenIndex) && reads.every(r=>ack.responseOrder<r.requestOrder),
      `Factory acknowledgement precedes all Page ${operation}s, including the first open`);
    const version=lastWrite(p.path)?.response.version;
    for (const r of reads) {
      // popup() already checked the version and overload of this exact response.
      if (kind==='signature' && r.id===stage.native[`${c.v}-signature-reopen`]) continue;
      if (!r.response) await until(()=>r.response,3500);
      check('rpc',r.response?.ok && version>0 && r.params.documentVersion===version,`${operation} ${r.id} caller version`);
      if (kind==='complete') check('LSP',serverMembers(r.response?.items,c),`completion ${r.id} ${c.good}, Key ${c.type}`);
      else check('LSP',serverSignature(r.response?.result,c),`signature ${r.id} active Show(${c.type}) at parameter 0`);
    }
    // Force a real tab transition so the independent fresh query cannot be a cached response.
    await tab(stock);await tab(pageFile);
  }

  if (library) {
    await library.exercise({page,report,sources,openModel,tab,place,key,ids,checkModels,checkDisk,until,changeText,lastWrite,
      visible,widget,referencePanel,sameSet,shift,native,shot,check,save,root,sleep,
      begin(phase) {
        stage={phase,ui:{},local:{},native:{},checks:[]};
        report.stages.push(stage);
        return stage;
      }});
    return;
  }
  if (mixed) {
    const {router,catalog}=mixed;
    if (guard) return mixed.exercise({page,report,sources,point,shift,ids,tab,place,key,until,lastWrite,changed,sync,
      native,widget,visible,shot,check,checkModels,checkDisk,save,begin(phase) {
        stage={phase,ui:{},local:{},native:{},checks:[]};
        report.stages.push(stage);
        return stage;
      }});
    const probes=overloadProbes();
    const {call,target}=probes[0];
    const callerVersion=()=>page.evaluate(()=>monaco.editor.getEditors()[0].getModel().getVersionId());
    let initial=await callerVersion();
    async function changed(path,before,oldText,newText) {
      const ack=await until(()=>report.rpc.find(r=>r.id>before.id && r.params.path===path &&
        r.method==='wb_lsp_change' && r.response?.ok && r.response.version>before.response.version &&
        (!r.params.range || r.params.baseVersion===before.response.version) &&
        changeText(oldText,r.params)===newText),12000);
      assert.ok(ack,`Missing ${stage.phase} acknowledgement for ${path}`);
      return ack.id;
    }
    function sync(want) {
      return page.waitForFunction(src=>Object.entries(src).every(([p,s])=>ZanRelations.sourceOf(p)===s),want);
    }
    // Only observe editor decorations. A correct result needs neither an LSP
    // highlight request nor a particular provider implementation.
    async function inspectHighlights(foreign) {
      const snapshot=()=>page.evaluate(()=>{
        const ed=monaco.editor.getEditors()[0], m=ed.getModel(), pos=ed.getPosition();
        const marks=m.getAllDecorations().filter(d=>/^wordHighlight(?:Text|Strong)?$/.test(d.options.className))
          .map(({range:r})=>[r.startLineNumber,r.startColumn,r.endLineNumber,r.endColumn,m.getValueInRange(r)]);
        return {model:m.id,focus:ed.hasTextFocus(),line:pos.lineNumber,column:pos.column,
          marks:[...new Map(marks.map(mark=>[mark.join(':'),mark])).values()].sort((a,b)=>a[0]-b[0] || a[1]-b[1])};
      });
      for (const probe of probes) for (const [field,word] of [['call','Pick'],['save','Save']]) {
        const p=probe[field], name=probe.v+'-'+word;
        // Monaco reuses the previous matches if the cursor stays in a highlighted
        // range. Leave the word before each independent keyboard movement.
        await place({...p,column:2});
        await key('ArrowLeft');
        const cleared=await until(async()=>!(await snapshot()).marks.length,1500);
        await place(p);
        await key('ArrowRight');
        let actual;
        await until(async()=>{
          actual=await snapshot();
          return actual.marks.some(([line,column])=>line===p.line && column===p.column);
        },2500);
        const expected=(foreign?probes:[probe]).map(({[field]:s})=>[s.line,s.column,s.line,s.column+word.length,word]);
        stage.ui[name]={cleared:!!cleared,expected,actual};
        check('Monaco',cleared && actual.focus && actual.model===ids[pageFile] &&
          actual.line===p.line && actual.column===p.column+1 &&
          JSON.stringify(actual.marks)===JSON.stringify(expected),name+' exact highlights');
      }
    }
    async function inspectBindings(wanted,exactName='Pick',foreign=false) {
      if (highlightOnly) return inspectHighlights(foreign);
      const qualified=wanted[router].includes('Screen.Item');
      const item=qualified?'Screen.Item':'Item';
      const formal=generic?`List<${item}>`:item;
      const second=wanted[router].includes('Pick(List<Catalog.Item>')?'List<Catalog.Item>':'object';
      for (const probe of probes) {
        // Both calls bind to object in the foreign namespace controls. Query
        // references from BOTH declarations, including the now unused one.
        const c=foreign && probe.v==='v' ? {...probes[1],v:'v',call:probe.call,save:probe.save} : probe;
        const name=probe.v==='u'?'Pick':exactName;
        const type=probe.v==='u'?second:formal;
        const s=stage.local[c.v]=await page.evaluate(localSnapshot,c);
        check('index',members(s.labels,c),c.v+' completion');
        check('index',same(s.call,c.target) && sameSet(s.definitions,[c.target]) && same(s.save,c.saveDecl),`${c.v} ${name} and Save`);
        if (generic || report.rename) check('index',s.call?.name===name && s.call.signature===`(${foreign?'object':type})`,c.v+' exact signature');
        await popup(c,'complete');
        await definition(c.v+'-pick',c.call,c.target);
        await definition(c.v+'-save',c.save,c.saveDecl);
        const calls=foreign ? (probe.v==='u'?probes.map(p=>p.call):[]) : [probe.call];
        await references(c.v+'-refs',probe.target,name,calls,`Router.${name}(${type})`,probe.target,wanted);
      }
    }
    async function genericControl(variant,original) {
      const [,input,fallback=false]=mixed.variants.find(([id])=>id===variant);
      assert.equal(fallback,variant!=='two-lists');
      const paths=variant==='two-lists'?[router,pageFile]:[pageFile];
      assert.deepEqual({...original,...Object.fromEntries(paths.map(p=>[p,input[p]]))},input);
      // Keep the two call sites and both declaration positions fixed. The
      // two-lists control also changes the second formal in the other tab.
      for (const {call,save,target} of probes) for (const pos of [call,save,target]) {
        const text=input[pos.path].split('\n')[pos.line-1];
        assert.equal(text.slice(pos.column-1,pos.column+3),pos===save?'Save':'Pick');
      }
      for (const undo of [false,true]) {
        const phase=undo?'undo-'+variant:variant;
        stage={phase,ui:{},local:{},native:{},checks:[]};report.stages.push(stage);
        const [old,want]=undo?[input,original]:[original,input];
        for (const p of undo?[...paths].reverse():paths) {
          const before=lastWrite(p);
          await tab(p);
          await place(p===pageFile?call:target);
          if (undo) await key('Control+z');
          else await page.evaluate(({from,to})=>{
            const ed=monaco.editor.getEditors()[0], model=ed.getModel();
            if (model.getValue()!==from) throw Error('Unexpected source before generic edit');
            const a=from.split('\n'), b=to.split('\n');
            const first=b.findIndex((text,i)=>text!==a[i]), last=b.findLastIndex((text,i)=>text!==a[i]);
            if (a.length!==b.length || first<0) throw Error('Unexpected generic fixture layout');
            const range=new monaco.Range(first+1,1,last+1,model.getLineMaxColumn(last+1));
            ed.pushUndoStop();
            if (!ed.executeEdits('semantic-parity',[{range,text:b.slice(first,last+1).join('\n')}]))
              throw Error('Generic edit rejected');
            ed.pushUndoStop();
          },{from:old[p],to:want[p]});
          stage.native[p]=await changed(p,before,old[p],want[p]);
        }
        await tab(pageFile);
        await sync(want);
        await checkModels(false,want);
        const version=await callerVersion();
        await inspectBindings(want,'Pick',fallback && !undo);
        await checkModels(false,want);
        assert.equal(await callerVersion(),version);
        stage.disk=checkDisk();
        save('report.json',report);
        console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
      }
    }
    // The dedicated F2 run starts from a fresh workspace and builds its own
    // dirty collision below. The complete run still gates application on every
    // preceding check, including all raw server results.
    if (renameOnly) {
      await sync(sources);
      await checkModels(false);
    }
    let previous=sources;
    for (const [phase,wanted,path] of renameOnly ? [] : mixed.stages) {
      stage={phase,ui:{},local:{},native:{},checks:[]};report.stages.push(stage);
      if (path) {
        const before=lastWrite(path);
        await tab(path);
        const undo=phase.startsWith('undo-');
        await page.evaluate(({undo,find,text})=>{
          const ed=monaco.editor.getEditors()[0];
          ed.focus();
          if (undo) return;
          const matches=ed.getModel().findMatches(find,false,false,true,null,false);
          if (matches.length!==1) throw Error('Expected one edit site');
          ed.pushUndoStop();
          if (!ed.executeEdits('semantic-parity',[{range:matches[0].range,text}])) throw Error('Edit rejected');
          ed.pushUndoStop();
        },{undo,find:path===catalog?'Row':'Screen.Item',text:'Item'});
        if (undo) await key('Control+z');
        await tab(pageFile);
        // Measure steady-state ownership independently of the hot-switch timing test.
        stage.native.edit=await changed(path,before,previous[path],wanted[path]);
      }
      await sync(wanted);
      await checkModels(false,wanted);
      await inspectBindings(wanted);
      if (!highlightOnly) {
        await previewRename(wanted);
        await key('Escape');
        await page.waitForFunction(()=>!document.querySelector('#extractDialog').open && monaco.editor.getEditors()[0].hasTextFocus());
      }
      await checkModels(false,wanted);
      assert.equal(await callerVersion(),initial);
      stage.disk=checkDisk();
      previous=wanted;
      save('report.json',report);
      console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
      if (generic && (phase==='collision' || phase==='both')) {
        await genericControl(phase==='collision'?'foreign':'foreign-short',wanted);
        if (phase==='collision') await genericControl('two-lists',wanted);
        initial=await callerVersion();
      }
    }
    if (highlightOnly) {
      assert.equal(report.stages.length,11);
      assert.ok(report.stages.every(s=>s.checks.length===4));
      return;
    }
    async function previewRename(wanted) {
      await place(shift(call));
      const start=report.rpc.length;
      await key('F2');
      const input=page.locator('#extractName');
      assert.equal(await input.inputValue(),'Pick');
      await input.fill('Choose');
      await key('Enter');
      await page.waitForFunction(()=>document.querySelector('#extractMessage.error') ||
        document.querySelector('#extractApply').textContent==='应用重命名');
      const preview=stage.ui.rename=await page.evaluate(()=>({
        message:document.querySelector('#extractMessage').innerText,
        rows:[...document.querySelectorAll('#extractPreview .rename-file')].map(el=>({
          path:el.querySelector('summary').textContent.split('  ·')[0],
          after:[...el.querySelectorAll('.extract-add')].map(row=>row.textContent.trim())
        }))
      }));
      await shot('rename');
      const prep=await native('prepare_rename',call,start,'prepare');
      const plan=await native('rename',call,start,'rename');
      const edits=plan?.response?.files?.flatMap(f=>f.edits.map(e=>({path:f.path,line:e.range.start.line+1,
        column:e.range.start.character+1,text:e.newText})));
      check('LSP',prep?.response?.result && sameSet(edits,[target,call]) && edits.every(e=>e.text==='Choose'),'F2 exact edit set');
      check('Monaco',preview.rows.length===2 && [target,call].every(p=>preview.rows.some(row=>
        row.path===p.path && row.after.length===1 &&
        row.after[0]===`${p.line}  ${wanted[p.path].split('\n')[p.line-1].replace('Pick','Choose')}`)),'F2 exact preview');
      return plan?.response?.files;
    }

    // Preserve the five preview/cancel stages and their original 180 checks.
    // Recreate the collision, this time with unsaved input in the caller too.
    assert.deepEqual(report.failures,[]);
    const {renamed}=mixed;
    const draft=generic?{...mixed.stages[1][1],[pageFile]:sources[pageFile]+mixed.input}:mixed.draft;
    const group=report.rename={};
    const begin=phase=>stage=group[phase]={phase,ui:{},local:{},native:{},checks:[]};
    const capture=async want=>{
      const state=await checkModels(false,want,true);
      assert.equal(state.active,pageFile);
      assert.equal(state.model,ids[pageFile]);
      assert.ok(state.focus);
      stage.disk=checkDisk();
      return state;
    };
    begin('apply-preview');
    const start=report.rpc.length;
    for (const p of [catalog,pageFile]) {
      const before=lastWrite(p);
      await tab(p);
      await page.evaluate(isCatalog=>{
        const ed=monaco.editor.getEditors()[0], m=ed.getModel();
        ed.focus();
        ed.pushUndoStop();
        if (isCatalog) ed.setSelection(m.findMatches('Row',false,false,true,null,false)[0].range);
        else ed.setPosition(m.getPositionAt(m.getValueLength()));
      },p===catalog);
      await page.keyboard.insertText(p===catalog?'Item':mixed.input);
      await page.waitForFunction(text=>monaco.editor.getEditors()[0].getValue()===text,draft[p]);
      await page.evaluate(()=>monaco.editor.getEditors()[0].pushUndoStop());
      stage.native[p]=await changed(p,before,sources[p],draft[p]);
    }
    await sync(draft);
    group.before=await capture(draft);
    const plan=await previewRename(draft);
    // Never apply a partial, extra or misdirected edit, even in the fixture.
    assert.ok(stage.checks.every(c=>c.pass),stage.ui.rename.message);
    assert.match(stage.ui.rename.message,/2 个文件 · 2 处修改/);
    assert.ok(plan.length===2 && plan.every(f=>f.edits.length===1 && f.edits.every(({range:{start,end}})=>
      end.line===start.line && end.character===start.character+'Pick'.length)));
    assert.deepEqual((await checkModels(false,draft,true)).versions,group.before.versions);
    save('report.json',report);
    for (const [phase,old,want,word] of [['applied',draft,renamed,'Choose'],['undone',renamed,draft,'Pick']]) {
      begin(phase);
      const before=[pageFile,router].map(p=>[p,lastWrite(p)]);
      if (phase==='applied') {
        await key('Enter');
        await page.waitForFunction(()=>!document.querySelector('#extractDialog').open && monaco.editor.getEditors()[0].hasTextFocus());
      } else {
        await place(shift(call));
        await key('Control+z'); // One user undo must restore both models.
      }
      await page.waitForFunction(text=>monaco.editor.getEditors()[0].getValue()===text,want[pageFile]);
      const snapshot=await capture(want);
      Object.assign(stage,snapshot);
      assert.equal(snapshot.versions[catalog],group.before.versions[catalog]);
      for (const [p,prev] of before) stage.native[p]=await changed(p,prev,old[p],want[p]);
      await sync(want);
      await shot(phase);
      await inspectBindings(want,word);
      await checkModels(false,want);
      save('report.json',report);
      console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
    }
    assert.deepEqual(group.undone.models,group.before.models);
    assert.deepEqual(group.undone.dirty,group.before.dirty);
    assert.ok(!report.rpc.slice(start).some(r=>r.method==='wb_write_file' || r.method==='wb_lsp_save' ||
      (r.method==='wb_lsp_save_batch' && r.params.op!=='inspect')),'Unexpected save during rename or undo');
    return;
  }

  if (targetDir) {
    const [number,text]=cases(false);
    const fields=[{word:'Stock',decl:point(product,'Stock')},{word:'Color',decl:point(more,'Color')}];
    const isString=s=>/\bPick\s*\(\s*string\b/.test(s);
    for (const phase of outside?['listed','opened']:['included']) {
      stage={phase,more,ui:{},local:{},native:{},checks:[]};
      report.stages.push(stage);
      if (phase==='opened') {
        // The independent file remains editable. Its own LSP registration
        // policy must not be a prerequisite for checking queries from src/.
        await openModel(more);
        await tab(pageFile);
      }
      await indexed(false);
      await checkModels(false);
      if (outside) {
        check('fixture',await button(more).count()===(phase==='opened'?1:0),`tests fragment ${phase} before src queries`);
      }
      const allowed=outside?[number]:[number,text];
      for (const c of [number,text]) {
        const s=stage.local[c.v]=await page.evaluate(localSnapshot,c);
        check('index',members(s.labels,c),`${c.v} target members`);
        if (allowed.includes(c)) {
          check('index',sameSet(s.definitions,[c.target]) && same(s.call,c.target) &&
            s.call.signature===`(${c.type})`,`${c.v} definition and binding`);
          check('index',signature(s.signature,c) && s.parameter===0,`${c.v} active signature`);
        } else {
          check('index',!s.definitions.length && !s.call && !isString(s.signature),'no matching string overload in src');
        }
      }
      for (const {word,decl} of fields) {
        const site=at('p.'+word,2), missing=outside && word==='Color';
        const snapshot=stage.local[word]=await page.evaluate(site=>{
          const model=monaco.editor.getEditors()[0].getModel();
          const pos=new monaco.Position(site.line,site.column);
          const loc=s=>s && ({path:s.path,line:s.line,column:s.column});
          return {definitions:ZanIntelliSense.definitionAt(model,pos).map(loc),binding:loc(ZanRelations.at(site)?.symbol)};
        },site);
        check('index',sameSet(snapshot.definitions,missing?[]:[decl]) &&
          (missing?!snapshot.binding:same(snapshot.binding,decl)),`${word} field resolution`);
        if (!missing) await definition(word+'-definition',site,decl);
      }
      // Use distinct cursor positions to require a fresh completion after
      // opening the sibling. A cached list cannot establish server isolation.
      const probe=phase==='listed'?number:text;
      await popup(probe,'complete');
      const boxes=stage.ui[probe.v+'-complete'];
      check('Monaco',[boxes.first,boxes.current].every(b=>same(b?.cursor,probe.call) &&
        b.cursor.model===ids[pageFile]),'completion at original src caller');
      for (const c of allowed) {
        await popup(c,'signature');
        await definition(c.v+'-definition',c.call,c.target);
        await references(c.v+'-refs',c.target,'Pick',[c.call],`Product.Pick(${c.type})`,c.call);
      }
      if (outside) {
        const signatures=report.rpc[stage.native[number.v+'-signature']]?.response?.result?.signatures;
        check('LSP',Array.isArray(signatures) && !signatures.some(s=>isString(s.label)),'no external signature candidate');
        const sites=stage.local.externalIncoming=await page.evaluate(decl=>
          ZanRelations.at(decl)?.incoming?.map(({site:{path,line,column}})=>({path,line,column})),text.target);
        check('index',sameSet(sites,[]),'no src reference owned by tests declaration');
        const name='missing-string-refs';
        await place(shift(text.call));
        const start=report.rpc.length;
        await key('Shift+F12');
        const r=await native('references',text.call,start,name);
        check('LSP',r?.params.includeDeclaration===false && sameSet(locations(r),[]),'no references for invalid string call');
        await until(async()=>(await page.evaluate(referencePanel)).summary,2500);
        const view=stage.ui[name]=await page.evaluate(referencePanel);
        check('Monaco',!view.enabled && view.count==='0' && view.summary.includes('0 处引用') &&
          !view.rows.length,'no declaration or confirmed references for invalid string call');
        await shot(name);
        // A bad jump can open tests/ itself. Only try those jumps after all
        // other observations, and retain the actual destination on failure.
        await definition('missing-Color',at('p.Color',2),null);
        await definition('missing-string',text.call,null);
      }
      await checkModels(false);
      stage.disk=checkDisk();
      save('report.json',report);
      console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
    }
    return;
  }

  if (closePartial) {
    const [number,text]=cases(false);
    const original=sources[more], draft=original.replace('Color','Ghost').replace('Pick','Other');
    const callerVersion=await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().getVersionId());
    const begin=phase=>{
      stage={phase,ui:{},local:{},native:{},checks:[]};
      report.stages.push(stage);
    };
    const restored=labels=>members(labels,text) && !labels.includes('Ghost') && !labels.includes('Other');
    async function callerChecks() {
      // F12 can reopen the closed file and rebuild its index. Take all other
      // samples from the unchanged caller first, including Shift+F12.
      for (const c of [text,number]) {
        const s=stage.local[c.v]=await page.evaluate(localSnapshot,c);
        check('index',restored(s.labels),c.v+' original members only');
        check('index',sameSet(s.definitions,[c.target]),c.v+' unique definition');
        check('index',same(s.call,c.target) && s.call.signature===`(${c.type})`,c.v+' binding');
        if (discardPartial) check('index',signature(s.signature,c) && s.parameter===0,c.v+' restored signature');
      }
      await popup(text,'complete');
      const {first,current}=stage.ui[text.v+'-complete'];
      for (const [sample,box] of Object.entries({first,current})) {
        check('Monaco',box?.full && restored(box.labels) && same(box.cursor,text.call) &&
          box.cursor.model===ids[pageFile] && box.cursor.version===callerVersion,`${sample} unchanged caller, no draft members`);
      }
      const complete=report.rpc[stage.native[text.v+'-complete']];
      check('LSP',restored(complete?.response?.items?.map(label)),'no draft members');
      for (const c of [number,text]) {
        if (discardPartial) await popup(c,'signature');
        await references(c.v+'-refs',c.target,'Pick',[c.call],`Product.Pick(${c.type})`,c.call);
      }
      if (stage.phase==='closed') {
        check('timing',await button(more).count()===0,'fragment still closed through references');
      }
      await definition(text.v+'-definition',text.call,text.target);
      stage.disk=checkDisk();
      save('report.json',report);
    }

    const editFragment=()=>page.evaluate(({draft,id})=>{
      const ed=monaco.editor.getEditors()[0], m=ed.getModel();
      if (m.id!==id) throw Error('Wrong fragment model');
      ed.focus();ed.pushUndoStop();
      if (!ed.executeEdits('semantic-parity',[{range:m.getFullModelRange(),text:draft}])) throw Error('Fragment edit rejected');
      ed.pushUndoStop();
    },{draft,id:ids[more]});

    async function discardInFlight(previous) {
      const trace=stage.timing={previous:previous.id};
      const start=report.rpc.length;
      let release,held=false;
      const gate=new Promise(resolve=>{release=resolve;});
      const hold=async route=>{
        const request=route.request();
        if (held || request.method()!=='POST') return route.fallback();
        const {method,params}=request.postDataJSON();
        if (method!=='wb_lsp_change') return route.fallback();
        const p=typeof params==='string'?JSON.parse(params):params;
        if (p.path!==more) return route.fallback();
        held=true;
        try {
          const response=await route.fetch({timeout:8000,maxRedirects:0});
          trace.params=p;
          trace.applied=await response.json();
          trace.appliedAt=now();
          await gate;
          trace.released=now();
          await route.fulfill({response});
        } catch (e) {
          trace.error=String(e);
          await route.abort().catch(()=>{});
        }
      };
      await page.route('**/api/rpc',hold);
      try {
        await editFragment();
        assert.ok(await until(()=>trace.applied || trace.error,12000),'Missing real change response');
        assert.ok(trace.applied?.ok && trace.applied.version>previous.response.version,trace.error || 'Change rejected');
        assert.equal(changeText(original,trace.params),draft);
        if (trace.params.range) assert.equal(trace.params.baseVersion,previous.response.version);
        trace.closeKey=now();
        await key('Control+w');
        const dialog=page.locator('#tabCloseDialog[open]');
        await dialog.waitFor();
        assert.deepEqual(await dialog.locator('#tabCloseList li').allTextContents(),[more]);
        assert.equal(await dialog.locator('#tabCloseDiscard').innerText(),'放弃更改');
        trace.confirm=await page.evaluate(({more,draft,id})=>{
          const m=monaco.editor.getEditors()[0].getModel();
          return {active:ZanEditor.getActivePath(),matched:m.id===id && m.getValue()===draft,
            dirty:ZanEditor.isFileDirty(more),indexed:ZanRelations.sourceOf(more)===draft};
        },{more,draft,id:ids[more]});
        assert.deepEqual(trace.confirm,{active:more,matched:true,dirty:true,indexed:true});
        await shot('confirm-discard');
        await dialog.locator('#tabCloseDiscard').click();
        await button(more).waitFor({state:'detached'});
        await active(pageFile);
        trace.closedAt=now();
        assert.equal(await dialog.count(),0);
        assert.ok(await page.evaluate(id=>!monaco.editor.getModels().some(m=>m.id===id),ids[more]));
        const change=report.rpc.slice(start).find(r=>r.method==='wb_lsp_change' && r.params.path===more);
        assert.ok(change && !change.responseOrder,'Change acknowledgement reached the editor before disposal');
        stage.native.draft=change.id;
        stage.disk=checkDisk();
        begin('closed');
        const immediate=stage.local.immediate=await page.evaluate(({more,original})=>({
          original:ZanRelations.sourceOf(more)===original,revision:ZanRelations.revision
        }),{more,original});
        check('index',immediate.original,'discard restored disk index before acknowledgement');
        await shot('before-ack');
      } finally {
        // The LSP lane is serial. Never wait on a queued close while holding it.
        release();
        await page.unroute('**/api/rpc',hold);
      }
      const ack=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_change' &&
        r.params.path===more && r.response));
      assert.deepEqual(ack?.response,trace.applied);
      assert.ok(trace.appliedAt<=trace.closeKey && trace.closeKey<=trace.closedAt &&
        trace.closedAt<=trace.released && trace.released<=ack.received && !trace.error);
      const close=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_close' &&
        r.params.path===more && r.response?.sent),3500);
      stage.native.close=close?.id??null;
      const traffic=report.rpc.slice(start).filter(r=>r.params.path===more);
      check('rpc',close?.response.ok && close.requestOrder>ack.responseOrder &&
        traffic.filter(r=>r.method==='wb_lsp_close' && r.response?.sent).length===1,'discard sent exactly one effective close');
      check('rpc',traffic.filter(r=>/^wb_lsp_(open|change)$/.test(r.method)).length===1,'no duplicate change or implicit reopen');
      console.log('Discarded while change held',JSON.stringify({previous:previous.response.version,
        applied:trace.applied.version,closedBeforeRelease:trace.closedAt<=trace.released,
        closes:traffic.filter(r=>r.method==='wb_lsp_close').map(r=>({version:r.params.documentVersion,reply:r.response}))}));
      await callerChecks();

      // F12 is the first action allowed to reopen the fragment. Use the
      // acknowledged old version even on hosts that originally closed by path.
      begin('reopened');
      const reopened=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_open' &&
        r.params.path===more && r.response?.ok),4000);
      assert.ok(reopened && reopened.params.content===original && reopened.response.version>ack.response.version,
        'F12 did not reopen the saved fragment at a newer version');
      const oldId=ids[more];
      await tab(more);
      ids[more]=await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id);
      assert.notEqual(ids[more],oldId);
      await checkModels(false);
      stage.native.reopen=reopened.id;
      const params={path:more,documentVersion:reopened.response.version};
      for (const key of ['expectedRoot','lspSession','targetSeq']) {
        if (key in reopened.params) params[key]=reopened.params[key];
      }
      const read=()=>page.evaluate(p=>zan.invoke('wb_lsp_references',p),
        {...params,line:text.target.line-1,character:text.target.column-1,includeDeclaration:false});
      const first=report.rpc.length;
      const before=stage.native.before=await read();
      const stale=stage.native.stale=await page.evaluate(p=>zan.invoke('wb_lsp_close',p),
        {...params,documentVersion:ack.response.version});
      const after=stage.native.after=await read();
      check('rpc',stale?.staleDocument===true && !stale.ok && !stale.sent,'stale version cannot close reopened fragment');
      for (const [phase,response] of Object.entries({before,after})) {
        check('LSP',response?.ok && sameSet(locations({response}),[text.call]),phase+' stale close, same version references');
      }
      check('rpc',!report.rpc.slice(first).some(r=>r.params.path===more &&
        /^wb_lsp_(open|change)$/.test(r.method)),'reopened version survived without repair or resync');
      check('rpc',!report.rpc.some(r=>/^wb_(write_file|lsp_save)$/.test(r.method) ||
        r.method==='wb_lsp_save_batch' && r.params.op==='save'),'discard never saved files');
      await checkModels(false);
      stage.disk=checkDisk();
      await shot('stale-close');
      console.log('Reopened version',params.documentVersion,'stale close',stale,'readback',after);
      save('report.json',report);
    }

    begin('before');
    await indexed(false);
    await checkModels(false);
    await callerChecks();
    await page.locator('.editor-drawer-tab[data-dtab="problems"]').click();
    await tab(more);
    begin('draft');
    const previous=lastWrite(more);
    if (discardPartial) return discardInFlight(previous);
    await editFragment();
    await page.waitForFunction(({more,draft})=>ZanRelations.sourceOf(more)===draft &&
      ZanEditor.isFileDirty(more),{more,draft});
    const ack=await until(()=>{
      const r=lastWrite(more);
      return r?.id>previous.id && r.response.version>previous.response.version &&
        (!r.params.range || r.params.baseVersion===previous.response.version) &&
        changeText(original,r.params)===draft && r;
    },12000);
    assert.ok(ack,'Draft not acknowledged before undo');
    stage.native.draft=ack.id;
    await tab(pageFile);
    const changed=stage.local.draft=await page.evaluate(localSnapshot,text);
    assert.ok(['Stock','Pick','Ghost','Other'].every(n=>changed.labels.includes(n)) && !changed.labels.includes('Color') &&
      !changed.call && !changed.definitions.length,'Draft did not replace the string overload in the caller index');
    stage.disk=checkDisk();
    await shot('caller');
    await tab(more);
    // Observe real Monaco events without advancing the debounce or forcing a
    // flush. No browser evaluation, focus switch or locator wait between keys.
    const events=await page.evaluateHandle(({more,original,draft,id})=>{
      const ed=monaco.editor.getEditors()[0], m=ed.getModel();
      if (m.id!==id || m.getValue()!==draft || !ZanEditor.isFileDirty(more) ||
          ZanRelations.sourceOf(more)!==draft) throw Error('Draft not current at undo');
      ed.focus();
      const trace={changes:[]};
      const sample=()=>({at:performance.now(),original:m.getValue()===original,dirty:ZanEditor.isFileDirty(more),
        indexedDraft:ZanRelations.sourceOf(more)===draft,revision:ZanRelations.revision});
      m.onDidChangeContent(e=>trace.changes.push({...sample(),undo:e.isUndoing}));
      m.onWillDispose(()=>{trace.dispose=sample();});
      return trace;
    },{more,original,draft,id:ids[more]});
    const start=report.rpc.length;
    await key('Control+z');
    await key('Control+w');
    const trace=stage.timing=await events.jsonValue();
    await events.dispose();
    const [undo]=trace.changes;
    assert.ok(trace.changes.length===1 && undo.undo && undo.original && !undo.dirty,'Expected one undo to clean text');
    assert.ok(trace.dispose?.original && !trace.dispose.dirty,'Clean fragment did not close');
    trace.elapsed=trace.dispose.at-undo.at;
    assert.ok(trace.elapsed>=0 && trace.elapsed<280,'Missed pre-debounce close');
    assert.equal(await button(more).count(),0);
    assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),pageFile);
    assert.ok(await page.evaluate(id=>!monaco.editor.getModels().some(m=>m.id===id),ids[more]));
    console.log('PASS indexed draft, undo and close',JSON.stringify(trace));

    begin('closed');
    const immediate=stage.local.immediate=await page.evaluate(({more,original,draft})=>{
      const source=ZanRelations.sourceOf(more);
      return {original:source===original,draft:source===draft,revision:ZanRelations.revision};
    },{more,original,draft});
    check('index',immediate.original,'closed fragment immediately restored');
    const closed=await until(()=>report.rpc.slice(start).find(r=>r.method==='wb_lsp_close' &&
      r.params.path===more && r.response?.ok && r.response.sent),3500);
    stage.native.close=closed?.id ?? null;
    check('rpc',closed && !report.rpc.slice(start).some(r=>r.params.path===more &&
      /^wb_lsp_(open|change)$/.test(r.method)),'close sent without intervening document update');
    await callerChecks();
    return;
  }

  const phases=hot?['before','edit-complete','undo-complete','edit-signature','undo-signature']:[scenario];
  for (const phase of phases) {
    const dirty=phase.startsWith('edit-'), probes=cases(dirty);
    stage={phase,dirty,ui:{},local:{},native:{},checks:[]};report.stages.push(stage);
    if (hot && phase.includes('-')) await quickSwitch(probes[0],dirty,phase.split('-')[1]);
    await indexed(dirty);
    await checkModels(dirty);
    for (const c of probes) {
      const index=stage.local[c.v]=await page.evaluate(localSnapshot,c);
      check('index',members(index.labels,c) && (!hot || (index.labels.length===3 && index.keyDetail===localKey(c))),
        c.v+' completion'+(hot?`, Key ${localKey(c)}`:''));
      check('index',signature(index.signature,c) && index.parameter===0,c.v+' active signature');
      if (c.pick) {
        // Keep the local fallback, relation graph, native RPC and final UI
        // distinct. A correct server jump can hide a missing local edge.
        check('index',sameSet(index.definitions,[c.target]),c.v+' unique definition');
        check('index',same(index.call,c.target) && index.call.signature===`(${c.type})`,c.v+' call binding');
        await popup(c,'complete');
        await popup(c,'signature');
        await definition(c.v+'-definition',c.call,c.target);
        continue;
      }
      check('index',same(index.save,c.saveDecl) && same(index.call,c.showDecl),c.v+' Save and Show bindings');
      if (c.typeUse) check('index',same(index.type,c.typeDecl),c.v+' type binding');
      await popup(c,'complete');
      await popup(c,'signature');
      if (c.typeUse) await definition(c.v+'-type',c.typeUse,c.typeDecl);
      await definition(c.v+'-save',c.save,c.saveDecl);
      await definition(c.v+'-show',c.call,c.showDecl);
    }
    for (const c of probes) {
      if (c.pick) {
        await references(c.v+'-refs',c.target,'Pick',[c.call],`Product.Pick(${c.type})`);
        continue;
      }
      if (c.typeUse) await references(c.v+'-type-refs',c.typeDecl,'Item',[c.typeUse]);
      await references(c.v+'-save-refs',c.saveDecl,'Save',[c.save]);
    }
    if (!partial) for (const type of ['int','string']) {
      await references('show-'+type,show[type],'Show',probes.filter(c=>c.type===type).map(c=>c.call));
    }
    await checkModels(dirty);
    stage.disk=checkDisk();
    save('report.json',report);
    console.log(scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length,JSON.stringify(stage.quick));
  }
  await checkModels(false);
}
async function main() {
  const url=await until(()=>fs.existsSync(file('out.log')) &&
    read('out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1],25000);
  assert.ok(url,'Isolated desktop server unavailable');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
    const drain=observe(page);
    try {
      await exercise(page,url);
      await drain();
      assert.deepEqual(report.errors,[]);
      assert.deepEqual(report.failures,[]);
      console.log('PASS semantic parity',scenario,assets);
    } catch(e) {
      await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
      throw e;
    }
  } finally { await browser.close(); }
}
main().catch(e=>{report.failure=e.stack;console.error(e);process.exitCode=1;}).finally(()=>save('report.json',report));
