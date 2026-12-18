// Exercise real package sources with the editor's language service requests disabled.
const assert=require('node:assert/strict');
const fs=require('node:fs');
module.exports=async function checkPackages(page,reads,shot) {
  const status=page.locator('#editorStatusPackages');
  const press=key=>page.keyboard.press(key);
  const source=`using Zan.Json;
using Local.Tools;

class App {
    public static void Main() {
        JsonValue data = JsonValue.NewObject();
        data.PutStr("name", "Zan");
        string text = data.PrettyToJson();
        JsonValue copy = JsonValue.Parse(
            text);
        Tool.Ping();
    }
}`;
  await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0]});
  assert.equal(reads.size,0);
  const edit=code=>page.evaluate(code=>{ed.setValue(code);ed.focus()},code);
  const go=word=>page.evaluate(word=>{
    const m=ed.getModel(),p=m.getPositionAt(m.getValue().indexOf(word));
    ed.setPosition(p);ed.revealPositionInCenter(p);ed.focus();
  },word);
  const ready=n=>page.waitForFunction(n=>document.querySelector('#editorStatusPackages').textContent==='依赖包 '+n,n,{timeout:45000});
  const read=async(word)=>{
    await go(word);
    return page.evaluate(()=>{
      const m=ed.getModel(),p=ed.getPosition(),i=ZanIntelliSense;
      const hits=i.definitionAt(m,p);
      const suggestions=i.provideCompletions(monaco,m,p,[]).suggestions;
      return {defs:hits.map(h=>[h.path,h.line,h.column]),detail:suggestions.find(s=>s.label===m.getWordAtPosition(p).word)?.detail,
        labels:suggestions.map(s=>s.label),hover:i.provideHover(monaco,m,p)?.contents.map(t=>t.value)};
    });
  };
  await edit(source);
  await ready(2);
  console.log(await status.getAttribute('title'));
  assert.deepEqual([...reads].sort(),['Local.Tools','Zan.Json']);
  const local=await read('Ping');
  assert.match(local.defs[0][0],/\/packages\/Local.Tools\/src\/Tool.zan$/);
  assert.deepEqual(local.labels,['Ping']);
  const json=await read('Parse');
  assert.ok(!json.labels.includes('PrettyToJson')&&!json.labels.includes('Shadowed'));
  assert.equal(json.defs.length,1);
  assert.match(json.hover[0],/JsonValue.Parse\(string src\)/);
  const pretty=await read('PrettyToJson');
  assert.ok(!pretty.labels.includes('Parse'));
  assert.match(pretty.detail,/string JsonValue.PrettyToJson\(\)/);
  assert.equal(pretty.defs.length,1);
  const [path,line,column]=pretty.defs[0];
  assert.match(path,/\/Zan.Json\/src\/Zan\/Json\/JsonValue.Convert.zan$/);
  const code=fs.readFileSync(path,'utf8');
  assert.ok(code.split(/\r?\n/)[line-1].slice(column-1).startsWith('PrettyToJson('));
  await press('F12');
  const preview=page.locator('#sdkPreview');await preview.waitFor();
  assert.equal(await page.locator('#sdkOrigin').innerText(),'Zan.Json 只读');
  await page.waitForTimeout(350);await shot('source');await press('Control+s');await press('Escape');
  await preview.waitFor({state:'hidden'});
  assert.equal(fs.readFileSync(path,'utf8'),code);
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),source);
  await page.evaluate(()=>{const p=ed.getPosition();ed.setSelection(new monaco.Range(p.lineNumber,p.column+4,p.lineNumber,p.column+12))});
  await press('Backspace');await press('Control+Space');
  await page.waitForFunction(()=>document.querySelector('.suggest-widget.visible')?.innerText.includes('PrettyToJson'));
  await page.waitForTimeout(250);await shot('complete');await press('Tab');
  await page.waitForFunction(()=>ed.getValue().includes('data.PrettyToJson();'));
  await press('Escape');
  // Library sites stay out of the project graph, while both endpoints remain navigable.
  await page.locator('#btnProjectMap').click();
  const map=page.locator('#projectMap'),info=page.locator('#mapInfo');
  await map.waitFor();
  await page.locator('#mapQuery').fill('JsonValue.PrettyToJson');
  await info.locator('.map-library .map-definition').waitFor();
  assert.match(await page.locator('#mapSummary').innerText(),/5 处库调用/);
  assert.match(await info.innerText(),/Zan.Json · JsonValue.PrettyToJson/);
  assert.match(await page.locator('#mapScope').innerText(),/1 处库调用 · 匹配 1 个方法/);
  assert.equal(await page.locator('#mapDrawing [data-node]').count(),1);
  await shot('library-map');
  await info.locator('.map-library .map-definition').click();
  await preview.waitFor();
  assert.ok((await page.locator('#sdkLocation').innerText()).includes('第 '+line+' 行'));
  await press('Escape');await preview.waitFor({state:'hidden'});
  assert.equal(await map.isVisible(),true);
  await info.locator('.map-library .map-site button').click();
  await map.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>ed.getModel().getWordAtPosition(ed.getPosition()).word),'PrettyToJson');
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),source);
  console.log('PASS lookup by external method, source preview, returning to graph and caller jump');
  const another=source.replace('        Tool.Ping();','        text = copy.PrettyToJson();\n        Tool.Ping();');
  await edit(another);await go('PrettyToJson');await press('Shift+F12');
  const rows=page.locator('#editorReferenceResults [data-index]');
  await rows.nth(1).waitFor();
  assert.equal(await rows.count(),2);
  assert.match(await page.locator('#referenceTarget').innerText(),/Zan.Json · JsonValue.PrettyToJson/);
  await shot('library-refs');
  await page.locator('#referenceTarget').click();await preview.waitFor();
  assert.ok((await page.locator('#sdkLocation').innerText()).includes('第 '+line+' 行'));
  await press('Escape');await preview.waitFor({state:'hidden'});
  await rows.nth(1).click();
  await page.waitForFunction(()=>ed.getPosition().lineNumber===11 && ed.getModel().getWordAtPosition(ed.getPosition()).word==='PrettyToJson');
  console.log('PASS Shift+F12 verified package calls, reference header and exact second call');
  const builtins=`using System.Collections.Generic;

class Catalog {
    public static void Main() {
        var titles = new List<string>();
        var ids = new List<int>();
        titles.Add("Zan".TrimStart());
        ids.Add(42);
        titles.Add("Workbench");
        var scores = new Dictionary<string, int>();
        scores.TryAdd(titles[0], 100);
        int value = 0;
        scores.TryGetValue("Zan", out value);
    }
}`;
  await edit(builtins);
  await status.waitFor({state:'hidden'});
  const hint=await read('TryGetValue');
  assert.deepEqual(hint.defs.map(d=>d[0]),['zan-builtin:/Dictionary.zan']);
  assert.match(hint.hover[0],/TryGetValue\(string key, out int value\)/);
  await press('Alt+F12');
  const peek=page.locator('.peekview-widget:visible');await peek.waitFor();
  await page.waitForFunction(line=>monaco.editor.getEditors().some(e=>e!==ed && e.getModel()?.uri.scheme==='zan-builtin' && e.getPosition()?.lineNumber===line),hint.defs[0][1]);
  await press('Escape');await peek.waitFor({state:'hidden'});
  await go('TryGetValue');await press('F12');await preview.waitFor();
  assert.equal(await page.locator('#sdkOrigin').innerText(),'编译器内建 只读');
  await page.waitForTimeout(300);await shot('builtin-signature');
  await press('Escape');await preview.waitFor({state:'hidden'});
  await go('Add(');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'List<string>.Add(string)'}).waitFor();
  await rows.nth(1).waitFor();assert.equal(await rows.count(),2);
  await shot('builtin-refs');
  await page.locator('#referenceTarget').click();await preview.waitFor();
  await press('Escape');await preview.waitFor({state:'hidden'});
  await rows.nth(1).click();
  await page.waitForFunction(()=>ed.getPosition().lineNumber===9 && ed.getModel().getWordAtPosition(ed.getPosition()).word==='Add');
  await page.locator('#btnProjectMap').click();await map.waitFor();
  await page.locator('#mapQuery').fill('List<string>.Add');
  await info.locator('.map-library .map-definition').filter({hasText:'内建签名'}).waitFor();
  assert.match(await page.locator('#mapScope').innerText(),/2 处内建调用/);
  assert.match(await page.locator('#mapSummary').innerText(),/9 处内建调用/);
  await shot('builtin-map');
  await info.locator('.map-library .map-definition').click();await preview.waitFor();
  await press('Escape');await preview.waitFor({state:'hidden'});
  await info.locator('.map-library .map-site button').first().click();await map.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),7);
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),builtins);
  console.log('PASS offline builtin F12, generic reference separation, reference header, map counts and caller navigation');
  const expressions=`using System;

class FileLabel {
    public static void Main() {
        string root = "src";
        string name = "App.zan";
        int start = 1;
        long offset = 100;
        var log = new StringBuilder(64);
        log.Append(root + "/" + name);
        log.Append(start + 1);
        log.Append(offset + start);
        log.Append(name.Length - start * 2);
        log.Append((root + "/").Trim());
        var title = name.Substring(start + 1, name.Length - start - 1).Trim();
        log.Append(title + " #" + start);
    }
}`;
  await edit(expressions);
  const append=await read('Append(start');
  assert.equal(append.defs.length,1);
  assert.match(append.hover[0],/StringBuilder.Append\(int v\)/);
  await press('F12');await preview.waitFor();
  const signature=await page.evaluate(()=>{
    const e=monaco.editor.getEditors().find(e=>e.getModel()?.uri.path==='/StringBuilder.zan');
    return e?.getModel().getLineContent(e.getPosition().lineNumber).trim();
  });
  assert.equal(signature,'public StringBuilder Append(int v);');
  await page.waitForTimeout(200);await shot('expression-signature');
  await press('Escape');await preview.waitFor({state:'hidden'});
  await go('Append(start');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'StringBuilder.Append(int)'}).waitFor();
  assert.equal(await rows.count(),2);
  assert.deepEqual(await rows.evaluateAll(rs=>rs.map(r=>r.innerText.includes('offset'))),[false,false]);
  await rows.nth(1).click();await page.waitForFunction(()=>ed.getPosition().lineNumber===13);
  await go('Append(root');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'StringBuilder.Append(string)'}).waitFor();
  assert.equal(await rows.count(),3);await page.waitForTimeout(200);await shot('expression-refs');
  await rows.nth(2).click();await page.waitForFunction(()=>ed.getPosition().lineNumber===16);
  await go('Substring');await press('F12');await preview.waitFor();
  assert.equal(await page.evaluate(()=>{
    const e=monaco.editor.getEditors().find(e=>e.getModel()?.uri.path==='/String.zan');
    return e?.getModel().getLineContent(e.getPosition().lineNumber).trim();
  }),'public string Substring(int startIndex, int length);');
  await press('Escape');await preview.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),expressions);
  console.log('PASS expression overload F12, string vs int vs long reference groups, exact jumps and unsaved text');
  const branches=`using System;

class FileLabel {
    public static void Main() {
        var log = new StringBuilder();
        string name = "App.zan";
        int start = 1;
        long offset = 10;
        bool ready = name != null && name.Length > start;
        var title = ready ? name.Trim() : "untitled";
        log.Append(title);
        log.Append(ready ? offset : start);
        log.Append(!ready || name.Length == 0);
        log.Append(start >= 0 && ready);
        log.Append(ready ? name : "missing");
        try { throw new Exception(name); }
        catch (Exception ex) {
            log.Append(ex.Message);
        }
    }
}`;
  await edit(branches);
  const boolCall=await read('Append(!ready');
  assert.equal(boolCall.defs.length,1);assert.match(boolCall.hover[0],/Append\(bool v\)/);
  await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'StringBuilder.Append(bool)'}).waitFor();
  assert.equal(await rows.count(),2);
  await rows.nth(1).click();await page.waitForFunction(()=>ed.getPosition().lineNumber===14 && ed.getPosition().column===13);
  assert.match((await read('Append(ready ? offset')).hover[0],/Append\(long v\)/);
  const exception=await read('Message');
  assert.equal(exception.defs.length,1);assert.match(exception.defs[0][0],/Exceptions\/Exception\.zan$/);
  await press('F12');await preview.waitFor();
  assert.equal(await page.evaluate(()=>{
    const e=monaco.editor.getEditors().find(e=>e.getModel()?.uri.path.endsWith('/Exception.zan'));
    return e?.getModel().getLineContent(e.getPosition().lineNumber).trim();
  }),'public string Message;');
  await press('Escape');await preview.waitFor({state:'hidden'});
  await go('Append(ex');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'StringBuilder.Append(string)'}).waitFor();
  assert.equal(await rows.count(),3);
  await page.waitForTimeout(200);await shot('conditional-refs');
  await rows.nth(1).click();await page.waitForFunction(()=>ed.getPosition().lineNumber===15 && ed.getPosition().column===13);
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),branches);
  console.log('PASS conditional string, long and bool overloads, exception field F12, precise references and unsaved edits');
  const threads=`using System.Threading;

class Jobs {
    static void Rebuild(int count) {}
    static void Rebuild() {}
    static int ReadCount() { return 1; }
    void InstanceOnly() {}
    public static void Main() {
        Thread.Start(Rebuild);
        Thread.Start(Jobs.Rebuild);
        Rebuild();
    }
}`;
  await page.locator('#btnToggleEditorDrawer').click();
  await edit(threads.replace('Start(Rebuild);','Start(Reb);'));
  await page.evaluate(()=>{ed.setPosition({lineNumber:9,column:25});ed.focus()});
  await press('Control+Space');
  const suggest=page.locator('.suggest-widget.visible');
  await suggest.filter({hasText:'Rebuild'}).first().waitFor();
  await page.waitForTimeout(200);await shot('callback-completion');
  await press('Tab');
  await page.waitForFunction(()=>ed.getModel().getLineContent(9).trim()==='Thread.Start(Rebuild);');
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),threads);
  await go('Rebuild);');await press('F12');
  await page.waitForFunction(()=>ed.getPosition().lineNumber===5 && ed.getPosition().column===17);
  await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'Jobs.Rebuild()'}).waitFor();
  assert.equal(await rows.count(),3);
  assert.equal(await rows.filter({hasText:'委托实参'}).count(),2);
  const lens=page.locator('.codelens-decoration a[title^="Jobs.Rebuild() ·"]');
  await lens.filter({hasText:'3 处引用'}).waitFor({timeout:5000});
  await page.waitForTimeout(200);await shot('callback-refs');
  await page.locator('#btnToggleTheme').click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light' &&
    getComputedStyle(document.querySelector('.monaco-editor-background')).backgroundColor==='rgb(255, 255, 255)');
  assert.equal(await page.locator('#referenceFilter').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  assert.equal(await rows.count(),3);
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),threads);
  await page.waitForTimeout(200);await shot('callback-refs-light');
  await rows.nth(1).click();await page.waitForFunction(()=>ed.getPosition().lineNumber===10 && ed.getPosition().column===27);
  await press('Alt+Shift+h');
  const callbacks=page.locator('#editorRelations [data-relation=callbacks]');
  await callbacks.waitFor();assert.equal(await callbacks.locator('.rel-row').count(),2);
  await callbacks.locator('.rel-location').first().click();
  await page.waitForFunction(()=>ed.getPosition().lineNumber===9 && ed.getPosition().column===22);
  await go('Start(Rebuild');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'Thread.Start(ThreadStart)'}).waitFor();
  assert.equal(await rows.count(),2);
  console.log('PASS SDK callback Tab, F12 exact overload, 2 callback references plus 1 direct call, both jumps and SDK groups');
  const lambdaSource=threads.replace('        Rebuild();',
    '        Thread.Start(() => { /* 中文😀 */ Rebuild(); });\n        Rebuild();');
  await edit(lambdaSource);
  await go('Rebuild(); });');await press('F12');
  await page.waitForFunction(()=>ed.getPosition().lineNumber===5 && ed.getPosition().column===17);
  await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'Jobs.Rebuild()'}).waitFor();
  await lens.filter({hasText:'4 处引用'}).waitFor({timeout:5000});
  assert.equal(await rows.count(),4);
  const deferred=rows.filter({hasText:'Lambda 内调用'});
  assert.equal(await deferred.count(),1);
  const usage=page.locator('#referenceAccess');
  await usage.selectOption('direct');
  assert.equal(await rows.count(),1);assert.equal(await rows.first().getAttribute('data-line'),'12');
  await usage.selectOption('callback');assert.equal(await rows.count(),3);
  await page.locator('#referenceFilter').fill('Jobs.Rebuild');
  assert.equal(await rows.count(),1);assert.equal(await rows.first().getAttribute('data-line'),'10');
  await page.locator('#referenceFilter').press('Escape');assert.equal(await rows.count(),4);
  await shot('lambda-refs');
  await usage.selectOption('lambda');
  assert.equal(await rows.count(),1);
  await page.locator('#referenceRefresh').click();
  await page.locator('#referenceSummary').filter({hasText:'1 / 4 处引用'}).waitFor();
  assert.equal(await usage.inputValue(),'lambda');
  await shot('lambda-only');
  await deferred.click();
  const lambdaColumn=lambdaSource.split('\n')[10].indexOf('Rebuild();')+1;
  await page.waitForFunction(column=>ed.getPosition().lineNumber===11 && ed.getPosition().column===column,lambdaColumn);
  await go('Start(()');await press('Shift+F12');
  await page.locator('#referenceTarget').filter({hasText:'Thread.Start(ThreadStart)'}).waitFor();
  assert.equal(await rows.count(),3);
  await page.locator('#btnProjectMap').click();await page.locator('#mapHome').click();
  await page.locator('#mapLevel').selectOption('method');
  await page.locator('#mapQuery').fill('Jobs.Rebuild()');
  const rebuildNode=page.locator('#mapDrawing [data-node][aria-label^="Jobs.Rebuild() ·"]');
  await rebuildNode.click();
  assert.match(await rebuildNode.getAttribute('aria-label'),/1 处调用/);
  const lambdaRow=page.locator('#mapInfo .map-callback').filter({hasText:'Lambda 内调用'});
  await lambdaRow.waitFor();await shot('lambda-map');
  await lambdaRow.locator('.map-location').click();
  await page.waitForFunction(column=>ed.getPosition().lineNumber===11 && ed.getPosition().column===column,lambdaColumn);
  assert.equal(await page.evaluate(()=>ed.getValue().replaceAll('\r','')),lambdaSource);
  console.log('PASS inline Thread.Start lambda, 4 references, 3 SDK calls, 1 direct call and UTF-16 jumps');
  const start=Date.now();
  await edit(`using Zan.Net.Http.Client;
using Zan.Gui;
using Zan.Gui.Markup.Forms;
using Zan.Gui.Core.Binding;
class MainForm : Form {
    void Test(HttpClient client, Signal<string> caption) {
        ShowOffscreen();
        this.NamedSlotHost("title");
        string title = caption.Get();
        client.PostJsonAsync("/items", title);
    }
}`);
  await ready(3);
  console.log('GUI and HTTP',Date.now()-start,'ms',await status.getAttribute('title'));
  assert.match((await read('PostJsonAsync')).defs[0][0],/HttpClient.Verbs.zan$/);
  assert.match((await read('Get()')).hover[0],/string Signal<string>.Get\(\)/);
  assert.match((await read('ShowOffscreen')).defs[0][0],/Form.Show.zan$/);
  assert.match((await read('NamedSlotHost')).defs[0][0],/Control.Props.zan$/);
  assert.equal(await page.evaluate(p=>!!ZanIntelliSense.sdkFile(p),path),false);
  assert.deepEqual(await page.evaluate(()=>ZanRelations.projectCalls().paths.filter(p=>/packages/i.test(p))),[]);
  await edit('using Extra.Tools; class App { static void Main() { Extra.Hello(); } }');
  await ready(1);
  assert.match((await read('Hello')).defs[0][0],/\/\.zan-packages\/Extra.Tools\/src\/Extra.zan$/);
  await edit('class App { static void Main() { JsonValue.Parse("1"); } }');
  await status.waitFor({state:'hidden'});
  assert.deepEqual((await read('Parse')).defs,[]);
  assert.deepEqual((await read('Parse')).labels,[]);
  console.log('PASS unsaved imports, package precedence, partial F12, Tab, static/instance, inherited GUI, generic signals, HTTP and removal');
};
