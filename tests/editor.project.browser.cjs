// Simulate a slow compiler and reordered results. The native counterpart is editor.project.ps1.
const { loadEditor } = require('./editor.browser.cjs');
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1480,height:910}});
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const root = process.cwd().replaceAll('\\','/');
    const files={'src/App.zan':'class App { static void Main() {} }','src/Order.zan':'class Order { int Total() { return bad; } }'};
    const issue = {format:'zan-diagnostic-v1',file:'src/Order.zan',line:1,col:36,code:'S0101',message:"undeclared identifier 'bad'",severity:'error'};
    const sdk = {...issue,file:'D:/ExternalSdk/Gui.zan',severity:'warning',message:'<b>literal warning</b>'};
    const output = [issue,sdk].map(d=>JSON.stringify(d)).join('\n');
    await loadEditor(page,({files,root,output})=>{
      window.started=0;
      window.zan={on(){},async invoke(method,p){
        switch(method){
          case 'wb_lsp_start':return {workspaceRoot:root,warmed:false};
          case 'wb_list_files':return {ok:true,files:Object.keys(files).map(path=>({path,isZan:true}))};
          case 'wb_read_file':return {ok:true,content:files[p.path],mtime:1};
          case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
          case 'wb_project_diagnostics':
            if(!p.ticket) return {pending:true,ticket:++window.started};
            if(p.ticket===1) return new Promise(resolve=>window.late=()=>resolve({ok:true,root,exitCode:0,output:''}));
            return {ok:true,root,exitCode:1,output};
          default:return {ok:true};
        }
      }};
    },{files,root,output});
    await page.waitForFunction(()=>!!window.late);
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Control+Shift+m');
    const project=page.locator('#problemProject'), extra=page.locator('#problemExtra');
    await project.uncheck();
    await project.check();
    const rows=page.locator('#problemRows .problem-item');
    await rows.first().waitFor();
    await page.evaluate(()=>window.late());
    assert.equal(await rows.count(),1);
    assert.match(await extra.innerText(),/工程外 1 条/);
    await extra.locator('summary').click();
    await extra.getByText('<b>literal warning</b>',{exact:false}).waitFor();
    assert.equal(await extra.locator('b,button,a').count(),0);
    assert.match(await extra.innerText(),/ExternalSdk\/Gui.zan:1:36/);
    await page.locator('#problemErrorsOnly').check();
    assert.ok(await extra.isHidden());
    await page.locator('#problemErrorsOnly').uncheck();
    await page.locator('#problemCurrentOnly').check();
    assert.ok(await extra.isHidden());
    assert.equal(await rows.count(),0);
    await page.locator('#problemCurrentOnly').uncheck();
    // Optional local replay of a JSONL check of this workspace.
    if(process.env.ZAN_CHECK_REPLAY){
      const output=fs.readFileSync(process.env.ZAN_CHECK_REPLAY,'utf8');
      const original=output.split(/\r?\n/).filter(l=>l.startsWith('{')).map(l=>JSON.parse(l));
      const projectPaths=[...new Set(original.filter(d=>d.file?.startsWith(root+'/')).map(d=>d.file.slice(root.length+1)))];
      const texts=Object.fromEntries(projectPaths.map(p=>[p,fs.readFileSync(p,'utf8')]));
      await page.evaluate(({texts,output,root})=>{
        const original=zan.invoke;
        zan.invoke=async (method,p)=>{
          if(method==='wb_project_diagnostics')return {ok:true,root,exitCode:0,output};
          if(method==='wb_list_files')return {ok:true,files:Object.keys(texts).map(path=>({path,isZan:true}))};
          if(method==='wb_read_file')return {ok:true,content:texts[p.path],mtime:1};
          return original(method,p);
        };
      },{texts,output,root});
      await page.locator('#problemRecheck').click();
      await page.waitForFunction(()=>document.getElementById('problemProjectState').textContent==='工程已检查');
      const other=extra.locator('.problem-extra-list > div');
      assert.equal(await rows.count()+await other.count(),original.length);
      console.log(`Real workspace replay: ${await rows.count()} navigable, ${await other.count()} external`);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS project diagnostics without LSP, delayed responses, external read-only diagnostics and filtering');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1});
