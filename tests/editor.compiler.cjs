// Use actual Zan compiler diagnostics to check the local quick fix without a language server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
global.window = {};
require('../web/zan-relations.js');
require('../web/zan-actions.js');
require('../web/zan-refactor.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense.js');
require('../web/zan-workspace.js');
const sdk = path.resolve(process.env.ZAN_HOME || path.join(__dirname, '../../zan-lang'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const compiler = process.env.ZANC || path.join(sdk, 'build', 'zanc' + suffix);
// Verify the shipped offline signatures against the same SDK used to compile this test.
for (const name of ['File','Directory','Path','FileInfo']) {
  const file=path.join(sdk,'stdlib','System','IO',name+'.zan');
  const sdkText=fs.readFileSync(file,'utf8').replace(/\s+/g,' ');
  for (const m of window.ZanIntelliSense.TYPE_CATALOG[name].members) {
    const signature=`public static ${m.ret} ${m.name}${m.sig}`;
    assert.ok(sdkText.includes(signature),`SDK mismatch in ${name}: ${signature}`);
  }
}
console.log('PASS offline System.IO signatures agree with the installed SDK');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zan-quickfix-'));
const src = path.join(root, 'src');
const exe = path.join(root, 'cache' + suffix);
function write(name, text) {
  fs.writeFileSync(path.join(name.startsWith('src/') ? root : src, name), text);
  window.ZanRelations.update(name, text);
}
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, windowsHide: true, timeout: 90000,
    encoding: 'utf8', env: { ...process.env, ZAN_HOME: sdk } });
  if (result.error) throw result.error;
  return { status: result.status, log: result.stdout + result.stderr };
}
try {
  fs.mkdirSync(src);
  const probe=path.join(root,'BuiltinProbe.zan');
  const calls=`using System;
using System.Collections.Generic;
class Probe { static void Main() {
    int parsed=int.Parse("42"); long big=long.Parse("42"); double frac=double.Parse("0.5"); bool flag=bool.Parse("true");
    int max=int.MaxValue; bool okInt=int.TryParse("1",out parsed); bool okLong=long.TryParse("2",out big);
    bool okDouble=double.TryParse("3.0",out frac); bool okBool=bool.TryParse("true",out flag);
    string report=parsed.ToString()+big.ToString()+frac.ToString()+flag.ToString();
    int number=Convert.ToInt32("5"); Console.WriteLine(number); Console.WriteLine(report);
    byte[] buffer=report.ToBytes(); string back=buffer.ToStr();
    var fifo=new Queue<int>(); fifo.Enqueue(parsed); int first=fifo.Dequeue();
    var stack=new Stack<string>(); stack.Push(back); string last=stack.Pop();
    int[] ids=new int[2]; Array.Sort(ids); Array.Copy<int>(ids,ids,2);
    string s="a"; int n=0; var xs=new List<string>(); var d=new Dictionary<string,int>();
    xs.Add(s.TrimStart()); xs.AddRange(s.Split(',')); string joined=string.Join(",",xs);
    int pos=joined.IndexOf('a',0); bool ok=d.TryAdd(s,pos); ok=d.TryGetValue(s,out n); ok=d.Remove(s);
    var log=new StringBuilder(32); long offset=2;
    log.Append(s+"/"+n).Append(offset+pos).AppendLine(joined.Length-1);
    xs.Add((s+joined).Substring(pos+1, joined.Length-1).Trim());
    log.Append(ok ? s : "fallback"); log.Append(ok ? n : offset);
    log.Append(s != null && s.Length >= 1 || !ok);
    try { throw new Exception(s); } catch (Exception ex) { log.Append(ex.Message); }
} }`;
  fs.writeFileSync(probe,calls);
  const valid=run(compiler,[probe,'--auto-stdlib','--check-only']);
  assert.equal(valid.status,0,valid.log);
  fs.writeFileSync(probe,calls.replace('string.Join(",",xs)','xs.Join(",")'));
  const invalid=run(compiler,[probe,'--auto-stdlib','--check-only']);
  assert.notEqual(invalid.status,0);assert.match(invalid.log,/no matching overload for 'Join'/);
  fs.writeFileSync(probe,calls.replace('s+"/"+n','s+new Probe()'));
  const badConcat=run(compiler,[probe,'--auto-stdlib','--check-only']);
  assert.notEqual(badConcat.status,0);assert.match(badConcat.log,/S0116/);
  fs.writeFileSync(probe,calls.replace('ok ? s : "fallback"','ok ? s : n'));
  const badBranch=run(compiler,[probe,'--auto-stdlib','--check-only']);
  assert.notEqual(badBranch.status,0);assert.match(badBranch.log,/S0117/);
  console.log('PASS compiler conditional, boolean and exception expressions, rejected conflicting branches');
  console.log('PASS compiler builtin signatures, grouped receivers, arithmetic, rejected List.Join and invalid concatenation');
  write('src/Contracts.zan', `interface IStore<T> { T Read(int id); void Save(T value); }
interface ICache<U> : IStore<U> { async U Load(string key); }
abstract class CacheBase { protected abstract int Count(); }`);
  const source = `class Cache : CacheBase, ICache<string> {
    public string Read(int key) { return "existing"; }
}
class Program { static void Main() { Cache c = new Cache(); } }`;
  write('src/Cache.zan', source);
  const before = run(compiler, [src, '--auto-stdlib', '--check-only']);
  assert.notEqual(before.status, 0, before.log);
  assert.match(before.log, /E1015/);
  assert.match(before.log, /E2093/);
  const fix = window.ZanActions.implement('src/Cache.zan', source, 1, 7);
  assert.equal(fix?.title, '实现接口和抽象方法（3 项）');
  const result = source.slice(0, fix.start) + fix.text + source.slice(fix.start);
  assert.match(result, /protected override int Count\(\)/);
  assert.match(result, /public async string Load\(string key\)/);
  assert.match(result, /public void Save\(string value\)/);
  write('src/Cache.zan', result);
  assert.equal(window.ZanActions.implement('src/Cache.zan', result, 1, 7), null);
  const order = `class Order {
    private readonly int _id;
    private string _name;
    public int Count = 5;
}`;
  write('src/Order.zan', order);
  write('src/Cache.zan', result.replace('Cache c = new Cache();', `Cache c = new Cache();
    Order empty = new Order();
    Order item = new Order(42, "defined");
    if (empty.Count != 5 || item.Id != 42 || item.Name != "defined" || item.Count != 5) {
        throw new System.Exception("constructor did not preserve field values");
    }
    item.Name = "updated";
    if (item.Name != "updated") { throw new System.Exception("property setter failed"); }`));
  const noCtor = run(compiler, [src, '--auto-stdlib', '--check-only']);
  assert.notEqual(noCtor.status, 0);
  assert.match(noCtor.log, /E2018/);
  const ctor = window.ZanActions.generateConstructor('src/Order.zan', order, 1, 8);
  assert.equal(ctor?.title, '生成构造函数（2 个字段）');
  const constructed = order.slice(0, ctor.start) + ctor.text + order.slice(ctor.start);
  write('src/Order.zan', constructed);
  const props = window.ZanActions.generateProperties('src/Order.zan', constructed, 2, 1, '    ',
    { start: constructed.indexOf('private'), end: constructed.indexOf('public int Count') });
  assert.equal(props?.title, '生成公开属性（2 项）');
  const generated = constructed.slice(0, props.start) + props.text + constructed.slice(props.start);
  write('src/Order.zan', generated);
  const priceBook = 'class PriceBook {}';
  write('src/PriceBook.zan', priceBook);
  const bill = `class Bill {
    public static int Run(PriceBook book, int units) {
        int total = book.Calculate(units, "VIP");
        Log(total);
        return total;
    }
}`;
  write('src/Bill.zan', bill);
  const missing = run(compiler, [src, '--auto-stdlib', '--check-only']);
  assert.notEqual(missing.status, 0);
  assert.match(missing.log, /S0114.*Calculate/);
  assert.match(missing.log, /S0114.*Log/);
  const calculate = window.ZanActions.generateMethod('src/Bill.zan', bill, 3, 28);
  assert.equal(calculate.path, 'src/PriceBook.zan');
  assert.equal(calculate.signature, 'public int Calculate(int units, string arg2)');
  const add = (text, fix) => text.slice(0, fix.start) + fix.text + text.slice(fix.start);
  write(calculate.path, add(priceBook, calculate));
  const log = window.ZanActions.generateMethod('src/Bill.zan', bill, 4, 11);
  assert.equal(log.path, 'src/Bill.zan');
  assert.equal(log.signature, 'private static void Log(int total)');
  write(log.path, add(bill, log));
  // Later refactoring fixtures reindex the entry point as Cache.zan.
  window.ZanRelations.remove('src/Cache.zan');
  write('Store.zan', `public class Store<T> {
    public T Current;
    public T Read(int id) { return Current; }
    public void Save(T value) { Current = value; }
}`);
  write('Sales.zan', `public class Sale { public int Total(int units) { return units; } }
public class Sales : Store<Sale> {}`);
  write('Client.zan', `class Client {
    public static void Check() {
        var sales = new Sales();
        sales.Save(new Sale());
        var item = sales.Read(7);
        int sum = item.Total(2) + sales
            .Read(8)
            .Total(3);
        if (sum != 5) { throw new System.Exception("generic receiver mismatch"); }
    }
}`);
  const totals = window.ZanRelations.list('Sales.zan').find(r=>r.symbol.name==='Total');
  assert.deepEqual(totals.incoming.map(e=>e.site.line),[6,8]);
  const pricing = `class Pricing {
    static int calls;
    static int Price(int units) { calls = calls + 1; return units * 4; }
    static int Total(int units, int tax) {
        int gross = Price(units);
        int net = gross - tax;
        return net;
    }
    public static void Check() {
        if (Total(7, 3) != 25 || calls != 1) { throw new System.Exception("unexpected value or call count"); }
        if (Total(2, 6) != 2 || calls != 2) { throw new System.Exception("unexpected second result"); }
    }
}`;
  write('Pricing.zan', pricing);
  write('Cache.zan', fs.readFileSync(path.join(src, 'Cache.zan'), 'utf8')
    .replace('Cache c = new Cache();', 'Cache c = new Cache(); Pricing.Check(); Client.Check();'));
  // Apply an actual completion edit and validate the generated declaration and
  // method-group overload by compiling, invoking and removing both handlers.
  const events=`public delegate void QuantityChanged(int quantity);
class Counter {
    public event QuantityChanged Changed;
    public void Fire() { Changed.Invoke(5); }
}
class BindingTest {
    static int received;
    static void Record(string wrong) { received = -1; }
    static void Record(int n) { received = received + n; }
    public static void Check() {
        Counter source = new Counter();
        source.Changed += Record;
        source.Changed += ;
        source.Fire();
        source.Changed -= OnChanged;
        source.Fire();
        if (received != 20) { throw new System.Exception("unexpected handlers"); }
        Dispatch(Record); Dispatch(BindingTest.Record);
        if (received != 26) { throw new System.Exception("wrong method group overload"); }
        Dispatch((int n) => { Record(n); });
        if (received != 29) { throw new System.Exception("wrong lambda overload"); }
    }
    static void Dispatch(QuantityChanged handler) { handler(3); }
}`;
  const syntax=window.ZanRelations.analyze(events);
  const scope=window.ZanRelations.scopeAt(syntax,{lineNumber:13,column:27});
  const stub=window.ZanActions.handlerStub(scope,events,'Changed',syntax.delegates[0]);
  assert.equal(stub.signature,'private static void OnChanged(int quantity)');
  const wired=(events.slice(0,stub.start)+stub.text+events.slice(stub.start)).replace('+= ;','+= '+stub.name+';');
  write('BindingTest.zan',wired.replace(stub.placeholder,'received = received + quantity * 2;'));
  const record=window.ZanRelations.list('BindingTest.zan').find(d=>d.symbol.name==='Record' && d.symbol.signature==='(int)');
  const passed=record.callbackRefs.filter(r=>r.kind.startsWith('委托实参'));
  assert.equal(passed.filter(r=>!r.kind.includes('Lambda')).length,2);
  assert.equal(passed.filter(r=>r.kind.includes('Lambda 内调用')).length,1);
  assert.equal(record.incoming.length,0);
  const field=window.ZanRelations.projectCalls().slots.find(s=>s.symbol.owner==='Counter');
  assert.deepEqual(field.callbacks.filter(c=>c.handler).map(c=>c.handler.name+c.handler.signature),['Record(int)','OnChanged(int)','OnChanged(int)']);
  write('Cache.zan',fs.readFileSync(path.join(src,'Cache.zan'),'utf8').replace('Pricing.Check();','Pricing.Check(); BindingTest.Check();'));
  // Compile the first ranked edits themselves, so an invalid insertion or a
  // different overload selected by the real compiler fails the runtime check.
  let ranked=`using System;
class RankedValues {
    static int Calculate(string code, int quantity) { return quantity * 100; }
    static int Calculate(int id, string label) { return -1; }
    static int Total(string code, int quantity) {
        int available = 20;
        int subtotal = Calculate(code, |);
        return subtotal;
    }
    static int LineTotal(int price, int quantity) { return price * quantity; }
    static int InvoiceTotal(int quantity) {
        int billableUnits = quantity - 1;
        int goods = LineTotal(120, billableUnits);
        int handling = LineTotal(15, billableUnits);
        int shipping = LineTotal(5, |);
        return goods + handling + shipping;
    }
    static int Identity(int units) {
        int picked = |;
        return |;
    }
    int lineNumber;
    int Update(int line, int column) {
        this.lineNumber = |;
        return |;
    }
    static int Save(int amount) { return amount; }
    static int Discount(int amount) {
        int netAmount = amount - 2;
        if (netAmount < 0) return 0;
        return Save(|);
    }
    public static void Check() {
        RankedValues sample = new RankedValues();
        if (sample.Update(8, 4) != 8) { throw new System.Exception("field completion"); }
        if (Discount(20) != 18) { throw new System.Exception("derived argument"); }
        char separator = ',';
        string text = "a,b";
        StringBuilder buffer = new StringBuilder();
        buffer.Append(separator);
        buffer.Append(true);
        var log = new StringBuilder(16);
        int first = 1;
        long offset = 10;
        log.Append("file" + first).Append(offset + first).Append(text.Length - first * 2);
        var label = ("/" + text).Substring(first + 1, text.Length - 1);
        if (log.ToString() != "file1111") { throw new System.Exception("unexpected builder result"); }
        bool ready = text != null && text.Length >= 3;
        var result = ready ? (first > 0 ? label : text) : "missing";
        log.Append(result).Append(!ready).Append(ready ? offset : first);
        try { throw new System.Exception("test"); } catch (System.Exception ex) { log.Append(ex.Message); }
        if (log.ToString() != "file1111,bfalse10test") { throw new System.Exception("unexpected conditional result"); }
        if (label != ",b") { throw new System.Exception("unexpected expression result"); }
        if (text.Split(separator).Count != 2 || text.IndexOf(separator) != 1 || buffer.ToString() != ",true") {
            throw new System.Exception("unexpected SDK overload");
        }
        if (Total("a", 3) != 300 || Identity(7) != 7 || InvoiceTotal(3) != 280) { throw new System.Exception("wrong value completion"); }
    }
}`;
  for (const expected of ['quantity','billableUnits','units','picked','line','lineNumber','netAmount']) {
    const cursor=ranked.indexOf('|'), text=ranked.slice(0,cursor)+ranked.slice(cursor+1);
    const position={lineNumber:text.slice(0,cursor).split('\n').length,column:cursor-text.lastIndexOf('\n',cursor)};
    const model={getValue:()=>text,getVersionId:()=>1,getOffsetAt:()=>cursor,getLineContent:n=>text.split('\n')[n-1],
      getWordUntilPosition:()=>({startColumn:position.column,endColumn:position.column})};
    const api={languages:{CompletionItemKind:{Method:0,Variable:4,Field:3,Class:5},CompletionItemInsertTextRule:{InsertAsSnippet:4}}};
    const choices=window.ZanIntelliSense.provideCompletions(api,model,position,[]).suggestions;
    const first=choices.sort((a,b)=>a.sortText<b.sortText?-1:a.sortText>b.sortText?1:0)[0];
    assert.equal(first.insertText,expected);assert.match(first.detail,/^匹配/);
    ranked=text.slice(0,cursor)+first.insertText+text.slice(cursor);
  }
  write('RankedValues.zan',ranked);
  write('Cache.zan',fs.readFileSync(path.join(src,'Cache.zan'),'utf8').replace('BindingTest.Check();','BindingTest.Check(); RankedValues.Check();'));
  // Verify actual edits against the compiler and the executable in the same before/after run.
  write('Quantity.zan',`using System;
public class Quantity {
    public static int ScaleQuantity(int n) { return Math.Clamp(Math.Max(0, Math.Min(100, Math.Abs(n))), 0, 100) * 2; }
    public static void Widen(nint a, uint b, double c, float d) {}
}`);
  write('ReceiptLine.zan',`public class ReceiptLine { public static int Total() { return Quantity.ScaleQuantity(10); } }`);
  write('Cache.zan',fs.readFileSync(path.join(src,'Cache.zan'),'utf8').replace('RankedValues.Check();',`RankedValues.Check();
        int amountToScale = 4;
        Quantity.Widen(amountToScale, amountToScale, amountToScale, amountToScale);
        if (Quantity.ScaleQuantity(amountToScale) + ReceiptLine.Total() != 28) { throw new System.Exception("unexpected signature edit"); }`));
  const baseline = run(compiler, [src, '--auto-stdlib', '-o', exe]);
  assert.equal(baseline.status, 0, baseline.log);
  const original = run(exe, []);
  assert.equal(original.status, 0, original.log);
  function extract(source, part, kind, name) {
    const start = source.indexOf(part);
    const plan = window.ZanRefactor.analyze('Pricing.zan', source, {start, end:start + part.length}).find(p => p.kind === kind);
    assert.ok(plan, source);
    for (const edit of plan.build(name).edits.reverse()) {
      source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
    }
    write('Pricing.zan', source);
    return source;
  }
  const moved = extract(pricing, 'int gross = Price(units);\n        int net = gross - tax;', 'method', 'ComputeNet');
  assert.match(moved, /int net = ComputeNet\(units, tax\);/);
  const lifted = extract(moved, 'Price(units)', 'local', 'subtotal');
  assert.match(lifted, /var subtotal = Price\(units\);/);
  function applyWorkspaceEdits(plans) {
    assert.deepEqual(plans.map(p=>p.path).sort(),['Cache.zan','Quantity.zan','ReceiptLine.zan']);
    for(const {path,source,edits} of plans) {
      const lines=source.split('\n');
      for(const {range:{start,end},newText} of edits.slice().sort((a,b)=>b.range.start.character-a.range.start.character)) {
        assert.equal(start.line,end.line);
        const line=lines[start.line];lines[start.line]=line.slice(0,start.character)+newText+line.slice(end.character);
      }
      write(path,lines.join('\n'));
    }
  }
  const quantityMethod=()=>window.ZanRelations.list('Quantity.zan').find(m=>m.symbol.name==='ScaleQuantity');
  assert.equal(quantityMethod().incoming.length,2);
  applyWorkspaceEdits(window.ZanWorkspace.appendParameter(quantityMethod().incoming[0].site,'factor','int','2'));
  write('Quantity.zan',fs.readFileSync(path.join(src,'Quantity.zan'),'utf8').replace(' * 2;', ' * factor;'));
  applyWorkspaceEdits(window.ZanWorkspace.localRename(quantityMethod().symbol,'ScaleQuantity','ScaleUnits'));
  const after = run(compiler, [src, '--auto-stdlib', '-o', exe]);
  assert.equal(after.status, 0, after.log + '\n' + result + '\n' + generated);
  const app = run(exe, []);
  assert.equal(app.status, 0, app.log);
  assert.equal(app.log, original.log);
  console.log('PASS compiler confirms Math integer calls and widening, three-file signature edit and offline rename preserve 28');
  console.log('PASS first suggestions for overload, variable initializer and return compile and produce expected values');
  console.log('PASS generated handler compiles, overload and unsubscribe agree with runtime');
  console.log('PASS generic inherited return types, inferred locals and multiline calls agree with the compiled result');
  console.log('PASS extract method and local preserve results and call counts across two invocations');
  console.log('PASS zanc E1015 and E2093 before quick fix, generated generic and abstract implementations compile and app starts; E2018 fixed, default and generated constructors preserve values, property accessors work; S0114 fixed by generated local and cross-file methods');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
