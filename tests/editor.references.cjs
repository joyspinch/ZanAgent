// End-to-end exercise of the offline reference drawer with real Monaco CodeLens links.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const files={
  'src/App.zan':`class App {
    public int Total(Invoice bill) {
        return bill.Price(3) + bill.Price(4);
    }
    public int Lookup(Invoice bill) {
        return bill.Price("Coffee");
    }
}`,
  'src/Checkout.zan':`class Checkout {
    public int Pay(Invoice invoice) {
        int amount = invoice.Price(2);
        return amount;
    }
    public int Refund(Invoice invoice) {
        return -invoice.Price(1);
    }
}`,
  'src/Invoice.zan':`class Invoice {
    public int Price(int units) {
        return units * 120;
    }
    public int Price(string sku) {
        return 100;
    }
    public void Reset() {}
}`
};
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1560,height:985}});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  try {
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.calls=[];
      window.zan={on(){},async invoke(method,params){
        calls.push(method);
        switch(method){
          case 'wb_lsp_start':return {workspaceRoot:'D:/Shop',warmed:false};
          case 'wb_list_files':return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
          case 'wb_read_file':return {ok:true,path:params.path,content:files[params.path],mtime:1};
          case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
          case 'wb_search_text':return {ok:true,hits:[{path:'src/App.zan',line:5,column:16,text:'Lookup'}]};
          default:return {ok:true};
        }
      }};
    },files);
    await page.evaluate(async()=>{window.ed=monaco.editor.getEditors()[0];await ZanEditor.openFile('src/Invoice.zan',3,12)});
    const at=(file,line,column)=>page.waitForFunction(([file,line,column])=>ZanEditor.getActiveFile().path===`src/${file}.zan` &&
      ed.getPosition().lineNumber===line && ed.getPosition().column===column,[file,line,column]);
    const key=k=>page.keyboard.press(k);
    const lens=(name,count)=>page.locator(`.codelens-decoration a[title^="${name} ·"]`).filter({hasText:`${count} 处引用`});
    const panel=page.locator('#editorReferencePanel'), rows=panel.locator('.search-hit-item');
    const filter=page.locator('#referenceFilter'), summary=page.locator('#referenceSummary');
    await lens('Invoice.Price(int)',4).click();
    await rows.nth(3).waitFor();
    assert.equal(await summary.innerText(),'4 处引用 · 2 个文件');
    assert.deepEqual(await rows.locator('mark').allTextContents(),Array(4).fill('Price'));
    assert.equal(await panel.locator('summary').count(),2);
    assert.equal(await page.locator('#referenceTarget').innerText(),'Invoice.Price(int)');
    assert.doesNotMatch(await panel.innerText(),/Coffee/);
    await page.mouse.move(0,0);
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-references.png'});
    // Keep the click in the refresh task, before even an offline references promise settles.
    await rows.nth(1).evaluate(row=>{document.getElementById('referenceRefresh').click();row.click()});
    await at('App',3,files['src/App.zan'].split('\n')[2].lastIndexOf('Price')+1);
    assert.equal(await rows.nth(1).getAttribute('aria-current'),'true');
    await page.locator('.monaco-editor .reference-location').waitFor();
    await lens('App.Total(Invoice)',0).waitFor();
    if(process.env.SHOT_DIR) {
      await page.mouse.move(0,0);
      await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-reference-jump.png'});
    }
    await key('Alt+ArrowLeft');await at('Invoice',3,12);
    await key('F4');await at('Checkout',3,30);
    await key('Shift+F4');await at('App',3,37);
    await page.locator('#referenceFold').click();
    assert.equal(await panel.locator('details[open]').count(),0);
    await page.locator('#referenceNext').click();await at('Checkout',3,30);
    assert.equal(await panel.locator('details[open]').count(),1);
    await filter.fill('Refund');
    assert.equal(await summary.innerText(),'1 / 4 处引用 · 1 个文件');
    await key('Enter');await at('Checkout',7,25);
    await filter.fill('Price(3)');await key('Escape');
    assert.equal(await rows.count(),4);
    await filter.fill('Checkout.zan');await key('ArrowDown');await key('ArrowDown');await key('Enter');
    await at('Checkout',3,30);
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(3,1,3,1),text:'        int tax = invoice.Price(9);\n'}]));
    await page.waitForFunction(()=>document.querySelector('#referenceSummary').innerText==='3 / 5 处引用 · 1 个文件');
    await rows.nth(1).click();await at('Checkout',4,30);
    await page.locator('#referenceTarget').click();await at('Invoice',2,16);
    await lens('Invoice.Price(int)',5).waitFor();
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(1,1,1,1),text:'// Prices\n'}]));
    await page.waitForFunction(()=>document.querySelector('#referenceTarget').title.endsWith('Invoice.zan:3'));
    await page.locator('#referenceRefresh').click();
    await key('Control+Shift+f');
    await page.locator('#editorProjectSearchInput').fill('Lookup');await key('Enter');
    await page.locator('#editorSearchResults .search-hit-item').waitFor();
    await page.locator('[data-dtab=references]').click();
    assert.equal(await rows.count(),3);
    assert.equal(await filter.inputValue(),'Checkout.zan');
    await lens('Invoice.Price(string)',1).click();
    await rows.first().waitFor();
    assert.equal(await rows.count(),1);
    assert.match(await rows.innerText(),/Coffee/);
    await lens('Invoice.Reset()',0).click();
    await panel.getByText('未找到引用',{exact:true}).waitFor();
    assert.equal(await page.locator('#referenceCount').innerText(),'0');
    await lens('Invoice',4).click();
    await rows.nth(3).waitFor();
    assert.deepEqual(await rows.locator('mark').allTextContents(),Array(4).fill('Invoice'));
    await page.evaluate(()=>ed.setValue('class Invoice { public int Price(int units) { return units; } public int Price(string sku) { return 1; } }'));
    await page.locator('.codelens-decoration a').filter({hasText:'Price(string) · 1 处引用'}).click();
    await rows.first().waitFor();
    assert.equal(await rows.count(),1);
    assert.match(await rows.innerText(),/Coffee/);
    await page.locator('#referenceTarget').click();
    await at('Invoice',1,'class Invoice { public int Price(int units) { return units; } public int '.length+1);
    await page.evaluate(()=>ed.setValue(`delegate void Notify(int amount);
class Signal {
    public event Notify Changed;
    public void Fire() { Changed.Invoke(1); }
}
class Sink {
    void Receive(string text) {}
    void Receive(int amount) {}
    void Listen(Signal s) {
        s.Changed += Receive;
        s.Changed -= Receive;
    }
}`));
    await lens('Signal.Changed',3).click();
    await rows.nth(2).waitFor();
    assert.deepEqual(await rows.locator('mark').allTextContents(),Array(3).fill('Changed'));
    assert.match(await rows.nth(0).innerText(),/触发/);
    assert.match(await rows.nth(2).innerText(),/退订/);
    await rows.nth(1).click();await at('Invoice',10,11);
    await page.evaluate(()=>ed.focus());await key('F12');await at('Invoice',3,25);
    await lens('Sink.Receive(string)',0).waitFor();
    await lens('Sink.Receive(int)',2).click();
    await rows.nth(1).waitFor();
    assert.deepEqual(await rows.locator('mark').allTextContents(),['Receive','Receive']);
    await rows.nth(0).click();await at('Invoice',10,22);
    await page.evaluate(()=>ed.focus());await key('F12');await at('Invoice',8,10);
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-callback-references.png'});
    console.log('PASS offline event and handler reference counts, trigger and unsubscription locations, F12 with overloads');
    // Use two unsaved documents. The local parameter, unrelated field and
    // string literal must never join the property reference set.
    const item=`class Order {
    /// <summary>订单数量</summary>
    public int Quantity { get; set; }
    public string Code;

    public void Reset(int Quantity) {
        this.Quantity = Quantity;
    }
}`;
    const cart=`class Checkout {
    public int Total(Order order, int Quantity) {
        order.Quantity += Quantity;
        string note = "Quantity";
        return order.Quantity * 100;
    }
    public void Clear(Order order) {
        order.Quantity = 0;
    }
}
class Other { public int Quantity; }`;
    await page.evaluate(src=>ed.setValue(src),item);
    await page.evaluate(async src=>{await ZanEditor.openFile('src/Checkout.zan',1,1);ed.setValue(src);ed.focus()},cart);
    await page.evaluate(()=>{ed.setPosition({lineNumber:3,column:17});ed.focus()});
    await key('F12');await at('Invoice',3,16);
    await lens('Order.Quantity',4).click();await rows.nth(3).waitFor();
    assert.equal(await summary.innerText(),'4 处引用 · 2 个文件');
    assert.deepEqual((await rows.allInnerTexts()).map(s=>s.match(/(读写|写入|读取) ·/)[1]),['读写','读取','写入','写入']);
    assert.deepEqual(await rows.locator('mark').allTextContents(),Array(4).fill('Quantity'));
    await page.mouse.move(0,0);
    if (process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-member-refs26.png'});
    const mode=page.locator('#referenceAccess');
    await mode.selectOption('write');
    assert.equal(await summary.innerText(),'3 / 4 处引用 · 2 个文件');
    assert.equal(await rows.filter({hasText:'读写'}).count(),1);
    await filter.fill('Checkout');assert.equal(await rows.count(),2);
    await mode.selectOption('read');assert.equal(await rows.count(),2);
    await mode.selectOption('readWrite');assert.equal(await rows.count(),1);
    await filter.press('Escape');assert.equal(await mode.inputValue(),'');
    await filter.fill('写入');assert.equal(await rows.count(),3);
    await filter.fill('');
    await rows.first().click();await at('Checkout',3,15);
    await page.evaluate(()=>{ed.focus();ed.trigger('keyboard','editor.action.showHover',{})});
    const hover=page.locator('.monaco-hover:visible').filter({hasText:'订单数量'}).first();
    await hover.waitFor();assert.match(await hover.innerText(),/4 处引用.*2 次读取.*3 次写入/);
    await key('Escape');await key('Alt+Shift+h');
    const group=page.locator('#editorRelations [data-relation=memberRefs]');
    await group.waitFor();assert.equal(await group.locator('.rel-row').count(),4);
    await group.locator('.rel-row').filter({hasText:'Checkout.Clear'}).locator('.rel-name').click();
    await at('Checkout',8,15);
    await group.locator('.rel-row').filter({hasText:'Checkout.Clear'}).locator('.rel-expand').click();
    const reverse=page.locator('#editorRelations [data-relation=accesses]');
    await reverse.waitFor();assert.match(await reverse.innerText(),/写入 · Order.Quantity/);
    await reverse.locator('.rel-name').click();await at('Invoice',3,16);
    await page.evaluate(()=>ed.focus());await key('Alt+Shift+i');
    await page.locator('#editorRelations .rel-impact-list').filter({hasText:'直接 3'}).waitFor();
    await page.evaluate(()=>ed.focus());await key('Shift+F12');await rows.nth(3).waitFor();
    await rows.first().click();await at('Checkout',3,15);
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(3,1,3,1),text:'        order.Quantity++;\n'}]));
    await page.waitForFunction(()=>document.querySelector('#referenceSummary').innerText==='5 处引用 · 2 个文件');
    await page.locator('#referenceTarget').click();await at('Invoice',3,16);await lens('Order.Quantity',5).waitFor();
    console.log('PASS offline property counts, access modes, source hover, F12, both directions, impact and unsaved refresh');
    await page.evaluate(()=>ed.setValue(`class Choice {
    public void Pick(int n, string name = "") {}
    public void Pick(int n, bool check = false) {}
    public void Run() {
        Pick(1);
        Pick(2,true);
    }
}`));
    const uncertain=page.locator('.codelens-decoration a[title^="Choice.Pick(int, string) ·"]');
    await uncertain.filter({hasText:'1 处重载待核对'}).click();
    assert.doesNotMatch(await uncertain.innerText(),/0 处引用/);
    await rows.filter({hasText:'重载歧义'}).click();
    await at('Invoice',5,9);
    assert.equal(await page.innerText('#referenceCount'),'?');
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(5,15,5,15),text:',"ok"'}]));
    await lens('Choice.Pick(int, string)',1).waitFor();
    await summary.filter({hasText:'1 处引用 · 1 个文件'}).waitFor();
    assert.doesNotMatch(await rows.innerText(),/待核对/);
    console.log('PASS tied optional overloads stay separate from references, jump to source and rebind after editing');
    assert.equal(await page.evaluate(()=>calls.some(m=>/wb_write_file|wb_lsp_references/.test(m))),false);
    assert.deepEqual(errors,[]);
    console.log('PASS offline reference counts, grouped source rows, overloads, exact columns, F4, history, filters, edits and independent text search');
  } catch (e) {
    console.error(errors,await page.evaluate(()=>[window.ZanEditor?.getActiveFile()?.path,window.ed?.getPosition(),document.querySelector('#editorReferencePanel')?.innerText,document.querySelector('#referenceTarget')?.title,[...document.querySelectorAll('.codelens-decoration a')].map(a=>a.innerText)]));
    throw e;
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
