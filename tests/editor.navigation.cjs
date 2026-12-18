// Offline Monaco integration. No model, server or SDK is needed.
const { chromium } = require('playwright-core');
const { loadEditor } = require('./editor.browser.cjs');
const assert = require('node:assert/strict');
const source = `// 门店结算
using System;
namespace Shop.Client;

public class Checkout {
    private int discount = 10;

    public int Total(int count) {
        PriceBook book = new PriceBook();
        int subtotal = book.Calculate(count, discount);
        return subtotal;
    }

    public int Total(string code) {
        return 0;
    }
}

public class Receipt {
    public int Amount { get; set; }
}`;
const files = {
  'src/App.zan': source,
  'src/Pricing.zan': `namespace Shop.Pricing;
public class PriceBook {
    /// <summary>计算折扣后的订单金额。</summary>
    /// <param name="count">购买数量</param>
    /// <param name="discount">每件优惠金额</param>
    /// <returns>应付金额，单位为分。</returns>
    public int Calculate(int count, int discount) { return count * (100 - discount); }
}`,
  'src/Legacy.zan': 'namespace Shop.Legacy; public class PriceBook { public int OldPrice; }',
  'src/Store.zan': `public class Store<T> {
    public T Current;
    /// <summary>按编号读取记录。</summary>
    /// <param name="id">记录编号</param>
    public T Read(int id) { return Current; }
    public void Save(T value) { Current = value; }
}`,
  'src/Order.zan': `public class Order {
    public int Total(int count) { return count * 100; }
}
public class Orders : Store<Order> {}`,
  'src/Generic.zan': `public class CheckoutDemo {
    public int Calculate(Orders orders) {
        orders.Save(new Order());
        var item = orders.Read(7);
        int subtotal = item.Total(2);
        return orders
            .Read(8)
            .Total(3) + subtotal;
    }
}`,
  'src/Empty.zan': '// empty'
};
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:1540,height:980}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  page.setDefaultTimeout(8500);
  try {
    await loadEditor(page, files => {
      localStorage.setItem('zan.projectDiagnostics','off');
      window.zan = {on(){},async invoke(method,params){
        switch(method) {
          case 'wb_lsp_start': return {workspaceRoot:'D:/Shop', warmed:false};
          case 'wb_list_files': return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
          case 'wb_read_file': return {ok:true,path:params.path,content:files[params.path],mtime:1};
          case 'wb_stat_file': return {ok:true,exists:true,mtime:1};
          case 'wb_write_file': throw Error('Unexpected disk write');
          default: return {ok:true};
        }
      }};
    }, files);
    await page.waitForFunction(()=>ZanRelations.outline('src/Pricing.zan') && ZanRelations.outline('src/Legacy.zan'));
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus()});
    const types=page.locator('#zanTypeSelect'), members=page.locator('#zanMemberSelect');
    const current=()=>page.evaluate(()=>ed.getPosition().lineNumber);
    const text=()=>page.evaluate(()=>ed.getValue());
    const go=async (lineNumber,column)=>page.evaluate(p=>{ed.focus();ed.setPosition(p);ed.revealPositionInCenter(p)}, {lineNumber,column});
    await types.selectOption('1');
    assert.equal(await current(),19);
    assert.match(await members.innerText(),/Amount/);
    await types.selectOption('0');
    await members.selectOption('2');
    assert.equal(await current(),14);
    await page.keyboard.press('Control+Alt+PageUp');
    assert.equal(await current(),8);
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(()=>ed.getPosition().lineNumber===14);
    await page.keyboard.press('Control+Alt+PageDown');
    assert.equal(await current(),20);
    await page.locator('#zanPrevMember').click();
    assert.equal(await current(),14);
    await go(9,12);
    assert.equal(await members.inputValue(),'1');
    await page.keyboard.press('Control+.');
    const choice=ns=>page.getByText(`添加 using Shop.${ns};`,{exact:true});
    await choice('Legacy').waitFor();
    await choice('Pricing').waitFor();
    // Deliver an obsolete lightbulb result while the user's menu is active.
    // Waiting for a timer here would make the regression depend on machine load.
    assert.equal(await page.evaluate(async()=>{
      const model=ed.getContribution('editor.contrib.codeActionController')._model;
      const before=model._state;
      let disposed=false;
      model.setState({type:1,trigger:{type:monaco.languages.CodeActionTriggerType.Auto},
        position:new monaco.Position(1,1),actions:Promise.resolve({dispose(){disposed=true}})});
      await Promise.resolve();
      return disposed && before===model._state;
    }),true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>ed.getValue().includes('using Shop.Pricing;'));
    assert.equal(await text(),source.replace('using System;', 'using System;\nusing Shop.Pricing;'));
    await go(11,31);
    await page.evaluate(()=>ed.trigger('keyboard','editor.action.showHover',{}));
    const hover=page.locator('.monaco-hover:visible').filter({hasText:'购买数量'}).first();
    await hover.waitFor();
    assert.match(await hover.innerText(),/应付金额/);
    assert.match(await hover.innerText(),/Pricing.zan/);
    await hover.evaluate(async node=>{await Promise.all(node.getAnimations({subtree:true}).map(a=>a.finished))});
    if(process.env.SHOT_DIR) {
      await page.waitForTimeout(250);
      const box=await page.locator('#editorSurfaceWrap').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-navigation.png',clip:{...box,height:Math.min(490,box.height)}});
    }
    await page.keyboard.press('Escape');
    await go(11,47);
    await page.keyboard.press('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'每件优惠金额'}).first().waitFor();
    await page.keyboard.press('Escape');
    await go(10,11);
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Pricing.zan');
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/App.zan');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(s=>ed.getValue()===s,source);
    await page.evaluate(()=>ed.setValue('\n'+ed.getValue().replace('string code','string barcode')));
    await page.waitForFunction(()=>document.getElementById('zanMemberSelect').innerText.includes('barcode'));
    await members.selectOption('2');
    assert.equal(await current(),15);
    await page.evaluate(()=>ZanEditor.openFile('src/Empty.zan'));
    assert.equal(await types.isVisible(),false);
    await page.evaluate(()=>ed.setValue('class NewType { void Start() {} }'));
    await types.waitFor();
    assert.match(await types.innerText(),/NewType/);
    await page.evaluate(()=>ed.setValue('using Shop.Pri;\nclass NewType {}'));
    await go(1,15);
    await page.keyboard.press('Control+Space');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('Pricing'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>ed.getValue().startsWith('using Shop.Pricing;'));
    assert.equal(await text(),'using Shop.Pricing;\nclass NewType {}');
    await page.evaluate(()=>ZanEditor.openFile('src/Generic.zan',7,16));
    await page.evaluate(()=>ed.trigger('keyboard','editor.action.showHover',{}));
    const read=page.locator('.monaco-hover:visible').filter({hasText:'按编号读取记录'}).first();
    await read.waitFor();
    assert.match(await read.innerText(),/Order Store.Read\(int id\)/);
    if(process.env.SHOT_DIR) {
      await page.mouse.move(0,0);
      await page.waitForTimeout(300);
      const box=await page.locator('#editorSurfaceWrap').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-generic.png',clip:{...box,height:Math.min(370,box.height)}});
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Store.zan' && ed.getPosition().lineNumber===5);
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Generic.zan');
    await go(3,21);
    await page.keyboard.press('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'Order value'}).first().waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>{
      ed.setSelection(new monaco.Range(4,26,4,34));
      ed.trigger('keyboard','type',{text:'.'});
    });
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('Read'));
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(300);
      const box=await page.locator('#editorSurfaceWrap').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-generic-completion.png',clip:{...box,height:Math.min(340,box.height)}});
    }
    await page.keyboard.press('Enter');
    await page.keyboard.type('7');
    await page.waitForFunction(()=>ed.getModel().getLineContent(4).trim()==='var item = orders.Read(7);');
    await page.keyboard.press('Escape');
    await go(8,14);
    await page.keyboard.press('Control+Space');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('Total'));
    await page.keyboard.press('Escape');
    await go(8,16);
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Order.zan' && ed.getPosition().lineNumber===2);
    await page.keyboard.press('Alt+Shift+h');
    await page.locator('#editorRelations [data-relation=incoming] .rel-name').first().waitFor();
    assert.match(await page.locator('#editorRelations [data-relation=incoming]').innerText(),/CheckoutDemo.Calculate/);
    // Bind and generate with real Monaco completion edits, offline. The two
    // edits should produce a single undo stop and never write the source file.
    const callbacks=`delegate void Notice(int quantity);
class Clock {
    public event Notice Tick;
}
class App {
    static void Handle(string text) {}
    static void Handle(int n) {}
    static bool Check(int n) { return true; }
    static void Setup(Clock clock) {
        clock.Tick +=;
    }
}`;
    await page.evaluate(src=>{ed.setValue(src);ed.setPosition({lineNumber:10,column:22});ed.focus()},callbacks);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('=');
    const widget=page.locator('.suggest-widget.visible');
    await widget.filter({hasText:'OnTick'}).waitFor();
    await page.keyboard.press('Space');
    await widget.filter({hasText:'OnTick'}).waitFor();
    const visible=await widget.innerText();assert.match(visible,/Handle/);assert.match(visible,/生成处理方法/);assert.doesNotMatch(visible,/Check/);
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(220);
      await page.locator('#editorSurfaceWrap').screenshot({path:process.env.SHOT_DIR+'/zan-handlers.png'});
    }
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>ed.getModel().getLineContent(10).trim()==='clock.Tick += Handle;');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(()=>ed.getModel().getLineContent(10).trim()==='clock.Tick += ;');
    await page.keyboard.press('Control+Space');await widget.filter({hasText:'OnTick'}).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await page.waitForFunction(()=>ed.getModel().getValueInRange(ed.getSelection())==='// TODO App.OnTick');
    const generated=await page.evaluate(()=>ed.getValue());
    assert.match(generated,/clock.Tick \+= OnTick;/);
    assert.match(generated,/private static void OnTick\(int quantity\)/);
    await page.waitForFunction(()=>ZanRelations.projectCalls().slots.some(s=>s.callbacks.some(c=>c.handler?.name==='OnTick')));
    if (process.env.SHOT_DIR) await page.locator('#editorSurfaceWrap').screenshot({path:process.env.SHOT_DIR+'/zan-generated-handler.png'});
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(()=>ed.getValue()),callbacks.replace('+=;','+= ;'));
    await page.keyboard.press('Control+y');
    assert.equal(await page.evaluate(()=>ed.getValue()),generated);
    await page.evaluate(src=>{
      ed.setValue(src.replace('Clock clock)', 'Clock clock, Listener listener)')+
        '\nclass Listener { public void Receive(int n) {} private void Hidden(int n) {} }');
      ed.setPosition({lineNumber:10,column:22});ed.focus();
    },callbacks);
    await page.keyboard.press('Space');
    await widget.filter({hasText:'listener.Receive'}).waitFor();
    assert.doesNotMatch(await widget.innerText(),/Hidden/);
    await page.keyboard.type('lis');await page.keyboard.press('Tab');
    await page.waitForFunction(()=>ed.getModel().getLineContent(10).trim()==='clock.Tick += listener.Receive;');
    await page.keyboard.press('ArrowLeft');await page.keyboard.press('F12');
    await page.waitForFunction(()=>ed.getPosition().lineNumber===13 && ed.getModel().getWordAtPosition(ed.getPosition())?.word==='Receive');
    console.log('PASS qualified instance handler completion and F12 navigation');
    console.log('PASS event handler suggestions, exact bare insertion, Tab generation, selection, callback indexing and one-step undo/redo');
    const checkout=`class Checkout {
    static int Calculate(string code, int quantity) { return quantity * 100; }
    static int Calculate(int id, string code) { return id; }
    static int DefaultQuantity() { return 1; }

    static int Total(string code, int quantity, bool active) {
        int available = 20;
        int subtotal = Calculate(code);
        return subtotal;
    }
}`;
    const place=async (line,prefix)=>page.evaluate(({line,prefix})=>{
      const content=ed.getModel().getLineContent(line);
      if (!content.includes(prefix)) throw Error(content);
      ed.setPosition({lineNumber:line,column:content.indexOf(prefix)+prefix.length+1});ed.focus();
    },{line,prefix});
    await page.evaluate(src=>ed.setValue(src),checkout);
    await place(8,'Calculate(code');await page.keyboard.press(',');
    await widget.filter({hasText:'匹配参数 quantity'}).waitFor();
    await page.keyboard.press('Space');
    await widget.filter({hasText:'匹配参数 quantity'}).waitFor();
    if(process.env.SHOT_DIR) {
      await page.waitForTimeout(260);
      await page.locator('#editorSurfaceWrap').screenshot({path:process.env.SHOT_DIR+'/zan-expected-type.png'});
    }
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(8).trim()),'int subtotal = Calculate(code, quantity);');
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(8).trim()),'int subtotal = Calculate(code, );');
    await page.evaluate(src=>ed.setValue(src.replace(' = Calculate(code)','')),checkout);
    await place(8,'int subtotal');await page.keyboard.press('=');
    await widget.filter({hasText:'匹配赋值 subtotal'}).waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(8).trim()),'int subtotal=available;');
    await page.evaluate(src=>ed.setValue(src.replace('return subtotal','return ')),checkout);
    await place(9,'return ');await page.keyboard.press('Control+Space');
    await widget.filter({hasText:'匹配返回值'}).waitFor();
    await page.keyboard.type('Defa');await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(9).trim()),'return DefaultQuantity();');
    console.log('PASS offline expected types, real comma and equals triggers, overload choice, Enter, undo and method insertion');
    const invoices=`class Invoice {
    static int LineTotal(int price, int quantity) { return price * quantity; }

    static int Calculate(int quantity) {
        int billableUnits = quantity - 1;
        int goods = LineTotal(120, billableUnits);
        int handling = LineTotal(15, billableUnits);
        int shipping = LineTotal(5, );
        return goods + handling + shipping;
    }
}`;
    await page.evaluate(src=>ed.setValue(src),invoices);
    await place(8,'LineTotal(5, ');await page.keyboard.press('Control+Space');
    await widget.filter({hasText:'前两次调用使用此变量'}).waitFor();
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(240);
      await page.locator('#editorSurfaceWrap').screenshot({path:process.env.SHOT_DIR+'/zan-repeat27.png'});
    }
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>ed.getValue()),invoices.replace('5, )','5, billableUnits)'));
    await page.keyboard.press('Control+z');assert.equal(await page.evaluate(()=>ed.getValue()),invoices);
    // A different argument in the live, unsaved second call must invalidate the previous preference.
    await page.evaluate(()=>ed.executeEdits('change',[{range:new monaco.Range(7,38,7,51),text:'quantity'}]));
    await place(8,'LineTotal(5, ');await page.keyboard.press('Control+Space');
    await widget.filter({hasText:'匹配参数 quantity'}).waitFor();
    assert.doesNotMatch(await widget.innerText(),/前两次调用/);
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(8).trim()),'int shipping = LineTotal(5, quantity);');
    console.log('PASS repeated arguments, first selection, Tab, undo and context refresh in an unsaved model');
    const ranked=`class Invoice {
    int lineNumber;
    int Update(int line, int column) {
        this.lineNumber = ;
        return ;
    }
    static int Save(int amount) { return amount; }
    static int Discount(int amount) {
        int netAmount = amount - 2;
        if (netAmount < 0) return 0;
        return Save();
    }
}`;
    await page.evaluate(src=>ed.setValue(src),ranked);
    for (const [line,prefix,hint,expected,shot] of [
      [4,'this.lineNumber = ','匹配赋值 lineNumber','line'],
      [5,'return ','上一句刚赋值','lineNumber','field'],
      [11,'return Save(','由参数 amount 初始化','netAmount','argument']]) {
      await place(line,prefix);await page.keyboard.press('Control+Space');
      await widget.filter({hasText:hint}).waitFor();
      if (shot && process.env.SHOT_DIR) {
        await page.waitForTimeout(300);
        await page.locator('#editorSurfaceWrap').screenshot({path:process.env.SHOT_DIR+'/zan-values37-'+shot+'.png'});
      }
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(n=>ed.getModel().getLineContent(n).trim(),line),prefix+expected+(line===11?');':';'));
    }
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(()=>ed.getModel().getLineContent(11).trim()),'return Save();');
    console.log('PASS field assignment, just-assigned return and derived argument in live Monaco, Tab and undo');
    assert.deepEqual(errors,[]);
    console.log('PASS offline Monaco outline, keyboard history, overloads, import choices, docs, F12, undo, unsaved refresh, generic type arguments and multiline calls');
  } catch(e) {
    console.error(errors,await page.evaluate(()=>[window.ed?.getPosition(),window.ed?.getValue()?.slice(-350),document.querySelector('.suggest-widget.visible')?.innerText,document.querySelector('#zanNavigation')?.innerText,document.querySelector('.monaco-hover')?.innerText]));
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-nav-debug.png'});
    throw e;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
