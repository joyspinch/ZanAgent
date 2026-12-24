// Run with node --test tests/editor.test.cjs. No model, SDK or browser needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window = {};
require('../web/zan-tabs.js');
require('../web/zan-task-tracking.js');
require('../web/zan-file-tree.js');
require('../web/zan-quick-open.js');
require('../web/zan-documents.js');
require('../web/zan-diagnostics.js');
require('../web/zan-relations.js');
require('../web/designer.js');
test('designer inserts events in the matching class only, preserves CRLF and navigates past comments',()=>{
  const d=window.ZanDesigner._testHelpers;
  const source='// class Form { }\r\nclass Helper { public void Submit() {} }\r\nclass Form {\r\n    string label = "}";\r\n}\r\n';
  const handlers=[{name:'Submit'}];
  const result=d.injectEventStubsIntoZan(source,'Form',handlers);
  assert.deepEqual(result.added,['Submit']);
  assert.equal(result.code.replaceAll('\r\n','').includes('\n'),false);
  assert.ok(result.code.startsWith(source.slice(0,-3)));
  assert.equal(d.findHandlerLineInZan(result.code,'Submit','Helper'),2);
  assert.equal(d.findHandlerLineInZan(result.code,'Submit','Form'),6);
  assert.deepEqual(d.injectEventStubsIntoZan(result.code,'Form',handlers).added,[]);
});
test('designer refuses ambiguous, malformed, missing or unrelated event targets',()=>{
  const d=window.ZanDesigner._testHelpers;
  for(const src of ['', 'class Other {}', 'class Form {', 'class Form {} class Form {}',
    'class Form { int Submit; }', 'class Form { void Submit(){} void Submit(int n){} }']){
    const result=d.injectEventStubsIntoZan(src,'Form',[{name:'Submit'}]);
    assert.ok(result.error,src);
    assert.equal(result.code,src);
  }
});
require('../web/zan-http-database.js');
require('../web/zan-http-models.js');
require('../web/zan-http-fields.js');
require('../web/zan-http-references.js');
require('../web/zan-http-review.js');
require('../web/zan-changes.js');
window.markdownit=require('../web/assets/markdown-it/markdown-it.min.js');
require('../web/zan-markdown.js');
require('../web/zan-debug.js');
require('../web/zan-project-map.js');
require('../web/zan-architecture.js');
require('../web/zan-references.js');
require('../web/zan-actions.js');
require('../web/zan-refactor.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense.js');
require('./editor.namespace-return.cjs');
require('../web/zan-workspace.js');
require('../web/zan-packages.js');
const { ZanIntelliSense: intel, ZanDocumentSync: Sync } = window;
test('publish WebView capture leaves save, definition, preview and references to the editor', () => {
  const host=fs.readFileSync(path.join(__dirname,'../src/WebSecurity.zan'),'utf8');
  const script=host.match(/string antiInspectJs = @"([\s\S]*?)";/);
  assert.ok(script);
  const listeners=[];
  require('node:vm').runInNewContext(script[1],{window:{addEventListener(name,handler){
    if(name==='keydown')listeners.push(handler);
  }}});
  function press(key,modifiers={}) {
    let prevented=false,stopped=false;
    const event={key,...modifiers,preventDefault(){prevented=true},stopPropagation(){stopped=true},stopImmediatePropagation(){stopped=true}};
    for(const handler of listeners)handler(event);
    assert.equal(stopped,false,key);
    return prevented;
  }
  for(const modifiers of [{},{altKey:true},{shiftKey:true},{ctrlKey:true}])assert.equal(press('F12',modifiers),false);
  for(const shiftKey of [false,true])assert.equal(press(shiftKey?'S':'s',{ctrlKey:true,shiftKey}),false);
  assert.equal(press('u',{ctrlKey:true}),true);
});
test('tree index keeps empty directories and file identity across path separators', async ()=>{
  const {items,roots}=await window.ZanTreeView.build([
    {path:'readme.md'}, {path:'src\\Z.zan',size:7}, {path:'src/A.zan'},
    {path:'src/空目录',directory:true}, {path:'src',directory:true}, {path:'__proto__/B.zan'}
  ],()=>true);
  assert.equal(items.size,7);
  assert.deepEqual(roots.map(item=>item.type),['dir','dir','file']);
  const src=items.get('src');
  assert.deepEqual(src.children.map(item=>item.name),['空目录','A.zan','Z.zan']);
  assert.deepEqual(items.get('src/空目录').children,[]);
  assert.equal(items.get('src/z.zan').path,'src/Z.zan');
  assert.equal(items.get('src/z.zan').size,7);
  assert.equal(items.get('src/z.zan').parent,src);
  assert.equal(items.get('__proto__/b.zan').depth,1);
});
test('tree indexing discards a superseded listing and leaves the next root independent', async ()=>{
  const build=window.ZanTreeView.build;
  assert.equal(await build([{path:'old/Previous.zan'}],()=>false),null);
  const current=await build([{path:'new/Current.zan'}],()=>true);
  assert.deepEqual([...current.items.keys()],['new','new/current.zan']);
});
const monaco = {
  languages: { CompletionItemKind: { Method: 0, Field: 3, Property: 9 }, CompletionItemInsertTextRule: { InsertAsSnippet: 4 } },
  Range: class Range {}
};
const order = `public class Order {
    public int Count;
    public Order Next(int offset) { return this; }
    public int Total(int price) { return Count * price; }
    public string Name { get; set; }
}`;
function load() {
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Order.zan', order);
  intel.indexWorkspaceFile('Invoice.zan', order.replaceAll('Order', 'Invoice'));
}
function at(line) {
  const position = { lineNumber: 5, column: line.length + 1 };
  const model = {
    getValue: () => `class Test {\n    void Run() {\n        var item = new Order();\n\n${line}\n    }\n}`,
    getLineContent: () => line,
    getVersionId: () => 1,
    getWordUntilPosition: () => ({ startColumn: line.length + 1, endColumn: line.length + 1 }),
    getWordAtPosition: () => ({ word: 'Total', startColumn: line.lastIndexOf('Total') + 1, endColumn: line.length + 1 })
  };
  return [model, position];
}

test('typed chains share the receiver across completions, hover, parameters and F12', () => {
  load();
  for (const prefix of ['item.', 'item.Next(1).', 'item?.Next(Math.Max(2, 3))?.', 'new Order().Next(1).']) {
    const result = intel.provideCompletions(monaco, ...at(prefix), [{ label: 'Next', kind: 0, detail: 'LSP' }]);
    assert.deepEqual(result.suggestions.map(s => s.label).sort(), ['Count', 'Name', 'Next', 'Total']);
    assert.equal(result.suggestions[0].detail, 'LSP');
    const defs = intel.definitionAt(...at(prefix + 'Total'));
    assert.deepEqual(defs.map(d => [d.path, d.line, d.column]), [['Order.zan', 4, 16]]);
    assert.match(intel.provideHover(monaco, ...at(prefix + 'Total')).contents[0].value, /Order.Total/);
    assert.equal(intel.provideSignatureHelp(monaco, ...at(prefix + 'Total(')).value.signatures[0].label, 'int Order.Total(int price)');
  }
  assert.equal(intel.provideCompletions(monaco, ...at('item.Missing().'), []).suggestions.length, 0);
});

test('workspace search handles qualified names, edits, comments and large workspaces', () => {
  load();
  assert.equal(intel.searchSymbols('Total').length, 2);
  assert.equal(intel.searchSymbols('Order.Name')[0].kind, 'property');
  for (let i = 0; i < 1200; i++) intel.indexWorkspaceFile(`src/${i}.zan`, `class Item${i} {\n    public int GetItemCount() { return 0; }\n}`);
  assert.equal(intel.searchSymbols('Item1199.GetItemCount')[0].line, 2);
  assert.equal(intel.searchSymbols('GIC')[0].name, 'GetItemCount');
  intel.indexWorkspaceFile('Order.zan', '/*\nclass Hidden {\n}\n*/\nclass Basket {}');
  assert.equal(intel.searchSymbols('Hidden').length, 0);
  assert.equal(intel.searchSymbols('Order.Total').length, 0);
  intel.removeWorkspaceFile('Order.zan');
  assert.equal(intel.searchSymbols('Basket').length, 0);
  intel.clearWorkspaceIndex();
  assert.equal(intel.searchSymbols('').length, 0);
});

test('offsets in an incremental sync round-trip emoji, CRLF and multiline edits', async () => {
  let server = '', version = 0;
  function offset(pos) {
    const lines = server.split('\n');
    assert.ok(pos.character <= lines[pos.line].replace(/\r$/, '').length);
    return lines.slice(0, pos.line).reduce((total, l) => total + l.length + 1, 0) + pos.character;
  }
  const sync = new Sync('App.zan', async (method, p) => {
    if (method === 'wb_lsp_open') server = p.content;
    else {
      assert.equal(p.baseVersion, version);
      const a = offset(p.range.start), b = offset(p.range.end);
      assert.equal(p.content, Buffer.from(p.content).toString());
      server = server.slice(0, a) + p.content + server.slice(b);
    }
    return { ok: true, version: ++version };
  });
  for (const text of ['中文😀\r\nitem.', '中文😁\r\nitem.', '中文😁\nitem.', '中文😁\r\nitem.', '中文😁\r\nitem.Next().', 'test\n\n', '', 'a\r\nb', 'a\r\n测试\r\nb']) {
    assert.equal(await sync.ensure(text, true), true);
    assert.equal(server, text);
  }
});

test('seeded insert, delete, paste and undo operations keep mixed line endings and UTF-16 boundaries',async()=>{
  let seed=0x181215,server='',version=0;
  const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed*n/0x100000000)};
  const offset=({line,character})=>{
    const lines=server.split('\n');
    assert.ok(character<=lines[line].replace(/\r$/,'').length);
    const at=lines.slice(0,line).reduce((sum,row)=>sum+row.length+1,character);
    assert.ok(!/[\uDC00-\uDFFF]/.test(server[at]||''));
    return at;
  };
  const sync=new Sync('App.zan',async(method,p)=>{
    if(method==='wb_lsp_open')server=p.content;
    else {
      assert.equal(p.baseVersion,version);
      const a=offset(p.range.start),b=offset(p.range.end);
      assert.ok(a<=b);
      assert.equal(p.content,Buffer.from(p.content).toString());
      server=server.slice(0,a)+p.content+server.slice(b);
    }
    return {ok:true,version:++version};
  });
  const atoms=['\r\n','\n','😀','😁','订单','价','\t',' ','var ','new','int','[1]','{','}','.','value','()','// x'];
  let parts=['class A {','\r\n','    int[] x = new int[1];','\n','}'];
  const undo=[];
  for(let n=0;n<2500;n++){
    if(undo.length && random(8)===0) parts=undo.pop();
    else {
      if(undo.length>25) undo.shift();
      undo.push(parts.slice());
      parts.splice(random(parts.length+1),random(6),...Array.from({length:random(5)},()=>atoms[random(atoms.length)]));
    }
    const target=parts.join('');
    await sync.ensure(target,true);
    assert.equal(server,target,'edit '+n);
  }
});

test('concurrent providers share writes, skip obsolete snapshots and recover a rejected version', async () => {
  const calls = [];
  const sync = new Sync('App.zan', async (method, p) => {
    calls.push({ method, ...p });
    await new Promise(resolve => setImmediate(resolve));
    return { ok: !p.range, version: calls.length };
  });
  await Promise.all(Array.from({ length: 10 }, () => sync.ensure('old', true)));
  assert.equal(calls.length, 1);
  await Promise.all(['A', 'B', 'C', 'C'].map(s => sync.ensure(s, true)));
  assert.deepEqual(calls.map(c => c.content), ['old', 'A', 'A', 'C', 'C']);
  assert.equal(sync.text, 'C');
  assert.ok(calls[1].range && !calls[2].range);
  await sync.ensure('x', false);
  assert.equal(calls.at(-1).range, undefined);
  sync.closed = true;
  assert.equal(await sync.ensure('closed', true), false);
  assert.equal(sync.text, 'x');
});

test('the generated resource index matches the editor sources byte for byte', () => {
  const root = path.join(__dirname, '..'), web = path.join(root, 'web');
  const index = fs.readFileSync(path.join(root, 'src/WebAssets.zan'), 'utf8');
  const blob = fs.readFileSync(path.join(root, 'src/web_assets.bin'));
  for (let i = 0; i < blob.length; i++) blob[i] ^= 0xA5;

  // PackWeb.ScanDir("web", ..., true). Only open files discovered here, never
  // paths supplied by the generated index. Skip links, including junctions.
  const sources = new Map();
  function scan(dir, prefix) {
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const name = prefix + entry.name;
      if (entry.isSymbolicLink() || name.includes('node_modules')) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(file, name + '/');
      else if (entry.isFile() && !['package.json','package-lock.json','vite.config.js','.vue','.map'].some(ext=>name.endsWith(ext)) &&
          (!name.endsWith('.ts') || name.endsWith('.d.ts'))) sources.set(name, file);
    }
  }
  assert.ok(fs.lstatSync(web).isDirectory(), 'Expected a real web directory');
  scan(web, '');
  assert.ok(sources.size, 'Empty web resource tree');

  const seen = new Set(), differences = new Map();
  function report(name, reason) {
    if (!differences.has(name)) differences.set(name, new Set());
    differences.get(name).add(reason);
  }
  // Offsets are contiguous in emission order, independent of filesystem order
  // and of any edits to source lengths since the last pack.
  const row = /^\s*(?:index|entries)\.Add\(("\/(?:[^"\\]|\\["\\])*"),\s*new WebAssetEntry\(("\/(?:[^"\\]|\\["\\])*"),\s*"[^"]+",\s*(-?\d+),\s*(-?\d+)\)\);\s*$/;
  let end = 0;
  for (const [i,line] of index.split(/\r?\n/).entries()) {
    if (!line.includes('new WebAssetEntry') && !/^\s*(?:index|entries)\.Add\(/.test(line)) continue;
    const match = row.exec(line);
    if (!match) {
      report(`src/WebAssets.zan:${i+1}`, 'malformed index entry');
      continue;
    }
    const name = JSON.parse(match[1]).slice(1), target = JSON.parse(match[2]).slice(1);
    const start = Number(match[3]), size = Number(match[4]);
    if (name !== target) {
      report(name, 'key differs from entry path');
      report(target, 'entry path differs from key');
    }
    if (seen.has(name)) report(name, 'duplicate entry');
    seen.add(name);
    if (!sources.has(name)) report(name, 'stale or excluded entry');
    if (start !== end) report(name, `offset ${start}, expected ${end}`);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) ||
        start < 0 || size < 0 || start > blob.length || size > blob.length - start) {
      report(name, 'out of bounds');
      continue;
    }
    end = start + size;
    if (sources.has(name) && !blob.subarray(start,end).equals(fs.readFileSync(sources.get(name)))) {
      report(name, 'bytes differ');
    }
  }
  for (const name of sources.keys()) if (!seen.has(name)) report(name, 'missing entry');
  if (end !== blob.length) report('src/web_assets.bin', `indexed end ${end}, size ${blob.length}`);
  if (differences.size) {
    assert.fail([...differences.keys()].sort().map(name=>`Repack ${name} (${[...differences.get(name)].join(', ')})`).join('\n'));
  }
});

test('call sites follow scoped variables, receivers, nested expressions and static dispatch', () => {
  load();
  const rel = window.ZanRelations;
  const source = `class Shop {
    Order item;
    void First(Invoice item) { item.Total(1); this.item.Next(0).Total(item.Total(2)); }
    void Second() {
      { var item = new Invoice(); item.Total(3); }
      /* item.Total(0); */ string s = "😀 item.Total(0)"; item?.Total(4);
      // item.Total(0);
      var note = @"a\nitem.Total(0)";
      Order other = new Order(); other.Total(5); First(new Invoice());
      Shop.Ping();
    }
    static void Ping() { Ping(); }
  }`;
  intel.indexWorkspaceFile('src/Shop.zan', source);
  const get = (path, name) => rel.list(path).find(r => r.symbol.name === name);
  const orderCalls = get('Order.zan', 'Total').incoming;
  assert.deepEqual(orderCalls.map(e => e.site.line), [3, 6, 10]);
  assert.equal(orderCalls[1].site.column, source.split('\n')[5].lastIndexOf('Total') + 1);
  assert.deepEqual(get('Invoice.zan', 'Total').incoming.map(e => e.site.line), [3, 3, 5]);
  assert.deepEqual(get('src/Shop.zan', 'Ping').incoming.map(e => e.caller.name), ['Second', 'Ping']);
  for (const { site, callee } of orderCalls) assert.equal(rel.at(site).symbol, callee);
  assert.equal(rel.at({ path: 'src/Shop.zan', line: 7, column: 16 }), null);
  assert.equal(get('src\\SHOP.zan', 'First').incoming.length, 1);
});

test('interface, base class, override and caller relationships survive edits and deletions', () => {
  intel.clearWorkspaceIndex();
  const rel = window.ZanRelations;
  const index = intel.indexWorkspaceFile;
  index('I.zan', 'interface I { int Run(int x); } interface Other { void Stop(); }');
  index('A.zan', 'abstract class A : I, Other { public abstract int Run(int x); public void Stop() {} }');
  const worker = 'class Worker : A { public override int Run(int value) { base.Stop(); return value; } }';
  index('W.zan', worker);
  index('App.zan', 'class App { int Test(I obj) { return obj.Run(4); } }');
  const data = () => rel.list('I.zan');
  assert.deepEqual(data()[0].implementations.map(d => d.name), ['Worker']);
  assert.deepEqual(data()[1].implementations.map(d => d.owner), ['Worker']);
  assert.deepEqual(data()[2].implementations.map(d => d.name), ['Worker']);
  assert.deepEqual(rel.list('W.zan')[1].bases.map(d => d.owner), ['A', 'I']);
  assert.equal(rel.list('W.zan')[1].outgoing[0].callee.name, 'Stop');
  assert.equal(rel.list('W.zan')[1].incoming.length, 0);
  assert.equal(data()[1].incoming[0].caller.name, 'Test');
  index('W.zan', '\n' + worker.replace('int value', 'long value'));
  assert.equal(data()[1].implementations.length, 0);
  index('W.zan', '\n' + worker);
  assert.equal(data()[1].implementations[0].line, 2);
  intel.removeWorkspaceFile('W.zan');
  assert.equal(data()[1].implementations.length, 0);
  intel.clearWorkspaceIndex();
  assert.equal(data().length, 0);
});

test('unknown argument types, duplicate types and cyclic bases never select an arbitrary target', () => {
  intel.clearWorkspaceIndex();
  const rel = window.ZanRelations;
  intel.indexWorkspaceFile('A.zan', 'class A : B { void Run(int i) {} void Run(string s) {} void Run() {} }');
  intel.indexWorkspaceFile('B.zan', 'class B : A { void Test(A a) { a.Run(unknown); a.Run(); a.Missing(); } }');
  assert.deepEqual(rel.list('A.zan').slice(1).map(r => r.incoming.length), [0, 0, 1]);
  intel.indexWorkspaceFile('Copy.zan', 'class A { void Run() {} }');
  assert.equal(rel.list('B.zan')[1].outgoing.length, 0);
});

test('completion, hover and signatures use the cursor scope and inherited members', () => {
  load();
  intel.indexWorkspaceFile('Special.zan', 'class Special : Order { public void Apply(int count) {} }');
  intel.indexWorkspaceFile('Invoice.zan', 'class Invoice { public string Total(string tax) { return tax; } }');
  const source = `class Work {
    void First(Special item) {
      item.Total(1);
      { var item = new Invoice(); item.Total("a"); }
      item.Total(2);
    }
    void Other(Invoice item) { item.Total("b"); }
  }`;
  const lines = source.split('\n');
  const model = {
    getValue: () => source, getVersionId: () => 1,
    getLineContent: n => lines[n - 1],
    getWordUntilPosition: p => ({ startColumn: p.column, endColumn: p.column }),
    getWordAtPosition: p => ({ word: 'Total', startColumn: p.column, endColumn: p.column + 5 })
  };
  for (const n of [3, 4, 5, 7]) {
    const pos = { lineNumber: n, column: lines[n - 1].indexOf('Total') + 1 };
    const special = n === 3 || n === 5;
    const labels = intel.provideCompletions(monaco, model, pos, []).suggestions.map(x => x.label);
    assert.equal(labels.includes('Apply'), special);
    assert.equal(labels.includes('Next'), special);
    const expected = special ? /int Special.Total\(int price\)/ : /string Invoice.Total\(string tax\)/;
    assert.match(intel.provideHover(monaco, model, pos).contents[0].value, expected);
    assert.match(intel.provideSignatureHelp(monaco, model, { ...pos, column: pos.column + 6 }).value.signatures[0].label, expected);
  }
});

test('scoped collections, arrays and nullable declarations retain local type hints', () => {
  load();
  for (const [decl, label] of [['List<Order> item', 'Add'], ['Dictionary<string, Order> item', 'ContainsKey'], ['Order? item', 'Next'], ['Order[] item', 'Length']]) {
    const [model, pos] = at('item.');
    model.getValue = () => `class Test {\n    void Run() {\n        ${decl} = null;\n\nitem.\n    }\n}`;
    assert.ok(intel.provideCompletions(monaco, model, pos, []).suggestions.some(s => s.label === label), decl);
    if (decl.includes('?')) continue;
    const [indexed, cursor] = at('item[0].');
    indexed.getValue = model.getValue;
    assert.ok(intel.provideCompletions(monaco, indexed, cursor, []).suggestions.some(s => s.label === 'Next'), decl);
  }
});

const lookup = `class Lookup {
  public Lookup(string name) { }
  public Lookup(int id) { }
  public Invoice Find(string name) { return new Invoice(); }
  public Order Find(int id) { return new Order(); }
  public Order Find(int id, Dictionary<string, Order> cache, bool fresh) { return new Order(); }
  public int Key() { return 2; }
}`;
function overloadModel(body, after = '') {
  const prefix = `class App {\n    void Run(Lookup lookup, int number, string text) {\n        ${body}`;
  const lines = prefix.split('\n');
  const pos = { lineNumber: lines.length, column: lines.at(-1).length + 1 };
  const code = prefix + after + '\n    }\n}';
  const model = {
    getValue: () => code, getVersionId: () => 1,
    getLineContent: n => code.split('\n')[n - 1],
    getWordUntilPosition: () => ({ startColumn: pos.column, endColumn: pos.column }),
    getWordAtPosition: () => ({ word: 'Find', startColumn: pos.column, endColumn: pos.column + 4 })
  };
  return [model, pos];
}
function loadLookup() {
  load();
  intel.indexWorkspaceFile('Lookup.zan', lookup);
  intel.indexWorkspaceFile('Invoice.zan', 'class Invoice { public void Pay() {} }');
}

test('overload hints handle multiline and nested arguments, constructors and generic commas', () => {
  loadLookup();
  const hint = body => intel.provideSignatureHelp(monaco, ...overloadModel(body)).value;
  assert.equal(hint('lookup.Find(').signatures.length, 3);
  assert.equal(hint('lookup.Find("a,b("').activeSignature, 0);
  assert.equal(hint('lookup.Find(7').activeSignature, 1);
  assert.equal(hint('new Lookup(23').activeSignature, 1);
  assert.equal(hint('lookup.Find(lookup.Key(),').activeSignature, 2);
  const multi = hint('lookup.Find(\n        number, /* a, ( */ new Dictionary<string, Order>(),\n        ');
  assert.equal(multi.activeSignature, 2);
  assert.equal(multi.activeParameter, 2);
  assert.deepEqual(multi.signatures[2].parameters.map(p => p.label), ['int id', 'Dictionary<string, Order> cache', 'bool fresh']);
});

test('overloaded return types drive chains, inferred locals, hover and call counts', () => {
  loadLookup();
  const labels = body => intel.provideCompletions(monaco, ...overloadModel(body), []).suggestions.map(s => s.label);
  assert.deepEqual(labels('lookup.Find("a,b").'), ['Pay']);
  assert.ok(labels('lookup.Find(number).').includes('Next'));
  assert.ok(labels('lookup.Find(lookup.Key()).').includes('Total'));
  assert.deepEqual(labels('var bill = lookup.Find(text);\n        bill.'), ['Pay']);
  assert.deepEqual(labels('lookup.Find(unknown).'), []);
  assert.match(intel.provideHover(monaco, ...overloadModel('lookup.', 'Find(7);')).contents[0].value, /Order Lookup.Find\(int id\)/);
  const [model] = overloadModel('var bill = lookup.Find(text); bill.Pay(); lookup.Find(lookup.Key()).Total(2); lookup.Find(unknown);');
  intel.indexWorkspaceFile('App.zan', model.getValue());
  const find = window.ZanRelations.list('Lookup.zan').filter(r => r.symbol.name === 'Find');
  assert.deepEqual(find.map(r => r.incoming.length), [1, 1, 0]);
  assert.equal(window.ZanRelations.list('Invoice.zan')[1].incoming.length, 1);
});

test('optional parameters keep declaration identity for omitted arguments, constructors and chains', () => {
  loadLookup();
  const code=`class Lookup {
    public Lookup(int limit = 2) {}
    public Invoice Find(int id, string prefix = "x,y", bool flag = false) { return new Invoice(); }
  }`;
  intel.indexWorkspaceFile('Lookup.zan',code);
  const [app]=overloadModel('new Lookup(); lookup.Find(1).Pay(); lookup.Find(1, "x"); lookup.Find(1,"x",false); lookup.Find(); lookup.Find(1,2);');
  intel.indexWorkspaceFile('App.zan',app.getValue());
  const refs=()=>window.ZanRelations.list('Lookup.zan').filter(m=>m.symbol.kind==='method').map(m=>m.incoming.length);
  assert.deepEqual(refs(),[1,3]);
  assert.equal(window.ZanRelations.list('Invoice.zan').find(m=>m.symbol.name==='Pay').incoming.length,1);
  assert.ok(intel.provideCompletions(monaco,...overloadModel('lookup.Find(1).'),[]).suggestions.some(m=>m.label==='Pay'));
  const hint=intel.provideSignatureHelp(monaco,...overloadModel('lookup.Find(1, ')).value;
  assert.match(hint.signatures[0].label,/string prefix = "x,y", bool flag = false/);
  intel.indexWorkspaceFile('Lookup.zan',code.replace(' = "x,y"',''));
  assert.deepEqual(refs(),[1,2]);
  intel.indexWorkspaceFile('Lookup.zan',code.replace(' = "x,y"',' = '));
  assert.deepEqual(refs(),[1,2]);
});

test('optional overloads do not invent references on ties or missing required arguments',()=>{
  loadLookup();
  intel.indexWorkspaceFile('Lookup.zan',`class Lookup {
    public void Pick(int n, string s = "") {}
    public void Pick(int n, bool v = true) {}
    public void Apply<T>(T x, int n = 0) {}
  }`);
  const [app]=overloadModel('lookup.Pick(1); lookup.Pick(); lookup.Pick(2,false); lookup.Apply(1); lookup.Apply<int>(1);');
  intel.indexWorkspaceFile('App.zan',app.getValue());
  const methods=window.ZanRelations.list('Lookup.zan').filter(m=>m.symbol.kind==='method');
  assert.deepEqual(methods.map(m=>m.incoming.length),[0,1,2]);
  const pending=window.ZanRelations.projectCalls().unmatched.filter(x=>x.site.name==='Pick');
  assert.deepEqual(pending.map(x=>x.reason),['重载歧义，2 个候选','实参数量不匹配']);
  assert.deepEqual(methods.map(m=>m.ambiguous?.length || 0),[1,1,0]);
  assert.equal(window.ZanRelations.at(pending[0].site),null);
  assert.equal(methods[0].ambiguous[0],pending[0]);
  const point={...pending[0].site,path:'APP.ZAN',column:pending[0].site.column+2};
  assert.deepEqual(window.ZanRelations.ambiguityAt(point).candidates,methods.slice(0,2).map(m=>m.symbol));
  assert.equal(window.ZanRelations.ambiguityAt(pending[1].site),null);
  assert.throws(()=>window.ZanWorkspace.localRename(point,'Pick','Choose'),/重载歧义/);
  intel.indexWorkspaceFile('App.zan',app.getValue().replace('Pick(1)','Pick(1,"x")'));
  assert.equal(window.ZanRelations.ambiguityAt(point),null);
  const updated=window.ZanRelations.list('Lookup.zan').filter(m=>m.symbol.kind==='method');
  assert.deepEqual(updated.map(m=>m.incoming.length),[1,1,2]);
  assert.ok(updated.every(m=>!m.ambiguous));
});

test('merged completion enriches plain names, respecting server snippets and existing parentheses', () => {
  loadLookup();
  const suggest = (server, after = '') => intel.provideCompletions(monaco, ...overloadModel('lookup.', after), [server]).suggestions.filter(s => s.label === 'Find');
  const plain = { label: 'Find', kind: 0, insertText: 'Find', detail: 'Invoice Find(string name)' };
  const items = suggest(plain);
  assert.equal(items.length, 1);
  assert.match(items[0].detail, /3 个重载/);
  assert.equal(items[0].insertText, 'Find($1)$0');
  assert.equal(items[0].command.id, 'editor.action.triggerParameterHints');
  assert.equal(suggest(plain, '(7)')[0].insertText, 'Find');
  assert.equal(suggest({ ...plain, insertText: 'Find(${1:id})', insertTextRules: 4 })[0].insertText, 'Find(${1:id})');
  assert.equal(plain.insertText, 'Find');
});

test('member lists separate static and instance access, respecting private and inherited protected visibility', () => {
  intel.clearWorkspaceIndex();
  const base = `class Base {
    private int secret;
    protected int inherited;
    public int price;
    private static int limit;
    public static Base Make() { return new Base(); }
    public void Reset() {}
  }`;
  intel.indexWorkspaceFile('Base.zan', base);
  const labels = (expr, owner = 'class App') => {
    const [m, pos] = overloadModel(expr);
    const text = m.getValue().replace('class App', owner).replace('Lookup lookup', 'Base lookup');
    m.getValue = () => text;
    return intel.provideCompletions(monaco, m, pos, []).suggestions.map(s => s.label).sort();
  };
  assert.deepEqual(labels('Base.'), ['Make']);
  assert.deepEqual(labels('lookup.'), ['Reset', 'price']);
  assert.deepEqual(labels('Base.Make().'), ['Reset', 'price']);
  assert.deepEqual(labels('base.', 'class App : Base'), ['Reset', 'inherited', 'price']);
  const [m, pos] = overloadModel('this.');
  pos.lineNumber = 7;
  m.getValue = () => base.replace('void Reset() {}', 'void Reset() { this. }');
  pos.column = m.getValue().split('\n')[6].indexOf('this.') + 6;
  m.getLineContent = n => m.getValue().split('\n')[n - 1];
  assert.ok(intel.provideCompletions(monaco, m, pos, []).suggestions.some(s => s.label === 'secret'));
});

test('quick fixes implement only missing overloads across generic bases and diamond interfaces', () => {
  const rel = window.ZanRelations;
  rel.clear();
  rel.update('src/Base.zan', `interface IStore<T> {
    T Read(int id);
    T Read(string key);
    void Save(T value);
    void Clear();
    static void Setup();
    int Size() { return 0; }
  }
  interface ILeft<U> : IStore<U> {}
  interface IRight : IStore<string> {}
  abstract class Base<V> : ILeft<V> {
    public V Read(int other) { throw new System.Exception("test"); }
    protected abstract V Get();
  }`);
  const source = ['// 😀', 'class Cache : Base<string>,', '\tIRight {', '\tpublic void Clear() {}',
    '\t// keep this }', '}', 'class Next {}'].join('\r\n');
  const fix = text => {
    rel.update('src/Cache.zan', text);
    return window.ZanActions.implement('src/Cache.zan', text, 3, 2);
  };
  const edit = fix(source);
  assert.equal(edit.title, '实现接口和抽象方法（3 项）');
  assert.match(edit.text, /\tprotected override string Get\(\)/);
  assert.match(edit.text, /\tpublic string Read\(string key\) \{\r\n\t\tthrow new System.Exception\("TODO Cache.Read"\);/);
  assert.match(edit.text, /\tpublic void Save\(string value\)/);
  assert.doesNotMatch(edit.text, /(?<!\r)\n|Clear|Size|Setup|Read\(int/);
  const result = source.slice(0, edit.start) + edit.text + source.slice(edit.start);
  assert.ok(result.endsWith('}\r\nclass Next {}'));
  assert.equal(fix(result), null);
  const save = rel.list('src/Base.zan').find(r => r.symbol.name === 'Save');
  assert.deepEqual(save.implementations.map(s => [s.owner, s.signature]), [['Cache', '(string)']]);
  assert.deepEqual(rel.at(save.implementations[0]).bases, [save.symbol]);
  assert.deepEqual(rel.list('src/Base.zan')[0].implementations.map(s => s.name), ['Cache']);
});

test('quick fixes preserve an inline class, accept qualified signatures and handle multiple interface instances', () => {
  const rel = window.ZanRelations;
  rel.clear();
  rel.update('src/I.zan', `interface I<T> { System.Result<T> Map(Dictionary<string, T[]> data); }`);
  const source = '  class C : I<string>, I<int> {} // trailing';
  rel.update('src/C.zan', source);
  const edit = window.ZanActions.implement('src/C.zan', source, 1, 9, '  ');
  assert.equal(edit.title, '实现接口方法（2 项）');
  assert.ok(edit.text.startsWith('\n    public System.Result<string> Map(Dictionary<string, string[]> data)'));
  assert.match(edit.text, /System.Result<int> Map\(Dictionary<string, int\[\]> data\)/);
  const result = source.slice(0, edit.start) + edit.text + source.slice(edit.start);
  assert.ok(result.endsWith('\n  } // trailing'));
  rel.update('src/C.zan', result);
  assert.equal(window.ZanActions.implement('src/C.zan', result, 1, 9), null);
  assert.equal(rel.list('src/I.zan')[1].implementations.length, 2);
});

test('quick fixes refuse ambiguous or incomplete declarations, signature conflicts and stale offsets', () => {
  const rel = window.ZanRelations;
  const contract = 'interface I { void Run(); }';
  for (const [types, source] of [
    [contract + contract, 'class C : I {}'],
    [contract + ' class C {}', 'class C : I {}'],
    [contract, 'class C : I, Missing {}'],
    [contract, 'class C : I {'],
    [contract, 'class C : I { public int Run; }'],
    [contract, 'class C : I { public static void Run() {} }'],
    [contract, 'abstract public class C : I { public abstract void Run(); }'],
    [contract, 'class C : I { public int Run() { return 1; } }'],
    [contract + ' interface J { string Run(); }', 'class C : I, J {}'],
    ['interface I : J { void Run(); } interface J : I {}', 'class C : I {}'],
    ['interface I<T> { T Get(); }', 'class C : I {}'],
    [contract, 'class C : I { public void Run() {} }']
  ]) {
    rel.clear();
    rel.update('src/I.zan', types);
    rel.update('src/C.zan', source);
    assert.equal(window.ZanActions.implement('src/C.zan', source, 1, 8), null, types + source);
  }
  rel.clear();
  rel.update('src/I.zan', 'abstract class Base { public abstract void Run(); }');
  const source = 'class C : Base {\n    // Run()\n}';
  rel.update('src/C.zan', source);
  assert.equal(window.ZanActions.implement('src/C.zan', source, 1, 8).title, '实现抽象方法（1 项）');
  assert.equal(window.ZanActions.implement('src/C.zan', ' ' + source, 1, 8), null);
  assert.equal(window.ZanActions.implement('src/C.zan', source, 2, 8), null);
});

test('constructor edits preserve the default overload and use only uninitialized instance fields', () => {
  const rel = window.ZanRelations;
  rel.clear();
  const source = ['// 😀', 'class Item<T> {', '\tprivate readonly int _id;', '\tprivate string Name;',
    '\tprivate string _name;', '\tprivate List<T[]> _items;', '\tprivate System.DateTime[] Dates;',
    '\tpublic static int Total;', '\tpublic const int Limit = 2;', '\tprivate int Stock = 3;',
    '\tpublic int Current { get; set; }', '\t// untouched', '}', 'class Other {}'].join('\r\n');
  rel.update('src/Item.zan', source);
  const fix = window.ZanActions.generateConstructor('src/Item.zan', source, 2, 8);
  assert.equal(fix.title, '生成构造函数（5 个字段）');
  assert.match(fix.text, /\tpublic Item\(\) \{\}\r\n\r\n\tpublic Item\(int id, string name, string name2, List<T\[\]> items, System.DateTime\[\] dates\)/);
  assert.match(fix.text, /\t\tthis\._name = name2;/);
  assert.doesNotMatch(fix.text, /(?<!\r)\n|Total|Stock|Limit|Current/);
  const result = source.slice(0, fix.start) + fix.text + source.slice(fix.start);
  assert.ok(result.endsWith('}\r\nclass Other {}'));
  rel.update('src/Item.zan', result);
  assert.equal(window.ZanActions.generateConstructor('src/Item.zan', result, 2, 8), null);
  assert.equal(window.ZanActions.generateConstructor('src/Item.zan', source, 2, 8), null);
});

test('constructor edits honor selected fields, existing signatures and base constructor accessibility', () => {
  const rel = window.ZanRelations;
  const generate = window.ZanActions.generateConstructor;
  rel.clear();
  const source = `class Entry : Base {
    private string _class;
    private int ID;
    private bool Enabled;
    public Entry(bool state) : base() { this.Enabled = state; }
}`;
  rel.update('src/Entry.zan', source);
  for (const decl of ['', 'class Base { private Base() {} }', 'class Base { public Base(int id) {} }', 'class Base : Entry {}']) {
    rel.update('src/Base.zan', decl);
    assert.equal(generate('src/Entry.zan', source, 1, 7), null);
  }
  rel.update('src/Base.zan', 'class Base { protected Base() {} }');
  const selection = { start: source.indexOf('private'), end: source.indexOf('private bool') };
  const fix = generate('src/Entry.zan', source, 2, 1, '    ', selection);
  assert.match(fix.text, /public Entry\(string _class, int id\)/);
  assert.doesNotMatch(fix.text, /Enabled|public Entry\(\)/);
  assert.equal(generate('src/Entry.zan', source, 4, 20), null);
  assert.match(generate('src/Entry.zan', source, 3, 18).text, /Entry\(int id\)/);
  for (const text of ['static class Entry { int id; }', 'class Entry { int id = 1; }', 'partial class Entry { int id; }',
    'class Entry { int id;', 'class Entry { static int id; }', 'class Entry { int id; } class Entry {}']) {
    rel.update('src/Entry.zan', text);
    assert.equal(generate('src/Entry.zan', text, 1, 10), null, text);
  }
});

test('property edits use only private fields, preserve readonly and avoid collisions with inherited members', () => {
  const rel = window.ZanRelations;
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('src/Base.zan', 'class Base { public int Price { get; set; } }');
  const source = `class Order : Base {
    private readonly int _id;
    private string name = "abc";
    private int _price;
    private int _count;
    private static int _limit;
    public int Size;
    public int Count() { return 1; }
}`;
  intel.indexWorkspaceFile('src/Order.zan', source);
  const range = { start: source.indexOf('private'), end: source.indexOf('public int Count') };
  const generate = window.ZanActions.generateProperties;
  assert.equal(generate('src/Order.zan', source, 1, 8), null);
  const single = generate('src/Order.zan', source, 2, 27);
  assert.match(single.text, /public int Id/);
  assert.doesNotMatch(single.text, /set |Name/);
  const fix = generate('src/Order.zan', source, 2, 1, '    ', range);
  assert.equal(fix.title, '生成公开属性（2 项）');
  assert.match(fix.text, /get \{ return this\._id; \}/);
  assert.match(fix.text, /set \{ this\.name = value; \}/);
  assert.doesNotMatch(fix.text, /Price|Count|Limit|Size|this\._id =/);
  const result = source.slice(0, fix.start) + fix.text + source.slice(fix.start);
  intel.indexWorkspaceFile('src/Order.zan', result);
  assert.equal(generate('src/Order.zan', result, 2, 1, '    ', range), null);
  const suggestions = intel.provideCompletions(monaco, ...at('item.'), []).suggestions;
  assert.ok(suggestions.some(s => s.label === 'Name' && s.kind === monaco.languages.CompletionItemKind.Property));
  assert.ok(!suggestions.some(s => s.label === '_id' || s.label === 'name'));
  assert.equal(rel.uniqueType('Order').fieldDefs.find(f => f.name === 'Id').kind, 'property');
});

test('new expressions navigate to distinct constructor overloads and keep ambiguous calls on the type', () => {
  const rel = window.ZanRelations;
  intel.clearWorkspaceIndex();
  const source = `class Entry {
    public Entry(int id) {}
    public Entry(string name) {}
    private Entry(bool flag) {}
    public Entry() {}
}`;
  intel.indexWorkspaceFile('Entry.zan', source);
  const app = `class App { void Main() {
    var a = new Entry(7);
    var b = new Entry("hello");
    var c = new Entry(true);
    var d = new Entry(unknown);
    var e = new Entry();
} }`;
  intel.indexWorkspaceFile('App.zan', app);
  const hit = line => rel.at({ path: 'App.zan', line, column: 18 }).symbol;
  assert.deepEqual([2, 3, 4, 5, 6].map(line => hit(line).line), [2, 3, 1, 1, 5]);
  const ctors = rel.list('Entry.zan').filter(r => r.symbol.ctor);
  assert.deepEqual(ctors.map(r => r.incoming.length), [1, 1, 0, 1]);
  assert.deepEqual(rel.ambiguityAt({path:'App.zan',line:5,column:18}).candidates.map(c=>c.signature),['(int)','(string)']);
  const hints = intel.provideSignatureHelp(monaco, ...overloadModel('new Entry("hi"')).value;
  assert.deepEqual(hints.signatures.map(s => s.label), ['Entry(int id)', 'Entry(string name)', 'Entry()']);
  assert.equal(hints.activeSignature, 1);
  intel.indexWorkspaceFile('Entry.zan', 'class Entry {}');
  assert.equal(hit(2).kind, 'class');
});

test('method generation infers return contexts, receiver access, parameter types and names', () => {
  const rel = window.ZanRelations;
  rel.clear();
  rel.update('src/Book.zan', 'class Book { public int Count; }');
  const source = `class App {
    private int _total;
    private Book _book;
    public string Run(Book b, int units) {
        var flag = true;
        string name = b.Label(units, "a,b", flag);
        this._total = this._book.Calculate(units, units, b.Count);
        if (b.Available()) { this.Log(name); }
        Book.Save(b, -4, 2.5, 'x');
        return Format(name);
    }
    static void Main() { Check(new Book()); }
}`;
  rel.update('src/App.zan', source);
  function signature(name) {
    const line = source.split('\n').findIndex(l => l.includes(name + '('));
    const column = source.split('\n')[line].indexOf(name + '(') + 1;
    return window.ZanActions.generateMethod('src/App.zan', source, line + 1, column)?.signature;
  }
  assert.equal(signature('Label'), 'public string Label(int units, string arg2, bool flag)');
  assert.equal(signature('Calculate'), 'public int Calculate(int units, int units2, int count)');
  assert.equal(signature('Available'), 'public bool Available()');
  assert.equal(signature('Log'), 'private void Log(string name)');
  assert.equal(signature('Save'), 'public static void Save(Book b, int arg2, double arg3, char arg4)');
  assert.equal(signature('Format'), 'private string Format(string name)');
  assert.equal(signature('Check'), 'private static void Check(Book arg1)');
});

test('method generation uses live target offsets, nested returns, exact line endings and becomes a navigation target', () => {
  const rel = window.ZanRelations;
  rel.clear();
  const caller = 'class Buyer { int Run(Book b) { return b.Total(b.Price(), 2); } }';
  const book = 'class Book {\r\n\tpublic int Price() { return 7; }\r\n}';
  rel.update('src/Buyer.zan', caller);
  rel.update('src/Book.zan', book);
  const column = caller.indexOf('Total') + 1;
  const get = () => window.ZanActions.generateMethod('src/Buyer.zan', caller, 1, column);
  const initial = get();
  assert.equal(initial.path, 'src/Book.zan');
  assert.equal(initial.signature, 'public int Total(int arg1, int arg2)');
  const changed = '// 😀 unsaved\r\n' + book;
  rel.update('src/Book.zan', changed);
  const fix = get();
  assert.equal(fix.start, changed.lastIndexOf('}'));
  assert.match(fix.text, /\r\n\tpublic int Total.*\r\n\t\tthrow new System.Exception/);
  assert.doesNotMatch(fix.text, /(?<!\r)\n/);
  rel.update('src/Book.zan', changed.slice(0, fix.start) + fix.text + changed.slice(fix.start));
  assert.equal(get(), null);
  const linked = rel.at({ path: 'src/Buyer.zan', line: 1, column });
  assert.equal(linked.symbol.owner, 'Book');
  assert.equal(linked.incoming.length, 1);
  rel.remove('src/Book.zan');
  assert.equal(get(), null);
});

test('method generation rejects ambiguous, indirect, incomplete and already declared calls', () => {
  const rel = window.ZanRelations;
  rel.clear();
  const propose = (body, target = 'class Book {}') => {
    const src = `class App { int Run(Book b) { ${body} return 0; } }`;
    rel.update('src/Book.zan', target);
    rel.update('src/App.zan', src);
    return window.ZanActions.generateMethod('src/App.zan', src, 1, src.indexOf('Missing') + 1);
  };
  for (const body of ['var n = b.Missing();', 'b.Missing(null);', 'b.Missing(unknown);', 'b.Missing(1,);',
    'int n = b.Missing() + 1;', 'int n = Wrap(b.Missing());', 'b?.Missing();', 'new Missing();',
    'b.Missing(1 + 1);', 'b.Missing(', 'string s = "b.Missing();";', '/* b.Missing(); */']) {
    assert.equal(propose(body), null, body);
  }
  for (const target of ['class Book { public int Missing; }', 'class Book { public int Missing(string s) { return 1; } }',
    'class Book { public T Missing<T>(T x) { return x; } }', 'class Book {} class Book {}', 'interface Book {}',
    'class Book : Parent {}', 'class Parent { void Missing() {} } class Book : Parent {}', 'class Book {']) {
    assert.equal(propose('b.Missing(1);', target), null, target);
  }
  assert.ok(propose('b.Missing(1);'));
  assert.equal(window.ZanActions.generateMethod('src/App.zan', 'out of date', 1, 1), null);
});

function selections(source, part, indent) {
  const start = source.indexOf(part);
  assert.ok(start >= 0, part);
  return window.ZanRefactor.analyze('Pricing.zan', source, { start, end: start + part.length }, indent);
}
function applySelection(source, plan, name) {
  const { edits, error } = plan.build(name);
  assert.equal(error, undefined);
  for (const edit of edits.reverse()) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}
const pricing = `class Pricing {
    private int fee;
    public static int Total(int units, int price) {
        int gross = price * units;
        int net = gross - 5;
        return net;
    }
}`;
test('local extraction preserves UTF-16 offsets, tabs, CRLF and the original trailing comment', () => {
  window.ZanRelations.clear();
  const source = ('// 金额 💰\n' + pricing.replace('units;', 'units; // 单价')).replaceAll('    ', '\t').replaceAll('\n', '\r\n');
  const plans = selections(source, ' price * units', '\t');
  assert.deepEqual(plans.map(p => p.kind), ['local', 'method']);
  const [local, method] = plans;
  const changed = applySelection(source, local, 'subtotal');
  assert.equal(changed, source.replace('int gross = price * units;', 'var subtotal = price * units;\r\n\t\tint gross = subtotal;'));
  const moved = applySelection(source, method, 'Multiply');
  assert.ok(moved.includes('\t\tint gross = Multiply(price, units); // 单价'));
  assert.ok(moved.includes('\tprivate static int Multiply(int price, int units) {\r\n\t\treturn price * units;'));
  assert.doesNotMatch(moved, /(?<!\r)\n/);
});
test('method extraction passes inputs in first-use order and returns the single live result', () => {
  window.ZanRelations.update('Pricing.zan', pricing);
  const [method] = selections(pricing, '        int gross = price * units;\n        int net = gross - 5;\n');
  assert.equal(method.kind, 'method');
  const changed = applySelection(pricing, method, 'ComputeNet');
  assert.match(changed, /int net = ComputeNet\(price, units\);\s+return net;/);
  assert.match(changed, /private static int ComputeNet\(int price, int units\) \{\s+int gross = price \* units;\s+int net = gross - 5;\s+return net;/);
  const [tail] = selections(pricing, 'int net = gross - 5;\n        return net;');
  assert.match(applySelection(pricing, tail, 'MinusFee'), /return MinusFee\(gross\);/);
  const single = selections(pricing, 'net;');
  assert.equal(single.length, 0);
});
test('refactor names reject keywords, collisions and inherited members and suggest a free name', () => {
  const rel = window.ZanRelations;
  rel.clear();
  rel.update('Base.zan', 'class Base { protected void Run() {} public T Convert<T>(T x) { return x; } }');
  const source = pricing.replace('Pricing {', 'Pricing : Base {').replace('fee;', 'result;');
  const [local, method] = selections(source, 'price * units');
  assert.equal(local.name, 'result2');
  for (const name of ['int', 'class', 'if', '9x', 'a b', 'x/', '', 'gross', 'Pricing', 'Run', 'Convert', 'units', 'Total']) {
    assert.ok(method.build(name).error, name);
    assert.ok(local.build(name).error, name);
  }
  assert.ok(method.build('_cost2').edits);
});
test('instance methods retain field access, comparisons and deduplicated inputs', () => {
  const source = pricing.replace('static ', '').replace('int gross = price * units;', 'if (units <= fee && price >= units) { return 0; }\n        int gross = price * units;');
  const [,method] = selections(source, 'units <= fee && price >= units');
  const changed = applySelection(source, method, 'Eligible');
  assert.match(changed, /if \(Eligible\(units, price\)\)/);
  assert.match(changed, /private bool Eligible\(int units, int price\)/);
  assert.match(changed, /return units <= fee && price >= units;/);
});
test('unsafe or incomplete expressions never move across execution boundaries', () => {
  for (const [code, part] of [
    ['if (units > 0 && Check()) {}', 'Check()'], ['while (Check()) {}', 'Check()'],
    ['int result = F(First(), Check());', 'Check()'], ['int result = price * units;', 'price'],
    ['if (price > 0)\n            return units;', 'units'], ['int result = null;', 'null'],
    ['for (int i = 0;\n            Check();\n            i++) {}', 'Check();'],
    ['var f = () => {\n            return units;\n        };', 'units'],
    ['string s = $"{units}";', '$"{units}"'], ['int n = units;', 'nit'], ['int n = units;', '']
  ]) {
    const source = pricing.replace('int gross = price * units;', code);
    const start = source.indexOf(code) + code.indexOf(part);
    assert.deepEqual(window.ZanRefactor.analyze('Pricing.zan', source, {start, end:start+part.length}), [], code);
  }
});
test('method extraction rejects multiple outputs, write-through parameters and uncertain types', () => {
  const lines = 'int gross = price * units;\n        int net = gross - 5;';
  assert.deepEqual(selections(pricing.replace('return net;', 'return gross + net;'), lines), []);
  for (const code of ['units = 2;', 'units += 1;', 'units <<= 2;', 'units++;', '++units;', 'units.Field = price;',
    'units[0] = price;', 'return unknown;', 'if (price > 0) return units;', 'return units;\n        int n = 2;']) {
    assert.deepEqual(selections(pricing.replace('return net;', code), code), [], code);
  }
  for (const rhs of ['Lookup()', '1 + 0.5', 'price * units']) {
    const source = pricing.replace('int gross = price * units;', `var gross = ${rhs};`);
    assert.deepEqual(selections(source, 'gross - 5').map(p => p.kind), ['local']);
  }
});

test('rename preview combines same-line edits in source order with UTF-16 offsets and CRLF', () => {
  const source = 'class Demo {\r\n    /* 💰 */ int cost = Cost(1) + Cost(2);\r\n}';
  const before = source.split('\r\n')[1];
  const edit = character => ({newText:'Subtotal', range:{start:{line:1, character}, end:{line:1, character:character+4}}});
  const edits = [edit(before.lastIndexOf('Cost')), edit(before.indexOf('Cost')), edit(before.indexOf('Cost'))];
  const change = window.ZanRefactor.renameChanges(source, edits, 'Cost', 'Subtotal');
  assert.equal(change.edits.length, 2);
  assert.deepEqual(change.rows, [{line:2, before, after:before.replaceAll('Cost','Subtotal')}]);
  assert.equal(edits.length, 3);
});

test('rename rejects stale ranges, fragments, comments, strings, malformed or unrelated edits', () => {
  const source = 'int cost = cost2; /* cost */ string s = "cost"; // cost';
  const edit = (character, length=4) => ({newText:'price',range:{start:{line:0,character},end:{line:0,character:character+length}}});
  const valid = edit(4), rename = list => window.ZanRefactor.renameChanges(source, list, 'cost', 'price');
  assert.ok(rename([valid]));
  for (const bad of [null, {}, edit(5), edit(-1), edit(4,3), edit(4,5), edit(400), edit(source.indexOf('cost2')),
    edit(source.indexOf('cost */')), edit(source.indexOf('"cost')+1), edit(source.lastIndexOf('cost')),
    {range:{start:{line:0,character:4},end:{line:1,character:8}},newText:'price'}, {...valid,newText:'other'}]) {
    assert.equal(rename([valid,bad]), null);
  }
  for (const name of ['class','partial','params','nameof','nuint','42abc','two names','cost','']) {
    assert.equal(window.ZanRefactor.renameChanges(source,[{...valid,newText:name}], 'cost',name), null);
  }
});

test('diagnostics reject unacknowledged text, stale versions, old pushes and pending snapshots', () => {
  const sync = {text:'int price;', version:4, closed:false};
  const latest = {version:4, sequence:9, diagnostics:[]};
  const receive = (packet, content=sync.text) => window.ZanDiagnostics.accepts(sync,content,packet,8);
  assert.equal(receive(latest),true);
  for (const invalid of [{version:3},{version:5},{version:undefined},{sequence:8},{sequence:7},{pending:true},{diagnostics:null}]) {
    assert.equal(receive({...latest,...invalid}),false);
  }
  assert.equal(receive(latest, 'int price = 3;'),false);
  sync.closed = true;
  assert.equal(receive(latest),false);
});

test('S0114 uses the exact callee even for a reported call suffix, nested arguments and UTF-16', () => {
  const source = '/* 💵 */ return Totla(Other(1)) + item.Totla(2);';
  const message = "no matching overload for 'Totla' with 1 argument(s) (did you mean 'Total'?)";
  const diagnostic = end => ({code:'S0114', severity:1, message,
    range:{start:{line:0,character:end-6},end:{line:0,character:end}}});
  const raw = [diagnostic(source.lastIndexOf('Totla')+5), diagnostic(source.indexOf(' +'))];
  const results = window.ZanDiagnostics.normalize(source,raw);
  assert.deepEqual(results.map(d=>d.range.start.character),[source.indexOf('Totla'),source.lastIndexOf('Totla')]);
  assert.ok(raw[1].range.start.character !== results[0].range.start.character);
  let changed=source;
  for (const d of results.reverse()) {
    assert.equal(d.fix.text,'Total');
    const {start,end}=d.fix.range;
    changed=changed.slice(0,start.character)+d.fix.text+changed.slice(end.character);
  }
  assert.equal(changed,'/* 💵 */ return Total(Other(1)) + item.Total(2);');
  for (const bad of [source.indexOf('Other')+5,source.indexOf('1)')+2,source.length+1]) {
    assert.equal(window.ZanDiagnostics.normalize(source,[diagnostic(bad)])[0].fix,null);
  }
  assert.deepEqual(window.ZanDiagnostics.normalize(source,[null,{},diagnostic(2)]),[]);
});

test('type change suggestion is confined to single-literal local declarations', () => {
  function suggestion(source) {
    const character=source.indexOf('"text"');
    const diagnostic={code:'S0110',message:"cannot assign value of type 'string' to variable 'bad' of type 'int'",
      range:{start:{line:0,character}, end:{line:0,character:character+6}}};
    return window.ZanDiagnostics.normalize(source,[diagnostic])[0].fix;
  }
  const source='class C { void Run() { int bad = "text"; } }';
  const fix=suggestion(source);
  assert.equal(fix.text,'string');
  assert.equal(source.slice(fix.range.start.character,fix.range.end.character),'int');
  for(const invalid of ['class C { int bad = "text"; }',source.replace('int bad','int other'),
    source.replace('int bad','bad'),source.replace('"text"','"text" + other'),source.replace('int bad','var bad')]) {
    assert.equal(suggestion(invalid),null);
  }
});

test('cross-file spelling fallback requires a unique public instance method with matching argument types', () => {
  const rel = window.ZanRelations;
  rel.clear();
  function suggest(typo, declaration, arg='3') {
    const source = `class Shop { int Sum(Order item) { return item.${typo}(${arg}); } }`;
    rel.update('src/Order.zan', `class Order { ${declaration} }`);
    rel.update('src/Shop.zan',source);
    const character = source.indexOf('.'+typo);
    const diag = {code:'S0114',message:`no matching overload for '${typo}' with 1 argument(s)`,
      range:{start:{line:0,character},end:{line:0,character:character+1+typo.length}}};
    return window.ZanDiagnostics.normalize(source,[diag],'src/Shop.zan')[0].fix;
  }
  const method = 'public int Total(int price) { return price; }';
  for(const name of ['Totla','Ttal','Totall','Totel','total']) assert.equal(suggest(name,method)?.text,'Total',name);
  for(const declaration of [method.replace('public','private'),method.replace('public','public static'),
    method.replace('int price','string price'),method.replace('int price','int a, int b'),
    method+' public int Totlb(int n) { return 2; }',method+' public int Totla(string n) { return 2; }']) {
    assert.equal(suggest('Totla',declaration),null,declaration);
  }
  assert.equal(suggest('Totla',method,'unknown'),null);
  assert.equal(suggest('Ttlx',method),null);
  rel.clear();
});

test('saved compiler diagnostics convert byte columns, deduplicate and keep fixes live-only', () => {
  const source = 'class A {\r\n  /* 价格😀 */ return unis + 2;\r\n}';
  const prefix = source.split('\r\n')[1].split('unis')[0];
  const issue = {format:'zan-diagnostic-v1',file:'d:\\Shop\\src\\Bill.zan',line:2,col:Buffer.byteLength(prefix)+1,
    code:'S0101',message:"undeclared identifier 'unis' (did you mean 'units'?)",severity:'error'};
  const output = [issue,issue,{...issue,code:'W123',message:'unused',severity:'warning',col:1}]
    .map(d=>JSON.stringify(d)).join('\r\n')+'\n1 error(s), 1 warning(s)';
  const result = window.ZanDiagnostics.projectSnapshot('D:/Shop/',{root:'D:/Shop',ok:true,exitCode:1,output},p=>{
    assert.equal(p,'src/Bill.zan'); return source;
  });
  assert.equal(result.extra.length,0);
  const [warning,error] = result.groups.get('src/bill.zan').diagnostics;
  assert.equal(result.groups.get('src/bill.zan').diagnostics.length,2);
  assert.equal(warning.severity,2);
  assert.equal(error.severity,1);
  assert.equal(error.fix,null);
  assert.match(error.summary,/units/);
  assert.deepEqual(error.range.start,{line:1,character:prefix.length});
});

test('unlocated compiler diagnostics cannot open external paths and failures cannot become a clean check', () => {
  const snapshot = (output, changes={}) => window.ZanDiagnostics.projectSnapshot('D:/Shop',
    {root:'D:/Shop',ok:true,exitCode:1,output,...changes},()=>assert.fail('unexpected file read'));
  const output=['D:/Shop2/App.zan','../foo.zan','D:/Shop/src/../foo.zan','/etc/x.zan','D:/Shop/zan.proj','']
    .map(file=>JSON.stringify({format:'zan-diagnostic-v1',file,line:1,col:1,message:'missing',severity:'error'})).join('\n');
  assert.equal(snapshot(output).extra.length,6);
  assert.equal(snapshot(output).groups.size,0);
  assert.equal(snapshot(output).extra.filter(d=>d.outside).length,2);
  assert.equal(snapshot(output).extra[0].file,'D:/Shop2/App.zan');
  assert.throws(()=>snapshot('cannot load package'),/cannot load package/);
  assert.throws(()=>snapshot('bad',{root:'D:/Other'}),/当前工程/);
  assert.throws(()=>snapshot('{"format":',{exitCode:0}),/不完整/);
  assert.equal(snapshot('',{exitCode:0}).groups.size,0);
});

test('impact reports shortest distinct caller paths across overloads, cycles and diamond calls', () => {
  const r = window.ZanRelations;
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('A.zan', `class A {
    public int Total(int x) { return Left(); }
    public int Total(string x) { return 0; }
    int Left() { return Total(1) + Total(2); }
    int Right() { return Total(4); }
    int Combined() { return Left() + Right(); }
    int Other() { return Total("hi"); }
  }`);
  const total = r.list('A.zan')[1].symbol;
  const items = r.impact(total);
  assert.deepEqual(items.map(x=>[x.symbol.name,x.depth]),[['Left',1],['Right',1],['Combined',2]]);
  assert.equal(items[2].via.via.symbol,total);
  assert.equal(items[2].site.line,6);
  assert.equal(r.list('A.zan')[1].incoming.length,3);
  intel.removeWorkspaceFile('A.zan');
  assert.deepEqual(r.impact(total),[]);
});

test('type dependencies use declarations, generic arguments, new and static calls without guessing duplicate names', () => {
  const r = window.ZanRelations;
  intel.clearWorkspaceIndex();
  const index=intel.indexWorkspaceFile;
  index('Base.zan','interface Base {} class Rate { public static int Read() { return 1; } }');
  index('Price.zan','class Price : Base { List<Rate> rates; Rate Get(Rate r) { return r; } }');
  index('App.zan','class App { void Run() { var p = new Price(); } }');
  index('Other.zan','class Other { int Cost() { return Rate.Read(); } }');
  index('Generic.zan','class Generic<Rate> { Rate inner; }');
  const price=r.list('Price.zan')[0],rate=r.list('Base.zan')[1];
  assert.deepEqual(price.dependencies.map(e=>e.callee.name),['Base','Rate']);
  assert.equal(price.incoming.length,0);
  assert.deepEqual(rate.dependents.map(e=>e.caller.name),['Price','Other']);
  assert.deepEqual(r.impact(rate.symbol).map(x=>[x.symbol.name,x.depth]),[['Price',1],['Other',1],['App',2]]);
  index('Dup.zan','class Rate {}');
  assert.deepEqual(r.list('Price.zan')[0].dependencies.map(e=>e.callee.name),['Base']);
  assert.equal(r.list('Other.zan')[0].dependencies.length,0);
});

test('a same-content refresh reuses linked symbols and prunes removed dependencies', () => {
  intel.clearWorkspaceIndex();
  const r=window.ZanRelations;
  const source='class Client { Service api; }';
  intel.indexWorkspaceFile('Client.zan',source);
  intel.indexWorkspaceFile('Service.zan','class Service {}');
  const first=r.list('Client.zan')[0];
  intel.retainWorkspaceFiles(['Client.zan','Service.zan']);
  intel.indexWorkspaceFile('Client.zan',source);
  assert.equal(r.list('Client.zan')[0],first);
  assert.equal(first.dependencies.length,1);
  intel.retainWorkspaceFiles(['Client.zan']);
  assert.equal(r.list('Client.zan')[0].dependencies.length,0);
  assert.equal(intel.searchSymbols('Service').length,0);
});

test('file tree counts include descendants, keep warnings separate and visit errors first', () => {
  const row=(path,severity)=>({tab:{path},diag:{severity}});
  const rows=[row('src/one/A.zan',2),row('SRC\\one\\A.zan',1),row('src/B.zan',1),row('src/B.zan',3)];
  const counts=window.ZanDiagnostics.treeCounts(rows);
  assert.deepEqual(counts.get('src'),{errors:2,warnings:1,first:rows[1]});
  assert.deepEqual(counts.get('src/one'),{errors:1,warnings:1,first:rows[1]});
  assert.equal(counts.get('src/one/a.zan').first,rows[1]);
  assert.equal(counts.get('src/b.zan').warnings,0);
  assert.equal(window.ZanDiagnostics.treeCounts([]).size,0);
});

test('outline ranges, overloads and attached docs follow unsaved edits and UTF-16 offsets', () => {
  intel.clearWorkspaceIndex();
  const rel = window.ZanRelations;
  const source = `// 😀
namespace Shop.Core;
/// 订单
public class Entry<T> {
    /// 编号
    public int Id = 1;
    public Entry(int id) { Id = id; }
    /// <summary>显示名称</summary>
    public string Name { get; set; }
    public int Get(int id) => id;
    /// <summary>查询
    /// <paramref name="name"/> 的值</summary>
    /// <param name="name">对象名</param>
    /// <returns>记录</returns>
    public T Get(
        string name) { return null; }
}
interface IEntity { int Id(); }
struct Pair { int Key; }`.replaceAll('\n','\r\n');
  intel.indexWorkspaceFile('Entry.zan',source);
  const outline = rel.outline('entry.zan');
  assert.equal(outline,rel.outline('Entry.zan'));
  assert.equal(outline.namespace,'Shop.Core');
  assert.deepEqual(outline.types.map(t=>t.type.kind),['class','interface','struct']);
  const {type,members} = outline.types[0];
  assert.equal(type.docs.summary,'订单');
  assert.deepEqual(members.map(m=>m.name),['Id','Entry','Name','Get','Get']);
  assert.equal(members[0].docs.summary,'编号');
  assert.equal(members[1].ctor,true);
  assert.equal(members[2].docs.summary,'显示名称');
  assert.equal(members[3].docs,null);
  assert.equal(members[4].docs.summary,'查询 name 的值');
  assert.equal(members[4].docs.params.name,'对象名');
  assert.equal(members[4].docs.returns,'记录');
  assert.deepEqual(members.map(m=>source.slice(m.begin,m.end)),['public int Id = 1;', 'public Entry(int id) { Id = id; }','public string Name { get; set; }','public int Get(int id) => id;', 'public T Get(\r\n        string name) { return null; }']);
  intel.indexWorkspaceFile('Entry.zan',source.replace('Id = 1','Price = 1'));
  assert.equal(rel.outline('entry.zan').types[0].members[0].name,'Price');
  assert.equal(outline.types[0].members[0].name,'Id');
});

test('documentation is specific to the resolved overload and rendered as untrusted text', () => {
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Lookup.zan', `public class Lookup {
    /// 文本查找
    public string Find(string key) { return key; }
    /// <summary>按编号查询 [链接](command:run) &lt;img&gt;</summary>
    /// <param name="id">商品编号</param>
    /// <returns>库存</returns>
    public int Find(int id) { return id; }
}`);
  const hover = intel.provideHover(monaco, ...overloadModel('lookup.', 'Find(3);'));
  assert.equal(hover.contents[1].isTrusted,false);
  assert.match(hover.contents[1].value,/按编号查询/);
  assert.match(hover.contents[1].value,/商品编号/);
  assert.doesNotMatch(hover.contents[1].value,/文本查找|\]\(command:|<img>/);
  const hint = intel.provideSignatureHelp(monaco,...overloadModel('lookup.Find(7')).value;
  assert.equal(hint.activeSignature,1);
  assert.match(hint.signatures[1].documentation.value,/库存/);
  assert.equal(hint.signatures[1].parameters[0].documentation,'商品编号');
  const items = intel.provideCompletions(monaco,...overloadModel('lookup.'),[]).suggestions;
  assert.match(items.find(s=>s.label==='Find').documentation.value,/文本查找[\s\S]*按编号查询/);
});

test('project import choices respect namespaces, variables, existing directives and comment boundaries', () => {
  intel.clearWorkspaceIndex();
  const rel = window.ZanRelations;
  intel.indexWorkspaceFile('B.zan','namespace Shop.B; public class Lookup {}');
  intel.indexWorkspaceFile('A.zan','namespace Shop.A; public class Lookup {}');
  intel.indexWorkspaceFile('Other.zan','namespace Shop.Hidden; internal class Lookup {}');
  const plan = (s,name='Lookup') => rel.importPlan(rel.analyze(s),s.lastIndexOf(name),name,{List:'System.Collections.Generic'});
  const body='class App { Lookup data; }';
  assert.deepEqual(plan('// 📜\r\n/// 类型\r\n'+body),{line:2,namespaces:['Shop.A','Shop.B']});
  assert.equal(plan('/*\nusing Shop.B;\n*/\nusing System; // ok\nnamespace App;\n'+body).line,5);
  for(const source of ['namespace Shop.A;\n'+body,'using Shop.B;\n'+body,'using A = Shop.A;\n'+body,'#if DEBUG\n'+body,
    'namespace Other { '+body+' }','// '+body,'class App { string s = "Lookup data"; }','class App { Shop.B.Lookup data; }',
    'class App { void Run(int Lookup) { Lookup.ToString(); } }','class App<Lookup> { Lookup data; }']) assert.equal(plan(source),null,source);
  assert.deepEqual(plan('class App { List<int> numbers; }','List'),{line:1,namespaces:['System.Collections.Generic']});
  intel.removeWorkspaceFile('A.zan');
  assert.deepEqual(plan(body),{line:1,namespaces:['Shop.B']});
  intel.indexWorkspaceFile('Global.zan','class Lookup {}');
  assert.equal(plan(body),null);
});

test('using completes qualified namespaces once and narrows ambiguous member completion and definition', () => {
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('A.zan','namespace Shop.A; public class Lookup { public int Price; }');
  intel.indexWorkspaceFile('B.zan','namespace Shop.B; public class Lookup { public int Stock; }');
  const line='using Shop.';
  const [model,pos]=at(line);
  model.getLineContent=()=>line+';';
  model.getValue=()=>'using Shop.A;\n\n\n\n'+line+';';
  const entries=intel.provideCompletions(monaco,model,pos,[]).suggestions.filter(s=>s.label.startsWith('Shop.'));
  assert.equal(entries.length,1);
  assert.equal(entries[0].insertText,'Shop.B');
  assert.equal(entries[0].range.startColumn,7);
  const [client,point]=overloadModel('lookup.');
  const src=client.getValue();
  assert.deepEqual(intel.provideCompletions(monaco,client,point,[]).suggestions,[]);
  client.getValue=()=> 'using Shop.B; '+src;
  client.getVersionId=()=>2;
  assert.deepEqual(intel.provideCompletions(monaco,client,point,[]).suggestions.map(s=>s.label),['Stock']);
  client.getLineContent=()=> 'Lookup data;';
  client.getWordAtPosition=()=>({word:'Lookup',startColumn:1,endColumn:7});
  assert.deepEqual(intel.definitionAt(client,point).map(s=>s.path),['B.zan']);
});

function genericWorkspace() {
  load();
  intel.indexWorkspaceFile('Store.zan', `public class Store<T> {
    public T Current;
    public Store(T value) { Current = value; }
    /// 读取记录
    public T Read(int id) { return Current; }
    public void Save(T value) { Current = value; }
    public List<T> All() { return null; }
    public static T First(T value) { return value; }
}`);
  intel.indexWorkspaceFile('Orders.zan',`class BaseStore<U> : Store<U> {}
class Orders : BaseStore<Order> {}
class Pages<V> : Store<List<V>> {}`);
  intel.indexWorkspaceFile('Invoice.zan','class Invoice { public void Pay() {} }');
}
function genericAt(body, after='', type='Orders') {
  const [model,position]=overloadModel(body,after);
  const code=model.getValue().replace('Lookup lookup',type+' lookup');
  model.getValue=()=>code;
  model.getWordAtPosition=()=>({word:after.split('(')[0],startColumn:position.column,endColumn:position.column+after.split('(')[0].length});
  return [model,position];
}

test('deferred var initializers keep the original overload under shadowing, including generic copies',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('Order.zan','class Order { public int Code() { return 1; } public void Total() {} }');
  intel.indexWorkspaceFile('Invoice.zan','class Invoice { public string Code() { return "x"; } public void Pay() {} }');
  intel.indexWorkspaceFile('Lookup.zan',`class Lookup {
    public Order Find(int id) { return new Order(); }
    public Invoice Find(string id) { return new Invoice(); }
    public T Pick<T>(T value) { return value; }
  }`);
  const saved='var saved = lookup.Find(number);';
  const prefix=`${saved}
        {
            string number = text;
            var current = lookup.Find(number);
            var copy = lookup.Pick(saved);`;
  for (const [name,type,member,ret] of [['saved','Order','Total','int'],['current','Invoice','Pay','string'],['copy','Order','Total','int']]) {
    const point=genericAt(`${prefix}\n            ${name}.`,'Code(); }','Lookup');
    intel.indexWorkspaceFile('App.zan',point[0].getValue());
    const calls=window.ZanRelations.list('App.zan').find(m=>m.symbol.name==='Run').outgoing;
    const target=calls.find(c=>c.callee.name==='Code').callee;
    assert.equal(target.owner,type);
    assert.deepEqual(intel.definitionAt(...point).map(d=>[d.path,d.line,d.column]),[[target.path,target.line,target.column]],name);
    assert.deepEqual(intel.provideCompletions(monaco,...point,[]).suggestions.map(s=>s.label).sort(),['Code',member],name);
    const signature=`${ret} ${type}.Code()`;
    assert.ok(intel.provideHover(monaco,...point).contents[0].value.includes(signature),name);
    const hint=intel.provideSignatureHelp(monaco,point[0],{...point[1],column:point[1].column+'Code('.length}).value;
    assert.equal(hint.signatures[hint.activeSignature].label,signature,name);
    const binding=intel.syntaxForModel(point[0]).bodies[0].variables.find(b=>b.name===name);
    assert.equal(intel.inferredType(point[0],binding),type);
  }
  // Each dependency must use its own declaration, even when its name is reused.
  for (const [before,after] of [
    [`${saved} { var saved = lookup.Pick(saved); saved.`,'Total(); }'],
    [`${prefix} { Invoice saved = new Invoice(); copy.`,'Total(); } }']
  ]) {
    const point=genericAt(before,after,'Lookup');
    assert.deepEqual(intel.definitionAt(...point).map(d=>d.path),['Order.zan']);
    assert.deepEqual(intel.provideCompletions(monaco,...point,[]).suggestions.map(s=>s.label).sort(),['Code','Total']);
  }
});

const shadowTypes=`delegate void Work();
class Order {
  public void Total() {}
  public Invoice Convert() { return new Invoice(); }
}
class Invoice { public void Pay() {} }
class Lookup {
  public T Pick<T>(T value) { return value; }
  public Invoice Wrap(Order value) { return new Invoice(); }
  public void Later(Work callback) {}
}`;
const shadowCaller=`class App {
  void Run(Lookup lookup, Order input) {
    var saved = lookup.Pick(input);
    { var saved = lookup.Pick(saved); saved.Total(); }
    { var saved = lookup.Pick(saved.Convert()); saved.Pay(); }
    { Invoice saved = lookup.Wrap(saved); saved.Pay(); }
    lookup.Later(() => { var saved = lookup.Pick(saved); saved.Total(); });
    saved.Total();
  }
  public static void Main() {}
}`;
const shadowField=`class App {
  Order saved;
  void Run(Lookup lookup) {
    var saved=lookup.Pick(saved.Convert());
    var copy=lookup.Pick(saved);
    copy.Pay();
  }
  public static void Main() {}
}`;
const shadowCases=[
  ['missing outer',shadowCaller.replace('var saved = lookup.Pick(input);',''),'S0101',4,'Pick'],
  ['missing field',shadowField.replace('Order saved;','').replace('Pick(saved.Convert())','Wrap(saved)'),'S0101',4,'Wrap'],
  ['wrong generic',shadowCaller.replace('Pick(saved);','Pick<Invoice>(saved);'),'S0114',4,'Pick'],
  ['wrong inner member',shadowCaller.replace('saved.Pay();','saved.Total();'),'S0114',5,'Total']
];

test('shadowed initializers read the outer binding and keep direct calls separate from callbacks',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Types.zan',shadowTypes);
  intel.indexWorkspaceFile('App.zan',shadowCaller);
  const file=r.analyze(shadowCaller,'App.zan');
  const locals=file.bodies[0].variables.filter(b=>b.name==='saved');
  assert.deepEqual(locals.map(b=>b.uses.map(u=>u.line)),[[4,5,6,7,8],[4],[5],[6],[7]]);
  for (const binding of locals) for (const site of [binding.declaration,...binding.uses]) {
    assert.equal(r.localAtPoint(site).binding,binding);
    assert.equal(r.scopeAt(file,{lineNumber:site.line,column:site.column}).bindings.get('saved'),binding);
  }
  const run=r.list('App.zan').find(m=>m.symbol.name==='Run');
  assert.deepEqual(run.outgoing.map(e=>[e.site.line,e.callee.name]),[
    [3,'Pick'],[4,'Pick'],[4,'Total'],[5,'Pick'],[5,'Convert'],[5,'Pay'],[6,'Wrap'],[6,'Pay'],[7,'Later'],[8,'Total']
  ]);
  assert.deepEqual(run.callbacks.map(c=>[c.site.line,c.handler.name,c.lambda.name]),[[7,'Pick','lookup.Later'],[7,'Total','lookup.Later']]);
  const pick=r.list('Types.zan').find(m=>m.symbol.name==='Pick');
  assert.deepEqual(pick.incoming.map(e=>e.site.line),[3,4,5]);
  assert.deepEqual(pick.callbackRefs.map(c=>c.site.line),[7]);
  for (const {site} of [...pick.incoming,...pick.callbackRefs]) {
    const hit=r.at(site);
    assert.equal(hit.symbol,pick.symbol);
    assert.equal(hit.resolvedSymbol.ret,site.line===5?'Invoice':'Order');
  }
  const {line,column}=run.outgoing.find(e=>e.callee.name==='Convert').site;
  const pos={lineNumber:line,column};
  const model={getValue:()=>shadowCaller,getVersionId:()=>1,getLineContent:n=>shadowCaller.split('\n')[n-1],
    getWordAtPosition:()=>({word:'Convert',startColumn:column,endColumn:column+7})};
  assert.deepEqual(intel.definitionAt(model,pos).map(d=>d.owner),['Order']);
});

test('a shadowed field feeds the initializer, then the new local feeds an indirect call',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Types.zan',shadowTypes);
  intel.indexWorkspaceFile('App.zan',shadowField);
  const run=r.list('App.zan').find(m=>m.symbol.name==='Run');
  assert.deepEqual(run.outgoing.map(e=>[e.callee.owner,e.callee.name]),[
    ['Lookup','Pick'],['Order','Convert'],['Lookup','Pick'],['Invoice','Pay']
  ]);
  assert.deepEqual(run.accesses.map(e=>[e.callee.name,e.site.line,e.site.access]),[['saved',4,'read']]);
  assert.equal(r.localAtPoint(run.accesses[0].site),undefined);
  const model={getValue:()=>shadowField,getVersionId:()=>1};
  const locals=intel.syntaxForModel(model).bodies[0].variables.filter(b=>b.inferred);
  assert.deepEqual(locals.map(b=>b.uses.map(u=>u.line)),[[5],[6]]);
  assert.deepEqual(locals.map(b=>intel.inferredType(model,b)),['Invoice','Invoice']);
});

test('shadowed initializers reject missing or conflicting inputs and recover after edits',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Types.zan',shadowTypes);
  for (const [name,source,,line,method] of shadowCases) {
    intel.indexWorkspaceFile('App.zan',source);
    const run=r.list('App.zan').find(m=>m.symbol.name==='Run');
    const rejected=r.projectCalls().unmatched.find(({site})=>site.line===line && site.name===method);
    assert.ok(rejected,name);
    assert.equal(r.at(rejected.site),null,name);
    if (method!=='Total') {
      assert.ok(!run.outgoing.some(e=>e.site.line===line),name);
      const model={getValue:()=>source,getVersionId:()=>1};
      const binding=intel.syntaxForModel(model).bodies[0].variables.find(b=>b.declaration.line===line);
      assert.equal(intel.inferredType(model,binding),null,name);
      if (method==='Wrap') assert.equal(run.outgoing.length,0);
    }
    intel.indexWorkspaceFile('App.zan',shadowCaller);
    assert.deepEqual(r.list('App.zan')[1].outgoing.filter(e=>e.site.line===4).map(e=>e.callee.name),['Pick','Total']);
  }
});

// Opt in with an absolute compiler path. The normal editor suite needs no SDK.
if (process.env.ZAN_EDITOR_SEMANTIC_COMPILER) test('shadowed initializer compiler controls',()=>{
  const {spawnSync}=require('node:child_process');
  const base=fs.realpathSync(require('node:os').tmpdir());
  const root=fs.mkdtempSync(path.join(base,'zan-shadow-'));
  try {
    for (const [name,source,error,line] of [['valid',shadowCaller],['field',shadowField],...shadowCases]) {
      fs.writeFileSync(path.join(root,'Main.zan'),shadowTypes+'\n'+source);
      const result=spawnSync(process.env.ZAN_EDITOR_SEMANTIC_COMPILER,['Main.zan','--check-only'],
        {cwd:root,encoding:'utf8',timeout:30000,windowsHide:true});
      if (result.error) throw result.error;
      const log=result.stdout+result.stderr;
      assert.equal(result.status,error?1:0,name+'\n'+log);
      if (error) {
        const location=`Main.zan:${shadowTypes.split('\n').length+line}:`;
        assert.ok(log.split('\n').some(s=>s.includes(location) && s.includes(`[${error}]`)),name+'\n'+log);
      }
    }
  } finally {
    assert.equal(fs.realpathSync(root),root);
    assert.equal(path.dirname(root),base);
    fs.rmSync(root,{recursive:true});
  }
});

test('later locals cannot supply missing initializer arguments or replace a field after unsaved edits',()=>{
  loadLookup();
  const [model,pos]=overloadModel('var saved = lookup.Find(key);\n        string key = text;\n        saved.');
  const original=model.getValue();
  let version=0, source;
  model.getVersionId=()=>version;
  model.getValue=()=>source;
  model.getLineContent=n=>source.split('\n')[n-1];
  for (const [field,expected] of [['int key;','Total'],['',null],['string key;','Pay'],['int key;','Total']]) {
    source=original.replace('class App {','class App { '+field);
    version++;
    const labels=intel.provideCompletions(monaco,model,pos,[]).suggestions.map(s=>s.label);
    assert.deepEqual(labels.filter(label=>['Total','Pay'].includes(label)),expected ? [expected] : [],field);
  }
});

test('generic class arguments flow through multiple bases into fields, hover, completion, constructor and method hints',()=>{
  genericWorkspace();
  const items=intel.provideCompletions(monaco,...genericAt('lookup.'),[{label:'Save',kind:0,detail:'void Save(T value)'}]).suggestions;
  assert.equal(items.find(x=>x.label==='Current').detail,'Order (Orders)');
  assert.equal(items.find(x=>x.label==='Save').detail,'void Orders.Save(Order value)');
  assert.equal(items.find(x=>x.label==='Read').detail,'Order Orders.Read(int id)');
  assert.ok(!items.some(x=>x.label==='First'));
  const hover=intel.provideHover(monaco,...genericAt('lookup.','Read(1)'));
  assert.match(hover.contents[0].value,/Order Orders.Read/);
  assert.match(hover.contents.at(-1).value,/Store.zan/);
  assert.equal(intel.provideSignatureHelp(monaco,...genericAt('lookup.Save(')).value.signatures[0].parameters[0].label,'Order value');
  assert.equal(intel.provideSignatureHelp(monaco,...genericAt('new Store<Order>(')).value.signatures[0].label,'Store<Order>(Order value)');
  const hits=intel.definitionAt(...genericAt('lookup.','Read(1)'));
  assert.deepEqual(hits.map(d=>[d.path,d.line]),[['Store.zan',5]]);
  assert.equal(window.ZanRelations.uniqueType('Store').methods.find(m=>m.name==='Read').ret,'T');
});

test('nested collections and var retain the exact element type through chained calls and line breaks',()=>{
  genericWorkspace();
  const labels=(expr,type)=>intel.provideCompletions(monaco,...genericAt(expr,'',type),[]).suggestions.map(s=>s.label);
  for(const expr of ['lookup.Read(1).','lookup.Current.','lookup.All()[0].', 'var item = lookup.Current; item.',
    'var item = lookup.All()[0]; item.', 'new Store<Order>(new Order()).Read(1).','Store<Order>.First(new Order()).',
    'lookup\n            .Read(1) // fetch\n            .', 'lookup.Read(\n            1\n        ).',
    'var items = new Store<Order>(new Order()).All(); items[0].']) assert.ok(labels(expr).includes('Total'),expr);
  assert.ok(labels('lookup.Read(1)[0].','Pages<Order>').includes('Total'));
  assert.deepEqual(labels('lookup.All()[0][0].','Pages<Invoice>'),['Pay']);
  assert.deepEqual(labels('lookup["x"][0].','Dictionary<string,List<Invoice>>'),['Pay']);
  assert.deepEqual(labels('var item = lookup.Values[0][1]; item.','Dictionary<string,List<Invoice>>'),['Pay']);
  assert.ok(labels('lookup[0].Current.','List<Store<Order>>').includes('Total'));
  assert.ok(labels('lookup.Get().','Signal<Order>').includes('Total'));
  assert.equal(intel.provideSignatureHelp(monaco,...genericAt('lookup.Add(','','List<Order>')).value.signatures[0].parameters[0].label,'Order item');
  assert.deepEqual(labels('lookup.Read(1).','Store<Invoice>'),['Pay']);
  assert.ok(labels('lookup.Read(1).','Store<Order>').includes('Total'));
  assert.deepEqual(labels('lookup.Read(1).','Store<Order,Invoice>'),[]);
});

test('generic call graph preserves declaration identity, actual return types, overloads, constructors and indexers',()=>{
  genericWorkspace();
  const rel=window.ZanRelations;
  intel.indexWorkspaceFile('Dispatch.zan',`class Dispatch {
    public void Send(Order order) {}
    public void Send(Invoice invoice) {}
    void Run(Orders orders, Store<Invoice> bills, Dictionary<string,List<Order>> groups) {
        orders.Read(7).Total(1);
        orders.Current.Total(2);
        var item = orders.All()[0]; item.Total(3);
        var page = groups["open"][0]; page.Total(4);
        new Store<Order>(new Order()).Read(1).Total(5);
        bills.Read(1).Pay();
        Send(orders.Read(2)); Send(bills.Read(3));
    }
}`);
  const methods=(path,name)=>rel.list(path+'.zan').filter(x=>x.symbol.name===name);
  assert.equal(methods('Order','Total')[0].incoming.length,5);
  assert.equal(methods('Invoice','Pay')[0].incoming.length,1);
  assert.equal(methods('Store','Read')[0].incoming.length,5);
  assert.equal(methods('Store','Store').find(x=>x.symbol.ctor).incoming.length,1);
  assert.deepEqual(methods('Dispatch','Send').map(x=>x.incoming.length),[1,1]);
  const info=rel.at({path:'Dispatch.zan',line:5,column:17});
  assert.equal(info.symbol,methods('Store','Read')[0].symbol);
  assert.equal(info.resolvedSymbol.ret,'Order');
  assert.equal(info.symbol.ret,'T');
  assert.equal(rel.at({path:'Dispatch.zan',line:10,column:16}).resolvedSymbol.ret,'Invoice');
  assert.deepEqual(rel.impact(methods('Order','Total')[0].symbol).map(e=>e.symbol.name),['Run']);
});

test('edits to generic bases invalidate both completion and call targets without changing the caller',()=>{
  genericWorkspace();
  const [model,pos]=genericAt('lookup.Read(1).','Total(1);');
  intel.indexWorkspaceFile('App.zan',model.getValue());
  const labels=()=>intel.provideCompletions(monaco,model,pos,[]).suggestions.map(s=>s.label);
  assert.ok(labels().includes('Total'));
  intel.indexWorkspaceFile('Orders.zan','class Orders : Store<Invoice> {}');
  assert.deepEqual(labels(),['Pay']);
  assert.equal(window.ZanRelations.list('Order.zan').find(x=>x.symbol.name==='Total').incoming.length,0);
  intel.removeWorkspaceFile('Store.zan');
  assert.deepEqual(labels(),[]);
});

test('generic overloads keep equally good declarations ambiguous and hide overridden base methods',()=>{
  genericWorkspace();
  intel.indexWorkspaceFile('Router.zan',`class Router<T> {
    public Order Pick(T key) { return null; }
    public Invoice Pick(int id) { return null; }
}
class Latest : Store<Order> {
    public override Order Read(int id) { return null; }
}`);
  const select = type=>intel.provideCompletions(monaco,...genericAt('lookup.Pick(1).','',type),[]).suggestions.map(x=>x.label);
  assert.deepEqual(select('Router<string>'),['Pay']);
  assert.deepEqual(select('Router<int>'),[]);
  assert.equal(intel.definitionAt(...genericAt('lookup.','Pick(1)','Router<int>')).length,2);
  const hit=intel.definitionAt(...genericAt('lookup.','Read(1)','Latest'));
  assert.deepEqual(hit.map(x=>x.owner),['Latest']);
  const source=genericAt('lookup.Pick(1);','','Router<int>')[0].getValue();
  intel.indexWorkspaceFile('App.zan',source);
  assert.deepEqual(window.ZanRelations.list('Router.zan').filter(x=>x.symbol.name==='Pick').map(x=>x.incoming.length),[0,0]);
});

test('class browser groups declarations, keeps duplicate names and updates filtered signatures', () => {
  const r = window.ZanRelations;
  r.clear();
  r.update('B.zan','namespace B; class Row<T> { T Read(int key) { return null; } T Read(string key) { return null; } }');
  r.update('A.zan','namespace A; struct Row { int Id; }');
  const rows = r.browseTypes('row');
  assert.deepEqual(rows.map(row=>[row.type.namespace,row.label]),[['A','Row'],['B','Row<T>']]);
  assert.deepEqual(r.browseTypes('b.Row.ReAd(int')[0].members.map(m=>m.label),['Read(int key) → T']);
  assert.equal(r.browseTypes('a.zan')[0].members[0].symbol.name,'Id');
  r.update('B.zan','namespace B; class Row<T> { public int Count { get; set; } }');
  assert.equal(r.browseTypes('Read').length,0);
  assert.equal(r.browseTypes('Count')[0].id,rows[1].id);
  r.remove('A.zan');
  assert.equal(r.browseTypes().length,1);
  r.clear();
  assert.deepEqual(r.browseTypes(),[]);
});

test('local type references include each type occurrence and explicit constructor, without method names or comments', () => {
  const r = window.ZanRelations;
  r.clear();
  r.update('Product.zan','class Product { public Product(int id) {} public void Save() {} }');
  const source = 'class App { Product p; void Send(Product item) { Product temp = new Product(3); temp.Save(); /*Product*/ } }';
  r.update('App.zan',source);
  const info = r.at({path:'Product.zan',line:1,column:9});
  assert.deepEqual(info.typeSites.map(s=>s.offset).sort((a,b)=>a-b),[...source.matchAll(/Product/g)].slice(0,4).map(m=>m.index));
  assert.equal(info.dependents.length,1);
  assert.equal(r.at({path:'App.zan',line:1,column:source.indexOf('Product(3)')+1}).symbol.ctor,true);
  r.update('Other.zan','class Product {}');
  assert.equal(r.at({path:'Product.zan',line:1,column:9}).typeSites.length,0);
  r.clear();
});

test('the active namespace or a single import selects the same overload for calls, references, hover and completion',()=>{
  intel.clearWorkspaceIndex();
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Old.zan','namespace Store.Old; public class Lookup { public int Legacy; public void Find(int key) {} }');
  intel.indexWorkspaceFile('New.zan',`namespace Store.New;
public class Lookup {
    public int Stock;
    /// <summary>按编号查找</summary>
    /// <example><code>lookup.Find(42)</code></example>
    public void Find(int id) {}
    public void Find(string code) {}
}`);
  const [model,pos]=overloadModel('lookup.','Find(7); lookup.Find("a");');
  const source = model.getValue();
  model.getValue=()=> 'using Store.New;\n'+source;
  intel.indexWorkspaceFile('App.zan',model.getValue());
  const info=r.at({path:'App.zan',line:4,column:pos.column});
  assert.equal(info.symbol.path,'New.zan');
  assert.equal(info.symbol.line,6);
  assert.equal(info.incoming.length,1);
  assert.equal(r.list('Old.zan')[1].incoming.length,0);
  const hover=intel.symbolHover(monaco,model,pos,info.symbol,info.incoming);
  assert.match(hover.contents.at(-1).value,/App\.Run .*App\.zan:4[\s\S]*lookup.Find\(7\)/);
  assert.doesNotMatch(hover.contents.at(-1).value,/Find\("a"\)/);
  assert.match(hover.contents[1].value,/lookup.Find\(42\)/);
  const seen=intel.provideCompletions(monaco,model,pos,[{label:'Legacy',kind:1},{label:'Extra',kind:1}]).suggestions;
  assert.deepEqual(seen.map(m=>m.label).sort(),['Extra','Find','Stock']);
  assert.match(seen.find(m=>m.label==='Find').documentation.value,/lookup.Find\(42\)/);
  intel.indexWorkspaceFile('App.zan','using Store.Old;\nusing Store.New;\n'+source);
  assert.equal(r.list('App.zan')[1].outgoing.length,0);
  intel.indexWorkspaceFile('App.zan','using Store.New;\nnamespace Store.Old;\n'+source);
  assert.equal(r.list('Old.zan')[1].incoming[0].site.line,5);
  assert.equal(r.list('New.zan')[1].incoming.length,0);
});

test('static type references and method references use distinct columns and respect local names',()=>{
  intel.clearWorkspaceIndex();
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Clock.zan','class Clock { public static int Now() { return 0; } }');
  const src='class App { void A() { Clock.Now(); } void B(int Clock) { Clock.Now(); } }';
  intel.indexWorkspaceFile('App.zan',src);
  const [type,method]=r.list('Clock.zan');
  assert.deepEqual(type.typeSites.map(s=>s.column),[src.indexOf('Clock')+1]);
  assert.deepEqual(method.incoming.map(e=>e.site.column),[src.indexOf('Now')+1]);
  assert.equal(r.at({path:'App.zan',line:1,column:src.indexOf('Clock')+1}).symbol,type.symbol);
});


test('local bindings isolate shadowed variables, captured values, initializer members and ref/out writes',()=>{
  const r=window.ZanRelations;
  const source=`class Desk {
    int count;
    int Pay(int count) {
        int sum = count;
        { int count = 8; sum += count; }
        this.count = count;
        var result = new Desk { count = count };
        Call((int count) => { sum += count; });
        Call(count => count + sum);
        Call(ref count, out sum);
        ++count; sum--; count = 3;
        if (count == 3) sum = 0;
        string note = "count"; // count
        return sum + count;
    }
    int Refund(int count) => count;
}`;
  const file=r.analyze(source);
  const [param,sum,inner,,lambda,shortLambda]=file.bodies[0].variables;
  const uses=b=>b.uses.map(u=>[u.line,u.access]);
  assert.deepEqual(uses(param),[[4,'read'],[6,'read'],[7,'read'],[10,'readWrite'],[11,'readWrite'],[11,'write'],[12,'read'],[14,'read']]);
  assert.deepEqual(uses(sum),[[5,'readWrite'],[8,'readWrite'],[9,'read'],[10,'write'],[11,'readWrite'],[12,'write'],[14,'read']]);
  assert.deepEqual(uses(inner),[[5,'read']]);
  assert.deepEqual(uses(lambda),[[8,'read']]);
  assert.deepEqual(uses(shortLambda),[[9,'read']]);
  assert.deepEqual(uses(file.bodies[1].variables[0]),[[16,'read']]);
  for (const body of file.bodies) for (const b of body.variables) for (const spot of [b.declaration,...b.uses]) {
    assert.equal(r.localAt(file,{lineNumber:spot.line,column:spot.column}).binding,b);
    assert.equal(source.slice(spot.offset,spot.offset+b.name.length),b.name);
  }
});

test('for, foreach, catch, expression lambdas and nested blocks restore outer completion scopes',()=>{
  load();
  const r=window.ZanRelations;
  const source=`class Desk {
    void Run(Invoice item, List<Order> orders) {
        for (int i=0;i<2;i++) { int j=i; }
        foreach (var item in orders) { item.Next(1); }
        item.Total(1);
        foreach (Order item in orders) item.Next(2);
        item.Total(2);
        try {} catch (Exception item) { Use(item); }
        item.Total(3);
        Call((Order item) => item.Next(4), item.Total(4));
    }
}`;
  intel.indexWorkspaceFile('Desk.zan',source);
  const file=r.analyze(source,'Desk.zan'),lines=source.split('\n');
  const scope=(n,word)=>r.scopeAt(file,{lineNumber:n,column:lines[n-1].indexOf(word)+1}).variables;
  assert.equal(scope(3,'j=i').get('i'),'int');
  assert.equal(scope(4,'item.Next').has('i'),false);
  assert.equal(scope(4,'item.Next').get('item'),'Order');
  assert.equal(scope(6,'item.Next').get('item'),'Order');
  assert.equal(scope(8,'Use').get('item'),'Exception');
  assert.equal(scope(10,'item.Next').get('item'),'Order');
  for(const n of [5,7,9,10]) assert.equal(scope(n,'item.Total').get('item'),'Invoice');
  const calls=r.list('Desk.zan')[1].outgoing.map(e=>[e.site.line,e.callee.owner]);
  assert.deepEqual(calls,[[4,'Order'],[5,'Invoice'],[6,'Order'],[7,'Invoice'],[9,'Invoice'],[10,'Invoice']]);
  const deferred=r.list('Desk.zan')[1].callbacks.filter(c=>c.lambda);
  assert.deepEqual(deferred.map(c=>[c.site.line,c.handler.owner,c.lambda.name]),[[10,'Order','Call']]);
  assert.equal(r.at(deferred[0].site).symbol,deferred[0].handler);
  const model={getValue:()=>source,getVersionId:()=>1,getLineContent:n=>lines[n-1],getWordUntilPosition:p=>({startColumn:p.column,endColumn:p.column})};
  for(const lineNumber of [4,5,6,7]) {
    const column=lines[lineNumber-1].indexOf('item.')+6;
    const labels=intel.provideCompletions(monaco,model,{lineNumber,column},[]).suggestions.map(x=>x.detail);
    assert.ok(labels.some(l=>l.includes(lineNumber%2?'Invoice.':'Order.')));
  }
});

test('binding lookup follows unsaved UTF-16 positions and skips comment and string words',()=>{
  let version=1,source='class Test { void Go(int id) { /*中文😀*/ Log(id); Log("id"); // id\r\n} }';
  const model={getValue:()=>source,getVersionId:()=>version,getWordAtPosition:p=>({word:'id',startColumn:p.column,endColumn:p.column+2})};
  const point=offset=>({lineNumber:1,column:offset+1});
  const use=()=>point(source.indexOf('id);'));
  assert.equal(intel.isCodeWord(model,use()),true);
  assert.equal(intel.isCodeWord(model,point(source.indexOf('"id"')+1)),false);
  assert.equal(intel.isCodeWord(model,point(source.lastIndexOf('id'))),false);
  const old=intel.localAt(model,use());
  assert.equal(old.binding.uses.length,1);
  assert.equal(old.binding.uses[0].column,use().column);
  source=source.replace('Log(id);','id++; Log(id);');version++;
  assert.equal(intel.localAt(model,use()).binding.uses.length,2);
  assert.equal(old.binding.uses.length,1);
});


test('a visible parameter hides the field in bare completions and preserves server edits and parameter docs',()=>{
  intel.clearWorkspaceIndex();
  const source=`class Invoice {
  public string count;
  /// <param name="count">结算数量</param>
  public int Price(int count) {
    return count;
  }
}`;
  const model={getValue:()=>source,getVersionId:()=>1,getLineContent:n=>source.split('\n')[n-1],
    getWordUntilPosition:p=>({startColumn:p.column,endColumn:p.column})};
  const api={...monaco,languages:{...monaco.languages,CompletionItemKind:{...monaco.languages.CompletionItemKind,Variable:4}}};
  const server=[{label:'count',kind:3,detail:'string'}, {label:'count',kind:4,detail:'unknown',insertText:'count',keepServerEdit:true}];
  const results=intel.provideCompletions(api,model,{lineNumber:5,column:12},server).suggestions.filter(s=>s.label==='count');
  assert.equal(results.length,1);
  assert.equal(results[0].kind,4);
  assert.equal(results[0].detail,'匹配返回值 · int');
  assert.equal(results[0].keepServerEdit,true);
  assert.deepEqual(results[0].documentation,{value:'结算数量',isTrusted:false});
  assert.equal(server[1].detail,'unknown');
});

test('reference rows use one snapshot per file, sort calls by column and mark the exact occurrence', () => {
  const code='    /* 数量 😀 */ return bill.Price(3) + bill.Price(4);', reads=[];
  const row=(path,index)=>({path,text:'Checkout.Pay',range:{startLineNumber:1,startColumn:index+1,endColumn:index+6}});
  const rows=window.ZanReferences.rowsFor([
    row('src/Z.zan',0),row('src/A.zan',code.lastIndexOf('Price')),row('src/A.zan',code.indexOf('Price'))
  ],path=>{reads.push(path);return path==='src/A.zan' ? code : undefined});
  assert.deepEqual(reads,['src/Z.zan','src/A.zan']);
  assert.deepEqual(rows.map(r=>r.match),['Price','Price','']);
  assert.equal(rows[0].after,'(3) + bill.Price(4);');
  assert.equal(rows[1].before,'/* 数量 😀 */ return bill.Price(3) + bill.');
  assert.equal(rows[1].after,'(4);');
  assert.notEqual(rows[0].key,rows[1].key);
});


test('completion rejects comments, literals and false positives from the server on inaccessible members',()=>{
  load();
  const server=[{label:'Total',kind:0}];
  for(const prefix of ['// item.', '/* item.', '/* another\nitem.', '"item.', '@"two\nitem.', "'x", '"text\\" item.']) {
    const source='class Test { void Run(Order item) { '+prefix;
    const lines=source.split('\n'), line=lines.at(-1), position={lineNumber:lines.length,column:line.length+1};
    const model={getValue:()=>source,getLineContent:()=>line,getWordUntilPosition:()=>({startColumn:position.column,endColumn:position.column})};
    assert.equal(intel.provideCompletions(monaco,model,position,server).suggestions.length,0,prefix);
  }
  assert.ok(intel.provideCompletions(monaco,...at('/* done */ item.'),[]).suggestions.some(s=>s.label==='Total'));
  intel.indexWorkspaceFile('Order.zan','class Base { private void Hidden() {} public static int StaticValue; } class Order : Base { public int Visible; }');
  const suggestions=intel.provideCompletions(monaco,...at('item.'),[{label:'Hidden',kind:0},{label:'StaticValue',kind:3}]).suggestions;
  assert.deepEqual(suggestions.map(s=>s.label),['Visible']);
});

test('HtmlView follows its declaring directory and navigates to the exact control id even after edits',()=>{
  intel.clearWorkspaceIndex();
  const source = `[HtmlView("../ui/Card.html")]\npublic partial class View : Form {\n  void Run() {\n    this.acceptOrder;\n  }\n}`;
  const path = 'src/A/forms/View.zan', view = 'src/A/ui/Card.html';
  const markup = `<!-- <button id="removed"> -->\r\n<body>\r\n  <button data-id="alias" title='id="fake" >' id="acceptOrder">OK</button>\n<input id="duplicate"><input id="duplicate"></body>`;
  const line = source.split('\n')[3];
  const pos = {lineNumber:4,column:line.indexOf('acceptOrder')+1};
  const model = {getValue:()=>source,getVersionId:()=>1,getLineContent:n=>source.split('\n')[n-1],
    getWordAtPosition:()=>({word:'acceptOrder',startColumn:pos.column,endColumn:pos.column+11}),
    getWordUntilPosition:()=>({startColumn:pos.column,endColumn:pos.column})};
  intel.bindModelPath(model,path);
  intel.indexWorkspaceFile('src/B/ui/Card.html','<button id="cancelOrder">');
  intel.indexWorkspaceFile(path,source);
  const labels = ()=>intel.provideCompletions(monaco,model,pos,[]).suggestions.map(m=>m.label);
  assert.ok(!labels().includes('cancelOrder'));
  intel.indexWorkspaceFile(view,markup);
  assert.ok(labels().includes('acceptOrder'));
  for (const id of ['cancelOrder','removed','alias','fake','duplicate']) assert.ok(!labels().includes(id),id);
  const [hit] = intel.definitionAt(model,pos);
  assert.equal(hit.path,view);assert.equal(hit.line,3);assert.equal(hit.column,markup.split('\n')[2].indexOf('acceptOrder')+1);
  assert.match(intel.provideHover(monaco,model,pos).contents[1].value,/src\/A\/ui\/Card.html/);
  const [other,cursor]=at('new View().');
  intel.bindModelPath(other,'src/A/Caller.zan');
  const [standalone,testCursor]=at('new View().');
  intel.bindModelPath(standalone,'tests/Caller.zan');
  const isolated=()=>intel.provideCompletions(monaco,standalone,testCursor,[]).suggestions
    .every(m=>!['acceptOrder','updatedOrder','cancelOrder'].includes(m.label));
  const otherLabels=()=>intel.provideCompletions(monaco,other,cursor,[]).suggestions.map(x=>x.label);
  assert.ok(otherLabels().includes('acceptOrder'));
  assert.ok(isolated());
  intel.indexWorkspaceFile(view,'<button id="updatedOrder">');
  for(const list of [labels(),otherLabels()]){assert.ok(!list.includes('acceptOrder'));assert.ok(list.includes('updatedOrder'));}
  assert.ok(isolated());
  intel.removeWorkspaceFile(view);
  for(const list of [labels(),otherLabels()])assert.ok(!list.includes('updatedOrder') && !list.includes('cancelOrder'));
  assert.ok(isolated());
});

test('this outside a method does not collect members of unrelated classes',()=>{
  intel.clearWorkspaceIndex();
  const source='class A { public int OnlyA; }\nclass B { public int OnlyB; }\nthis.';
  const model={getValue:()=>source,getVersionId:()=>1,getLineContent:n=>source.split('\n')[n-1],getWordUntilPosition:()=>({startColumn:6,endColumn:6})};
  const result=intel.provideCompletions(monaco,model,{lineNumber:3,column:6},[{label:'OnlyA',kind:3}]);
  assert.deepEqual(result.suggestions,[]);
});


function debugFixture() {
  intel.clearWorkspaceIndex();
  const file='src/App.zan';
  const source=fs.readFileSync(path.join(__dirname,'fixtures/debug-tree.zan.txt'),'utf8');
  intel.indexWorkspaceFile(file,source);
  const frame={id:8,path:file,line:20};
  const state={frames:[frame],frameId:8,frameVersion:2,stopId:11,locals:[
    {name:'order',value:'0x4000',type:'byte *'}, {name:'prices',value:'0x5000',type:'byte *'},
    {name:'adjustment',value:'1',type:'int'}, {name:'amount',value:'0',type:'int'}
  ]};
  const type=(name,line)=>({kind:'class',name,line,file,interfaces:[],typeParams:[],fields:[],methods:[]});
  const api={target:{alias:'win-x64',pointerBits:64},types:[
    {...type('App',9),methods:[{name:'Main',line:10}]},
    {...type('Receipt',5),fields:[{name:'Total',kind:'field',type:'int',line:6},{name:'Item',kind:'field',type:'LineItem',line:7}]},
    {...type('LineItem',2),fields:[{name:'Units',kind:'field',type:'int',line:3}]}
  ]};
  const create=(invoke=()=>assert.fail('unexpected debugger read'),current=()=>true,edited=new Set())=>
    window.ZanDebug.create(state,api,invoke,current,edited);
  return {file,state,api,create};
}

test('native DAP variables take precedence, page by 12 and discard delayed replies from inactive frames',async()=>{
  const {state,create}=debugFixture();
  state.locals[0].variablesReference=123;
  const variables=Array.from({length:13},(_,i)=>({name:'field'+i,value:String(i),evaluateName:'order.field'+i}));
  let calls=0,active=true;
  const inspector=create(async (method,payload)=>{
    assert.equal(method,'wb_dap_variables');
    assert.deepEqual(payload,{frameId:8,frameVersion:2,stopId:11,variablesReference:123});
    calls++;
    return {variables};
  },()=>active);
  const root=inspector.locals[0];
  assert.equal((await inspector.expand(root)).items.length,12);
  assert.equal((await inspector.expand(root,12)).items[0].path,'order.field12');
  assert.equal(calls,1);
  const pending=inspector.expand({...root,items:null});
  active=false;
  assert.match((await pending).error,/已改变/);
  assert.equal((await inspector.evaluate('adjustment')).ok,false);
});

test('typed array reads share cache, respect bounds and never fall back to byte indexing',async()=>{
  const {create}=debugFixture();
  const reads=[];
  const inspector=create(async (method,{expression})=>{
    assert.equal(method,'wb_dap_eval');
    reads.push(expression);
    if (expression==='((long long*)(prices))[-2]') return {ok:true,result:'13'};
    assert.match(expression,/^\(\(int\*\)\(prices\)\)\[\d+\]$/);
    return {ok:true,result:String(Number(expression.match(/\d+/)[0])*12)};
  });
  const [one,two]=await Promise.all([inspector.evaluate('prices[1]'),inspector.evaluate('prices[ adjustment ]')]);
  assert.equal(one.result,'12');assert.equal(two.result,'12');assert.equal(reads.length,2);
  assert.equal((await inspector.evaluate('prices.Length')).result,'13');
  assert.equal((await inspector.expand(inspector.locals[1])).items.length,12);
  assert.equal((await inspector.expand(inspector.locals[1],12)).items[0].value,'144');
  for(const expr of ['prices[-1]','prices[13]','(prices)[1]','prices[prices[0]]','prices[1 2]','prices[1] = 1','prices[amount]','prices + 1']) {
    assert.equal((await inspector.evaluate(expr)).ok,false,expr);
  }
  assert.equal(reads.length,14);
});

test('uncertain source layouts, ambiguous names, null and out-of-scope locals do not trigger memory reads',async()=>{
  for (const variant of ['platform','null','layout','names','edited','inheritance','field']) {
    const {state,api,create,file}=debugFixture();
    if (variant==='platform') api.target.alias='linux-x64';
    if (variant==='null') state.locals[0].value='0x0000';
    if (variant==='layout') api.types[1].fields.reverse();
    if (variant==='names') state.locals.push({...state.locals[0]});
    if (variant==='inheritance') api.types[1].baseType='Base';
    if (variant==='field') api.types[1].fields[0].kind='property';
    const inspector=create(undefined,undefined,new Set(variant==='edited'?[file]:[]));
    assert.ok(!inspector.locals[0].expandable,variant);
    assert.equal((await inspector.evaluate('order.Total')).ok,false,variant);
    if (variant==='null') assert.equal(inspector.locals[0].value,'null');
    if (variant!=='edited') assert.match((await inspector.evaluate('amount')).error,/作用域/);
    assert.ok(!inspector.locals[3].editable);
  }
});

test('Agent breakpoint proposals require a single reviewed line in the paused method',()=>{
  const path='src/App.zan', origin={path,line:4};
  const source=['class App {',' public static void Main() {','   // ignore', '   int price = 3;',
    '   Console.WriteLine(price);',' }',' public static int Other() { return 1; }','}'].join('\r\n');
  const find=(text,ref=origin,code=source)=>window.ZanDebug.suggestedBreakpoint(text,ref,code);
  assert.deepEqual(find('建议确认结果。\n建议断点 L5\n'),{line:5,column:4,code:'Console.WriteLine(price);'});
  for(const text of ['建议断点 L3','建议断点 L4','建议断点 L6','建议断点 L7','建议断点 L99999','建议断点 L5 if price',
    '建议断点 src/Other.zan:5','建议断点 L5\n建议断点 L5','```\n建议断点 L5','<think>\n建议断点 L5','> 建议断点 L5','建议断点 L5\n说明'])
    assert.equal(find(text),null,text);
  assert.equal(find('建议断点 L5',null),null);
  assert.equal(find('建议断点 L5',origin,source.replace('Console.WriteLine(price);',' '.repeat(402)+'price++;')),null);
  assert.equal(find('建议断点 L5',origin,source.replace('Console.WriteLine(price);','/* ignored */')),null);
  assert.equal(find('建议断点 L5',origin,source.replace('int price = 3;', 'int price = 3; } public static void Test() {')),null);
});

test('watch selection stops at hovered member, binds to the paused method and rejects side effects',async()=>{
  const {pathAt,validWatch}=window.ZanDebug;
  const line='  order . Item.Units';
  assert.equal(pathAt(line,12).expression,'order.Item');
  assert.equal(pathAt(line,line.length+1).expression,'order.Item.Units');
  assert.equal(pathAt('Find().Item',10),null);
  assert.equal(pathAt('prices[1]',8).expression,'prices[1]');
  for(const expr of ['x >>= 1','x <<= 1','x++','--x','x = 1','x *= 2','o.F()','items[i]()']) assert.equal(validWatch(expr),false,expr);
  for(const expr of ['x >= 2','x == 1','x != 2','x <= 1','items[i] + order.Total']) assert.equal(validWatch(expr),true,expr);
  const {create}=debugFixture();
  const inspector=create();
  assert.equal(await inspector.valueAt(6,17),null);
  assert.equal(await inspector.valueAt(21,15),null);
  assert.deepEqual(await inspector.valueAt(20,39),{expression:'adjustment',value:'1'});
});

test('project map preserves declaration identity, repeated calls and exact columns across files',()=>{
  const rel=window.ZanRelations,map=window.ZanProjectMap;
  rel.clear();
  const app='class App { void Run() { /*中文*/ Util.Act(2); Util.Act(3); Util.Act("x"); Other.Act(1); } }';
  rel.update('src/App.zan',app);
  rel.update('src/Util.zan','class Util { public static void Act(int v) { Act("other"); } public static void Act(string v) {} }');
  rel.update('src/Empty.zan','// no declarations');
  const snap=rel.projectCalls(), methods=map.build(snap,'method');
  const [root,num,str]=methods.nodes;
  assert.equal(methods.count,4);assert.equal(methods.unresolved,1);
  assert.equal(num.incoming.length,2);assert.equal(str.incoming.length,2);
  const repeats=root.to.get(num).sites;
  assert.deepEqual(repeats.map(c=>c.site.column),[app.indexOf('Act(2)')+1,app.indexOf('Act(3)')+1]);
  for(const {site} of repeats) assert.equal(rel.at(site).symbol,num.symbol);
  const files=map.build(snap,'file',true);
  assert.equal(files.nodes.length,3);assert.equal(files.count,3);assert.equal(files.internal,1);
  assert.equal(files.edges.length,1);assert.equal(files.edges[0].sites.length,3);
  assert.equal(files.unresolved,1);assert.equal(files.nodes[2].path,'src/Empty.zan');
  rel.update('src/App.zan',app.replace('Util.Act(2);',''));
  assert.equal(map.build(rel.projectCalls(),'method').count,3);
  rel.remove('src/Util.zan');assert.equal(map.build(rel.projectCalls(),'method').count,0);
});

test('project map leaves ambiguous overloads unresolved and separates recursive components from isolated nodes',()=>{
  const rel=window.ZanRelations,map=window.ZanProjectMap;
  rel.clear();
  rel.update('A.zan',`class A {
    void Main() { F(unknown); B(); }
    void B() { C(); B(); }
    void C() { B(); D(); }
    void D() { }
    void F(int a) {}
    void F(string a) {}
  }`);
  const data=map.build(rel.projectCalls(),'method');
  assert.equal(data.count,5);assert.equal(data.unresolved,1);
  const [root,b,c,d]=data.nodes;
  const {pos}=map.layout(data.nodes);
  assert.equal(pos.get(b).x,pos.get(c).x);assert.ok(pos.get(root).x<pos.get(b).x && pos.get(c).x<pos.get(d).x);
  assert.equal(new Set([...pos.values()].map(p=>[p.x,p.y].join())).size,6);
  const chart=map.drawing(data,data.nodes,false,1.5);
  assert.doesNotMatch(chart.svg,/NaN|Infinity/);
  assert.equal((chart.svg.match(/data-a=/g)||[]).length,4);
  assert.equal(b.local.length,1);assert.equal(data.localCount,1);assert.ok(data.edges.every(e=>e.a!==e.b));
  assert.equal(map.layout([d]).pos.size,1);
});

test('static heat map area reflects call sites with a visible minimum and SVG labels are escaped',()=>{
  const rel=window.ZanRelations,map=window.ZanProjectMap;
  rel.clear();rel.update('a&b.zan','class A { void Caller() { Hot(); Hot(); } void Hot() {} }');
  const data=map.build(rel.projectCalls(),'method'),[caller,hot]=data.nodes;
  const chart=map.drawing(data,data.nodes,true,1.6);
  const area=n=>chart.pos.get(n).w*chart.pos.get(n).h;
  assert.ok(Math.abs(area(hot)/area(caller)-3)<1e-6);
  assert.ok(Math.abs(area(hot)+area(caller)-chart.w*chart.h)<1e-6);
  const svg=map.exportSvg(chart,data,data.nodes,true);
  assert.match(svg,/a&amp;b.zan/);assert.match(svg,/不代表执行次数/);
  assert.ok(map.drawing(data,[],false,1.6).w>0);
});

test('call layout tolerates deep project chains without recursing on the JavaScript stack',()=>{
  const nodes=Array.from({length:12000},()=>({from:new Set(),to:new Map()}));
  for(let i=1;i<nodes.length;i++) {nodes[i-1].to.set(nodes[i],true);nodes[i].from.add(nodes[i-1])}
  const {pos,w}=window.ZanProjectMap.layout(nodes);
  assert.equal(pos.size,nodes.length);assert.ok(w>pos.get(nodes.at(-1)).x);
});

test('file graph keeps internal sites separate and all layouts omit self edges',()=>{
  const rel=window.ZanRelations,map=window.ZanProjectMap;
  rel.clear();
  rel.update('A.zan','class A { static void Run() { Run(); Trace(); B.Go(); B.Go(); } static void Trace() {} }');
  rel.update('B.zan','class B { public static void Go() { A.Run(); } }');
  const data=map.build(rel.projectCalls(),'file'), [a,b]=data.nodes;
  assert.equal(a.local.length,2);assert.equal(a.incoming.length,1);assert.equal(b.incoming.length,2);
  assert.equal(data.count,5);assert.equal(data.localCount,2);
  for (const mode of ['layers','network','matrix','radial']) {
    const chart=map.drawing(data,data.nodes,false,1.5,mode,a);
    assert.doesNotMatch(chart.svg,/NaN|Infinity/);
    assert.deepEqual([...chart.svg.matchAll(/data-a="(\d+)" data-b="(\d+)"/g)].map(m=>m.slice(1)),[['0','1'],['1','0']]);
  }
});

test('adaptive layout and radial focus preserve large neighborhoods without overlapping boxes',()=>{
  const map=window.ZanProjectMap,rel=window.ZanRelations;
  rel.clear();
  rel.update('Root.zan','class Root { void Run() {'+Array.from({length:80},(_,i)=>`A${i}.Run();`).join('')+'} }');
  for(let i=0;i<80;i++) rel.update(`A${i}.zan`,`class A${i} { public static void Run() {} }`);
  const model=map.build(rel.projectCalls(),'file'),nodes=model.nodes;
  assert.equal(map.autoLayout(nodes),'matrix');assert.equal(map.autoLayout(nodes.slice(0,30)),'network');
  assert.equal(map.autoLayout(nodes.slice(0,4)),'layers');
  const chart=map.drawing(model,nodes,false,1.5,'radial',nodes[0]);
  assert.equal(chart.pos.size,81);
  const points=[...chart.pos.values()];
  for(const p of points) for(const q of points) if(p!==q) assert.ok(Math.abs(p.x-q.x)>218 || Math.abs(p.y-q.y)>58);
});

test('architecture follows exact source sites and distinguishes overloads, recursion and unresolved calls',()=>{
  const rel=window.ZanRelations,{summarize}=window.ZanArchitecture;
  rel.clear();assert.equal(summarize(),'');
  rel.update('src/App.zan','class App { void Main(){ Shop.Pay(); } }');
  const src='class Shop { public static void Pay(){ /*甲*/ Bill.Price(2); Bill.Price(3); Bill.Price(x); } }';
  rel.update('src/Shop.zan',src);
  rel.update('src/Bill.zan','class Bill { public static void Price(int x) { Price(0); } public static void Price(string s) {} }');
  const point={path:'src/Shop.zan',line:1,column:src.indexOf('甲')+1};
  assert.match(summarize({point}),/【焦点】Shop.Pay\(\)/);
  const query='分析 src/Bill.zan 中的 Bill.Price(int) 的调用位置';
  const data=summarize({query,point,dirty:['src/Shop.zan'],indexing:true});
  assert.match(data,/索引中.*3 个文件.*4 个方法/);
  assert.match(data,/已解析 4 处调用，跨文件 3，直接递归 1。未解析候选 1/);
  assert.match(data,/未保存文件.*\n  src\/Shop.zan/);
  assert.match(data,/【焦点】Bill.Price\(int\) 定义于 src\/Bill.zan:1:/);
  assert.match(data,/传入 2 处 · 传出 0 处 · 直接递归 1 处/);
  assert.match(data,/App.Main\(\) → Shop.Pay\(\).*→ Bill.Price\(int\)/);
  assert.ok(data.includes(`Shop.Pay() → Bill.Price(int) ×2，调用于 src/Shop.zan:1:${src.indexOf('Price(2)')+1}、src/Shop.zan:1:${src.indexOf('Price(3)')+1}`));
  assert.doesNotMatch(data,/甲|Price\(string\)|Price\(int\) → Bill.Price/);
  const ambiguous=summarize({query:'谁调用 Bill.Price？',point});
  assert.match(ambiguous,/【多个匹配】共 2 个声明/);assert.doesNotMatch(ambiguous,/【焦点】/);
  assert.match(ambiguous,/Bill.Price\(string\) @ src\/Bill.zan/);
  assert.match(summarize({query:'src/Shop.zan',point}),/【文件】\n  src\/Shop.zan/);
  rel.update('src/Shop.zan',src.replace('Bill.Price(2);',''));
  assert.match(summarize({query}),/传入 1 处 · 传出 0 处/);
  rel.clear();assert.equal(summarize({query,point}),'');
});

test('architecture bounds large projects, preserves whole records and reports incomplete coverage',()=>{
  const rel=window.ZanRelations,{summarize}=window.ZanArchitecture;
  rel.clear();rel.update('Api.zan','class Api { public static void Read() {} }');
  for (let i=0;i<90;i++) rel.update('sub/'+('a'.repeat(180))+i+'.zan',`class Part${i} { void Run(){ Api.Read(); } }`);
  const text=summarize({query:'Api.Read()'});
  assert.ok(text.length<=4600);assert.match(text,/传入 90 处/);assert.match(text,/部分条目已省略/);
  assert.equal(text,summarize({query:'Api.Read()'}));
  rel.clear();
});

test('local graph snapshot carries only signatures, locations and verified relations',()=>{
  const rel=window.ZanRelations,api=window.ZanArchitecture;
  rel.clear();assert.ok(api.queryIndex().error);
  rel.update('I.zan','interface I { int Run(int value); }');
  rel.update('Runner.zan','class Runner : I { public int Run(int v){ /* LOCAL_ONLY */ return v; } }');
  const src='class App { int Go(I action) { Unknown(); return action.Run(1) + action.Run(2); } }';
  rel.update('App.zan',src);
  const data=api.queryIndex(['Runner.zan','Runner.zan','unrelated.txt']);
  const [contract,runner,app]=data.architectureIndex;
  assert.equal(data.architectureDirty,1);assert.equal(data.architectureUnresolved,1);
  assert.equal(contract.symbol,'I.Run(int)');assert.deepEqual(contract.implementations,[1]);
  assert.deepEqual(runner.bases,[0]);assert.equal(runner.callers,undefined);
  assert.deepEqual(app.callees,[0,1,src.indexOf('Run(1)')+1,0,1,src.indexOf('Run(2)')+1]);
  assert.deepEqual(contract.callers,[2,1,src.indexOf('Run(1)')+1,2,1,src.indexOf('Run(2)')+1]);
  assert.doesNotMatch(JSON.stringify(data),/LOCAL_ONLY|Unknown|return|action/);
  rel.remove('App.zan');assert.equal(api.queryIndex().architectureIndex[0].callers,undefined);
  assert.equal(contract.callers.length,6);rel.clear();
});

test('explicit unknown signatures never bind to a lone overload or an unrelated cursor',()=>{
  const rel=window.ZanRelations,api=window.ZanArchitecture;
  rel.clear();rel.update('A.zan','class A { void Go(int i, string name) {} }');
  const point={path:'A.zan',line:1,column:16};
  for(const query of ['A.Go(bool)','A.Go()','Missing.Go(int, string)','A.Go(x, y)']) {
    const text=api.summarize({query,point});assert.match(text,/【待核对】/);assert.doesNotMatch(text,/【焦点】/);
  }
  assert.match(api.summarize({query:'A.Go( int ,string )'}),/【焦点】A.Go\(int, string\)/);
  rel.clear();
});

test('events and delegate assignments bind exact handlers without adding dispatch edges',()=>{
  const rel=window.ZanRelations;
  rel.clear();
  const hub=`public delegate void Notice<T>(T value);
class Clock {
  public event Notice<int> Tick;
  public Notice<int> Done;
  void Fire() { Tick.Invoke(3); if (Done != null) this.Done(7); }
  void Shadow(Notice<int> Tick) { Tick(9); Tick = null; }
}`;
  const source=`class Listener {
  static void Show(string value) {}
  static void Show(int value) {}
  static void Setup(Clock c) {
    c.Tick += Listener.Show;
    c.Tick += (int n) => { Show(n); };
    c.Tick -= Show;
    c.Done = Show;
    c.Done = null;
    string text = "c.Tick -= Show; ONLY_IN_SOURCE"; // c.Done(2);
  }
}`;
  rel.update('Listener.zan',source);rel.update('Clock.zan',hub);
  const snap=rel.projectCalls(), [tick,done]=snap.slots;
  const get=(line,column)=>rel.at({path:'Listener.zan',line,column});
  assert.equal(get(5,7).symbol,tick.symbol);
  assert.equal(get(5,24).symbol.signature,'(int)');
  assert.equal(get(5,24).incoming.length,0);
  assert.equal(get(5,24).callbackRefs.length,4);
  assert.equal(get(2,16).callbackRefs.length,0);
  assert.equal(get(4,16).outgoing.length,0);
  assert.deepEqual(tick.callbacks.map(c=>c.kind),['订阅','订阅 Lambda','退订','Lambda 内调用','触发']);
  assert.equal(tick.callbackRefs.length,4);
  assert.deepEqual(done.callbacks.map(c=>c.kind),['赋值','清空','读取','触发']);
  assert.equal(done.callbacks[0].handler,get(5,24).symbol);
  assert.equal(rel.at({path:'Clock.zan',line:5,column:17}).symbol,tick.symbol);
  const model=window.ZanProjectMap.build(snap,'method');
  assert.equal(model.edges.length,0);assert.equal(model.unresolved,2);
  const api=window.ZanArchitecture, index=api.queryIndex();
  const row=index.architectureIndex.find(r=>r.symbol==='Clock.Tick');
  assert.equal(row.callbacks.length,30);assert.ok(row.slot);
  assert.doesNotMatch(JSON.stringify(index),/ONLY_IN_SOURCE|fieldUses|handlerSite|offset|text/);
  assert.match(api.summarize({query:'Clock.Tick'}),/【委托字段】Clock.Tick @ Clock.zan:3:.*\n【事件与委托】5 处/);
  rel.update('Listener.zan',source.replace('c.Tick += Listener.Show;',''));
  assert.equal(rel.projectCalls().slots[0].callbackRefs.length,3);
  rel.remove('Clock.zan');assert.equal(get(7,15),null);assert.equal(get(3,16).callbackRefs.length,0);
  rel.clear();
});

test('delegate signatures, receiver types, shadowing and ambiguous imports constrain bindings',()=>{
  const rel=window.ZanRelations;rel.clear();
  rel.update('a.zan',`delegate void Changed(int x);
class A { public Changed Slot; }
class B { public delegate void Changed(string s); public Changed Slot; }
class C {
    void Handle(int n) {}
    void Handle(string s) {}
    bool Invalid(int n) { return false; }
    void Setup(A a, B b, C target, Changed Handle) {
        a.Slot = target.Handle;
        b.Slot = target.Handle;
        a.Slot = Handle;
        a.Slot = Invalid;
        a.Slot = External.Handle;
    }
}`);
  const {methods,slots:[a,b]}=rel.projectCalls();
  assert.deepEqual(a.callbacks.map(c=>c.handler?.signature),['(int)',undefined,undefined,undefined]);
  assert.deepEqual(b.callbacks.map(c=>c.handler?.signature),['(string)']);
  assert.ok(!methods.some(m=>m.symbol.name==='Changed'));
  rel.clear();
  for(const ns of ['Left','Right']) rel.update(ns+'.zan',`namespace ${ns}; delegate void Changed(int x);`);
  rel.update('Use.zan','using Left;\nusing Right;\nclass A { public Changed Slot; }');
  assert.equal(rel.projectCalls().slots.length,0);
  rel.update('Use.zan','using Left;\nclass A { public Changed Slot; }');
  assert.equal(rel.projectCalls().slots[0].delegate.namespace,'Left');rel.clear();
});

test('event completion and unfinished direct and Invoke calls display the declared delegate parameters',()=>{
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Clock.zan','public delegate void Notice<T>(T n, string msg);\npublic class Clock {\n    public event Notice<int> Tick;\n}');
  function hint(expr) {
    const src=`class App {\n void Use(Clock clock) {\n${expr}\n }\n}`;
    const model={getValue:()=>src,getLineContent:n=>src.split('\n')[n-1],getVersionId:()=>1,
      getWordUntilPosition:()=>({startColumn:expr.length+1,endColumn:expr.length+1})};
    const pos={lineNumber:3,column:expr.length+1};
    return expr.endsWith('.') ? intel.provideCompletions(monaco,model,pos,[]).suggestions : intel.provideSignatureHelp(monaco,model,pos)?.value;
  }
  const entry=hint('clock.').find(s=>s.label==='Tick');
  assert.match(entry.detail,/事件 · void Clock.Tick\(int n, string msg\)/);
  assert.equal(entry.insertText,'Tick');
  assert.equal(hint('clock.Tick(').signatures[0].label,'void Clock.Tick(int n, string msg)');
  const invoke=hint('clock.Tick.Invoke(3, ');
  assert.equal(invoke.signatures[0].label,'void Clock.Tick.Invoke(int n, string msg)');
  assert.equal(invoke.activeParameter,1);
  intel.clearWorkspaceIndex();
});

function bindingList(prefix,{suffix=';',decl='static',extra='',arg='',server=[],owner='App',base=''}={}) {
  const source=`class ${owner}${base} {
    static void Handle(string s) {}
    static void Handle(int n) {}
    static void Wrong(int n, int more) {}
    static bool Check(int n) {return true;}
    static async void Later(int n) {}
    void Instance(int n) {}
    ${extra}
    ${decl} void Wire(Clock clock${arg}) {
        ${prefix}${suffix}
    }
}`;
  const before=source.slice(0,source.lastIndexOf(prefix)+prefix.length);
  const positionAt=off=>({lineNumber:source.slice(0,off).split('\n').length,column:off-source.lastIndexOf('\n',off-1)});
  const pos=positionAt(before.length),column=pos.column;
  const model={getValue:()=>source,getVersionId:()=>1,getOffsetAt:()=>before.length,getPositionAt:positionAt,
    getLineContent:n=>source.split('\n')[n-1],getWordUntilPosition:()=>({startColumn:column-prefix.match(/\w*$/)[0].length,endColumn:column})};
  return intel.provideCompletions(monaco,model,pos,server).suggestions;
}
function bindingSetup() {
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Clock.zan',`delegate void Notice<T>(T amount);
delegate bool CheckValue(int amount);
class Clock { public event Notice<int> Tick; public Notice<int> Done; public CheckValue Validate; }
class Listener { public void Receive(int x) {} private void Hidden(int x) {} public static void Global(int n) {} }
class Parent<T> { protected void Inherited(T x) {} }`);
}
test('delegate assignments use bare method names and exact signatures under shadowing, overloads and static contexts',()=>{
  bindingSetup();
  const server=[{kind:0,label:'Handle',insertText:'Handle($1)',insertTextRules:4,keepServerEdit:true},
    {kind:0,label:'Wrong',insertText:'Wrong($1)'}];
  const items=bindingList('clock.Tick += Ha',{server});
  assert.deepEqual(items.map(x=>x.filterText || x.label),['Handle','OnTick']);
  assert.match(items[0].detail,/void App.Handle\(int n\)/);
  assert.equal(items[0].insertText,'Handle');assert.equal(items[0].insertTextRules,undefined);assert.equal(items[0].command,undefined);
  const labels=(expr,options)=>bindingList(expr,options).map(i=>i.filterText || i.label);
  assert.deepEqual(labels('clock.Tick -= '),['Handle']);
  assert.deepEqual(labels('clock.Tick += /* hello */\n            listener.',{arg:', Listener listener'}),['Receive']);
  assert.deepEqual(labels('clock.Tick += Listener.'),['Global']);
  assert.deepEqual(labels('clock.Tick += ',{arg:', Listener listener'}),['Handle','listener.Receive','OnTick']);
  assert.deepEqual(labels('clock.Tick -= ',{arg:', Listener a, Listener b'}),['Handle','a.Receive','b.Receive']);
  assert.deepEqual(labels('var listener = new Listener(); clock.Tick -= '),['Handle','listener.Receive']);
  assert.deepEqual(labels('clock.Tick += App.'),['Handle']);
  assert.deepEqual(labels('clock.Tick += this.'),[]);
  assert.deepEqual(labels('clock.Tick += this.',{decl:''}),['Instance']);
  assert.deepEqual(labels('clock.Tick -= ',{decl:'',base:' : Parent<int>'}),['Handle','Instance','Inherited']);
  assert.deepEqual(labels('clock.Tick -= ',{arg:', int Handle, Notice<int> previous'}),['previous']);
  assert.deepEqual(labels('clock.Done = '),['Handle','OnDone']);
  assert.deepEqual(labels('Notice<int> local = '),['Handle','OnLocal']);
  assert.deepEqual(labels('clock.Validate = '),['Check']);
  const ranked=bindingList('clock.Tick += ',{extra:`static void Another(int x) {}
    static void OnOtherTick(int amount) {}
    static void OnClockTick(int amount) {}
    static void OnClockTick(string ignored) {}`}).sort((a,b)=>a.sortText.localeCompare(b.sortText));
  assert.deepEqual(ranked.slice(0,2).map(i=>i.insertText),['OnClockTick','OnOtherTick']);
  assert.deepEqual(labels('Tick += ',{extra:'static event Notice<int> Tick;'}),['Handle','OnTick']);
  assert.ok(!labels('Tick += ',{extra:'static event Notice<int> Tick;',arg:', int Tick'}).includes('OnTick'));
  assert.equal(bindingList('clock.Tick == App.').find(i=>i.label==='Handle').insertText,'Handle($1)$0');
  assert.equal(bindingList('clock.Tick += (int x) => App.').find(i=>i.label==='Handle').insertText,'Handle($1)$0');
  assert.deepEqual(labels('// clock.Tick += '),[]);
  intel.clearWorkspaceIndex();
});

test('generate handler is an explicit single-document edit, with collision checks, static context and preserved semicolons',()=>{
  bindingSetup();
  const [existing,stub]=bindingList('clock.Tick += ',{extra:'static void OnTick(string other) {}',suffix:''});
  assert.equal(existing.label,'Handle');assert.match(stub.label,/OnTick2.*生成处理方法/);
  assert.equal(stub.insertText,'OnTick2;');assert.equal(stub.command.id,'zan.selectHandler');
  const [edit]=stub.additionalTextEdits;
  assert.deepEqual(edit.range,{startLineNumber:12,endLineNumber:12,startColumn:1,endColumn:1});
  assert.match(edit.text,/private static void OnTick2\(int amount\) \{\n        \/\/ TODO App.OnTick2/);
  const instance=bindingList('clock.Done = ',{decl:''}).at(-1);
  assert.equal(instance.insertText,'OnDone');assert.match(instance.detail,/private void OnDone\(int amount\)/);
  assert.ok(!bindingList('clock.Tick += ',{base:' : MissingBase'}).some(i=>i.additionalTextEdits));
  assert.ok(!bindingList('clock.Tick += ',{suffix:'existing;'}).some(i=>i.additionalTextEdits));
  intel.clearWorkspaceIndex();
});


function valueList(prefix,{suffix=';',server=[],trigger=false,decl='static',ret='int',fields=''}={}) {
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Store.zan',`class Parent<T> {
    public T Amount; public T Read(int id) {return Amount;}
    public void Save(T amount) {} private T Secret;
  }
  class Store : Parent<int> {
    public Store(string key, int amount) {}
    public string Name; public bool Ready { get; set; }
    public void Put(string key, int amount) {}
    public void Put(int key, string label) {}
    public void Agree(int key, int x) {}
    public void Agree(string key, int y) {}
    public void Pick(int id) {} public void Pick(string label, int index) {}
    public string Find(string key, int id) {return key;}
    public int Changing(int key) {return key;} public string Changing(string key) {return key;}
    public static int Shared;
  }`);
  const head=`class Screen {
    private int Instance; private static int Total;${fields}
    static int Fresh() { return 1; }
    static async int Later() { return 1; }
    ${decl} ${ret} Run(Store store, string label, int amount, bool ready, int[] rows) {
        int available = 3;
        ${prefix}`;
  const source=head+suffix+'\n    }\n}';
  const pos={lineNumber:head.split('\n').length,column:head.length-head.lastIndexOf('\n')};
  const model={getValue:()=>source,getVersionId:()=>1,getOffsetAt:()=>head.length,
    getLineContent:n=>source.split('\n')[n-1],getWordUntilPosition:()=>({startColumn:pos.column-prefix.match(/\w*$/)[0].length,endColumn:pos.column})};
  const api={...monaco,languages:{...monaco.languages,CompletionItemKind:{...monaco.languages.CompletionItemKind,Variable:4,Class:5,Keyword:17,Snippet:27}}};
  return intel.provideCompletions(api,model,pos,server,trigger).suggestions.sort((a,b)=>a.sortText<b.sortText?-1:a.sortText>b.sortText?1:0);
}
const promoted=(...args)=>valueList(...args).filter(i=>i.detail?.startsWith('匹配')).map(i=>i.label);
test('expected values use the declaration, real scope, static visibility and exact return types',()=>{
  const ints=['available','amount','Total','Fresh'];
  assert.deepEqual(promoted('int count = '),ints);
  for (const expr of ['int count = ', 'int count = store.Read(', 'int count = store.Read(\n    ']) {
    assert.ok(!valueList(expr,{server:[{label:'count',kind:4,sortText:'0'}]}).some(x=>x.label==='count'));
  }
  assert.ok(valueList('int count = 1; return ').some(x=>x.label==='count'));
  assert.deepEqual(promoted('int count = am'),ints);
  assert.deepEqual(promoted('int count = 1; count = '),ints);
  assert.deepEqual(promoted('return '),ints);
  assert.deepEqual(promoted('return ',{ret:'int[]'}),['rows']);
  assert.deepEqual(promoted('return ',{ret:'bool'}),['ready','false','true']);
  assert.deepEqual(promoted('return ',{decl:''}),['available','amount','Instance','Total','Fresh']);
  assert.deepEqual(promoted('store.Amount = '),['amount','available','Total','Fresh']);
  assert.deepEqual(promoted('store.Ready = '),['ready','false','true']);
  assert.deepEqual(promoted('Store.Shared = '),ints);
  assert.deepEqual(promoted('var cost = store.Read(3); cost = '),ints);
  assert.deepEqual(promoted('var cost = store.Read(3); return '),['cost','available','amount','Total','Fresh']);
  assert.deepEqual(promoted('string Total = ""; Total = '),['label']);
  assert.deepEqual(promoted('return store.'),['Amount','Read']);
  assert.deepEqual(promoted('return store.',{ret:'string'}),['Name','Find']);
  assert.deepEqual(promoted('return Store.'),['Shared']);
  assert.equal(valueList('return ').find(i=>i.label==='Fresh').insertText,'Fresh()$0');
  assert.equal(valueList('return Fr',{suffix:'();'}).find(i=>i.label==='Fresh').insertText,'Fresh');
});

test('argument ranking follows the preceding expression only when it identifies a unique overload',()=>{
  assert.equal(valueList('store.Put(label + "/" + amount, ')[0].label,'amount');
  assert.deepEqual(promoted('store.Put(amount + 1, '),['label']);
  for (const expr of ['label - amount','amount + ready','(label + amount) * 2','factory()(amount)']) {
    assert.deepEqual(promoted(`store.Put(${expr}, `),[],expr);
  }
});

test('argument ranking agrees across generic bases, constructors, nested calls, comments and partial overloads',()=>{
  const ints=['amount','available','Total','Fresh'];
  for (const prefix of ['store.Save(', 'store.Put("a,b", ', 'store.Put(\n store.Find("x,y", 2), /* , */\n ',
    'new Store("key", ', 'store.Put(label, a']) assert.deepEqual(promoted(prefix),ints,prefix);
  for (const prefix of ['List<int> list = new List<int>(); list.Add(', 'store.Agree(unknown, ']) {
    assert.deepEqual(promoted(prefix),['available','amount','Total','Fresh']);
  }
  assert.deepEqual(promoted('store.Put(7, '),['label']);
  assert.deepEqual(promoted('store.Put(1, store.'),['Name','Find']);
  assert.deepEqual(promoted('store.Save(\n store.'),['Amount','Read']);
  assert.deepEqual(promoted('store.Put("key", store.'),['Amount','Read']);
  assert.equal(valueList('store.Agree(unknown, ')[0].detail,'匹配第 2 个参数 · int');
  assert.equal(valueList('store.Save(')[0].detail,'匹配参数 amount · int');
});

test('ambiguous or unsupported value contexts never label or auto-select a fallback',()=>{
  for (const prefix of ['store.Put(', 'store.Pick(', 'store.Put(missing, ', 'store.Put(false, ', 'store.Put(, ', 'store.Put(1 < store.Amount, ', 'store.Missing(',
    'store.Save(1, ', 'missing.Save(', 'store.Secret = ', 'store.Shared = ', 'this.Instance = ', 'amount == ', 'amount += ',
    'var value = ', 'x => ', 'return amount + ', 'if (', 'store.Save(() => { return ', 'var o = new Store("a", 1) { Total = ']) {
    assert.deepEqual(promoted(prefix),[],prefix);
    assert.deepEqual(valueList(prefix,{trigger:true}),[],prefix);
  }
  assert.deepEqual(promoted('var value = ',{suffix:'42;'}),[]);
  assert.deepEqual(promoted('return ',{ret:'void'}),[]);
  assert.ok(valueList('store.Put(').some(i=>i.label==='label'));
  assert.ok(valueList('int count = ').some(i=>i.label==='label'));
});

test('ranked suggestions preserve LSP edits and snippets, and keep unmatched candidates',()=>{
  const edit={label:'Read',kind:0,detail:'int Read(int id)',insertText:'Read(${1:42})',insertTextRules:4,keepServerEdit:true,range:{startColumn:2},sortText:'9'};
  const other={label:'Name',kind:3,detail:'string',insertText:'Name',sortText:'0_00'};
  const list=valueList('return store.',{server:[other,edit]});
  assert.deepEqual(list.slice(0,2).map(i=>i.label),['Amount','Read']);
  const picked=list[1];
  assert.match(picked.detail,/匹配返回值/);
  assert.equal(picked.insertText,edit.insertText);assert.equal(picked.range,edit.range);assert.equal(picked.insertTextRules,4);
  assert.equal(list.filter(i=>i.label==='Read').length,1);
  assert.deepEqual(list.find(i=>i.label==='Name'),other);
  assert.equal(edit.sortText,'9');assert.equal(edit.detail,'int Read(int id)');
});


test('SDK string and builder signatures keep char overloads visible without assuming string',()=>{
  intel.clearWorkspaceIndex();
  for (const method of ['Split','Contains','IndexOf','LastIndexOf','StartsWith','EndsWith','Replace']) {
    const list=intel.provideSignatureHelp(monaco,...overloadModel(`char sep = ','; text.${method}(sep`)).value;
    assert.equal(list.signatures.length,['Split','IndexOf','LastIndexOf'].includes(method)?4:2);
    assert.match(list.signatures[list.activeSignature].label,/\(char /);
    assert.deepEqual(promoted(`char sep = ','; label.${method}(`),[]);
  }
  const builder='StringBuilder sb = new StringBuilder(); ';
  assert.deepEqual(promoted(builder+'sb.Append('),[]);
  const hints=intel.provideSignatureHelp(monaco,...overloadModel(builder+'sb.AppendLine(true')).value;
  assert.match(hints.signatures[hints.activeSignature].label,/AppendLine\(bool v\)/);
  assert.ok(hints.signatures.some(s=>s.label.endsWith('AppendLine()')));
  assert.deepEqual(promoted("char sep = ','; label.Replace(sep, "),['sep']);
  assert.deepEqual(promoted('label.Replace(label, '),['label']);
});


test('unknown constructors still suggest implicit fields, respecting static context and class boundaries',()=>{
  const expr='Span<double> d = new Span<double>(';
  const stat=valueList(expr);
  assert.equal(stat.filter(x=>x.label==='Total').length,1);
  assert.ok(!stat.some(x=>x.label==='Instance'));
  assert.ok(valueList(expr,{decl:''}).some(x=>x.label==='Instance'));
  const shadow=valueList('string Total = ""; '+expr).filter(x=>x.label==='Total');
  assert.equal(shadow.length,1);assert.equal(shadow[0].detail,'string');
  const source=`class Other {
    public static int Foreign;
    public static int Unrelated() { return 0; }
}
class Host {
    static nint buffer;
    static void Run() {
        ${expr} 4);
    }
}`;
  const pos={lineNumber:8,column:9+expr.length};
  const model={getValue:()=>source,getVersionId:()=>1,getLineContent:n=>source.split('\n')[n-1],
    getWordUntilPosition:()=>({startColumn:pos.column,endColumn:pos.column})};
  const labels=intel.provideCompletions(monaco,model,pos,[]).suggestions.map(x=>x.label);
  assert.ok(labels.includes('buffer'));
  assert.ok(!labels.includes('Foreign') && !labels.includes('Unrelated'));
});

test('field and property sites retain access kind and exact position through shadowing, chains and generic inheritance',()=>{
  const r=window.ZanRelations;r.clear();
  r.update('Models.zan',`class Record<T> {
  public T Value { get; set; }
  public int Count;
  private int Hidden;
  protected int Token;
  public static int Shared;
  public void Copy(int Count) { this.Count = Count; }
}
class Item : Record<string> { void Bump() { ++Token; base.Count++; } }
class Box { public Item Current; public Item Get() {return Current;} }
class Other {public int Count;}`);
  const source=`class Desk {
  static string Run(Box box, Item[] list, Other other, int Count) {
    box.Current.Count += 2;
    ++list[0].Count; box.Get().Count++;
    var item = box.Get();
    item.Value = "Count"; // item.Count
    var copy = new Item() { Count = Count, Value = item.Value };
    int sum = item.Count + other.Count + Count;
    Item.Shared = item.Count == 2 ? 1 : 0;
    Use(ref item.Count, out box.Current.Count);
    item.Hidden = 3; item.Token = 4; Item.Count = 9; item.Shared = 5;
    return box.Get().Value;
  }
  static void Caller(Box b, Item[] a, Other o) { Run(b,a,o,1); }
}`;
  r.update('Desk.zan',source);
  const members=r.projectCalls().members;
  const get=(owner,name)=>members.find(x=>x.symbol.owner===owner && x.symbol.name===name);
  const count=get('Record','Count');
  const codes=d=>d.memberRefs.map(({site})=>site.line+':'+site.access);
  assert.deepEqual(codes(count),['7:write','9:readWrite','3:readWrite','4:readWrite','4:readWrite','7:write','8:read','9:read','10:readWrite','10:write']);
  assert.deepEqual(codes(get('Record','Shared')),['9:write']);
  assert.deepEqual(codes(get('Record','Hidden')),[]);
  assert.deepEqual(codes(get('Record','Token')),['9:readWrite']);
  assert.deepEqual(codes(get('Other','Count')),['8:read']);
  assert.deepEqual(codes(get('Box','Current')),['10:read','3:read','10:read']);
  const value=get('Record','Value');
  assert.deepEqual(codes(value),['6:write','7:write','7:read','12:read']);
  assert.equal(value.symbol.kind,'property');
  for (const data of members) for (const {site,caller,callee} of data.memberRefs) {
    const hit=r.at(site);
    assert.equal(hit.symbol,callee);assert.equal(hit.symbol,data.symbol);
    assert.ok(r.at(caller).accesses.some(e=>e.site===site && e.callee===callee));
    assert.equal(r.sourceOf(site.path).slice(site.offset,site.offset+site.name.length),site.name);
    assert.equal(r.localAtPoint(site),undefined);
    if (callee===value.symbol) assert.equal(hit.resolvedSymbol.type,'string');
  }
  const local=r.localAtPoint({path:'Desk.zan',line:7,column:source.split('\n')[6].lastIndexOf('Count')+1});
  assert.equal(local.binding.kind,'parameter');assert.equal(local.binding.uses.length,2);
  assert.deepEqual(r.impact(value.symbol).map(e=>[e.symbol.name,e.depth]),[['Run',1],['Caller',2]]);
  assert.ok(!r.at(value.symbol).incoming.length);
  assert.equal(r.projectCalls().slots.length,0);
  const lens=r.at(value.memberRefs[0].site);
  const hover=intel.symbolHover(monaco,{getWordAtPosition:()=>({word:'Value',startColumn:1,endColumn:6})},{lineNumber:6},lens.resolvedSymbol,[],lens.memberRefs);
  assert.match(hover.contents[0].value,/string Record.Value/);
  assert.match(hover.contents.at(-1).value,/属性 · 4 处引用 · 2 次读取 · 2 次写入/);
  r.update('Desk.zan',source.replace('box.Current.Count += 2;',''));
  assert.equal(r.at(count.symbol).memberRefs.length,9);
  r.remove('Desk.zan');assert.equal(r.at(count.symbol).memberRefs.length,2);r.clear();
});

test('field identities respect namespaces, access rules, hiding, static scopes, duplicate declarations and unknown receivers',()=>{
  const r=window.ZanRelations;r.clear();
  for (const name of ['West','East']) r.update(name+'.zan',`namespace ${name};\npublic class Store { public int Count; }`);
  const src=`using West;
class Local : Store {
  public int Count;
  int Read(Store store) { return Count + this.Count + base.Count + store.Count; }
  static void Skip() { Count = 1; this.Count = 2; missing.Count++; }
}`;
  r.update('Local.zan',src);
  const count=file=>r.list(file+'.zan').find(d=>d.symbol.name==='Count').memberRefs.length;
  assert.deepEqual([count('West'),count('East'),count('Local')],[2,0,2]);
  r.update('Local.zan',src.replace('West','East'));
  assert.deepEqual([count('West'),count('East'),count('Local')],[0,2,2]);
  r.update('Local.zan','using East;\n'+src);
  assert.deepEqual([count('West'),count('East')],[0,0]);
  r.update('Both.zan','class Bad { public int A; public int A; int Read() {return A;} }');
  assert.ok(r.list('Both.zan').filter(d=>d.memberRefs).every(d=>!d.memberRefs.length));r.clear();
});

test('architecture summarizes field access separately from invocation and exports only ids and locations',()=>{
  const r=window.ZanRelations,api=window.ZanArchitecture;r.clear();
  r.update('Item.zan','class Item { public int Count; public string Title { get; set; } }');
  r.update('Cart.zan','class Cart { void Add(Item item) { item.Count++; item.Title = "NOT_FOR_EXPORT"; int n = item.Count; } }');
  const snap=r.projectCalls(), table=api.queryIndex().architectureIndex;
  const add=table.find(x=>x.symbol==='Cart.Add(Item)'), count=table.find(x=>x.symbol==='Item.Count');
  assert.ok(count.member);assert.equal(count.accesses.length,8);
  assert.equal(count.accesses[0],table.indexOf(add));assert.equal(count.accesses[3],3);assert.equal(count.accesses[7],1);
  assert.equal(add.accesses[0],table.indexOf(count));assert.equal(add.accesses[7],2);
  assert.equal(add.callees,undefined);assert.equal(count.callers,undefined);
  assert.equal(window.ZanProjectMap.build(snap,'method').edges.length,0);
  assert.match(api.summarize({query:'Item.Count'}),/【字段或属性】Item.Count @ Item.zan:1:.*\n【字段和属性访问】2 处，其中 1 处可能写入/);
  assert.match(api.summarize({query:'Cart.Add(Item)'}),/写入 Item.Title · Cart.Add\(Item\) @ Cart.zan/);
  assert.doesNotMatch(JSON.stringify(table),/NOT_FOR_EXPORT|memberRefs|offset|item\.Count/);
  r.clear();
});

test('field access chains stop at inaccessible receivers and skip type-only identifiers',()=>{
  const r=window.ZanRelations;r.clear();
  r.update('Lib.zan',`class Leaf { public int Count; }
class Container { private Leaf Hidden; public Leaf Item; public static Leaf Shared; }
class Box<T> { public static T Current; }`);
  r.update('App.zan',`class App {
  public int Leaf;
  public Container Pool;
  void Check(Container c) {
    c.Hidden.Count++; Container.Item.Count++; c.Shared.Count++;
    c.Item.Count++; Container.Shared.Count++; Pool.Item.Count++;
    var copy = new Box<Leaf>(); var t = typeof(Leaf); var x = c as Leaf;
    Box<Leaf>.Current.Count++;
  }
  static void Invalid() { Pool.Item.Count++; this.Pool.Item.Count++; }
}`);
  const uses=(file,field)=>r.list(file+'.zan').find(d=>d.symbol.name===field && d.memberRefs).memberRefs.map(e=>e.site.line);
  assert.deepEqual(uses('Lib','Count'),[6,6,6,8]);
  assert.deepEqual(uses('Lib','Hidden'),[]);
  assert.deepEqual(uses('Lib','Item'),[6,6]);
  assert.deepEqual(uses('Lib','Shared'),[6]);
  assert.deepEqual(uses('App','Pool'),[6]);
  assert.deepEqual(uses('App','Leaf'),[]);
  r.clear();
});

test('F12 fallback never reintroduces a hidden or unrelated field by spelling',()=>{
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Order.zan','class Order { private int Total; public static int Tax; public int Count; }');
  const defs=(prefix,word)=>{
    const [model,position]=at(prefix+word);
    model.getWordAtPosition=()=>({word,startColumn:prefix.length+1,endColumn:position.column});
    return intel.definitionAt(model,position).map(d=>d.name);
  };
  assert.deepEqual(defs('item.','Count'),['Count']);
  assert.deepEqual(defs('Order.','Tax'),['Tax']);
  for (const [prefix,word] of [['item.','Total'],['Order.','Count'],['item.','Tax'],['','Count']]) {
    assert.deepEqual(defs(prefix,word),[]);
  }
  intel.clearWorkspaceIndex();
});


test('same-type ordering uses only in-scope occurrences before the expression and preserves server inserts',()=>{
  assert.equal(promoted('int net = available - amount; return ')[0],'net');
  const prefix='int zulu = 7; int alpha = 1; zulu++; return ';
  const edit={label:'zulu',kind:4,insertText:'zulu',range:{startColumn:5},keepServerEdit:true,sortText:'99'};
  const first=valueList(prefix,{suffix:'; alpha++;',server:[edit]})[0];
  assert.equal(first.label,'zulu');assert.equal(first.range,edit.range);assert.equal(edit.sortText,'99');
  assert.equal(promoted('int zulu = 7; int alpha = 1; { int zulu = 0; zulu++; } return ')[0],'alpha');
  assert.equal(promoted('int zulu = 7; int alpha = 1; /* zulu */ return ')[0],'alpha');
  assert.equal(promoted('int zulu = 7; int alpha = 1; zulu++; store.Save(')[0],'amount');
  assert.equal(promoted('int backupFileCount = 2; int alpha = 1; int file_count = ')[0],'backupFileCount');
  assert.equal(promoted('int profileCount = 2; int alpha = 1; int file_count = ')[0],'alpha');
  assert.deepEqual(promoted('string beta = "b"; string zulu = "z"; Path.Combine(zulu, '),['beta','label','zulu']);
  assert.deepEqual(promoted('string beta = "b"; string zulu = "z"; zulu.Replace("a", '),['beta','label','zulu']);
});

test('two prior calls can rank a repeated local first only for the same binding and receiver',()=>{
  const two='store.Save(available); store.Save(available); ';
  const first=valueList(two+'store.Save(')[0];
  assert.equal(first.label,'available');assert.match(first.detail,/前两次调用使用此变量/);
  for (const code of ['store.Save(available); ', 'store.Save(available); store.Save(amount); ',
    'Store other = store; other.Save(available); other.Save(available); ',
    '{ int available = 9; '+two+'}', '{ Store store = new Store("a",1); '+two+'}',
    '/* '+two+'*/ ',two+'store.Save(1); ']) {
    assert.equal(valueList(code+'store.Save(')[0].label,'amount',code);
  }
  assert.equal(valueList('store.Save(',{suffix:'); '+two})[0].label,'amount');
  assert.equal(valueList('store.Put("a",available); store.Put("b",available); store.Put("c", ')[0].label,'amount');
  assert.deepEqual(promoted('store.Put("a",available); store.Put("a",available); store.Put('),[]);
});

test('offline file APIs include real overloads and propagate directory enumeration element types',()=>{
  intel.clearWorkspaceIndex();
  const hints=body=>intel.provideSignatureHelp(monaco,...overloadModel(body)).value;
  const files=hints('Directory.GetFiles(text, "*.zan", true');
  assert.equal(files.signatures.length,3);assert.equal(files.activeParameter,2);
  assert.match(files.signatures[files.activeSignature].label,/string searchPattern, bool recursive/);
  const move=hints('File.Move(text, "copy", false');
  assert.equal(move.signatures.length,2);assert.match(move.signatures[move.activeSignature].label,/bool overwrite/);
  assert.ok(valueList('Directory.GetFileNames(label)[0].').some(item=>item.label==='Substring'));
  assert.equal(valueList('long stamp = FileInfo.')[0].detail.startsWith('匹配赋值 stamp'),true);
  assert.equal(valueList('Directory.ExistsOnDisk(')[0].detail,'匹配参数 path · string');
  assert.ok(!valueList('FileInfo metadata; metadata.').some(item=>item.label==='GetLength'));
  assert.ok(!valueList('FileInfo File; File.').some(item=>item.label==='ReadAllText'));
});
// Small, version-independent SDK fixture. The installed SDK is covered by editor.sdk.cjs.
function sdkFixture(t) {
  intel.clearWorkspaceIndex();
  t.after(()=>{intel.clearWorkspaceIndex();intel.createSdkIndex().publish()});
  const index=intel.createSdkIndex();
  index.add('D:/sdk/stdlib/IO/File.zan',`namespace System.IO;
public partial class File {
    // 读取 <paramref name="path"/> 的内容。
    public static byte[] Read(string path) { return null; }
    public static int Read(int fd) { return 0; }
    private static int Hidden() { return 0; }
    internal static extern int Open();
    public int Instance() { return 1; }
}
internal class Helper { public static void Leak() {} }`.replaceAll('\n','\r\n'));
  index.add('D:/sdk/stdlib/IO/File.More.zan','namespace System.IO; public partial class File { public static int Size(string path) { return 0; } }');
  index.add('D:/sdk/stdlib/Net/File.zan','namespace Net; public class File { public static bool Remote() { return true; } }');
  index.add('D:/sdk/stdlib/Types.zan',`namespace Types;
public class Parent<T> { public T Value; }
public class Child<T> : Parent<T> {
    public Child(int id) {}
    public Child(string name) {}
    public T Get() { return Value; }
}`);
  return index;
}
function sdkAt(body,imports='using System.IO;') {
  const input=`${imports}\nclass Program { void Run(int fd, string path) {\n    ${body};\n} }`;
  const [left,right]=input.split(/(?<!\|)\|(?!\|)/), source=left+right;
  const lineNumber=left.split('\n').length, column=left.split('\n').at(-1).length+1;
  const word=right.match(/^\w*/)[0];
  return [{getValue:()=>source,getVersionId:()=>1,getLineContent:n=>source.split('\n')[n-1],
    getWordAtPosition:()=>({word,startColumn:column,endColumn:column+word.length}),
    getWordUntilPosition:()=>({startColumn:column,endColumn:column})},{lineNumber,column}];
}
test('SDK snapshot is atomic, public-only, separate from project data and survives project changes',t=>{
  const index=sdkFixture(t);
  const cursor=sdkAt('File.|');
  const labels=()=>intel.provideCompletions(monaco,...cursor,[{label:'Hidden'},{label:'Remote'}]).suggestions.map(s=>s.label);
  assert.ok(labels().includes('ReadAllText'));
  assert.equal(index.publish().types,4);
  assert.deepEqual(labels().sort(),['Read','Size']);
  assert.deepEqual(intel.searchSymbols('Read'),[]);
  assert.deepEqual(window.ZanRelations.projectCalls().paths,[]);
  assert.ok(intel.sdkFile('d:\\sdk\\stdlib\\IO\\File.zan').source.includes('public partial'));
  intel.clearWorkspaceIndex();
  assert.deepEqual(labels().sort(),['Read','Size']);
  assert.match(intel.definitionAt(...sdkAt('File.|Size(path)'))[0].path,/File.More.zan$/);
  assert.deepEqual(intel.definitionAt(...sdkAt('File.|Hidden()')),[]);
  assert.deepEqual(intel.definitionAt(...sdkAt('|Helper')),[]);
  assert.ok(intel.provideCompletions(monaco,...sdkAt('|'),[]).suggestions.some(s=>s.label==='File' && s.detail.includes('System.IO.File')));
});
test('SDK namespaces and project shadowing never merge unrelated File declarations',t=>{
  sdkFixture(t).publish();
  const labels=imports=>intel.provideCompletions(monaco,...sdkAt('File.|',imports),[]).suggestions.map(s=>s.label);
  assert.deepEqual(labels(''),[]);
  assert.deepEqual(labels('using Net;'),['Remote']);
  assert.deepEqual(labels('using Net;\nusing System.IO;'),[]);
  assert.deepEqual(intel.definitionAt(...sdkAt('|File.Read(path)','using Net;\nusing System.IO;')),[]);
  intel.indexWorkspaceFile('Unrelated.zan','namespace Others; public class File { public static int Wrong() { return 1; } }');
  assert.deepEqual(labels('using System.IO;').sort(),['Read','Size']);
  intel.indexWorkspaceFile('Local.zan','namespace App; public class File { public static int Local() { return 1; } }');
  const header='using System.IO;\nnamespace App;';
  assert.deepEqual(labels(header),['Local']);
  assert.equal(intel.definitionAt(...sdkAt('File.|Local()',header))[0].path,'Local.zan');
  assert.deepEqual(intel.definitionAt(...sdkAt('File.|Read(path)',header)),[]);
});
test('SDK F12 and hover agree on multiline overloads and preserve ambiguity for unknown types',t=>{
  sdkFixture(t).publish();
  const point=sdkAt('File.|Read /* comment */ (\n        path\n    )');
  assert.deepEqual(intel.definitionAt(...point).map(d=>[d.line,d.column]),[[4,26]]);
  const hover=intel.provideHover(monaco,...point);
  assert.match(hover.contents[0].value,/byte\[\] File.Read\(string path\)/);
  assert.equal(hover.contents[1].value,'读取 path 的内容。');
  assert.equal(hover.contents[1].isTrusted,false);
  assert.equal(intel.definitionAt(...sdkAt('File.|Read(\n fd)'))[0].line,5);
  assert.equal(intel.definitionAt(...sdkAt('File.|Read(unknown)')).length,2);
  assert.equal(intel.definitionAt(...sdkAt('|File.Read(path)'))[0].line,2);
  const sig=intel.provideSignatureHelp(monaco,...sdkAt('File.Read(\n fd|)')).value;
  assert.equal(sig.signatures[sig.activeSignature].label,'int File.Read(int fd)');
});
test('SDK generic factory results, inherited fields and constructors retain their declarations',t=>{
  sdkFixture(t).publish();
  const point=body=>sdkAt(body,'using Types;');
  assert.equal(intel.definitionAt(...point('new |Child<string>(path)'))[0].line,5);
  assert.equal(intel.definitionAt(...point('new Child<string>(fd).|Value'))[0].line,2);
  assert.match(intel.provideHover(monaco,...point('new Child<string>(fd).|Get()')).contents[0].value,/string Child<string>.Get/);
  assert.ok(intel.provideCompletions(monaco,...point('new Child<string>(path).Get().|'),[]).suggestions.some(s=>s.label==='Length'));
});
test('SDK conditional branches follow the desktop platform without shifting F12 offsets',t=>{
  t.after(()=>intel.createSdkIndex().publish());
  const source=`#if WINDOWS
namespace Native;
public class Driver {
#if ARCH_ARM64
    public static void Arm() {}
#elif WINDOWS && ARCH_X86_64
    public static void Desktop() {}
#else
    public static void Other() {}
#endif
}
#else
public class PosixDriver {}
#endif`.replaceAll('\n','\r\n');
  const sdk=intel.createSdkIndex('windows-x64');
  sdk.add('/sdk/platform.zan',source);
  assert.equal(sdk.publish().types,1);
  assert.equal(intel.sdkFile('/sdk/platform.zan').source,source);
  assert.deepEqual(intel.provideCompletions(monaco,...sdkAt('Driver.|','using Native;'),[]).suggestions.map(s=>s.label),['Desktop']);
  assert.equal(intel.definitionAt(...sdkAt('Driver.|Desktop()','using Native;'))[0].line,7);
  assert.deepEqual(intel.definitionAt(...sdkAt('|Driver','')),[]);
});

test('package discovery follows namespace boundaries and ignores comments and string literals',t=>{
  intel.clearWorkspaceIndex();
  t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('App.zan',`using Zan.Gui.Markup.Forms;
    namespace Local.App;
    // using Zan.Json;
    class App { string s = "using Zan.Net;"; }`);
  const names=new Set(['Zan.Gui','Zan.Gu','Zan.Gui.Markup','Zan.Json','Zan.Net','Local.App']);
  assert.deepEqual([...window.ZanPackages.requestedPackages(names,intel.workspaceImports())].sort(),['Local.App','Zan.Gui','Zan.Gui.Markup']);
});

function packageFixture(t) {
  sdkFixture(t).publish();
  t.after(()=>intel.setPackageIndexes([],[]));
  return (name,body)=>{
    const lib=intel.createSdkIndex('windows-x64',name);
    lib.add('D:/packages/'+name+'/src/Store.zan','namespace Shared; public partial class Store { '+body+' }');
    return lib.snapshot();
  };
}
test('same namespace and partial type in two packages stays ambiguous, local types shadow libraries',t=>{
  const library=packageFixture(t);
  const a=library('A','public static void One() {}'),b=library('B','public static void Two() {}');
  const cursor=sdkAt('Store.|One()','using Shared;');
  const labels=()=>intel.provideCompletions(monaco,...cursor,[]).suggestions.map(s=>s.label);
  intel.setPackageIndexes(['A','B'],[a,b]);
  assert.deepEqual(labels(),[]);
  assert.deepEqual(intel.definitionAt(...cursor),[]);
  intel.setPackageIndexes(['A','B'],[a]);
  assert.deepEqual(labels(),['One']);
  intel.indexWorkspaceFile('Local.zan','namespace Shared; public class Store { public static void Local() {} }');
  assert.deepEqual(labels(),['Local']);
  assert.deepEqual(intel.definitionAt(...cursor),[]);
});
test('package argument ranking retains true signatures and prefers exact types over lossless widening',t=>{
  const store=packageFixture(t)('A',`public static void Put(string key, long v) {}
    public static void At(int i) {}`);
  intel.setPackageIndexes(['A'],[store]);
  const ranked=body=>intel.provideCompletions(monaco,...sdkAt(body,'using Shared;'),[]).suggestions
    .filter(x=>x.detail?.startsWith('匹配')).sort((a,b)=>a.sortText<b.sortText?-1:1);
  const args=ranked('int id=3; int other=4; Store.Put("id", |)');
  assert.equal(args[0].label,'id');
  assert.match(args[0].detail,/参数 v · int · 可扩宽为 long/);
  assert.equal(ranked('long count=4; int id=3; Store.Put("id", |)')[0].label,'count');
  const ordered=ranked('long value=4; int i=1; int row=3; Store.At(|)');
  assert.equal(ordered[0].label,'row');
  assert.ok(!ordered.some(s=>s.label==='value'));
});

test('dropping and re-adding a package invalidates its in-flight pages, including after project changes',async t=>{
  packageFixture(t);
  const queue=[],installed=[];
  const root='D:/app',file='D:/app/packages/A/Store.zan';
  const page=method=>({ok:true,rootPath:root,total:1,next:1,files:[{path:file,source:`namespace A; public class Store { public void ${method}() {} }`}]});
  const rpc=(_,params)=>params.package ? new Promise(resolve=>queue.push(resolve)) : {ok:true,rootPath:root,packages:['A']};
  const watch=()=>window.ZanPackages.watch(rpc,intel,root,({loaded})=>{if (loaded.size) installed.push(intel.sdkFile(file)?.source)});
  const first=watch();t.after(()=>first.dispose());
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const edit=async value=>{
    intel.indexWorkspaceFile('App.zan',value);first.changed();
    await new Promise(resolve=>setTimeout(resolve,120));
  };
  intel.indexWorkspaceFile('App.zan','using A;');
  await first.start();
  await edit('');await edit('using A;');
  queue.shift()(page('Stale'));await tick();
  assert.deepEqual(installed,[]);
  queue.shift()(page('Fresh'));await tick();
  assert.equal(installed.length,1);assert.match(installed[0],/Fresh/);
  await edit('');assert.equal(intel.sdkFile(file),undefined);
  await edit('using A;');first.dispose();
  const second=watch();t.after(()=>second.dispose());await second.start();
  queue.pop()(page('NewProject'));await tick();queue.pop()(page('OldProject'));await tick();
  assert.equal(installed.length,2);assert.match(intel.sdkFile(file).source,/NewProject/);
  assert.ok(intel.sdkFile('D:/sdk/stdlib/IO/File.zan'));
});
test('an incomplete package or a response from a different root never publishes partial symbols',async t=>{
  packageFixture(t);
  intel.indexWorkspaceFile('App.zan','using A;');
  for (const badRoot of [false,true]) {
    const reports=[];
    const rootPath='D:/app',file='D:/app/packages/A/Store.zan';
    const rpc=(_,params)=>!params.package ? {ok:true,rootPath,packages:['A']} : {
      ok:true,rootPath:badRoot?'D:/else':rootPath,total:2,next:params.offset+1,
      files:params.offset ? [] : [{path:file,source:'namespace A; public class Store {}'}]};
    const watcher=window.ZanPackages.watch(rpc,intel,rootPath,({loaded,failures})=>reports.push([loaded.size,failures.size]));
    await watcher.start();await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(reports.at(-1),[0,1]);assert.equal(intel.sdkFile(file),undefined);
    watcher.dispose();
  }
});

test('project maps split verified library calls from project edges and unresolved candidates without exporting SDK paths',t=>{
  const make=packageFixture(t),r=window.ZanRelations,map=window.ZanProjectMap,api=window.ZanArchitecture;
  const pkg=make('Local.Store',`public static Store Create() {return null;}
    public void Save(int id) {} public void Save(string path) {}
    public void Count(long value) {} private void Secret() {}`);
  const code=`using Shared;
using System.IO;
class App {
  void Local() {}
  void Run(string path) {
    Local(); File.Read(path);
    var db = Store.Create();
    db.Save(1); db.Save(path); db.Save(2); db.Count(3);
    Store.Create().Save(4);
    db.Save(unknown); db.Save(true); db.Secret(); Store.Save(9); db.Create(); Missing();
  }
}`;
  intel.indexWorkspaceFile('src/App.zan',code);
  const before=r.projectCalls();
  assert.equal(before.external.length,1);
  intel.setPackageIndexes(['Local.Store'],[pkg]);
  const snapshot=r.projectCalls();
  assert.equal(snapshot.external.length,8);
  assert.equal(snapshot.methods[0],before.methods[0]);
  assert.equal(snapshot.candidates,15);
  const groups=map.libraryGroups(snapshot.external);
  assert.equal(groups[0].label,'Local.Store · Store.Save(int)');
  assert.equal(groups[0].sites.length,3);
  for (const level of ['file','method']) for (const cross of [true,false]) {
    const model=map.build(snapshot,level,cross);
    assert.equal(model.external,8);assert.equal(model.unresolved,6);
    assert.equal(model.internal+model.count,1);
    assert.ok(model.nodes.every(n=>n.path==='src/App.zan'));
    const found=map.searchNodes(model.nodes,'store.save');
    assert.equal(found.matches.length,1);assert.equal(found.total,4);assert.ok(found.onlyLibrary);
  }
  const summary=api.summarize({query:'App.Run'}),index=api.queryIndex();
  assert.match(summary,/另有 8 处库调用/);assert.match(summary,/Store.Save\(int\) ×3，调用于 src\/App.zan:8:8/);
  assert.equal(index.architectureExternal,8);assert.equal(index.architectureUnresolved,6);
  assert.doesNotMatch(summary+JSON.stringify(index),/D:\/|Secret|db.Save/);
  intel.setPackageIndexes([],[]);
  assert.equal(r.projectCalls().external.length,1);
  intel.indexWorkspaceFile('src/App.zan',code.replace('using System.IO;',''));
  assert.deepEqual(r.projectCalls().external,[]);
});
test('library binding rejects ambiguous types, local shadowing, missing imports and static/instance confusion',t=>{
  const make=packageFixture(t),r=window.ZanRelations;
  const a=make('A','public static void Start() {} public void Run() {}');
  const b=make('B','public static void Start() {}');
  const edit=source=>{intel.indexWorkspaceFile('App.zan',source);return r.projectCalls().external};
  const code='using Shared; class App { void Main(Store db) { Store.Start(); db.Run(); db.Start(); Store.Run(); } }';
  intel.setPackageIndexes(['A','B'],[a,b]);assert.deepEqual(edit(code),[]);
  intel.setPackageIndexes(['A'],[a]);assert.equal(edit(code).length,2);
  assert.deepEqual(edit(code.replace('using Shared;','')),[]);
  assert.deepEqual(edit('using Shared; class App { void Run(int Store) { Store.Start(); } }'),[]);
  assert.deepEqual(edit('using Shared; class App { int Store; void Run() { Store.Start(); } }'),[]);
  assert.deepEqual(edit(code+' class Store { public static void Start() {} }'),[]);
});
test('library constructors and partial generic declarations keep physical source locations',t=>{
  packageFixture(t);
  const lib=intel.createSdkIndex('windows-x64','Containers');
  lib.add('/lib/Box.zan','namespace Containers; public partial class Box<T> { public Box(T value) {} }');
  lib.add('/lib/Box.More.zan','namespace Containers; public partial class Box<T> {\n public void Write(T value) {} }');
  intel.setPackageIndexes(['Containers'],[lib.snapshot()]);
  intel.indexWorkspaceFile('A.zan','using Containers; class A { void Run() { var x=new Box<int>(1); x.Write(3); x.Write("bad"); } }');
  const calls=window.ZanRelations.projectCalls().external;
  assert.deepEqual(calls.map(({callee:m})=>[m.path,m.line,m.signature]),[['/lib/Box.zan',1,'(int)'],['/lib/Box.More.zan',2,'(int)']]);
});

test('library reference groups track cross-file edits and stay separate for overloads',t=>{
  const make=packageFixture(t),r=window.ZanRelations;
  const pkg=make('A','public static void Put(int id) {} public static void Put(string text) {}');
  intel.setPackageIndexes(['A'],[pkg]);
  const edit=(file,value)=>intel.indexWorkspaceFile(file,`using Shared;\nclass Caller${file[0]} { void Write() {\n    Store.Put(${value});\n} }`);
  const at=path=>r.libraryAt({path,line:3,column:12});
  edit('A.zan','1');edit('B.zan','2');edit('C.zan','"other"');
  assert.equal(at('A.zan'),at('B.zan'));
  assert.equal(at('A.zan').incoming.length,2);
  assert.equal(at('C.zan').incoming.length,1);
  assert.equal(at('C.zan').symbol.signature,'(string)');
  edit('B.zan','"new"');
  assert.equal(at('B.zan'),at('C.zan'));assert.equal(at('A.zan').incoming.length,1);
  edit('C.zan','unknown');assert.equal(at('C.zan'),null);
  intel.removeWorkspaceFile('B.zan');assert.equal(at('B.zan'),null);
  intel.setPackageIndexes([],[]);assert.equal(at('A.zan'),null);
});
test('a library result cannot chain into an unrelated type with the same short name',t=>{
  packageFixture(t);
  const lib=intel.createSdkIndex('windows-x64','A');
  lib.add('/lib/Root.zan','using Original;\nnamespace Entry; public class Root { public static Item Make() {return null;} }');
  for (const ns of ['Original','Other']) lib.add('/lib/'+ns+'.zan',`namespace ${ns}; public class Item { public void Save() {} }`);
  intel.setPackageIndexes(['A'],[lib.snapshot()]);
  const calls=ns=>{
    intel.indexWorkspaceFile('A.zan',`using Entry;\nusing ${ns};\nclass A { void Run() { Root.Make().Save(); } }`);
    return window.ZanRelations.projectCalls().external.map(c=>c.callee.path);
  };
  assert.deepEqual(calls('Other'),['/lib/Root.zan']);
  assert.deepEqual(calls('Original'),['/lib/Root.zan','/lib/Original.zan']);
});

test('compiler signatures supply static and instance completions, literal chains, generic hints and F12 offline',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const cursor=body=>sdkAt(body,'');
  const labels=body=>intel.provideCompletions(monaco,...cursor(body),[]).suggestions.map(s=>s.label);
  assert.ok(labels('"hello".TrimStart().|').includes('PadRight'));
  assert.ok(labels('var words="a,b".Split(\',\'); words.|').includes('AddRange'));
  assert.ok(!labels('List<string> xs; xs.|').includes('Join'));
  for (const name of ['String','string']) {
    assert.ok(labels(name+'.|').includes('Join'));assert.ok(!labels(name+'.|').includes('Trim'));
  }
  assert.ok(!labels('path.|').includes('Join'));
  const input='var d=new Dictionary<string,int>(); d.';
  const sig=intel.provideSignatureHelp(monaco,...cursor(input+'TryGetValue(path, |)')).value;
  assert.equal(sig.activeParameter,1);
  assert.equal(sig.signatures[0].label,'bool Dictionary<string, int>.TryGetValue(string key, out int value)');
  const point=cursor('path.|IndexOf(\'a\', 2)');
  assert.match(intel.provideHover(monaco,...point).contents[0].value,/IndexOf\(char value, int startIndex\)/);
  const [target]=intel.definitionAt(...point);
  const file=intel.sdkFile(target.path);
  assert.ok(file.builtin);assert.match(file.source.split('\n')[target.line-1].slice(target.column-1),/^IndexOf\(char value, int startIndex\);/);
  assert.equal(intel.definitionAt(...cursor('new |List<int>(4)'))[0].sig,'(int capacity)');
});
test('compiler calls group only matching owners, argument types and overloads across edits and files',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  const code=`class App { void Run(string path, List<int> ids, List<string> names, Dictionary<string,int> scores) {
    ids.Clear(); names.Clear(); ids.Add(2); names.Add(path); names.Add(false); names.Add(missing);
    path.Contains("x"); path.Contains('x'); path.TrimStart().Contains("x"); "x".Contains('a');
    var parts=path.Split(','); parts.Add(path); parts[0].Trim(); path.Split(',')[0].Trim();
    int n=0; scores.TryGetValue(path,out n); scores.TryGetValue(path,n); scores.Keys.Add(path);
    string.Trim(); path.IsNullOrEmpty(path); string.IsNullOrEmpty(path); List<string>.Add(path);
} }`;
  intel.indexWorkspaceFile('A.zan',code);
  intel.indexWorkspaceFile('B.zan','class Other { void Run(List<string> names) { names.Clear(); names.Add("Zan"); } }');
  const snapshot=r.projectCalls(),map=window.ZanProjectMap;
  const groups=map.libraryGroups(snapshot.external);
  const count=(owner,name,sig)=>groups.find(g=>g.callee.owner===owner && g.callee.name===name && g.callee.signature===sig)?.sites.length;
  assert.equal(count('List<string>','Clear','()'),2);assert.equal(count('List<int>','Clear','()'),1);
  assert.equal(count('List<string>','Add','(string)'),4);assert.equal(count('List<int>','Add','(int)'),1);
  assert.equal(count('string','Contains','(string)'),2);assert.equal(count('string','Contains','(char)'),2);
  assert.equal(count('string','Trim','()'),2);assert.equal(count('string','IsNullOrEmpty','(string)'),1);
  assert.equal(count('Dictionary<string, int>','TryGetValue','(string, out int)'),1);
  const model=map.build(snapshot,'file');
  assert.equal(model.unresolved,6);assert.equal(model.edges.length,0);
  assert.equal(map.searchNodes(model.nodes,'list<string>.add').total,4);
  assert.equal(snapshot.builtinCount,snapshot.external.length);
  const index=window.ZanArchitecture.queryIndex();
  assert.equal(index.architectureBuiltins,snapshot.builtinCount);assert.equal(index.architectureExternal,0);
  assert.doesNotMatch(window.ZanArchitecture.summarize({query:'App.Run'})+JSON.stringify(index),/zan-builtin:|BuiltinPrelude/);
  const site=snapshot.external.find(e=>e.callee.owner==='List<string>' && e.callee.name==='Clear').site;
  assert.equal(r.libraryAt(site).incoming.length,2);
  intel.indexWorkspaceFile('B.zan','class Other {}');assert.equal(r.libraryAt(site).incoming.length,1);
  intel.indexWorkspaceFile('A.zan','class App {}');assert.equal(r.libraryAt(site),null);
});
test('project and visible SDK declarations take precedence over builtin names',t=>{
  intel.clearWorkspaceIndex();t.after(()=>{intel.clearWorkspaceIndex();intel.createSdkIndex().publish()});
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('App.zan','class App { void Test(List<int> xs) { xs.Clear(); xs.Add(1); } }');
  const sdk=intel.createSdkIndex();sdk.add('/sdk/List.zan','public class List<T> { public void Clear() {} }');sdk.publish();
  assert.deepEqual(r.projectCalls().external.map(c=>c.callee.path),['/sdk/List.zan']);
  intel.indexWorkspaceFile('List.zan','class List<T> { public void Add(T value) {} }');
  assert.deepEqual(r.projectCalls().external,[]);
  assert.equal(r.projectCalls().methods.find(m=>m.symbol.name==='Test').outgoing[0].callee.name,'Add');
});
test('unbound and conflicting generic arguments cannot merge builtin reference counts',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('First.zan','namespace A; public class Row {}');
  intel.indexWorkspaceFile('Second.zan','namespace B; public class Row {}');
  intel.indexWorkspaceFile('Client.zan',`using A;
    class Client<T> { void Test(List<Row> rows, List<T> unknown, List<Missing> missing, List<List<int>> numbers) {
      rows.Clear(); unknown.Clear(); missing.Clear(); numbers.Clear();
    } }`);
  assert.deepEqual(window.ZanRelations.projectCalls().external.map(c=>c.callee.owner),['List<List<int>>']);
  assert.deepEqual(intel.provideCompletions(monaco,...sdkAt('path.Trim(123).|'),[]).suggestions,[]);
});

test('arithmetic and concatenation choose identical signatures for hover, help, definition and live chains',t=>{
  sdkFixture(t).publish();
  const builder='var log=new StringBuilder(32); long offset=3; ';
  const choices=[['fd+1','int v'],['offset+(fd*2)','long v'],['path.Length-fd','int v'],['path+"/"+fd','string s'],
    ['path.Trim().Length-1','int v'],['(path+"!").Substring(fd+1)','string s'],['fd+2*3+" files"','string s']];
  for(const [value,param] of choices) {
    const point=sdkAt(`${builder}log.|Append(${value})`);
    const defs=intel.definitionAt(...point);assert.equal(defs.length,1,value);
    assert.equal(defs[0].signature,`(${param})`,value);
    assert.ok(intel.provideHover(monaco,...point).contents[0].value.includes(`Append(${param})`),value);
    const hint=intel.provideSignatureHelp(monaco,...sdkAt(`${builder}log.Append(${value}|)`)).value;
    assert.equal(hint.signatures[hint.activeSignature].label,`StringBuilder StringBuilder.Append(${param})`,value);
  }
  assert.equal(intel.definitionAt(...sdkAt('File.|Read(path+"/file")'))[0].line,4);
  assert.equal(intel.definitionAt(...sdkAt('File.|Read(fd*2 + 1)'))[0].line,5);
  const labels=body=>intel.provideCompletions(monaco,...sdkAt(body),[]).suggestions.map(s=>s.label);
  assert.ok(labels('var name=path+"/"+fd; name.|').includes('Substring'));
  assert.ok(labels('(path + "/").TrimStart().|').includes('Split'));
  assert.ok(labels(`${builder}log.Append(fd+1).Append(path+fd).ToString().|`).includes('Trim'));
  assert.equal(intel.provideSignatureHelp(monaco,...sdkAt('(path + "/").Substring(fd + 1, |)')).value.activeParameter,1);
  for (const expr of ['"/" + unknown','"a" - path','"a" == path','fd+','path+new Program()','fd + true','fd < path.Length','factory()(path)','items[0](fd)']) {
    const comparison=['"a" == path','fd < path.Length'].includes(expr);
    assert.deepEqual(labels(`var bad=${expr}; bad.|`),comparison?['ToString']:[],expr);
    assert.equal(intel.definitionAt(...sdkAt(`File.|Read(${expr})`)).length,2,expr);
  }
});

test('expression binding follows nested calls, grouped receivers, var, arrays and chains without counting invalid operands',t=>{
  sdkFixture(t).publish();
  const r=window.ZanRelations;
  const code=`using System.IO;
class App { void Run(string path, int fd, long offset, string[] parts, List<string> names) {
    var log = new StringBuilder(16);
    log.Append(path + "/" + fd).Append(fd + 1).Append(offset + fd);
    log.Append(path.Length - 2 * fd); log.Append(names.Count + 1); log.Append(parts.Length - 1);
    var sub = (path + "!").Substring(fd + 1, path.Length - fd - 1).Trim();
    names.Add(sub + path); log.Append(sub.Length + fd); File.Read(sub + "/index");
    File.Read(fd % 3 + 1); File.Read(-fd); File.Read((fd + 1) * 2);
    File.Read(path.Substring(1).Length - 1); File.Read(parts[0] + names[0]);
    File.Read(fd + missing); File.Read(path + new App()); File.Read(fd + true); File.Read(path - "x");
    File.Read(fd < parts[0]); File.Read((fd > 1) + 3); File.Read(1 + ); File.Read("x" + unknown());
    File.Read(factory()(path)); File.Read(parts[0](fd)); factory()(path).Trim();
} }`;
  intel.indexWorkspaceFile('Calc.zan',code);
  const sites=()=>r.projectCalls().external.filter(e=>e.site.path==='Calc.zan');
  const calls=sites(), matching=(name,sig)=>calls.filter(e=>e.callee.name===name && e.callee.signature===sig);
  assert.equal(matching('Append','(string)').length,1);
  assert.equal(matching('Append','(long)').length,1);
  assert.equal(matching('Append','(int)').length,5);
  assert.equal(matching('Substring','(int, int)').length,1);
  assert.equal(matching('Trim','()').length,1);
  assert.equal(matching('Add','(string)').length,1);
  assert.equal(matching('Read','(string)').length,2);
  assert.equal(matching('Read','(int)').length,4);
  assert.ok(!calls.some(e=>e.site.line>=10));
  const read=matching('Read','(string)')[0].site;
  assert.equal(r.libraryAt(read).incoming.length,2);
  intel.indexWorkspaceFile('Calc.zan',code.replace('sub + "/index"','fd + 3'));
  assert.equal(r.libraryAt(read).symbol.signature,'(int)');assert.equal(r.libraryAt(read).incoming.length,5);
  intel.indexWorkspaceFile('Calc.zan',code.replace('sub + "/index"','fd + unknown'));
  assert.equal(r.libraryAt(read),null);
});

test('project overloads respect grouped arithmetic, concatenation and precedence across files',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('Sink.zan','class Sink { public void Send(int n) {} public void Send(string s) {} public void Send(long n) {} }');
  const code=`class Client { void Run(Sink sink, int n, long offset, string path) {
    sink.Send((n + 2) * 3); sink.Send(path + n); sink.Send(n + offset); sink.Send(n + missing);
    sink.Send("/" + path.Length * 2); sink.Send(("/" + path.Length) * 2);
} }`;
  intel.indexWorkspaceFile('Caller.zan',code);
  const r=window.ZanRelations;
  const edges=r.projectCalls().methods.find(m=>m.symbol.name==='Run').outgoing;
  assert.deepEqual(edges.map(c=>c.callee.signature),['(int)','(string)','(long)','(string)']);
  for(const edge of edges) assert.equal(r.at(edge.site).symbol,edge.callee);
});


test('conditional, comparison and logical expressions agree across live F12, hover, hints and value ranking',t=>{
  sdkFixture(t).publish();
  const prefix='var log=new StringBuilder(); bool ok=true; long total=20; ';
  const examples=[['path != null && path.Length > fd * 2','bool v'],['!ok || fd + 1 <= total && path == ""','bool v'],
    ['ok ? path : "empty"','string s'],['fd < 2 ? total : fd + 1','long v'],
    ['ok ? fd > 1 ? 2 : 3 : fd % 2','int v'],['!ok ? "" : fd >= 1 ? path : "/" + fd','string s'],
    ['(path != null ? path : "").Trim().Length','int v'],['null == path ? "" : path.Trim()','string s']];
  for (const [expr,param] of examples) {
    const point=sdkAt(`${prefix}log.|Append(${expr})`);
    assert.deepEqual(intel.definitionAt(...point).map(d=>d.signature),[`(${param})`],expr);
    assert.ok(intel.provideHover(monaco,...point).contents[0].value.includes(`Append(${param})`),expr);
    const hint=intel.provideSignatureHelp(monaco,...sdkAt(`${prefix}log.Append(${expr}|)`)).value;
    assert.equal(hint.signatures[hint.activeSignature].label,`StringBuilder StringBuilder.Append(${param})`,expr);
  }
  const labels=body=>intel.provideCompletions(monaco,...sdkAt(body),[]).suggestions.map(s=>s.label);
  assert.ok(labels('var file=fd>=0 ? path : ""; file.|').includes('Substring'));
  assert.ok(labels('(path!=null && fd>=0 ? path : "").|').includes('Trim'));
  assert.deepEqual(promoted('store.Put(ready ? amount : 0, '),['label']);
  assert.equal(promoted('store.Put(amount > 0 ? label : "", ')[0],'amount');
  for (const expr of ['ready ? amount : label','label ? label : ""','ready ? label :','unknown ? label : label'])
    assert.deepEqual(promoted(`store.Put(${expr}, `),[],expr);
});

test('graph counts only well-typed conditions and refreshes nested branches after a live edit',t=>{
  sdkFixture(t).publish();
  const r=window.ZanRelations;
  const code=`class Program { void Run(int n, long offset, bool active, string path) {
    var log = new StringBuilder();
    log.Append(n + 1 < offset && active || path == ""); log.Append(!active);
    log.Append(path != null ? path : "missing"); log.Append(active ? n : offset);
    var label = active ? (n == 1 ? path : "default") : path.Trim(); log.Append(label);
    log.Append((path != null ? path : "").Length);
    log.Append(n ? path : path); log.Append(active ? n : path); log.Append(unknown ? path : path);
    log.Append(active ? n : ); log.Append(n != null); log.Append(!path); log.Append(active || n);
    log.Append(path < n); log.Append(path == n); log.Append(n >= ); log.Append(n + unknown);
    log.Append(n = = 0); log.Append(n > /*gap*/ = 0); log.Append(active & & active);
    log.Append(active ? path : path : path); log.Append(active ? path); log.Append(n < 0 < 2);
    log.Append((n ! = 0 ? path : "").Trim());
} }`;
  const calls=source=>{
    intel.indexWorkspaceFile('Branch.zan',source);
    return r.projectCalls().external.filter(e=>e.callee.name==='Append').map(e=>e.callee.signature);
  };
  const expected=['(bool)','(bool)','(string)','(long)','(string)','(int)'];
  assert.deepEqual(calls(code),expected);
  assert.deepEqual(calls(code.replace('active ? n : offset','active ? n : 2')),expected.with(3,'(int)'));
  assert.deepEqual(calls(code.replace('path.Trim()','missing')),expected.filter((_,i)=>i!==4));
});

test('SDK fields in catch variables follow public instance declarations, inheritance, scope and SDK replacement',t=>{
  const index=sdkFixture(t);
  const declare=type=>`namespace System; public class Exception { public ${type} Message; public Exception InnerException; private string Hidden; public static string Shared; }
public class SpecialException : Exception { }`;
  index.add('D:/sdk/Exception.zan',declare('string')); index.publish();
  const r=window.ZanRelations;
  const code=`using System; class Reporter { void Run() {
    var log = new StringBuilder();
    try {} catch (SpecialException ex) {
      log.Append(ex.Message); log.Append(ex.InnerException.Message); log.Append(ex.Message + "!");
      log.Append(ex.Hidden); log.Append(ex.Shared); log.Append(ex.Missing);
    }
    log.Append(ex.Message);
} }`;
  const calls=()=>r.projectCalls().external.filter(e=>e.callee.name==='Append').map(e=>e.callee.signature);
  intel.indexWorkspaceFile('Reporter.zan',code);
  assert.deepEqual(calls(),['(string)','(string)','(string)']);
  const point=sdkAt('var log=new StringBuilder(); try {} catch (Exception ex) { log.|Append(ex.Message); }','using System;');
  assert.deepEqual(intel.definitionAt(...point).map(d=>d.signature),['(string s)']);
  const next=intel.createSdkIndex(); next.add('D:/sdk/Exception.zan',declare('int')); next.publish();
  assert.deepEqual(calls(),['(int)','(int)','(string)']);
  intel.indexWorkspaceFile('Shadow.zan','class SpecialException { private string Message; }');
  assert.deepEqual(calls(),[]);
});


test('project overloads follow branch types and boolean conditions without cross-linking incompatible expressions',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('Writer.zan','class Writer { public void Show(int n) {} public void Show(bool flag) {} public void Show(string s) {} }');
  intel.indexWorkspaceFile('View.zan',`class View { void Render(Writer w, int n, string title) {
    w.Show(w != null && n > 0); w.Show(n > 0 ? title : ""); w.Show(title == null ? 0 : title.Length);
    w.Show(title ? n : 0); w.Show(n > 0 ? 1 : title); w.Show(n == null); w.Show(missing && n > 0);
  } }`);
  const r=window.ZanRelations, calls=r.projectCalls().methods.find(m=>m.symbol.name==='Render').outgoing;
  assert.deepEqual(calls.map(c=>c.callee.signature),['(bool)','(string)','(int)']);
  for (const edge of calls) assert.equal(r.at(edge.site).symbol,edge.callee);
});


function threadSdk(t) {
  const index=sdkFixture(t);
  index.add('D:/sdk/ThreadStart.zan','namespace System.Threading; public delegate void ThreadStart();');
  index.add('D:/sdk/Thread.zan',`namespace System.Threading; public class Thread {
    public static bool Start(ThreadStart body) { return true; }
  }`);
  index.publish();
}

test('delegate arguments use method groups, preserve overload identity and never imply execution',t=>{
  threadSdk(t);
  const r=window.ZanRelations;
  const code=`using System.Threading;
class App {
  static void Run() {}
  static void Run(int n) {}
  static int Get() {return 1;}
  void Instance() {}
  static async void Later() {}
  static void Start() {
    Thread.Start(Run); Thread.Start(App.Run);
    Thread.Start(Get); Thread.Start(Instance); Thread.Start(Later); Thread.Start(Missing);
    Thread.Start(() => {});
    { int Run = 1; Thread.Start(Run); }
  }
  void More() { Thread.Start(this.Instance); }
}`;
  intel.indexWorkspaceFile('App.zan',code);
  const at=(line,column)=>r.at({path:'App.zan',line,column});
  const run=at(3,15), start=at(8,15), old=r.projectCalls();
  assert.equal(old.external.length,4);
  assert.deepEqual(old.external.filter(c=>!c.bindings.length).map(c=>c.site.line),[11]);
  assert.equal(run.callbackRefs.length,2);assert.equal(run.incoming.length,0);
  assert.equal(start.callbacks.length,2);assert.equal(start.outgoing.length,0);
  assert.equal(at(4,15).callbackRefs.length,0);
  assert.equal(at(9,18).symbol,run.symbol);assert.equal(at(9,41).symbol,run.symbol);
  assert.equal(r.libraryAt({path:'App.zan',line:9,column:12}).incoming.length,4);
  assert.equal(r.list('App.zan').find(m=>m.symbol===run.symbol).callbackRefs.length,2);
  assert.equal(r.impact(run.symbol).length,0);
  const map=window.ZanProjectMap.build(old,'method');
  assert.equal(map.methods.get(run.symbol).callbacks.length,2);assert.equal(map.edges.length,0);
  const ai=window.ZanArchitecture;
  assert.match(ai.summarize({query:'App.Run()'}),/委托实参 · Thread.Start\(ThreadStart\).*App.Start/);
  const row=ai.queryIndex().architectureIndex.find(x=>x.symbol==='App.Run()');
  assert.equal(row.callbacks.length,12); assert.equal(row.callbacks[0],-1);assert.ok(!row.callers);
  intel.createSdkIndex().publish();
  assert.equal(at(9,18),null);assert.equal(at(3,15).callbackRefs.length,0);
  assert.equal(run.callbackRefs.length,2);
  assert.equal(r.projectCalls().methods[0],old.methods[0]);
});

test('method arguments in SDK and project calls insert only a matching name, even with a server call snippet',t=>{
  threadSdk(t);
  const options={suffix:');',extra:'static void Run() {} static void Run(int n) {} static int WrongRet() {return 1;} void Local() {}',
    server:[{kind:0,label:'Run',insertText:'Run()'}]};
  const list=prefix=>bindingList(prefix,options);
  const index=intel.createSdkIndex();
  index.add('D:/sdk/Thread.zan','public delegate void ThreadStart(); public class Thread {public static bool Start(ThreadStart body) {return true;}}');index.publish();
  assert.deepEqual(list('Thread.Start(Ru').map(s=>s.insertText),['Run']);
  assert.deepEqual(list('Thread.Start(App.').map(s=>s.insertText),['Run']);
  assert.ok(!list('int Run=1; Thread.Start(').some(s=>s.label==='Run'));
  intel.indexWorkspaceFile('Clock.zan','public delegate void Tick(int n); class Clock {public void Connect(string id, Tick action) {}}');
  assert.deepEqual(bindingList('clock.Connect("test", ',{suffix:');'}).map(s=>s.insertText),['Handle']);
});

test('project delegate argument overloads bind the exact receiver and handler; ambiguous callbacks are excluded',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Bus.zan',`delegate void Number(int n); delegate void Text(string s);
class Bus { public void On(Number cb) {} public void On(Text cb) {} }`);
  intel.indexWorkspaceFile('Listener.zan',`class Listener { public void Print(int n) {} private void Hidden(string s) {} }`);
  const code=`class App {
  static void Show(int n) {} static void Show(string s) {}
  static void Wire(Bus bus, Listener listener) { bus.On(listener.Print); bus.On(listener.Hidden); bus.On(Show); }
}`;
  intel.indexWorkspaceFile('App.zan',code);
  const wire=r.list('App.zan').find(m=>m.symbol.name==='Wire');
  assert.equal(wire.outgoing.length,1);assert.equal(wire.outgoing[0].callee.signature,'(Number)');
  assert.equal(wire.callbacks.length,1);assert.equal(wire.callbacks[0].handler.name,'Print');
  assert.equal(r.at(wire.callbacks[0].site).symbol,wire.callbacks[0].handler);
  intel.indexWorkspaceFile('Listener.zan','class Listener { public void Print(string s) {} }');
  assert.equal(r.at(wire.callbacks[0].site).symbol.signature,'(string)');
});

test('inline callbacks keep direct and deferred references separate through SDK reloads and edits',t=>{
  threadSdk(t);
  const r=window.ZanRelations;
  const code=`using System.Threading;
class Job {
  static void Work(int n) {}
  static void Work(string s) {}
  static void Start() {
    Thread.Start(() => { /* 中文😀 */ Work(1); Work("log"); }); Work(2);
    Thread.Start((int invalid) => {});
    Thread.Start(() => { return 5; });
  }
}`;
  intel.indexWorkspaceFile('Job.zan',code);
  const snap=r.projectCalls(), start=snap.methods[2], work=snap.methods[0];
  assert.deepEqual(snap.external.map(c=>c.site.line),[6]);
  assert.equal(snap.external[0].callee.name,'Start');
  assert.deepEqual(start.callbacks.map(c=>c.handler.signature),['(int)','(string)']);
  assert.equal(work.incoming.length,1);assert.equal(work.callbackRefs.length,1);
  assert.equal(work.incoming[0].site.column,code.split('\n')[5].indexOf('Work(2)')+1);
  assert.equal(work.callbackRefs[0].site.column,code.split('\n')[5].indexOf('Work(1)')+1);
  assert.equal(r.at(work.callbackRefs[0].site).symbol,work.symbol);
  assert.equal(r.libraryAt(start.callbacks[0].lambda.site).symbol,snap.external[0].callee);
  const map=window.ZanProjectMap.build(snap,'method');
  assert.equal(map.unresolved,2);assert.equal(map.count,1);assert.equal(map.edges.length,1);
  assert.equal(map.lambdaArgumentCount,2);
  assert.match(window.ZanArchitecture.summarize(),/另有 2 处工程方法调用位于实参 Lambda 内/);
  const ai=window.ZanArchitecture.queryIndex().architectureIndex.find(x=>x.symbol==='Job.Work(string)');
  assert.equal(ai.callbacks[0],-1);assert.equal(ai.callbacks[4],6);assert.ok(!ai.callers);
  assert.match(ai.callbacks[3],/Thread.Start.*Lambda 内调用/);
  intel.createSdkIndex().publish();
  assert.equal(r.projectCalls().external.length,0);
  assert.equal(r.at(work.callbackRefs[0].site).callbackRefs.length,1);
  intel.indexWorkspaceFile('Job.zan',code.replace('Work(1);',''));
  assert.equal(r.projectCalls().methods[0].callbackRefs.length,0);
  assert.equal(r.projectCalls().methods[0].incoming.length,1);
  assert.equal(work.callbackRefs.length,1);
});

test('nested argument lambdas use the nearest callback and never fabricate recursion or overloads',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations;
  intel.indexWorkspaceFile('Queue.zan',`delegate void Number(int n); delegate void Text(string s);
class Queue {
  static void Submit(Number handler) {}
  static void Submit(Text handler) {}
  static void Use(int n) {}
  static void Use(string s) {}
  static void Register() {
    Queue.Submit((int n) => { Use(n); });
    Queue.Submit(n => { Use(n); });
    Outer(1, () => { Inner(() => Register()); Use(2); });
    Use(3);
  }
}`);
  const snapshot=r.projectCalls(), reg=snapshot.methods.at(-1);
  assert.deepEqual(reg.outgoing.map(e=>[e.site.line,e.callee.signature]),[[8,'(Number)'],[11,'(int)']]);
  assert.deepEqual(reg.callbacks.map(c=>[c.site.line,c.handler.name,c.lambda.name,c.lambda.ordinal]),
    [[8,'Use','Queue.Submit',1],[10,'Register','Inner',1],[10,'Use','Outer',2]]);
  assert.equal(reg.callbackRefs.length,1);
  assert.equal(window.ZanProjectMap.build(snapshot,'method').localCount,0);
  assert.equal(snapshot.methods[3].callbackRefs.length,0);
});

test('lambda arguments require delegate parameters, reject invalid returns and leave unresolved overloads ambiguous',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('App.zan',`delegate int Count(); delegate string Name(); delegate void Notify();
class App {
  static void TakeInt(int n) {}
  static void Listen(Notify f) {}
  static void Choose(Count f) {}
  static void Choose(Name f) {}
  static void Register(string name, Name f) {}
  static string Get() { return ""; }
  static void Run() {
    TakeInt(() => { return 5; }); TakeInt(() => 5);
    Listen(() => { return 5; }); Choose(() => {});
    Choose(() => 5); Choose(() => { return "ok"; });
    Choose(() => { return Get(); });
    Register("get", () => { return Get(); });
    Register("bad", () => { return 5; });
  }
}`);
  const snap=window.ZanRelations.projectCalls(), run=snap.methods.at(-1);
  assert.deepEqual(run.outgoing.map(c=>[c.site.line,c.callee.signature]),[[12,'(Count)'],[12,'(Name)'],[14,'(string, Name)']]);
  assert.deepEqual(run.callbacks.map(c=>c.site.line),[13,14]);
  assert.equal(snap.lambdaArgumentCount,2);
});

test('field assignments distinguish this and static qualification, hidden locals, and other receivers',()=>{
  const instance={decl:''};
  assert.ok(!promoted('this.Instance = ',instance).includes('Instance'));
  assert.ok(!promoted('Instance = this.',instance).includes('Instance'));
  assert.ok(!promoted('Screen.Total = ').includes('Total'));
  assert.ok(!promoted('Total = Screen.').includes('Total'));
  assert.equal(promoted('int Instance = 3; this.Instance = ',instance)[0],'Instance');
  assert.equal(promoted('int Instance = 3; Instance = this.',instance)[0],'Instance');
  assert.equal(promoted('Screen other = this; other.Instance = ',instance)[0],'Instance');
  assert.equal(promoted('Screen other = this; this.Instance = other.',instance)[0],'Instance');
  assert.equal(promoted('int line=1; int column=2; int lineNumber = ')[0],'column');
  assert.equal(promoted('int line=1; int column=2; this.lineNumber = ',{decl:'',fields:' int lineNumber;'})[0],'line');
  assert.equal(promoted('int line=1; int column=2; int outlineNumber = ')[0],'column');
});

test('return promotes an immediately assigned field only for the current receiver and binding',()=>{
  assert.match(valueList('Total = amount + 1; /* 注释 */ return ')[0].detail,/上一句刚赋值/);
  assert.equal(promoted('Screen.Total = amount + 1; return ')[0],'Total');
  const instance={decl:''};
  assert.equal(promoted('this.Instance = amount; return ',instance)[0],'Instance');
  assert.equal(promoted('int Instance=1; this.Instance = amount; return this.',instance)[0],'Instance');
  for (const prefix of ['int Instance=2; this.Instance = amount; ', 'int Instance=2; Instance=amount; ',
      'Screen other = this; other.Instance = amount; ', 'if (ready) this.Instance = amount; ',
      'if (ready) { this.Instance = amount; } ', 'Instance = amount; available++; ',
      'int id = this.Instance; this.Instance = this.Instance + 1; ', '/* this.Instance = amount; */ ']) {
    assert.ok(!valueList(prefix+'return ',instance).some(i=>i.detail?.includes('上一句刚赋值')),prefix);
  }
});

test('a previously read derived argument respects source writes, shadowing and ambiguous alternatives',()=>{
  const init='int netAmount = amount - 2; ';
  const used=init+'if (netAmount < 0) return 0; ';
  assert.equal(valueList(used+'store.Save(')[0].label,'netAmount');
  assert.match(valueList(used+'store.Save(')[0].detail,/由参数 amount 初始化/);
  for (const prefix of [init,used+'amount++; ',used+'netAmount=0; ',used+'int altAmount=amount+1; store.Save(altAmount); ',
      '{ '+used+' } ', 'int netAmount=available; store.Save(netAmount); ',used+'{ int amount=1; ',
      init+'/* netAmount */ ']) {
    assert.equal(valueList(prefix+'store.Save(')[0].label,'amount',prefix);
  }
});

test('tab menu targets the clicked tab and protects pinned files in group commands',()=>{
  const {targets}=window.ZanTabs;
  const a={pinned:true}, b={pinned:true}, c={}, d={dirty:true}, e={};
  const tabs=[a,b,c,d,e];
  assert.deepEqual(targets(tabs,a,'right'),[c,d,e]);
  assert.deepEqual(targets(tabs,d,'right'),[e]);
  assert.deepEqual(targets(tabs,e,'right'),[]);
  assert.deepEqual(targets(tabs,c,'others'),[d,e]);
  assert.deepEqual(targets(tabs,c,'unpinned'),[c,d,e]);
  assert.deepEqual(targets(tabs,a,'close'),[a]);
  assert.deepEqual(targets(tabs,c,'all'),tabs);
  assert.deepEqual(targets(tabs,{},'all'),[]);
});

test('tab menu tracks both scroll axes and keyboard focus follows the target across wrapped rows',()=>{
  const win={addEventListener(){}}, events={}, tabs=['a','b','c'].map(path=>({path}));
  let focused;
  const element=()=>({dataset:{},classList:{add(){},remove(){}},setAttribute(){},append(){},
    focus(){focused=this;}});
  const menu={...element(),style:{},offsetWidth:120,offsetHeight:200,replaceChildren(){},
    querySelector:element,querySelectorAll:()=>[]};
  const document={getElementById:id=>id==='tabMenu'?menu:element(),createElement:element,addEventListener(){}};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-tabs.js'),'utf8'),
    {window:win,document,innerWidth:800,innerHeight:600});
  const bar={scrollLeft:0,scrollTop:0,addEventListener(key,fn){events[key]=fn;}};
  const row=i=>({...element(),dataset:{path:tabs[i].path},closest(){return this;},
    getBoundingClientRect(){return {left:10,bottom:30*(i+1)-bar.scrollTop};},
    scrollIntoView({block,inline}){
      assert.equal(block,'nearest');assert.equal(inline,'nearest');
      bar.scrollTop=Math.max(30*i-30,Math.min(30*i,bar.scrollTop));
    }});
  const [a,b,c]=bar.children=tabs.map((_,i)=>row(i));
  b.nextElementSibling=c;b.previousElementSibling=a;
  const actions=win.ZanTabs.create({bar,tabs:()=>tabs,active:()=>tabs[0]});
  const key=(target,key)=>({target,key,preventDefault(){},stopPropagation(){}});
  bar.scrollTop=30;
  events.contextmenu(key(c));events.scroll();
  assert.equal(menu.hidden,false,'queued scroll before opening');
  bar.scrollTop=0;events.scroll();
  assert.equal(menu.hidden,true,'vertical movement dismisses the menu');
  events.contextmenu(key(b));bar.scrollLeft=10;events.scroll();
  assert.equal(menu.hidden,true,'horizontal movement still dismisses the menu');
  bar.scrollLeft=0;
  events.keydown(key(b,'ArrowRight'));
  assert.equal(focused,c);assert.equal(bar.scrollTop,30);
  bar.scrollTop=0;
  events.keydown(key(c,'ContextMenu'));events.scroll();
  assert.equal(menu.hidden,false);assert.equal(menu.style.top,'60px');
  const replacement=bar.children[2]=row(2);
  bar.scrollTop=0; // Redraw moved the target outside the two visible rows.
  actions.rendered();
  menu.onkeydown(key(focused,'Escape'));
  assert.equal(menu.hidden,true);assert.equal(focused,replacement);assert.equal(bar.scrollTop,30);
  events.keydown(key(b,'ArrowLeft'));
  assert.equal(focused,a);assert.equal(bar.scrollTop,0);
  events.keydown({...key(b,'F10'),shiftKey:true});
  tabs[1]={path:'b'};
  menu.onkeydown(key(focused,'Escape'));
  assert.notEqual(focused,b,'a reopened file is a different tab');
});

test('pinning a background document keeps the visible active title in view after reordering',async()=>{
  const handlers={}, win={addEventListener(){}}, tabs=['first','middle','background','active'].map(path=>({path}));
  const active=tabs[3],reveals=[],actions={};
  const element=()=>({dataset:{},style:{},classList:{add(){},remove(){}},focus(){},setAttribute(){},append(){}});
  const menu={...element(),querySelector:element,replaceChildren(){},append(node){actions[node.dataset.action]=node;}};
  const document={getElementById:id=>id==='tabMenu'?menu:element(),addEventListener(){},createElement:element};
  const bar={addEventListener(k,handler){handlers[k]=handler;}};
  const redraw=()=>{bar.children=tabs.map(t=>({...element(),dataset:{path:t.path},closest(){return this;},
    scrollIntoView(){reveals.push(t.path);}}));};
  redraw();
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-tabs.js'),'utf8'),
    {window:win,document,innerWidth:800,innerHeight:600});
  win.ZanTabs.create({bar,tabs:()=>tabs,active:()=>active,redraw,inView:(_,row)=>row.dataset.path===active.path});
  for(const index of [2,0]){
    handlers.contextmenu({target:bar.children[index],preventDefault(){},clientX:50,clientY:70});
    await actions.pin.onclick();
    assert.equal(tabs[0].path,'background');
    assert.equal(tabs[0].pinned,index===2);
    assert.deepEqual(reveals.splice(0),['active']);
  }
});

test('tab focus follows visual rows, keeps one Tab stop and only translates vertical wheel in single-row overflow',()=>{
  const handlers={}, win={addEventListener(){}}, document={getElementById:()=>({}),addEventListener(){}};
  const bar={scrollLeft:0,clientWidth:300,scrollWidth:900,flexWrap:'wrap',
    addEventListener(k,fn){handlers[k]=fn;},querySelector:q=>rows.find(r=>q.includes('active')?r===rows[0]:r.tabIndex===0)};
  let focused, revealed;
  const rows=bar.children=[[0,0,80],[0,80,300],[28,0,90],[28,90,150],[28,150,300],[56,0,90]].map(([top,left,right],i)=>({
    tabIndex:i?-1:0,closest(){return this;},matches:q=>q==='.editor-tab',
    getBoundingClientRect:()=>({top,left,right}),scrollIntoView(){revealed=this;},
    focus(){focused=this;handlers.focusin({target:this});}
  }));
  for (const [i,row] of rows.entries()) {
    row.previousElementSibling=rows[i-1];row.nextElementSibling=rows[i+1];
  }
  bar.firstElementChild=rows[0];bar.lastElementChild=rows.at(-1);
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-tabs.js'),'utf8'),
    {window:win,document,getComputedStyle:node=>node});
  win.ZanTabs.create({bar,activate(){assert.fail('moving focus activated a document');}});
  const press=(key,index,extra={})=>{
    handlers.keydown({target:focused,key,preventDefault(){},stopPropagation(){},...extra});
    assert.equal(focused,rows[index]);assert.equal(revealed,focused);
    assert.deepEqual(rows.filter(r=>r.tabIndex===0),[focused]);
  };
  rows[1].focus();
  press('ArrowDown',4);press('ArrowDown',5);press('ArrowUp',2);
  press('End',5);press('Home',0);press('End',0,{keyCode:229});press('ArrowDown',0,{ctrlKey:true,altKey:true});
  press('ArrowRight',1);handlers.focusout({target:focused});
  assert.deepEqual(rows.filter(r=>r.tabIndex===0),[rows[0]]);
  const wheel=extra=>{
    let prevented=false;
    handlers.wheel({deltaY:45,preventDefault(){prevented=true;},...extra});
    return prevented;
  };
  assert.equal(wheel(),false);bar.flexWrap='nowrap';
  assert.equal(wheel(),true);assert.equal(bar.scrollLeft,45);
  for(const extra of [{deltaX:10},{ctrlKey:true},{shiftKey:true},{deltaY:0}])assert.equal(wheel(extra),false);
  bar.scrollWidth=bar.clientWidth;assert.equal(wheel(),false);assert.equal(bar.scrollLeft,45);
});

// Exercise editor.js in its own window without starting Monaco, the host or DOMContentLoaded.
function tabWindow(clock={}) {
  const nodes={}, events={}, document={getElementById:id=>nodes[id],addEventListener(k,fn){events[k]=fn;},
    querySelector:()=>null,querySelectorAll:()=>[]};
  const element=()=>({value:'',style:{},hidden:false,isConnected:true,attrs:{},classList:{add(){},remove(){}},
    setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},focus(){document.activeElement=this;},
    closest:()=>null,getClientRects(){return this.hidden?[]:[{}];},getBoundingClientRect:()=>({bottom:20,right:600}),
    addEventListener(k,fn){this[k]=fn;},scrollIntoView(){},replaceChildren(){},querySelector:()=>null});
  document.body=element();
  for(const id of ['editorTabsBar','btnOpenTabs','openTabsCount','openTabsMenu','openTabsSearch','openTabsList',
    'openTabsPath','ideHub','ideLauncher','quickOpenModal']) nodes[id]=element();
  const {editorTabsBar:bar,openTabsList:list}=nodes;
  nodes.openTabsMenu.hidden=nodes.quickOpenModal.hidden=true;
  list.children=Array.from({length:6},element);
  bar.contains=node=>bar.children?.includes(node);
  bar.querySelector=q=>q==='.editor-tab.active'?bar.children[0]:null;
  Object.defineProperty(bar,'innerHTML',{set(markup){
    if(bar.contains(document.activeElement))document.activeElement=document.body;
    this.markup=markup;
    this.children=Array.from(markup.matchAll(/data-path="([^"]+)"/g),([,path])=>({
      ...element(),dataset:{path},matches:()=>false,closest(selector){return selector.includes('.editor-tab')?this:null;}
    }));
  }});
  const win={location:{href:'https://fixture.invalid/'},addEventListener(){},ZanWorkspace:{setup:opts=>opts.commands},
    ZanMarkdown:{create:()=>({changed(){},activate(){}})},ZanHistory:{create:()=>({bind(){},detach(){},removeIf(){}})}};
  const editorParts=['editor-publish.js','editor-lsp.js','editor-language.js','editor-html-css.js','editor-relations.js','editor-debug.js','editor-breakpoints.js','editor-problems.js','editor-ai.js']
    .map(name=>fs.readFileSync(path.join(__dirname,'../web',name),'utf8')).join('\n');
  const js=fs.readFileSync(path.join(__dirname,'../web/editor.js'),'utf8');
  require('node:vm').runInNewContext(editorParts+'\n'+js.replace('global.ZanEditor = {',
    `global.mount=()=>{openTabs=bindOpenTabs();renderTabs();return setupCommands(state.editor);};
     global.bindModel=getOrCreateModel;global.discard=tab=>disposeTabs([tab],false);global.useBatch=()=>{saveMode='batch';};
     global.state=state;global.bumpWorkspace=()=>++workspaceRevision;global.ZanEditor = {`),
    {window:win,document,URL,clearTimeout,setTimeout,performance,AbortController,...clock,
      requestAnimationFrame:queueMicrotask,innerWidth:1000,innerHeight:700});
  const state=win.state;
  state.editor={hasTextFocus:()=>true,getPosition:()=>({lineNumber:1,column:1})};
  state.tabs=['release-module-2026-east/shared','release-module-2026-west/shared','north','east/core','west/core']
    .map(dir=>({path:dir+'/Order.txt',name:'Order.txt',fullPath:'X:/fixture/'+dir+'/Order.txt'}));
  state.activePath=state.tabs[0].path;
  const commands=win.mount();
  return {win,document,nodes,events,commands,element};
}

test('Ctrl+Alt+T and the command hub share the open files list, leave Monaco multi-cursor, IME, AltGr and dialogs alone',()=>{
  const {win,document,nodes,events,commands,element}=tabWindow();
  const {openTabsMenu:menu,openTabsSearch:input,openTabsPath:detail,btnOpenTabs:toggle,ideHub:hub}=nodes;
  const editor={...element(),closest:q=>q.includes('#editorWorkbenchStage')||q.includes('textarea')||q==='#monacoEditorContainer'};
  const field={...element(),closest:q=>q.includes('#editorWorkbenchStage')||q.includes('input')};
  const press=extra=>{
    let prevented=false,stopped=false;
    events.keydown({target:editor,ctrlKey:true,altKey:true,key:'t',code:'KeyT',
      preventDefault(){prevented=true;},stopPropagation(){stopped=true;},...extra});
    assert.equal(stopped,prevented);assert.equal(menu.hidden,!prevented);
    return prevented;
  };
  editor.focus();
  for (const extra of [{key:'ArrowDown',code:'ArrowDown'},{key:'Process'},{key:'ŧ'},{isComposing:true},{keyCode:229},
    {getModifierState:key=>key==='AltGraph'},{repeat:true},{shiftKey:true},{altKey:false},{target:field}])
    assert.equal(press(extra),false);
  document.querySelector=()=>hub;assert.equal(press(),false);document.querySelector=()=>null;
  document.querySelectorAll=()=>[hub];assert.equal(press(),false);document.querySelectorAll=()=>[];
  nodes.quickOpenModal.hidden=false;assert.equal(press(),false);nodes.quickOpenModal.hidden=true;
  assert.equal(document.activeElement,editor);
  assert.equal(press(),true);assert.equal(document.activeElement,input);
  assert.equal(detail.textContent,win.state.tabs[0].fullPath);
  const escape={key:'Escape',preventDefault(){},stopPropagation(){}};
  input.onkeydown({...escape,isComposing:true});assert.equal(menu.hidden,false);
  input.onkeydown(escape);assert.equal(document.activeElement,editor);
  const command=commands.find(([,label])=>label==='所有打开的文件');
  assert.equal(command[2],'Ctrl+Alt+T');
  toggle.focus();hub.beforetoggle({newState:'open'});editor.focus();command[3]();hub.close();
  assert.equal(document.activeElement,input);input.onkeydown(escape);assert.equal(document.activeElement,toggle);
});

test('long duplicate tab hints keep their difference and full paths, closing a focused background tab recovers focus',()=>{
  const {win,document,nodes,element}=tabWindow();
  const {editorTabsBar:bar,btnOpenTabs:toggle,openTabsList:list}=nodes;
  toggle.onclick();
  for(const markup of [bar.markup,list.innerHTML]){
    for(const hint of ['…east/…','…west/…','north','east/core','west/core'])assert.ok(markup.includes(`>${hint}</small>`),hint);
    for(const tab of win.state.tabs)assert.ok(markup.includes(`title="${tab.fullPath}"`));
  }
  assert.equal((bar.markup.match(/tabindex="0"/g)||[]).length,1);
  assert.equal((bar.markup.match(/class="editor-tab-close" tabindex="-1"/g)||[]).length,5);
  toggle.onclick();
  const active=win.state.tabs[0];active.dirty=true;active.content='unsaved';
  bar.children[1].focus();win.ZanEditor.closeTab(win.state.tabs[1].path);
  assert.equal(document.activeElement,bar.children[0]);assert.equal(win.state.activePath,active.path);
  assert.equal(active.content,'unsaved');assert.equal(active.dirty,true);
  const elsewhere=element();elsewhere.focus();win.ZanEditor.closeTab(win.state.tabs[1].path);
  assert.equal(document.activeElement,elsewhere);
});

// Keep the real model callback, save/close code and registration scheduler.
// Only the model, native acknowledgements, file transport and timers are fixtures.
function editWindow() {
  const timers=new Map(),reports=[],reads=[],warnings=[];
  const {win,nodes,commands}=tabWindow({setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}});
  const {state,ZanEditor:ed}=win,root=state.workspaceRoot='X:/fixture',digest='a'.repeat(64);
  const disk=path=>({ok:true,path,content:'A',digest,rawDigest:digest,bom:false,mtime:'7'});
  for(const t of state.tabs) Object.assign(t,disk(t.path),{savedContent:'A',dirty:false});
  win.top=win;win.chrome={webview:{postMessage(){}}};win.location.hostname='127.0.0.1';
  win.showToast=message=>warnings.push(message);
  win.zan={
    updateEditorEdits:(root,paths)=>new Promise((finish,reject)=>reports.push({root,paths:Array.from(paths),finish,reject})),
    invoke:async(method,p)=>{reads.push([method,p.path,p.expectedRoot,p.withDigest]);return disk(p.path);}
  };
  win.ZanWorkspace.indent=()=>({});
  win.ZanIntelliSense={bindModelPath(){},removeWorkspaceFile(){}};
  Object.assign(state.editor,{getModel:()=>null,getRawOptions:()=>({}),updateOptions(){}});
  state.monaco={Uri:{file:p=>p},editor:{getModel:()=>null,setModelMarkers(){},createModel(value){
    let change;
    return {getValue:()=>value,onDidChangeContent(fn){change=fn;},updateOptions(){},deltaDecorations:()=>[],
      isDisposed:()=>false,dispose(){},type(text){value=text;change({isFlush:true,changes:[]});}};
  }}};
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const ack=async(i,reply={ok:true,registered:true,conflicts:[]})=>{reports[i].finish(reply);await flush();};
  async function advance() {
    const next=[...timers].sort((a,b)=>a[1]-b[1])[0];
    assert.ok(next,'expected a deferred disk check without a focus event');
    const [fn,ms]=next;
    assert.ok(ms>0 && ms<5000,'retry must back off');
    timers.delete(fn);fn();await flush();
    return ms;
  }
  return {win,ed,state,root,disk,reports,reads,warnings,timers,flush,ack,nodes,commands,advance,type:(tab,text)=>win.bindModel(tab).type(text)};
}

test('editor edits register on the first key, merge in flight, release on discard and re-register after undo',async()=>{
  const {win,state,root,reports,reads,type,ack}=editWindow(),[,a,b,c]=state.tabs;
  type(a,'1');
  assert.deepEqual(reports.map(r=>[r.root,r.paths]),[[root,[a.path]]]);
  for(let i=0;i<100;i++) type(a,'first '+i);
  type(b,'draft');type(c,'draft');type(b,'A');
  assert.equal(reports.length,1);
  await ack(0);
  assert.deepEqual(reports[1].paths,[a.path,c.path]);
  await ack(1);
  for(let i=0;i<100;i++) type(c,'later '+i);
  assert.equal(reports.length,2);
  assert.deepEqual(reads,[a,c].map(t=>['wb_read_file',t.path,root,true]));
  win.discard(c);
  assert.deepEqual(reports[2].paths,[a.path]);
  type(a,'A');
  await ack(2);
  assert.deepEqual(reports[3].paths,[]);
  await ack(3);
  type(a,'back');
  assert.deepEqual(reports[4].paths,[a.path]);
  await ack(4);
  assert.deepEqual(reads.map(r=>r[1]),[a.path,c.path,a.path]);
});

test('editor edits keep the last lease through save, intervening undo, uncertainty and recovery conflicts',async()=>{
  const {win,ed,state,reports,type,ack,flush}=editWindow(),[a,b,c]=state.tabs;
  type(a,'B');await ack(0);
  let complete;
  win.zan.invoke=(method,p)=>new Promise(resolve=>{
    assert.equal(method,'wb_lsp_save');
    assert.equal(p.expectedRaw,a.rawDigest);
    complete=()=>resolve({ok:true,path:a.path,digest:'b'.repeat(64),rawDigest:'b'.repeat(64),bom:false});
  });
  const saving=ed.saveActiveFile();
  type(a,'A');
  assert.equal(a.dirty,false);assert.equal(reports.length,1);
  complete();assert.equal(await saving,false);
  assert.equal(a.savedContent,'B');assert.equal(a.dirty,true);assert.equal(reports.length,1);
  type(a,'B');assert.deepEqual(reports[1].paths,[]);await ack(1);
  win.zan.invoke=async()=>({ok:false,retry:true});
  b.saveUncertain=true;c.recoveryBase='f'.repeat(64);c.recoveryRawBase='d'.repeat(64);
  ed.designerEditsChanged();await ack(2);
  assert.deepEqual(reports[2].paths,[b.path,c.path]);
  assert.ok(b.saveUncertain);assert.equal(c.recoveryRawBase,'d'.repeat(64));
  win.discard(b);win.discard(c);await flush();await ack(3);
  assert.deepEqual(reports[4].paths,[]);
  await ack(4);
});

test('editor edits recheck a finished writer and a concurrent writer without adopting disk bytes or losing newer input',async()=>{
  const {win,state,ed,reports,warnings,type,ack,disk,flush}=editWindow(),[a,b]=state.tabs;
  let release;
  const calls=[];
  win.zan.invoke=async(method,p)=>{
    calls.push([method,p.path,p.expectedRaw]);
    if(method==='wb_lsp_save') return {ok:false,agentActive:true,error:'busy'};
    if(p.path===a.path && calls.length===1) await new Promise(r=>{release=r;});
    if(p.path===b.path) return {ok:false,missing:true};
    return {...disk(a.path),bom:true,rawDigest:'e'.repeat(64)};
  };
  type(a,'first');await ack(0);
  type(a,'later');release();await flush();
  assert.ok(a.dirty && a.diskChanged);
  assert.equal(a.content,'later');assert.equal(a.bom,false);assert.equal(a.rawDigest,disk(a.path).rawDigest);
  type(b,'second');
  await ack(1,{ok:false,registered:true,conflicts:[a.path.toUpperCase(),b.path],error:'overlap'});
  assert.ok(warnings.includes('overlap'));assert.equal(reports.length,2);
  assert.deepEqual(calls.map(row=>row[1]),[a.path,a.path,b.path]);
  assert.ok(b.dirty && b.diskChanged);assert.equal(b.content,'second');
  assert.equal(await ed.saveActiveFile(),false);
  assert.deepEqual(calls.at(-1),['wb_lsp_save',a.path,disk(a.path).rawDigest]);
  assert.equal(a.content,'later');assert.equal(reports.length,2);
});

test('editor edits keep a blocked writer read pending for the next external check even at equal mtime',async()=>{
  const {win,state,ed,type,disk,reports,ack}=editWindow(),[a]=state.tabs,methods=[];
  win.zan.invoke=async(method,p)=>{
    methods.push(method);
    if(method==='wb_stat_file') return {ok:true,path:p.path,exists:true,mtime:'7'};
    if(methods.length===1) return {ok:false,retry:true,missing:true,error:'still writing'};
    return {...disk(p.path),content:'C',digest:'c'.repeat(64),rawDigest:'c'.repeat(64)};
  };
  type(a,'B');await ack(0,{ok:false,registered:true,conflicts:[a.path]});
  assert.ok(a.agentReadPending && a.dirty && !a.diskChanged);
  type(a,'new input');await ed.checkExternalChanges();
  assert.deepEqual(methods,['wb_read_file','wb_stat_file','wb_read_file']);
  assert.ok(a.diskChanged);assert.equal(a.content,'new input');
  assert.equal(a.rawDigest,disk(a.path).rawDigest);assert.equal(reports.length,1);
});

test('editor edits retry busy and dropped reads without focus, preserve the byte baseline and prompt only on explicit save',async()=>{
  const {win,state,ed,root,type,disk,ack,advance,reports,warnings,nodes,timers}=editWindow(),[a]=state.tabs;
  const changed={...disk(a.path),rawDigest:'e'.repeat(64),bom:true};
  const reads=[],writes=[],questions=[];
  win.confirm=question=>{questions.push(question);return false;};
  win.zan.invoke=async(method,p)=>{
    if(method==='wb_lsp_save'){
      writes.push(p);
      return {ok:false,conflict:true,path:p.path,diskDigest:changed.digest,diskRawDigest:changed.rawDigest,diskBom:true};
    }
    reads.push([method,p.path,p.expectedRoot,p.withDigest]);
    if(reads.length===1)return {ok:false,agentActive:true,missing:true};
    if(reads.length===2)throw Error('lost read');
    return changed;
  };
  type(a,'first');await ack(0);
  for(let i=0;i<100;i++)type(a,'typed '+i);
  assert.equal(reads.length,1);assert.ok(!a.diskChanged && a.dirty);
  const first=await advance();assert.ok(!a.diskChanged && a.dirty);
  assert.ok(await advance()>first);
  assert.deepEqual(reads,Array(3).fill(['wb_read_file',a.path,root,true]));
  assert.equal(reports.length,1);assert.equal(timers.size,0);
  assert.ok(a.dirty && a.diskChanged && !a.agentReadPending);
  assert.equal(a.content,'typed 99');assert.equal(a.savedContent,'A');
  assert.equal(a.rawDigest,disk(a.path).rawDigest);
  assert.ok(warnings.some(s=>s.includes(a.path) && s.includes('保存')));
  assert.match(nodes.editorTabsBar.markup,/磁盘.*变化/);
  assert.equal(questions.length,0);assert.equal(writes.length,0);
  assert.equal(await ed.saveActiveFile(),false);
  assert.equal(questions.length,1);assert.match(questions[0],/覆盖/);
  assert.equal(writes.length,1);assert.equal(writes[0].expectedRaw,disk(a.path).rawDigest);
  assert.equal(writes[0].force,false);assert.ok(a.dirty && a.diskChanged);
  assert.equal(a.content,'typed 99');
});

test('editor edits clear a restored probe without false conflicts and retire retries on undo, save and workspace replacement',async()=>{
  for(const end of ['restored','undo','saved','switch','journal','exhausted']){
    const {win,state,type,ed,disk,ack,advance,timers,reports,warnings}=editWindow(),[a]=state.tabs;
    let count=0;
    win.zan.invoke=async(method,p)=>{
      if(method==='wb_lsp_save')return {...disk(p.path),digest:'b'.repeat(64),rawDigest:'b'.repeat(64)};
      count++;
      if(end==='journal')return {ok:false,pendingSave:true,error:'请处理未完成的保存'};
      if(count===1 || end==='exhausted')return {ok:false,retry:true,missing:true};
      return disk(p.path);
    };
    type(a,'B');await ack(0);
    if(end==='undo')type(a,'A');
    if(end==='saved')assert.ok(await ed.saveActiveFile());
    if(end==='switch'){win.bumpWorkspace();state.workspaceRoot='Y:/other';state.tabs=[];ed.designerEditsChanged();}
    for(let n=0;n<8 && timers.size;n++)await advance();
    assert.equal(timers.size,0,end);
    if(end==='exhausted'){
      assert.ok(count>1 && count<=6);assert.ok(a.agentReadPending);
      for(let i=0;i<100;i++)type(a,'later '+i);
      assert.equal(timers.size,0);assert.equal(reports.length,1);
      assert.ok(warnings.some(s=>s.includes(a.path) && s.includes('核对')));
    }else assert.equal(count,end==='restored'?2:1,end);
    if(end==='restored')assert.ok(a.dirty && !a.agentReadPending && a.content==='B');
    if(end==='undo'||end==='saved')assert.ok(!a.dirty);
    if(end==='journal')assert.ok(warnings.some(s=>s.includes('未完成')));
    assert.ok(!a.diskChanged && !warnings.some(s=>s.includes('已变化')),end);
  }
});

test('editor edits discard stale retry results on same-path re-entry and still detect deletion on a background tab',async()=>{
  const {win,state,type,disk,ack,advance,flush,timers}=editWindow(),[,b]=state.tabs;
  let release,count=0;
  win.zan.invoke=async(_,p)=>{
    count++;
    if(count===2)return new Promise(resolve=>{release=resolve;});
    if(count===3)return disk(p.path);
    if(count===5)return {ok:false,path:p.path,missing:true};
    return {ok:false,agentActive:true};
  };
  type(b,'old');await ack(0);await advance();
  type(b,'A');type(b,'new');
  release({ok:false,path:b.path,missing:true});await flush();
  assert.ok(!b.diskChanged);await ack(1);await ack(2);
  assert.equal(count,3);assert.ok(!b.diskChanged && b.content==='new');
  type(b,'A');await ack(3);type(b,'last');await ack(4);await advance();
  assert.ok(b.dirty && b.diskChanged && b.content==='last');assert.equal(timers.size,0);
});

test('editor edits serialize reads across snapshots, abandon only a timed out read and ignore its late body',async()=>{
  const {win,state,type,disk,ack,advance,flush,timers,reports,warnings}=editWindow(),[a,b]=state.tabs;
  const reads=[];
  let release,signal;
  win.zan.invoke=(method,p,options)=>{
    reads.push([method,p.path]);
    if(reads.length===1){
      signal=options.signal;
      return new Promise(r=>{release=r;});
    }
    return disk(p.path);
  };
  type(a,'one');await ack(0);
  type(b,'two');await ack(1);
  assert.deepEqual(reads,[['wb_read_file',a.path]]);
  assert.equal(timers.size,1);
  const [[expire,ms]]=timers;
  assert.ok(ms>4900 && ms<=5000);timers.delete(expire);expire();await flush();
  assert.ok(signal.aborted);assert.equal(reads[1][1],b.path);
  await advance();
  release({ok:false,path:a.path,missing:true});await flush();
  assert.deepEqual(reads,[a,b,a].map(tab=>['wb_read_file',tab.path]));
  assert.equal(reports.length,2);assert.equal(timers.size,0);
  assert.ok(a.dirty && b.dirty && !a.diskChanged && !b.diskChanged && !a.agentReadPending);
  assert.deepEqual(warnings,[]);
});

test('editor edits retry a failed snapshot and wait for confirmed final release before switching roots',async()=>{
  const {state,ed,reports,warnings,timers,type,flush,ack}=editWindow(),[a]=state.tabs;
  type(a,'draft');reports[0].reject(Error('transport'));await flush();
  assert.ok(warnings.some(s=>s.includes('transport')));
  const [retry]=[...timers].find(([,ms])=>ms===1000);
  for(let i=0;i<100;i++) type(a,'retry '+i);
  assert.equal(reports.length,1);retry();
  assert.deepEqual(reports[1].paths,[a.path]);await ack(1);
  assert.equal(a.content,'retry 99');
  type(a,'A');
  let switched=0;
  const change=()=>ed.duringWorkspaceSwitch(()=>++switched);
  const blocked=change();await flush();assert.equal(switched,0);
  await ack(2,{ok:false,registered:false,error:'no release',conflicts:[]});
  assert.equal(await blocked,false);assert.equal(switched,0);
  const done=change();assert.equal(switched,0);
  assert.deepEqual(reports[3].paths,[]);
  await ack(3);assert.equal(await done,1);assert.equal(reports.length,4);
});

test('editor edits ignore stale A to B to A replies and never clear a newer workspace from an old callback',async()=>{
  const {win,state,root,ed,reports,reads,warnings,type,ack}=editWindow(),[a]=state.tabs;
  type(a,'old');
  const activate=(name,tabs)=>{
    win.bumpWorkspace();state.workspaceRoot=name;state.tabs=tabs;state.modelsByKey={};ed.designerEditsChanged();
  };
  activate('X:/other',[]);
  const fresh={...a,content:'new'};
  activate(root,[fresh]);
  assert.equal(reports.length,1);
  await ack(0,{ok:false,registered:true,conflicts:[a.path],error:'old reply'});
  assert.deepEqual(warnings,[]);assert.deepEqual(reads,[]);
  assert.deepEqual(reports.map(r=>[r.root,r.paths]),[[root,[a.path]],[root,[a.path]]]);
  await ack(1);assert.equal(reads.length,1);
  activate('X:/other',[]);
  assert.deepEqual([reports[2].root,reports[2].paths],['X:/other',[]]);
  await ack(2);assert.equal(fresh.content,'new');
});

test('editor edits cancel a switch overtaken by a new workspace and ignore late missing reads',async()=>{
  const {win,state,ed,reports,warnings,type,ack,flush}=editWindow(),[a]=state.tabs;
  let read,switched=false;
  win.zan.invoke=()=>new Promise(resolve=>{read=resolve;});
  type(a,'draft');await ack(0);
  type(a,'A');assert.deepEqual(reports[1].paths,[]);
  const pending=ed.duringWorkspaceSwitch(()=>{switched=true;});
  win.bumpWorkspace();state.workspaceRoot='X:/new';
  const fresh={...a,dirty:true,content:'new input'};
  state.tabs=[fresh];state.modelsByKey={};ed.designerEditsChanged();
  read({ok:false,missing:true});await flush();await ack(1);
  assert.equal(reports[2].root,'X:/new');assert.deepEqual(reports[2].paths,[a.path]);
  await ack(2);read({ok:true,path:a.path,content:'A',digest:a.digest,rawDigest:a.rawDigest,bom:false});
  await flush();
  assert.equal(await pending,false);assert.equal(switched,false);
  assert.equal(fresh.content,'new input');assert.ok(!fresh.diskChanged);
  assert.deepEqual(warnings,[]);assert.equal(reports.length,3);
});

test('editor edits stay silent outside the native top-level window and do not loop on unsupported hosts',async()=>{
  for(const env of [{chrome:undefined},{top:{}},{location:{hostname:'example.invalid'}},{chrome:{webview:{}}}]) {
    const {win,state,reports,warnings,type}=editWindow();
    Object.assign(win,env);type(state.tabs[0],'typing');
    assert.deepEqual(reports,[]);assert.deepEqual(warnings,[]);
  }
  const {state,reports,warnings,timers,type,ack}=editWindow(),[a]=state.tabs;
  const unsupported={ok:false,registered:false,conflicts:[],unsupported:true};
  type(a,'typing');await ack(0,unsupported);
  type(a,'A');await ack(1,unsupported);
  assert.equal(warnings.length,1);assert.equal(timers.size,0);
  type(a,'later');await ack(2);
  assert.equal(reports.length,3);
});

test('editor edits use the native bridge binding, forward only paths and release after the final edit',async()=>{
  const {win,state,root,type,reads,flush}=editWindow(),[a,b]=state.tabs;
  const native=[],invoke=win.zan.invoke;
  win.chrome.webview.postMessage=message=>native.push(message);
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-bridge.js'),'utf8'),
    {window:win,document:{addEventListener(){}},setTimeout,clearTimeout,console});
  win.zan.invoke=invoke;
  const receive=message=>win.__zan_editor_edits({generation:1,...message});
  const posted=i=>{
    assert.match(native[i],/^zan-edits\t/);
    return JSON.parse(native[i].split('\t')[1]);
  };
  const confirm=async i=>{
    receive({seq:posted(i).seq,ok:true,registered:true,conflicts:[]});await flush();
  };
  type(a,'unpublished draft');type(b,'other input');
  assert.deepEqual(native,['zan-edits\thello']);
  native.shift();
  receive({type:'challenge',ticket:'f'.repeat(32),root});
  assert.equal(posted(0).type,'bind');
  receive({type:'ready'});
  assert.deepEqual(posted(1).paths,[a.path]);assert.equal(native.length,2);
  await confirm(1);assert.deepEqual(posted(2).paths,[a.path,b.path]);
  await confirm(2);assert.equal(reads.length,2);
  type(a,'A');type(b,'A');
  assert.deepEqual(posted(3).paths,[b.path]);await confirm(3);
  assert.deepEqual(posted(4).paths,[]);await confirm(4);
  assert.equal(native.length,5);assert.equal(reads.length,2);
  assert.doesNotMatch(native.join(''),/unpublished draft|other input|rawDigest|savedContent/);
});

// Real save and file-tree handlers, with the host reply held until the dialog is open.
function treeSaveWindow() {
  const {win,nodes,document,element}=tabWindow(), {state,ZanEditor:ed}=win;
  const root=state.workspaceRoot='X:/fixture', requests=[], writes=[], tree=element();
  const events=new EventTarget();
  win.addEventListener=events.addEventListener.bind(events);
  win.dispatchEvent=events.dispatchEvent.bind(events);
  win.CustomEvent=CustomEvent;
  for (const id of ['treeMenu','treeNewMenu','treeNotice','treeFileDialog','treeFileForm','treeFileTitle',
    'treeFileTarget','treeFilePath','treeFileApply','treeFileHint','treeFileCancel']) {
    nodes[id]=element();
    nodes[id].classList.toggle=()=>{};
  }
  const {treeFileDialog:dialog,treeFileApply:apply,treeFileHint:hint,treeFilePath:input}=nodes;
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  input.setSelectionRange=()=>{};
  const view={items:new Map(),adjacent:()=>null};
  for (const t of state.tabs) Object.assign(t,{content:'A',savedContent:'A',dirty:false});
  win.zan={invoke:(method,params)=>new Promise(resolve=>requests.push({method,params,resolve}))};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-tree-menu.js'),'utf8'),
    {window:win,document});
  const menu=win.ZanTreeMenu.create(tree,{root:()=>state.workspaceRoot,view,
    rpc:(method,p)=>{writes.push([method,p]);return new Promise(()=>{});}});
  function open(path,key='Delete',type='file') {
    const row=element(),item={type,path,name:path.split('/').pop(),children:[]};
    row.classList.toggle=()=>{};row.querySelector=element;
    row.closest=q=>q==='.file-tree-row'?row:null;
    view.items.set(path.toLowerCase(),item);
    menu.bind(row,item);
    tree.keydown({key,target:row,preventDefault(){},stopPropagation(){}});
    assert.ok(dialog.open);
  }
  const submit=()=>nodes.treeFileForm.onsubmit({preventDefault(){}});
  const finish=(index=0,reply)=>{
    const {params,resolve}=requests[index],row=({path})=>({path,digest:'a'.repeat(64)});
    resolve(reply || (params.files?{ok:true,items:params.files.map(row)}:{ok:true,...row(params)}));
  };
  return {win,ed,root,document,view,dialog,apply,hint,input,open,submit,finish,requests,writes,tabs:state.tabs};
}

test('tree save dialog follows a clean Ctrl+S receipt without activating delete or moving focus',async()=>{
  const {ed,document,dialog,apply,hint,open,submit,finish,requests,writes,tabs:[tab]}=treeSaveWindow();
  const saving=ed.saveActiveFile();
  assert.equal(requests[0].method,'wb_lsp_save');
  open(tab.path,'F2');dialog.close();open(tab.path);
  const focus=document.activeElement;
  assert.ok(apply.disabled);submit();assert.equal(writes.length,0);
  finish();assert.equal(await saving,true);
  assert.equal(ed.isFileDirty(tab.path),false);
  assert.equal(apply.disabled,false);
  assert.match(hint.textContent,/永久删除/);
  assert.ok(dialog.open);assert.equal(document.activeElement,focus);
  assert.equal(requests.length,1);assert.equal(writes.length,0);
  submit();submit();
  assert.deepEqual(writes.map(([m,p])=>[m,p.path]),[['wb_delete_file',tab.path]]);
});

test('tree save dialog keeps dirty, failed, re-edited and superseded operations blocked',async()=>{
  for (const mode of ['failure','new edit','revision','root','removed','replaced','closed']) {
    const {win,ed,view,dialog,apply,hint,open,submit,finish,writes,tabs:[a,b]}=treeSaveWindow();
    const saving=ed.saveActiveFile();
    open(a.path);assert.ok(apply.disabled);assert.match(hint.textContent,/正在保存/);
    if (mode==='new edit') {a.content='next';a.dirty=true;}
    if (mode==='revision') win.bumpWorkspace();
    if (mode==='root') win.state.workspaceRoot='X:/other';
    if (mode==='removed') view.items.delete(a.path.toLowerCase());
    if (mode==='replaced') {dialog.close();b.dirty=true;open(b.path);assert.match(hint.textContent,/未保存/);}
    if (mode==='closed') dialog.close();
    finish(0,mode==='failure'?{ok:false,retry:true,error:'busy'}:undefined);
    await saving;
    assert.ok(apply.disabled,mode);
    if (mode==='failure') assert.match(hint.textContent,/未成功|失败|未完成/);
    if (mode==='new edit'||mode==='replaced') assert.match(hint.textContent,/未保存/);
    if (mode==='closed') assert.equal(dialog.open,false);
    submit();assert.equal(writes.length,0);
  }
});

test('tree save dialog rechecks Agent and later edits at confirmation, even after a successful save',async()=>{
  for (const mode of ['agent','dirty','uncertain','revision']) {
    const {win,ed,root,apply,open,submit,finish,writes,tabs:[a]}=treeSaveWindow();
    const saving=ed.saveActiveFile();open(a.path);finish();await saving;
    assert.equal(apply.disabled,false);
    if (mode==='agent') assert.equal(ed.prepareAgentCommit(root,[a.path]).ok,true);
    if (mode==='dirty') a.dirty=true;
    if (mode==='uncertain') a.saveUncertain=true;
    if (mode==='revision') win.bumpWorkspace();
    submit();assert.ok(apply.disabled,mode);assert.equal(writes.length,0);
  }
});

test('tree save dialog tracks batch descendants and keeps rename input and focus',async()=>{
  const {win,ed,document,apply,hint,input,open,finish,requests,writes,tabs:[a,b,c]}=treeSaveWindow();
  win.useBatch();
  a.dirty=b.dirty=true;a.content=b.content='B';
  const saving=ed.saveAllFiles();
  await Promise.resolve();assert.equal(requests[0].method,'wb_lsp_save_batch');
  open('release-module-2026-east','F2','dir');
  assert.match(hint.textContent,/正在保存/);
  input.value='edited';input.focus();
  c.dirty=true;finish();await saving;
  assert.equal(input.value,'edited');assert.equal(document.activeElement,input);
  assert.equal(apply.disabled,false);assert.equal(writes.length,0);
});

test('tree save dialog ignores unrelated failures and rechecks an Agent writing a sibling on receipt',async()=>{
  const {win,ed,root,apply,hint,open,finish,writes,tabs:[a,b]}=treeSaveWindow();
  win.state.activePath=a.path;const saving=ed.saveActiveFile();
  win.state.activePath=b.path;const other=ed.saveActiveFile();
  open('release-module-2026-east','F2','dir');
  finish(1,{ok:false,retry:true,error:'busy'});assert.equal(await other,false);
  assert.ok(apply.disabled);assert.match(hint.textContent,/正在保存/);
  const plan=ed.prepareAgentCommit(root,['release-module-2026-east/another.txt']);
  assert.ok(plan.ok);
  finish();assert.equal(await saving,true);
  assert.ok(apply.disabled);assert.match(hint.textContent,/Agent/);
  await ed.finishAgentCommit(plan.ticket,'rejected');
  assert.ok(apply.disabled);assert.equal(writes.length,0);
});

test('tree save dialog waits for every matching writer and never unlocks an initially dirty directory',async()=>{
  for (const dirty of [false,true]) {
    const {win,ed,apply,hint,open,finish,tabs:[a,b,c]}=treeSaveWindow();
    a.path='area/A.txt';b.path='area/nested/B.txt';c.path=dirty?'area/C.txt':'area2/C.txt';c.dirty=true;
    win.state.activePath=a.path;const first=ed.saveActiveFile();
    win.state.activePath=b.path;const second=ed.saveActiveFile();
    open('area','F2','dir');assert.ok(apply.disabled);
    assert.match(hint.textContent,dirty?/未保存/:/正在保存/);
    c.dirty=false;finish(1);await second;assert.ok(apply.disabled);
    finish(0);await first;assert.equal(apply.disabled,dirty);
  }
});

test('Agent commit checks selected paths, protects directory segments and releases a rejection without reading',async()=>{
  const {win}=tabWindow(), ed=win.ZanEditor, root=win.state.workspaceRoot='X:/fixture';
  const [a,b,c,d,e]=win.state.tabs;
  a.dirty=true;b.saving=Promise.resolve();c.diskChanged=true;d.saveUncertain=true;
  const calls=[];win.zan={invoke:m=>calls.push(m)};
  assert.equal(ed.prepareAgentCommit('X:/other',[]).ok,false);
  assert.equal(ed.prepareAgentCommit(root,[]).ok,true);
  for (const p of ['../outside','X:/fixture2/file','a|b']) assert.equal(ed.prepareAgentCommit(root,[p]).ok,false);
  const blocked=ed.prepareAgentCommit(root,[a.path,b.path,c.path,d.path,e.path]);
  assert.equal(blocked.ok,false);
  assert.deepEqual(Array.from(blocked.conflicts,x=>x.path),[a.path,b.path,c.path,d.path]);
  assert.equal(ed.isFileUnsettled(e.path),false);
  const plan=ed.prepareAgentCommit('x:\\fixture\\',[e.path.toUpperCase().replaceAll('/','\\')]);
  assert.ok(plan.ok && ed.isFileDirty('west/core',true) && ed.isFileUnsettled(e.path));
  assert.equal(ed.isFileDirty('west/co',true),false);
  assert.equal(ed.prepareAgentCommit(root,[e.path]).ok,false);
  win.state.activePath=e.path;
  assert.equal(await ed.saveActiveFile(),false);
  await ed.checkExternalChanges();
  await ed.finishAgentCommit(plan.ticket,'rejected');
  assert.equal(ed.isFileUnsettled(e.path),false);
  assert.deepEqual(calls,[]);
});

test('Agent commit reads only selected buffers, preserves later input, handles BOM and deletes without focus transfer',async()=>{
  const {win,element,document}=tabWindow(), ed=win.ZanEditor, root=win.state.workspaceRoot='X:/fixture';
  const [other,a,b,c,d]=win.state.tabs, input=element(), calls=[], removed=[];
  input.focus();other.dirty=true;
  const digest='A'.repeat(64),rawDigest='b'.repeat(64);
  for (const t of [a,b,c,d]) Object.assign(t,{content:'A',savedContent:'A',digest,rawDigest:digest,bom:false});
  win.ZanIntelliSense={removeWorkspaceFile:path=>removed.push(path)};
  let unblock;
  win.zan={invoke:async(method,{path,expectedRoot,withDigest})=>{
    calls.push([method,path,expectedRoot,withDigest]);
    if(path===a.path)await new Promise(resolve=>{unblock=resolve;});
    if(path===c.path || path===d.path)return {ok:false,missing:true};
    return {ok:true,path,content:path===a.path?'B':'A',digest,rawDigest,bom:true};
  }};
  const paths=[a,b,c,d].map(t=>t.path),plan=ed.prepareAgentCommit(root,paths);
  const finish=ed.finishAgentCommit(plan.ticket,'committed');
  a.content='typing';a.dirty=true;d.content='keep';d.dirty=true;
  unblock();
  const result=await finish;
  assert.deepEqual(calls,paths.map(path=>['wb_read_file',path,root,true]));
  assert.deepEqual(Array.from(result.updated),[b.path]);
  assert.equal(b.rawDigest,rawDigest);assert.equal(b.bom,true);
  assert.deepEqual(Array.from(result.deleted),[c.path]);assert.deepEqual(removed,[c.path]);
  assert.deepEqual(Array.from(result.conflicts,x=>x.path),[a.path,d.path]);
  for(const t of [a,d])assert.ok(t.dirty && t.diskChanged && t.rawDigest===digest && win.state.tabs.includes(t));
  assert.equal(a.content,'typing');assert.equal(d.content,'keep');
  assert.ok(!win.state.tabs.includes(c) && other.dirty && win.state.activePath===other.path);
  assert.equal(document.activeElement,input);
});

function agentReadWindow() {
  let now=0;
  const timers=new Map(),bridge=isolatedBridge();
  const tabs=tabWindow({performance:{now:()=>now},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}});
  const {win}=tabs, root=win.state.workspaceRoot='X:/fixture';
  win.zan=bridge.window.zan;
  const expire=async ms=>{
    assert.equal(timers.size,1);
    const [[fn,delay]]=timers;
    assert.equal(delay,ms);
    now+=ms;timers.delete(fn);fn();await bridge.flush();
  };
  return {...tabs,...bridge,root,expire,timers,ed:win.ZanEditor};
}

test('Agent commit times out a stalled body, ignores its late deletion and continues after rejection without replay',async()=>{
  const {win,ed,root,calls,flush,expire,timers,document,element}=agentReadWindow();
  const [active,a,b,c,d]=win.state.tabs, input=element(), removed=[];
  input.focus();win.ZanIntelliSense={removeWorkspaceFile:path=>removed.push(path)};
  const digest='a'.repeat(64),rawDigest='b'.repeat(64);
  for(const tab of win.state.tabs) Object.assign(tab,{content:'A',savedContent:'A',mtime:'7',digest,rawDigest:digest,bom:false});
  const paths=[a,active,b,c,d].map(t=>t.path),plan=ed.prepareAgentCommit(root,paths);
  const done=ed.finishAgentCommit(plan.ticket,'committed');
  let late;
  calls[0].finish(new Promise(resolve=>{late=resolve;}));await flush();
  for(const tab of [a,b]) Object.assign(tab,{dirty:true,content:'typing'});
  await expire(5000);
  assert.equal(calls[0].signal.aborted,true);
  assert.equal(calls[1].params.path,active.path);
  const after=win.zan.invoke('wb_list_files');
  late({ok:false,missing:true});await flush();
  assert.equal(calls.length,2,'late response released the next file lane');
  calls[1].reject(Error('denied'));await flush();
  assert.equal(calls[2].method,'wb_list_files');calls[2].finish();await after;await flush();
  for(const index of [3,4]) {calls[index].finish({ok:false,missing:true});await flush();}
  calls[5].finish({ok:true,path:d.path,content:'A',digest,rawDigest,bom:true});
  const result=await done;
  assert.deepEqual(calls.filter(c=>c.method==='wb_read_file').map(c=>c.params),
    paths.map(path=>({path,withDigest:true,expectedRoot:root})));
  assert.deepEqual(Array.from(result.skipped),[a.path,active.path]);
  assert.deepEqual(Array.from(result.conflicts,x=>x.path),[a.path,b.path]);
  assert.deepEqual(Array.from(result.updated),[d.path]);assert.equal(d.rawDigest,rawDigest);
  assert.deepEqual(Array.from(result.deleted),[c.path]);assert.deepEqual(removed,[c.path]);
  for(const tab of [a,b]) assert.ok(win.state.tabs.includes(tab) && tab.dirty && tab.content==='typing' && tab.rawDigest===digest);
  assert.ok(b.diskChanged && !a.diskChanged && !active.dirty);
  assert.equal(document.activeElement,input);assert.equal(timers.size,0);
  await ed.finishAgentCommit(plan.ticket,'committed');assert.equal(calls.length,6);
  const check=ed.checkExternalChanges();await flush();
  assert.equal(calls[6].method,'wb_stat_file');calls[6].finish({ok:true,exists:true,mtime:'7'});await flush();
  assert.equal(calls[7].method,'wb_read_file');assert.equal(calls[7].signal,undefined);
  calls[7].finish({ok:true,path:active.path,content:'A',digest,rawDigest,bom:true});await check;
  assert.equal(active.rawDigest,rawDigest);assert.ok(!active.agentReadPending);
});

test('Agent commit bounds the entire unknown receipt batch even with an older bridge ignoring cancellation',async()=>{
  const {win,ed,root,expire,timers,flush}=agentReadWindow(),requests=[];
  win.zan={invoke:(method,params)=>new Promise(resolve=>requests.push({method,params,resolve}))};
  const paths=win.state.tabs.map(t=>t.path),last=win.state.tabs.at(-1);
  const done=ed.finishAgentCommit(ed.prepareAgentCommit(root,paths).ticket,'unknown');
  await expire(5000);await expire(5000);
  last.content='still typing';last.dirty=true;
  await expire(2000);
  const result=await done;
  assert.deepEqual(requests.map(r=>[r.method,r.params.path]),paths.slice(0,3).map(p=>['wb_read_file',p]));
  assert.deepEqual(Array.from(result.skipped),paths);
  assert.deepEqual(Array.from(result.conflicts,x=>x.path),[last.path]);
  assert.equal(timers.size,0);
  const retry=ed.prepareAgentCommit(root,paths.slice(0,4));assert.ok(retry.ok);
  for(const r of requests) r.resolve({ok:false,missing:true});
  await flush();assert.deepEqual(win.state.tabs.map(t=>t.path),paths);assert.equal(last.content,'still typing');
  await ed.finishAgentCommit(retry.ticket,'rejected');assert.equal(requests.length,3);
});

test('Agent commit cancels queued reads without disturbing a prior writer or crossing a project barrier',async()=>{
  const {win,ed,root,expire,calls,invoke,flush}=agentReadWindow(),tab=win.state.tabs[1];
  const write=invoke('wb_write_file',{path:'other.txt'});
  const done=ed.finishAgentCommit(ed.prepareAgentCommit(root,[tab.path]).ticket,'committed');
  const change=invoke('wb_set_project'),next=invoke('wb_read_file',{path:'new.txt'});
  await expire(5000);assert.deepEqual(Array.from((await done).skipped),[tab.path]);
  assert.equal(calls.length,1);assert.equal(calls[0].signal,undefined);
  calls[0].finish();await write;await flush();
  assert.equal(calls[1].method,'wb_set_project');calls[1].finish();await change;await flush();
  assert.equal(calls[2].params.path,'new.txt');assert.equal(calls[2].signal,undefined);
  calls[2].finish();await next;assert.equal(calls.length,3);
});

test('Agent commit ignores expired native messages and keeps input when a blocked read claims missing',async()=>{
  const {win,ed,root,expire,window:host,native,calls,flush,timers}=agentReadWindow();
  host.location.hostname='fixture.invalid';
  const [,a,b]=win.state.tabs;
  const done=ed.finishAgentCommit(ed.prepareAgentCommit(root,[a.path,b.path]).ticket,'unknown');
  await expire(5000);
  assert.deepEqual(native.map(({method,params})=>({method,params})),[a,b].map(t=>({
    method:'wb_read_file',params:{path:t.path,withDigest:true,expectedRoot:root}})));
  b.content='new input';b.dirty=true;
  host.__zan_rpc_resolve(native[0].id,{ok:false,missing:true});await flush();
  assert.equal(timers.size,1);
  host.__zan_rpc_resolve(native[1].id,{ok:false,missing:true,retry:true});
  const result=await done;
  assert.deepEqual(Array.from(result.skipped),[a.path,b.path]);
  assert.deepEqual(Array.from(result.conflicts,c=>c.path),[b.path]);
  assert.ok(win.state.tabs.includes(a) && win.state.tabs.includes(b) && b.dirty && b.content==='new input');
  assert.equal(result.deleted.length,0);assert.equal(calls.length,0);assert.equal(timers.size,0);
});

test('Agent commit reconciles unknown receipts once and ignores stale models or workspace generations',async()=>{
  const {win}=tabWindow(), ed=win.ZanEditor, root=win.state.workspaceRoot='X:/fixture';
  const [,tab]=win.state.tabs;
  let text='A',version=1,reads=0;
  const model=win.state.modelsByKey[tab.path.toLowerCase()]={getValue:()=>text,isDisposed:()=>false,
    getVersionId:()=>version,setValue:value=>{text=value;version++;}};
  win.zan={invoke:()=>({ok:true,path:tab.path,digest:'d'.repeat(64),content:'B'+(++reads)})};
  const start=()=>ed.prepareAgentCommit(root,[tab.path]).ticket;
  const first=start();await ed.finishAgentCommit(first,'unknown');await ed.finishAgentCommit(first,'unknown');
  assert.equal(reads,1);assert.equal(text,'B1');assert.equal(tab.savedContent,text);
  const old=ed.finishAgentCommit(start(),'committed');win.bumpWorkspace();
  assert.deepEqual(Array.from((await old).skipped),[tab.path]);assert.equal(text,'B1');
  const changed=ed.finishAgentCommit(start(),'committed');model.setValue('typed');model.setValue('B1');
  assert.equal((await changed).conflicts[0].path,tab.path);assert.equal(text,'B1');
});

test('Agent commit cancels prior disk checks, ignores reopened tabs and never downgrades a raw baseline',async()=>{
  const {win}=tabWindow(),ed=win.ZanEditor,root=win.state.workspaceRoot='X:/fixture';
  const [,tab]=win.state.tabs, path=tab.path, digest='a'.repeat(64);
  Object.assign(tab,{content:'A',savedContent:'A',digest,rawDigest:digest,bom:false});
  const reads=[];win.zan={invoke:(op)=>new Promise(resolve=>reads.push({op,resolve}))};
  const finish=()=>ed.finishAgentCommit(ed.prepareAgentCommit(root,[path]).ticket,'committed');
  const prior=ed.checkExternalChanges([path]);
  const first=finish();
  assert.deepEqual(reads.map(r=>r.op),['wb_stat_file','wb_read_file']);
  reads[0].resolve({ok:true,path,exists:false});await prior;
  assert.ok(win.state.tabs.includes(tab));
  reads[1].resolve({ok:true,path,content:'B',digest});
  assert.deepEqual(Array.from((await first).skipped),[path]);assert.equal(tab.rawDigest,digest);
  const second=finish(), reopened={...tab,content:'new input',dirty:true};
  win.state.tabs[1]=reopened;
  reads[2].resolve({ok:false,missing:true});
  assert.deepEqual(Array.from((await second).skipped),[path]);
  assert.equal(reopened.content,'new input');assert.ok(win.state.tabs.includes(reopened));
  assert.equal(tab.content,'A');
});

test('workspace symbol search uses declaration tokens, signature types and namespaces',()=>{
  intel.clearWorkspaceIndex();
  const source=`namespace Shop.Billing;
public delegate void Paid(int amount);
public enum State { New, Done }
public interface IInvoice { int Price(int units); }
public class Invoice {
    public Invoice(int id) {}
    public int Price(int units) {return units;}
    public int Price(string code) {return 0;}
    public int Price(
        Dictionary<string, List<int>> rates,
        ref int index) {return index;}
    public T Read<T>(T value) {return value;}
    public string Label {get;set;} public int Quantity;
    public string Note = @"test
    public int FakeMethod(string name) {}
    class Bogus {}";
    // public int FakeComment() {}
}`;
  const find=(query,group)=>intel.searchSymbols(query,Infinity,group);
  intel.indexWorkspaceFile('src/Shop.zan',source);
  intel.indexWorkspaceFile('src/Legacy.zan','namespace Legacy; class Invoice { public int Price(int amount) {return amount;} }');
  assert.equal(find('Invoice.Price').length,4);
  assert.equal(find('invoice.price(int)').length,2);
  assert.equal(find('Shop.Billing.Invoice.Price(int units)')[0].line,7);
  assert.equal(find('Billing.Invoice.Price(str')[0].line,8);
  assert.equal(find('Shop.Billing.Invoice.Price( Dictionary<string,List<int>>,ref int )')[0].line,9);
  assert.equal(find('Invoice.Price(Dictionary<string,List<int>>,int)').length,0);
  assert.equal(find('Shop.Billing.Invoice.Price()').length,0);
  assert.equal(find('Billing.Invoice.Price(string)')[0].type,'int');
  assert.equal(find('IInvoice.Price(int)').length,1);
  assert.equal(find('Shop.Billing.Invoice(int)')[0].kind,'constructor');
  assert.equal(find('Invoice.Read<T>(T)')[0].kind,'method');
  intel.indexWorkspaceFile('src/Box.zan','class Box<T> { public T Read(int n) {return value;} }');
  assert.equal(find('Box<T>.Read(int)').length,1);
  assert.equal(find('Box<U>.Read(int)').length,0);
  intel.indexWorkspaceFile('src/Archive.zan','namespace Archive.Legacy; class Invoice { public int Price(int x) {return 0;} }');
  assert.equal(find('Legacy.Invoice.Price(int)')[0].path,'src/Legacy.zan');
  assert.equal(find('Paid(int)','type')[0].kind,'delegate');
  assert.equal(find('State','type')[0].kind,'enum');
  assert.equal(find('Invoice.Label','property')[0].kind,'property');
  assert.equal(find('Quantity','field')[0].kind,'field');
  assert.equal(find('Price','field').length,0);
  assert.equal(find('Fake').length+find('Bogus').length,0);
  for (const s of find('Shop.Billing.')) assert.equal(source.slice(s.offset,s.offset+s.name.length),s.name);
  const old=find('Shop.Billing.Invoice.Price(string)')[0];
  intel.indexWorkspaceFile('src/Shop.zan','// inserted\r\n'+source);
  assert.equal(intel.resolveSearchSymbol(old).line,9);
  intel.indexWorkspaceFile('src/Shop.zan',source.replace('Price(string code)','Price(int code)'));
  assert.equal(intel.resolveSearchSymbol(old),null);
  assert.equal(find('Shop.Billing.Invoice.Price(int)').length,2);
  const ambiguous=find('Shop.Billing.Invoice.Price(int)')[1];
  intel.indexWorkspaceFile('src/Shop.zan',source);
  assert.equal(intel.resolveSearchSymbol(ambiguous),null);
  intel.clearWorkspaceIndex();
});

test('quick file search separates path, line and UTF-16 column and ranks the file name first',()=>{
  const files=['src/OldApp.zan','src/App.zan','App.zan/Test.zan'];
  const match=window.ZanQuickOpen.fileMatches;
  assert.deepEqual(match(files,'App.zan:21:12').map(x=>[x.name,x.line,x.column]),[['App.zan',21,12],['OldApp.zan',21,12],['Test.zan',21,12]]);
  assert.equal(match(files,'src\\APP.zan:4')[0].column,1);
  assert.equal(match(files,'src/App.zan')[0].line,undefined);
});
function methodWorkspace() {
  genericWorkspace();
  intel.indexWorkspaceFile('Tools.zan',`class Tools {
    public static T Pick<T>(T value) { return value; }
    public static T First<T>(List<T> items) { return items[0]; }
    public static T Both<T>(T left, T right) { return left; }
    public static U Right<T,U>(T left, U right) { return right; }
    public static T From<T>(T[] values) { return values[0]; }
    public static T Value<T>(Dictionary<string,List<T>> groups) { return groups["a"][0]; }
    public static T Convert<T>(T value, int id) { return value; }
    public static Invoice Convert<T>(T value, string name) { return new Invoice(); }
    public static T Build<T>() { return null; }
    public static T Tie<T>(T value) { return value; }
    public static Invoice Tie(Order value) { return new Invoice(); }
    private static T Hidden<T>(T value) { return value; }
}
class Factory<X> {
    public X Get<T>(X left, T right) { return left; }
    public T Other<T>(X left, T right) { return right; }
}`);
}

test('project method inference follows nested arguments, explicit lists, arrays, var and class bindings',()=>{
  methodWorkspace();
  const labels=(expr,type='Invoice')=>intel.provideCompletions(monaco,...genericAt(expr,'',type),[]).suggestions.map(s=>s.label);
  for(const [expr,type] of [
    ['Tools.Pick(lookup).'],['Tools.Pick<Invoice>(lookup).'],['var bill = Tools.Pick<Invoice>(lookup); bill.'],
    ['Tools.First(lookup).','List<Invoice>'],['Tools.From(lookup).','Invoice[]'],
    ['Tools.Value(lookup).','Dictionary<string,List<Invoice>>'],['Tools.Build<Invoice>().'],
    ['Tools.Pick(Tools.Right<Order,Invoice>(new Order(), lookup)).'],
    ['Tools.Pick<List<Invoice>>(lookup)[0].','List<Invoice>'],
    ['lookup.Other(new Order(), new Invoice()).','Factory<Order>'],
    ['Tools.Convert(new Order(), text).'],['Tools.\n    Pick(\n        lookup\n    ).']
  ]) assert.deepEqual(labels(expr,type),['Pay'],expr);
  assert.ok(labels('lookup.Get(new Order(), new Invoice()).','Factory<Order>').includes('Total'));
  assert.ok(labels('Tools.Convert(new Order(), number).').includes('Total'));
  assert.ok(labels('Tools.Tie<Order>(new Order()).').includes('Total'));
});

test('generic hints, hover and definitions display the concrete call without mutating declarations',()=>{
  methodWorkspace();
  const hints=body=>intel.provideSignatureHelp(monaco,...genericAt(body,'','Invoice')).value;
  const both=hints('Tools.Both(lookup, ');
  assert.equal(both.activeSignature,0);assert.equal(both.activeParameter,1);
  assert.equal(both.signatures[0].label,'Invoice Tools.Both<Invoice>(Invoice left, Invoice right)');
  assert.equal(hints('Tools.Right<Order,Invoice>(').signatures[0].parameters[1].label,'Invoice right');
  assert.equal(hints('Tools.Both(Tools.Right<Order,Invoice>(new Order(), lookup), ').activeParameter,1);
  const args=genericAt('Tools.','Convert(new Order(), text)','Invoice');
  assert.deepEqual(intel.definitionAt(...args).map(m=>[m.path,m.line]),[['Tools.zan',9]]);
  assert.match(intel.provideHover(monaco,...args).contents[0].value,/Invoice Tools.Convert<Order>\(Order value, string name\)/);
  assert.equal(intel.searchSymbols('Tools.Convert<T>(T,string)').length,1);
  assert.equal(hints('Tools.Both(').signatures[0].label,'T Tools.Both<T>(T left, T right)');
  const item=(name,tail='')=>intel.provideCompletions(monaco,...genericAt('Tools.',tail),[]).suggestions.find(x=>x.label===name);
  assert.equal(item('Build').insertText,'Build<${1:T}>()$0');
  assert.equal(item('Pick').insertText,'Pick($1)$0');
  assert.equal(item('Pick','<Invoice>(lookup)').insertText,'Pick');
});

test('generic inference leaves unknown, conflicting, ambiguous and inaccessible calls unresolved',()=>{
  methodWorkspace();
  const calls=['Tools.Pick(missing)','Tools.Both(lookup,new Order())','Tools.Pick<Order>(lookup)',
    'Tools.Pick<Invoice,Order>(lookup)','Tools.Build()','Tools.First(lookup)','Tools.Hidden(lookup)',
    'Tools.Convert(lookup,true)','Tools.Tie(new Order())','Tools.Tie(missing)','Tools.Pick<Invoice>(missing)'];
  for(const expr of calls) assert.deepEqual(intel.provideCompletions(monaco,...genericAt(expr+'.','','Invoice'),[]).suggestions.map(s=>s.label),[],expr);
  intel.indexWorkspaceFile('Invalid.zan',`class Bad { void Run(Invoice lookup) { ${calls.join('; ')}; } }`);
  for(const m of window.ZanRelations.list('Tools.zan').filter(x=>x.symbol.kind==='method')) assert.equal(m.incoming.length,0,m.symbol.name);
});

test('generic graph unifies physical declarations across instances and records type arguments and nested calls',()=>{
  methodWorkspace();
  const rel=window.ZanRelations;
  intel.indexWorkspaceFile('Use.zan',`class Use {
    void Run(Order item, Invoice bill, List<Invoice> bills, Factory<Order> f) {
        Tools.Pick(item).Total(1);
        var current = Tools.Pick<Invoice>(bill); current.Pay();
        Tools.First(bills).Pay();
        Tools.Pick(Tools.Right<Order, Invoice>(item,bill)).Pay();
        f.Get(item,bill).Total(2);
        Tools.Convert(item,1).Total(3);
        Tools.Convert(item,"x").Pay();
    }
}`);
  const methods=(path,name)=>rel.list(path+'.zan').filter(x=>x.symbol.name===name);
  const pick=methods('Tools','Pick')[0];
  assert.equal(pick.symbol.ret,'T');assert.equal(pick.incoming.length,3);
  for (const [line,column,type] of [[3,16,'Order'],[4,30,'Invoice'],[6,16,'Invoice']]) {
    const hit=rel.at({path:'Use.zan',line,column});
    assert.equal(hit.symbol,pick.symbol);assert.equal(hit.resolvedSymbol.ret,type);
  }
  assert.deepEqual(methods('Tools','Convert').map(m=>m.incoming.length),[1,1]);
  assert.equal(methods('Order','Total')[0].incoming.length,3);
  assert.equal(methods('Invoice','Pay')[0].incoming.length,4);
  assert.equal(rel.at({path:'Use.zan',line:4,column:36}).symbol.name,'Invoice');
  const graph=window.ZanProjectMap.build(rel.projectCalls(),'method');
  const picks=graph.nodes.filter(n=>n.symbol.name==='Pick');
  assert.equal(picks.length,1);
  assert.equal(picks[0].incoming.length,3);
  const run=graph.nodes.find(n=>n.symbol.owner==='Use' && n.symbol.name==='Run');
  assert.deepEqual(run.to.get(picks[0]).sites.map(c=>c.site.line),[3,4,6]);
  assert.match(window.ZanArchitecture.summarize(),/Tools\.Pick<T>\(T\)/);
});


test('interface generation skips method type parameters while still implementing ordinary members',()=>{
  const rel=window.ZanRelations;rel.clear();
  rel.update('src/IApi.zan','interface IApi { T Pick<T>(T value); int Size(); }');
  const source='class Api : IApi {\n}';
  rel.update('src/Api.zan',source);
  const edit=window.ZanActions.implement('src/Api.zan',source,1,8);
  assert.match(edit.text,/int Size\(\)/);assert.doesNotMatch(edit.text,/Pick/);
});


test('server rename follows the full interface contract and rejects omissions and unrelated declarations',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const path='Contract.zan',source=`interface IFee { int Price(int n); }
class First : IFee { public int Price(int n) { return n; } }
class Second : IFee { public int Price(int n) { return n; } }
class Shop {
  int Pay(IFee fee, First one, Second two) { return fee.Price(1)+one.Price(2)+two.Price(3); }
  int Price(int n) { return n; }
}`;
  intel.indexWorkspaceFile(path,source);
  const {text,positions}=window.ZanRelations.tokenize(path,source);
  const sites=positions.filter((p,i)=>text[i]==='Price');
  const check=(indices,origin=1)=>window.ZanWorkspace.checkRenameCoverage([{path,edits:indices.map(i=>({
    range:{start:{line:sites[i].line-1,character:sites[i].column-1}}
  }))}],sites[origin],'Price','Cost');
  const all=[0,1,2,3,4,5];
  for(const i of all) assert.doesNotThrow(()=>check(all,i));
  for(const i of [0,2,3,4,5]) assert.throws(()=>check(all.filter(n=>n!==i)),/遗漏/);
  assert.throws(()=>check([...all,6]),/其他声明/);
});

test('server rename checks lexical identity, capture, and type / constructor coverage',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const path='Box.zan',source=`class Box {
  public Box(int id) {}
  int Read(int count) { int total = count; return total; }
  int Another(int count) { return count; }
}
class Use { Box Make() { return new Box(1); } }`;
  intel.indexWorkspaceFile(path,source);
  const {text,positions}=window.ZanRelations.tokenize(path,source);
  function check(name,newName,indices,origin=0){
    const sites=positions.filter((p,i)=>text[i]===name);
    window.ZanWorkspace.checkRenameCoverage([{path,edits:indices.map(i=>({
      range:{start:{line:sites[i].line-1,character:sites[i].column-1}}
    }))}],sites[origin],name,newName);
  }
  assert.doesNotThrow(()=>check('count','amount',[0,1],1));
  assert.throws(()=>check('count','amount',[0]),/遗漏/);
  assert.throws(()=>check('count','amount',[0,1,3]),/其他声明/);
  assert.throws(()=>check('count','total',[0,1]),/名称/);
  for(const i of [0,1,2,3]) assert.doesNotThrow(()=>check('Box','Crate',[0,1,2,3],i));
  assert.throws(()=>check('Box','Crate',[0,2,3]),/遗漏/);
  assert.throws(()=>check('Box','Crate',[0,1,2]),/遗漏/);
});

test('server rename prevents bare member capture without rejecting qualified or out-of-scope sites',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  function check(expr,decl='public int Count;'){
    const path='Stock.zan',source=`class Stock { ${decl} int Read(int total) { ${expr} } }`;
    intel.indexWorkspaceFile(path,source);
    const {text,positions}=window.ZanRelations.tokenize(path,source);
    const sites=positions.filter((p,i)=>text[i]==='Count');
    window.ZanWorkspace.checkRenameCoverage([{path,edits:sites.map(p=>({
      range:{start:{line:p.line-1,character:p.column-1}}
    }))}],sites[0],'Count','total');
  }
  assert.throws(()=>check('return Count;'),/遮蔽/);
  assert.throws(()=>check('return Count();','int Count() { return 1; }'),/遮蔽/);
  assert.doesNotThrow(()=>check('return this.Count;'));
  assert.doesNotThrow(()=>check('return this.Count();','int Count() { return 1; }'));
  assert.doesNotThrow(()=>check('return new Stock { Count = total }.Count;'));
  assert.doesNotThrow(()=>check('return 1; } int Other() { { int total = 2; } return Count;'));
});

test('offline workspace refuses entry points, name capture and unresolved call sites',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const w=window.ZanWorkspace,r=window.ZanRelations,path='src/Tools.zan';
  const source='class Tools { public static void Main() {} public static int Twice(int amount) { int result = amount * 2; return result; } }';
  intel.indexWorkspaceFile(path,source);
  const at=word=>({path,line:1,column:1+source.indexOf(word)});
  assert.throws(()=>w.localRename(at('Main'),'Main','Run'),/语言服务/);
  assert.throws(()=>w.localRename(at('result'),'result','amount'),/名称|冲突/);
  assert.throws(()=>w.appendParameter(at('Twice'),'result','int','2'),/同名/);
  assert.throws(()=>w.appendParameter(at('Twice'),'flag','bool','2'),/字面量/);
  const call=expr=>intel.indexWorkspaceFile('Calls.zan',`class Calls { void Use() { ${expr}; } }`);
  call('Tools.Twice(Tools.Twice(3))');
  assert.equal(r.at(at('Twice')).incoming.length,2);
  const plans=w.appendParameter(at('Twice'),'flag','bool','true');
  assert.equal(plans.length,2);assert.match(plans[1].rows[0].after,/Twice\(Tools.Twice\(3, true\), true\)/);
  call('Tools.Twice(3); Tools.Twice()');
  assert.throws(()=>w.appendParameter(at('Twice'),'flag','bool','false'),/未确认|不支持/);
  assert.throws(()=>w.localRename(at('Twice'),'Twice','DoublePrice'),/同名/);
  call('Tools.Twice(3); Tools.Twice("x")');
  assert.equal(r.at(at('Twice')).incoming.length,1);
  assert.throws(()=>w.appendParameter(at('Twice'),'flag','bool','true'),/未确认/);
});

test('appendParameter supports overloads, generics, inheritance contracts and delegate bindings',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const w=window.ZanWorkspace;
  const apply=plan=>{
    const lines=plan.source.split(/\r?\n/), byLine=new Map();
    for(const e of plan.edits){
      const l=e.range.start.line;
      if(!byLine.has(l)) byLine.set(l,[]);
      byLine.get(l).push(e);
    }
    for(const [l,edits] of byLine){
      let s=lines[l];
      for(const e of edits.sort((a,b)=>b.range.start.character-a.range.start.character))
        s=s.slice(0,e.range.start.character)+e.newText+s.slice(e.range.end.character);
      lines[l]=s;
    }
    return lines.join('\n');
  };
  // 1. Overloads: updates only target overload and rejects signature collisions or ambiguous calls
  const svc='class Svc {\n  public static void Work(int n) {}\n  public static void Work(string s) {}\n  public static void Work(int n, int extra) {}\n}';
  const app='class App {\n  void Run() { Svc.Work(1); Svc.Work("hi"); Svc.Work(2, 3); }\n}';
  intel.indexWorkspaceFile('Svc.zan',svc);
  intel.indexWorkspaceFile('App.zan',app);
  const workAt={path:'Svc.zan',line:2,column:svc.split('\n')[1].indexOf('Work')+1};
  assert.throws(()=>w.appendParameter(workAt,'more','int','9'),/重载签名冲突/);
  const overloadPlans=w.appendParameter(workAt,'flag','bool','true');
  assert.equal(overloadPlans.length,2);
  assert.match(apply(overloadPlans.find(p=>p.path==='Svc.zan')),/Work\(int n, bool flag\)[\s\S]*Work\(string s\)/);
  assert.match(apply(overloadPlans.find(p=>p.path==='App.zan')),/Svc\.Work\(1, true\); Svc\.Work\("hi"\); Svc\.Work\(2, 3\);/);
  intel.indexWorkspaceFile('App.zan','class App { void Run() { Svc.Work(unknown); } }');
  assert.throws(()=>w.appendParameter(workAt,'flag','bool','true'),/未确定重载|歧义|未确认/);

  // 2. Generics: generic class and generic method with inferred & explicit type arguments
  intel.clearWorkspaceIndex();
  const box='class Box<T> {\n  public T Put(T item) { return item; }\n  public static U Pick<U>(U val) { return val; }\n}';
  const gApp='class App {\n  void Run(Box<int> b) { b.Put(7); Box<int>.Pick(1); Box<int>.Pick<string>("ok"); }\n}';
  intel.indexWorkspaceFile('Box.zan',box);
  intel.indexWorkspaceFile('App.zan',gApp);
  const putAt={path:'Box.zan',line:2,column:box.split('\n')[1].indexOf('Put')+1};
  assert.throws(()=>w.appendParameter(putAt,'T','int','0'),/冲突/);
  const putPlans=w.appendParameter(putAt,'count','int','1');
  assert.match(apply(putPlans.find(p=>p.path==='Box.zan')),/Put\(T item, int count\)/);
  assert.match(apply(putPlans.find(p=>p.path==='App.zan')),/b\.Put\(7, 1\);/);
  const pickAt={path:'Box.zan',line:3,column:box.split('\n')[2].indexOf('Pick')+1};
  assert.throws(()=>w.appendParameter(pickAt,'U','int','0'),/冲突/);
  const pickPlans=w.appendParameter(pickAt,'tag','string','"v1"');
  assert.match(apply(pickPlans.find(p=>p.path==='Box.zan')),/Pick<U>\(U val, string tag\)/);
  assert.match(apply(pickPlans.find(p=>p.path==='App.zan')),/Box<int>\.Pick\(1, "v1"\); Box<int>\.Pick<string>\("ok", "v1"\);/);

  // 3. Inheritance contracts: interface + abstract base + concrete override
  intel.clearWorkspaceIndex();
  const iface='interface IWorker { int Run(int x); }';
  const base='abstract class BaseWorker : IWorker { public abstract int Run(int x); }';
  const impl='class FastWorker : BaseWorker { public override int Run(int v) { int local = v; return local; } }';
  const cApp='class App { int Go(IWorker iw, BaseWorker bw, FastWorker fw) { return iw.Run(1) + bw.Run(2) + fw.Run(3); } }';
  intel.indexWorkspaceFile('IWorker.zan',iface);
  intel.indexWorkspaceFile('BaseWorker.zan',base);
  intel.indexWorkspaceFile('FastWorker.zan',impl);
  intel.indexWorkspaceFile('App.zan',cApp);
  const runAt={path:'IWorker.zan',line:1,column:iface.indexOf('Run')+1};
  assert.throws(()=>w.appendParameter(runAt,'local','int','0'),/同名/);
  const cPlans=w.appendParameter(runAt,'fast','bool','true');
  assert.equal(cPlans.length,4);
  assert.match(apply(cPlans.find(p=>p.path==='IWorker.zan')),/Run\(int x, bool fast\);/);
  assert.match(apply(cPlans.find(p=>p.path==='BaseWorker.zan')),/Run\(int x, bool fast\);/);
  assert.match(apply(cPlans.find(p=>p.path==='FastWorker.zan')),/Run\(int v, bool fast\)/);
  assert.match(apply(cPlans.find(p=>p.path==='App.zan')),/iw\.Run\(1, true\) \+ bw\.Run\(2, true\) \+ fw\.Run\(3, true\)/);

  // 4. Delegate bindings: lambda calls, method-group forwarding lambdas, receiver shadowing & -= rejection
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Clock.zan','public delegate void Notice(int value);\nclass Clock { public event Notice Tick; public Notice Done; public void On(Notice cb) {} }');
  const listener='class Listener {\n  public static void Show(int value) {}\n  public void Print(int listener) {}\n  static void Setup(Clock c, Listener listener) {\n    c.Tick += Listener.Show;\n    c.Tick += (int n) => { Show(n); };\n    c.Done = Show;\n    c.On(listener.Print);\n  }\n}';
  intel.indexWorkspaceFile('Listener.zan',listener);
  const showAt={path:'Listener.zan',line:2,column:listener.split('\n')[1].indexOf('Show')+1};
  const dPlans=w.appendParameter(showAt,'verbose','bool','true');
  const newListener=apply(dPlans.find(p=>p.path==='Listener.zan'));
  assert.match(newListener,/Show\(int value, bool verbose\)/);
  assert.match(newListener,/c\.Tick \+= \(value\) => Listener\.Show\(value, true\);/);
  assert.match(newListener,/c\.Tick \+= \(int n\) => \{ Show\(n, true\); \};/);
  assert.match(newListener,/c\.Done = \(value\) => Show\(value, true\);/);
  const printAt={path:'Listener.zan',line:3,column:listener.split('\n')[2].indexOf('Print')+1};
  const pPlans=w.appendParameter(printAt,'level','int','2');
  assert.match(apply(pPlans.find(p=>p.path==='Listener.zan')),/c\.On\(\(_p1\) => listener\.Print\(_p1, 2\)\);/);
  intel.indexWorkspaceFile('Listener.zan',listener.replace('c.Done = Show;','c.Tick -= Show;'));
  assert.throws(()=>w.appendParameter(showAt,'verbose','bool','true'),/退订/);
});

test('workspace replacement respects Unicode word edges, UTF-16 columns, CRLF, filters and literal text',()=>{
  const docs=[{path:'src/App.zan',source:'// 标题\r\n"🌱"; Foo(); /* Foo */ Foo();\r\n"Foo"; // Foo\r\n中文Foo文 FooBar Foo'},
    {path:'test/App.zan',source:'Foo'}, {path:'src/App.txt',source:'Foo'}];
  const [plan,...others]=window.ZanWorkspace.replacements(docs,{query:'Foo',replacement:'$1',wholeWord:true,codeOnly:true,filter:'SRC\\'});
  assert.equal(others.length,0);
  assert.deepEqual(plan.edits.map(e=>[e.range.start.line,e.range.start.character]),[[1,6],[1,23],[3,14]]);
  assert.deepEqual(plan.rows.map(r=>r.after),['"🌱"; $1(); /* Foo */ $1();','中文Foo文 FooBar $1']);
});

test('SDK generic references share counts and keep concrete return types, rejecting conflicting arguments',t=>{
  intel.clearWorkspaceIndex();t.after(()=>{intel.clearWorkspaceIndex();intel.createSdkIndex().publish()});
  const sdk=intel.createSdkIndex();sdk.add('/sdk/Api.zan','public class Api { public static T Pick<T>(T value) {return value;} }');sdk.publish();
  const path='Test.zan',r=window.ZanRelations;
  intel.indexWorkspaceFile(path,'class Test { void Run() {\nApi.Pick(1);\nApi.Pick<string>("hi");\nApi.Pick<int>(true);\n} }');
  const at=line=>r.libraryAt({path,line,column:5});
  assert.equal(at(2).incoming.length,2);assert.equal(at(3).incoming.length,2);
  assert.equal(at(2).symbol.ret,'int');assert.equal(at(3).symbol.ret,'string');assert.equal(at(4),null);
});

test('project calls distinguish exact overloads, legal integer widening and incompatible arguments',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  intel.indexWorkspaceFile('Sink.zan','class Sink { public void Set(int n) {} public void Set(long n) {} public void Next(long n) {} public void Print(string text) {} }');
  intel.indexWorkspaceFile('Use.zan','class Use { void Run(Sink sink) { sink.Set(42); sink.Next(0x10); sink.Print(1); sink.Set(3.14); sink.Next(true); } }');
  const outgoing=window.ZanRelations.list('Use.zan').find(e=>e.symbol.name==='Run').outgoing;
  assert.deepEqual(outgoing.map(e=>e.callee.name+e.callee.signature),['Set(int)','Next(long)']);
});

test('inline paused values are scoped to the current source, frame and viewport with no extra evaluation',()=>{
  const {file,create}=debugFixture(),edited=new Set(),source=window.ZanRelations.sourceOf(file);
  let active=true;
  const inspector=create(undefined,()=>active,edited),values=(path=file,text=source,endLineNumber=24)=>inspector.inlineValues(path,{startLineNumber:1,endLineNumber},text);
  assert.deepEqual(values(),[{line:20,label:'adjustment = 1'}]);assert.deepEqual(values(file,source,19),[]);
  assert.deepEqual(values('Other.zan'),[]);assert.deepEqual(values(file,source+' '),[]);
  edited.add(file);assert.deepEqual(values(),[]);edited.clear();active=false;assert.deepEqual(values(),[]);
});


test('native numeric aliases and Console expose actual overloads, never the wrong static context',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const labels=body=>intel.provideCompletions(monaco,...sdkAt(body,''),[]).suggestions.map(x=>x.label);
  for(const [alias,name] of [['int','Int32'],['long','Int64'],['bool','Boolean'],['double','Double']]) {
    const stat=labels(`${alias}.|`),values=labels(`${alias} value; value.|`);
    assert.ok(stat.includes('Parse') && stat.includes('TryParse') && !stat.includes('ToString'),alias);
    assert.deepEqual(values,['ToString']);
    const [target]=intel.definitionAt(...sdkAt(`${alias}.|Parse(path)`,''));
    assert.equal(target.path,`zan-builtin:/${name}.zan`);
    assert.match(intel.sdkFile(target.path).source.split('\n')[target.line-1],/ Parse\(string s\)/);
    assert.deepEqual(intel.definitionAt(...sdkAt(`${alias}.|Parse(false)`,'')),[]);
  }
  assert.ok(labels('int.|').includes('MaxValue'));
  assert.ok(labels('byte[] buf; buf.|').includes('ToStr'));
  assert.ok(!labels('int[] buf; buf.|').includes('ToStr'));
  assert.equal(intel.definitionAt(...sdkAt('Console.|WriteLine(fd)'))[0].signature,'(int value)');
  assert.equal(intel.definitionAt(...sdkAt('Console.|WriteLine(fd.ToString())'))[0].signature,'(string value)');
  const item=intel.provideCompletions(monaco,...sdkAt('Array.|'),[]).suggestions.find(x=>x.label==='Sort');
  assert.equal(item.insertText,'Sort($1)$0');
});

test('aliases share one reference group and distinct Console overloads retain separate exact sites',t=>{
  intel.clearWorkspaceIndex();t.after(()=>intel.clearWorkspaceIndex());
  const r=window.ZanRelations,path='App.zan';
  intel.indexWorkspaceFile(path,`class App { void Run(string text,int n) {
    int.Parse(text); Int32.Parse(text); long.Parse(text); int.Parse(n);
    Console.WriteLine(n); Console.WriteLine(n.ToString()); Console.WriteLine(int.Parse(text));
    int.TryParse(text,out n); int.TryParse(text,n);
    Console.WriteLine(n != null);
} }`);
  const snapshot=r.projectCalls(),sites=(name,signature)=>snapshot.external.filter(e=>e.callee.name===name && e.callee.signature===signature);
  const parse=sites('Parse','(string)').map(e=>r.libraryAt(e.site));
  assert.equal(parse.length,4);assert.equal(parse[0],parse[1]);assert.equal(parse[0],parse[3]);assert.notEqual(parse[0],parse[2]);
  assert.equal(sites('WriteLine','(int)').length,2);assert.equal(sites('WriteLine','(string)').length,1);
  assert.equal(sites('WriteLine','(bool)').length,0);assert.equal(sites('TryParse','(string, out int)').length,1);
  assert.deepEqual(snapshot.unmatched.map(u=>u.site.name),['Parse','TryParse','WriteLine']);
});

test('static SDK property chains honor instance, accessibility and shadowing',t=>{
  intel.clearWorkspaceIndex();t.after(()=>{intel.clearWorkspaceIndex();intel.createSdkIndex().publish()});
  const sdk=intel.createSdkIndex();
  sdk.add('/sdk/Views.zan',`namespace Views;
public interface IFile { bool Exists(string path); }
public class Platform { public static IFile Files { get; } private static IFile Hidden { get; } public IFile Local { get; } }`);
  sdk.publish();const r=window.ZanRelations;
  const source=`using Views; class App { void Run(string path, Platform instance) {
    Platform.Files.Exists(path); Platform.Local.Exists(path); instance.Files.Exists(path);
    Platform.Hidden.Exists(path); instance.Local.Exists(path);
} }`;
  intel.indexWorkspaceFile('App.zan',source);
  const lines=()=>r.projectCalls().external.map(e=>[e.site.line,e.site.column]);
  assert.deepEqual(lines(),[[2,20],[3,50]]);
  intel.indexWorkspaceFile('App.zan',source.replace('Platform instance','Platform instance, string Platform'));
  assert.deepEqual(lines(),[[3,50]]);
  intel.indexWorkspaceFile('App.zan',source.replace('void Run','string Platform; void Run'));
  assert.deepEqual(lines(),[[3,50]]);
});

test('unresolved map entries follow library indexing, unsaved edits, callback triggers and drill down',t=>{
  intel.clearWorkspaceIndex();t.after(()=>{intel.clearWorkspaceIndex();intel.createSdkIndex().publish()});
  const r=window.ZanRelations,source=`public delegate void Changed(int n);
class App { public event Changed Tick; void Run() { Tick.Invoke(1); Api.Check(1); Unknown(); var empty=new object(); } }`;
  intel.indexWorkspaceFile('App.zan',source);
  const snapshot=r.projectCalls();
  assert.deepEqual(snapshot.unmatched.map(x=>x.kind),['delegate','qualified','direct','constructor']);
  for(const {site} of snapshot.unmatched) assert.equal(source.slice(site.offset,site.offset+site.name.length),site.name);
  const sdk=intel.createSdkIndex();sdk.add('/sdk/Api.zan','public class Api { public static void Check(int n) {} }');sdk.publish();
  const now=r.projectCalls();assert.equal(now.unmatched.length,3);assert.equal(snapshot.unmatched.length,4);
  for(const level of ['file','method']) {
    const model=window.ZanProjectMap.build(now,level,true);assert.equal(model.unresolved,model.unmatched.length);
  }
  intel.indexWorkspaceFile('App.zan',source.replace('Unknown();',''));
  assert.deepEqual(r.projectCalls().unmatched.map(x=>x.kind),['delegate','constructor']);
});

test('ranking uses earlier related names and preserves precise signatures for key/value APIs',()=>{
  const prior='int result = 1; int later = 2; return ';
  assert.equal(promoted(prior)[0],'result');
  const fields=' static void Submit(string outputPath) {} static void Put(string key,int value) {}';
  assert.equal(promoted('string outPath="p"; string other="q"; Submit(',{fields})[0],'outPath');
  const hit=valueList('int units=1; int noisy=2; Put("units", ',{fields})[0];
  assert.equal(hit.label,'units');assert.match(hit.detail,/匹配参数 value/);
  assert.equal(promoted('string result = "no"; int total = 1; return ')[0],'total');
  const fallback=valueList('int extra=1; int recent=3; store.Pick(');
  assert.equal(fallback[0].label,'recent');assert.ok(!fallback.some(i=>i.preselect));
});


test('semantic colors translate the negotiated legend, preserve delta positions and reject split or lexical spans',()=>{
  const source='int prices = 12; // prices\r\n/* 订单😀 */ Get(prices); "Get"';
  const line=source.split('\n')[1],start=line.indexOf('Get');
  const legend=['class','method','variable'],keywords=new Set(['int']);
  const emit=response=>[...window.ZanWorkspace.semanticTokens(null,legend,source,keywords,response)];
  const tokenTypes=['variable','number','method','class','operator','keyword','futureKind'];
  const data=[0,0,3,3,0, 0,4,6,0,1, 0,7,1,4,0, 0,2,2,1,0, 0,7,6,0,0,
    1,start,3,2,5, 0,4,3,3,0, 0,1,5,0,0, 0,9,3,2,0];
  assert.deepEqual(emit({tokenTypes,data}),[0,4,6,2,0,1,start,3,1,0]);
  assert.deepEqual(emit({data}),[]);
  assert.deepEqual(emit({tokenTypes,data:[0,4,6,6,0, 0,9,2,3,0]}),[]);
  assert.deepEqual(emit({tokenTypes,data:[0,4,6,0,1,0]}),[]);
  assert.deepEqual(emit({tokenTypes,data:[-1,4,6,0,0]}),[]);
});

test('local and server colors share whole names without duplicate ranges or stale buffers',()=>{
  const source=fs.readFileSync(path.join(__dirname,'fixtures/debug-tree.zan.txt'),'utf8');
  const rel=window.ZanRelations,legend=['method','class','variable','property'];
  rel.clear();rel.update('App.zan',source);
  const facts=rel.facts('App.zan',source);
  const paint=(s,remote)=>[...window.ZanWorkspace.semanticTokens(facts,legend,s,new Set(['int','new']),remote)];
  const data=paint(source,{tokenTypes:['class'],data:[14,14,6,0,0]});
  assert.deepEqual(data,paint(source));
  assert.deepEqual(paint('// moved\n'+source),[]);
  const lines=source.split('\n'),prices=[];
  let line=0,col=0,end=0;
  for(let i=0;i<data.length;i+=5){
    const [dl,dc,len,kind]=data.slice(i,i+4);
    line+=dl;col=(dl?0:col)+dc;
    assert.ok(dl||col>=end);end=col+len;
    if(lines[line].slice(col,end)==='prices') prices.push([line+1,legend[kind]]);
  }
  assert.deepEqual(prices,[15,16,17,18,21].map(l=>[l,'variable']));
  rel.clear();
});


test('parallel reads repair one stale document once, then bind all queries to its new version',async()=>{
  const text='class A { /* 编辑😀 */ }',writes=[],reads=[];
  const sync=new Sync('A.zan',async(method,p)=>{
    if(['wb_lsp_open','wb_lsp_change'].includes(method)){
      writes.push(p);
      await new Promise(resolve=>setImmediate(resolve));
      return {ok:true,version:100+writes.length};
    }
    reads.push([method,p.documentVersion]);
    return p.documentVersion===101?{ok:false,staleDocument:true}:{ok:true,method};
  });
  const methods=['wb_lsp_complete','wb_lsp_semantic_tokens','wb_lsp_definition','wb_lsp_inlay_hints'];
  const results=await Promise.all(methods.map(m=>sync.query(m,{path:'A.zan'},text,true,()=>true)));
  assert.deepEqual(results.map(r=>r.method),methods);
  assert.deepEqual(writes,[{path:'A.zan',content:text},{path:'A.zan',content:text}]);
  for(const m of methods) assert.deepEqual(reads.filter(([name])=>name===m).map(r=>r[1]),[101,102]);
});

test('late results after undo, cancellation, closure or edits never trigger a stale write',async()=>{
  for(const action of ['undo','cancel','close','type']){
    let release,valid=true;
    const changes=[];
    const sync=new Sync('A.zan',async(method,p)=>{
      if(method==='read') return new Promise(resolve=>release=resolve);
      changes.push(p);return {ok:true,version:changes.length};
    });
    const read=sync.query('read',{},'A',true,()=>valid);
    while(!release) await new Promise(resolve=>setImmediate(resolve));
    if(action==='cancel') valid=false;
    else if(action==='close') sync.closed=true;
    else {
      await sync.ensure('B',true);
      if(action==='undo') await sync.ensure('A',true);
    }
    const n=changes.length;
    release(action==='undo'?{ok:true}:{ok:false,staleDocument:true});
    assert.equal(await read,null,action);
    assert.equal(changes.length,n,action);
  }
});

test('repeated stale responses stop after one retry and a failed write forces a full snapshot',async()=>{
  const writes=[];let reads=0,fail=false;
  const sync=new Sync('A.zan',async(method,p)=>{
    if(method==='read'){reads++;return {staleDocument:true};}
    writes.push(p);return {ok:!fail,version:writes.length};
  });
  assert.equal(await sync.query('read',{},'one',true,()=>true),null);
  assert.equal(reads,2);
  assert.equal(writes.length,2);
  assert.equal(await sync.ensure('one',true),true);
  fail=true;
  assert.equal(await sync.ensure('two',true),false);
  fail=false;
  assert.equal(await sync.ensure('one',true),true);
  assert.deepEqual(writes.at(-1),{path:'A.zan',content:'one'});
  assert.equal(sync.version,6);
});

test('remote hints and symbol sites require exact UTF-16 anchors in the live code',()=>{
  const source='/* 中文😀 */ var value = Price(42, -3, "Price"); // Price\r\nint listPrice = 2;';
  const tokens=window.ZanRelations.tokenize('A.zan',source);
  const {nameAt,serverHints}=window.ZanWorkspace;
  const pos=(character,line=0)=>({line,character});
  const hint=(offset,kind,label)=>({kind,label,position:pos(offset)});
  const value=source.indexOf('value')+5,price=source.indexOf('Price'),arg=source.indexOf('42');
  const range={startLineNumber:1,startColumn:1,endLineNumber:1,endColumn:source.indexOf('\r')+1};
  assert.ok(nameAt(tokens,pos(price),'Price'));
  for(const bad of [pos(price+1),pos(source.indexOf('"Price')+1),pos(source.lastIndexOf('// Price')+3),pos(8,1),pos(-1),pos(0,99)]){
    assert.ok(!nameAt(tokens,bad,'Price'));
  }
  const valid=[hint(value,1,': int'),hint(arg,2,[{value:'amount:'}]),hint(source.indexOf('-3'),2,'rate:'),hint(source.indexOf('"Price'),2,'memo:')];
  const invalid=[hint(value-1,1,': wrong'),hint(price+5,1,': wrong'),hint(arg+1,2,'split:'),hint(arg,9,'?'),hint(arg,2,{}),
    hint(0,2,'bad:'),hint(NaN,2,'bad:'),null,{kind:2,position:pos(16,1),label:'next line:'}];
  assert.deepEqual(serverHints(tokens,[...valid,...invalid],range).map(h=>h.label),[': int','amount:','rate:','memo:']);
  assert.deepEqual(serverHints(tokens,valid,{...range,startColumn:arg+1,endColumn:arg+1}).map(h=>h.label),['amount:']);
});

const workflowV1 = require('../web/zan-workflow.js');
test('request context groups separate estimates and repeated reads from graph and carried copies',()=>{
  const row={kind:'model',ok:true,run:7,graph:0,tokens:100,cached:10,parts:[{kind:'read'},{kind:'read',repeat:true,reused:true},{kind:'read',carried:true}]};
  const groups=workflowV1.contextRuns([{...row,graph:2},{...row,run:8,parts:[]},{...row,graph:1,estimated:true,cached:0},row]);
  assert.deepEqual([...groups.keys()],[7,8]);
  const {usage,reads,repeated,reused}=groups.get(7);
  assert.deepEqual([usage.calls,usage.tokens,usage.cached,usage.estimated],[3,200,20,100]);
  assert.deepEqual([reads,repeated,reused],[2,1,1]);
  assert.equal(groups.get(8).reads,0);
});
test('local workflow validates the entire recipe and resolved paths before side effects',()=>{
  const recipe={version:1,name:'x',steps:[{op:'search',query:'${needle}'},{op:'open',path:'${file}'}]};
  assert.deepEqual(workflowV1.variables(recipe),['needle','file']);
  const args={needle:'${file}',file:'src/价格.zan'};
  assert.equal(workflowV1.compile(recipe,args).steps[0].query,'${file}');
  for(const file of ['../x.zan','src/../x.zan','/x.zan','C:/x.zan','src\\x.zan','.zan/local-agent/workflows.json','src/.. /x.zan'])
    assert.throws(()=>workflowV1.compile(recipe,{...args,file}),/第 2 步/);
  assert.throws(()=>workflowV1.compile(recipe),/填写参数/);
  assert.throws(()=>workflowV1.compile({...recipe,version:2},args));
  for(const step of [{op:'constructor'},{op:'__proto__'},{op:'safe_exec'},{op:'check',command:'build'},{op:'search',query:'a',minHits:201},{op:'format',path:'config.json'}])assert.throws(()=>workflowV1.validate(step));
});
test('local workflow never guesses an edit location, including overlapping duplicates',()=>{
  assert.throws(()=>workflowV1.uniqueChange('aaa','aa','b'),/不唯一/);
  assert.throws(()=>workflowV1.uniqueChange('x','y','z'),/未找到/);
  assert.deepEqual(workflowV1.uniqueChange('你好a','好',''),{at:1,end:2,text:''});
});
test('local workflow stops between steps, pauses on error and supports single stepping',async()=>{
  const seen=[], steps=[1,2,3];
  const at=await workflowV1.run(steps,0,v=>seen.push(v),()=>seen.length===1);
  assert.equal(at,1);assert.equal(await workflowV1.run(steps,at,v=>seen.push(v),()=>false,true),2);
  await assert.rejects(workflowV1.run(steps,0,v=>{if(v===2)throw Error('stop');seen.push(v)},()=>false));
  assert.deepEqual(seen,[1,2,1]);
});
test('local activity keeps estimates, cache hits, commits and local actions separate',()=>{
  const s=workflowV1.summarize([{kind:'model',tokens:10,cached:5,ok:true},{kind:'model',tokens:15,estimated:true,ok:true},{kind:'tool',name:'open',role:'local',ok:false},{kind:'commit'}]);
  assert.deepEqual([s.calls,s.tokens,s.estimated,s.cached,s.failed,s.commits,s.local],[2,10,15,5,1,1,1]);
});
test('local recipes infer adjacent pairs only within the same task and never import arguments',()=>{
  const W=workflowV1, sample=require('../examples/local-workflow.json');
  assert.equal(W.signature(W.compile(sample,{symbol:'Price',file:'src/Invoice.zan'}).steps),'SOC');
  const first={kind:'tool',role:'coder',task:4,at:100,ok:true,name:'search_code',query:'private'};
  const next={...first,name:'mem_read',path:'secret'};
  const pairs=W.suggest([first,next,{kind:'model'},first,next]);
  assert.equal(pairs.length,1);assert.equal(pairs[0].count,2);
  assert.deepEqual(W.variables(pairs[0].doc),['symbol','file']);
  assert.doesNotMatch(JSON.stringify(pairs),/private|secret/);
  for(const change of [{role:'tester'},{task:8},{at:125000},{ok:false}])assert.deepEqual(W.suggest([first,next,first,{...next,...change}]),[]);
  const run={kind:'run',name:'SOC',ok:true,ms:20};
  const result=W.summarize([run,{...run,ok:false,completed:1}]).runs.get('SOC');
  assert.deepEqual([result.count,result.passed,result.ms,result.stops.get(2)],[2,1,20,1]);
});
test('workflow author tool validates input without running steps or echoing values',()=>{
  const check=require('../tools/check-workflow.cjs');
  const json=JSON.stringify({version:1,name:'change',steps:[{op:'replace',path:'${file}',find:'${old}',text:'${next}'}]});
  assert.deepEqual(check(json),{version:1,variables:['file','old','next'],operations:['replace'],edits:[1]});
  const args={file:'src/A.zan',old:'original',next:'private text'};
  assert.doesNotMatch(JSON.stringify(check(json,args)),/original|private text|A.zan/);
  assert.throws(()=>check(json,{...args,file:'../A.zan'}));
  assert.throws(()=>check(json,{}));
  assert.throws(()=>check(json,{...args,typo:'x'}));
});


test('Markdown keeps literal HTML inert, skips image requests and respects fenced code',()=>{
  const result=window.ZanMarkdown.render(['# AI 方案','', '<script>hello</script>', '', '![图](https://example.org/i)', '',
    '[unsafe](javascript:alert(0)) [url](https://example.org/)','','````zan','```','<b>code</b>','````','','- [x] **Done**'].join('\r\n'));
  assert.doesNotMatch(result,/<script|<img|href="javascript|<b>code/);
  assert.match(result,/&lt;script&gt;hello/);
  assert.match(result,/rel="noopener noreferrer"/);
  assert.match(result,/data-task="done"/);
  assert.match(result,/language-zan">```\n&lt;b&gt;code/);
});
test('Markdown splits only complete blocks and resolves references across sections',()=>{
  const text=['[打开][guide]','',...Array(100).fill('段落\n'),'- [x] 开始',
    ...Array(100).fill('  - 子项'),'', '```zan','## 代码中的标题','```','','# 末章','','[guide]: Next.md'].join('\n');
  const parts=window.ZanMarkdown.sections(text);
  assert.ok(parts.length>=3);
  assert.match(parts[0],/data-local="Next.md"/);
  assert.equal(parts.filter(part=>part.includes('<ul')).length,1);
  assert.match(parts.find(part=>part.includes('<ul')),/<li .*data-task="done">[\s\S]*<\/ul>\s*<\/li>\s*<\/ul>/);
  assert.ok(parts.at(-1).includes(`<h1 data-line="${text.split('\n').indexOf('# 末章')+1}">末章`));
  assert.equal(parts.join(''),window.ZanMarkdown.render(text));
});
test('Long Markdown lists retain numbering, nested items, following blocks and exact lines',()=>{
  const text=['# 清单',...Array.from({length:300},(_,i)=>`${i+8}. 项目 ${i}\n   ${' '.repeat(String(i+8).length)}- 子项 ${i}`),'','# 完成'].join('\n');
  const parts=window.ZanMarkdown.sections(text,true);
  assert.match(parts[0],/<h1 data-line="1">清单/);
  let count=0;
  for(const part of parts.slice(1,-1)){
    const open=part.match(/^<ol [^>]*>/)[0];
    assert.ok(open.includes(`start="${count+8}"`));
    assert.ok(open.includes(`data-line="${count*2+2}"`));
    const items=part.match(/项目 \d+/g);
    assert.equal(items.length,part.match(/子项 \d+/g).length);
    count+=items.length;
    assert.ok(part.trim().endsWith('</ol>'));
  }
  assert.equal(count,300);
  assert.match(parts.at(-1),/<h1 data-line="603">完成/);
});
test('Long Markdown tables keep one header and complete rows in original order',()=>{
  const rows=Array.from({length:250},(_,i)=>`|代码 ${i}|${i}|`);
  const [table,after]=window.ZanMarkdown.sections(['|项目|数量|','|---|---:|',...rows,'','# 末尾'].join('\n'),true);
  assert.match(table.header,/<thead/);
  assert.ok(table.rows.length>1);
  assert.deepEqual(table.widths,[8,6]);
  assert.deepEqual([...table.rows.join('').matchAll(/代码 (\d+)/g)].map(m=>+m[1]),rows.map((_,i)=>i));
  for(const group of table.rows)assert.match(group.trim(),/^<tr [\s\S]*<\/tr>$/);
  assert.match(after,/<h1 data-line="254">末尾/);
});
test('Markdown resolves document-relative links and anchors only inside the project',()=>{
  const resolve=href=>window.ZanMarkdown.localTarget('guide/start.md',href);
  assert.deepEqual(resolve('../docs/Next%20step.md#%E4%B8%AD'),{path:'docs/Next step.md',anchor:'中'});
  assert.deepEqual(resolve('#目录'),{path:'guide/start.md',anchor:'目录'});
  for(const url of ['../../other.md','%2froot.md','//example.org','file:///c:/doc.md','%5cout.md','D:/doc.md','%GG','%00']) assert.equal(resolve(url),null,url);
});
const http=window.ZanHttpReferences;
const keys=sites=>sites.map(s=>s.verb+' '+s.url);
test('HTTP references follow explicit Zan MVC base paths, default Index, absolute routes and exclusions',()=>{
  const res=http.extract('service','Api.zan',`[Route("api/[controller]/[action]")]
class UsersController : ApiController {
    public void Index() {}
    [HttpGet] public void List() {}
    [HttpPost] [Route("points")] public void Update() {}
    [NonAction] [HttpGet] public void Ignore() {}
    [HttpGet] private void Secret() {}
    [HttpGet] protected void Hide() {}
    [Route(variable)] public void Dynamic() {}
}
class Service : Controller { [Route("/health")] public void Check(){} [HttpPost] public void Runtime(){} }
[Route("test")] class Fake { [HttpGet] public void Ignore(){} }`);
  assert.deepEqual(keys(res),['GET /api/users','GET /api/users/index','GET /api/users/list','POST /api/users/points','GET /health']);
  assert.deepEqual([res[2].label,res[2].line,res[2].column],['UsersController.List',4,27]);
});
test('Zan HTTP routing, request dispatch and clients use the visible binding only',()=>{
  const res=http.extract('server','App.zan',`class App {
    void Register(HttpRouter page) { page.Get("/", body); }
    void Other(Store page) { page.Get("/not-http", body); }
    void Web(Router page) { page.PostSync("/api", fn); }
    void Dispatch(HttpRequest req) { string path=req.path;
      if (path=="/api/todos") { if(req.IsGet()) {return;} if(req.IsPost()) {return;} }
      if (path.StartsWith("/api/todos/")) {if(req.IsGet()) {return;}}
    }
    void Use(HttpClient client) {
      { var client=new Store(); client.GetAsync("/not-http"); }
      client.PostJsonAsync("/api/todos",json); HttpClient.GetAsync(host,port,"/api/todos?q=x");
    }
    void End(){ client.GetAsync("/outside"); }
  }`);
  assert.deepEqual(keys(res),['GET /','POST /api','GET /api/todos','POST /api/todos','POST /api/todos','GET /api/todos']);
  assert.deepEqual(res.map(s=>s.role),['server','server','server','server','client','client']);
});
test('Web references ignore dynamic URLs, comments, non-HTTP objects and Vue templates',()=>{
  const res=http.extract('web','App.vue',`<template>fetch('/hidden')</template>
<script setup>
  // fetch('/comment')
  fetch('/api?a=secret#fragment',{headers:{a:'x'},method:'post'});
  axios.get('/api');window.fetch('/test');
  other?.fetch('/wrong'); other.fetch('/wrong'); obj.axios.get('/wrong'); axios.getAsync('/wrong');
  fetch('/dynamic/'+id); fetch(url); fetch('/a',options); fetch('/a',{...opts});
  fetch('https://external.org/api'); fetch('//external.org/api'); fetch('relative');
  const example="fetch('/string')"; const x=\`fetch('/template')\`;fetch(\`/user/\${id}\`);
</script>`);
  assert.deepEqual(keys(res),['POST /api','GET /api','GET /test']);
  assert.deepEqual([res[0].line,res[0].column],[4,3]);
  assert.doesNotMatch(JSON.stringify(res),/secret|fragment/);
  assert.deepEqual(http.extract('web','x.ts',`function fetch(x){} fetch('/local')`),[]);
});
test('HTTP references accept typed axios and explicit configuration, reject overrides and local bindings',()=>{
  const found=http.extract('web','src/Users.ts',`import axios from 'axios';
    axios.get<Result<User[]>>('/users?secret=one');
    axios.request<Result<number>>({data: {method:'POST'},url:'/points',method:'patch'});
    axios({url:'/account#hidden'});
    axios.request({url:'/bad',...config});axios({method:variable,url:'/bad'});
    axios({url:'/bad/'+id}); other.axios({url:'/bad'}); axios.request({url:'/bad',[key]:'get'});
    axios({url:'https://host/hidden'}); axios.get<T + U>('/bad');`);
  assert.deepEqual(keys(found),['GET /users','PATCH /points','GET /account']);
  assert.deepEqual(found.map(s=>s.label),['axios.get','axios.request','axios']);
  assert.doesNotMatch(JSON.stringify(found),/secret|hidden/);
  for(const decl of ['const axios=fake','import axios from "./store"','function use(axios: Store) {}'])
    assert.deepEqual(http.extract('web','a.ts',decl+`;axios.get('/bad')`),[]);
});
test('HTTP groups distinguish same paths on multiple servers and other verbs',()=>{
  const sites=['a','b'].flatMap(p=>http.extract(p,'Api.zan','class Server { void R(HttpRouter r){ r.Get("/shared",response); } }'));
  sites.push(...http.extract('web','app.js',`fetch('/shared');axios.post('/shared',{});fetch('/missing');`));
  const groups=http.group(sites);
  assert.deepEqual(groups.map(r=>r.state),['missing','multiple','verb']);
  assert.equal(groups[2].servers.length,0);
  assert.deepEqual(groups[2].alternatives[0].servers.map(s=>s.project),['a','b']);
});

function responseEvidence(body,client,extra=[]) {
  const src=`[Route("api")] class TestController : ApiController { [HttpGet] public void List(){ ${body} } }`;
  return http.group([...http.extract('service','src/Test.zan',src),...http.extract('web','src/app.ts',client),...extra])[0];
}
const payload='JsonValue o=JsonValue.NewObject(); o.PutInt("points", 37); o.PutBool("enabled", true);';
test('HTTP JSON fields join the actual returned object to fetch reads, including aliases, shadowing and primitive type annotations',()=>{
  const r=responseEvidence(payload+' JsonValue unused=JsonValue.NewObject();unused.PutStr("hidden","private");this.Json(o.ToJson());',`
    const res=await fetch('/api/list?token=secret');
    const user=await res.json();
    const alias=user;
    { const user=other; show(user.wrong); }
    const value: string=alias.points;
    const {enabled:active}=user;
    show(user?.['Points']);
    user.local = 1; user.helper(); other.user.wrong;
    function otherUser(user){ return user.wrong; }`);
  const fields=r.fields;
  assert.equal(fields.risks,2);
  assert.deepEqual(fields.rows.map(row=>row.name),['points','Points','enabled']);
  assert.deepEqual(fields.rows.map(row=>row.reason),['类型不同','大小写不同，服务端为 points','同名读写']);
  assert.equal(fields.rows[0].write.field.type,'number');
  assert.equal(fields.rows[0].reads[0].field.type,'string');
  assert.equal(fields.rows[0].reads[0].field.line,6);
  assert.doesNotMatch(JSON.stringify(r),/wrong|private|hidden|secret/);
  const review=window.ZanHttpReview.create();review.track(r);
  for (const s of window.ZanHttpReview.sites(r)) review.mark(r,s,true);
  assert.ok(review.status(r).pending);
});
test('HTTP response keys offer a unique same-level spelling without joining missing reads or copying defaults',()=>{
  const server=`JsonValue o=JsonValue.NewObject();o.PutInt("reward_points",37);o.PutStr("user_id","PRIVATE");this.Ok(o.ToJson());`;
  const js=`const a=await (await fetch('/api/list?token=PRIVATE')).json();
    const points=a.data?.rewardPoints ?? 'PRIVATE_DEFAULT';
    const {data:{userID:id='PRIVATE_DEFAULT'}}=a;show(a.data.reward_points);show(a.data.rewardPoints);`;
  const r=responseEvidence(server,js), f=r.fields;
  assert.equal(f.risks,2);
  const [reward,uid]=f.rows;
  assert.equal(reward.candidate.name,'data.reward_points');
  assert.equal(uid.candidate.name,'data.user_id');
  assert.equal(reward.candidate.write.field.name,'reward_points');
  assert.equal(reward.write,undefined);
  assert.equal(reward.reason,'命名格式不同，候选输出为 data.reward_points');
  assert.equal(reward.reads[0].field.column,js.split('\n')[1].indexOf('rewardPoints')+1);
  assert.deepEqual(reward.reads.map(r=>!!r.field.defaulted),[true,false]);
  assert.equal(uid.defaulted,true);
  const exact=f.rows.find(row=>row.name==='data.reward_points');
  assert.equal(exact.reads.length,1); assert.ok(!exact.candidate && !exact.risk);
  const summary=window.ZanHttpReview.create().summary(r,false);
  assert.match(summary,/data.rewardPoints · 命名格式不同.*读 web\/src\/app.ts:2:.*候选写入 service\/src\/Test.zan:1:.*存在默认值/);
  assert.doesNotMatch(JSON.stringify(r)+summary,/PRIVATE|token=/);
  const fixed=responseEvidence(server,js.replaceAll('rewardPoints','reward_points').replaceAll('userID','user_id'));
  assert.equal(fixed.fields.risks,0);
  assert.ok(fixed.fields.rows.every(row=>!row.candidate));
});
test('HTTP response check flags the actual JS expression that hides a nonzero score behind a default',()=>{
  const body='JsonValue o=JsonValue.NewObject();o.PutInt("reward_points",37);this.Ok(o.ToJson());';
  const old=model=>model.data.rewardPoints ?? 0;
  const fixed=model=>model.data.reward_points ?? 0;
  for (const [read,risk] of [[old,1],[fixed,0]]) {
    const code=`const model=await (await fetch('/api/list')).json(); const displayed=${String(read).split('=>')[1]};`;
    const fields=responseEvidence(body,code).fields;
    assert.equal(fields.risks,risk);assert.equal(fields.rows[0].defaulted,true);
    const values=[{reward_points:37},{reward_points:0},{}].map(data=>read({data}));
    assert.deepEqual(values,risk?[0,0,0]:[37,0,0]);
  }
});
test('HTTP response name hints exclude ambiguous, incomplete, unrelated, wrong-level and generated keys',()=>{
  const one=`JsonValue o=JsonValue.NewObject();o.PutInt("reward_points",1);`;
  const js=`const data=await (await fetch('/api/list')).json();show(data.rewardPoints);`;
  const r=responseEvidence(one+'this.Json(o.ToJson());',js);
  const multiple=responseEvidence(one+'this.Json(o.ToJson());',js,[{...r.servers[0],project:'other'}]);
  const collision=responseEvidence(one+'o.PutInt("reward-points",1);this.Json(o.ToJson());',js);
  const wrong=responseEvidence(one+'this.Ok(o.ToJson());',js);
  assert.equal(wrong.fields.rows[0].reason,'请核对 data 层级');
  const partial=http.group([...r.servers,...r.clients],[],[],false)[0];
  const clipped=http.group([...r.servers,{...r.clients[0],limited:true}])[0];
  for(const route of [multiple,collision,wrong,partial,clipped,responseEvidence(one+'this.Json(o.ToJson());',js.replace('rewardPoints','oldRewardPoints')),
    responseEvidence(one+'this.Json(o.ToJson());',js.replace('rewardPoints','re_wardpoints')),
    responseEvidence(one+'o.PutInt(name,2);this.Json(o.ToJson());',js),
    responseEvidence(one+'this.Json(o.ToJson());',js.replace('/api/list','/api/other'))]) {
    assert.ok(!route.fields.rows.some(row=>row.candidate),route.key);
  }
  assert.equal(collision.fields.risks,1);
  assert.equal(partial.fields.risks,1);
});
test('HTTP response name hints follow explicit entity and column evidence with same-server ownership',()=>{
  const server=`[Route("user")] class UsersController : ApiController {
    [HttpGet] public void Show(User user){JsonValue o=JsonValue.NewObject();o.PutInt("score", user.Points);this.Ok(o.ToJson());}
  }`;
  const model=`[Table(Name="users")] class User { [Column(Name="credits")] public int Points; }`;
  const js=`const res=await axios.get('/user/show');show(res.data.data.points,res.data.data.credits);`;
  const zan=`class A { async void Load(HttpClient h){string s=await h.GetAsync("/user/show");JsonValue j=JsonValue.Parse(s);j.PathInt("data.points",47);} }`;
  const run=(src,owner='api')=>{
    const items=[http.analyze('api','src/Api.zan',src),http.analyze(owner,'src/Model.zan',model),http.analyze('web','page.ts',js),http.analyze('desktop','src/Page.zan',zan)];
    return http.group(items.flatMap(i=>i.sites),items.flatMap(i=>i.models))[0];
  };
  const r=run(server),[member,column]=r.fields.rows;
  assert.equal(member.candidate.via,'实体成员');assert.equal(column.candidate.via,'列标注');
  assert.equal(column.candidate.name,'data.score');assert.equal(member.candidate.model.mapping,'users.credits');
  assert.equal(member.reads.length,2);assert.equal(member.reads[1].field.defaulted,true);
  assert.equal(window.ZanHttpReview.models(r).length,1);
  assert.ok(!run(server,'other').fields.rows.some(row=>row.candidate));
  const ambiguous=run(server.replace('this.Ok','o.PutInt("balance", user.Points);this.Ok'));
  assert.ok(!ambiguous.fields.rows.some(row=>row.candidate));
});
test('HTTP JSON fields distinguish Axios transport data, MVC data, direct Json and same-file TypeScript shapes',()=>{
  const client=`interface User { points: number; enabled: string }
    type Result = {data: User, code: number};
    const {data:body}=await axios.get<Result>('/api/list');
    const record=body.data;
    view(record.points,record.enabled,body.code,body.msg,body.traceId,body.points);`;
  const r=responseEvidence(payload+' this.Ok(o.ToJson());',client);
  assert.deepEqual(r.fields.rows.map(f=>[f.name,f.reason]),[
    ['data.enabled','类型不同'],['points','请核对 data 层级'],['data.points','同名读写']]);
  const raw=responseEvidence(payload+'this.Json(o.ToJson());',`const user=(await axios.get('/api/list')).data; show(user.points);`);
  assert.equal(raw.fields.risks,0);
  assert.equal(raw.fields.rows[0].reason,'同名读写');
});
test('HTTP JSON fields follow SDK JsonWriter and HttpResponse.Json dispatch with accurate UTF16 offsets',()=>{
  const body='JsonWriter w = new JsonWriter(); w.WriteStartObject();w.WriteProperty("uid",this.Ctx().Uid());w.WriteProperty("points", 37);w.WriteEndObject();this.Ok(w.ToJson());';
  const client=`const u=await (await fetch('/api/list')).json(); /* 中文😀 */ show(u.data.points);`;
  const r=responseEvidence(body,client);
  const row=r.fields.rows.find(f=>f.name==='data.points');
  assert.equal(row.write.field.type,'number');
  assert.equal(row.reads[0].field.column,client.indexOf('points')+1);
  const dispatch=http.extract('api','src/Server.zan',`void Run(HttpRequest req) { string path=req.path; if(path=="/api/list"){ if(req.IsGet()){ ${payload} return HttpResponse.Json(o.ToJson()); } } }`);
  assert.deepEqual(dispatch[0].response.fields.map(f=>f.name),['points','enabled']);
});
test('HTTP JSON fields avoid absence claims for dynamic keys, escaped objects, conditional writes, unrelated responses and duplicate services',()=>{
  const js=`const res=await axios.get('/api/list'); show(res.data.unknown);`;
  for (const op of ['o.PutInt(name,2);','if(x) o.PutInt("n",3);','extend(o);','JsonValue copy=o;',
      'o=other;','o.PutInt("points",2);','if (x) { this.Json(o.ToJson()); return; }']) {
    const r=responseEvidence(payload+op+'this.Json(o.ToJson());',js);
    assert.equal(r.fields.risks,0,op);
    assert.equal(r.fields.rows[0].reason,'返回结构未知',op);
  }
  const r=responseEvidence(payload+'this.Json(o.ToJson());',js);
  const multiple=responseEvidence(payload+'this.Json(o.ToJson());',js,[{...r.servers[0],project:'other'}]);
  assert.equal(multiple.state,'multiple'); assert.equal(multiple.fields.risks,0);
  const unknown=responseEvidence(payload+'this.Json(Other.Build());',js);
  assert.equal(unknown.fields.risks,0);
});
test('HTTP JSON field evidence remains isolated between routes, unrelated payloads and functions',()=>{
  const sites=http.extract('web','page.ts',`async function a(){const r=await axios.get('/a');return r.data.first;}
    async function b(){const r=await axios.get('/b');return r.data.second;}
    const f=await fetch('/f'); show(f.status);const obj=await other.json();show(obj.nope);
    const v=fetch('/async'); v.missing;`);
  assert.deepEqual(sites.map(s=>(s.reads||[]).map(r=>r.name)),[['first'],['second'],[],[]]);
});
test('HTTP JSON field evidence is bounded and marks partial reads in a task summary',()=>{
  const r=responseEvidence(payload+'this.Json(o.ToJson());',`const res=await axios.get('/api/list');`+
    Array.from({length:150},(_,i)=>`print(res.data.field${i})`).join(';'));
  assert.ok(r.fields.limited);
  const summary=window.ZanHttpReview.create().summary(r,false,'api');
  assert.match(summary,/字段分析到达上限/);assert.match(summary,/另有 .* 项字段/);
  assert.ok(Buffer.byteLength(summary)<10000);
});
test('HTTP JSON fields follow Zan response strings through Parse, nested Get, fallback helpers and same-name locals',()=>{
  const clients=http.extract('desktop','src/Page.zan',`class Page {
    async void Show(HttpClient http) {
      string raw=await http.GetAsync("/api/list");
      JsonValue res=JsonValue.Parse(raw);
      JsonValue user=res.Get("data");
      { JsonValue user=other; user.Str("hidden",""); }
      int count=user.Int("points",0);
      var label=res.Get("data").Str("enabled","fallback");
      res.PathInt("data.extra",17);
      user=other; user.Str("wrong","");
    }
    async void More(){
      var user=JsonValue.ParseLenient(await HttpClient.GetAsync(host,port,"/api/list"));
      user.Get("data").Bool("enabled",false);
    }
  }`);
  assert.equal(clients.length,2);
  const r=responseEvidence(payload+'this.Ok(o.ToJson());','',clients);
  assert.equal(r.fields.risks,2);
  assert.deepEqual(r.fields.rows.map(f=>[f.name,f.reason]),[
    ['data.enabled','类型不同'],['data.extra','未见对应写入'],['data.points','同名读写']]);
  assert.deepEqual(r.fields.rows[0].reads.map(x=>x.field.type),['string','boolean']);
  assert.doesNotMatch(JSON.stringify(r),/hidden|fallback|wrong/);
});
function modelRoute({head='',param='User user',before='',expr='user.Points',api='WriteProperty',files=[],client='string'}={}) {
  const builder=api==='WriteProperty'||api==='WriteRawProperty'?
    `JsonWriter w=new JsonWriter();w.WriteStartObject();w.${api}("score",${expr});w.WriteEndObject();`:
    `JsonValue w=JsonValue.NewObject();w.${api}("score",${expr});`;
  const source=`${head}[Route("api/score")] class ScoreController : ApiController {
    [HttpGet] public void Index(${param}) { ${before} ${builder} this.Ok(w.ToJson()); }
  }`;
  const batch=[http.analyze('api','src/Controller.zan',source),
    http.analyze('web','src/view.ts',`const a=await (await fetch('/api/score?token=SECRET')).json(); const x: ${client}=a.data.score;`),
    ...files.map((item,i)=>http.analyze(item.project || 'api',item.path || `src/Model${i}.zan`,item.text))];
  return http.group(batch.flatMap(x=>x.sites),batch.flatMap(x=>x.models),batch.flatMap(x=>x.database))[0];
}
const userModel={text:`using Zan.Data.Orm;
namespace Shop;
[Table(Name="users")] public class User {
  [Column(Name="loyalty",IsNullable=false)] /* 🧾 */ public long Points;
  string note="PRIVATE_VALUE";
}`};
test('HTTP model uses visible declarations across files, resolves renames and keeps original writer evidence immutable',()=>{
  const r=modelRoute({head:'using Shop;\nnamespace App;\n',files:[userModel,
    {text:'namespace Other; class User { string Points; }'}, {project:'mobile',text:userModel.text.replace('long','string')}]});
  const row=r.fields.rows[0],m=row.model;
  assert.equal(row.name,'data.score');assert.equal(m.label,'User.Points');
  assert.equal(m.path,'src/Model0.zan');assert.equal(m.mapping,'users.loyalty');
  assert.equal(m.line,4);assert.equal(m.column,userModel.text.split('\n')[3].indexOf('Points')+1);
  assert.equal(row.type,'number');assert.equal(row.reason,'类型不同');assert.equal(row.write.field.type,'');
  const raw=http.group(r.servers.concat(r.clients))[0];
  assert.equal(raw.fields.risks,0);assert.ok(!raw.fields.rows[0].model);
  const text=window.ZanHttpReview.create().summary(r,false,'api');
  assert.match(text,/data.score 来自 User.Points · long api\/src\/Model0.zan:4:.*列标注 users.loyalty/);
  assert.match(text,/写 number api\/src\/Controller.zan/);
  assert.doesNotMatch(text,/PRIVATE_VALUE|SECRET|mobile|Other/);
  assert.equal(window.ZanRelations.sourceOf(m.path),undefined);
});
test('HTTP model rejects ambiguous, indirect, shadowed or stale bindings without losing JSON evidence',()=>{
  const model={text:'class User { int Points; }'};
  for (const item of [
    {files:[model,model]}, {files:[userModel]}, {files:[{...model,project:'mobile'}]},
    {files:[{text:'class User { int Points; string Points; }'}]}, {files:[{text:'class User { int Points;'}]},
    {head:'using Shop;\nusing Other;\n',files:[userModel,{text:'namespace Other; class User { }'}]},
    {before:'var user=new User();'}, {before:'user=Another();'}, {param:'',before:'var user=Get();'},
    {param:'',before:'if(ok) { User user=Load(); }'}, {param:'',before:'var user=new User().Adapt();'},
    {expr:'user.points'}, {expr:'user.Points+1'}, {expr:'other.user.Points'}, {expr:'Get(user.Points)'},
    {expr:'user.Points.ToString()'}, {api:'WriteRawProperty'}, {files:[{text:'class User { private int Points; }'}]}
  ]) {
    const r=modelRoute({files:[model],...item});
    assert.equal(r.fields.rows[0].name,'data.score');assert.ok(!r.fields.rows[0].model,JSON.stringify(item));
    assert.equal(r.fields.risks,0);
  }
});
test('HTTP model resolves locals, partial types, properties and explicit SDK column names conservatively',()=>{
  for (const before of ['User user=Load();','var user=new User();']) {
    const r=modelRoute({param:'',before,files:[{text:'partial class User { bool Active; }'},
      {text:'partial class User { public int Points { get; set; } }'}]});
    assert.equal(r.fields.rows[0].model.path,'src/Model1.zan');
    assert.equal(r.fields.rows[0].type,'number');
  }
  for (const [attrs,expected] of [['[Column("pt")]','users.pt'],['[ColumnAttribute(Name: "pt")]','users.pt'],
      ['[Column(Name=dynamicName)]',''],['[Column(Name="pt",Ignore=true)]',''],['[NotMapped][Column(Name="pt")]',''],
      ['[Column(Name="pt")][JsonProperty("alt")]',''],['[Column(StringLength=32)]',''],['','']]) {
    const r=modelRoute({api:'PutInt',files:[{text:`[Table("users")] class User { ${attrs} int Points; }`}]});
    assert.equal(r.fields.rows[0].model.mapping,expected,attrs);
    assert.equal(r.fields.rows[0].type,'number');
  }
});
test('HTTP review treats linked model changes as evidence, never as additional HTTP sites or implicit writes',()=>{
  const r=modelRoute({head:'using Shop;\n',files:[userModel],client:'number'});
  const review=reviewApi.create(),site=r.servers[0],model=r.fields.rows[0].model;
  review.track(r);
  for (const s of reviewApi.participants(r)) review.mark(r,s,true);
  assert.equal(review.status(r).done,2);assert.equal(review.status(r).count,2);
  assert.ok(!review.status(r).pending);assert.ok(review.files().has('api\nsrc/Model0.zan'));
  assert.deepEqual(reviewApi.eligible(r,'api',window.ZanChanges.writable),['src/Controller.zan','src/Model0.zan']);
  assert.deepEqual(reviewApi.eligible(r,'web',window.ZanChanges.writable),['src/view.ts']);
  model.digest='changed';review.reconcile([r]);assert.equal(review.status(r).done,0);
  model.dirty=true;review.reconcile([r]);review.mark(r,site,true);assert.equal(review.status(r).done,0);
  model.dirty=false;review.reconcile([r]);review.mark(r,site,true);assert.equal(review.status(r).done,1);
  const gone=modelRoute({head:'using Shop;\n',files:[],client:'number'});
  review.reconcile([gone]);assert.equal(review.status(gone).done,0);assert.equal(review.files().size,0);
});
const storageRoute=(files,options={})=>modelRoute({head:'using Shop;\n',client:'number',files:[userModel,...files],...options});
const sqlFile=(text,path='src/migrate.sql')=>({path,text});
const storeFile=body=>({path:'src/Store.zan',text:`using Shop;\nclass Store { void Load(SqliteConnection db, User user) {\n${body}\n} }`});
const readUser=`SqliteDataReader row=db.ExecuteReader("SELECT id, loyalty AS pts FROM users WHERE name='PRIVATE_SQL'");
    if (!row.Read()) return;
    user.Points=row.GetInt64(1);`;
test('HTTP database matches the exact table and column, records UTF16 locations and omits values, comments and sibling projects',()=>{
  const sql=`-- ALTER TABLE users ADD loyalty TEXT;\r\n/* 😀 */ ALTER TABLE users ADD COLUMN loyalty INTEGER DEFAULT 97;
  INSERT INTO users(id, loyalty) VALUES(1, 101);
  UPDATE users SET note='SELECT loyalty FROM users;', loyalty=COALESCE(loyalty,0) WHERE id=1;
  DELETE FROM users WHERE loyalty=0;
  CREATE TABLE IF NOT EXISTS users(id INTEGER, loyalty DECIMAL(9,2), PRIMARY KEY(id));
  SELECT loyalty FROM accounts; SELECT note FROM users; SELECT id FROM users WHERE loyalty=0;`;
  const r=storageRoute([sqlFile(sql),storeFile(readUser),{...sqlFile(sql),project:'mobile'}]);
  const row=r.fields.rows[0],db=row.model.database;
  assert.deepEqual(db.map(u=>u.label),['结果赋值','SQL 加列','SQL 新增','SQL 更新','SQL 删除条件','SQL 建表','SQL 查询']);
  assert.ok(db.every(u=>u.project==='api' && u.table==='users' && u.dbColumn==='loyalty'));
  assert.equal(db[1].line,2);assert.equal(db[1].column,sql.split('\n')[1].indexOf('loyalty')+1);
  assert.equal(db.at(-1).column,readUser.indexOf('loyalty')+1);
  assert.equal(db[0].line,5);assert.equal(r.fields.risks,0);
  const text=reviewApi.create().summary(r,false,'api');
  assert.match(text,/SQL 加列 · users.loyalty api\/src\/migrate.sql:2:/);
  assert.match(text,/结果赋值 · User.Points ← users.loyalty/);
  assert.doesNotMatch(JSON.stringify(r)+text,/PRIVATE_SQL|DEFAULT 97|COALESCE|mobile|accounts/);
});
test('HTTP database separates direct ORM members from entity-wide operations and respects namespace and chain boundaries',()=>{
  const dao={text:`using Shop;\nclass Dao : BaseRepository<User> { void Load(IZanSql db,User u) {
    this.GetExecutor().Select<User>().Where(a=>a.Points>0).OrderBy(a=>a.Points).FirstAsync();
    db.Update<User>().Set(a=>a.Points,2).Where(a=>a.Id==1).ExecuteAffrows();
    db.Insert<User>(u).ExecuteAffrows(); db.Delete<User>().Where(a=>a.Points==0).ExecuteAffrows();
    other.Where(a=>a.Points>0); var fake="SELECT loyalty FROM users";
    { Mock db=new Mock();db.Update<User>().Set(a=>a.Points,10); }
  } }`};
  const r=storageRoute([dao,{text:'namespace Other; class User { int Points; }'},
    {text:dao.text.replace('using Shop;', 'using Other;')},{text:dao.text.replace('using Shop;', 'using Other;\nusing Shop;')}]);
  const db=r.fields.rows[0].model.database;
  assert.deepEqual(db.map(u=>u.label),['ORM 查询条件','ORM 查询排序','ORM 更新目标','ORM 删除条件','ORM 查询（实体）','ORM 更新（实体）','ORM 新增（实体）','ORM 删除（实体）']);
  assert.ok(db.every(u=>u.path==='src/Model1.zan'));
  assert.equal(db[0].column,dao.text.split('\n')[2].indexOf('Points')+1);
});
test('HTTP database tracks an unannotated field through a direct reader assignment and reports conflicts with explicit mapping',()=>{
  const files=[{text:'namespace Shop; class User { long Points; }'},storeFile(readUser),sqlFile('ALTER TABLE users ADD loyalty INT;')];
  const r=storageRoute([],{files});
  assert.deepEqual(r.fields.rows[0].model.database.map(u=>u.label),['结果赋值','SQL 查询','SQL 加列']);
  const bad=storageRoute([storeFile(readUser.replace('GetInt64(1)','GetInt64(0)'))]);
  assert.equal(bad.fields.risks,1);assert.match(bad.fields.rows[0].reason,/结果列与实体标注不同/);
  bad.fields.rows[0].reads=[];
  const text=reviewApi.create().summary(bad,false);
  assert.match(text,/结果赋值 · User.Points ← users.id/);assert.doesNotMatch(text,/undefined/);
});
test('HTTP database rejects unbound or dynamic SQL, ambiguous projections, out-of-range indices and reassigned readers',()=>{
  for (const body of [readUser.replace('id, loyalty AS pts','*'),readUser.replace('id, loyalty AS pts','f(id), loyalty'),
    readUser.replace('FROM users','FROM users JOIN other ON users.id=other.id'),readUser.replace('FROM users','FROM users, other'),
    readUser.replace('FROM users','FROM users UNION SELECT id, loyalty FROM other'),readUser.replace('GetInt64(1)','GetInt64(9)'),
    readUser.replace('user.Points','row=GetOther();user.Points'),readUser.replace('user.Points','row.Close();user.Points'),
    readUser.replace('user.Points','user.Points2'),readUser.replace('db.ExecuteReader','other.ExecuteReader'),
    readUser.replace(' WHERE name=', '" + " WHERE name='), 'log("SELECT loyalty FROM users");']) {
    const r=storageRoute([],{files:[{text:'namespace Shop; class User { long Points; }'},storeFile(body),sqlFile('SELECT loyalty FROM users;')]});
    assert.deepEqual(r.fields.rows[0].model.database,[],body);
  }
});
test('HTTP database maps positional SQLite parameters to insert and update targets, keeping UTF16 positions and hiding values',()=>{
  const insert=`DbParams args=new DbParams().Add("PRIVATE_BIND");
    /* 🍏 */ args.AddLong(user.Points);
    db.Execute("INSERT INTO users (name, enabled, loyalty) VALUES (?, 1, ?)",args);`;
  const update=`var p = new DbParams(); p.AddLong(user.Points).AddInt(user.Id);
    int changed=await db.ExecuteAsync("UPDATE users SET name='?', loyalty=? WHERE id=?",p);`;
  const inline=`db.Execute("UPDATE users SET note=?, loyalty=? WHERE enabled=1",new DbParams().AddNull().AddLong(user.Points));`;
  const r=storageRoute([storeFile([insert,update,inline,readUser].join('\n'))]);
  const db=r.fields.rows[0].model.database,writes=db.filter(u=>u.slot);
  assert.deepEqual(writes.map(u=>[u.label,u.slot,u.table,u.dbColumn]),[
    ['新增参数',2,'users','loyalty'],['更新参数',1,'users','loyalty'],['更新参数',2,'users','loyalty']]);
  assert.equal(writes[0].column,insert.split('\n')[1].indexOf('Points')+1);
  assert.equal(writes[0].sqlColumn,insert.split('\n')[2].indexOf('loyalty')+1);
  assert.equal(writes[0].sqlLine,writes[0].line+1);
  assert.equal(r.fields.risks,0);
  const text=reviewApi.create().summary(r,false,'api');
  assert.match(text,/新增参数 · User.Points → users.loyalty · 参数 #2 api\/src\/Store.zan:4:/);
  assert.doesNotMatch(JSON.stringify(r)+text,/PRIVATE_BIND|PRIVATE_SQL|enabled=1|INSERT INTO/);
});
test('HTTP database follows the SQLite Open factory and chained var builder, but skips other factories and shadowed parameters',()=>{
  const dao=`using Shop;
    class Save { void Write(User user) {
      var db=SqliteConnection.Open("PRIVATE_DB");
      var args=new DbParams().AddInt(1).AddLong(user.Points);
      db.Execute("INSERT INTO users (id,loyalty) VALUES (?,?)",args);
      { Mock db=new Mock(); db.Execute("UPDATE users SET balance=?",new DbParams().AddLong(user.Points)); }
    } }`;
  const r=storageRoute([{text:dao}]);
  assert.deepEqual(r.fields.rows[0].model.database.map(u=>u.label),['新增参数','SQL 新增']);
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DB|balance/);
  for(const other of ['Other.Open','SqliteConnection.OpenOther','factory.SqliteConnection.Open']) {
    const unknown=storageRoute([{text:dao.replace('SqliteConnection.Open',other)}]);
    assert.deepEqual(unknown.fields.rows[0].model.database,[]);
  }
});
test('HTTP database shows the wrong write target, never expands that target to unrelated SQL, and resets review when bindings change',()=>{
  const body=`DbParams p=new DbParams();p.AddLong(user.Points);p.AddInt(user.Id);
    db.Execute("UPDATE users SET id=?, loyalty=?",p);`;
  const r=storageRoute([storeFile(body),sqlFile('SELECT id FROM users;')]);
  const row=r.fields.rows[0];
  assert.equal(r.fields.risks,1);assert.equal(row.reason,'写入列与实体标注不同');
  assert.deepEqual(row.model.database.map(u=>u.label),['更新参数','SQL 更新','SQL 更新']);
  assert.ok(row.model.database.every(u=>u.path==='src/Store.zan'));
  assert.equal(row.model.database[1].dbColumn,'id');
  const review=reviewApi.create();review.track(r);review.mark(r,r.servers[0],true);
  assert.match(review.summary(r,false,'api'),/更新参数 · User.Points → users.id · 参数 #1/);
  const fixed=storageRoute([storeFile(body.replace('id=?, loyalty=?','loyalty=?, id=?'))]);
  assert.equal(fixed.fields.risks,0);review.reconcile([fixed]);assert.equal(review.status(fixed).done,0);
});
test('HTTP database compares unannotated read and write columns on the same table only',()=>{
  const model={text:'namespace Shop; class User { long Points; }'};
  const write=`db.Execute("UPDATE users SET credits=?",new DbParams().AddLong(user.Points));`;
  const files=[model,storeFile(readUser+'\n'+write),sqlFile('SELECT credits FROM users;')];
  const r=storageRoute([],{files});
  assert.equal(r.fields.rows[0].reason,'同表读写列不同');
  assert.equal(r.fields.risks,1);
  assert.deepEqual(r.fields.rows[0].model.database.map(u=>u.label),['结果赋值','更新参数','SQL 查询','SQL 更新']);
  assert.equal(storageRoute([],{files:[model,storeFile(readUser+'\n'+write.replace('users','archive'))]}).fields.risks,0);
  const linked=storageRoute([],{files:[model,storeFile(write),sqlFile('ALTER TABLE users ADD credits INTEGER;')]});
  assert.deepEqual(linked.fields.rows[0].model.database.map(u=>u.label),['更新参数','SQL 更新','SQL 加列']);
});
test('HTTP database skips ambiguous bindings, expressions, non-SQLite calls and unrelated WHERE values',()=>{
  const init='DbParams p=new DbParams();',append='p.AddLong(user.Points);';
  const sql='UPDATE users SET old_points=?';
  const call=`db.Execute("${sql}",p);`;
  for (const body of [init+append+call.replace('db.','other.'), init+'if(flag) '+append+call,
    init+append+'mutate(p);'+call,init+append+'p=other;'+call,init+'DbParams copy=p;'+append+call,
    init+append.replace('user.Points','user.Points+1')+call,init+append+append+call,
    init+append+call.replace(sql,'UPDATE users SET id=1 WHERE old_points=?'),
    ...['UPDATE users SET old_points=:x','UPDATE users SET old_points=?1','UPDATE users SET old_points=(?)',
        'UPDATE users SET old_points=? WHERE id=?','UPDATE users SET old_points=?; UPDATE users SET id=2',
        'INSERT INTO users (old_points) VALUES (?), (2)','INSERT INTO users (id,old_points) VALUES (?)',
        'INSERT INTO users (old_points) VALUES (1,?)','INSERT INTO users (old_points,old_points) VALUES (1,?)'
       ].map(q=>init+append+call.replace(sql,q))]) {
    const r=storageRoute([storeFile(body)]);
    assert.equal(r.fields.risks,0,body);assert.ok(!r.fields.rows[0].model.database.some(u=>u.slot),body);
  }
  const other=storeFile(init+append+call); other.text=other.text.replace('SqliteConnection','IDbExecutor');
  assert.equal(storageRoute([other]).fields.risks,0);
});
test('HTTP JSON fields detect stale names inside nested client destructuring with defaults but ignore fallback objects',()=>{
  const js=`const {data:{data:{points: amount=0,old_points=7, enabled}}}=await axios.get('/api/list');
    const r=await fetch('/api/list');const obj=await r.json();
    const {data: info={}}=obj;show(info.ignored);
    const {data: {"points":p,enabled: active=false}}=obj;`;
  const r=responseEvidence(payload+'this.Ok(o.ToJson());',js);
  assert.equal(r.fields.risks,1);
  assert.deepEqual(r.fields.rows.map(x=>[x.name,x.reads.length]),[['data.old_points',1],['data.points',2],['data.enabled',2]]);
  assert.equal(r.fields.rows[0].reads[0].field.column,js.indexOf('old_points')+1);
  assert.match(reviewApi.create().summary(r,false,'service'),/data.old_points · 未见对应写入/);
  assert.doesNotMatch(JSON.stringify(r),/ignored|amount/);
});
test('HTTP database evidence resets review, keeps counts stable, bounds summaries and restricts task paths',()=>{
  const r=storageRoute([sqlFile('UPDATE users SET loyalty=1;'.repeat(50)),sqlFile('SELECT loyalty FROM users;','migrations/out.sql')]);
  assert.ok(r.fields.limited);assert.equal(r.fields.rows[0].model.database.length,24);
  const review=reviewApi.create();review.track(r);review.mark(r,r.servers[0],true);
  assert.equal(review.status(r).count,2);assert.equal(review.status(r).done,1);
  const db=r.fields.rows[0].model.database[0];db.digest='changed';review.reconcile([r]);assert.equal(review.status(r).done,0);
  db.dirty=true;review.mark(r,r.servers[0],true);assert.equal(review.status(r).done,0);
  assert.deepEqual(reviewApi.eligible(r,'api',window.ZanChanges.writable),['src/Controller.zan','src/Model0.zan','src/migrate.sql']);
  const summary=review.summary(r,false,'api');assert.equal(summary.split('SQL 更新').length-1,8);assert.ok(Buffer.byteLength(summary)<12000);
  assert.ok(review.files().has('api\nsrc/migrate.sql'));
});
const reviewApi=window.ZanHttpReview;
function httpPair() {
  return http.group([...http.extract('api','src/App.zan','class A { void Register(HttpRouter r){ r.Get("/points",response); } }'),
    ...http.extract('client','src/App.zan','class C { void Fetch(HttpClient c){ c.GetAsync("/points?secret=xyz"); } }')])[0];
}
test('HTTP document references require exact method and path, preserve UTF16 and exclude fenced examples and query strings',()=>{
  const line='😀 `GET /points` 内含 `data.amount`，不要附带 private';
  const docs=http.analyze('api','src/Guide.MARKDOWN',[
    '```md',line,'```','    '+line,'> '+line,'`GET /points?secret=abc`','`GET /points` 与 `POST /points`',line,'## GET /points'
  ].join('\r\n')).links;
  assert.equal(docs.length,2);
  assert.equal(docs[0].column,line.indexOf('data.amount')+1);
  assert.equal(docs[0].line,8);
  assert.equal(docs[1].column,4);
  assert.doesNotMatch(JSON.stringify(docs),/private|secret/);
  const [route]=reviewApi.connect([httpPair()],[...docs,...docs.map(s=>({...s,project:'unknown'})),...docs.map(s=>({...s,verb:'POST'}))]);
  assert.equal(route.links.length,2);
  assert.ok(route.links.every(s=>!s.mismatch));
  assert.deepEqual(reviewApi.eligible(route,'api',()=>true),['src/App.zan']);
});
test('HTTP review separates doc and test leads from actual clients and invalidates stale evidence',()=>{
  const r=httpPair(),review=reviewApi.create();
  r.servers[0].response={prefix:'data',fields:[{name:'amount'}]};
  r.fields=window.ZanHttpFields.compare(r);
  const links=http.analyze('client','docs/Guide.md','`GET /points` `data.amount` `data.old`').links;
  const test={project:'api',path:'tests/PriceTests.zan',role:'test',label:'声明源码',line:1,column:1,target:'src/App.zan'};
  reviewApi.connect([r],[...links,test,{...test,target:'src/App.zan.extra'},{...test,project:'other'}]);
  assert.deepEqual(r.links.map(x=>x.mismatch),[true,false,false]);
  assert.equal(r.links[0].field,'data.old');
  assert.deepEqual(reviewApi.eligible(r,'api',()=>true),['src/App.zan','tests/PriceTests.zan']);
  review.track(r);
  for(const s of reviewApi.sites(r))review.mark(r,s,true);
  assert.equal(review.status(r).count,2);
  assert.ok(review.status(r).pending);
  assert.match(review.summary(r,false),/文档提及 · data.old · 未见同名写入/);
  r.links[2].digest='new';
  review.reconcile([r]);
  assert.equal(review.status(r).done,0);
  reviewApi.connect([r],Array(70).fill(test));
  assert.equal(r.links.length,64);
  assert.ok(r.linksLimited);
  reviewApi.connect([r],[test],new Set(['other']));
  assert.ok(!r.linksLimited);
});
test('HTTP review is per solution, caller and verb, including identical paths and line numbers',()=>{
  const review=reviewApi.create(), r=httpPair(), [a,b]=reviewApi.sites(r);
  b.line=a.line; b.column=a.column;
  review.track(r);
  review.mark(r,a,true);
  assert.ok(!review.checked(r,b));
  assert.equal(review.status(r).done,1);
  review.mark(r,b,true);
  assert.ok(!review.status(r).pending);
  assert.ok(review.status(r,true).pending);
  assert.ok(!reviewApi.create().status(r));
  for (const state of ['multiple','unused','missing','verb']) assert.ok(review.status({...r,state}).pending);
  review.clear(); assert.equal(review.size(),0);
});
test('HTTP review resets even for the same line after body changes, deletion, reappearance or dirty buffers',()=>{
  const review=reviewApi.create(), r=httpPair();
  review.track(r);
  const mark=()=>review.mark(r,r.servers[0],true);
  for (const update of [s=>s.digest='new',s=>s.dirty=true,s=>s.dirty=false,s=>s.path='src/Other.zan',s=>s.column++]) {
    mark(); assert.equal(review.status(r).done,1);
    update(r.clients[0]); review.reconcile([r]);
    assert.equal(review.status(r).done,0);
    assert.ok(review.status(r).changed);
    if (r.clients[0].dirty) { review.mark(r,r.clients[0],true); assert.equal(review.status(r).done,0); }
  }
  mark(); const [lost]=review.reconcile([]);
  assert.equal(lost.state,'lost'); assert.ok(review.status(lost).pending);
  review.reconcile([r]);assert.equal(review.status(r).done,0);
  review.untrack(r.key);assert.deepEqual(review.reconcile([]),[]);
});
test('HTTP task scope excludes other projects and other verbs. Summaries cover projects before repeated calls',()=>{
  const review=reviewApi.create(), r=httpPair();
  r.clients.unshift(...Array.from({length:30},(_,i)=>({...r.clients[0],path:`src/f${i}.zan`,project:'many'})));
  r.clients.push({...r.clients[0],project:'api',path:'src/../other.zan'});
  r.alternatives=[{servers:[{...r.servers[0],path:'src/Other.zan',verb:'POST'}]}];
  assert.deepEqual(reviewApi.eligible(r,'api',window.ZanChanges.writable),['src/App.zan']);
  const summary=review.summary(r,true,'api');
  assert.match(summary,/client\/src\/App.zan/);assert.match(summary,/结果不完整/);
  assert.match(summary,/其他方法 POST/);assert.match(summary,/已省略/);
  assert.doesNotMatch(summary,/secret|xyz|response/);
  assert.equal(summary.split(' @ ').length-1,18);
  for(let i=0;i<80;i++) review.track({...r,key:'GET /'+i});
  assert.equal(review.size(),64);
});

// A blocked backend must not capture the native window, reorder writes or cross a workspace switch.
function isolatedBridge() {
  const native=[],calls=[],listeners={};
  const window={location:{hostname:'127.0.0.1',pathname:'/test/index.html'},
    chrome:{webview:{postMessage:raw=>native.push(JSON.parse(raw))}}};
  const fetch=(url,req)=>new Promise((resolve,reject)=>{
    assert.equal(url,'/test/api/rpc');
    calls.push({...JSON.parse(req.body),signal:req.signal,reject,finish:(value={ok:true})=>resolve({ok:true,json:()=>value})});
  });
  const document={addEventListener:(name,fn)=>{listeners[name]=fn}};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../web/zan-bridge.js'),'utf8'),{window,document,fetch,console});
  return {window,native,calls,listeners,invoke:window.zan.invoke,flush:()=>new Promise(r=>setImmediate(r))};
}
const previewStart='wb_designer_preview',previewStop=previewStart+'_stop',previewStatus=previewStart+'_status';
const previewRequest={expectedRoot:'D:/Shop',ticket:'preview-1',className:'Order',html:'<body/>',zan:'class Order {}'};
function previewDesigner() {
  const bridge=isolatedBridge(),{window}=bridge;
  const timers=new Set(),nodes={},element=id=>nodes[id]??={style:{}};
  window.ZanEditor={workspaceRoot:()=>previewRequest.expectedRoot};
  // Bind the real preview handlers without mounting the unrelated canvas and inspector.
  const js=[
    '../web/designer-catalog.js',
    '../web/designer-render.js',
    '../web/designer.js'
  ].map(p=>fs.readFileSync(path.join(__dirname,p),'utf8')).join('\n');
  require('node:vm').runInNewContext(js.replace('global.ZanDesigner = {',
    `state.mounted=true;renderAll=renderPreviewStatusBar;
     global.designState=state;global.writeDesign=syncDesignFilesToWorkspace;
     global.editHtml=editHtml;global.redrawDesign=renderCanvasAndCode;
     global.zan.on("designer_preview_status",updatePreview);
     global.ZanDesigner = {runNativePreview,stopNativePreview,`),{
    window,document:{getElementById:id=>id==='dsWinFrame'?null:element(id)},crypto:require('node:crypto'),console,
    setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);}
  });
  const d=window.ZanDesigner;
  d.getGeneratedCode();
  const poll=()=>{assert.equal(timers.size,1,'expected one recovery poll');const [fn]=timers;timers.delete(fn);fn();};
  return {...bridge,run:d.runNativePreview,stop:d.stopNativePreview,element,poll,timers};
}
function editDesignWindow(){
  const fixture=editWindow(),{win,state,ed,warnings}=fixture;
  const {window:w,element}=previewDesigner(),{doc,source}=w.designState;
  const root=state.workspaceRoot=source.root;
  win.ZanDesigner=w.ZanDesigner;w.ZanEditor=ed;
  w.showToast=message=>warnings.push(message);
  const html='views/Order.html',zan='src/Order.zan';
  source.paths={htmlPath:'d:\\Shop\\views\\Order.html',zanPath:zan};
  source.htmlDigest=source.htmlRawDigest=source.zanDigest=source.zanRawDigest='a'.repeat(64);
  return {...fixture,w,element,doc,source,root,html,zan};
}

test('editor edits recheck both designer paths after a probe, retaining the canvas and only flagging a real byte change',async()=>{
  const {win,w,doc,source,root,html,zan,reports,ack,advance,timers,disk,warnings,element}=editDesignWindow();
  const reads=[];
  win.zan.invoke=async(method,p)=>{
    reads.push([method,p.path,p.expectedRoot,p.withDigest]);
    if(reads.length<=2)return {ok:false,agentActive:true};
    return p.path===html?{...disk(html),bom:true,rawDigest:'e'.repeat(64)}:disk(zan);
  };
  w.editHtml('first');await ack(0);
  assert.deepEqual(reports[0].paths,[html,zan]);
  for(let i=0;i<100;i++)w.editHtml('later '+i);
  for(let n=0;n<4 && timers.size;n++)await advance();
  assert.deepEqual(reads,[html,zan,html,zan].map(p=>['wb_read_file',p,root,true]));
  assert.equal(reports.length,1);assert.equal(timers.size,0);
  assert.equal(doc.htmlDraft,'later 99');assert.equal(source.htmlRawDigest,'a'.repeat(64));
  assert.ok(warnings.some(s=>s.includes(html) && s.includes('画布')));
  assert.ok(!warnings.some(s=>s.includes(zan)));
  assert.ok(element('dsDiskWarning').textContent.includes(html));
  assert.equal(element('dsDiskWarning').hidden,false);
  w.editHtml(w.designState.generatedHtml);
  assert.equal(element('dsDiskWarning').hidden,true);
  assert.deepEqual(reports[1].paths,[]);
});

test('editor edits check new owners of an already registered path and ignore a replaced canvas',async()=>{
  const {win,state,w,html,zan,ack,reports,type,disk,flush,warnings}=editDesignWindow();
  const tab=state.tabs[1];tab.path=zan;
  let release;
  const reads=[];
  win.zan.invoke=async(_,p)=>{
    reads.push(p.path);
    if(reads.length===1)return new Promise(r=>{release=r;});
    if(p.path===zan && reads.length>=4)return {ok:false,path:zan,missing:true};
    return disk(p.path);
  };
  w.editHtml('old');await ack(0);
  w.designState.doc={...w.designState.doc,htmlDraft:'new'};w.redrawDesign();
  release({ok:false,missing:true,path:html});await flush();
  assert.ok(!warnings.some(s=>s.includes('画布')));
  assert.deepEqual(reads,[html,html,zan]);
  type(tab,'first key');await flush();
  assert.equal(reports.length,1);assert.equal(reads.length,4);
  assert.ok(tab.diskChanged && tab.dirty);
  assert.ok(warnings.some(s=>s.includes(zan) && s.includes('画布')));
  assert.equal(tab.content,'first key');assert.equal(w.designState.doc.htmlDraft,'new');
});

test('editor edits discard old designer warnings on replacement and recheck only the kept companion after journal resolution',async()=>{
  const {win,w,html,zan,element,ack,commands,flush,disk,doc,source}=editDesignWindow();
  const calls=[];
  let phase='old';
  win.zan.invoke=async(method,p)=>{
    calls.push(p.op || p.path);
    if(method==='wb_lsp_save_batch'){
      if(p.op==='inspect')return {ok:true,kind:'probe',version:'v2',pending:true,items:[{path:html,state:'saved'}]};
      if(p.op==='keep'){phase='kept';return {ok:true,resolved:true};}
      throw Error('unexpected action');
    }
    if(phase==='new' && p.path===html)return {ok:false,pendingSave:true,error:'请先处理未完成的保存'};
    if(phase==='old' && p.path===zan)return {ok:false,missing:true,path:zan};
    return disk(p.path);
  };
  w.editHtml('one');await ack(0);
  const note=element('dsDiskWarning');
  assert.ok(note.textContent.includes(zan));
  phase='new';
  w.designState.doc={...doc,htmlDraft:'two'};w.redrawDesign();
  assert.ok(note.hidden,'old warning must disappear before any new read finishes');
  await flush();
  assert.ok(!note.hidden && note.textContent.includes(html) && !note.textContent.includes(zan));
  win.confirm=()=>true;
  await commands.find(([,name])=>name.startsWith('保留磁盘版本'))[3]();await flush();
  assert.deepEqual(calls,[html,zan,html,zan,'inspect','keep',html]);
  assert.equal(note.hidden,true);assert.equal(w.designState.doc.htmlDraft,'two');
  assert.equal(source.htmlRawDigest,'a'.repeat(64));
});

test('editor edits guard both restore checks against designer companions, retain inspect and keep and allow unrelated paths',async()=>{
  for(const mode of ['before','during','inspect','keep','other','reverted']){
    const {win,w,nodes,commands,doc,root,html,zan,warnings}=editDesignWindow();
    for(const id of ['editorDrawerBody','changePanel','editorReferencePanel','editorBreakpointPanel'])
      nodes[id]={style:{},classList:{toggle(){}}};
    const ops=[],questions=[];
    const path=mode==='other'?'neighbor/Order.html':mode==='during'?zan:html.toUpperCase();
    win.zan.invoke=async(method,p)=>{
      assert.equal(method,'wb_lsp_save_batch');assert.equal(p.expectedRoot,root);
      ops.push(p.op);
      if(p.op==='inspect')return {ok:true,kind:'probe',version:'v1',pending:true,items:[{path,state:'saved'}]};
      assert.equal(p.version,'v1');return {ok:true,resolved:true};
    };
    if(mode!=='during')w.editHtml('keep me');
    if(mode==='reverted')w.editHtml(w.designState.generatedHtml);
    win.confirm=q=>{questions.push(q);if(mode==='during')w.editHtml('keep me');return true;};
    const label=mode==='inspect'?'预览未完成':mode==='keep'?'保留磁盘版本':'处理未完成';
    await commands.find(([,name])=>name.startsWith(label))[3]();
    assert.deepEqual(ops,['inspect',...(['other','reverted'].includes(mode)?['restore']:mode==='keep'?['keep']:[])],mode);
    assert.equal(questions.length,['inspect','before'].includes(mode)?0:1,mode);
    if(mode==='before'||mode==='during')assert.ok(warnings.some(s=>s.includes('设计器')),mode);
    if(mode==='keep')assert.match(questions[0],/画布/);
    if(mode!=='reverted')assert.equal(doc.htmlDraft,'keep me');
  }
});

test('editor edits track real designer paths, HTML revert, canvas rename and save without locking an untouched template',async()=>{
  const {window:w}=previewDesigner(),{win,state,ed,reports,ack,flush}=editWindow();
  const {doc,source}=w.designState,root=state.workspaceRoot=source.root;
  win.ZanDesigner=w.ZanDesigner;w.ZanEditor=ed;
  win.zan.invoke=w.zan.invoke=async()=>({ok:false,missing:true});
  w.redrawDesign();assert.equal(reports.length,0);
  w.editHtml('draft');
  const original=Array.from(w.ZanDesigner.getPendingPaths(root));
  assert.equal(original.length,2);assert.deepEqual(reports[0].paths,original);
  await ack(0);
  for(let i=0;i<100;i++) w.editHtml('input '+i);
  assert.equal(reports.length,1);
  assert.equal(await ed.duringWorkspaceSwitch(()=>true),false);
  w.editHtml(w.designState.generatedHtml);
  assert.deepEqual(reports[1].paths,[]);await ack(1);
  const name=doc.window.className;
  doc.window.className='OtherCanvas';w.redrawDesign();
  assert.deepEqual(reports[2].paths,['src/OtherCanvas.html','src/OtherCanvas.zan']);await ack(2);
  doc.window.className=name;w.redrawDesign();assert.deepEqual(reports[3].paths,[]);await ack(3);
  let release;
  ed.commitFiles=async(_,files)=>{
    await new Promise(r=>{release=r;});
    return files.map(()=>({digest:'b'.repeat(64)}));
  };
  ed.checkExternalChanges=async()=>{};
  const saving=w.writeDesign();await flush();
  assert.deepEqual(reports[4].paths,original);await ack(4);
  doc.window.title+='!';w.redrawDesign();
  release();assert.equal((await saving).ok,false);
  assert.equal(reports.length,5,'new input is still protected');
  doc.window.title=doc.window.title.slice(0,-1);w.redrawDesign();
  assert.deepEqual(reports[5].paths,[]);await ack(5);
});

test('editor edits retain a clean designer pair on lost save receipt until a verified save',async()=>{
  const {window:w}=previewDesigner(),{win,state,ed,reports,ack}=editWindow();
  const {source}=w.designState,root=state.workspaceRoot=source.root;
  win.useBatch();win.ZanDesigner=w.ZanDesigner;w.ZanEditor=ed;
  w.zan.invoke=async()=>({ok:false,missing:true});
  const writes=[];
  win.zan.invoke=async(method,p)=>{
    if (method==='wb_read_file') return {ok:false,retry:true,error:'read failed'};
    assert.equal(method,'wb_lsp_save_batch');assert.equal(p.op,'save');
    writes.push(p.files.map(f=>f.path));
    if (writes.length===1) throw Error('lost receipt');
    return {ok:true,items:p.files.map(f=>({path:f.path,digest:'b'.repeat(64)}))};
  };
  ed.checkExternalChanges=async()=>{};
  const result=await w.writeDesign();
  assert.equal(result.ok,false);assert.equal(result.error,'read failed');await ack(0);
  const pair=Array.from(w.ZanDesigner.getPendingPaths(root));
  assert.equal(pair.length,2);assert.deepEqual(reports[0].paths,pair);
  assert.equal(writes.length,1);assert.equal(reports.length,1);
  assert.equal(source.htmlDigest,'missing');assert.equal(source.zanDigest,'missing');
  assert.equal((await w.writeDesign()).ok,true);
  assert.equal(writes.length,2);assert.deepEqual(reports[1].paths,[]);await ack(1);
});

test('Agent commit protects edited designer companions and in-flight saves but not an untouched or reverted canvas',async()=>{
  const {window:w}=previewDesigner(),root=w.ZanEditor.workspaceRoot(),doc=w.designState.doc;
  const {win}=tabWindow(),editor=win.ZanEditor;
  win.state.workspaceRoot=root;win.ZanDesigner=w.ZanDesigner;
  const paths=()=>Array.from(w.ZanDesigner.getPendingPaths(root));
  assert.deepEqual(paths(),[]);
  const original=doc.window.title;doc.window.title+='!';
  const pair=paths();assert.equal(pair.length,2);
  assert.equal(editor.prepareAgentCommit(root,pair).conflicts.length,2);
  assert.equal(editor.prepareAgentCommit(root,['src/Other.zan']).ok,true);
  doc.window.title=original;assert.deepEqual(paths(),[]);
  const plan=editor.prepareAgentCommit(root,pair);
  assert.ok(plan.ok);doc.window.title='changed during commit';
  assert.deepEqual(Array.from((await editor.finishAgentCommit(plan.ticket,'committed')).conflicts,c=>c.path),pair);
  doc.window.title=original;
  doc.htmlDraft='manual';assert.deepEqual(paths(),pair);delete doc.htmlDraft;
  let release;
  w.zan.invoke=async()=>({ok:false,missing:true});
  Object.assign(w.ZanEditor,{isFileUnsettled:()=>false,checkExternalChanges:async()=>{},
    commitFiles:async(_,files)=>{await new Promise(resolve=>{release=resolve;});return files.map(()=>({digest:'a'.repeat(64)}));}});
  const saving=w.writeDesign();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(paths(),pair);
  doc.window.title='later';release();assert.equal((await saving).ok,false);
  assert.deepEqual(paths(),pair);doc.window.title=original;assert.deepEqual(paths(),[]);
});
test('preview queued behind run is cancelled by the stop button without a late native start',async()=>{
  const {invoke,calls,flush,run,stop,element}=previewDesigner();
  const hold=invoke('wb_run_status'),start=run(),cancel=stop();
  assert.equal(calls.length,1);
  await flush();
  const ready=!element('dsBtnRunPreview').disabled;
  calls[0].finish();await hold;await flush();
  assert.deepEqual(calls.map(c=>c.method),['wb_run_status'],'cancelled preview reached transport after release');
  await Promise.all([start,cancel]);
  assert.equal(ready,true,'cancel must settle before run is released');
  assert.match(element('dsPreviewPill').textContent,/取消/);
  assert.equal(element('dsBtnStopPreview').style.display,'none');
});
for(const method of [previewStop,previewStatus]) test(`preview ${method} reaches transport while unrelated run is waiting`,async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const start=invoke(previewStart,previewRequest);
  calls[0].finish({ok:true,started:true,ticket:previewRequest.ticket});await start;await flush();
  const hold=invoke('wb_run_status'),request=invoke(method,method===previewStop?previewRequest:{});
  await flush();
  assert.deepEqual(calls.map(c=>c.method),[previewStart,'wb_run_status',method]);
  calls[2].finish();await request;
  calls[1].finish();await hold;
});
test('preview cancel matches both non-empty identifiers and never reaches back across a project switch',async()=>{
  for(const [params,change] of [
    [{...previewRequest,ticket:'old'}],[{...previewRequest,expectedRoot:'D:/Other'}],
    [{...previewRequest,ticket:''}],[{...previewRequest,expectedRoot:''}],
    [previewRequest,'wb_set_project'],[previewRequest,'dispatchAction']
  ]) {
    const {invoke,calls,flush}=isolatedBridge();
    const startArgs=params.ticket && params.expectedRoot ? previewRequest : params;
    const hold=invoke('wb_run_status'),start=invoke(previewStart,startArgs);
    const barrier=change && invoke(change,'switch_project:2');
    const stop=invoke(previewStop,params);
    if(change) {
      assert.deepEqual(calls.map(c=>c.method),['wb_run_status',change]);
      calls[1].finish();await barrier;await flush();
      calls[0].finish();await hold;await flush();
      assert.equal((await start).cancelled,true);assert.equal((await stop).ok,true);
    } else {
      assert.equal(calls.length,1);
      calls[0].finish();await hold;await flush();
      assert.equal(calls[1].method,previewStart);calls[1].finish();await start;await flush();
      assert.equal(calls.at(-1).method,previewStop);
      calls.at(-1).finish({ok:false,error:'stale'});assert.equal((await stop).ok,false);
    }
  }
});
test('preview stop follows the full start reply even on loss, and a retry cannot overtake it',async()=>{
  for(const lost of [false,true]) {
    const {invoke,calls,flush}=isolatedBridge();
    const start=invoke(previewStart,previewRequest);
    const hold=invoke('wb_run_status'),stop=invoke(previewStop,previewRequest);
    const retry=invoke(previewStart,{...previewRequest,ticket:'retry'});
    let release;
    calls[0].finish(new Promise((resolve,reject)=>{release=lost?reject:resolve}));
    await flush();assert.equal(calls.length,1);
    if(lost) {release(Error('lost body'));await assert.rejects(start,/lost body/);}
    else {release({ok:true,started:true});await start;}
    await flush();assert.deepEqual(calls.map(c=>c.method),[previewStart,'wb_run_status',previewStop]);
    calls[1].finish();await hold;await flush();assert.equal(calls.length,3);
    calls[2].finish();await stop;await flush();
    assert.equal(calls[3].params.ticket,'retry');calls[3].finish();await retry;
  }
});
test('preview queue removal wakes status, keeps four slots and leaves abort independent',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const busy=['wb_run_status','wb_read_file','wb_lsp_hover','wb_search_text'].map(m=>invoke(m));
  const start=invoke(previewStart,previewRequest),status=invoke(previewStatus),stop=invoke(previewStop,previewRequest);
  assert.equal((await start).cancelled,true);assert.equal((await stop).cancelled,true);
  assert.equal(calls.length,4);
  const abort=invoke('dispatchAction','abort_task');await flush();
  assert.equal(calls[4].params,'abort_task');calls[4].finish();await abort;
  calls[1].finish();await flush();assert.equal(calls[5].method,previewStatus);
  for(const call of calls)call.finish();
  await Promise.all([...busy,status]);assert.equal(calls.length,6);
});
test('preview failed stop allows a second click and stale events cannot stop the retry',async()=>{
  const {window,calls,run,stop,flush,element}=previewDesigner();
  const start=run(),ticket=calls[0].params.ticket,root=previewRequest.expectedRoot;
  const notify=(phase,id=ticket)=>window.__zan_event_dispatch('designer_preview_status',{ticket:id,root,phase});
  const cancel=stop();await stop();notify('running');
  assert.equal(calls.length,1);assert.equal(element('dsBtnStopPreview').disabled,true);
  calls[0].finish({ok:true,started:true,ticket});await start;await flush();
  assert.equal(calls[1].method,previewStop);calls[1].reject(Error('lost stop'));await cancel;await flush();
  assert.match(element('dsPreviewPill').textContent,/重试/);
  assert.equal(element('dsBtnStopPreview').disabled,false);
  assert.equal(calls[2].method,previewStatus);
  const second=stop();
  calls[2].finish({phase:'idle'});await flush();
  assert.equal(calls[3].method,previewStop);assert.equal(calls[3].params.ticket,ticket);
  assert.equal(element('dsBtnStopPreview').disabled,true);
  notify('cancelled');
  const retry=run();
  calls[3].finish({ok:false,error:'late reply'});await second;await flush();
  assert.equal(calls[4].method,previewStart);assert.notEqual(calls[4].params.ticket,ticket);
  notify('error');assert.equal(element('dsBtnRunPreview').disabled,true);
  assert.doesNotMatch(element('dsPreviewPill').textContent,/重试/);
  calls[4].finish({ok:false,error:'busy'});await retry;await flush();
  assert.match(element('dsPreviewPill').textContent,/启动失败/);
  assert.equal(element('dsBtnRunPreview').disabled,false);
  assert.equal(calls[5].method,previewStatus);calls[5].finish({phase:'idle'});await flush();
});
test('preview confirmed status replaces a lost start or stop reply warning for that ticket',async()=>{
  const {calls,run,stop,flush,element}=previewDesigner();
  const start=run(),ticket=calls[0].params.ticket,root=previewRequest.expectedRoot;
  calls[0].reject(Error('lost start'));await start;await flush();
  assert.equal(calls[1].method,previewStatus);
  calls[1].finish({root,ticket,phase:'running',message:'running'});await flush();
  assert.equal(element('dsBtnRunPreview').disabled,true);
  const running=element('dsPreviewPill').textContent;
  const cancel=stop();
  calls[2].reject(Error('lost stop'));await cancel;await flush();
  assert.equal(calls[3].method,previewStatus);
  calls[3].finish({root,ticket,phase:'cancelled',message:'cancelled'});await flush();
  assert.deepEqual([running,element('dsPreviewPill').textContent],['running','cancelled']);
  assert.equal(element('dsBtnRunPreview').disabled,false);
});
test('preview lost start reply keeps stop guarded until the terminal event',async()=>{
  const {calls,window,run,stop,flush,element}=previewDesigner();
  const start=run(),cancel=stop(),ticket=calls[0].params.ticket;
  calls[0].reject(Error('lost start'));await start;await flush();
  assert.equal(calls[1].method,previewStop);
  assert.equal(element('dsBtnRunPreview').disabled,true,'cannot retry before stop acknowledgement');
  calls[1].finish();await cancel;await flush();
  assert.equal(element('dsBtnRunPreview').disabled,true);
  window.__zan_event_dispatch('designer_preview_status',{ticket,root:previewRequest.expectedRoot,phase:'cancelled'});
  assert.equal(element('dsBtnRunPreview').disabled,false);
});
test('preview recovery holds a lost start across the first failed status and refuses immediate retries',async()=>{
  const {calls,run,flush,element,poll,timers}=previewDesigner();
  const start=run(),ticket=calls[0].params.ticket,root=previewRequest.expectedRoot;
  calls[0].finish(Promise.reject(Error('body lost')));await start;await flush();
  assert.equal(calls[1].method,previewStatus);
  calls[1].reject(Error('status offline'));await flush();
  run();await flush();
  assert.deepEqual(calls.map(c=>c.method),[previewStart,previewStatus],'second start while original ticket is unknown');
  assert.equal(element('dsBtnRunPreview').disabled,true);
  assert.equal(element('dsBtnStopPreview').disabled,false);
  assert.match(element('dsPreviewPill').textContent,/未确认/);
  poll();assert.equal(calls[2].method,previewStatus);
  calls[2].finish({root,ticket,phase:'running',message:'active'});await flush();
  assert.equal(element('dsPreviewPill').textContent,'active');
  poll();calls[3].finish({root,ticket,phase:'exited'});await flush();
  assert.equal(element('dsBtnRunPreview').disabled,false);assert.equal(timers.size,0);
});
test('preview recovery ignores old polls after a switch and permits retry on explicit rejection',async()=>{
  const {window,calls,run,flush,poll,element,timers}=previewDesigner();
  const start=run(),ticket=calls[0].params.ticket,root=previewRequest.expectedRoot;
  calls[0].reject(Error('lost'));await start;await flush();
  calls[1].finish({ok:false,error:'offline'});await flush();poll();
  window.ZanEditor.workspaceRoot=()=>root+'/other';
  window.ZanDesigner.onWorkspaceChanged();
  const next=run();
  calls[2].finish({root,ticket,phase:'running',message:'stale'});await flush();
  assert.equal(calls[3].method,previewStatus);calls[3].finish({phase:'idle'});await flush();
  assert.equal(calls[4].params.expectedRoot,root+'/other');
  assert.equal(element('dsBtnRunPreview').disabled,true);
  calls[4].finish({ok:false,error:'rejected'});await next;await flush();
  assert.equal(element('dsBtnRunPreview').disabled,false);
  const retry=run();
  calls[5].reject(Error('status unavailable'));await flush();
  assert.equal(calls[6].method,previewStart);assert.notEqual(calls[6].params.ticket,calls[4].params.ticket);
  calls[6].finish({ok:true});await retry;await flush();
  calls[7].finish({phase:'idle'});await flush();assert.equal(timers.size,0);
});
test('preview recovery keeps stop usable when the next poll still reports the same worker running',async()=>{
  const {calls,run,stop,flush,element,poll,timers}=previewDesigner();
  const start=run(),ticket=calls[0].params.ticket,root=previewRequest.expectedRoot;
  calls[0].reject(Error('lost'));await start;await flush();
  calls[1].reject(Error('offline'));await flush();
  const cancel=stop();assert.equal(calls[2]?.method,previewStop);
  assert.equal(calls[2].params.ticket,ticket);calls[2].finish();await cancel;await flush();
  poll();calls[3].finish({root,ticket,phase:'running'});await flush();
  assert.equal(element('dsBtnRunPreview').disabled,true);
  assert.equal(element('dsBtnStopPreview').disabled,false);
  const again=stop();assert.equal(calls[4].params.ticket,ticket);calls[4].finish();await again;await flush();
  poll();calls[5].finish({phase:'idle'});await flush();
  assert.equal(element('dsBtnRunPreview').disabled,false);assert.equal(timers.size,0);
});
test('window, picker, abort and confirmation stay accessible with four occupied RPC groups',async()=>{
  const {window,invoke,native,calls,flush}=isolatedBridge();
  const work=['wb_search_text','wb_write_file','wb_lsp_hover','getDashboardState','wb_dap_status'].map(m=>invoke(m));
  assert.equal(calls.length,4);
  for(const method of ['__get_window_state','browse_folder','wb_pick_project_file']){
    const pending=invoke(method),msg=native.shift();assert.equal(msg.method,method);
    window.__zan_rpc_resolve(msg.id,{ok:true});assert.ok((await pending).ok);
  }
  const stop=invoke('dispatchAction','abort_task'),approve=invoke('dispatchAction','resolve_user_confirm:{}');
  await flush();assert.equal(calls[4].params,'abort_task');calls[4].finish();await stop;
  await flush();assert.equal(calls[5].params,'resolve_user_confirm:{}');calls[5].finish();await approve;
  calls[0].finish();await flush();assert.equal(calls[6].method,'wb_dap_status');
  for(const job of calls)job.finish();await Promise.all(work);assert.equal(native.length,0);
});
test('RPC transport failure releases the next write once, and project change waits for old work',async()=>{
  const {invoke,calls,flush,native}=isolatedBridge();
  const first=invoke('wb_write_file',{content:'first'}),second=invoke('wb_write_file',{content:'second'});
  const search=invoke('wb_search_text'),change=invoke('dispatchAction','switch_project:2'),read=invoke('wb_read_file');
  assert.deepEqual(calls.map(j=>j.method),['wb_write_file','wb_search_text']);
  calls[0].reject(Error('lost response'));await assert.rejects(first,/lost response/);await flush();
  assert.equal(calls[2].params.content,'second');calls[2].finish();await second;await flush();
  assert.equal(calls.length,4);assert.equal(calls[3].params,'switch_project:2');calls[3].finish();await change;await flush();
  calls[1].finish();await search;await flush();
  assert.equal(calls[4].method,'wb_read_file');calls[4].finish();await read;
  assert.equal(calls.length,5);assert.equal(native.length,0);
});
test('bridge versioned symbols body cannot stall change, save or close on either target',async()=>{
  for (const targetSeq of [0,7]) {
    const {invoke,calls,flush}=isolatedBridge();
    const target={expectedRoot:'D:/Shop',path:targetSeq?'Notes.zan':'src/Main.zan',lspSession:3,targetSeq};
    const symbols=invoke('wb_lsp_symbols',{...target,documentVersion:11});
    let release;
    calls[0].finish(new Promise(resolve=>{release=resolve}));
    await flush();
    const change=invoke('wb_lsp_change',{...target,openVersion:9,baseVersion:11,content:'class Edited {}'});
    const save=invoke('wb_lsp_save',{...target,openVersion:9,baseVersion:12,content:'class Edited {}'});
    const close=invoke('wb_lsp_close',{...target,openVersion:9,documentVersion:12});
    const sent=()=>calls.map(c=>c.method);
    await flush();
    assert.deepEqual(sent(),['wb_lsp_symbols','wb_lsp_change']);
    calls[1].finish({ok:true,version:12});await flush();
    assert.deepEqual(sent(),['wb_lsp_symbols','wb_lsp_change','wb_lsp_save']);
    assert.equal(calls[2].params.content,'class Edited {}');
    calls[2].finish();await flush();
    assert.deepEqual(sent(),['wb_lsp_symbols','wb_lsp_change','wb_lsp_save','wb_lsp_close']);
    assert.deepEqual(calls[3].params,{...target,openVersion:9,documentVersion:12});
    calls[3].finish();await Promise.all([change,save,close]);
    const stale={ok:false,staleDocument:true};
    release(stale);assert.deepEqual(await symbols,stale);await flush();
    assert.equal(calls.length,4);
  }
});
test('bridge versioned reads alone may overlap a later write, never an earlier document operation',async()=>{
  const ticket={path:'src/Main.zan',documentVersion:4};
  for (const name of ['symbols','complete','hover','signature','definition','references','semantic_tokens',
    'inlay_hints','highlight','folding']) {
    const {invoke,calls,flush}=isolatedBridge();
    const open=invoke('wb_lsp_open',{path:ticket.path,content:'class Main {}'});
    const query=invoke('wb_lsp_'+name,ticket);
    const save=invoke('wb_lsp_save_batch',{op:'save',files:[]});
    const write=invoke('wb_write_file',{path:'other.txt',content:'one'});
    assert.deepEqual(calls.map(c=>c.method),['wb_lsp_open']);
    calls[0].finish({ok:true,version:4});await flush();
    assert.deepEqual(calls.map(c=>c.method),['wb_lsp_open','wb_lsp_'+name,'wb_lsp_save_batch']);
    assert.deepEqual(calls[1].params,ticket);
    calls[2].finish();await flush();
    assert.equal(calls[3].method,'wb_write_file');
    calls[3].finish();calls[1].finish();await Promise.all([open,query,save,write]);
  }
});
test('bridge versioned read guard preserves legacy, full text and non-query LSP ordering',async()=>{
  const valid={path:'Main.zan',documentVersion:1};
  const cases=[{},JSON.stringify(valid),{content:'class Main {}'},...['',null,undefined].map(content=>({...valid,content})),
    ...[0,-1,1.5,2147483648,Infinity,true,'1'].map(documentVersion=>({...valid,documentVersion})),
    Object.create(valid),{...valid,toJSON:()=>({content:'class Legacy {}'})}];
  const ordered=['open','change','save','save_batch','close','start','status','diagnostics','format',
    'prepare_rename','rename','code_actions','unknown'];
  for (const [method,args] of [...cases.map(p=>['wb_lsp_symbols',p]),...ordered.map(m=>['wb_lsp_'+m,valid])]) {
    const {invoke,calls,flush}=isolatedBridge();
    const first=invoke(method,args),second=invoke('wb_lsp_close',valid);
    await flush();assert.deepEqual(calls.map(c=>c.method),[method]);
    calls[0].finish();await flush();assert.equal(calls[1].method,'wb_lsp_close');
    calls[1].finish();await Promise.all([first,second]);
  }
});
test('bridge versioned symbol bursts share only identical unsent reads and never cross a project switch',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const ticket={path:'Main.zan',expectedRoot:'D:/Shop',documentVersion:4,lspSession:8,targetSeq:5};
  const symbols=p=>invoke('wb_lsp_symbols',p);
  const first=symbols(ticket),again=Array.from({length:40},()=>symbols({...ticket}));
  const other={...ticket,targetSeq:6};
  const next=symbols(other);
  other.content='do not send';other.documentVersion=0;
  const change=invoke('wb_set_project',{root:'D:/Shop'}),after=symbols(ticket);
  await flush();assert.deepEqual(calls.map(c=>c.method),['wb_lsp_symbols','wb_set_project']);
  calls[1].finish();await change;await flush();
  calls[0].finish({ok:false,staleTarget:true});await flush();
  assert.equal((await first).staleTarget,true);
  assert.deepEqual(calls[2].params,ticket);calls[2].finish({ok:true,symbols:['Main']});await flush();
  assert.deepEqual(calls[3].params,{...ticket,targetSeq:6});
  for (const reply of await Promise.all(again)) assert.deepEqual(reply.symbols,['Main']);
  assert.equal(calls.length,4);
  calls[3].finish();await flush();assert.equal(calls[4].method,'wb_lsp_symbols');
  calls[4].finish();await Promise.all([next,after]);assert.equal(calls.length,5);
});
test('bridge versioned symbol sharing stops at dispatched writes even after they leave the queue',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const ticket={path:'src/Main.zan',documentVersion:4,lspSession:8,targetSeq:0};
  const symbols=()=>invoke('wb_lsp_symbols',ticket);
  const held=symbols(),before=symbols();
  const edit=invoke('wb_lsp_change',{path:'src/Other.zan',content:'class Other {}',baseVersion:2});
  assert.equal(calls[1].method,'wb_lsp_change');
  calls[1].finish();await edit;await flush();
  const after=symbols(),diags=invoke('wb_lsp_diagnostics',ticket),duplicate=symbols();
  assert.equal(calls[2].method,'wb_lsp_diagnostics');
  calls[2].finish();await diags;
  calls[0].finish();await held;await flush();
  assert.equal(calls[3].method,'wb_lsp_symbols');
  calls[3].finish({ok:true,symbols:['first']});await flush();
  assert.equal(calls.length,5);
  calls[4].finish({ok:true,symbols:['second']});await flush();
  assert.deepEqual((await before).symbols,['first']);
  assert.deepEqual((await after).symbols,['second']);
  assert.deepEqual((await duplicate).symbols,['second']);
  assert.equal(calls.length,5);
});
test('bridge versioned read backlog is bounded per window and releases on body failure without replay',async()=>{
  const a=isolatedBridge(),b=isolatedBridge();
  const hover=(w,line)=>w.invoke('wb_lsp_hover',{path:'Main.zan',documentVersion:2,line});
  const first=hover(a,0),queue=Array.from({length:16},(_,i)=>hover(a,i+1));
  const overflow=hover(a,17),second=hover(b,17),close=a.invoke('wb_lsp_close',{path:'Main.zan'});
  await a.flush();
  assert.deepEqual(a.calls.map(c=>c.method),['wb_lsp_hover','wb_lsp_close']);
  assert.equal(b.calls.length,1);
  const busy=await overflow;
  assert.equal(busy.ok,false);assert.equal(busy.retry,true);
  b.calls[0].finish();a.calls[1].finish();await Promise.all([second,close]);
  a.calls[0].finish(Promise.reject(Error('bad body')));await assert.rejects(first,/bad body/);
  for (let i=0;i<queue.length;i++) {
    await a.flush();
    assert.equal(a.calls.length,i+3);
    assert.equal(a.calls.at(-1).params.line,i+1);
    a.calls.at(-1).finish();
  }
  await Promise.all(queue);await a.flush();assert.equal(a.calls.length,18);
});
test('bridge writes wait for the prior response body in either order without replaying agentActive',async()=>{
  for(const reverse of [false,true]) {
    const {invoke,calls,flush,native}=isolatedBridge();
    const jobs=[['wb_write_file',{path:'phase.txt',content:'closing'}],['wb_lsp_save',{path:'src/App.zan',content:'edit'}]];
    if(reverse)jobs.reverse();
    const [first,second]=jobs.map(args=>invoke(...args));
    await flush();
    assert.deepEqual(calls.map(c=>c.method),[jobs[0][0]],'second writer reached the host before the first replied');
    let release;
    calls[0].finish(new Promise(resolve=>{release=resolve}));
    await flush();assert.equal(calls.length,1,'headers alone do not finish a save');
    release({ok:true});assert.equal((await first).ok,true);await flush();
    assert.deepEqual(calls.map(c=>c.method),jobs.map(([method])=>method));
    const conflict={ok:false,agentActive:true};
    calls[1].finish(conflict);assert.deepEqual(await second,conflict);await flush();
    assert.equal(calls.length,2);assert.equal(native.length,0);
  }
});
test('bridge writes preserve file tree, batch recovery and project configuration ordering',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const sequence=[
    ['wb_create_item',{path:'src/New.zan'}],['wb_lsp_save_batch',{op:'save'}],
    ['wb_copy_file',{}],['wb_lsp_save_batch',{op:'restore'}],
    ['wb_rename_file',{}],['wb_lsp_save_batch',{op:'keep'}],
    ['wb_delete_file',{}],['wb_publish_config_save',{}],
    ['wb_directory_action',{action:'move'}],['wb_lsp_save',{content:''}],
    ['wb_directory_action',{action:'copy'}],['wb_lsp_save_batch',{op:'inspect'}],
    ['wb_directory_action',{action:'deleteEmpty'}],['wb_lsp_save',{content:'done'}]
  ];
  const all=sequence.map(args=>invoke(...args));
  for(const [i,[method,params]] of sequence.entries()) {
    assert.equal(calls.length,i+1,method);
    assert.equal(calls[i].method,method);assert.deepEqual(calls[i].params,params);
    calls[i].finish();await flush();
  }
  await Promise.all(all);assert.equal(calls.length,sequence.length);
});
test('bridge writes queued behind reads cannot be overtaken by another writer or a later same-lane read',async()=>{
  for(const reverse of [false,true]) {
    const {invoke,calls,flush}=isolatedBridge();
    const files=['wb_read_file','wb_write_file','wb_stat_file'], lsp=['wb_lsp_hover','wb_lsp_save','wb_lsp_change'];
    const [a,b]=reverse?[lsp,files]:[files,lsp];
    const order=[a[0],b[0],a[1],b[1],b[2],a[2]];
    const work=order.map(method=>invoke(method,{content:'x'}));
    const sent=()=>calls.map(c=>c.method);
    assert.deepEqual(sent(),order.slice(0,2),'ordinary reads must overlap');
    calls[1].finish();await flush();
    assert.deepEqual(sent(),order.slice(0,2),'earlier queued writer owns the next turn');
    calls[0].finish();await flush();assert.deepEqual(sent(),order.slice(0,3));
    calls[2].finish();await flush();assert.deepEqual(sent(),[...order.slice(0,4),a[2]]);
    calls[3].finish();await flush();assert.deepEqual(sent(),[...order.slice(0,4),a[2],b[2]]);
    calls[4].finish();calls[5].finish();await Promise.all(work);
  }
});
test('bridge writes release on transport and JSON errors while cancellation, search and project barriers remain live',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const first=invoke('wb_lsp_save',{content:'first'}),second=invoke('wb_write_file',{content:'second'});
  const batch=invoke('wb_lsp_save_batch',{op:'save'}),search=query=>invoke('wb_search_text',{query,interactive:true});
  const active=search('active'),old=search('old'),latest=search('latest');
  const poll=invoke('getDashboardState'),debug=invoke('wb_dap_status'),extra=invoke('wb_solution_sources');
  const change=invoke('wb_set_project'),next=invoke('wb_write_file',{content:'new project'}),after=search('after');
  assert.equal((await old).superseded,true);
  assert.deepEqual(calls.map(c=>c.method),['wb_lsp_save','wb_search_text','getDashboardState','wb_dap_status']);
  const abort=invoke('dispatchAction','abort_task');await flush();
  assert.equal(calls.length,5);assert.equal(calls[4].params,'abort_task');calls[4].finish();await abort;
  calls[0].reject(Error('lost response'));await assert.rejects(first,/lost response/);await flush();
  assert.equal(calls.length,6);assert.equal(calls[5].params.content,'second');
  calls[5].finish(Promise.reject(Error('bad JSON')));await assert.rejects(second,/bad JSON/);await flush();
  assert.equal(calls.length,7);assert.equal(calls[6].method,'wb_lsp_save_batch');
  calls[1].finish();calls[2].finish();calls[3].finish();await flush();
  assert.equal(calls.length,7);
  calls[6].finish();await flush();assert.equal(calls.length,8);assert.equal(calls[7].method,'wb_set_project');
  calls[7].finish();await flush();assert.equal(calls.length,11);
  assert.equal((await latest).superseded,true);
  assert.equal(calls[8].method,'wb_solution_sources');assert.equal(calls[9].params.content,'new project');assert.equal(calls[10].params.query,'after');
  calls[8].finish();calls[9].finish();calls[10].finish();
  await Promise.all([batch,active,poll,debug,extra,change,next,after]);
  await flush();assert.equal(calls.length,11);
});
test('bridge writes stay window-local and a failed request encoding releases both lanes',async()=>{
  const a=isolatedBridge(),b=isolatedBridge();
  const save=a.invoke('wb_lsp_save',{content:'pending'}),other=b.invoke('wb_write_file',{content:'separate'});
  assert.equal(a.calls.length,1);assert.equal(b.calls.length,1);
  b.calls[0].finish({ok:false,agentActive:true});assert.equal((await other).agentActive,true);
  const broken=a.invoke('wb_write_file',{toJSON(){throw Error('cannot encode')}});
  const next=a.invoke('wb_lsp_save_batch',{op:'save'}),read=a.invoke('wb_read_file');
  assert.equal(a.calls.length,1);
  a.calls[0].finish();await assert.rejects(broken,/cannot encode/);await a.flush();
  assert.deepEqual(a.calls.map(c=>c.method),['wb_lsp_save','wb_lsp_save_batch','wb_read_file']);
  a.calls[1].finish();a.calls[2].finish();await Promise.all([save,next,read]);
  assert.equal(b.calls.length,1);
});
test('solution scan cannot queue a run stop and a ticketed recheck stop bypasses a busy dashboard',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const scan=invoke('wb_solution_sources'),poll=invoke('getDashboardState');
  const start=invoke('dispatchAction','recheck_task:{"mode":"start","project":"shop","root":"D:/Shop"}');
  const runStop=invoke('wb_solution_stop',{session:'active'});
  const stop=invoke('dispatchAction','recheck_task:{"mode":"stop","ticket":"one","project":"shop","root":"D:/Shop"}');
  await flush();
  assert.deepEqual(calls.map(c=>c.method),['wb_solution_sources','getDashboardState','wb_solution_stop','dispatchAction']);
  assert.match(calls[3].params,/"mode":"stop"/);
  calls[3].finish();calls[2].finish();await Promise.all([stop,runStop]);
  assert.equal(calls.length,4);
  calls[1].finish();await poll;await flush();
  assert.match(calls[4].params,/"mode":"start"/);
  calls[0].finish();calls[4].finish();await Promise.all([start,scan]);
});
test('title bar only starts the first drag and ignores embedded controls',()=>{
  const {listeners,native}=isolatedBridge();
  const target={tagName:'DIV',closest:selector=>selector==='[data-zan-drag]'?{}:null};
  for(const detail of [1,2])listeners.mousedown({button:0,detail,target});
  listeners.dblclick({button:0,target});
  listeners.mousedown({button:0,detail:1,target:{...target,tagName:'BUTTON'}});
  assert.deepEqual(native.map(m=>m.action),['drag','toggleMaximize']);
});

test('index digests cannot outlive the associated source, edits or workspace',()=>{
  intel.clearWorkspaceIndex();
  for(const [file,source] of [['Page.html','<button id="ok"></button>'],['Page.zan','class Page {}'],['Empty.zan','']]) {
    intel.indexWorkspaceFile(file,source,'disk');
    assert.equal(intel.matchingSource(file,'disk'),source);
    assert.equal(intel.matchingSource(file,'other'),undefined);
    intel.indexWorkspaceFile(file,source);
    assert.equal(intel.indexedDigest(file),'disk');
    intel.indexWorkspaceFile(file,source+' ');
    assert.equal(intel.indexedDigest(file),undefined);
    assert.equal(intel.matchingSource(file,'disk'),undefined);
    intel.indexWorkspaceFile(file,source,'again');
    intel.removeWorkspaceFile(file);
    assert.equal(intel.matchingSource(file,'again'),undefined);
    intel.indexWorkspaceFile(file,source,'disk');
  }
  intel.retainWorkspaceFiles(['Page.zan']);
  assert.equal(intel.indexedDigest('Page.html'),undefined);
  assert.equal(intel.indexedDigest('Page.zan'),'disk');
  intel.clearWorkspaceIndex();assert.equal(intel.indexedDigest('Page.zan'),undefined);
});
test('interactive search drops queued obsolete queries without touching tools or another project',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const search=query=>invoke('wb_search_text',{query,interactive:true});
  const first=search('first'),old=search('old'),tool=invoke('wb_search_text',{query:'tool'}),latest=search('latest');
  const change=invoke('wb_set_project'),after=search('after');
  await flush();assert.deepEqual(calls.map(c=>c.method),['wb_search_text','wb_set_project']);
  assert.equal((await old).superseded,true);assert.equal((await latest).superseded,true);
  calls[1].finish();await change;await flush();
  for(const [i,q] of [[0,'first'],[2,'tool'],[3,'after']]){
    assert.equal(calls[i].params.query,q);calls[i].finish();await flush();
  }
  await Promise.all([first,tool,latest,change,after]);
});
test('background indexing yields between batches to ordered file writes and reads',async()=>{
  const {invoke,calls,flush}=isolatedBridge();
  const work=['wb_index_sources','wb_write_file','wb_read_file','wb_index_sources'];
  const all=work.map(method=>invoke(method));
  for(const [i,method] of work.entries()){
    assert.equal(calls.length,i+1);assert.equal(calls[i].method,method);
    calls[i].finish();await flush();
  }
  await Promise.all(all);
});
test('long masked comments keep UTF-16 declaration positions and ignore apparent methods',()=>{
  const prefix='/*'+'x'.repeat(32000)+'😀 public int Hidden() {} */ ';
  intel.clearWorkspaceIndex();
  intel.indexWorkspaceFile('Long.zan',`class Long {\n${prefix}public int Visible() { return 0; }\n//${'a'.repeat(32000)}\n}`);
  const row=intel.searchSymbols('Visible')[0];
  assert.equal(row.line,2);assert.equal(row.column,prefix.length+'public int '.length+1);
  assert.deepEqual(intel.searchSymbols('Hidden'),[]);
  intel.clearWorkspaceIndex();
});


test('task documentation finds exact numbers and project paths with UTF-16 editor positions',()=>{
  const match=window.ZanTaskTracking.matchDocuments([{numericId:1,id:'T-01',writeFiles:'src/Invoice.zan,web/bill.js'}]);
  assert.deepEqual(match('# 计价\n📦 `T-01`'),{line:2,column:5,label:'T-01'});
  assert.deepEqual(match('参见 [计价](src/Invoice.zan)'),{line:1,column:9,label:'src/Invoice.zan'});
  assert.deepEqual(match('`web/bill.js:52`'),{line:1,column:2,label:'web/bill.js'});
  for(const text of ['T-010','OT-01','T-01-1','lib/src/Invoice.zan','src/Invoice.zan.old','src/Invoice.zan2','web/bill.jsx','src/Other.zan'])assert.equal(match(text),null,text);
});


test('quoted resource paths keep spaces and exact positions without matching a filename prefix',()=>{
  const path='tests/中文 值.json';
  const match=window.ZanTaskTracking.matchDocuments([{numericId:1,id:'T-01',evidenceFiles:[path,'src/users.sql','src/users.sql old.txt']}]);
  assert.deepEqual(match('# 数据\r\n📦 `tests/中文 值.json:12:3`'),{line:2,column:5,label:path});
  assert.deepEqual(match('读取 "tests/中文 值.json"'),{line:1,column:5,label:path});
  assert.deepEqual(match("'src/users.sql old.txt'"),{line:1,column:2,label:'src/users.sql old.txt'});
  assert.deepEqual(match('`src/users.sql old.txt.bak`，再查 `src/users.sql`')?.label,'src/users.sql');
  for(const text of ['`src/users.sql old.txt.bak`','"src/users.sql old"','`lib/tests/中文 值.json`','`tests/中文 值.json.old`'])assert.equal(match(text),null,text);
});

test('task documentation includes recorded test entries when the task has no explicit write list',()=>{
  const match=window.ZanTaskTracking.matchDocuments([{numericId:5,id:'T-05',evidenceFiles:['src/Price.zan','tests/unit/PriceTests.zan']}]);
  assert.deepEqual(match('见 `tests/unit/PriceTests.zan`'),{line:1,column:4,label:'tests/unit/PriceTests.zan'});
  assert.equal(match('tests/PriceTests.zan'),null);
  assert.equal(match('tests/unit/PriceTests.zan.bak'),null);
});

test('linked document edits target only a unique, closed top-level block and preserve line endings',()=>{
  const {taskBlock,linkedBlocks}=window.ZanTaskTracking;
  const task={id:'T-01',title:'计价',requirements:'3 件 42\n```js\nrun()\n```'};
  const old='```zan-task T-01\r\n计价\r\n3 件 36\r\n```';
  const updated=taskBlock(task,'\r\n');
  const [change]=linkedBlocks('人工原文\r\n'+old+'\r\n后记',[task]);
  assert.equal(change.line,2);assert.equal(change.find,old);assert.equal(change.text,updated);
  assert.ok(updated.startsWith('````zan-task T-01\r\n'));
  assert.equal(linkedBlocks(updated,[task])[0].find,updated);
  for(const text of [old+'\n'+old,old.slice(0,-3),old.replace('T-01','T-02'),'````text\n'+old+'\n````',old.split('\r\n').map(line=>'> '+line).join('\n')])assert.deepEqual(linkedBlocks(text,[task]),[]);
});
