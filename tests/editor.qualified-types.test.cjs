// node --test tests/editor.qualified-types.test.cjs
'use strict';
const {test, beforeEach, afterEach} = require('node:test');
const assert = require('node:assert/strict');
global.window ??= {};
require('../web/zan-relations.js');
const r = window.ZanRelations;
const page = 'src/Page.zan', catalog = 'src/Catalog.zan', view = 'src/View.zan';
const item = `namespace Catalog;
public class Item {
    public int Key;
    public int Stock;
    public void Save() {}
}`;
const other = item.replace('Catalog','Screen').replace('int Key','string Key').replace('Stock','Color');
beforeEach(()=>r.clear());
afterEach(()=>r.clear());

function point(source, fragment, word = fragment) {
  const start = source.indexOf(fragment);
  assert.ok(start >= 0 && fragment.includes(word), fragment);
  const offset = start + fragment.indexOf(word);
  const lines = source.slice(0,offset).split('\n');
  return {path:page,line:lines.length,column:lines.at(-1).length+1,offset};
}
const symbol = (...args)=>r.at(point(...args))?.symbol;
const sites = (path, name='Item')=>r.list(path).find(d=>d.symbol.name===name && d.symbol.kind==='class')
  .typeSites.map(({path,line,column,offset,name})=>({path,line,column,offset,name})).sort((a,b)=>a.offset-b.offset);
const expected = (source, ...fragments)=>fragments.map(f=>({...point(source,f,'Item'),name:'Item'}));

// Same parameters and call sites as the qualified desktop/compiler control.
const run = `namespace Screen;
class Page {
    public int Show(int n) { return n; }
    public string Show(string s) { return s; }
    public void Run(Catalog.Item a, Item b) {
        int stock=a.Stock;
        a.Save();
        var first=Show(a.Key);
        int color=b.Color;
        b.Save();
        var second=Show(b.Key);
    }
}`;
for (const reverse of [false,true]) test(`qualified and short parameters keep distinct declarations and references (reverse=${reverse})`,()=>{
  const files = [[catalog,item],[view,other],[page,run]];
  for (const [file,text] of reverse ? files.reverse() : files) r.update(file,text);
  assert.deepEqual([29,37].map(column=>{
    const s = r.at({path:page,line:5,column})?.symbol;
    return [s?.path,s?.line,s?.column];
  }),[[catalog,2,14],[view,2,14]]);
  assert.deepEqual(sites(catalog),expected(run,'Item a'));
  assert.deepEqual(sites(view),expected(run,'Item b'));
  assert.deepEqual([symbol(run,'a.Save','Save').path,symbol(run,'b.Save','Save').path],[catalog,view]);
  assert.deepEqual(r.list(page).filter(d=>d.symbol.name==='Show').map(d=>
    [d.symbol.signature,d.incoming.map(e=>e.site.line)]),[['(int)',[8]],['(string)',[11]]]);
});

test('missing and malformed qualifiers never bind a unique short name',()=>{
  const src = 'class Page { void Run(Missing.Item a, Bad..Item b, Bad?.Item c, Item d) {} }';
  r.update(view,other);
  r.update(page,src);
  assert.deepEqual(sites(view),expected(src,'Item d'));
  for (const f of ['Item a','Item b','Item c']) assert.equal(symbol(src,f),undefined);
});

test('equal imports, duplicate full names, namespace edits and undo invalidate only the affected bindings',()=>{
  const src = 'using Catalog;\nusing Screen;\nclass Page { void Run(Catalog.Item a, Item b, Screen.Item c) {} }';
  r.update(catalog,item);
  r.update(view,other);
  r.update(page,src);
  function check(a,b) {
    assert.deepEqual(['Item a','Item b','Item c'].map(f=>symbol(src,f)?.path),[a,b,view]);
    assert.deepEqual(sites(catalog),a ? expected(src,'Item a') : []);
    assert.deepEqual(sites(view),b ? expected(src,'Item b','Item c') : expected(src,'Item c'));
  }
  check(catalog,undefined);
  r.update('Copy.zan',item);
  check(undefined,undefined);
  assert.deepEqual(sites('Copy.zan'),[]);
  r.remove('Copy.zan');
  check(catalog,undefined);
  r.update(catalog,item.replace('Catalog','Archive'));
  check(undefined,view);
  r.update(catalog,item);
  check(catalog,undefined);
});

test('nested type arguments and shadowing retain just the final identifier in UTF-16 coordinates',()=>{
  const src = `namespace Screen;
class Page<Item> {
    Item hidden;
    Box<Shop.Catalog.Item[], Box<Item>> field;
    Shop.Catalog.Item Read(Item x, Shop /* gap */ . Catalog.
        /* 中文🙂 */ Item arg) { return arg; }
}
class Second {
    void Run<Item>(Item local, Shop.Catalog.Item remote) { Copy<Shop.Catalog.Item>(remote); }
}`.replaceAll('\n','\r\n');
  r.update(catalog,item.replace('Catalog','Shop.Catalog'));
  r.update(view,other);
  r.update('Prefix.zan','class Shop {} class Catalog {}');
  r.update(page,src);
  assert.deepEqual(sites(catalog),expected(src,'Item[]','Item Read','Item arg','Item remote','Item>(remote)'));
  for (const s of sites(catalog)) {
    assert.equal(r.at({...s,column:s.column+3}).symbol.path,catalog);
    const next = r.at({...s,column:s.column+5});
    if (s.line===5) assert.equal(next?.symbol.name,'Read');
    else assert.equal(next,null);
  }
  assert.deepEqual(sites(view),[]);
  for (const name of ['Shop','Catalog']) assert.deepEqual(sites('Prefix.zan',name),[]);
});

test('explicit names survive generic constructor shadowing and typed lambda parameters',()=>{
  const src = `namespace Screen;
class Page<Item> {
    void Run() {
        var x=new Item();
        var y=new Catalog.Item();
        Apply((Catalog.Item arg) => arg.Save());
    }
}`;
  r.update(catalog,item);
  r.update(view,other);
  r.update(page,src);
  assert.deepEqual(sites(catalog),expected(src,'Catalog.Item()','Item arg'));
  assert.deepEqual(sites(view),[]);
  assert.equal(symbol(src,'new Item','Item'),undefined);
  assert.equal(symbol(src,'Catalog.Item()','Item').path,catalog);
  assert.equal(symbol(src,'Save').path,catalog);
});

test('qualified generic base and its argument select the inherited member from the correct namespace',()=>{
  const src = 'namespace Screen;\nclass Page : Catalog.Box<Catalog.Item> { void Run() { Read().Save(); } }';
  const box = '\npublic class Box<T> { public T Read() { return new T(); } }';
  r.update(catalog,item+box);
  r.update(view,other+box);
  r.update(page,src);
  assert.deepEqual(r.list(page)[0].bases.map(s=>s.path),[catalog]);
  assert.equal(symbol(src,'Box').path,catalog);
  assert.equal(symbol(src,'Save').path,catalog);
  assert.deepEqual(sites(catalog),expected(src,'Item>'));
  assert.deepEqual(sites(view),[]);
});

test('local declarations and type operators do not consume value references with the same spelling',()=>{
  const src = `namespace Screen;
class Holder { public Item Item; }
class Page { void Run(Holder Catalog, object x) {
    Catalog.Item a; a.Save();
    var flag=x is Catalog.Item;
    var y=x as Catalog.Item;
    var t=typeof(Catalog.Item);
    Catalog.Item.Save();
} }`;
  r.update(catalog,item);
  r.update(view,other);
  r.update(page,src);
  assert.deepEqual(sites(catalog),expected(src,'Item a','is Catalog.Item','as Catalog.Item','typeof(Catalog.Item'));
  assert.deepEqual(sites(view),expected(src,'Item Item'));
  assert.equal(symbol(src,'a.Save','Save').path,catalog);
  assert.equal(symbol(src,'Item.Save','Save').path,view);
  assert.equal(symbol(src,'Item.Save').kind,'field');
  assert.deepEqual(r.localAtPoint(point(src,'Catalog,')).binding.uses.map(s=>s.offset),
    [point(src,'Catalog.Item.Save').offset]);
});

test('qualified constructions count once and preserve constructor, initializer and inferred receiver identity',()=>{
  const src = `namespace Screen;
class Page { void Run() {
    var a=new Catalog.Item(1); a.Save();
    var b=new Catalog.Item(2) { Stock=2 }; b.Save();
    var c=new Catalog.Item[1]; c[0].Save();
    new Catalog.Box<Catalog.Item>().Read().Save();
    var d=new Item(); d.Save();
} }`;
  r.update(catalog,item.replace('public int Key;', 'public Item(int n) {} public int Key;')+
    '\npublic class Box<T> { public T Read() { return new T(); } }');
  r.update(view,other);
  r.update(page,src);
  assert.deepEqual(sites(catalog),expected(src,'Item(1)','Item(2)','Item[1]','Item>'));
  assert.deepEqual(sites(view),expected(src,'Item()'));
  assert.equal(symbol(src,'Item(1)').ctor,true);
  assert.equal(symbol(src,'Stock').path,catalog);
  assert.equal(symbol(src,'Box').path,catalog);
  assert.deepEqual(['a.Save','b.Save','c[0].Save','Read().Save','d.Save'].map(f=>symbol(src,f,'Save')?.path),
    [catalog,catalog,catalog,catalog,view]);
});
