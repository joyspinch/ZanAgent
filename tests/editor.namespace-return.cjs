// Run directly with node --test tests/editor.namespace-return.cjs or as part of editor.test.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window ??= {};
require('../web/zan-relations.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense.js');
const {ZanRelations: relations, ZanIntelliSense: intel} = window;
const monaco = {
  languages: {CompletionItemKind:{Method:0,Field:3,Property:9},CompletionItemInsertTextRule:{InsertAsSnippet:4}},
  Range: class {}
};
const catalog = `namespace Catalog;
public class Item { public int Key; public int Stock; public void Save() {} }
public class Factory { public Item Get() { return new Item(); } }`;
const view = `namespace Screen;
public class Row { public string Key; public int Color; public void Save() {} }`;
const edited = view.replace('class Row', 'class Item');

function fixture(t, body, declarations=catalog, caller='Page') {
  intel.clearWorkspaceIndex();
  t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('Catalog.zan',declarations);
  intel.indexWorkspaceFile('View.zan',view);
  const source=`using Catalog;
namespace Screen;
class ${caller} {
  public void Show(int n) {}
  public void Show(string s) {}
  public void Run(Factory f) {
    ${body}
  }
}`;
  intel.indexWorkspaceFile('Page.zan',source);
  const lines=source.split('\n');
  const model={
    getValue:()=>source, getVersionId:()=>1, getLineContent:n=>lines[n-1],
    getWordUntilPosition:({column})=>({startColumn:column,endColumn:column}),
    getWordAtPosition:({lineNumber,column})=>{
      const word=lines[lineNumber-1].slice(column-1).match(/^\w+/)[0];
      return {word,startColumn:column,endColumn:column+word.length};
    }
  };
  intel.bindModelPath(model,'Page.zan');
  function at(prefix) {
    const lineNumber=lines.findIndex(line=>line.includes(prefix))+1;
    assert.ok(lineNumber,prefix);
    const column=lines[lineNumber-1].indexOf(prefix)+prefix.length+1;
    return {lineNumber,column};
  }
  function inspect(prefix, server=[]) {
    const pos=at(prefix);
    const labels=intel.provideCompletions(monaco,model,pos,server).suggestions.map(m=>m.label).sort();
    const definitions=intel.definitionAt(model,pos).map(d=>[d.path,d.line,d.column]);
    const symbol=relations.at({path:'Page.zan',line:pos.lineNumber,column:pos.column})?.symbol;
    const show=relations.list('Page.zan').filter(d=>d.symbol.name==='Show').map(d=>[d.symbol.signature,d.incoming.length]);
    return {labels,definitions,save:symbol && [symbol.path,symbol.line,symbol.column],show};
  }
  return {inspect,at,model};
}

test('namespace return keeps declaration, completion, definition and overload sites across an unsaved rename and undo',t=>{
  const {inspect}=fixture(t,'var a=f.Get(); a.Save(); Show(a.Key);');
  const location=['Catalog.zan',2,catalog.split('\n')[1].indexOf('Save')+1];
  const expected={labels:['Key','Save','Stock'],definitions:[location],save:location,show:[['(int)',1],['(string)',0]]};
  assert.deepEqual(inspect('a.'),expected);
  intel.indexWorkspaceFile('View.zan',edited);
  const dirty=inspect('a.');
  intel.indexWorkspaceFile('View.zan',view);
  assert.deepEqual(inspect('a.'),expected);
  assert.deepEqual(dirty,expected);
});

const containers=catalog.replace('public class Factory {',`public class Box<T> { public T Value; public T Read() { return Value; } }
public class Factory : Box<Item> {
  public Item Current;
  public Item[] Items;
  public Box<Item> Pack() { return new Box<Item>(); }
  public T Copy<T>(T input) { return input; }
`);

test('namespace return preserves fields, chains, aliases, generic arguments and caller locals together',t=>{
  const foreign=['copy','f.Get()','f.Current','f.Items[0]','f.Pack().Read()','f.Pack().Value','f.Read()','f.Copy(a)'];
  const local=['local','other','box.Value','box.Read()','f.Copy(local)','f.Copy<Item>(local)'];
  const {inspect,at,model}=fixture(t,`var a=f.Get(); var copy=a;
    Item local=new Item(); var other=local; Box<Item> box=new Box<Item>();
    ${[...foreign,...local].map(expr=>`${expr}.Save(); Show(${expr}.Key);`).join('\n    ')}`,containers);
  intel.indexWorkspaceFile('View.zan',edited);
  for (const [values,path,text,labels,signature] of [
    [foreign,'Catalog.zan',containers,['Key','Save','Stock'],'(int)'],
    [local,'View.zan',edited,['Color','Key','Save'],'(string)']
  ]) {
    const location=[path,2,text.split('\n')[1].indexOf('Save')+1];
    const incoming=relations.list('Page.zan').find(d=>d.symbol.name==='Show' && d.symbol.signature===signature).incoming;
    for (const expr of values) {
      const {definitions,save,labels:actual}=inspect(expr+'.',[{label:'Color',kind:3},{label:'Stock',kind:3}]);
      const pos=at(expr+'.');
      const line=model.getLineContent(pos.lineNumber);
      const key=relations.at({path:'Page.zan',line:pos.lineNumber,column:line.indexOf('.Key')+2})?.symbol;
      assert.deepEqual([actual,definitions,save,key?.path],[labels,[location],location,path],expr);
      assert.ok(incoming.some(({site})=>site.path==='Page.zan' && site.line===pos.lineNumber &&
        site.column===line.indexOf('Show(')+1),expr+' → Show'+signature);
    }
    assert.equal(incoming.length,values.length);
  }
});

test('namespace return binds the factory imports even when callers differ and excludes ambiguous results',t=>{
  const {inspect}=fixture(t,'f.Get().Save(); Show(f.Get().Key);');
  intel.indexWorkspaceFile('View.zan',edited);
  intel.indexWorkspaceFile('Catalog.zan',catalog.slice(0,catalog.indexOf('public class Factory')));
  const factory=`using Catalog;
public class Factory { public Item Get() { return new Item(); } }`;
  intel.indexWorkspaceFile('Factory.zan',factory);
  intel.indexWorkspaceFile('Other.zan','using Catalog;\nclass Other { void Run(Factory f) { f.Get().Save(); } }');
  const sites=()=>relations.list('Catalog.zan').find(d=>d.symbol.name==='Save').incoming.map(e=>e.site.path).sort();
  assert.deepEqual(sites(),['Other.zan','Page.zan']);
  assert.equal(inspect('f.Get().').definitions[0][0],'Catalog.zan');
  intel.indexWorkspaceFile('Factory.zan','using Screen;\n'+factory);
  assert.deepEqual(inspect('f.Get().'),{labels:[],definitions:[],save:undefined,show:[['(int)',0],['(string)',0]]});
  assert.deepEqual(sites(),[]);
  intel.indexWorkspaceFile('Factory.zan',factory);
  assert.deepEqual(sites(),['Other.zan','Page.zan']);
});

test('namespace return distinguishes the declared parameter from the caller type and never borrows a missing method',t=>{
  const declarations=catalog.replace('public class Factory {',`public class Factory {
  public void Accept(Item item) {}
  public void Accept(object item) {}
`);
  const {model,at,inspect}=fixture(t,`Item local=new Item(); var a=f.Get();
    f.Accept(a);
    f.Accept(local);
    local.Save();`,declarations);
  intel.indexWorkspaceFile('View.zan',edited.replace('void Save()', 'void Paint()'));
  const overloads=relations.list('Catalog.zan').filter(d=>d.symbol.name==='Accept');
  for (const [index,arg] of ['a','local'].entries()) {
    const {symbol,incoming}=overloads[index];
    const pos=at(`f.Accept(${arg})`);
    pos.column-=(`Accept(${arg})`).length;
    assert.deepEqual(incoming.map(e=>[e.site.line,e.site.column]),[[pos.lineNumber,pos.column]]);
    assert.deepEqual(intel.definitionAt(model,pos).map(d=>[d.path,d.line]),[['Catalog.zan',symbol.line]]);
  }
  const local=inspect('local.');
  assert.deepEqual(local.labels,['Color','Key','Paint']);
  assert.equal(local.save,undefined);
  assert.deepEqual(local.definitions,[]);
});

test('namespace return does not expose private members to a caller with the same class name',t=>{
  const {inspect}=fixture(t,'f.Get().Save(); Show(f.Get().Key);',
    catalog.replace('public int Stock;', 'private int Secret; public int Stock;'),'Item');
  const result=inspect('f.Get().',[{label:'Secret',kind:3}]);
  assert.deepEqual(result.labels,['Key','Save','Stock']);
  assert.deepEqual(result.definitions,[result.save]);
  assert.equal(result.save[0],'Catalog.zan');
  assert.deepEqual(result.show,[['(int)',1],['(string)',0]]);
});
