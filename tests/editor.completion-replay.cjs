// Run with node tests/editor.completion-replay.cjs from the project root.
// Mask one use per buffer revision. Measure provider sort order without LSP,
// fuzzy prefix scores, recent selections or changes to project files.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
global.window = {};
require('../web/zan-relations.js');
require('../web/zan-actions.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense.js');
const {ZanIntelliSense: intel, ZanRelations: relations} = window;
const monaco = {languages:{
  CompletionItemKind:{Method:0,Field:3,Variable:4,Class:5,Property:9,Keyword:17,Snippet:27},
  CompletionItemInsertTextRule:{InsertAsSnippet:4}
}};
const withPackages=process.argv.includes('--packages');
const os = {win32:'windows',darwin:'macos'}[process.platform] || process.platform;
if (withPackages || process.argv.includes('--sdk')) {
  const root = require('node:path').join(process.env.ZAN_HOME,'stdlib');
  const sdk = intel.createSdkIndex(os+'-'+process.arch);
  for (const name of fs.readdirSync(root,{recursive:true}).sort()) {
    if (!name.endsWith('.zan')) continue;
    const file = (root+'/'+name).replaceAll('\\','/');
    sdk.add(file,fs.readFileSync(file,'utf8'));
  }
  console.log('SDK',sdk.publish());
}
const files = new Map();
for (const name of fs.readdirSync('src',{recursive:true}).sort()) {
  if (!name.endsWith('.zan')) continue;
  const file = 'src/' + name.replaceAll('\\','/');
  files.set(file,fs.readFileSync(file,'utf8'));
  intel.indexWorkspaceFile(file,files.get(file));
}
if (withPackages) {
  require('../web/zan-packages.js');
  const root=process.env.ZAN_PACKAGES_PATH || process.env.ZAN_HOME+'/packages';
  const names=new Set(fs.readdirSync(root).filter(name=>fs.existsSync(`${root}/${name}/src`)));
  const snapshots=[];
  for (const name of window.ZanPackages.requestedPackages(names,intel.workspaceImports())) {
    const pkg=intel.createSdkIndex(os+'-'+process.arch,name),dir=`${root}/${name}/src`;
    for (const rel of fs.readdirSync(dir,{recursive:true}).sort()) {
      if (!rel.endsWith('.zan')) continue;
      const file=`${dir}/${rel}`.replaceAll('\\','/');
      pkg.add(file,fs.readFileSync(file,'utf8'));
    }
    snapshots.push(pkg.snapshot());
    console.log(name,snapshots.at(-1).stats);
  }
  const baseline=relations.projectCalls();
  intel.setPackageIndexes(names,snapshots);
  const snapshot=relations.projectCalls(), calls=new Set(), sources=new Map(), libraries=new Map();
  assert.deepEqual(snapshot.paths,baseline.paths);
  assert.ok(snapshot.methods.every((m,i)=>m===baseline.methods[i]));
  const check=point=>{
    const {path,line,column,name}=point;
    if (!sources.has(path)) sources.set(path,(files.get(path) ?? intel.sdkFile(path).source).split(/\r?\n/));
    const token=sources.get(path)[line-1].slice(column-1).match(/^\w+/)?.[0];
    assert.equal(token,name,`${path}:${line}:${column}`);
  };
  for (const edge of snapshot.external) {
    const {site,callee,library}=edge;
    assert.ok(files.has(site.path) && !files.has(callee.path));
    check(site);check(callee);
    if (callee.builtin) {
      assert.equal(library,'编译器内建');
      assert.ok(intel.sdkFile(callee.path).builtin);
      assert.match(callee.path,/^zan-builtin:\/(String|StringBuilder|List|Dictionary|Int32|Int64|Double|Boolean|Convert|Console|Array|ByteArray|Queue|Stack|HashSet)\.zan$/);
      assert.equal(callee.params.length,site.args.length);
      assert.equal(relations.libraryAt(site).symbol.owner,callee.owner);
    } else assert.doesNotMatch(callee.path,/^zan-builtin:/);
    assert.equal(site.name,callee.name);
    assert.ok(!calls.has(site));calls.add(site);
    assert.ok(relations.libraryAt(site).incoming.includes(edge));
    libraries.set(library,1+(libraries.get(library)||0));
  }
  // A callback is represented on both endpoint methods, but each source
  // location must still resolve to one definition and contribute one reference.
  const directSites=new Set(snapshot.methods.flatMap(m=>m.outgoing.map(e=>e.site)));
  const deferredSites=new Set();
  for (const method of snapshot.methods) {
    for (const {site,handler,lambda} of method.callbacks) {
      if (!lambda || handler!==method.symbol) continue;
      check(site);check(lambda.site);
      assert.equal(relations.at(site)?.symbol,handler);
      assert.equal(method.callbackRefs.filter(r=>r.lambda && r.site===site).length,1);
      assert.ok(!directSites.has(site) && !calls.has(site));
      const key=`${site.path}:${site.line}:${site.column}`;
      assert.ok(!deferredSites.has(key),key);
      deferredSites.add(key);
    }
  }
  assert.equal(deferredSites.size,snapshot.lambdaArgumentCount);
  console.log('Verified inline callback locations',deferredSites.size);
  const internal=snapshot.methods.reduce((n,m)=>n+m.outgoing.length,0);
  assert.equal(snapshot.unmatched.length,snapshot.candidates-internal-calls.size);
  const unresolved=new Set();
  for(const {site} of snapshot.unmatched){
    check(site);
    assert.ok(!directSites.has(site) && !calls.has(site));
    unresolved.add(`${site.path}:${site.line}:${site.column}`);
  }
  assert.equal(unresolved.size,snapshot.unmatched.length);
  console.log('Library call sites',Object.fromEntries(libraries));
  console.log('Project calls',internal,'library calls',calls.size-snapshot.builtinCount,'builtin calls',snapshot.builtinCount,'unresolved',snapshot.candidates-internal-calls.size);
}
const samples = createHash('sha256');
const stats = {};
function count(key,rank) {
  const row = stats[key] ||= {total:0,top1:0,top3:0,top5:0,missing:0};
  row.total++;
  if (rank<0) {row.missing++;return;}
  if (rank===0) row.top1++;
  if (rank<3) row.top3++;
  if (rank<5) row.top5++;
}
for (const [file,source] of files) {
  const syntax = relations.analyze(source,file);
  const {text,positions} = syntax.tokens;
  const lines = source.split('\n');
  for (let i=1;i<text.length-1;i++) {
    const label=text[i], prev=text[i-1], next=text[i+1];
    if (!/^[A-Za-z_]\w*$/.test(label) || ['true','false','null','this','base'].includes(label)) continue;
    let mode;
    if (prev==='return' && next===';') mode='return';
    else if (prev==='=' && /^\w+$/.test(text[i-2]) && next===';') mode='assignment';
    else if (['(',','].includes(prev) && [',',')'].includes(next)) mode='argument';
    else continue;
    const {line,column,offset} = positions[i], pos={lineNumber:line,column};
    const scope = relations.scopeAt(syntax,pos);
    if (!scope || (!scope.bindings.has(label) && !scope.owner.fields.has(label))) continue;
    if (mode==='argument' && !syntax.calls.some(c=>c.caller===scope.method && c.offset<offset && c.endOffset>offset)) continue;
    samples.update(JSON.stringify([file,line,column,mode,label]));
    const input=source.slice(0,offset)+source.slice(offset+label.length);
    const current=lines[line-1].slice(0,column-1)+lines[line-1].slice(column-1+label.length);
    const model={getValue:()=>input,getVersionId:()=>1,getOffsetAt:()=>offset,
      getLineContent:n=>n===line?current:lines[n-1],getWordUntilPosition:()=>({startColumn:column,endColumn:column})};
    intel.bindModelPath(model,file);
    const {suggestions}=intel.provideCompletions(monaco,model,pos,[]);
    suggestions.sort((a,b)=>a.sortText<b.sortText?-1:a.sortText>b.sortText?1:0);
    const rank=suggestions.findIndex(item=>item.label===label && item.insertText===label);
    count(mode,rank);count('all',rank);
  }
}
for (const key of ['assignment','return','argument']) assert.ok(stats[key]?.total,`No samples for ${key}`);
console.log('Sample digest',samples.digest('hex'));
console.table(stats);
