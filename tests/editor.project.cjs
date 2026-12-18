// Launched by editor.project.ps1 against an isolated desktop build.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function run(dir) {
  let url;
  for(let i=0; i<80 && !url; i++) {
    await wait(200);
    url = fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  }
  assert.ok(url,'Desktop web server did not start');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:1480,height:910}});
  page.setDefaultTimeout(17000);
  const errors=[];
  if (process.env.ZAN_TRACE_CHECK) page.on('response',async response=>{
    if((response.request().postData()||'').includes('wb_project_diagnostics') || response.url().includes('wb_project_diagnostics')) console.log('RPC',response.request().postData(), (await response.text()).slice(0,500));
  });
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  const disk=()=>fs.readFileSync(dir+'/src/Invoice.zan','utf8');
  const initial=disk();
  const state=page.locator('#problemProjectState');
  const waitCheck=()=>page.waitForFunction(()=>document.getElementById('problemProjectState')?.textContent==='工程已检查' || document.getElementById('problemProjectState')?.classList.contains('problem-incomplete'),null,{timeout:35000});
  const invoice=page.locator('#problemRows .problem-item').filter({hasText:'Invoice.zan'});
  try {
    // Wait for the listener before navigating, so an automatic browser error-page
    // reload cannot interrupt the actual test.
    for(let attempt=0;;attempt++) {
      try {
        const response=await page.request.get(url,{timeout:2500});
        assert.equal(response.status(),200);
        break;
      } catch(error) {
        if(attempt>=20 || !/ECONNREFUSED|ECONNRESET|socket hang up/.test(error.message)) throw error;
        await wait(200);
      }
    }
    if(process.env.ZAN_ESCAPE_HOLD) await page.addInitScript(()=>{
      const post=window.fetch;
      const gate=new Promise(resolve=>window.releaseApp=resolve);
      window.fetch=async(...args)=>{
        const request=args[1]?.body;
        const reply=await post.apply(window,args);
        if(typeof request==='string' && request.includes('wb_read_file') && request.includes('src/App.zan')){
          window.gated=true;
          await gate;
        }
        return reply;
      };
    });
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    if (process.argv[3]==='execution') {
      await require('./editor.execution.cjs')(page,dir);
      assert.deepEqual(errors,[]);
      return;
    }
    const trials=Number(process.env.ZAN_ESCAPE_TRIALS)||1;
    for(let attempt=0;attempt<trials;attempt++){
    if(attempt){
      if(attempt%2===0) {
        await page.reload({waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
      }
      await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    }
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      const label=node=>node?.id||node?.tagName+'.'+node?.className;
      window.trace=[];
      if(window.watching)return;
      window.watching=true;
      const rec=(name,target)=>window.trace.push([Math.round(performance.now()),name,label(target),label(document.activeElement),ed.hasTextFocus(),document.getElementById('recoveryDialog').open]);
      for (const event of ['keydown','keyup','focusin','focusout','cancel','close']) document.addEventListener(event,e=>rec(event+(e.key||''),e.target),true);
      ed.onDidFocusEditorText(()=>rec('monaco+',document.activeElement));
      ed.onDidBlurEditorText(()=>rec('monaco-',document.activeElement));
      ed.onDidChangeModel(()=>rec('model',document.activeElement));
    });
    await page.keyboard.press('Control+q');
    await page.locator('#commandQuery').fill('本地代码草稿与恢复');
    await page.keyboard.press('Enter');
    await page.locator('#recoveryDialog[open]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('#recoveryEnabled').disabled);
    assert.equal(await page.isChecked('#recoveryEnabled'),true);
    assert.equal(await page.isVisible('#recoveryRestore'),false);
    if(process.env.ZAN_ESCAPE_HOLD) {
      await page.waitForFunction(()=>window.gated);
      console.log('initial',await page.evaluate(()=>[ZanEditor.getActivePath(),monaco.editor.getEditors()[0].getModel().uri.path,document.activeElement.id]));
      await page.evaluate(()=>window.releaseApp());
      await page.waitForFunction(()=>ZanEditor.getActivePath()==='src/App.zan');
    }
    await page.keyboard.press('Escape');
    if(trials>1){
      const result=await page.evaluate(async()=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const ed=monaco.editor.getEditors()[0];
        return {trace:window.trace,ok:ed.hasTextFocus(),open:document.getElementById('recoveryDialog').open,active:document.activeElement?.outerHTML.slice(0,170)};
      });
      console.log(attempt,result.ok,result.open);
      if(attempt===0||!result.ok) console.log(JSON.stringify(result));
      if (!result.ok) break;
    }
    await page.waitForFunction(()=>monaco.editor.getEditors()[0].hasTextFocus());
    }
    if(trials>1) return;
    console.log('PASS Ctrl+Q local recovery settings, empty list, Escape and editor focus');
    await page.keyboard.press('Control+Shift+m');
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile()?.path),'src/App.zan');
    assert.equal(await page.evaluate(()=>monaco.editor.getModels().some(m=>m.uri.path.endsWith('/Invoice.zan'))),false);
    assert.ok(await page.locator('#zanNavigation').isVisible());
    await page.locator('#zanMemberSelect').selectOption({index:1});
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber),2);
    assert.equal(await invoice.count(),1);
    assert.match(await invoice.innerText(),/工程 · src\/Invoice.zan/);
    const expected=initial.split(/\r?\n/)[2].indexOf('unitsx')+1;
    assert.equal(await invoice.getAttribute('data-col'),String(expected));
    await page.locator('#tabNavFiles').click();
    const folder = page.locator('.file-tree-node[data-path="src"] > .file-tree-row');
    const badge = folder.locator('.tree-problems');
    const fileBadge = page.locator('.file-tree-node[data-path="src/invoice.zan"] .tree-problems');
    await fileBadge.waitFor();
    assert.match(await badge.getAttribute('title'),/1 个错误/);
    assert.match(await fileBadge.getAttribute('title'),/1 个错误/);
    if(process.env.SHOT_DIR) {
      const box=await page.locator('#projectFilesList').boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree.png',clip:{...box,height:Math.min(180,box.height)}});
    }
    await folder.locator('.file-tree-label').click();
    assert.ok(await fileBadge.isHidden());
    await page.locator('#problemCurrentOnly').check();
    assert.equal(await invoice.count(),0);
    assert.ok(await badge.isVisible());
    await page.locator('#problemCurrentOnly').uncheck();
    if(process.env.SHOT_DIR) await page.locator('#editorProblemsList').screenshot({path:process.env.SHOT_DIR+'/zan-project.png'});
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('F8');
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Invoice.zan');
    assert.deepEqual(await page.evaluate(()=>{const p=monaco.editor.getEditors()[0].getPosition();return [p.lineNumber,p.column]}),[3,expected]);
    assert.match(await page.locator('#zanTypeSelect').getAttribute('title'),/Invoice/);
    assert.match(await page.locator('#zanMemberSelect').getAttribute('title'),/Price\(int units\)/);
    await page.waitForFunction(()=>document.getElementById('lspStatusBadge')?.classList.contains('lsp-ready'),null,{timeout:30000});
    await page.waitForFunction(()=>!document.getElementById('problemSummary').textContent.includes('正在检查'));
    assert.equal(await invoice.count(),1);
    // F8 reveals the file by default. With tracking disabled a folder badge
    // must navigate to the same diagnostic without expanding its parent.
    const follow=page.locator('#btnFollowFile');
    assert.equal(await follow.getAttribute('aria-pressed'),'true');
    await fileBadge.waitFor();await follow.click();
    assert.equal(await follow.getAttribute('aria-pressed'),'false');
    await folder.locator('.file-tree-label').click();assert.ok(await fileBadge.isHidden());
    const fix=()=>page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setValue(ed.getValue().replace('unitsx','units'));ed.focus()});
    await fix();
    await invoice.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.getElementById('problemSummary').textContent.includes('0 个错误'));
    assert.equal(await state.innerText(),'工程按保存版本检查');
    assert.equal(disk(),initial);
    await badge.waitFor({state:'detached'});
    await page.evaluate(()=>ZanEditor.closeTab('src/Invoice.zan',true));
    await invoice.waitFor();
    await badge.click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Invoice.zan');
    assert.ok(await fileBadge.isHidden());
    await follow.click();await fileBadge.waitFor();
    console.log('PASS F8 and directory error badge honor both file tracking modes');
    await fix();
    await page.keyboard.press('Control+s');
    for (let i=0;i<80 && disk()===initial;i++) await wait(100);
    assert.equal(disk().replaceAll('\r',''),initial.replace('unitsx','units').replaceAll('\r',''));
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    await page.evaluate(()=>ZanEditor.closeTab('src/Invoice.zan',true));
    assert.equal(await invoice.count(),0);
    await badge.waitFor({state:'detached'});
    await page.evaluate(async()=>{
      await ZanEditor.openFile('src/Invoice.zan',2,18);
      monaco.editor.getEditors()[0].focus();
    });
    await page.keyboard.press('Alt+Shift+i');
    const panel=page.locator('#editorRelations');
    const impacts=panel.locator('.rel-impact-list');
    await impacts.waitFor();
    assert.match(await impacts.innerText(),/2 个文件 · 直接 1 · 间接 1/);
    await impacts.locator('.rel-expand').click();
    const path=impacts.locator('.impact-path button');
    assert.deepEqual(await path.allTextContents(),['App.Main()','Checkout.Pay(int)','Invoice.Price(int)']);
    if(process.env.SHOT_DIR) await panel.screenshot({path:process.env.SHOT_DIR+'/zan-impact.png'});
    await path.nth(1).click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile()?.path==='src/Checkout.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===4);
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:1,column:9});ed.focus()});
    await page.keyboard.press('Alt+Shift+h');
    await panel.locator('[data-relation=dependents]').waitFor();
    assert.match(await panel.locator('[data-relation=dependents]').innerText(),/App/);
    assert.match(await panel.locator('[data-relation=dependencies]').innerText(),/Invoice/);
    if(process.env.SHOT_DIR) await panel.screenshot({path:process.env.SHOT_DIR+'/zan-dependencies.png'});
    await panel.locator('.rel-impact').click();
    assert.match(await impacts.innerText(),/直接 1 · 间接 0/);
    await page.evaluate(()=>ZanEditor.openFile('src/App.zan',1,1));
    const savedApp=fs.readFileSync(dir+'/src/App.zan','utf8');
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.pushUndoStop();
      ed.executeEdits('test',[{range:ed.getModel().getFullModelRange(),text:'class App { public static void Main() {} }'}]);
      ed.pushUndoStop();
      ed.focus();
    });
    await impacts.getByText('当前索引中没有找到上游依赖').waitFor();
    await page.keyboard.press('Control+z');
    await impacts.locator('.rel-name').filter({hasText:'App'}).waitFor();
    assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),savedApp);
    await page.keyboard.press('Control+Shift+m');
    // A completed pass is still available if another window starts a new one.
    const previous = await page.evaluate(async()=>{
      const start = await zan.invoke('wb_project_diagnostics',{ticket:0});
      let result, retries=60;
      do {
        await new Promise(resolve=>setTimeout(resolve,200));
        result=await zan.invoke('wb_project_diagnostics',{ticket:start.ticket});
      } while(result.pending && --retries);
      const next=await zan.invoke('wb_project_diagnostics',{ticket:0});
      return [start, next, result, await zan.invoke('wb_project_diagnostics',{ticket:start.ticket})];
    });
    assert.ok(previous[1].ticket>previous[0].ticket && previous[2].ok);
    assert.deepEqual(previous[2],previous[3]);
    await page.locator('#problemProject').uncheck();
    assert.equal(await state.innerText(),'');
    await page.locator('#problemProject').check();
    await waitCheck();
    assert.equal(await state.innerText(),'工程已检查');
    assert.equal(await invoice.count(),0);
    // Refresh also sees a newly added closed document, even after a clean pass.
    fs.writeFileSync(dir+'/src/Tax.zan','class Tax { public int Amount() { return missingTax; } }');
    await page.locator('#problemRecheck').click();
    await waitCheck();
    const added=page.locator('#problemRows .problem-item').filter({hasText:'Tax.zan'});
    await added.waitFor();
    assert.match(await added.innerText(),/missingTax/);
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'src/App.zan');
    // Use the packaged providers and a real language service on an unsaved buffer.
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setValue(`class Box<T> {
    public T Value;
    public void Store(T item) { Value = item; }
}
class Receipts : Box<Invoice> {}
class App {
    public static void Main() {
        Receipts receipts = new Receipts();
        receipts.Store(new Invoice());
        int amount = receipts.Value.Price(3);
    }
}`);
      ed.setPosition({lineNumber:9,column:24});
      ed.focus();
    });
    await page.waitForFunction(()=>ZanRelations.outline('src/App.zan')?.types.length===3);
    await page.keyboard.press('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'Invoice item'}).first().waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>ZanRelations.at({path:'src/App.zan',line:10,column:39})?.symbol.owner),'Invoice');
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:10,column:39});ed.focus()});
    await page.keyboard.press('Alt+F12');
    const peek = page.locator('.peekview-widget:visible');
    await peek.waitFor();
    await page.waitForFunction(()=>monaco.editor.getEditors().some(e=>e.getModel()?.uri.path.endsWith('Invoice.zan') &&
      e.getOption(monaco.editor.EditorOption.readOnly) && e.getPosition().lineNumber===2));
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'src/App.zan');
    await page.keyboard.press('Escape');
    await peek.waitFor({state:'hidden'});
    await page.keyboard.press('Control+Alt+c');
    await page.locator('#classFilter').fill('Box.Store');
    assert.match(await page.locator('#classMembers').innerText(),/Store\(T item\)/);
    await page.locator('#classFilter').fill('Invoice.Price');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Invoice.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===2);
    await page.keyboard.press('Alt+Shift+F12');
    await peek.waitFor();
    await peek.getByText('Checkout.zan',{exact:false}).first().waitFor();
    await page.keyboard.press('Escape');
    await peek.waitFor({state:'hidden'});
    await page.keyboard.press('Shift+F12');
    await page.locator('#editorReferenceResults details').filter({hasText:'Checkout.zan'}).locator('.search-hit-item').first().waitFor();
    await page.locator('.codelens-decoration a[title^="Invoice.Price(int)"]').filter({hasText:'处引用'}).click();
    const checkoutHit = page.locator('#editorReferenceResults details').filter({hasText:'Checkout.zan'}).locator('button');
    await checkoutHit.click();
    await page.waitForFunction(()=>{
      const ed=monaco.editor.getEditors()[0];
      return ZanEditor.getActiveFile().path==='src/Checkout.zan' && ed.getPosition().lineNumber===4 &&
        ed.getPosition().column===ed.getModel().getLineContent(4).indexOf('Price')+1;
    });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Invoice.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===2);
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setPosition({lineNumber:3,column:ed.getModel().getLineContent(3).indexOf('units')+2});ed.focus();
    });
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>{
      const ed=monaco.editor.getEditors()[0];
      return ed.getPosition().lineNumber===2 && ed.getPosition().column===ed.getModel().getLineContent(2).indexOf('units')+1;
    });
    await page.keyboard.press('Shift+F12');
    const parameter=page.locator('#editorReferenceResults .search-hit-item').filter({hasText:'读取 · Invoice.Price'});
    await parameter.waitFor();
    assert.equal(await parameter.getAttribute('data-line'),'3');
    assert.equal(await parameter.getAttribute('data-col'),String(expected));
    const savedInvoice=disk(), savedCheckout=fs.readFileSync(dir+'/src/Checkout.zan','utf8');
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.setPosition({lineNumber:2,column:ed.getModel().getLineContent(2).indexOf('Price')+2});ed.focus();
    });
    await page.keyboard.press('Control+q');
    await page.locator('#commandQuery').fill('新增方法参数');await page.keyboard.press('Enter');
    await page.locator('#signatureName').fill('factor');await page.locator('#signatureValue').fill('2');
    await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelectorAll('#batchPreview details').length===3);
    assert.match(await page.locator('#batchPreview').innerText(),/Price\(3, 2\)/);
    await page.locator('#batchSubmit').click();
    const changed=n=>page.waitForFunction(n=>monaco.editor.getModels().filter(m=>/Price\((?:int units, int factor|units, 2|3, 2)\)/.test(m.getValue())).length===n,n);
    await changed(3);await page.keyboard.press('Control+z');await changed(0);
    assert.ok(await page.evaluate(()=>monaco.editor.getModels().some(m=>m.getValue().includes('receipts.Value.Price(3);'))));
    assert.equal(disk(),savedInvoice);assert.equal(fs.readFileSync(dir+'/src/Checkout.zan','utf8'),savedCheckout);
    console.log('PASS packaged Ctrl+Q signature command, two callers including unsaved generic receiver, group undo and no disk writes');
    assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),savedApp);
    assert.deepEqual(errors,[]);
    console.log('PASS desktop class view, inline previews, local parameter definition and references, generic parameter hints, indirect call resolution, tree counts, collapsed folder navigation, type dependencies, shortest impact path, unsaved edits, undo, project check, UTF-8 to UTF-16, filters, F8, live handoff, discard, save, recheck and toggle');
  } catch(err) {
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-tree-failure.png'});
    console.log(await page.evaluate(()=>[document.getElementById('problemProjectState')?.title,document.getElementById('editorProblemsList')?.innerText,window.ZanEditor?.getActiveFile()?.path]),errors);
    throw err;
  } finally { await browser.close(); }
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});
