// Offline navigation against the shipped Monaco build, including edits and slow disk reads.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const files={
  'src/App.zan':`class App {
    public static void Main() {
        int total = Checkout.Pay(3);
        Show(total);
    }
    public static void Show(int total) {}
}`,
  'src/Checkout.zan':`class Checkout {
    public static int Pay(int units) {
        return Invoice.Price(units);
    }
}`,
  'src/Invoice.zan':`class Invoice {
    public static int Price(int units) {
        return units * 120;
    }
}`
};
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
  try {
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.files=files;
      window.zan={on(){},async invoke(method,{path}={}) {
        switch(method) {
          case 'wb_lsp_start':return {workspaceRoot:'D:/Shop',warmed:false};
          case 'wb_list_files':return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
          case 'wb_read_file':
            if (path===window.retryPath) {window.retryPath=null;return null;}
            if (path===window.waitForPath) await new Promise(resolve=>window.finishRead=resolve);
            return {ok:path in files,path,content:files[path],mtime:1};
          case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
          default:return {ok:true};
        }
      }};
    },files);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus();});
    const back=page.locator('#btnNavBack'),forward=page.locator('#btnNavForward'),menu=page.locator('#navigationMenu'),toggle=page.locator('#btnNavigationHistory');
    const key=k=>page.keyboard.press(k);
    const open=(file,line,column)=>page.evaluate(([file,line,column])=>ZanEditor.openFile('src/'+file+'.zan',line,column),[file,line,column]);
    const at=(name,line,column)=>page.waitForFunction(([name,line,column])=>ZanEditor.getActivePath()==='src/'+name+'.zan' && ed.getPosition().lineNumber===line && (!column || ed.getPosition().column===column),[name,line,column]);
    const position=(lineNumber,column)=>page.evaluate(p=>{ed.setPosition(p);ed.focus();}, {lineNumber,column});
    assert.ok(await back.isDisabled() && await toggle.isDisabled());
    await position(4,11);await key('F12');await at('App',6);
    assert.ok(await back.isEnabled(),'same file definition records origin');
    await back.click();await at('App',4,11);
    await position(3,31);await key('F12');await at('Checkout',2);
    assert.ok(await forward.isDisabled());
    await position(3,26);await key('F12');await at('Invoice',2);
    await toggle.click();const rows=menu.locator('[data-kind=back]');
    assert.match(await rows.nth(0).innerText(),/Invoice.Price/);
    assert.match(await rows.nth(1).innerText(),/Checkout.Pay/);
    await key('ArrowDown');await key('Enter');await at('App',3,31);
    await forward.click();await at('Checkout',3,26);await key('Alt+ArrowRight');await at('Invoice',2);
    await key('Alt+ArrowLeft');await at('Checkout',3,26);
    await toggle.click();
    assert.match(await menu.locator('[data-kind=forward]').first().innerText(),/Invoice.zan/);
    if (process.env.SHOT_DIR) {
      await page.mouse.move(0,0);
      const rect=await menu.boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-call-nav42.png',clip:{x:rect.x-8,y:rect.y-35,width:630,height:rect.height+44}});
    }
    await key('Escape');assert.ok(await toggle.evaluate(n=>document.activeElement===n));
    console.log('PASS same-file F12, cross-file chain, menu selection, forward steps, keyboard and focus');
    await page.evaluate(()=>{ed.setSelection(new monaco.Selection(3,29,3,24));ed.focus();});
    await page.locator('.editor-tab[data-path="src/App.zan"]').click();await at('App',3,31);
    assert.ok(await forward.isDisabled());
    await page.evaluate(()=>{
      const model=monaco.editor.getModels().find(m=>m.uri.path.endsWith('Checkout.zan'));
      model.applyEdits([{range:new monaco.Range(1,1,1,1),text:'// prices\n'}]);
    });
    await toggle.click();assert.match(await rows.first().innerText(),/4:24/);
    await rows.first().click();await at('Checkout',4,24);
    assert.deepEqual(await page.evaluate(()=>[ed.getSelection().selectionStartColumn,ed.getModel().getValueInRange(ed.getSelection())]),[29,'Price']);
    await key('Control+Shift+Backspace');await at('Checkout',2,1);
    await back.click();await at('Checkout',4,24);
    await toggle.click();await page.mouse.move(0,0);
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-navigation42.png'});
    await key('Escape');
    // The offline fixture omits app.js. Use the workbench's collapsed sidebars for a narrow editor.
    await page.evaluate(()=>document.querySelectorAll('.sidebar-left,.sidebar-right').forEach(n=>n.classList.add('collapsed')));
    await page.setViewportSize({width:390,height:844});await toggle.click();
    const bounds=await menu.boundingBox();assert.ok(bounds.x>=0 && bounds.x+bounds.width<=390 && bounds.y+bounds.height<=844);
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-navigation42-small.png'});
    await key('Escape');await page.setViewportSize({width:1440,height:900});
    console.log('PASS tab click, reversed selection, inserted lines, last edit, menu geometry');
    await open('Invoice',3,19);await open('App',4,10);
    await page.evaluate(()=>{ZanEditor.closeTab('src/Invoice.zan',true);files['src/Invoice.zan']='// inserted\n'+files['src/Invoice.zan'];});
    await back.click();await at('Invoice',4,19);
    // Force a highlight in the saved snapshot so rename exercises this race even on fast machines.
    const restored=await page.evaluate(async()=>{
      const save=ed.saveViewState, restore=ed.restoreViewState, key='editor.contrib.wordHighlighter';
      let captured;
      ed.saveViewState=function(){const state=save.call(this);state.contributionsState[key]=true;return state;};
      ed.restoreViewState=function(state){captured=!!state.contributionsState[key];return restore.call(this,state);};
      try {
        files['src/New.zan']=files['src/Invoice.zan'];delete files['src/Invoice.zan'];
        await ZanEditor.onFileRenamed('src/Invoice.zan','src/New.zan');
        return captured;
      } finally {ed.saveViewState=save;ed.restoreViewState=restore;}
    });
    assert.equal(restored,false,'rename must recompute word highlights');await at('New',4,19);
    await forward.click();await at('App',4,10);await toggle.click();assert.match(await rows.first().innerText(),/New.zan/);await key('Escape');
    await page.evaluate(()=>{ZanEditor.closeTab('src/New.zan',true);window.waitForPath='src/New.zan';window.pending=ZanEditor.navigateHistory(false);});
    await page.waitForFunction(()=>!!window.finishRead);await open('App',2,8);
    await page.evaluate(async()=>{window.waitForPath='';finishRead();await pending;});
    await at('App',2,8);assert.equal(await page.locator('.editor-tab[data-path="src/New.zan"]').count(),0);
    await page.evaluate(()=>ZanEditor.onFileDeleted('src/New.zan'));await toggle.click();assert.doesNotMatch(await menu.innerText(),/New.zan/);await key('Escape');
    await page.evaluate(()=>{window.retryPath='src/Temp.txt';files['src/Temp.txt']='first\nneedle\nlast';});
    assert.equal(await page.evaluate(()=>ZanEditor.openFile('src/Temp.txt',2,2)),true);await open('App',4,10);
    await page.evaluate(()=>{ZanEditor.closeTab('src/Temp.txt',true);files['src/Temp.txt']='needle\nfirst\nneedle';});
    await back.click();await at('App',2,8);
    assert.equal(await page.locator('.editor-tab[data-path="src/Temp.txt"]').count(),0);
    await page.evaluate(()=>ZanEditor.closeTab('src/Checkout.zan',true));
    await toggle.click();assert.doesNotMatch(await menu.innerText(),/Checkout\.zan|上次编辑/);await key('Escape');
    await page.evaluate(()=>ZanEditor.onWorkspaceChanged('D:/Next',true));
    assert.ok(await back.isDisabled() && await forward.isDisabled() && await toggle.isDisabled());
    console.log('PASS ambiguous moved line skipped, discarded editor history removed, workspace reset');
    assert.deepEqual(errors,[]);
    console.log('PASS reopened line relocation, rename, deletion, stale disk read and no runtime errors');
  } catch(error) {
    console.error(await page.evaluate(()=>[window.ZanEditor?.getActivePath(),window.ed?.getPosition(),document.querySelector('#navigationMenu')?.innerText]),errors);throw error;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
