// node --test tests/editor.partial-types.test.cjs
'use strict';
const {test, afterEach} = require('node:test');
const assert = require('node:assert/strict');
global.window ??= {};
for (const module of ['zan-relations','zan-builtins','zan-intellisense']) require('../web/'+module+'.js');
const {ZanRelations:r,ZanIntelliSense:intel}=window;
const monaco={languages:{CompletionItemKind:{Method:0,Field:3,Property:9},
  CompletionItemInsertTextRule:{InsertAsSnippet:4}},Range:class {}};
const page='src/Page.zan', first='src/Product.zan', second='src/Product.More.zan';
const left=`public partial class Product {
    public int Stock;
    public int Pick(int id) { return id; }
}
`;
const right=`public partial class Product {
    public int Color;
    public string Pick(string code) { return code; }
}
`;
const caller=`class Page {
    public void Run(Product p) {
        int number=p.Pick(1);
        string text=p.Pick("x");
    }
}
`;
const put=(file,src)=>intel.indexWorkspaceFile(file,src);
afterEach(()=>intel.clearWorkspaceIndex());
function model(path) {
  const source=r.sourceOf(path), lines=source.split('\n');
  const m={getValue:()=>source,getVersionId:()=>1,getLineContent:n=>lines[n-1],
    getWordUntilPosition:({column})=>({word:'',startColumn:column,endColumn:column}),
    getWordAtPosition:({lineNumber,column})=>{
      const word=/^\w+/.exec(lines[lineNumber-1].slice(column-1))?.[0];
      return word && {word,startColumn:column,endColumn:column+word.length};
    }};
  intel.bindModelPath(m,path);
  return m;
}
function point(path,fragment,skip=0) {
  const src=r.sourceOf(path), n=src.indexOf(fragment);
  assert.ok(n>=0 && n===src.lastIndexOf(fragment),fragment);
  const lines=src.slice(0,n+skip).split('\n');
  return {path,line:lines.length,column:lines.at(-1).length+1};
}
const pos=({line,column})=>({lineNumber:line,column});
const location=({path,line,column})=>({path,line,column});
const labels=(p,m=model(p.path))=>intel.provideCompletions(monaco,m,pos(p),[]).suggestions.map(s=>s.label).sort();
const defs=(p,m=model(p.path))=>intel.definitionAt(m,pos(p)).map(location);
const hint=p=>intel.provideSignatureHelp(monaco,model(p.path),pos(p))?.value;
const pick=()=>point(page,'p.Pick(1)',2);
function checkCalls() {
  for (const [arg,type,param,file] of [['1','int','id',first],['"x"','string','code',second]]) {
    const call=point(page,`p.Pick(${arg})`,2), target=point(file,`Pick(${type}`);
    assert.deepEqual(defs(call),[target]);
    const sig=hint({...call,column:call.column+`Pick(${arg}`.length});
    assert.equal(sig.activeParameter,0);
    assert.equal(sig.signatures[sig.activeSignature].label,`${type} Product.Pick(${type} ${param})`);
    const data=r.at(target);
    assert.equal(r.at(call)?.symbol,data.symbol);
    assert.deepEqual(data.incoming.map(e=>location(e.site)),[call]);
  }
}
for (const order of ['forward','reverse']) test(`batch 18 split Product, physical overloads and references (${order})`,()=>{
  const files=[[first,left],[second,right],[page,caller]];
  for (const [path,source] of order==='forward'?files:files.reverse()) put(path,source);
  assert.deepEqual(labels(pick()),['Color','Pick','Stock']);
  checkCalls();
  assert.equal(r.uniqueType('Product'),null);
  assert.deepEqual(r.renameGroup(r.at(point(second,'Product')).symbol),[]);
  assert.deepEqual(intel.searchSymbols('Product.Pick').map(x=>x.path).sort(),[first,second].sort());
  for (const path of [first,second]) {
    const d=r.at(point(path,'Product'));
    assert.equal(d.symbol.path,path);
    assert.deepEqual(d.typeSites.map(location),[point(page,'Product')]);
    assert.equal(d.symbol.methods.length,1);
  }
});

test('add, edit, undo, remove and restore a part without touching the caller model',()=>{
  put(page,caller);put(first,left);
  const m=model(page), names=()=>labels(pick(),m);
  assert.deepEqual(names(),['Pick','Stock']);
  put(second,right);
  assert.deepEqual(names(),['Color','Pick','Stock']);
  checkCalls();
  put(second,right.replace('Color','Tint').replace('Pick','Other'));
  assert.deepEqual(names(),['Other','Pick','Stock','Tint']);
  assert.equal(r.at(point(page,'Pick("x")')),null);
  put(second,right);
  checkCalls();
  intel.removeWorkspaceFile(first);
  assert.deepEqual(names(),['Color','Pick']);
  assert.equal(r.at(pick()),null);
  put(first,left);
  checkCalls();
  put(second,right.replace('partial ',''));
  assert.deepEqual(names(),[]);
  assert.equal(r.at(pick()),null);
  put(second,right);
  checkCalls();
});

test('a sibling is visible inside the class, including private members, with exact UTF-16 sites',()=>{
  put(first,`public partial class Product {\r\n void Run() { /* 中文🙂 */ this.Load(); this.Color = 1; }\r\n}`);
  put(second,`public partial class Product {\r\n /* 🙂 */ private void Load() {} public int Color;\r\n}`);
  put(page,'class Page { void Run(Product p) { p.Load(); } }');
  const call=point(first,'Load'), field=point(first,'Color');
  assert.deepEqual(labels(call),['Color','Load','Run']);
  for (const [site,name] of [[call,'Load'],[field,'Color']]) {
    assert.deepEqual(defs(site),[point(second,name)]);
    assert.deepEqual(location(r.at(site).symbol),point(second,name));
  }
  assert.deepEqual(r.at(field).memberRefs.map(e=>location(e.site)),[field]);
  assert.deepEqual(labels(point(page,'Load')),['Color','Run']);
  assert.equal(r.at(point(page,'Load')),null);
});

test('qualified generic parts retain separate imports before substituting caller arguments',()=>{
  put('src/east.zan','namespace East; public class Row { public void A() {} }');
  put('src/west.zan','namespace West; public class Row { public void B() {} }');
  put(first,'using East;\nnamespace Store;\npublic partial class Product<T> { public Row Read() { return new Row(); } }');
  put(second,'using West;\nnamespace Store;\npublic partial class Product<T> { public Row Load() { return new Row(); } public T Current; }');
  put('src/other.zan','namespace Other; public partial class Product<T> { public int Foreign; }');
  put(page,`using East;
namespace Other;
class Page { void Run(Store.Product<Row> p) {
  p.Read().A(); p.Load().B(); p.Current.A();
} }`);
  assert.deepEqual(labels(point(page,'Read')),['Current','Load','Read']);
  for (const [fragment,name,file] of [['Read().A','A','src/east.zan'],['Load().B','B','src/west.zan'],['Current.A','A','src/east.zan']]) {
    const site=point(page,fragment,fragment.length-1);
    assert.deepEqual(labels(site),[name]);
    assert.equal(r.at(site)?.symbol.path,file);
    assert.deepEqual(defs(site),[point(file,name+'()')]);
  }
  assert.equal(r.uniqueType('Store.Product'),null);
});

test('an inherited generic view keeps both local parts and the physical base',()=>{
  put('src/base.zan','class Base<T> { public T Value; }');
  put('src/derived.zan','class Child : Product<int> {}');
  put(first,'partial class Product<T> { public T Read() { return this.Value; } }');
  put(second,'partial class Product<T> : Base<T> { public void Write(T value) {} }');
  put(page,'class Page { void Run(Child p) { int n=p.Read(); p.Write(1); } }');
  assert.deepEqual(labels(point(page,'Read')),['Read','Value','Write']);
  assert.equal(r.at(point(page,'Read'))?.symbol.path,first);
  assert.deepEqual(defs(point(page,'Write')),[point(second,'Write')]);
  assert.equal(r.at(point(first,'Value'))?.symbol.path,'src/base.zan');
});

test('two identical overloads stay ambiguous and never receive a confirmed edge',()=>{
  put(first,left);put(second,left.replace('Stock','Color').replace('id','key'));put(page,caller);
  assert.equal(r.at(pick()),null);
  assert.deepEqual(r.ambiguityAt(pick()).candidates.map(s=>s.path).sort(),[first,second].sort());
  assert.deepEqual(defs(pick()).map(s=>s.path).sort(),[first,second].sort());
  assert.equal(hint(point(page,'Pick(1)',6)),undefined);
  for (const path of [first,second]) assert.equal(r.at(point(path,'Pick')).incoming.length,0);
});

test('reject non-partial, mixed, malformed, unsupported and different generic declarations',()=>{
  put(page,caller);
  for (const [a,b] of [['class','class'],['partial class','class'],['partial class','partial struct'],
    ['partial struct','partial struct'],['partial interface','partial interface'],['partial class','/* partial */ class']]) {
    put(first,left.replace('partial class',a));put(second,right.replace('partial class',b));
    assert.deepEqual(labels(pick()),[],a+' + '+b);
    assert.equal(r.at(pick()),null);
  }
  put(first,left.replace('Product','Product<T>'));
  put(page,caller.replace('Product','Product<int>'));
  for (const suffix of ['','<U>','<T,U>','<T,>','<T,T>','<T']) {
    put(second,right.replace('Product','Product'+suffix));
    assert.deepEqual(labels(pick()),[],suffix);
    assert.equal(r.at(pick()),null);
  }
  put(second,right.replace('Product','Product<T>').trim().slice(0,-1));
  assert.deepEqual(labels(pick()),[]);
  assert.equal(r.at(pick()),null);
});

test('namespace choices stay separate, including equal-priority imports and a third duplicate',()=>{
  put(first,'namespace East;\n'+left);
  put(second,'namespace East;\n'+right);
  put('src/west.zan','namespace West;\n'+right.replace('Color','Foreign'));
  put(page,'using East;\n'+caller);
  assert.deepEqual(labels(pick()),['Color','Pick','Stock']);
  checkCalls();
  put('src/conflict.zan','namespace East;\nclass Product {}');
  assert.equal(r.at(pick()),null);
  assert.deepEqual(labels(pick()),[]);
  intel.removeWorkspaceFile('src/conflict.zan');
  put(page,'using East;\nusing West;\n'+caller);
  assert.equal(r.at(pick()),null);
  assert.deepEqual(labels(pick()),[]);
  put(page,caller.replace('Product','East.Product'));
  assert.deepEqual(labels(pick()),['Color','Pick','Stock']);
  assert.equal(r.at(pick()).symbol.path,first);
});

test('active project eviction, switch and package indexes cannot supply sibling declarations',()=>{
  const lib=intel.createSdkIndex('windows','External');
  lib.add('D:/packages/External/Product.zan',right.replace('Color','Foreign'));
  intel.setPackageIndexes(['External'],[lib.snapshot()]);
  try {
    put(first,left);put(second,right);put(page,caller);
    assert.deepEqual(labels(pick()),['Color','Pick','Stock']);
    intel.retainWorkspaceFiles([page,first]);
    assert.deepEqual(labels(pick()),['Pick','Stock']);
    assert.equal(r.at(point(page,'Pick("x")')),null);
    intel.clearWorkspaceIndex();
    put(second,right);put(page,caller);
    assert.deepEqual(labels(pick()),['Color','Pick']);
    assert.equal(r.at(pick()),null);
    const external='D:/other/src/Product.zan';
    put(external,left);
    assert.deepEqual(labels(pick()),['Color','Pick']);
    assert.deepEqual(defs(pick()),[]);
    assert.equal(r.at(pick()),null);
    assert.equal(r.at(point(page,'Pick("x")')).symbol.path,second);
    assert.deepEqual(r.at(point(external,'Pick')).incoming,[]);
  } finally { intel.setPackageIndexes([],[]); }
});

const rename=(file,fragment)=>r.renameGroup(r.at(point(file,fragment)).symbol).map(d=>d.symbol);
test('the read view cannot authorize renaming a split type, constructor, field, method or call',()=>{
  put(first,left.replace('public int Stock;', 'public Product() {} public int Stock;'));
  put(second,right.replace('public int Color;', 'public int Color { get; set; }'));
  put(page,caller);
  for (const [file,name] of [[first,'Product()'],[first,'Stock'],[second,'Product'],[second,'Color'],
    [first,'Pick'],[second,'Pick'],[page,'Pick(1)'],[page,'Pick("x")']]) {
    assert.deepEqual(rename(file,name),[],file+' '+name);
  }
  assert.deepEqual(rename(page,'Run').map(s=>s.name),['Run']);
});

test('rename rejects the entire expanded interface and override chain, including ordinary siblings',()=>{
  put('src/contract.zan','interface IPrice { int Price(int x); }');
  put('src/base.zan','class Base : IPrice { public virtual int Price(int x) { return x; } }');
  put('src/other.zan','class Other : IPrice { public int Price(int x) { return x; } }');
  const ordinary=['src/contract.zan','src/base.zan','src/other.zan'];
  const control=()=>{for (const file of ordinary) assert.deepEqual(
    rename(file,'Price(int').map(s=>s.path).sort(),[...ordinary].sort());};
  control();
  put(first,'partial class Product : Base { public int Stock; }');
  put(second,'partial class Product { public override int Price(int x) { return x; } }');
  const implementation=r.at(point(second,'Price(int'));
  assert.deepEqual(implementation.bases.map(s=>s.path).sort(),['src/base.zan','src/contract.zan']);
  for (const file of [...ordinary,second]) assert.deepEqual(rename(file,'Price(int'),[],file);
  intel.removeWorkspaceFile(second);
  control();
});

test('a direct interface implementation in another part blocks rename from either endpoint only',()=>{
  put('src/contract.zan','interface IPrice { int Price(int x); }');
  put(first,'partial class Product : IPrice {}');
  put(second,'partial class Product { public int Price(int x) { return x; } }');
  put('src/ordinary.zan','class Plain { public Plain() {} public int Price(int x) { return x; } public int Cost; }');
  assert.deepEqual(r.at(point('src/contract.zan','Price(int')).implementations.map(s=>s.path),[second]);
  for (const file of ['src/contract.zan',second]) assert.deepEqual(rename(file,'Price(int'),[],file);
  assert.deepEqual(rename('src/ordinary.zan','Price(int').map(s=>s.path),['src/ordinary.zan']);
  assert.deepEqual(rename('src/ordinary.zan','Cost').map(s=>s.name),['Cost']);
  assert.deepEqual(rename('src/ordinary.zan','Plain()').map(s=>s.kind),['class','method']);
});

test('implicit calls and shadowed arguments in a part keep their physical targets after undo',()=>{
  const src=`public partial class Product {
    public int Pick(int n) { return n; }
    public void Run() { Pick(Code); int Code=1; Pick(Code); Pick(this.Code); }
  }`;
  put(first,src);
  put(second,'public partial class Product { private string Code; private string Pick(string s) { return s; } }');
  const m=model(first);
  function verify() {
    for (const [fragment,path] of [['{ Pick(Code)',second],['1; Pick(Code)',first],['Pick(this.Code)',second]]) {
      const call=point(first,fragment,fragment.indexOf('Pick'));
      assert.deepEqual(defs(call,m),[point(path,'Pick('+ (path===first?'int':'string'))]);
      assert.equal(r.at(call)?.symbol.path,path);
    }
  }
  verify();
  put(first,src.replace('Pick(int','Other(int'));
  put(first,src);
  verify();
});

test('each overload parameter belongs to its declaring part’s imports, not the first file',()=>{
  put('src/a.zan','namespace A; public class Row {}');
  put('src/b.zan','namespace B; public class Row {}');
  put(first,'using A; namespace Shop; public partial class Product { public int Get(Row row) { return 1; } }');
  put(second,'using B; namespace Shop; public partial class Product { public string Get(Row row) { return ""; } }');
  put(page,'using Shop; class Page { void Run(Product p, A.Row a, B.Row b) { p.Get(a); p.Get(b); } }');
  for (const [arg,path] of [['a',first],['b',second]]) {
    const call=point(page,`Get(${arg})`);
    assert.deepEqual(defs(call),[point(path,'Get')]);
    assert.equal(r.at(call)?.symbol.path,path);
    assert.deepEqual(r.at(point(path,'Get')).incoming.map(e=>location(e.site)),[call]);
  }
  put(page,r.sourceOf(page).replace('using Shop; ',''));
  assert.equal(r.at(point(page,'Get(a)')),null);
  assert.deepEqual(labels(point(page,'Get(a)')),[]);
});

test('a conflicting declaration cannot supply a unique member by a global name fallback',()=>{
  put(first,left);put(page,caller);
  for (const other of [right.replace('public','internal'),right.replace('partial','partial static'),
    right.replace('partial','partial partial'),right.replace('partial',''),right.replace('Color','Stock')]) {
    put(second,other.replace('Pick','Other'));
    assert.deepEqual(labels(pick()),[]);
    assert.deepEqual(defs(pick()),[]);
    assert.equal(r.at(pick()),null);
  }
});

test('a third part contributes constructors but never imports a line inside a verbatim string',()=>{
  const third='src/forms/Product.Constructors.zan';
  put(first,left.replace('public int Stock;', 'public Product(int n) {} public int Stock;'));
  put(second,right);
  put(third,`public partial class Product {
    public Product(string name) {}
    private string Notes = @"
    public int Phantom;
    ";
  }`);
  put(page,caller.replace('int number=', 'var a=new Product(1); var b=new Product("x"); int number='));
  assert.deepEqual(labels(pick()),['Color','Pick','Stock']);
  for (const [argument,decl,path] of [['1','int',first],['"x"','string',third]]) {
    const hit=r.at(point(page,`Product(${argument})`));
    assert.deepEqual(location(hit.symbol),point(path,`Product(${decl}`));
    assert.deepEqual(r.renameGroup(hit.symbol),[]);
  }
  checkCalls();
});

test('a zero-argument duplicate cannot become the active signature by declaration order',()=>{
  put(first,'partial class Product { public int Read() { return 1; } }');
  put(second,'partial class Product { public int Read() { return 2; } }');
  put(page,'class Page { void Run(Product p) { p.Read(); } }');
  const site=point(page,'Read');
  assert.equal(r.at(site),null);
  assert.deepEqual(defs(site).map(t=>t.path).sort(),[first,second].sort());
  assert.equal(hint(point(page,'Read()',5)),undefined);
});

const foreign='tests/Product.More.zan';
const testSource=right.replace('Pick','OnlyInTest')+`class TestPage {
  void Run(Product p) { p.OnlyInTest("x"); p.Pick(1); }
}`;
const sourceCaller=caller.replace('Pick("x")','OnlyInTest("x")');
test('a test overload and field cannot join the src receiver when moving the same part between targets',()=>{
  put(first,left);put(page,caller.replace('int number=', 'int stock=p.Stock; int color=p.Color; int number='));
  const m=model(page),str=point(page,'Pick("x")'),color=point(page,'Color');
  function isolated() {
    assert.deepEqual(labels(pick(),m),['Pick','Stock']);
    assert.deepEqual(defs(pick(),m),[point(first,'Pick')]);
    assert.deepEqual(defs(point(page,'Stock'),m),[point(first,'Stock')]);
    for (const site of [str,color]) {
      assert.deepEqual(defs(site,m),[]);
      assert.equal(r.at(site),null);
    }
    assert.deepEqual(r.at(point(foreign,'Pick')).incoming,[]);
    assert.deepEqual(r.at(point(foreign,'Color')).memberRefs,[]);
  }
  put(foreign,right);
  isolated();
  intel.removeWorkspaceFile(foreign);put(second,right);
  checkCalls();
  assert.deepEqual(defs(color,m),[point(second,'Color')]);
  assert.deepEqual(r.at(point(second,'Color')).memberRefs.map(e=>location(e.site)),[color]);
  intel.removeWorkspaceFile(second);put(foreign,right);
  isolated();
});

test('an unbound model cannot borrow a standalone test declaration',()=>{
  put(foreign,testSource);put(page,sourceCaller);
  const m=model(page),site=point(page,'OnlyInTest');
  intel.bindModelPath(m,undefined);
  assert.deepEqual(labels(site,m),[]);
  assert.deepEqual(defs(site,m),[]);
});

for (const reverse of [false,true]) test(`workspace listing does not link src and a standalone test (reverse=${reverse})`,()=>{
  const entries=[[first,left],[foreign,testSource],[page,sourceCaller]];
  for (const [path,text] of reverse?entries.reverse():entries) put(path,text);
  const call=point(page,'OnlyInTest'), local=point(foreign,'OnlyInTest("x")'),decl=point(foreign,'OnlyInTest(string');
  assert.deepEqual(defs(call),[]);
  assert.equal(r.at(call),null);
  assert.deepEqual(labels(call),['Pick','Stock']);
  assert.equal(hint({...call,column:call.column+'OnlyInTest("x"'.length}),undefined);
  assert.deepEqual(defs(pick()),[point(first,'Pick')]);
  assert.deepEqual(defs(local),[decl]);
  assert.deepEqual(labels(local),['Color','OnlyInTest']);
  assert.deepEqual(r.at(decl).incoming.map(e=>location(e.site)),[local]);
  assert.deepEqual(r.at(point(first,'Pick')).incoming.map(e=>location(e.site)),[pick()]);
  assert.equal(r.at(point(foreign,'Pick(1)')),null);
  assert.deepEqual(defs(point(foreign,'Pick(1)')),[]);
  assert.deepEqual(defs(point(page,'Product')),[point(first,'Product')]);
  assert.deepEqual(r.at(point(first,'Product')).typeSites.map(location),[point(page,'Product')]);
  assert.equal(r.uniqueType('Product'),null);
});

test('nested src parts survive a same-qualified test and standalone declarations, including edit and removal',()=>{
  const sub='src/sales/tests/Product.More.zan', base='SRC/core/Product.zan';
  const shop=src=>'namespace Shop;\n'+src;
  put(base,shop(left));put(sub,shop(right));put(page,caller.replace('Product','Shop.Product'));
  const m=model(page);
  const check=()=>{
    assert.deepEqual(labels(pick(),m),['Color','Pick','Stock']);
    for (const [arg,path] of [['1',base],['"x"',sub]]) {
      const site=point(page,`Pick(${arg})`);
      assert.equal(r.at(site)?.symbol.path,path);
      assert.deepEqual(defs(site,m),[point(path,'Pick')]);
    }
  };
  check();
  for (const f of [foreign,'Product.zan','src2/Product.zan','examples/src/Product.zan']) {
    put(f,shop(testSource));
    check();
    assert.deepEqual(r.at(point(f,'OnlyInTest(string')).incoming.map(e=>e.site.path),[f]);
    put(f,shop('class Product { public int Conflict; }'));
    check();
    intel.removeWorkspaceFile(f);
    check();
  }
});

test('standalone files in the same directory are independent, including a lone remaining partial',()=>{
  for (const dir of ['tests/','examples/','']) {
    intel.clearWorkspaceIndex();
    const a=dir+'A.zan',b=dir+'B.zan';
    put(a,left+sourceCaller);put(b,testSource);
    const site=point(a,'OnlyInTest');
    assert.equal(r.at(site),null);
    assert.deepEqual(defs(site),[]);
    assert.deepEqual(labels(site),['Pick','Stock']);
    put(a,sourceCaller);
    const other=point(a,'OnlyInTest');
    assert.equal(r.at(other),null);
    assert.deepEqual(defs(other),[]);
    assert.deepEqual(labels(other),[]);
    assert.deepEqual(defs(point(a,'Product')),[]);
  }
});

test('src cannot fall back to the only partial in a standalone test after removal',()=>{
  put(foreign,testSource);put(page,sourceCaller);put(first,left);
  const m=model(page),site=point(page,'OnlyInTest');
  intel.removeWorkspaceFile(first);
  for (const p of [site,point(page,'Product')]) {
    assert.deepEqual(defs(p,m),[]);
    assert.equal(r.at(p),null);
  }
  assert.deepEqual(labels(site,m),[]);
  assert.deepEqual(r.at(point(foreign,'OnlyInTest(string')).incoming.map(e=>e.site.path),[foreign]);
});

test('the IDE project file list can withdraw a nested project under src and restore it',()=>{
  const nested='src/feature/tests/Product.More.zan';
  put(first,left);put(nested,right);put(page,caller);
  const m=model(page),call=point(page,'Pick("x")');
  const check=()=>{
    assert.deepEqual(labels(call,m),['Color','Pick','Stock']);
    assert.deepEqual(defs(call,m),[point(nested,'Pick(string')]);
    assert.deepEqual(r.at(point(nested,'Pick(string')).incoming.map(e=>location(e.site)),[call]);
  };
  check();
  // Simulate the list returned by CollectFiles after adding a child manifest.
  intel.retainWorkspaceFiles([page,first]);
  assert.deepEqual(labels(call,m),['Pick','Stock']);
  assert.deepEqual(defs(call,m),[]);
  assert.equal(r.at(call),null);
  put(nested,right);
  check();
});
