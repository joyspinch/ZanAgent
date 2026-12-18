// Optional integration check. Requires playwright-core and a local Chromium browser.
// Run from the project root with node tests/editor.browser.cjs.
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const files = {
  'src/App.zan': `class App {
    public static void Main() {
        Order item = new Order();
        int sum = item.Total(3);
        int more = item.Next()
    }
}`,
  'src/Ledger.zan': 'class Ledger {}',
  'src/PriceBook.zan': `class PriceBook {\n    private int _price;\n}`,
  'src/Product.zan': `class Product {
    private readonly int _id;
    private string _name;
    public int Stock = 5;
    public bool Archived;
}`,
  'src/Lookup.zan': `class Lookup {
    public Invoice Find(string name) { return new Invoice(); }
    public Order Find(int id) { return new Order(); }
}`,
  'src/Store.zan': `interface IStore<T> { T Read(int id); void Save(T value); }
interface ICache : IStore<string> { void Clear(); }
abstract class CacheBase { public abstract int Count(); }`,
  'src/Cache.zan': `class Cache : CacheBase, ICache {
    public string Read(int id) { return "existing"; }
}`,
  'src/ITotal.zan': `interface ITotal {
    int Total(int price);
}`,
  'src/Order.zan': `class Order : ITotal {
    public int Count;
    public int Total(int price) { return Count * price; }
    public Order Next() { return this; }
}`,
  'src/Invoice.zan': `class Invoice {
    public int Total(int tax) { return tax; }
}`
};
for (let i = 0; i < 140; i++) files[`src/File${i}.zan`] = `class Example${i} {\n    public int Amount;\n}`;

// Run the actual shipped editor with a deterministic, delayed bridge. No server or AI calls.
async function loadEditor(page, bridge, options) {
  const url = 'http://localhost:51889/';
  await page.route('**/*', route => {
    const request = route.request().url();
    if (!request.startsWith(url)) return route.abort();
    const f = new URL(request).pathname.slice(1);
    if (f === 'index.html') {
      const html = fs.readFileSync('web/index.html', 'utf8')
        .replace(/<script src="(zan-bridge|app|designer)\.js"><\/script>/g, '');
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    if (!fs.existsSync('web/' + f)) return route.fulfill({ status: 404 });
    return route.fulfill({ path: 'web/' + f });
  });
  await page.addInitScript(bridge, options);
  await page.goto(url + 'index.html');
  await page.waitForFunction(() => window.monaco?.editor?.getEditors()[0]?.getModel()?.uri.path.endsWith('App.zan'));
}

async function setup(page, warmed = true) {
  await loadEditor(page, ({ files, warmed }) => {
    window.calls = [];
    window.updateDiskFile = (path, content) => { files[path] = content; };
    window.zan = {
      on() {},
      async invoke(method, params) {
        calls.push({ method, params });
        switch (method) {
          case 'wb_lsp_start': return { workspaceRoot: 'D:/Shop', warmed, incrementalSync: true, running: warmed };
          case 'wb_list_files': return { ok: true, files: Object.keys(files).map(path => ({ path, isZan: true })) };
          case 'wb_read_file': return { ok: true, path: params.path, content: files[params.path], mtime: 1 };
          case 'wb_stat_file': return { ok: true, exists: true, mtime: 1 };
          case 'wb_lsp_open': return { ok: true, version: 1 };
          case 'wb_publish_config_get': return {ok:true,targets:[{id:'windows-x64',label:'Windows x64',selected:true}]};
          case 'wb_lsp_change': return { ok: true, version: params.baseVersion + 1 };
          case 'wb_lsp_code_actions':
            if (params.path === 'src/Cache.zan') {
              await new Promise(resolve => { window.releaseActions = resolve; });
            }
            return { ok: true, actions: [] };
          case 'wb_lsp_complete':
            await new Promise(resolve => { window.releaseCompletion = resolve; });
            const edit=(line,start)=>({range:{start:{line,character:start},end:{line,character:params.character}},newText:'Wrong'});
            return {ok:true,items:[{label:'RemoteOnly',kind:2},{label:'Find',kind:2,detail:'Invoice Find(string name)'},
              {label:'BadReceiver',kind:2,textEdit:edit(params.line,0)},
              {label:'BadLine',kind:2,textEdit:edit(params.line-1,params.character)}]};
          default: return { ok: true };
        }
      }
    };
  }, { files, warmed });
  await page.waitForFunction(() => ZanIntelliSense.searchSymbols('Example139').length > 0);
}

// Reproduce the three-color `new` in debug-tree. The old response for line 14
// lands on line 15, so Units overlaps n, a gap covers e, and = overlaps w.
async function checkShiftedKeyword(browser) {
  const page = await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(6000);
  const source = fs.readFileSync('tests/fixtures/debug-tree.zan.txt','utf8');
  await loadEditor(page, source => {
    localStorage.setItem('zan.editing.v1',JSON.stringify({lenses:false}));
    const tokenTypes='class struct interface enum typeParameter parameter variable property method keyword string number comment operator'.split(' ');
    window.zan={on(){},async invoke(method,params){
      switch(method){
        case 'wb_lsp_start': return {workspaceRoot:'D:/Shop',warmed:true,running:true};
        case 'wb_list_files': return {ok:true,files:[{path:'src/App.zan',isZan:true}]};
        case 'wb_read_file': return {ok:true,path:params.path,content:source,mtime:1};
        case 'wb_stat_file': return {ok:true,exists:true,mtime:1};
        case 'wb_lsp_open': window.writes=[]; return {ok:true,version:1};
        case 'wb_lsp_change': window.writes.push(params);return {ok:true,version:1+window.writes.length};
        case 'wb_lsp_semantic_tokens':
          if(params.documentVersion===1) return {ok:false,staleDocument:true};
          window.shiftedResponse=params.documentVersion;
          // Keep one valid method span so the test waits for semantic paint.
          return {ok:true,tokenTypes,data:[9,23,4,8,5, 5,8,5,6,0, 0,6,4,6,0, 0,5,5,6,0, 0,6,1,13,0, 0,2,1,11,0]};
        default: return {ok:true};
      }
    }};
  },source);
  await page.waitForFunction(()=>{
    const spans=[...document.querySelectorAll('.view-line span[class]')];
    const color=word=>{const el=spans.find(s=>s.textContent===word);return el&&getComputedStyle(el).color};
    return window.shiftedResponse && color('Main') && color('Main')!==color('Receipt');
  });
  assert.deepEqual(await page.evaluate(()=>[shiftedResponse,writes.length,writes[0].content]),[2,1,source]);
  const readKeyword=()=>page.evaluate(()=>{
    const row=[...document.querySelectorAll('.view-line')].find(el=>el.textContent.replaceAll('\u00a0',' ').includes('new int[3]'));
    const spans=[...row.querySelectorAll('span[class]')];
    const paint=spans.flatMap(el=>Array(el.textContent.length).fill(getComputedStyle(el).color));
    const start=row.textContent.indexOf('new');
    return {letters:paint.slice(start,start+3),keyword:paint[row.textContent.indexOf('int')]};
  });
  const verify=async()=>{
    const result=await readKeyword();
    assert.deepEqual(result.letters,Array(3).fill(result.keyword),'a shifted LSP span split the keyword new');
  };
  await verify();
  // Observe the first paint after the edit as well as the settled semantic result.
  await page.evaluate(()=>{
    const ed=monaco.editor.getEditors()[0];ed.focus();ed.pushUndoStop();
    ed.executeEdits('test',[{range:new monaco.Range(15,1,15,1),text:'// 新增一行 😀\n'}]);
    ed.pushUndoStop();ed.render(true);
  });
  await verify();
  await page.waitForFunction(()=>window.writes.length>=2);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(()=>!monaco.editor.getEditors()[0].getValue().includes('新增一行') && window.writes.length>=3);
  await verify();
  await page.close();
  console.log('PASS n, e and w keep the keyword color with previous-line semantic spans');
}

async function checkDelayedOutput(browser) {
  const page=await browser.newPage();
  await setup(page,false);
  await page.evaluate(async()=>{
    const original=zan.invoke.bind(zan);
    window.polls={status:0,logs:0};
    let ready=false;
    const done=new Promise(resolve=>{window.finishRun=()=>{ready=true;resolve()}});
    zan.invoke=async(method,params)=>{
      if(method==='wb_run_start')return {running:true,mode:'run'};
      if(method==='wb_run_status')return {running:false,mode:'run'};
      if(method==='wb_dap_status'){
        polls.status++;await done;return {running:false,paused:false};
      }
      if(method==='wb_run_logs'){
        polls.logs++;
        return ready?{seq:1,lines:['observed amount=48']}:{seq:0,lines:[]};
      }
      return original(method,params);
    };
    await ZanEditor.runEntryFile('src/App.zan');
  });
  await page.waitForFunction(()=>polls.status>0);
  await page.waitForTimeout(950); // Hold the first reply for more than two polling periods.
  await page.evaluate(()=>finishRun());
  await page.waitForTimeout(650);
  const observed=await page.evaluate(()=>({...polls,output:document.querySelector('#editorRunOutput').textContent}));
  assert.deepEqual(observed,{status:1,logs:1,output:'observed amount=48'});
  await page.close();
  console.log('PASS single outstanding status poll and final log after delayed exit');
}

async function checkSaveRaces(browser) {
  const page=await browser.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(7000);
  await loadEditor(page,()=>{
    localStorage.setItem('zan.projectDiagnostics','off');
    window.appPath='src/App.zan';
    window.otherPath='src/Other.zan';
    window.disk={[appPath]:'class App {}',[otherPath]:'class Other {}'};
    window.saves=[];window.notices=[];window.starts=[];
    window.showToast=text=>notices.push(text);
    window.confirm=()=>{throw Error('Unexpected overwrite confirmation')};
    window.zan={on(){},async invoke(method,p){
      const path=p?.path;
      switch(method){
        case 'wb_lsp_start':return {workspaceRoot:'D:/Shop',warmed:false};
        case 'wb_list_files':return {ok:true,files:Object.keys(disk).map(path=>({path,isZan:true}))};
        case 'wb_stat_file':return {ok:true,exists:path in disk,mtime:1};
        case 'wb_read_file':{
          if(window.unreadable) return null;
          if(window.badRead===path) return {ok:true,path:otherPath,content:'wrong',digest:'sha:wrong'};
          if(!(path in disk)) return {ok:false};
          const response={ok:true,path,content:disk[path],mtime:1,digest:'sha:'+disk[path]};
          if(window.delayRead===path && p.withDigest){
            window.delayRead=null;
            await new Promise(resolve=>window.releaseRead=resolve);
          }
          return response;
        }
        case 'wb_lsp_save':{
          saves.push(p);
          const mode=window.saveMode;window.saveMode='';
          if(mode==='delay') await new Promise(resolve=>window.releaseSave=resolve);
          if(mode==='lost-before') throw Error('request dropped');
          if(mode==='malformed') return 'invalid response';
          const missing=!(path in disk), diskDigest=missing?'missing':'sha:'+disk[path];
          if(p.expectedRoot!=='D:/Shop' || p.expectedDigest!==diskDigest) return {ok:false,conflict:true,missing,diskDigest};
          disk[path]=p.content;
          if(mode==='lost-after') throw Error('response dropped');
          return {ok:true,path,mtime:1,digest:'sha:'+disk[path]};
        }
        case 'wb_run_start':case 'wb_solution_start':case 'wb_dap_start':case 'wb_publish_start':
          starts.push(disk[appPath]);return {ok:false,error:'fixture'};
        default:return {ok:true};
      }
    }};
  });
  const state=()=>page.evaluate(()=>[ZanEditor.hasDirtyFiles(),ZanEditor.isFileDirty(appPath),
    ZanEditor.isFileDirty('src',true),ZanEditor.hasPendingEdits()]);
  await page.evaluate(()=>{
    window.ed=monaco.editor.getEditors()[0];
    window.original=ed.getValue();
    ed.focus();ed.pushUndoStop();
    ed.executeEdits('test',[{range:new monaco.Range(1,1,1,1),text:'/* first */ '}]);ed.pushUndoStop();
    window.saveMode='delay';
    window.first=ZanEditor.saveActiveFile();
    ed.trigger('keyboard','undo');
  });
  await page.waitForFunction(()=>window.releaseSave && ed.getValue()===original);
  assert.deepEqual(await state(),[true,true,true,true],'undo must not clear the in-flight write guard');
  await page.evaluate(()=>{
    window.run=ZanEditor.runEntryFile(appPath);
    window.latest=original+' // new draft';
    ed.setValue(latest);
  });
  assert.deepEqual(await page.evaluate(()=>starts),[]);
  await page.evaluate(async()=>{releaseSave();await Promise.all([first,run])});
  assert.deepEqual(await page.evaluate(()=>[ed.getValue(),disk[appPath],starts,saves.length,ed.hasTextFocus()]),
    ['class App {} // new draft','/* first */ class App {}',[],1,true]);
  assert.equal(await page.evaluate(()=>ZanEditor.saveActiveFile()),true);
  assert.deepEqual(await state(),[false,false,false,false]);
  console.log('PASS undo during save guards file operations and build, preserves subsequent typing and focus');

  await page.evaluate(async()=>{
    ed.setValue('class A1 {}');
    await ZanEditor.openFile(otherPath);
    ed.setValue('class B1 {}');
    window.releaseSave=null;window.saveMode='delay';notices.length=0;
    window.batch=ZanEditor.saveAllFiles();
  });
  await page.waitForFunction(()=>window.releaseSave);
  assert.equal(await page.evaluate(async()=>{
    ed.setValue('class B2 {}');releaseSave();return batch;
  }),false);
  assert.deepEqual(await page.evaluate(()=>[disk[appPath],disk[otherPath],ed.getValue(),saves.length]),
    ['class A1 {}','class Other {}','class B2 {}',3]);
  assert.match(await page.innerText('#editorRunOutput'),/Other.zan.*变化/);
  assert.match(await page.evaluate(()=>notices.at(-1)),/1 个未保存/);
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),true);
  await page.evaluate(async()=>{
    ed.setValue('class B3 {}');
    window.releaseSave=null;window.saveMode='delay';window.batch=ZanEditor.saveAllFiles();
    await ZanEditor.openFile(appPath);ed.setValue('class A2 {}');
  });
  await page.waitForFunction(()=>window.releaseSave);
  assert.equal(await page.evaluate(async()=>{releaseSave();return batch}),false);
  assert.match(await page.evaluate(()=>notices.at(-1)),/1 个未保存/);
  assert.deepEqual(await page.evaluate(()=>[disk[appPath],disk[otherPath],ed.getValue()]),['class A1 {}','class B3 {}','class A2 {}']);
  console.log('PASS save-all skips later edits in queued tabs and reports newly dirty tabs');

  assert.equal(await page.evaluate(()=>{window.saveMode='lost-after';return ZanEditor.saveActiveFile()}),true);
  assert.deepEqual(await page.evaluate(()=>[disk[appPath],saves.length,ZanEditor.hasDirtyFiles()]),['class A2 {}',6,false]);
  assert.equal(await page.evaluate(()=>{ed.setValue('class A3 {}');window.saveMode='malformed';return ZanEditor.saveActiveFile()}),false);
  assert.equal(await page.evaluate(()=>{window.saveMode='lost-before';return ZanEditor.saveActiveFile()}),false);
  assert.deepEqual(await page.evaluate(()=>[disk[appPath],saves.length,ZanEditor.hasDirtyFiles()]),['class A2 {}',8,true]);
  assert.equal(await page.evaluate(()=>{window.unreadable=true;window.saveMode='lost-after';return ZanEditor.saveActiveFile()}),false);
  await page.evaluate(()=>{ed.setValue('class A2 {}');window.unreadable=false});
  assert.deepEqual(await state(),[true,true,true,true]);
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),false);
  assert.equal(await page.evaluate(()=>disk[appPath]),'class A3 {}');
  assert.equal(await page.evaluate(()=>{ed.setValue('class A3 {}');return ZanEditor.saveActiveFile()}),true);
  assert.deepEqual(await state(),[false,false,false,false]);
  console.log('PASS lost write acknowledgements, malformed reply, unreadable disk, retry without overwriting newer text');

  await page.evaluate(()=>{
    disk[appPath]='class Stale {}';window.delayRead=appPath;
    window.oldRead=ZanEditor.checkExternalChanges([appPath]);
  });
  await page.waitForFunction(()=>window.releaseRead);
  assert.deepEqual(await page.evaluate(async()=>{
    disk[appPath]='class Current {}';await ZanEditor.checkExternalChanges([appPath]);
    releaseRead();await oldRead;
    window.badRead=appPath;await ZanEditor.checkExternalChanges([appPath]);window.badRead=null;
    const latest=ed.getValue();
    ed.setValue('class Draft {}');await ZanEditor.checkExternalChanges([appPath]);
    ed.setValue(latest);
    return [latest,ZanEditor.isFileUnsettled(appPath)];
  }),['class Current {}',false]);
  assert.equal(await page.evaluate(async()=>{
    window.badRead='src/Unrelated.zan';
    return ZanEditor.openFile(badRead);
  }),false);
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'src/App.zan');
  console.log('PASS same timestamp, out-of-order and wrong-path reads preserve the latest file');

  assert.equal(await page.evaluate(async()=>{
    await ZanEditor.openFile(otherPath);ed.setValue('class LocalDraft {}');
    disk[otherPath]='class Other {\n    public int NewMethod() { return 7; }\n}';
    await ZanEditor.checkExternalChanges([otherPath]);
    ZanEditor.closeTab(otherPath);
    return ed.getValue();
  }),'class LocalDraft {}');
  await page.click('#tabCloseDiscard');
  await page.waitForFunction(()=>ZanRelations.sourceOf(otherPath)===disk[otherPath] &&
    ZanIntelliSense.searchSymbols('Other.NewMethod').some(s=>s.line===2));
  await page.evaluate(()=>{
    ed.setValue('class App {\n    public int Run(Other item) {\n        return item.NewMethod();\n    }\n}');
    ed.setPosition({lineNumber:3,column:23});ed.focus();
  });
  await page.keyboard.press('F12');
  await page.waitForFunction(()=>ZanEditor.getActivePath()===otherPath && ed.getPosition().lineNumber===2);
  assert.equal(await page.evaluate(()=>ed.getPosition().column),16);
  console.log('PASS discarding a conflict restores external symbols and F12 opens the actual declaration');

  assert.deepEqual(await page.evaluate(async()=>{
    ed.setValue('class NewDraft {}');delete disk[otherPath];
    ZanEditor.onFileDeleted(otherPath);
    const result=[ZanEditor.getActivePath(),ed.getValue(),ZanEditor.isFileDirty(otherPath)];
    window.confirm=msg=>msg.includes('重新创建');
    return [...result,await ZanEditor.saveActiveFile(),disk[otherPath]];
  }),['src/Other.zan','class NewDraft {}',true,true,'class NewDraft {}']);
  console.log('PASS late delete completion keeps the new buffer until explicit recreation');

  await page.evaluate(()=>{
    ed.setValue('class Queued {}');window.releaseSave=null;window.saveMode='delay';
    window.batch=ZanEditor.saveAllFiles();
  });
  await page.waitForFunction(()=>window.releaseSave);
  assert.deepEqual(await page.evaluate(async()=>{
    ed.setValue(disk[otherPath]);releaseSave();
    return [await batch,ZanEditor.hasDirtyFiles(),disk[otherPath],notices.at(-1)];
  }),[false,false,'class NewDraft {}','已保存 1 个文件，1 个已跳过，请查看输出']);
  console.log('PASS undo to clean during save-all is skipped and counted separately');
  assert.deepEqual(errors,[]);
  await page.close();
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await checkSaveRaces(browser);
    await checkDelayedOutput(browser);
    await checkShiftedKeyword(browser);
    const page = await browser.newPage({ viewport: { width: 1536, height: 960 } });
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); });
    page.setDefaultTimeout(8000);
    await setup(page);
    const at = async (file, line) => {
      await page.waitForFunction(([file, line]) => ZanEditor.getActiveFile().path === 'src/' + file + '.zan' &&
        monaco.editor.getEditors()[0].getPosition().lineNumber === line, [file, line]);
      // Allow Monaco's 50 ms word highlight task to finish before replacing its model.
      await page.waitForTimeout(100);
    };
    const search = async name => {
      await page.keyboard.press('Control+t');
      await page.locator('#quickOpenInput').fill(name);
      await page.keyboard.press('Enter');
    };
    const complete = async suffix => {
      await page.evaluate(suffix => {
        const ed = monaco.editor.getEditors()[0];
        ed.focus();
        ed.setPosition({ lineNumber: 5, column: ed.getModel().getLineMaxColumn(5) });
        ed.trigger('keyboard', 'type', { text: suffix });
      }, suffix);
      await page.waitForFunction(() => window.releaseCompletion && document.querySelector('.suggest-widget.visible')?.innerText.includes('Total'));
    };
    const release = () => page.evaluate(() => { window.releaseCompletion(); window.releaseCompletion = null; });
    await at('App', 1);
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 4, column: 26 }));
    await page.waitForTimeout(100);
    await search('Order.Total');
    await at('Order', 3);
    const panel = page.locator('#editorRelations');
    const lens = page.locator('.codelens-decoration a').filter({ hasText: '调用层次 · 重写或实现 1 项' });
    await lens.click();
    assert.match(await panel.locator('.rel-root').innerText(), /Order.Total\(int\)/);
    assert.match(await panel.locator('[data-relation=incoming]').innerText(), /App.Main/);
    assert.match(await panel.locator('[data-relation=bases]').innerText(), /ITotal.Total/);
    await panel.locator('[data-relation=incoming] .rel-expand').click();
    assert.match(await panel.locator('[data-relation=outgoing]').innerText(), /Order.Next/);
    await panel.locator('.rel-back').click();
    await panel.locator('[data-relation=incoming] .rel-name').click();
    await at('App', 4);
    await page.keyboard.press('Alt+Shift+h');
    assert.match(await panel.locator('.rel-root').innerText(), /Order.Total/);
    await panel.locator('[data-relation=bases] .rel-name').click();
    await at('ITotal', 2);
    await page.keyboard.press('Alt+Shift+h');
    await panel.locator('[data-relation=implementations] .rel-name').waitFor();
    await page.evaluate(() => monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Control+F12');
    await at('Order', 3);
    await page.keyboard.press('Alt+ArrowLeft');
    await at('ITotal', 2);
    await page.keyboard.press('Alt+ArrowLeft');
    await at('App', 4);
    await page.keyboard.press('Alt+ArrowRight');
    await at('ITotal', 2);
    await page.keyboard.press('Alt+ArrowLeft');
    await at('App', 4);
    await page.keyboard.press('F12');
    await at('Order', 3);
    await page.keyboard.press('Alt+ArrowLeft');
    await at('App', 4);
    await complete('.');
    await release();
    await page.waitForFunction(() => document.querySelector('.suggest-widget.visible')?.innerText.includes('RemoteOnly'));
    assert.doesNotMatch(await page.locator('.suggest-widget.visible').innerText(),/BadReceiver|BadLine/);
    assert.ok(await page.evaluate(()=>calls.filter(c=>c.method==='wb_lsp_complete').every(c=>c.params.documentVersion>0)));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    const changes = await page.evaluate(() => calls.filter(c => c.method === 'wb_lsp_change'));
    assert.equal(changes.length, 1);
    assert.equal(changes[0].params.content, '.');
    assert.equal(changes[0].params.baseVersion, 1);
    assert.ok(changes[0].params.range);
    await complete('Next().');
    await page.keyboard.press('Escape');
    await release();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.suggest-widget.visible').count(), 0);
    await complete('Next().');
    await search('Example139');
    await at('File139', 1);
    await release();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.suggest-widget.visible').count(), 0);
    await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.setSelection(new monaco.Range(1, 7, 1, 17));
      ed.trigger('keyboard', 'type', { text: 'UnsavedType' });
    });
    await page.keyboard.press('Control+t');
    await page.locator('#quickOpenInput').fill('UnsavedType');
    assert.match(await page.locator('#quickOpenList').innerText(), /UnsavedType/);
    await page.keyboard.press('Escape');
    await search('App.Main');
    await at('App', 2);
    await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.executeEdits('test', [{ range: new monaco.Range(4, 1, 4, 1), text: '        item.Total(5);\n' }]);
      ed.setPosition({ lineNumber: 4, column: 16 });
    });
    await page.keyboard.press('Alt+Shift+h');
    await panel.locator('[data-relation=incoming] .rel-name').nth(1).waitFor();
    await panel.locator('.rel-root').click();
    await at('Order', 3);
    await page.locator('.codelens-decoration a').filter({ hasText: '2 处引用' }).waitFor();
    await page.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan');
      const ed = monaco.editor.getEditors()[0];
      ed.setValue('class App {\n    void Run(Lookup lookup) {\n        lookup\n    }\n}');
      ed.setPosition({ lineNumber: 3, column: 15 });
      ed.trigger('keyboard', 'type', { text: '.' });
    });
    await page.waitForFunction(() => window.releaseCompletion && document.querySelector('.suggest-widget.visible')?.innerText.includes('Find'));
    await release();
    await page.waitForFunction(() => document.querySelector('.suggest-widget.visible')?.innerText.includes('RemoteOnly'));
    assert.doesNotMatch(await page.locator('.suggest-widget.visible').innerText(),/BadReceiver|BadLine/);
    assert.ok(await page.evaluate(()=>calls.filter(c=>c.method==='wb_lsp_complete').every(c=>c.params.documentVersion>0)));
    await page.keyboard.type('Fi');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.parameter-hints-widget.visible')?.innerText.includes('string name'));
    assert.deepEqual(await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      return [ed.getModel().getLineContent(3).trim(), ed.getPosition().column];
    }), ['lookup.Find()', 21]);
    await page.keyboard.type('7');
    await page.waitForFunction(() => document.querySelector('.parameter-hints-widget.visible')?.innerText.includes('int id'));
    await page.keyboard.press('Escape');
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 3, column: 18 }));
    await page.keyboard.press('F12');
    await at('Lookup', 3);
    // A busy server must not block the local implementation action.
    await page.waitForTimeout(360);
    await page.evaluate(() => ZanEditor.openFile('src/Cache.zan', 1, 9));
    await page.keyboard.press('Control+.');
    await page.waitForFunction(() => !!window.releaseActions);
    await page.getByText('实现接口和抽象方法（3 项）', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('void Save(string value)'));
    await page.evaluate(() => window.releaseActions());
    const offline = await browser.newPage({ viewport: { width: 1360, height: 870 } });
    offline.setDefaultTimeout(8000);
    offline.on('pageerror', e => errors.push(e.message));
    await setup(offline, false);
    await offline.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.focus();
      ed.setValue(`class App {
        void Buy(Order item) { item.Total(2); }
        void Sell(Invoice item) { item.Total(3); }
      }`);
      ed.setPosition({ lineNumber: 2, column: 38 });
    });
    await offline.keyboard.press('F12');
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/Order.zan');
    await offline.keyboard.press('Shift+F12');
    await offline.locator('#editorReferenceResults .search-hit-item').waitFor();
    assert.match(await offline.locator('#editorReferenceResults').innerText(), /本地调用 · App.Buy/);
    assert.doesNotMatch(await offline.locator('#editorReferenceResults').innerText(), /Sell/);
    await offline.locator('[data-dtab=relations]').click();
    await offline.locator('[data-relation=bases] .rel-name').click();
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/ITotal.zan');
    await offline.keyboard.press('Control+F12');
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/Order.zan');
    assert.equal(await offline.evaluate(() => calls.some(c => /^wb_lsp_(definition|references|open|change)/.test(c.method))), false);
    await offline.evaluate(async () => {
      await ZanEditor.openFile('src/Store.zan');
      const ed = monaco.editor.getEditors()[0];
      ed.setValue(ed.getValue().replace('void Clear();', 'void Reset();'));
      await ZanEditor.openFile('src/Cache.zan', 1, 9);
    });
    await offline.keyboard.press('Control+.');
    const quickFix = offline.getByText('实现接口和抽象方法（3 项）', { exact: true });
    await quickFix.waitFor();
    assert.ok(await quickFix.evaluate(el => el.scrollWidth <= el.clientWidth), 'quick fix label is clipped');
    await offline.keyboard.press('Enter');
    const cacheText = () => offline.evaluate(() => monaco.editor.getEditors()[0].getValue());
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('void Save(string value)'));
    const implemented = await cacheText();
    assert.match(implemented, /public override int Count\(\)/);
    assert.match(implemented, /public void Reset\(\)/);
    assert.equal(implemented.match(/string Read/g).length, 1);
    assert.ok(implemented.includes('return "existing";'));
    assert.ok(!implemented.includes('Clear()'));
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), files['src/Cache.zan']);
    await offline.keyboard.press('Control+y');
    assert.equal(await cacheText(), implemented);
    assert.equal(await offline.evaluate(() => calls.some(c => c.method === 'wb_write_file')), false);
    const saveColumn = files['src/Store.zan'].indexOf('Save') + 1;
    await offline.evaluate(col => ZanEditor.openFile('src/Store.zan', 1, col), saveColumn);
    await offline.keyboard.press('Control+F12');
    await offline.waitForFunction(() => {
      const ed = monaco.editor.getEditors()[0];
      return ZanEditor.getActiveFile().path === 'src/Cache.zan' &&
        ed.getModel().getLineContent(ed.getPosition().lineNumber).includes('void Save(string value)');
    });
    await offline.evaluate(async () => {
      await ZanEditor.openFile('src/Product.zan', 1, 8);
    });
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成构造函数（3 个字段）', { exact: true }).waitFor();
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('this.Archived = archived;'));
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), files['src/Product.zan']);
    await offline.evaluate(() => monaco.editor.getEditors()[0].setSelection(new monaco.Range(2, 1, 4, 1)));
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成构造函数（2 个字段）', { exact: true }).waitFor();
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('public Product(int id, string name)'));
    const product = await cacheText();
    assert.match(product, /public Product\(\) \{\}/);
    assert.doesNotMatch(product, /this\.(Archived|Stock)/);
    await offline.evaluate(() => monaco.editor.getEditors()[0].setSelection(new monaco.Range(2, 1, 4, 1)));
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成公开属性（2 项）', { exact: true }).waitFor();
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('set { this._name = value; }'));
    assert.doesNotMatch(await cacheText(), /set \{ this\._id/);
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), product);
    await offline.keyboard.press('Control+y');
    await offline.waitForFunction(() => ZanIntelliSense.searchSymbols('Product.Name').some(s => s.kind === 'property'));
    await offline.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan');
      const ed = monaco.editor.getEditors()[0];
      ed.setValue('class App {\n    void Test() {\n        var p = new Product(7, "pen");\n    }\n}');
      const line = ed.getModel().getLineContent(3);
      ed.setPosition({ lineNumber: 3, column: line.indexOf('"pen"') + 1 });
    });
    await offline.keyboard.press('Control+Shift+Space');
    await offline.waitForFunction(() => document.querySelector('.parameter-hints-widget.visible')?.innerText.includes('string name'));
    await offline.keyboard.press('Escape');
    await offline.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 3, column: 23 }));
    await offline.keyboard.press('F12');
    await offline.waitForFunction(() => {
      const ed = monaco.editor.getEditors()[0];
      return ZanEditor.getActiveFile().path === 'src/Product.zan' &&
        ed.getModel().getLineContent(ed.getPosition().lineNumber).includes('public Product(int id, string name)');
    });
    await offline.locator('.codelens-decoration a[title^="Product.Product(int, string)"]').filter({ hasText: '1 处引用' }).waitFor();
    assert.equal(await offline.evaluate(() => calls.some(c => c.method === 'wb_write_file')), false);
    // The destination has never been opened. Generating a method must not save either file.
    const calling = `class App {
    static int Run(PriceBook book, int units) {
        int total = book.Calculate(units, "VIP");
        Log(total);
        return total;
    }
}`;
    await offline.evaluate(async source => {
      await ZanEditor.openFile('src/App.zan');
      const ed = monaco.editor.getEditors()[0];
      ed.setValue(source);
      ed.setPosition({ lineNumber: 3, column: 28 });
    }, calling);
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成方法 PriceBook.Calculate', { exact: true }).waitFor();
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/PriceBook.zan' &&
      monaco.editor.getEditors()[0].getValue().includes('public int Calculate(int units, string arg2)'));
    const selected = () => offline.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      return ed.getModel().getValueInRange(ed.getSelection());
    });
    assert.equal(await selected(), 'throw new System.Exception("TODO PriceBook.Calculate");');
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), files['src/PriceBook.zan']);
    await offline.keyboard.press('Control+y');
    await offline.keyboard.press('Alt+ArrowLeft');
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/App.zan');
    assert.equal(await cacheText(), calling);
    await offline.keyboard.press('F12');
    await offline.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/PriceBook.zan' &&
      monaco.editor.getEditors()[0].getPosition().lineNumber === 4);
    await offline.evaluate(() => ZanEditor.openFile('src/App.zan', 4, 10));
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成方法 App.Log', { exact: true }).waitFor();
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('private static void Log(int total)'));
    assert.equal(await selected(), 'throw new System.Exception("TODO App.Log");');
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), calling);
    assert.equal(await offline.evaluate(() => calls.some(c => c.method === 'wb_write_file')), false);
    const total = `class App {
    public static int Total(int units, int price) {
        int gross = units * price;
        int net = gross - 5;
        return net;
    }
}`;
    const selectPart = part => offline.evaluate(({source, part}) => {
      const ed = monaco.editor.getEditors()[0];
      ed.setValue(source);
      const m = ed.getModel(), start = source.indexOf(part);
      ed.setSelection(monaco.Range.fromPositions(m.getPositionAt(start), m.getPositionAt(start + part.length)));
      ed.focus();
    }, { source: total, part });
    const dialog = offline.locator('#extractDialog'), name = offline.locator('#extractName');
    const apply = offline.locator('#extractApply');
    await selectPart('units * price');
    await offline.keyboard.press('Control+Alt+v');
    await dialog.waitFor();
    assert.equal(await name.inputValue(), 'result');
    assert.ok(await name.evaluate(el => document.activeElement === el && el.selectionEnd === el.value.length));
    for (const invalid of ['class', 'price', '123']) {
      await name.fill(invalid);
      assert.ok(await apply.isDisabled());
    }
    await name.fill('subtotal');
    assert.match(await dialog.innerText(), /var subtotal = units \* price;/);
    // A modal can already be hidden while its close event is still queued.
    const waitForEditor = () => offline.waitForFunction(() =>
      !document.getElementById('extractDialog').open &&
      !document.getElementById('extractPreview').childElementCount &&
      monaco.editor.getEditors()[0].hasTextFocus());
    await offline.keyboard.press('Escape');
    await waitForEditor();
    assert.equal(await selected(), 'units * price');
    assert.equal(await cacheText(), total);
    await offline.keyboard.press('Control+.');
    await offline.locator('.action-widget').getByText('提取局部变量', {exact:true}).waitFor();
    await offline.keyboard.press('Enter');
    await name.fill('subtotal');
    await offline.keyboard.press('Enter');
    await waitForEditor();
    const extracted = await cacheText();
    assert.match(extracted, /var subtotal = units \* price;\s+int gross = subtotal;/);
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), total);
    await offline.keyboard.press('Control+y');
    assert.equal(await cacheText(), extracted);
    await selectPart('int gross = units * price;\n        int net = gross - 5;');
    await offline.keyboard.press('Control+Alt+m');
    await name.fill('ComputeNet');
    assert.match(await dialog.innerText(), /private static int ComputeNet\(int units, int price\)/);
    if (process.env.SHOT_DIR) await dialog.screenshot({path: process.env.SHOT_DIR + '/zan-extract.png'});
    await offline.setViewportSize({width:500, height:500});
    await offline.evaluate(() => document.documentElement.dataset.theme = 'light');
    if (process.env.SHOT_DIR) await dialog.screenshot({path: process.env.SHOT_DIR + '/zan-extract-light.png'});
    assert.ok(await dialog.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
    }));
    await apply.click();
    await offline.evaluate(() => document.documentElement.dataset.theme = 'dark');
    await offline.setViewportSize({width:1360, height:870});
    await offline.waitForFunction(() => ZanIntelliSense.searchSymbols('App.ComputeNet').some(s => s.kind === 'method'));
    assert.match(await cacheText(), /int net = ComputeNet\(units, price\);/);
    await offline.keyboard.press('F12');
    await offline.waitForFunction(() => monaco.editor.getEditors()[0].getPosition().lineNumber === 7);
    await offline.keyboard.press('Control+z');
    assert.equal(await cacheText(), total);
    await selectPart('units * price');
    await offline.keyboard.press('Control+Alt+m');
    await dialog.waitFor();
    await offline.evaluate(() => monaco.editor.getEditors()[0].executeEdits('external', [{range:new monaco.Range(1,1,1,1), text:'// new\n'}]));
    assert.ok(await apply.isDisabled());
    await offline.locator('#extractCancel').click();
    assert.equal(await cacheText(), '// new\n' + total);
    assert.equal(await offline.evaluate(() => calls.some(c => c.method === 'wb_write_file')), false);
    // Another editor added the method on disk after the menu was shown.
    await offline.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.setValue('class App { void Run(Ledger data) { data.Record(7); } }');
      ed.setPosition({ lineNumber: 1, column: ed.getValue().indexOf('Record') + 1 });
    });
    await offline.keyboard.press('Control+.');
    await offline.getByText('生成方法 Ledger.Record', { exact: true }).waitFor();
    const external = 'class Ledger { public void Record(int id) { /* external */ } }';
    await offline.evaluate(text => {
      window.showToast = text => { window.lastToast = text; };
      updateDiskFile('src/Ledger.zan', text);
    }, external);
    await offline.keyboard.press('Enter');
    await offline.waitForFunction(() => window.lastToast?.includes('代码已变化'));
    assert.equal(await cacheText(), external);
    assert.equal(await offline.evaluate(() => calls.some(c => c.method === 'wb_write_file')), false);
    await offline.evaluate(async () => {
      await ZanEditor.openFile('src/Invoice.zan', 1, 14);
      const ed = monaco.editor.getEditors()[0];
      ed.setValue(ed.getValue().replace('class Invoice {', 'class Invoice : ITotal {'));
      await ZanEditor.openFile('src/ITotal.zan', 2, 10);
    });
    await offline.keyboard.press('Control+F12');
    await offline.waitForFunction(() => {
      const peek = document.querySelector('.peekview-widget')?.innerText;
      return peek?.includes('Order.zan') && peek.includes('Invoice.zan');
    });
    assert.deepEqual(errors, []);
    // An external edit in an inactive tab must block both F5 and publishing. Neither action may overwrite it.
    const conflict=await browser.newPage();
    await setup(conflict,false);
    await conflict.evaluate(async()=>{
      window.ed=monaco.editor.getEditors()[0];
      ed.executeEdits('test',[{range:new monaco.Range(1,1,1,1),text:'// local edit\n'}]);
      updateDiskFile('src/App.zan','// external edit');
      await ZanEditor.openFile('src/Order.zan',2,1);
    });
    await conflict.keyboard.press('F5');
    await conflict.locator('#editorRunOutput').getByText(/保存冲突/).first().waitFor();
    // The isolated editor omits app.js, which owns the toolbar overflow menu.
    // Use the editor's command palette. The desktop workflow covers the menu.
    await conflict.keyboard.press('Control+q');
    await conflict.locator('#commandQuery').fill('发布工作室');
    await conflict.keyboard.press('Enter');
    await conflict.locator('#btnPubStartNow').click();
    await conflict.locator('#pubProgressText').filter({hasText:'取消发布'}).waitFor();
    assert.equal(await conflict.evaluate(()=>calls.some(c=>/wb_(dap_start|lsp_save|publish_start|publish_config_save)/.test(c.method))),false);
    assert.equal(await conflict.locator('.editor-tab-dirty').count(),1);
    console.log('PASS conflict prevention across dirty background tabs before debug and publish');
    console.log('PASS Monaco navigation, incremental sync, asynchronous completion, unsaved symbols, CodeLens, call hierarchy, implementations, overloads, quick fixes, undo/redo, generic navigation, constructors, properties, method generation from calls and selection refactoring with preview');
  } finally {
    await browser.close();
  }
}
module.exports = { loadEditor };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
