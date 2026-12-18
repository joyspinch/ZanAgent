// Offline project methods in the actual Monaco editor. Requires playwright-core and Chromium.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const files={
  'src/App.zan':`class App {
    public static void Main() {
        Invoice bill = new Invoice();
        var current = Tools.Pick(bill);
        int sum = current.Total(2);
        int next = Tools.Pick<Invoice>(bill).Total(3);
        var chosen = Tools.Choose(bill, current);
    }
}`,
  'src/Invoice.zan':`public class Invoice {
    public string Number;
    public int Total(int units) { return units * 120; }
}`,
  'src/Tools.zan':`public class Tools {
    public static T Pick<T>(T value) { return value; }
    public static T Choose<T>(T first, T second) { return first; }
}`
};
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1350,height:810}});
  page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const key=k=>page.keyboard.press(k);
  const place=(line,fragment)=>page.evaluate(([line,s])=>{
    const offset=ed.getModel().getLineContent(line).indexOf(s);
    if(offset<0) throw Error(s);
    ed.focus();ed.setPosition({lineNumber:line,column:offset+s.length+1});
  },[line,fragment]);
  const shot=async name=>{if(process.env.SHOT_DIR) await page.screenshot({path:`${process.env.SHOT_DIR}/zan-generics44-${name}.png`});};
  try {
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.zan={on(){},async invoke(method,{path}={}){
        if(method==='wb_lsp_start') return {workspaceRoot:'D:/Shop',warmed:false};
        if(method==='wb_list_files') return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
        if(method==='wb_stat_file') return {ok:true,exists:true,mtime:1};
        if(method==='wb_read_file') return {ok:path in files,path,content:files[path],mtime:1};
        return {ok:true};
      }};
    },files);
    await page.waitForFunction(()=>ZanIntelliSense.searchSymbols('Tools.Pick').length);
    await page.evaluate(()=>window.ed=monaco.editor.getEditors()[0]);
    for (const [line,fragment] of [[5,'current.'],[6,'(bill).']]) {
      await place(line,fragment);await key('Control+Space');
      await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('Total'));
      if(line===6) await shot('completion');
      await key('Escape');
    }
    await place(7,'Choose(bill, ');await key('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'Invoice second'}).first().waitFor();
    await shot('signature');await key('Escape');
    for (const [line,fragment,path,target] of [[6,'Pi','Tools',2],[5,'To','Invoice',3]]) {
      await place(line,fragment);await key('F12');
      await page.waitForFunction(([path,line])=>ZanEditor.getActivePath()===`src/${path}.zan` && ed.getPosition().lineNumber===line,[path,target]);
      await key('Alt+ArrowLeft');await page.waitForFunction(n=>ZanEditor.getActivePath()==='src/App.zan' && ed.getPosition().lineNumber===n,line);
    }
    await place(4,'Pi');await key('F12');
    await page.waitForFunction(()=>ZanEditor.getActivePath()==='src/Tools.zan' && ed.getPosition().lineNumber===2);
    const lens=page.locator('.codelens-decoration a[title^="Tools.Pick"]').filter({hasText:'2 处引用'});
    await lens.first().waitFor();await key('Shift+F12');
    const rows=page.locator('#editorReferencePanel .search-hit-item');
    await rows.nth(1).waitFor();assert.equal(await rows.count(),2);
    await shot('references');
    for(const [index,line] of [[1,6],[0,4]]) {
      await rows.nth(index).click();
      await page.waitForFunction(n=>ZanEditor.getActivePath()==='src/App.zan' && ed.getPosition().lineNumber===n,line);
      assert.equal(await page.evaluate(()=>ed.getModel().getWordAtPosition(ed.getPosition()).word),'Pick');
    }
    // Replace a complete member access by typing a dot, then accept and undo a suggestion.
    await page.evaluate(()=>{
      ed.focus();ed.pushUndoStop();
      const col=ed.getModel().getLineContent(5).indexOf('.Total')+1;
      ed.setSelection(new monaco.Range(5,col,5,col+6));
    });
    await key('.');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('Total'));
    await page.keyboard.type('Tot');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible .monaco-list-row.focused')?.innerText.includes('Total'));
    await key('Tab');
    await page.waitForFunction(()=>ed.getModel().getLineContent(5).trim()==='int sum = current.Total(2);');
    await key('Control+z');
    await page.waitForFunction(()=>ed.getModel().getLineContent(5).trim()==='int sum = current.Tot(2);');
    await key('Control+y');
    await page.waitForFunction(()=>ed.getModel().getLineContent(5).trim()==='int sum = current.Total(2);');
    console.log('PASS typed dot, Tab without duplicate parentheses, undo and redo');
    // Change only the explicit type in an unsaved model. The conflicting call and its
    // chained method must both disappear from the reference index until undo.
    const counts=n=>page.waitForFunction(n=>['Tools.Pick','Invoice.Total'].every(qualified=>{
      const [file,method]=qualified.split('.');
      return ZanRelations.list('src/'+file+'.zan').find(m=>m.symbol.name===method)?.incoming.length===n;
    }),n);
    await counts(2);
    await page.evaluate(()=>{
      ed.focus();ed.pushUndoStop();
      const col=ed.getModel().getLineContent(6).indexOf('Invoice')+1;
      ed.setSelection(new monaco.Range(6,col,6,col+7));
    });
    await page.keyboard.type('int');await counts(1);
    await place(6,'(bill).');await key('Control+Space');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.trim());
    assert.doesNotMatch(await page.locator('.suggest-widget.visible').innerText(),/Total|Number/);
    await key('Escape');await key('Control+z');await counts(2);
    console.log('PASS unsaved type mismatch drops both references and stale suggestions, undo restores them');
    assert.deepEqual(errors,[]);console.log('PASS offline generic calls, inferred variable, parameter hints, F12, back, CodeLens and reference locations');
  }catch(e){console.error(errors,await page.evaluate(()=>[window.ed?.getPosition(),document.querySelector('.suggest-widget.visible')?.innerText,document.querySelector('.parameter-hints-widget')?.innerText,document.querySelector('#editorReferencePanel')?.innerText,Array.from(document.querySelectorAll('.codelens-decoration a'),a=>a.title)]));throw e;}
  finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
