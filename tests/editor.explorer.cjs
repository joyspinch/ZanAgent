// Standalone Monaco, no LSP or model key. Run with CHROME_PATH set to a Chromium binary.
const {chromium} = require('playwright-core');
const {loadEditor} = require('./editor.browser.cjs');
const assert = require('node:assert/strict');
const files = {
  'src/App.zan': `namespace Shop.Client;
public class App {
    public int Pay(Invoice bill) {
        return bill.Price(3);
    }
    public int Refund(Invoice bill) {
        return bill.Price(1);
    }
}`,
  'src/Billing.zan': `namespace Shop.Billing;
public class Invoice : IReceipt {
    public int Units;
    public string Name { get; set; }
    public int Price(int count) { return count * 40; }
    public int Price(string sku) { return 20; }
}`,
  'src/Contract.zan': 'namespace Shop.Billing; public interface IReceipt { int Price(int count); }',
  'src/Old.zan': 'namespace Shop.Legacy; public class App { public int Old; }',
  'src/Other.zan': 'namespace Shop.Client; class Desk { int Pay(Invoice data) { return data.Price("A"); } }'
};
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:1500,height:960}});
  page.setDefaultTimeout(6500);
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
          default:return {ok:true};
        }
      }};
    },files);
    await page.waitForFunction(()=>ZanRelations.browseTypes().length===5);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus();ed.setPosition({lineNumber:4,column:23})});
    const where=()=>page.evaluate(()=>[ZanEditor.getActiveFile().path,ed.getPosition().lineNumber,ed.getPosition().column]);
    const at=(path,line)=>page.waitForFunction(([p,l])=>ZanEditor.getActiveFile()?.path===p && ed.getPosition().lineNumber===l,[path,line]);
    const press=key=>page.keyboard.press(key);
    const peek=page.locator('.peekview-widget:visible');
    const preview=async (path,line)=>{
      await peek.waitFor();
      await page.waitForFunction(([p,l])=>monaco.editor.getEditors().some(e=>e!==ed && e.getModel()?.uri.path.endsWith(p) && e.getPosition()?.lineNumber===l),[path,line]);
      assert.equal(await page.evaluate(()=>monaco.editor.getEditors().find(e=>e!==ed).getOption(monaco.editor.EditorOption.readOnly)),true);
    };
    const escape=async()=>{await press('Escape');await peek.waitFor({state:'hidden'})};
    const before=await where();
    await press('Alt+F12');
    await preview('Billing.zan',5);
    assert.deepEqual(await where(),before);
    if(process.env.SHOT_DIR) await peek.screenshot({path:process.env.SHOT_DIR+'/zan-peek-definition.png'});
    await escape();
    assert.deepEqual(await where(),before);
    await page.locator('[data-dtab=symbols]').click();
    assert.match(await page.locator('#editorSymbolsList').innerText(),/Refund\(Invoice bill\)/);
    await page.evaluate(()=>ed.focus());
    await press('Control+Alt+c');
    const filter=page.locator('#classFilter'), types=page.locator('#classTypes'), members=page.locator('#classMembers');
    await filter.waitFor();
    assert.equal(await types.locator('details').count(),3);
    assert.equal(await types.locator('button').count(),5);
    await types.locator('button').filter({hasText:'Invoice'}).click();
    assert.match(await members.innerText(),/Invoice : IReceipt/);
    assert.equal(await members.locator('button').count(),5);
    assert.deepEqual(await where(),before);
    if(process.env.SHOT_DIR) await page.locator('#editorSymbolsPanel').screenshot({path:process.env.SHOT_DIR+'/zan-class-view.png'});
    await filter.fill('Shop.Legacy.App');
    assert.match(await members.innerText(),/Old/);
    await filter.fill('Invoice.Price(string');
    assert.equal(await types.locator('button').count(),1);
    assert.equal(await members.locator('button').count(),2);
    await press('Enter');
    await at('src/Billing.zan',6);
    await press('Alt+ArrowLeft');
    await at('src/App.zan',4);
    await page.locator('#classLocate').click();
    assert.match(await members.innerText(),/Refund/);
    await filter.fill('Invoice');
    await press('ArrowDown');await press('ArrowRight');await press('ArrowDown');await press('Enter');
    await at('src/Billing.zan',3);
    await page.evaluate(()=>{ed.setValue(ed.getValue().replace('40','53').replace('Units','Stock'));ed.setPosition({lineNumber:5,column:18});ed.focus()});
    await members.getByText(/Stock/).waitFor();
    await page.mouse.move(0,0);
    await page.evaluate(()=>ed.trigger('keyboard','editor.action.showHover',{}));
    const usage=page.locator('.monaco-hover:visible').filter({hasText:'工程用法'}).first();
    await usage.waitFor();
    assert.match(await usage.innerText(),/App.Pay[\s\S]*bill.Price\(3\)[\s\S]*App.Refund/);
    assert.doesNotMatch(await usage.innerText(),/Desk|Price\(string/);
    if(process.env.SHOT_DIR) {
      await page.waitForTimeout(320);
      const box=await usage.boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-usage.png',clip:{x:box.x-90,y:box.y-65,width:560,height:box.height+155}});
    }
    await press('Escape');
    await press('Alt+Shift+F12');
    await preview('Billing.zan',5);
    assert.match(await peek.innerText(),/引用 \(3\)/);
    assert.doesNotMatch(await peek.innerText(),/Other.zan/);
    await peek.locator('.monaco-list-row').filter({hasText:'App.zan'}).click();
    await peek.locator('.monaco-list-row').filter({hasText:'bill.Price(3)'}).click();
    await preview('App.zan',4);
    if(process.env.SHOT_DIR) await peek.screenshot({path:process.env.SHOT_DIR+'/zan-peek-references.png'});
    await escape();
    await at('src/Billing.zan',5);
    await page.evaluate(()=>{ed.setPosition({lineNumber:2,column:16});ed.focus()});
    await press('Shift+F12');
    await page.locator('#editorReferenceResults .search-hit-item').first().waitFor();
    assert.equal(await page.locator('#editorReferenceResults .search-hit-item').count(),3);
    await page.evaluate(()=>ZanEditor.openFile('src/App.zan',4,23));
    await press('Alt+F12');
    await preview('Billing.zan',5);
    assert.match(await peek.innerText(),/53/);
    await escape();
    assert.equal(await page.evaluate(()=>calls.some(m=>/wb_write_file|wb_lsp_(open|references|definition)/.test(m))),false);
    files['src/Other.zan']+='\n// Price\n/* Price */';
    files['src/Old.zan']+=`
class Legacy {
    public int Price(string sku) { return 0; }
    int Read(int Price) { return Price; }
    int Call() { return Price("x"); }
    int Unknown() { return missing.Price("x"); }
}`;
    // Simulate a server returning the first overload for a string argument,
    // and unfiltered references to both overloads. Preserve unknown server locations.
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      const loc=(path,line,character)=>({path,range:{start:{line,character},end:{line,character:character+5}}});
      const price=(file,line)=>loc('src/'+file+'.zan',line,files['src/'+file+'.zan'].split('\n')[line].lastIndexOf('Price'));
      const wrong=[price('Billing',4),price('App',3),price('Old',2),price('Old',3),price('Old',4)];
      const right=[price('Billing',5),price('Other',0)];
      window.writes=0;
      window.zan={on(){},async invoke(method,params){
        switch(method){
          case 'wb_write_file':window.writes++;return {ok:true};
          case 'wb_lsp_start':return {workspaceRoot:'D:/Shop',warmed:true,running:true};
          case 'wb_lsp_open':return {ok:true,version:1};
          case 'wb_list_files':return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
          case 'wb_read_file':return {ok:true,path:params.path,content:files[params.path],mtime:1};
          case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
          case 'wb_lsp_signature':
            window.didAskSignature=true;
            return {ok:true,result:{activeSignature:0,activeParameter:0,signatures:[
              {label:'int Price(int count)',parameters:[{label:'int count'}]},
              {label:'int Price(string sku)',parameters:[{label:'string sku'}],documentation:'远端商品编码说明'}
            ]}};
          case 'wb_lsp_prepare_rename':return {ok:true,result:loc(params.path,params.line,params.character).range};
          case 'wb_lsp_rename':{
            const groups=new Map(),extra=[...wrong,price('Old',5)][window.extra];
            for(const {path,range} of extra ? [...right,extra] : right){
              if(!groups.has(path)) groups.set(path,[]);
              groups.get(path).push({range,newText:params.newName});
            }
            return {ok:true,files:[...groups].map(([path,edits])=>({path,edits}))};
          }
          case 'wb_lsp_definition':
            if(window.delayDefinition){
              window.delayDefinition=false;
              await new Promise(resolve=>window.releaseDefinition=resolve);
            }
            return {ok:true,locations:window.tied ? [loc('src/Billing.zan',1,16)] :
              [loc('src/Other.zan',1,3),loc('src/Deleted.zan',0,0),...wrong,right[0]]};
          case 'wb_lsp_references':
            if(window.tied) return {ok:true,locations:[loc('src/Billing.zan',1,16)]};
            if (window.delayReference) {
              window.delayReference=false;
              await new Promise(resolve=>window.releaseReference=resolve);
            }
            return {ok:true,locations:[...wrong,...(window.unbound?[price('Old',5),price('Old',5)]:[]),
            loc('src/App.zan',3,20),loc('src/App.zan',6,20),loc('src/App.zan',3,8),
            loc('src/Other.zan',1,3),loc('src/Other.zan',2,3),loc('src/Other.zan',0,files['src/Other.zan'].indexOf('Price'))]};
          default:return {ok:true};
        }
      }};
    },files);
    await page.waitForFunction(()=>ZanRelations.browseTypes().length===6);
    await page.evaluate(async()=>{
      window.ed=monaco.editor.getEditors()[0];
      await ZanEditor.openFile('src/Other.zan');
      ed.setPosition({lineNumber:1,column:ed.getValue().indexOf('Price')+2});ed.focus();
    });
    await page.evaluate(()=>ed.setPosition({lineNumber:1,column:ed.getValue().indexOf('\"A\"')+4}));
    await press('Control+Shift+Space');
    await page.waitForFunction(()=>window.didAskSignature);
    const hints=page.locator('.parameter-hints-widget:visible').filter({hasText:'远端商品编码说明'}).first();
    await hints.waitFor();
    assert.match(await hints.innerText(),/string sku/);
    await press('Escape');
    await page.evaluate(()=>ed.setPosition({lineNumber:1,column:ed.getValue().indexOf('Price')+2}));
    const original=await page.evaluate(()=>{
      ed.executeEdits('test',[{range:new monaco.Range(3,12,3,12),text:' // unsaved'}]);
      ed.setPosition({lineNumber:1,column:ed.getValue().indexOf('Price')+2});
      return ed.getValue();
    });
    const startRename=async index=>{
      await page.evaluate(i=>{window.extra=i;ed.focus()},index);
      await press('F2');await page.locator('#extractName').fill('Cost');await press('Enter');
      await page.waitForFunction(()=>!document.querySelector('#extractApply').disabled || document.querySelector('#extractMessage.error'));
      return page.innerText('#extractMessage');
    };
    for(let i=0;i<6;i++){
      assert.match(await startRename(i),/其他声明|无法确认/,`unsafe edit ${i}`);
      assert.equal(await page.inputValue('#extractName'),'Cost');
      assert.equal(await page.locator('#extractPreview details').count(),0);
      await press('Escape');await page.locator('#extractDialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>ed.hasTextFocus());
      assert.deepEqual(await page.evaluate(()=>[ed.getValue(),writes,!!monaco.editor.getModels().find(m=>m.uri.path.endsWith('/Old.zan'))]),[original,0,false]);
    }
    assert.match(await startRename(-1),/2 个文件 · 2 处修改/);
    await page.evaluate(()=>ZanIntelliSense.indexWorkspaceFile('src/New.zan','class NewCaller { int Fee(Invoice i) { return i.Price("B"); } }'));
    await press('Enter');
    await page.locator('#extractMessage.error').filter({hasText:'工程或代码已变化'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>[ed.getValue(),writes]),[original,0]);
    await page.evaluate(()=>ZanIntelliSense.removeWorkspaceFile('src/New.zan'));
    await press('Escape');await page.waitForFunction(()=>ed.hasTextFocus());
    console.log('PASS F2 rejects unrelated overloads, owners, parameters and unbound edits, preserves dirty buffer and accepts exact edits');
    await press('F12');
    await at('src/Billing.zan',6);
    await page.evaluate(async()=>{
      await ZanEditor.openFile('src/Other.zan',1,ZanRelations.sourceOf('src/Other.zan').indexOf('Price')+2);
      window.delayDefinition=true;ed.focus();
    });
    await press('F12');
    await page.waitForFunction(()=>window.releaseDefinition);
    await page.evaluate(()=>{ZanRelations.librariesChanged();releaseDefinition()});
    await at('src/Billing.zan',6);
    await press('Shift+F12');
    const results=page.locator('#editorReferenceResults .search-hit-item');
    await results.first().waitFor();
    assert.equal(await results.count(),1);
    assert.match(await page.locator('#editorReferenceResults').innerText(),/Other.zan.*LSP.*Desk.Pay/s);
    await page.evaluate(async()=>{window.unbound=true;await ZanEditor.triggerReferences();window.unbound=false});
    assert.equal(await results.count(),2);
    assert.equal(await page.innerText('#referenceSummary'),'1 处已确认引用 · 1 处位置待核对');
    assert.match(await results.filter({hasText:'仅语言服务返回'}).innerText(),/missing.Price/);
    // The previous request must never replace a newer query, even when it returns last.
    await page.evaluate(()=>{window.delayReference=true;window.slow=ZanEditor.triggerReferences()});
    await page.waitForFunction(()=>window.releaseReference);
    await page.locator('.codelens-decoration a[title^="Invoice.Price(int) ·"]').click();
    await results.nth(1).waitFor();
    await page.evaluate(async()=>{releaseReference();await slow});
    assert.equal(await results.count(),2);
    assert.equal(await page.locator('#referenceTarget').innerText(),'Invoice.Price(int)');
    await page.evaluate(()=>{
      window.tied=true;
      ed.setValue(`class Choice {
    public void Price(int n, string name = "") {}
    public void Price(int n, bool check = false) {}
    public void Run() {
        Price(1);
    }
}`);
      ed.setPosition({lineNumber:5,column:11});ed.focus();
    });
    const start=await where();
    await press('F12');await peek.waitFor();
    assert.deepEqual(await where(),start);
    assert.match(await peek.innerText(),/string name/);
    assert.match(await peek.innerText(),/bool check/);
    await escape();
    assert.match(await startRename(-1),/重载歧义/);
    await press('Escape');await page.waitForFunction(()=>ed.hasTextFocus());
    await press('Shift+F12');
    await page.locator('#referenceSummary').filter({hasText:'2 个候选声明'}).waitFor();
    assert.equal(await page.innerText('#referenceCount'),'?');
    await results.filter({hasText:'bool check'}).click();await at('src/Billing.zan',3);
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(5,16,5,16),text:',false'}]));
    await page.locator('#referenceSummary').filter({hasText:'1 处引用 · 1 个文件'}).waitFor();
    assert.match(await results.innerText(),/Price\(1,false\)/);
    assert.equal(await page.evaluate(()=>writes),0);
    console.log('PASS stale rename preview, pending server-only hits, ambiguous F12 / Shift+F12 / F2 and live rebind');
    assert.deepEqual(errors,[]);
    console.log('PASS class view, offline outline, type references, usage hover, read-only previews, overload correction and server parameter documentation');
  } catch(error) {
    console.error(errors,await page.evaluate(()=>[document.querySelector('.peekview-widget')?.innerText,document.activeElement?.id,window.ed?.getPosition(),document.getElementById('editorSymbolsPanel')?.innerText]));
    throw error;
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
