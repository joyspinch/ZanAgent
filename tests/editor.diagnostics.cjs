// Actual zan-lsp diagnostics plus controlled push/poll reordering in the shipped Monaco editor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {pathToFileURL, fileURLToPath} = require('node:url');
const {chromium} = require('playwright-core');
const {loadEditor} = require('./editor.browser.cjs');
const {start} = require('./editor.lsp.cjs');
const files = {
  'src/App.zan': `class App {
    public int Total(int price) { return price; }
    public int Sum(int count) {
        int amount = Totla(count);
        int subtotal = amout + count;
        int bad = "text";
        return subtotal;
    }
}`,
  'src/Bill.zan': `class Bill {
    public int Price(int units) {
        return unis + 2;
    }
}`
};
async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'zan-diagnostics-'));
  const proof=fs.mkdtempSync(path.join(os.tmpdir(),'zan-fixed-'));
  fs.mkdirSync(path.join(root,'src'));
  fs.writeFileSync(path.join(root,'zan.proj'),'name = Check\ntype = console\nentry = src/App.zan\n');
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root,file), text);
  const uri = file => pathToFileURL(path.join(root,file)).href;
  const rel = file => path.relative(root,fileURLToPath(file)).replaceAll('\\','/');
  const snapshots = new Map(), versions = new Map(), errors = [], writes = [];
  let sequence = 0, browser, page;
  const server = start(root, p => {
    const file = rel(p.uri);
    const event = {path:file, version:p.version, diagnostics:p.diagnostics, sequence:++sequence};
    snapshots.set(file,event);
    if (page && !page.isClosed()) page.evaluate(e=>window.notify?.(e),event).catch(()=>{});
  });
  const {send} = server;
  try {
    await send('initialize',{rootUri:uri(''),rootPath:root,processId:null,capabilities:{}});
    send('initialized',{},true);
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    page = await browser.newPage({viewport:{width:1480,height:900}});
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.exposeFunction('bridge',async (method,p={}) => {
      const file=p.path, textDocument={uri:uri(file || '')};
      switch (method) {
        case 'wb_lsp_start': return {workspaceRoot:root.replaceAll('\\','/'),warmed:true,incrementalSync:true};
        case 'wb_list_files': return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
        case 'wb_read_file': return {ok:true,path:file,content:files[file],mtime:1};
        case 'wb_stat_file': return {ok:true,exists:true,mtime:1};
        case 'wb_write_file': case 'wb_lsp_save': writes.push(file); return {ok:false};
        case 'wb_lsp_open': case 'wb_lsp_change': {
          const version=(versions.get(file)||0)+1;
          versions.set(file,version);
          if (method === 'wb_lsp_open') send('textDocument/didOpen',{textDocument:{...textDocument,text:p.content,languageId:'zan',version}},true);
          else send('textDocument/didChange',{textDocument:{...textDocument,version},contentChanges:[{range:p.range,text:p.content}]},true);
          return {ok:true,version};
        }
        case 'wb_lsp_diagnostics': {
          const latest=snapshots.get(file);
          return latest?.version === versions.get(file) ? {ok:true,...latest} : {ok:true,pending:true};
        }
        case 'wb_lsp_code_actions': {
          const range={start:{line:p.startLine,character:p.startCharacter},end:{line:p.endLine,character:p.endCharacter}};
          const result=await send('textDocument/codeAction',{textDocument,range,context:{diagnostics:p.diagnostics}});
          return {ok:true,actions:(result||[]).map(a=>({title:a.title,kind:a.kind,
            files:Object.entries(a.edit.changes).map(([uri,edits])=>({path:rel(uri),edits}))}))};
        }
        case 'wb_lsp_close': send('textDocument/didClose',{textDocument},true); return {ok:true};
        default:return {ok:true};
      }
    });
    await loadEditor(page,()=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.zan={invoke:window.bridge,on(name,handler){if(name==='lsp_diagnostics')window.notify=handler;}};
    });
    const rows = page.locator('#problemRows .problem-item');
    const waitRows = n => page.waitForFunction(n=>document.querySelectorAll('#problemRows .problem-item').length===n &&
      !document.getElementById('problemSummary').textContent.includes('正在检查'),n);
    const read = () => page.evaluate(()=>ZanEditor.getActiveFile().content);
    const cursor = () => page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];return [ZanEditor.getActiveFile().path,ed.getPosition().lineNumber,ed.getPosition().column];
    });
    await waitRows(3);
    const first=snapshots.get('src/App.zan');
    assert.equal(first.diagnostics.length,3);
    assert.match(await rows.nth(0).innerText(),/将 Totla 改为 Total/);
    assert.match(await rows.nth(1).innerText(),/将 amout 改为 amount/);
    assert.match(await rows.nth(2).innerText(),/将局部变量 bad 的类型改为 string/);
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Control+Shift+m');
    await page.keyboard.press('F8');
    assert.deepEqual(await cursor(),['src/App.zan',4,22]);
    const notes=page.locator('.monaco-editor .view-lines .zan-inline-diagnostic');
    await notes.first().waitFor();
    if(process.env.SHOT_DIR) {
      await page.locator('#editorProblemsList').screenshot({path:process.env.SHOT_DIR+'/zan-diagnostics.png'});
      const rect=await page.locator('.monaco-editor .view-lines').first().boundingBox();
      await page.screenshot({path:process.env.SHOT_DIR+'/zan-inline.png',clip:{x:rect.x-53,y:rect.y,width:705,height:204}});
    }
    await page.locator('#problemInline').uncheck();
    await notes.first().waitFor({state:'hidden'});
    await page.locator('#problemInline').check();
    await notes.first().waitFor();
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Control+.');
    await page.locator('.action-widget').getByText('将 Totla 改为 Total',{exact:true}).waitFor();
    await page.keyboard.press('Enter');
    assert.equal(await read(),files['src/App.zan'].replace('Totla(count)','Total(count)'));
    await page.evaluate(e=>window.notify(e),first);
    assert.equal(await rows.count(),0);
    await waitRows(2);
    await page.evaluate(e=>window.notify(e),first);
    assert.equal(await rows.count(),2);
    await page.keyboard.press('Control+z');
    await waitRows(3);
    await rows.nth(0).locator('.problem-fix').click();
    await waitRows(2);
    await rows.nth(0).locator('.problem-fix').click();
    await waitRows(1);
    await page.evaluate(()=>ZanEditor.openFile('src/Bill.zan',2,1));
    await waitRows(2);
    await page.keyboard.press('Shift+F8');
    assert.deepEqual((await cursor()).slice(0,2),['src/App.zan',6]);
    await page.keyboard.press('F8');
    assert.deepEqual((await cursor()).slice(0,2),['src/Bill.zan',3]);
    await page.locator('#problemCurrentOnly').check();
    assert.equal(await rows.count(),1);
    await page.locator('#problemCurrentOnly').uncheck();
    await rows.nth(0).locator('.problem-fix').click();
    await waitRows(1);
    assert.match(await read(),/string bad = "text";/);
    await rows.nth(0).locator('.problem-fix').click();
    await waitRows(0);
    assert.match(await read(),/return units \+ 2;/);
    assert.equal(await page.evaluate(()=>monaco.editor.getModelMarkers({owner:'zan-lsp'}).length),0);
    // Run the corrected buffers in a separate directory without saving over the project.
    const verified=path.join(proof,'src');
    fs.mkdirSync(verified);
    for (const file of Object.keys(files)) {
      const text=await page.evaluate(file=>monaco.editor.getModels().find(m=>m.uri.path.endsWith('/'+file)).getValue(),file);
      fs.writeFileSync(path.join(verified,path.basename(file)),text);
      assert.equal(fs.readFileSync(path.join(root,file),'utf8'),files[file]);
    }
    fs.writeFileSync(path.join(verified,'Program.zan'),`class Program {
      static void Main() {
        App app = new App();
        Bill bill = new Bill();
        if (app.Sum(4) != 8 || bill.Price(3) != 5) { throw new System.Exception("unexpected result after fix"); }
      }
    }`);
    const sdk=path.resolve(process.env.ZAN_HOME || '../zan-lang');
    const ext=process.platform==='win32'?'.exe':'';
    const exe=path.join(proof,'fixed'+ext);
    const options={cwd:proof,windowsHide:true,encoding:'utf8',timeout:90000,env:{...process.env,ZAN_HOME:sdk}};
    const build=spawnSync(process.env.ZANC || path.join(sdk,'build','zanc'+ext),[verified,'--auto-stdlib','-o',exe],options);
    assert.equal(build.status,0,build.stdout+build.stderr);
    const app=spawnSync(exe,[],options);
    assert.equal(app.status,0,app.stdout+app.stderr);
    // Reorder same-version packets. Only the most recent publication counts.
    const current=snapshots.get('src/Bill.zan');
    const newer={...current,sequence:current.sequence+200,diagnostics:[
      {range:{start:{line:1,character:4},end:{line:1,character:10}},severity:2,message:'unused variable'},
      {range:{start:{line:2,character:8},end:{line:2,character:14}},severity:3,message:'information'}
    ]};
    await page.evaluate(([newer,current])=>{window.notify(newer);window.notify(current);},[newer,current]);
    assert.equal(await rows.count(),2);
    assert.equal(await page.locator('#editorStatusDiags').textContent(),'错误 0 · 警告 1');
    await page.locator('#problemErrorsOnly').check();
    assert.equal(await rows.count(),0);
    await page.locator('#problemErrorsOnly').uncheck();
    await page.evaluate(packet=>{ ZanEditor.closeTab('src/Bill.zan',true);window.notify(packet); },newer);
    assert.equal(await rows.count(),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    console.log('PASS live zan-lsp errors, verified typo and type fixes, Ctrl+., F8, filters, undo, stale notifications, no editor writes, corrected buffers compile and run');
  } catch(error) {
    if (page) console.error(await page.evaluate(()=>[document.getElementById('editorProblemsList')?.innerText,document.querySelector('.action-widget')?.innerText]),errors);
    throw error;
  } finally {
    if(browser) await browser.close();
    await server.stop();
    fs.rmSync(root,{recursive:true,force:true});
    fs.rmSync(proof,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
