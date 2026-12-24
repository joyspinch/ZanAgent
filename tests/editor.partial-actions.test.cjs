// node --test tests/editor.partial-actions.test.cjs
'use strict';
const {test, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
require('../web/zan-relations.js');
require('../web/zan-actions.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense-catalog.js');
require('../web/zan-intellisense-docs.js');
require('../web/zan-intellisense-providers.js');
require('../web/zan-intellisense.js');
const {ZanRelations:r, ZanActions:actions} = window;
afterEach(() => r.clear());

const page = 'src/Page.zan', more = 'src/Product.More.zan';
function product() {
  r.update('src/Product.zan', `using East;
namespace Store;
public partial class Product<T> {
  public T Get() { return this.Value; }
  public Row Read() { return new Row(); }
  public int Pick(int id) { return id; }
}`);
  r.update(more, `using West;
namespace Store;
public partial class Product<T> {
  public T Value;
  public Row Load() { return new Row(); }
  public string Pick(string code) { return code; }
}`);
}
function propose(expr, receiver = 'Store.Product<int>') {
  const line = `class Page { void Run(${receiver} p, Book b) { ${expr}; } }`;
  const source = 'using East;\n' + line;
  r.update(page, source);
  return actions.generateMethod(page, source, 2, line.indexOf('Missing') + 1);
}
test('generation uses the constructed return and both physical overloads', () => {
  product();
  assert.equal(propose('Missing(p.Get(), p.Pick(1), p.Pick("x"))').signature,
    'private void Missing(int arg1, int arg2, string arg3)');
  assert.equal(propose('Missing(p.Get())', 'Store.Product'), null);
  assert.equal(propose('p.Missing(1)'), null);
});
test('nested results use the imports of each part, caller and insertion target', () => {
  product();
  r.update('src/East.zan','namespace East; public class Row {}');
  r.update('src/West.zan','namespace West; public class Row {}');
  assert.equal(propose('Missing(p.Load())').signature,'private void Missing(West.Row arg1)');
  r.update(more,r.sourceOf(more).replace('using West;', 'using East;\nusing West;'));
  assert.equal(propose('Missing(p.Load())'), null);
});
test('a caller short name is scoped again when generating in another file', () => {
  product();
  r.update('src/East.zan','namespace East; public class Row {}');
  r.update('src/West.zan','namespace West; public class Row {}');
  r.update('src/Book.zan','using West;\nclass Book {}');
  const edit = propose('b.Missing(p.Read())');
  assert.equal(edit.path, 'src/Book.zan');
  assert.equal(edit.signature,'public void Missing(East.Row arg1)');
});
test('a unique project return type must still be visible in the target', () => {
  product();
  r.update('src/West.zan','namespace West; public class Row {}');
  assert.equal(propose('Missing(p.Load())').signature,'private void Missing(West.Row arg1)');
});
test('a substituted type argument must bind in the caller even for same-file generation', () => {
  product();
  r.update('src/East.zan','namespace East; public class Row {}');
  r.update('src/West.zan','namespace West; public class Row {}');
  assert.equal(propose('Missing(p.Get())','Store.Product<Row>').signature,'private void Missing(Row arg1)');
  const line = 'class Page { void Run(Store.Product<Row> p) { Missing(p.Get()); } }';
  const source = 'using East;\nusing West;\n' + line;
  r.update(page,source);
  assert.equal(actions.generateMethod(page,source,3,line.indexOf('Missing')+1),null);
});

test('standalone root files do not borrow nested returns from one another', () => {
  const path = 'Product.zan';
  const source = 'partial class Product { public int Get() { return 1; } } ' +
    'class Page { void Run(Product p) { MissingLocal(p.Get()); MissingForeign(p.Other()); } }';
  r.update(path,source);
  r.update('Product.More.zan','partial class Product { public string Other() { return "x"; } }');
  const at = name=>actions.generateMethod(path,source,1,source.indexOf(name)+1);
  assert.equal(at('MissingLocal').signature,'private void MissingLocal(int arg1)');
  assert.equal(at('MissingForeign'),null);
});
test('a same-qualified tests part cannot supply a return or disturb src overloads', () => {
  product();
  const foreign = 'tests/Product.More.zan';
  for (const type of ['string','int']) {
    r.update(foreign,`namespace Store; public partial class Product<T> {
      public ${type} OnlyInTest() { return ${type==='int'?'1':'"x"'}; }
      public string Pick(int id) { return "test"; }
    }`);
    assert.equal(propose('Missing(p.OnlyInTest())'),null);
    const edit=propose('Missing(p.Pick(1), p.Pick("x"))');
    assert.equal(edit.path,page);
    assert.equal(edit.signature,'private void Missing(int arg1, string arg2)');
    assert.deepEqual(r.classParts(r.outline(more).types[0].type).map(t=>t.path).sort(),
      ['src/Product.zan',more].sort());
  }
});
test('a receiver declared only in tests cannot become the insertion target for src', () => {
  const source='class Page { void Run(Book b) { b.Missing(1); } }';
  r.update(page,source);
  const proposeHere=()=>actions.generateMethod(page,source,1,source.indexOf('Missing')+1);
  r.update('src/Book.zan','class Book {}');
  assert.equal(proposeHere().path,'src/Book.zan');
  r.remove('src/Book.zan');
  r.update('tests/Book.zan','class Book {}');
  assert.equal(proposeHere(),null);
});

function receiverFix(path, type='Book', imports='') {
  const line=`class Reader { void Run(${type} b) { b.Missing(1); } }`;
  const source=imports+line;
  r.update(path,source);
  return actions.generateMethod(path,source,imports.split('\n').length,line.indexOf('Missing')+1);
}
test('only one physical receiver in the same target can receive a method', () => {
  const caller='src/ui/Reader.zan', book='SRC/domain/Book.zan';
  for (const path of ['tests/Book.zan','Book.zan','src2/Book.zan','sample/src/Book.zan',
    'D:/sdk/Book.zan','src/.zan-packages/Book.zan','src/../Book.zan']) {
    r.update(path,'class Book {}');
    assert.equal(receiverFix(caller),null,path);
    r.remove(path);
  }
  r.update(book,'class Book {}');
  r.update('tests/Book.zan','class Book { public void Missing(int x) {} }');
  assert.equal(r.uniqueType('Book'),null);
  assert.equal(receiverFix(caller).path,book);
  assert.equal(receiverFix('Reader.zan'),null);
  assert.equal(receiverFix('tests/Reader.zan'),null);
  r.update('src/extra/Book.zan','class Book {}');
  assert.equal(receiverFix(caller),null);
  r.update(book,'partial class Book {}');
  r.update('src/extra/Book.zan','partial class Book {}');
  assert.equal(receiverFix(caller),null);
  r.remove('src/extra/Book.zan');
  assert.equal(receiverFix(caller),null);
});
test('qualified receivers must be physically unique and short names cannot select an invisible namespace', () => {
  r.update('src/east/Book.zan','namespace East; public class Book {}');
  assert.equal(receiverFix(page),null);
  assert.equal(receiverFix(page,'Book','using East;\n').path,'src/east/Book.zan');
  r.update('src/west/Book.zan','namespace West; public class Book {}');
  r.update('tests/east/Book.zan','namespace East; public class Book {}');
  assert.equal(receiverFix(page,'Book','using East;\nusing West;\n'),null);
  assert.equal(receiverFix(page,'East.Book').path,'src/east/Book.zan');
  assert.equal(receiverFix(page,'West.Book').path,'src/west/Book.zan');
  r.update('src/duplicate.zan','namespace East; public class Book {}');
  assert.equal(receiverFix(page,'East.Book'),null);
});
test('an SDK receiver cannot redirect generation to a similarly named test or hidden class', () => {
  const intel=window.ZanIntelliSense, lib=intel.createSdkIndex('windows');
  lib.add('D:/sdk/IO/Book.zan','namespace IO; public class Book { public int Read() { return 1; } }');
  intel.setPackageIndexes([], [lib.snapshot()]);
  try {
    assert.ok(intel.libraryType('Book',{namespace:'',imports:[{name:'IO'}]}));
    r.update('tests/Book.zan','namespace IO; public class Book {}');
    r.update('src/Book.zan','namespace Local; public class Book {}');
    assert.equal(receiverFix(page,'Book','using IO;\n'),null);
    assert.equal(receiverFix(page,'IO.Book'),null);
  } finally { intel.setPackageIndexes([],[]); }
});
test('a tests type cannot qualify a nested SDK result with a foreign namespace', () => {
  const intel=window.ZanIntelliSense, lib=intel.createSdkIndex('windows');
  lib.add('D:/sdk/Row.zan','namespace IO; public class Row {}');
  intel.setPackageIndexes([], [lib.snapshot()]);
  try {
    r.update('src/Core.zan','using IO;\npublic class Core { public Row Read() { return new Row(); } }');
    const line='class Page { void Run(Core c) { Missing(c.Read()); } }', source='using IO;\n'+line;
    r.update(page,source);
    const signature=()=>actions.generateMethod(page,source,2,line.indexOf('Missing')+1)?.signature;
    assert.equal(signature(),'private void Missing(Row arg1)');
    r.update('tests/Row.zan','namespace Other; public class Row {}');
    assert.equal(signature(),'private void Missing(Row arg1)');
  } finally { intel.setPackageIndexes([],[]); }
});
test('root files can generate within the file but cannot write to sibling files', () => {
  r.update('Book.zan','class Book {}');
  assert.equal(receiverFix('Read.zan'),null);
  const source='class Reader { void Run(Book b) { b.Missing(1); } } class Book {}';
  r.update('Read.zan',source);
  const fix=actions.generateMethod('Read.zan',source,1,source.indexOf('Missing')+1);
  assert.equal(fix.path,'Read.zan');
  assert.equal(fix.start,source.lastIndexOf('}'));
});
test('the contract and every inherited base must also be unique in the same target', () => {
  const source='partial class App : Api.I {}', path='src/ui/App.zan';
  r.update(path,source);
  const plan=()=>actions.implement(path,source,1,source.indexOf('App')+1);
  const api='namespace Api; public interface I : Parent {}';
  const parent='namespace Api; public interface Parent { void Save(); }';
  r.update('tests/Api.zan',api);
  r.update('tests/Parent.zan',parent);
  assert.equal(plan(),null);
  r.update('src/api/I.zan',api);
  assert.equal(plan(),null);
  r.update('src/api/Parent.zan',parent);
  assert.match(plan().text,/void Save\(\)/);
  r.update('src/duplicate.zan',parent);
  assert.equal(plan(),null);
  r.remove('src/duplicate.zan');
  for (const other of ['partial class App {}','class App {}']) {
    r.update('src/extra/App.zan',other);
    assert.equal(plan(),null);
  }
});

// Exercise the registered quick fix after the menu opens. Only Monaco's model,
// versioned edit application and command dispatch are simulated.
async function menu(source, word, title, dependency, sibling) {
  const win = {location:{href:'http://127.0.0.1/'}, ZanMarkdown:{create:()=>({})},
    ZanHistory:{create:()=>({capture(){},commit(){}})}};
  const ctx = vm.createContext({window:win, URL, performance, setTimeout(){}, clearTimeout(){},
    document:{addEventListener(){}, getElementById:()=>null}});
  for (const name of ['zan-relations','zan-actions','zan-builtins','zan-intellisense-catalog','zan-intellisense-docs','zan-intellisense-providers','zan-intellisense','editor-publish','editor-lsp','editor-language','editor-html-css','editor-relations','editor-debug','editor-breakpoints','editor-problems','editor-ai','editor']) {
    const js = fs.readFileSync(path.join(__dirname,'../web',name+'.js'),'utf8');
    vm.runInContext(js.replace('global.ZanEditor = {',
      'projectDirs=new Set(["other"]); global.fixture={state,registerZanMonacoLanguage}; global.ZanEditor = {'),ctx,{filename:name+'.js'});
  }
  const {state,registerZanMonacoLanguage} = win.fixture;
  const commands = new Map(), edits = [], notices = [];
  let provider;
  const api = obj => new Proxy(obj,{get:(o,k)=>o[k] || (()=>{})});
  const monaco = state.monaco = {Range:{fromPositions:p=>p},
    editor:api({registerCommand:(id,fn)=>commands.set(id,fn)}),
    languages:api({CodeActionTriggerType:{Invoke:1},registerCodeActionProvider:(lang,p)=>{if(lang==='zan')provider=p;}})};
  registerZanMonacoLanguage(monaco);
  const tab = {path:dependency ? 'src/App.zan' : 'App.zan',content:source};
  const model = {id:'app',uri:tab.path,getValue:()=>source,getVersionId:()=>3,isDisposed:()=>false,
    getOptions:()=>({insertSpaces:true,tabSize:4}),getWordAtPosition:()=>null,getPositionAt:n=>n,getOffsetAt:p=>p.column-1};
  state.workspaceRoot = 'X:/project';
  state.tabs = [tab];
  state.activePath = tab.path;
  state.modelsByKey[tab.path.toLowerCase()] = model;
  state.editor = {getModel:()=>model,pushUndoStop(){},setSelection(){},revealRangeInCenter(){},focus(){},
    executeEdits(_,items){edits.push(...items);return true;}};
  win.showToast = msg=>notices.push(msg);
  const put = win.ZanIntelliSense.indexWorkspaceFile;
  put(tab.path,source);
  if (dependency) put('src/Base.zan',dependency);
  if (sibling) put('src/Base.More.zan',sibling);
  const column = source.indexOf(word)+1;
  const range = {startLineNumber:1,startColumn:column,isEmpty:()=>true,getStartPosition:()=>({lineNumber:1,column})};
  const result = await provider.provideCodeActions(model,range,{trigger:1},{});
  const action = result.actions.find(a=>a.title.startsWith(title));
  assert.ok(action,title);
  return {state,edits,notices,put,rel:win.ZanRelations,async apply() {
    for (const item of action.edit?.edits || []) {
      if (item.versionId===model.getVersionId()) edits.push(item.textEdit);
    }
    if (action.command) await commands.get(action.command.id)(null,...action.command.arguments);
  }};
}

const partial = 'partial class App : I {}';
const contract = 'interface I { void Save(); }';
test('method generation cancels when a sibling changes the nested return after the menu opens', async () => {
  const m = await menu('class App { void Run(Base b) { Missing(b.Get()); } }','Missing','生成方法',
    'partial class Base {}','partial class Base { public int Get() { return 1; } }');
  m.put('src/Base.More.zan','partial class Base { public string Get() { return "x"; } }');
  await m.apply();
  assert.equal(m.edits.length,0);
  assert.equal(m.notices.length,1);
});
test('a pending tests edit cannot invalidate the open src method plan or change its signature', async () => {
  const source='class App { void Run(Base b) { Missing(b.Get()); } }';
  const m=await menu(source,'Missing','生成方法','partial class Base {}',
    'partial class Base { public int Get() { return 1; } }');
  const path='tests/Base.More.zan', content='partial class Base { public string Get() { return "x"; } }';
  m.put(path,'partial class Base {}');
  m.state.tabs.push({path,content,changeTimer:1});
  await m.apply();
  assert.equal(m.rel.sourceOf(path),content);
  assert.equal(m.rel.at({path:'src/App.zan',line:1,column:source.indexOf('Get')+1}).symbol.path,'src/Base.More.zan');
  assert.deepEqual(m.notices,[]);
  assert.equal(m.edits.length,1);
  assert.equal(m.edits[0].range,source.lastIndexOf('}'));
  assert.match(m.edits[0].text,/private void Missing\(int arg1\)/);
});
test('a tests implementation cannot satisfy or cancel the open src interface plan', async () => {
  const m=await menu(partial,'App','实现接口',contract);
  const path='tests/App.More.zan', content='partial class App { public void Save() {} }';
  m.state.tabs.push({path,content,changeTimer:1});
  await m.apply();
  assert.equal(m.rel.sourceOf(path),content);
  assert.equal(m.rel.classParts(m.rel.outline('src/App.zan').types[0].type),undefined);
  assert.deepEqual(m.notices,[]);
  assert.equal(m.edits.length,1);
  assert.equal(m.edits[0].range,partial.lastIndexOf('}'));
  assert.match(m.edits[0].text,/public void Save\(\)/);
});
test('member actions never follow a reopened model, workspace switch or new version', async () => {
  for (const change of [s=>{s.modelsByKey['src/app.zan'].id='new';},s=>{s.workspaceRoot='X:/other';},
    s=>{s.modelsByKey['src/app.zan'].getVersionId=()=>4;}]) {
    const m = await menu(partial,'App','实现接口',contract);
    change(m.state);
    await m.apply();
    assert.equal(m.edits.length,0);
    assert.equal(m.notices.length,1);
  }
});
test('a pending sibling implementation invalidates an open quick fix without changing the active model', async () => {
  const m = await menu(partial,'App','实现接口',contract);
  m.state.tabs.push({path:'src/App.More.zan',content:'partial class App { public void Save() {} }',changeTimer:1});
  await m.apply();
  assert.equal(m.edits.length,0);
  assert.equal(m.notices.length,1);
});
for (const title of ['生成构造函数','生成公开属性']) {
  test(`${title} rechecks a partial base after the menu opens`, async () => {
    const m = await menu('class App : Base { private int _id; }','_id',title,'partial class Base {}');
    m.put('src/Base.More.zan','partial class Base { public int Id; public Base(int x) {} }');
    await m.apply();
    assert.equal(m.edits.length,0,title);
  });
}
test('ordinary root single-file actions still insert once at the physical closing brace', async () => {
  for (const [source,word,title,match] of [[contract+' '+partial,'App','实现接口',/void Save\(\)/],
    ['class App { private int _id; }','_id','生成构造函数',/App\(int id\)/],
    ['class App { private int _id; }','_id','生成公开属性',/int Id \{/]]) {
    const m = await menu(source,word,title);
    m.put('Other.zan','class Other {}');
    await m.apply();
    assert.equal(m.edits.length,1);
    assert.equal(m.edits[0].range,source.lastIndexOf('}'));
    assert.match(m.edits[0].text,match);
  }
});
