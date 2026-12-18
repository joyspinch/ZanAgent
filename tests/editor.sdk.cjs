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
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  const packages=process.argv[3]==='packages', reads=new Set(), writes=[];
  await page.route('**/api/rpc',route=>{
    const {method,params}=route.request().postDataJSON();
    if (method==='wb_package_sources' && params.package) reads.add(params.package);
    if (method==='wb_lsp_save') writes.push(method);
    if (method?.startsWith('wb_lsp_')) return route.fulfill({json:{ok:false,warmed:false,workspaceRoot:dir}});
    if (method==='wb_write_file' || method==='wb_save_file' ||
        (method==='wb_read_file' && /stdlib|packages|zan-builtin:/i.test(params.path))) writes.push(method);
    return route.continue();
  });
  const root=process.env.ZAN_HOME+'/stdlib';
  const path=root+'/System/IO/File.zan';
  const sdk=fs.readFileSync(path,'utf8');
  const expected=sdk.split(/\r?\n/).findIndex(l=>l.includes('public static byte[] ReadBytes('))+1;
  const original=fs.readFileSync(dir+'/src/App.zan','utf8');
  const shot=async name=>{if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+(packages?'/zan-package36-':'/zan-sdk28-')+name+'.png'})};
  try {
    // The desktop logs its URL before listening. Probe outside Chromium's
    // document so a connection-refused error page cannot reload over the test.
    const deadline=Date.now()+20000;
    for (;;) {
      try {
        const response=await page.request.get(url,{timeout:2500});
        assert.equal(response.status(),200);
        break;
      } catch (error) {
        if (Date.now()>=deadline || !/ECONNREFUSED|ECONNRESET|socket hang up/.test(error.message)) throw error;
        await wait(250);
      }
    }
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    await page.waitForFunction(()=>document.querySelector('#editorStatusSdk')?.dataset.files);
    const status=page.locator('#editorStatusSdk');
    console.log(await status.getAttribute('title'));
    assert.equal(Number(await status.getAttribute('data-files')),fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.zan')).length);
    if (packages) {
      await require('./editor.packages.cjs')(page,reads,shot);
      await require('./editor.theme.cjs')(page,dir,shot);
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
      assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),original);
      return;
    }
    const source=`using System.IO;
using System.Collections.Generic;

class App {
    public static void Main() {
        string path = "data.bin";
        byte[] bytes = File.ReadBytes(
            path, 0, 128);
        HashSet<string> names = new HashSet<string>();
        names.Add(path);
    }
}`;
    // Exercise the keyboard path too, including snippet insertion and automatic hints.
    await page.evaluate(code=>{
      window.ed=monaco.editor.getEditors()[0];
      ed.setValue(code.replace('ReadBytes(\n            path, 0, 128)','ReadBy'));
      ed.setPosition({lineNumber:7,column:ed.getModel().getLineContent(7).indexOf(';')+1});ed.focus();
    },source);
    await page.keyboard.press('Control+Space');
    await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('ReadBytes'));
    await wait(250);await shot('completion');
    await page.keyboard.press('Tab');
    await page.waitForFunction(()=>ed.getModel().getLineContent(7).includes('File.ReadBytes();'));
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'int count'}).first().waitFor();
    await wait(200);await shot('signature');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const result=await page.evaluate(code=>{
      ed.setValue(code);
      const model=ed.getModel(), pos=(line,n)=>new monaco.Position(line,model.getLineContent(line).indexOf(n)+1);
      ed.setPosition(pos(7,'ReadBytes')); ed.focus();
      const info=ZanIntelliSense;
      const items=info.provideCompletions(monaco,model,ed.getPosition(),[]).suggestions;
      return {read:items.find(i=>i.label==='ReadBytes')?.detail, hidden:items.some(i=>i.label==='fopen'),
        hover:info.provideHover(monaco,model,ed.getPosition()).contents.map(c=>c.value),
        sig:info.provideSignatureHelp(monaco,model,pos(8,'128')).value.activeParameter,
        add:info.provideHover(monaco,model,pos(10,'Add')).contents[0].value};
    },source);
    console.log(result);
    assert.equal(result.read,'匹配赋值 bytes · byte[] File.ReadBytes(string path, int offset, int count)');
    assert.doesNotMatch(result.hover[1],/paramref/);
    assert.equal(result.hidden,false);assert.equal(result.sig,2);assert.match(result.add,/HashSet<string>.Add\(string/);
    await page.keyboard.press('Alt+F12');
    const peek=page.locator('.peekview-widget:visible');await peek.waitFor();
    await page.waitForFunction(line=>monaco.editor.getEditors().some(e=>e!==ed && e.getPosition()?.lineNumber===line),expected);
    await wait(350);await shot('peek');await page.keyboard.press('Escape');await peek.waitFor({state:'hidden'});
    await page.evaluate(()=>ed.focus());await page.keyboard.press('F12');
    const dialog=page.locator('#sdkPreview');await dialog.waitFor();
    assert.equal(await page.locator('#sdkTitle').innerText(),'File.zan');
    assert.match(await page.locator('#sdkLocation').innerText(),new RegExp('第 '+expected+' 行'));
    await wait(350);await shot('source');
    assert.deepEqual(await page.evaluate(()=>{
      const viewer=monaco.editor.getEditors().find(e=>document.querySelector('#sdkSource').contains(e.getDomNode()));
      return [viewer.getOption(monaco.editor.EditorOption.readOnly),viewer.getModel().getValueInRange(viewer.getSelection())];
    }),[true,'ReadBytes']);
    // Reopen within one browser task. HTML dispatches the previous close event
    // later, after the new read-only editor is already visible.
    const reopened=await page.evaluate(async()=>{
      const dialog=document.querySelector('#sdkPreview');
      const closed=new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
      const file=ZanIntelliSense.sdkFile('zan-builtin:/Int32.zan');
      const lines=file.source.split('\n'),index=lines.findIndex(l=>l.includes(' Parse('));
      dialog.close();
      await ZanEditor.openFile(file.path,index+1,lines[index].indexOf('Parse')+1);
      await closed;
      const viewers=monaco.editor.getEditors().filter(e=>document.querySelector('#sdkSource').contains(e.getDomNode()));
      const viewer=viewers[0];
      return [dialog.open,viewers.length,viewer?.hasTextFocus(),viewer?.getModel().getValueInRange(viewer.getSelection())];
    });
    assert.deepEqual(reopened,[true,1,true,'Parse']);
    console.log('PASS rapid close/reopen preserves the new SDK viewer, selection and focus');
    await page.keyboard.press('Control+s');await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[ed.hasTextFocus(),ed.getPosition().lineNumber,ed.getValue().replaceAll('\r',''),
      ZanEditor.getActiveFile().path,ZanRelations.projectCalls().paths.some(p=>p.includes('/stdlib/'))]),[true,7,source,'src/App.zan',false]);
    const probe=`using System;
using System.Platform;
class ReadValues {
    void Run(string path) {
        int number = int.Parse("12");
        string text = number.ToString();
        int second = Convert.ToInt32(text);
        Console.WriteLine(second);
        Pal.FileSystem.IsReparsePoint(path);
    }
}`;
    await page.evaluate(s=>ed.setValue(s),probe);
    for(const [line,name,file,signature] of [[5,'Parse','Int32.zan','Parse(string s)'],[6,'ToString','Int32.zan','ToString()'],
      [7,'ToInt32','Convert.zan','ToInt32(string s)'],[8,'WriteLine','Console.zan','WriteLine(int value)'],
      [9,'IsReparsePoint','IPlatformFileSystem.zan','IsReparsePoint(string path)']]) {
      await page.evaluate(([line,name])=>{ed.setPosition({lineNumber:line,column:ed.getModel().getLineContent(line).indexOf(name)+2});ed.focus()},[line,name]);
      await page.keyboard.press('F12');await dialog.waitFor();
      assert.equal(await page.locator('#sdkTitle').innerText(),line===9?file:file.replace('.zan',' · 公开签名'));
      await page.waitForFunction(name=>monaco.editor.getEditors().some(e=>
        document.querySelector('#sdkSource').contains(e.getDomNode()) && e.getModel()?.getValueInRange(e.getSelection())===name),name);
      const target=await page.evaluate(()=>{
        const viewer=monaco.editor.getEditors().find(e=>document.querySelector('#sdkSource').contains(e.getDomNode()));
        return viewer.getModel().getLineContent(viewer.getPosition().lineNumber);
      });
      assert.ok(target.includes(signature),target);
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    }
    console.log('PASS primitive aliases, instance values, SDK + compiler Convert, Console overload and static property F12');
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
    assert.equal(fs.readFileSync(path,'utf8'),sdk);assert.equal(fs.readFileSync(dir+'/src/App.zan','utf8'),original);
    console.log('PASS offline SDK sources, completions, generics, Alt+F12, F12, read-only navigation and dirty buffer preservation');
  } catch(e) {
    console.error(e,errors);
    console.error(await page.locator('#editorStatusSdk,#editorStatusPackages').evaluateAll(nodes=>nodes.map(n=>n.outerHTML)).catch(()=>[]));
    await shot('fail');throw e;
  } finally {await browser.close()}
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});

