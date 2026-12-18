// Local navigation and highlighting on unsaved Monaco content without a language service.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const source=`class Invoice {
    public int count;
    /// <param name="count">本次结算数量</param>
    public int Price(int count) {
        int sum = count;
        sum = sum + 1;
        { int count = 3; sum += count; }
        this.count = count; // count
        string note = "count";
        return sum + count;
    }
    public int Refund(int count) { return count; }
}`;
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH, headless:true});
  const page=await browser.newPage({viewport:{width:1540,height:980}});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.stack || error.message));
  try {
    await loadEditor(page,source=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.calls=[];
      window.zan={on(){},async invoke(name,params){
        calls.push(name);
        switch(name){
          case 'wb_lsp_start':return {workspaceRoot:'D:/Billing',warmed:false};
          case 'wb_list_files':return {ok:true,files:[{path:'src/App.zan',isZan:true}]};
          case 'wb_read_file':return {ok:true,path:params.path,content:source,mtime:1};
          case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
          default:return {ok:true};
        }
      }};
    },source);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.focus()});
    const press=key=>page.keyboard.press(key);
    const go=(line,word,last=false)=>page.evaluate(([lineNumber,word,last])=>{
      const text=ed.getModel().getLineContent(lineNumber);
      const column=(last ? text.lastIndexOf(word) : text.indexOf(word))+2;
      ed.setPosition({lineNumber,column});ed.focus();
    },[line,word,last]);
    const at=(line,col)=>page.waitForFunction(([l,c])=>ed.getPosition().lineNumber===l && ed.getPosition().column===c,[line,col]);
    const rows=page.locator('#editorReferenceResults .search-hit-item');
    await go(10,'count');
    await press('ArrowRight');await press('ArrowLeft');
    await page.waitForFunction(()=>ed.getModel().getAllDecorations().some(d=>d.options.className==='wordHighlightStrong'));
    const marks=await page.evaluate(()=>ed.getModel().getAllDecorations().filter(d=>/^wordHighlight/.test(d.options.className)).map(d=>[d.range.startLineNumber,d.range.startColumn]).sort((a,b)=>a[0]-b[0]));
    assert.deepEqual(marks.filter(([l,c],i)=>!i || marks[i-1][0]!==l || marks[i-1][1]!==c),[[4,26],[5,19],[8,22],[10,22]]);
    await press('F7');
    await at(4,26);
    await press('Shift+F7');
    await at(10,22);
    await press('F12');
    await at(4,26);
    await press('Alt+ArrowLeft');
    await at(10,22);
    await press('Shift+F12');
    await rows.first().waitFor();
    assert.deepEqual(await rows.evaluateAll(items=>items.map(i=>+i.dataset.line)),[5,8,10]);
    assert.match(await rows.first().innerText(),/读取 · Invoice.Price/);
    await page.mouse.move(0,0);
    await page.evaluate(()=>ed.trigger('keyboard','editor.action.showHover',{}));
    const popup=page.locator('.monaco-hover:visible').filter({hasText:'本次结算数量'}).first();
    await popup.waitFor();
    assert.match(await popup.innerText(),/3 处引用.*3 次读取.*0 次写入/);
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(350);
      const box=await page.locator('#editorSurfaceWrap').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-local-hover.png',clip:{...box,height:Math.min(box.height,315)}});
    }
    await press('Escape');
    for (const line of [8,9]) {
      await go(line,'count',true);
      await press('Shift+F12');
      await page.locator('#editorReferenceResults .drawer-empty').filter({hasText:'未找到引用'}).waitFor();
      assert.equal(await rows.count(),0);
    }
    await go(7,'count',true);
    await press('F12');
    await at(7,15);
    await go(8,'count');
    await press('F12');
    await at(2,16);
    await go(10,'sum');
    await press('Shift+F12');
    await page.waitForFunction(()=>document.querySelectorAll('#editorReferenceResults .search-hit-item').length===4);
    assert.deepEqual((await rows.allInnerTexts()).map(s=>s.match(/(读写|写入|读取) ·/)[1]),['写入','读取','读写','读取']);
    if(process.env.SHOT_DIR) await page.locator('#editorReferenceResults').screenshot({path:process.env.SHOT_DIR+'/zan-local-uses.png'});
    await page.evaluate(()=>{ed.executeEdits('test',[{range:new monaco.Range(6,1,6,1),text:'        sum++;\n'}]);ed.focus()});
    await go(11,'sum');
    await press('Shift+F12');
    await page.waitForFunction(()=>document.querySelectorAll('#editorReferenceResults .search-hit-item').length===5);
    assert.match(await rows.first().innerText(),/读写.*sum\+\+/s);
    await rows.first().click();
    await at(6,9);
    await press('Alt+F12');
    await page.locator('.peekview-widget:visible').waitFor();
    await page.waitForFunction(()=>monaco.editor.getEditors().some(e=>e!==ed && e.getPosition()?.lineNumber===5));
    await press('Escape');
    await page.locator('.peekview-widget:visible').waitFor({state:'hidden'});
    await at(6,9);
    await press('Alt+Shift+F12');
    await page.locator('.peekview-widget:visible').filter({hasText:'引用 (6)'}).waitFor();
    await press('Escape');
    assert.equal(await page.evaluate(()=>calls.some(m=>/wb_write_file|wb_lsp_(open|highlight|references|definition)/.test(m))),false);
    assert.deepEqual(errors,[]);
    console.log('PASS local declarations, shadowing, parameter docs, highlights, history, read/write uses, unsaved edits and peek');
  } catch(e) {
    console.error(errors,await page.evaluate(()=>[window.ed?.getPosition(),window.ed?.getModel().getAllDecorations().filter(d=>d.options.className).map(d=>[d.options.className,d.range.startLineNumber]).slice(0,16),document.querySelector('#editorReferenceResults')?.innerText]));
    throw e;
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
