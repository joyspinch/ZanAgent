// Exercise the shipped Ctrl+T and Ctrl+P pickers against an offline, mutable workspace.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const files={
  'src/App.zan':`class App {
    public static void Main() {
        int units = 2;
    }
}`,
  'src/Billing/Invoice.zan':`namespace Shop.Billing;
public class Invoice {
    public int Price(int units) {
        return units * 120;
    }
    public int Price(string sku) {
        return 100;
    }
    public int Quantity;
    public string Status { get; set; }
}`,
  'src/Legacy/Invoice.zan':`namespace Shop.Legacy;
public class Invoice {
    public int Price(int count) { return count; }
}`,
  'src/Other.zan':'class Other { public int Total() {return 1;} }',
  'src/Catalog.zan':Array.from({length:126},(_,i)=>`class Catalog${String(i).padStart(3,'0')} {}`).join('\n')
};
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
  const modal=page.locator('#quickOpenModal'),input=page.locator('#quickOpenInput'),rows=page.locator('#quickOpenList .quick-open-item');
  const count=page.locator('#quickOpenCount'),preview=page.locator('#quickOpenPreview');
  const key=k=>page.keyboard.press(k),at=(path,line,column)=>page.waitForFunction(([path,line,column])=>ZanEditor.getActivePath()===path && ed.getPosition().lineNumber===line && ed.getPosition().column===column,[path,line,column]);
  const search=async(q,shortcut='Control+t')=>{await key(shortcut);await input.fill(q);};
  const shot=async name=>{if(process.env.SHOT_DIR){await page.mouse.move(0,0);await page.locator('.quick-open-box').screenshot({path:`${process.env.SHOT_DIR}/zan-symbols43${name}.png`});}};
  try {
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');window.files=files;
      window.zan={on(){},async invoke(method,{path}={}){
        if (method==='wb_lsp_start') return {workspaceRoot:'D:/Shop',warmed:false};
        if (method==='wb_list_files') return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
        if (method==='wb_stat_file') return {ok:true,exists:true,mtime:window.changed===path?2:1};
        if (method==='wb_read_file') {
          if (window.delay===path) await new Promise(resolve=>window.resume=resolve);
          return {ok:path in files,path,content:files[path],mtime:1};
        }
        return {ok:true};
      }};
    },files);
    await page.waitForFunction(()=>ZanIntelliSense.searchSymbols('Catalog125').length);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus();ed.setPosition({lineNumber:3,column:14});});
    await search('Invoice.Price');assert.equal(await rows.count(),3);
    await page.locator('#quickOpenFilters [data-group=method]').click();
    assert.equal(await preview.locator('mark').innerText(),'Price');
    assert.match(await preview.innerText(),/units \* 120/);
    assert.equal(await page.locator('.editor-tab').count(),1);
    await shot('');
    await key('ArrowDown');assert.match(await preview.innerText(),/return 100/);
    assert.equal(await input.getAttribute('aria-activedescendant'),'quickRow1');
    await input.fill('Shop.Billing.Invoice.Price( string )');assert.equal(await rows.count(),1);
    await page.evaluate(()=>{files['src/Billing/Invoice.zan']='// new comment\n'+files['src/Billing/Invoice.zan'];});
    await key('Enter');await at('src/Billing/Invoice.zan',7,16);
    await key('Alt+ArrowLeft');await at('src/App.zan',3,14);
    await search('Shop.Billing.Invoice.Price(int)');
    await page.evaluate(()=>{window.changed='src/Billing/Invoice.zan';files[changed]='// moved in background\n'+files[changed];});
    await key('Enter');await at('src/Billing/Invoice.zan',5,16);
    await key('Alt+ArrowLeft');await at('src/App.zan',3,14);
    console.log('PASS qualified overload, source preview, closed and background disk changes, exact history return');
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(2,1,2,1),text:'    public int Pending { get; set; }\n    public int PendingUnits;\n'}]));
    await search('Pending');await page.locator('#quickOpenFilters [data-group=property]').click();
    assert.equal(await rows.count(),1);assert.match(await preview.innerText(),/Pending \{ get/);
    await page.locator('#quickOpenFilters [data-group=field]').click();assert.equal(await rows.count(),1);
    await rows.first().click();await at('src/App.zan',3,16);
    await search('Catalog');assert.equal(await count.innerText(),'1 / 126');
    await key('PageDown');assert.equal(await count.innerText(),'61 / 126');
    await page.locator('#quickOpenNext').click();assert.equal(await count.innerText(),'121 / 126');
    await key('ArrowUp');assert.equal(await count.innerText(),'120 / 126');
    await key('Enter');await at('src/Catalog.zan',120,7);
    console.log('PASS dirty field/property filters and keyboard/mouse pages past 60');
    await search('Other.Total()');await page.evaluate(()=>{files['src/Other.zan']='class Other { public int Wrong() {return 2;} }';});
    await key('Enter');await page.waitForFunction(()=>document.querySelector('#quickOpenCount').innerText.includes('重新选择'));
    assert.equal(await rows.count(),0);await at('src/Catalog.zan',120,7);
    await input.fill('Wrong()');assert.equal(await rows.count(),1);await key('Escape');
    await page.evaluate(()=>{window.delay='src/Other.zan';});await search('Other.Wrong()');await key('Enter');
    await page.waitForFunction(()=>!!window.resume);await key('Escape');
    await page.evaluate(()=>{window.delay='';window.resume();});await at('src/Catalog.zan',120,7);
    assert.equal(await page.locator('.editor-tab[data-path="src/Other.zan"]').count(),0);
    console.log('PASS invalidated declaration and abandoned read do not activate an incorrect file');
    await search('App.zan:999:1','Control+p');await key('Enter');await page.waitForFunction(()=>document.querySelector('#quickOpenCount').innerText.includes('行列'));
    await input.fill('App.zan:4:10');await key('Enter');await at('src/App.zan',4,10);
    await page.evaluate(()=>{document.documentElement.dataset.theme='light';document.querySelectorAll('.sidebar-left,.sidebar-right').forEach(n=>n.classList.add('collapsed'));});
    await search('Invoice.Price');await key('ArrowDown');await shot('-light');
    await page.setViewportSize({width:390,height:844});await shot('-small');
    const bounds=await page.locator('.quick-open-box').boundingBox();assert.ok(bounds.x>=0 && bounds.x+bounds.width<=390 && bounds.y+bounds.height<=844);
    assert.ok(await page.locator('#quickOpenFilters').evaluate(n=>n.scrollWidth<=n.clientWidth));
    await key('Escape');assert.ok(!await modal.isVisible());assert.ok(await page.evaluate(()=>ed.hasTextFocus()));
    assert.deepEqual(errors,[]);
    console.log('PASS file:line:column validation, light/narrow layout, Escape focus and no runtime errors');
  } catch(error) {
    console.log(await page.evaluate(()=>[window.ZanEditor?.getActivePath(),window.ed?.getPosition(),document.querySelector('#quickOpenModal')?.innerText.slice(0,450)]),errors);throw error;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
