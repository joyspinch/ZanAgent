// node --test tests/editor.mixed-overload.test.cjs
// pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario mixed-overload -CompilerOnly
'use strict';
const {test,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const {page,router,files,stages,variants,imports}=require('./editor.mixed-overload.cjs');
global.window ??= {};
for (const name of ['relations','actions','refactor','builtins','intellisense','workspace']) require(`../web/zan-${name}.js`);
const {ZanRelations:r,ZanIntelliSense:intel,ZanWorkspace:workspace}=window;
const monaco={languages:{CompletionItemKind:{Method:0,Field:3,Property:9},CompletionItemInsertTextRule:{InsertAsSnippet:4}},Range:class {}};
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
  const call=site('Pick(b)','Pick'),other=site('Pick(c)','Pick');
  function inspect(v) {
    const save=site(v+'.Save','Save'),pick=v==='v'?call:other;
    const pos=p=>({lineNumber:p.line,column:p.column});
    const defs=p=>intel.definitionAt(model,pos(p)).map(d=>[d.path,d.line]);
    return {
      labels:intel.provideCompletions(monaco,model,pos(save),[]).suggestions.map(s=>s.label).sort(),
      pick:defs(pick),save:defs(save),binding:r.at(pick)?.symbol?.line,
      receiver:r.at(save)?.symbol?.line
    };
  }
  return {call,other,inspect};
}
const hit={labels:['Exact','Save'],pick:[[router,5]],save:[[router,2]],binding:5,receiver:2};
const fallback={labels:['Other','Save'],pick:[[router,6]],save:[[router,3]],binding:6,receiver:3};
const sites=()=>r.list(router).filter(d=>d.symbol.name==='Pick').map(d=>d.incoming.map(e=>e.site.line));

for (const reverse of [false,true]) test(`background edits and undo preserve the unchanged caller (reverse=${reverse})`,()=>{
  const {call,other,inspect}=fixture(files,reverse);
  const snapshots={};
  for (const [name,src,path] of stages) {
    if (path) intel.indexWorkspaceFile(path,src[path]);
    snapshots[name]={v:inspect('v'),u:inspect('u'),sites:sites()};
  }
  assert.deepEqual(snapshots,Object.fromEntries(stages.map(([name])=>
    [name,{v:hit,u:fallback,sites:[[call.line],[other.line]]}])));
});

for (const [name,src,foreign] of variants) test(`mixed spelling and object fallback: ${name}`,()=>{
  const {call,other,inspect}=fixture(src);
  assert.deepEqual(inspect('v'),foreign?fallback:hit);
  assert.deepEqual(inspect('u'),fallback);
  assert.deepEqual(sites(),foreign?[[],[call.line,other.line]]:[[call.line],[other.line]]);
  if (foreign) {
    assert.doesNotThrow(()=>check(call,plan(6,call,other)));
    assert.throws(()=>check(call,plan(5,call)),/遗漏|其他声明/);
  }
});

test('a generic method in the same caller cannot shadow the ordinary method parameter',()=>{
  const src=stages[1][1];
  const text=src[page].replace('class Page {',`class Page {
    public void Generic<Item>(Router r, Item x) { var y=r.Pick(x); y.Save(); }`);
  const {inspect,call,other}=fixture({...src,[page]:text});
  assert.deepEqual(inspect('v'),hit);
  assert.deepEqual(sites(),[[call.line],[3,other.line]]);
});

// Independent of the graph under test. Use the compiler-confirmed call sites
// to exercise both a correct server edit and a wrong but self-consistent plan.
function plan(line,...calls) {
  const start=p=>({range:{start:{line:p.line-1,character:p.column-1}}});
  const column=files[router].split('\n')[line-1].indexOf('Pick')+1;
  return [{path:router,edits:[start({line,column})]},{path:page,edits:calls.map(start)}];
}
const check=(call,edits)=>workspace.checkRenameCoverage(edits,call,'Pick','Choose');
const rename=call=>workspace.localRename(call,'Pick','Choose');
test('offline F2 on the short argument must not rename the object overload or its caller',()=>{
  const {call}=fixture(stages[1][1]);
  const positions=files=>files.flatMap(f=>f.edits.map(e=>[f.path,e.range.start.line,e.range.start.character])).sort();
  assert.deepEqual(positions(rename(call)),positions(plan(5,call)));
});
test('online F2 accepts the exact declaration and its one call',()=>{
  const {call}=fixture(stages[1][1]);
  assert.doesNotThrow(()=>check(call,plan(5,call)));
});
test('online F2 rejects a plan that moves both calls to the object overload',()=>{
  const {call,other}=fixture(stages[1][1]);
  assert.throws(()=>check(call,plan(6,call,other)),/遗漏|其他声明/);
});

for (const [name,src] of imports) test(`equal imports must not authorize an object rename: ${name}`,()=>{
  const {call,other}=fixture(src);
  assert.throws(()=>rename(call),/重载|无法确认|需要语言服务/);
  assert.throws(()=>check(call,plan(6,call,other)),/重载|无法确认|遗漏|其他声明/);
  assert.equal(r.at(call)?.symbol,undefined);
  assert.deepEqual(sites(),[[],[other.line]]);
});
