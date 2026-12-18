// End-to-end offline edits on real Monaco models, including stale preview handling.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const files={
  'src/App.zan':`class App {
    public static void Main() {
        var current = Tools.Pick(42);
        int sum = Tools.Twice(current);
        string name = "Twice";
        // Twice is a comment
    }
}`,
  'src/Tools.zan':`public class Tools {
    public int Amount(int n) { return n; }
    public static T Pick<T>(T value) { return value; }
    public static int Twice(int amount) { return amount * 2; }
}`,
  'src/Extra.zan':'class Extra { public int Get() { return Tools.Twice(10); } }'
};
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5500);
  const errors=[];page.on('pageerror',e=>errors.push(String(e.stack||e)));
  const key=k=>page.keyboard.press(k),loc=s=>page.locator(s),visible=s=>loc(s).waitFor({state:'visible'});
  const shot=async(name,box='#ideHub')=>{if(process.env.SHOT_DIR){await page.mouse.move(0,0);await loc(box).screenshot({path:`${process.env.SHOT_DIR}/zan-ide46-${name}.png`});}};
  const goto=async(line,word)=>page.evaluate(([line,word])=>{const pos=ed.getModel().getLineContent(line).indexOf(word);if(pos<0)throw Error(word);ed.setPosition({lineNumber:line,column:pos+2});ed.focus();},[line,word]);
  const count=async(word,n)=>page.waitForFunction(([word,n])=>monaco.editor.getModels().filter(m=>m.getValue().includes(word)).length===n,[word,n]);
  try{
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');window.files=files;
      window.zan={on(){},async invoke(method,{path}={}){
        if(method==='wb_lsp_start')return {workspaceRoot:'D:/Shop',warmed:false};
        if(method==='wb_list_files')return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
        if(method==='wb_read_file')return {ok:path in files,path,content:files[path],mtime:1};
        if(method==='wb_stat_file')return {ok:true,exists:true,mtime:1};
        return {ok:true};
      }};
    },files);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus()});
    await page.waitForFunction(()=>ZanRelations.documents().length===3);
    await page.waitForFunction(()=>document.querySelector('.view-lines')?.textContent.includes('value:'));
    await shot('code','#editorSurfaceWrap');
    await key('Control+q');await visible('#commandQuery');await loc('#commandQuery').fill('F12');
    assert.equal(await loc('#commandResults [aria-selected=true] span').textContent(),'转到定义');await shot('commands');await key('Escape');
    await goto(3,'current');await key('Control+,');await visible('#opt-types');await loc('#opt-types').uncheck();
    await loc('#opt-size').selectOption('16');await shot('options');await key('Escape');
    await page.waitForFunction(()=>!document.querySelector('.view-lines')?.textContent.includes(': int'));
    assert.equal(await page.evaluate(()=>ed.getOption(monaco.editor.EditorOption.fontSize)),16);
    await page.reload();await page.waitForFunction(()=>window.monaco?.editor.getEditors()[0]?.getModel()?.uri.path.endsWith('App.zan'));
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus()});
    assert.equal(await page.evaluate(()=>ed.getOption(monaco.editor.EditorOption.fontSize)),16);
    await key('Control+,');await loc('#resetOptions').click();await key('Escape');
    await goto(3,'current');await key('Alt+Shift+Enter');assert.ok(!await loc('.sidebar-left').isVisible());await key('Alt+Shift+Enter');
    console.log('PASS offline semantic hints, command lookup, settings persistence, reset and focus mode');
    await page.waitForFunction(()=>ZanRelations.documents().length===3 && document.querySelector('.view-lines')?.textContent.replace(/\s/g,'').includes('current:int'));
    await goto(3,'current');await key('Control+.');
    await page.getByText('使用显式类型 int',{exact:true}).waitFor();await key('Enter');
    await count('int current = Tools.Pick(42)',1);await key('Control+z');await count('var current = Tools.Pick(42)',1);
    console.log('PASS inferred generic result to explicit type and undo');
    await goto(3,'current');await key('F2');await loc('#extractName').fill('units');await key('Enter');
    await page.waitForFunction(()=>document.querySelector('#extractApply').textContent==='应用重命名');await key('Enter');await count('units',1);
    await key('Control+z');await count('units',0);
    await goto(4,'Twice');await key('Control+r');await key('Control+r');await loc('#extractName').fill('DoublePrice');await key('Enter');
    await page.waitForFunction(()=>document.querySelectorAll('#extractPreview details').length===3);await shot('rename','#extractDialog');await key('Enter');
    await count('DoublePrice',3);assert.match(await page.evaluate(()=>ed.getValue()),/"Twice"/);await key('Control+z');await count('DoublePrice',0);
    console.log('PASS offline F2, Ctrl+R Ctrl+R, three-file rename, literal and comment exclusion, grouped undo');
    await goto(4,'Twice');await key('Control+r');await key('Control+o');await visible('#signatureName');
    await loc('#signatureName').fill('factor');await loc('#signatureValue').fill('2');await key('Enter');
    await page.waitForFunction(()=>document.querySelectorAll('#batchPreview details').length===3);await shot('signature');
    await loc('#batchSubmit').click();await count('factor',1);await count('Twice(current, 2)',1);await count('Twice(10, 2)',1);
    await key('Control+z');await count('factor',0);await count('Twice(current, 2)',0);
    console.log('PASS add parameter from a call, preview and undo declaration and both call sites');
    await goto(4,'Twice');await key('Control+Shift+h');await loc('#batchQuery').fill('Twice');await loc('#batchText').fill('Triple');await loc('#batchSubmit').click();
    assert.equal(await loc('#batchPreview details').count(),3);await shot('replace');
    await loc('#batchPreview input[aria-label="包含 src/Extra.zan"]').uncheck();await loc('#batchSubmit').click();await count('Triple',2);
    assert.match(await page.evaluate(()=>ed.getValue()),/"Twice"/);await key('Control+z');await count('Triple',0);
    await goto(4,'Twice');await key('Control+Shift+h');await loc('#batchSubmit').click();
    await page.evaluate(()=>files['src/Extra.zan']+=' // external');await loc('#batchSubmit').click();
    await visible('#batchStatus.error');assert.match(await loc('#batchStatus').textContent(),/磁盘/);await count('Triple',0);
    await page.setViewportSize({width:390,height:750});await loc('[data-tool=options]').click();
    await page.evaluate(()=>document.documentElement.dataset.theme='light');await shot('narrow');
    assert.equal(await loc('#ideHub').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await key('Escape');await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>{ed.focus();ed.pushUndoStop();ed.executeEdits('test',[{range:new monaco.Range(4,1,4,1),text:'        Tools api = new Tools(); api.Ammount(10);\n'}]);});
    await visible('#problemRows .problem-fix');await loc('#problemRows .problem-fix').click();
    await page.waitForFunction(()=>ed.getValue().includes('api.Amount(10)'));
    await key('Control+z');await page.waitForFunction(()=>ed.getValue().includes('api.Ammount(10)'));
    console.log('PASS local spelling suggestion, one-click repair and undo');
    await goto(4,'Ammount');await key('Alt+Shift+g');await visible('#mapUnmatched');
    await loc('#mapUnmatched').click();await visible('#mapReviewFilter');
    assert.equal(await loc('#mapInfo .map-review-site mark').filter({hasText:'Ammount'}).count(),1);
    await loc('#mapInfo [data-kind=qualified]').click();await loc('#mapReviewFilter').fill('App.Main');
    await visible('#mapInfo .map-review-site');await shot('unresolved','#projectMap');
    await loc('#mapReviewFilter').fill('未找到同名方法');
    assert.equal(await loc('#mapInfo .map-review-site mark').filter({hasText:'Ammount'}).count(),1);
    await loc('#mapReviewFilter').fill('missing');assert.equal(await loc('#mapInfo .map-review-site').count(),0);
    await loc('#mapReviewFilter').fill('Ammount');await key('Enter');
    await page.waitForFunction(()=>!document.querySelector('#projectMap').open && ed.getPosition().lineNumber===4 && ed.getPosition().column===ed.getModel().getLineContent(4).indexOf('Ammount')+1);
    console.log('PASS unresolved list, category, caller and method filters, exact keyboard source navigation');
    assert.deepEqual(errors,[]);
    console.log('PASS selective replace, grouped undo, external collision rejected, light narrow dialog');
  }catch(e){console.error(errors,await page.evaluate(()=>[document.activeElement?.id,document.querySelector('#extractMessage')?.innerText,document.querySelector('#batchStatus')?.innerText,document.querySelector('.view-lines')?.innerText?.slice(0,300)]));throw e;}
  finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
