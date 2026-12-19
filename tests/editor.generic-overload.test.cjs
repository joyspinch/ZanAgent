// node --test tests/editor.generic-overload.test.cjs
'use strict';
const {test,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const {page,router,files,stages,variants}=require('./editor.generic-overload.cjs');
global.window ??= {};
for (const name of ['relations','actions','refactor','builtins','intellisense','workspace']) require(`../web/zan-${name}.js`);
const {ZanRelations:r,ZanIntelliSense:intel,ZanWorkspace:workspace}=window;
const monaco={languages:{CompletionItemKind:{Method:0,Field:3,Variable:4,Class:5,Keyword:17,Snippet:27},
  CompletionItemInsertTextRule:{InsertAsSnippet:4}},Range:class {}};
afterEach(()=>intel.clearWorkspaceIndex());

function fixture(src,reverse=false) {
  const entries=Object.entries(src);
  for (const [path,text] of reverse?entries.reverse():entries) intel.indexWorkspaceFile(path,text);
  const lines=src[page].split('\n');
  const model={
    getValue:()=>src[page],getVersionId:()=>1,getLineContent:n=>lines[n-1],
    getWordUntilPosition:({column})=>({startColumn:column,endColumn:column}),
    getWordAtPosition:({lineNumber,column})=>{
      const word=lines[lineNumber-1].slice(column-1).match(/^\w+/)[0];
      return {word,startColumn:column,endColumn:column+word.length};
    }
  };
  intel.bindModelPath(model,page);
  function site(fragment,word) {
    const line=lines.findIndex(s=>s.includes(fragment))+1;
    return {path:page,line,column:lines[line-1].indexOf(word)+1};
  }
  const call=src[page].includes('Pick(b') && site('Pick(b','Pick'),other=site('Pick(c','Pick');
  const pos=p=>({lineNumber:p.line,column:p.column});
  function inspect(pick,variable) {
    const save=site(variable+'.Save','Save');
    const defs=p=>intel.definitionAt(model,pos(p)).map(d=>[d.path,d.line]);
    const hint=intel.provideSignatureHelp(monaco,model,{...pos(pick),column:pick.column+'Pick(b'.length});
    return {
      labels:intel.provideCompletions(monaco,model,pos(save),[]).suggestions.map(s=>s.label).sort(),
      signature:hint?.exactOverload && hint.value.activeSignature,
      pick:defs(pick),save:defs(save),binding:r.at(pick)?.symbol?.line,receiver:r.at(save)?.symbol?.line
    };
  }
  const hit={labels:['Exact','Save'],signature:0,pick:[[router,5]],save:[[router,2]],binding:5,receiver:2};
  const fallback={labels:['Other','Save'],signature:1,pick:[[router,6]],save:[[router,3]],binding:6,receiver:3};
  function verify(foreign=false) {
    const sites=r.list(router).filter(d=>d.symbol.name==='Pick').map(d=>d.incoming.map(e=>e.site.line));
    assert.deepEqual({v:inspect(call,'v'),u:inspect(other,'u'),sites},{
      v:foreign?fallback:hit,u:fallback,sites:foreign?[[],[call.line,other.line]]:[[call.line],[other.line]]});
  }
  function promoted(pick) {
    const cursor={...pos(pick),column:pick.column+'Pick(b, '.length};
    return intel.provideCompletions(monaco,model,cursor,[]).suggestions
      .filter(s=>s.detail?.startsWith('匹配')).map(s=>s.label);
  }
  function complete(variable,server) {
    return intel.provideCompletions(monaco,model,pos(site(variable+'.Save','Save')),server).suggestions;
  }
  return {call,other,verify,promoted,complete,model,site};
}

for (const reverse of [false,true]) test(`list overload across background edits and undo (reverse=${reverse})`,()=>{
  const {verify}=fixture(files,reverse);
  for (const [,src,path] of stages) {
    if (path) intel.indexWorkspaceFile(path,src[path]);
    verify();
  }
});
for (const [name,src,foreign] of variants) test(`constructed overload: ${name}`,()=>{
  const {verify,promoted,call,other}=fixture(src);
  verify(foreign);
  if (name==='second-argument') {
    assert.deepEqual(promoted(call),['number']);
    assert.deepEqual(promoted(other),['label']);
  }
});

for (const formal of ['Screen.Item','Item']) test(`imported package element versus project List<${formal}>`,t=>{
  const name='Parity.StoreKit';
  function load(type) {
    const lib=intel.createSdkIndex('windows-x64',name);
    lib.add('packages/Parity.StoreKit/src/Parity/StoreKit/Item.zan',
      `namespace Parity.StoreKit;\npublic class ${type} { public int Stock; }\n`);
    intel.setPackageIndexes([name],[lib.snapshot()]);
  }
  t.after(()=>intel.setPackageIndexes([],[]));
  load('Row');
  const {verify}=fixture({...files,[router]:files[router].replace('Screen.Item',formal),
    [page]:files[page].replace('namespace Screen;','using Parity.StoreKit;\nnamespace Client;')
    .replace('Router r','Screen.Router r')});
  verify();
  load('Item');
  verify(true);
  load('Row');
  verify();
});

function plan(line,...calls) {
  const start=p=>({range:{start:{line:p.line-1,character:p.column-1}}});
  const column=files[router].split('\n')[line-1].indexOf('Pick')+1;
  return [{path:router,edits:[start({line,column})]},{path:page,edits:calls.map(start)}];
}
test('F2 keeps the object overload and its caller out of the list rename',()=>{
  const {call,other}=fixture(stages[1][1]);
  const positions=files=>files.flatMap(f=>f.edits.map(e=>[f.path,e.range.start.line,e.range.start.character])).sort();
  assert.deepEqual(positions(workspace.localRename(call,'Pick','Choose')),positions(plan(5,call)));
  const check=edits=>workspace.checkRenameCoverage(edits,call,'Pick','Choose');
  assert.doesNotThrow(()=>check(plan(5,call)));
  assert.throws(()=>check(plan(6,call,other)),/遗漏|其他声明/);
});
test('ambiguous list element must not authorize an object rename',()=>{
  const src=stages[1][1];
  const {call,other}=fixture({...src,[page]:src[page].replace('namespace Screen;','using Screen;\nusing Catalog;\nnamespace Client;')});
  assert.equal(r.at(call)?.symbol,undefined);
  assert.throws(()=>workspace.localRename(call,'Pick','Choose'),/重载|无法确认|需要语言服务/);
  assert.throws(()=>workspace.checkRenameCoverage(plan(6,call,other),call,'Pick','Choose'),/重载|无法确认|遗漏|其他声明/);
});

// In SDK 0.2.22 reversing these two imports changes the compiler's answer.
// The server still proposes the same two edits, omitting Pick(b) and v.Save().
function dualImports(first) {
  const src=stages[1][1];
  return {...src,[page]:src[page].replace('namespace Screen;',
    `using ${first};\nusing ${first==='Catalog'?'Screen':'Catalog'};\nnamespace Client;`)+`// unsaved input\n`};
}
for (const first of ['Catalog','Screen']) test(`online F2 cannot omit an unresolved call or its receiver (${first} first)`,()=>{
  const src=dualImports(first);
  const {call,other,site}=fixture(src);
  assert.equal(r.at(call)?.symbol,undefined);
  const pick=r.list(router).find(d=>d.symbol.line===6 && d.symbol.name==='Pick').symbol;
  const save=site('u.Save','Save'), method=r.at(save).symbol;
  const edit=p=>({range:{start:{line:p.line-1,character:p.column-1}}});
  const subset=[{path:router,edits:[edit(method)]},{path:page,edits:[edit(save)]}];
  const rev=r.revision;
  for (const origin of [other,pick]) {
    assert.throws(()=>workspace.checkRenameCoverage(plan(6,other),origin,'Pick','Choose'),/Page\.zan.*6.*无法确认/);
  }
  assert.throws(()=>workspace.checkRenameCoverage(subset,save,'Save','WriteIt'),/Page\.zan.*7.*无法确认/);
  assert.throws(()=>workspace.localRename(other,'Pick','Choose'),/无法确认/);
  assert.equal(r.revision,rev);
  for(const [path,text] of Object.entries(src)) assert.equal(r.sourceOf(path),text);
  // Resolve the same draft explicitly. A stale refusal must not survive an edit.
  intel.indexWorkspaceFile(page,src[page].replace('List<Item>','List<Catalog.Item>'));
  assert.doesNotThrow(()=>workspace.checkRenameCoverage(plan(6,call,other),other,'Pick','Choose'));
  intel.indexWorkspaceFile(page,src[page]);
  assert.throws(()=>workspace.checkRenameCoverage(plan(6,other),other,'Pick','Choose'),/无法确认/);
});
test('online F2 ignores unrelated receivers, arities and independent targets with unresolved namesakes',()=>{
  const src=stages[1][1], extra=dualImports('Catalog')[page].replace('class Page','class ExternalPage');
  const {call,other}=fixture({...src,'tests/Outside.zan':extra.replace('Pick(c)','Pick(b)'),
    'src/Other.zan':`using Catalog;\nusing Screen;\nnamespace Client;
class Other { public void Pick(List<Screen.Item> value) {} }
class Use { void Check(Other x, Router r, List<Item> b) { x.Pick(b); r.Pick(b, b); } }`});
  assert.doesNotThrow(()=>workspace.checkRenameCoverage(plan(5,call),call,'Pick','Choose'));
  assert.doesNotThrow(()=>workspace.checkRenameCoverage(plan(6,other),other,'Pick','Choose'));
  assert.throws(()=>workspace.checkRenameCoverage(plan(6,other,call),other,'Pick','Choose'),/其他声明/);
});
test('unresolved List<Item> cannot refer to the same receiver’s int overload',()=>{
  const src=dualImports('Catalog');
  const {site}=fixture({...src,[router]:src[router].replace('public Hit Pick(',
    'public int Pick(int n) { return n; }\n    public Hit Pick('),
    [page]:src[page].replace('u.Save();','u.Save();\n        int n=r.Pick(42);')});
  const at=site('Pick(42)','Pick');
  assert.equal(r.at(at).symbol.ret,'int');
  assert.doesNotThrow(()=>workspace.checkRenameCoverage(plan(5,at),at,'Pick','Choose'));
});

// Captured wb_lsp_complete items after editor.js maps LSP field/method to
// Monaco kinds. The server supplied no declaring class for either member.
function reply(field='Exact') {
  return [{label:field,kind:3,detail:'int',insertText:field,keepServerEdit:false},
    {label:'Save',kind:0,detail:'void Save()',insertText:'Save',keepServerEdit:false}];
}
const labels=items=>items.map(i=>i.label).sort();
const variant=name=>variants.find(([id])=>id===name)[1];
// Real inlayHint labels from SDK 0.2.22. Anchor them to the exact token
// positions in each variant, including when only parameter hints are enabled.
function mergeAt(src,variable,labels,options={types:true,parameters:true},beforeMerge) {
  const {model,site}=fixture(src);
  const {line,column}=site('var '+variable+'=','var '+variable);
  const range={startLineNumber:line,endLineNumber:line,startColumn:1,endColumn:model.getLineContent(line).length+1};
  const local=workspace.hints(r.facts(page,src[page]),model,range,options);
  const hints=labels.map((label,i)=>({label,kind:i+1,position:{line:line-1,
    character:i?model.getLineContent(line).indexOf('true'):column+4}}));
  const remote=workspace.serverHints(intel.syntaxForModel(model).tokens,hints,range);
  assert.equal(remote.length,labels.length);
  beforeMerge?.();
  return workspace.mergeHints(local,remote,options).map(h=>h.label.trim());
}
for (const name of ['foreign','foreign-short','two-lists','wrong-key','invariant']) {
  test(`inlay type excludes only a proven sibling result: ${name}`,()=>{
    const src=variant(name), v=name==='two-lists'?'u':'v';
    assert.deepEqual(mergeAt(src,v,[': Screen.Hit']),[': Fallback']);
    assert.deepEqual(mergeAt(src,v,[': Screen.Fallback']),[': Screen.Fallback']);
    assert.deepEqual(mergeAt(src,v,[': Other.Hit']),[': Other.Hit']);
  });
}
test('inlay flag and type use the same overload even when types are disabled',()=>{
  const src=variant('two-lists');
  const flags={...src,[page]:src[page].replace('Pick(b)','Pick(b, true)').replace('Pick(c)','Pick(c, true)'),
    [router]:src[router].replace('Item> value','Item> value, bool exactFlag')
      .replace('Catalog.Item> value','Catalog.Item> value, bool backupFlag')};
  const labels=[': Screen.Hit','exactFlag: '];
  assert.deepEqual(mergeAt(flags,'u',labels),[': Fallback','backupFlag:']);
  assert.deepEqual(mergeAt(flags,'u',labels,{types:false,parameters:true}),['backupFlag:']);
  assert.deepEqual(mergeAt(flags,'v',labels),[': Screen.Hit','exactFlag:']);
  assert.deepEqual(mergeAt(flags,'u',[': Screen.Fallback','unrelated: ']),[': Screen.Fallback','unrelated:']);
});
for (const first of ['Screen','Catalog']) test(`keep the server type but mark conflicting imported elements (${first} first)`,()=>{
  const src=dualImports(first);
  assert.deepEqual(mergeAt(src,'v',[': Screen.Hit']),[': Screen.Hit（类型未确认）']);
  assert.deepEqual(mergeAt(src,'v',[': Screen.Fallback']),[': Screen.Fallback（类型未确认）']);
  assert.deepEqual(mergeAt(src,'v',[': Other.Hit']),[': Other.Hit']);
  assert.deepEqual(mergeAt(src,'u',[': Screen.Fallback']),[': Screen.Fallback']);
  assert.deepEqual(mergeAt(src,'v',[]),[]);
  assert.deepEqual(mergeAt(src,'v',[': Screen.Hit'],{types:false,parameters:true}),[]);
});
test('an unresolved list marks only its inferred variable, never the object or scalar call',()=>{
  const src=dualImports('Catalog');
  src[router]=src[router].replace('public Hit Pick(', 'public int Pick(int n) { return n; }\n    public Hit Pick(');
  src[page]=src[page].replace('u.Save();','u.Save();\n        int n=r.Pick(42);');
  const {model}=fixture(src,true),range={startLineNumber:1,startColumn:1,endLineNumber:12,endColumn:1};
  const options={types:true,parameters:true};
  const local=workspace.hints(r.facts(page,src[page]),model,range,options);
  const remote=workspace.serverHints(intel.syntaxForModel(model).tokens,[
    {position:{line:5,character:13},label:': Screen.Hit',kind:1},
    {position:{line:7,character:13},label:': Screen.Fallback',kind:1},
    {position:{line:9,character:21},label:'n: ',kind:2}
  ],range);
  const original=structuredClone(remote);
  const result=workspace.mergeHints(local,remote,options);
  assert.deepEqual(result.map(h=>h.label),[': Screen.Hit（类型未确认）',': Screen.Fallback','n: ']);
  assert.match(result[0].tooltip,/Item/);
  assert.deepEqual(result.map(h=>h.position),remote.map(h=>h.position));
  assert.deepEqual(remote,original);
});
test('qualified elements, a shared return type and independent targets do not imply uncertain results',()=>{
  const src=dualImports('Catalog'),{['src/Catalog.zan']:item,...rest}=src;
  for (const [name,expected] of [['Screen',': Screen.Hit'],['Catalog',': Fallback']]) {
    const input={...src,[page]:src[page].replace('List<Item>',`List<${name}.Item>`)};
    assert.deepEqual(mergeAt(input,'v',[': Screen.Hit']),[expected]);
  }
  for (const input of [
    {...src,[router]:src[router].replace('Fallback Pick','Hit Pick').replace('new Fallback()','new Hit()')},
    {...src,[router]:src[router].replace('List<Screen.Item> value','List<int> value')},
    {...src,[page]:src[page].replace('List<Item>','List<Missing>')},
    {...rest,'tests/Catalog.zan':item}
  ]) {
    intel.clearWorkspaceIndex();
    assert.deepEqual(mergeAt(input,'v',[': Screen.Hit']),[': Screen.Hit']);
  }
});
test('changed overload evidence must not mark a late remote hint',()=>{
  const src=dualImports('Catalog');
  assert.deepEqual(mergeAt(src,'v',[': Screen.Hit'],undefined,()=>intel.indexWorkspaceFile(router,
    src[router].replace('object value','int value'))),[': Screen.Hit']);
});
test('an obsolete model version, disposed model or stale index cannot mark an inlay',()=>{
  const src=dualImports('Catalog'),{model}=fixture(src);
  const range={startLineNumber:6,startColumn:1,endLineNumber:6,endColumn:25},options={types:true};
  const facts=r.facts(page,src[page]), local=workspace.hints(facts,model,range,options);
  const remote=workspace.serverHints(intel.syntaxForModel(model).tokens,[
    {position:{line:5,character:13},label:': Screen.Hit',kind:1}
  ],range);
  assert.equal(workspace.mergeHints(local,remote,options)[0].label,': Screen.Hit（类型未确认）');
  model.getVersionId=()=>2;
  assert.deepEqual(workspace.mergeHints(local,remote,options),remote);
  const fresh=workspace.hints(facts,model,range,options);
  model.isDisposed=()=>true;
  assert.deepEqual(workspace.mergeHints(fresh,remote,options),remote);
  model.isDisposed=()=>false;
  intel.indexWorkspaceFile(router,src[router].replace('object value','int value'));
  assert.deepEqual(workspace.mergeHints(workspace.hints(facts,model,range,options),remote,options),remote);
});
test('uncertain, cross-target and stale inlay evidence cannot overrule the server',()=>{
  const src=variant('foreign'), {[router]:declaration,...rest}=src;
  for(const input of [{...src,[page]:src[page].replace('Catalog.Item','Missing.Item')},
    {...src,[router]:declaration.replace('Screen.Item','Missing.Item')},
    {...src,[router]:declaration.trimEnd().slice(0,-1)},{...rest,'tests/Router.zan':declaration}]) {
    intel.clearWorkspaceIndex();
    assert.deepEqual(mergeAt(input,'v',[': Screen.Hit']),[': Screen.Hit']);
  }
  intel.clearWorkspaceIndex();
  assert.deepEqual(mergeAt(src,'v',[': Screen.Hit'],undefined,()=>intel.indexWorkspaceFile(router,
    declaration.replace('object value','int value'))),[': Screen.Hit']);
});
for (const [name,v] of [['foreign','v'],['foreign-short','v'],['two-lists','u']]) {
  test(`merge rejects the sibling return field on first and repeated completion: ${name}`,()=>{
    const {complete}=fixture(variant(name));
    const items=reply();
    for (let n=0;n<2;n++) assert.deepEqual(labels(complete(v,items)),['Other','Save']);
    assert.deepEqual(items,reply());
  });
}
test('the winning list overload also excludes stale fallback fields on chained and inferred calls',()=>{
  const src=variant('two-lists');
  for (const expr of ['v','r.Pick(b)']) {
    const {complete}=fixture({...src,[page]:src[page].replace('v.Save',expr+'.Save')});
    assert.deepEqual(labels(complete(expr,reply('Other'))),['Exact','Save']);
  }
});
test('unknown arguments, unresolved element types and unrelated receivers retain server fields',()=>{
  const src=variant('foreign');
  for (const text of [src[page].replace('Pick(b)','Pick(unknown)'),
    src[page].replace('Catalog.Item','Missing.Item'),src[page].replace('r.Pick(b)','new Fallback()')]) {
    const {complete}=fixture({...src,[page]:text});
    assert.ok(labels(complete('v',reply())).includes('Exact'),text);
  }
});
test('incomplete declarations, unresolved overload parameters and independent targets cannot disprove a field',()=>{
  const src=variant('foreign');
  for (const text of [src[router].replace('List<Screen.Item>','List<Missing.Item>'),
    src[router].replace('class Fallback {','class Fallback : MissingBase {'),
    src[router].trimEnd().slice(0,-1)]) {
    const {complete}=fixture({...src,[router]:text});
    assert.ok(labels(complete('v',reply())).includes('Exact'),text);
  }
  intel.clearWorkspaceIndex();
  const {[router]:text,...others}=src;
  const {complete}=fixture({...others,'tests/Router.zan':text});
  assert.ok(labels(complete('v',reply())).includes('Exact'));
});
test('keep extension methods, import edits, snippets, unrelated fields and same-name fields on the result',()=>{
  const src=variant('foreign'), {complete}=fixture(src);
  for (const item of [
    {label:'Exact',kind:0,detail:'int Exact()'},
    {label:'Exact',kind:3,detail:'int',keepServerEdit:true,insertText:'Exact'},
    {label:'Exact',kind:3,detail:'int',additionalTextEdits:[{text:'using Helpers;'}]},
    {label:'Exact',kind:3,detail:'int',command:{id:'import'}},
    {label:'Exact',kind:3,detail:'int',filterText:'Helpers.Exact'},
    {label:'Exact',kind:3,detail:'int',insertTextRules:4,insertText:'Exact$0'},
    {label:'Exact',kind:3,detail:'int',insertText:'Helpers.Exact'},
    {label:'Extra',kind:3,detail:'int'},
    {label:'Exact',kind:3,detail:'string'}
  ]) assert.ok(labels(complete('v',[item])).includes(item.label),JSON.stringify(item));
  intel.indexWorkspaceFile(router,src[router].replace('int Other;','int Other; public int Exact;'));
  assert.deepEqual(labels(complete('v',reply())),['Exact','Other','Save']);
});
