// Exercise Monaco and zan-lsp together through a test-only stdio bridge.
// Run from the project root with ZAN_HOME, CHROME_PATH and playwright-core available.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { chromium } = require('playwright-core');
const { loadEditor } = require('./editor.browser.cjs');
const sdk = path.resolve(process.env.ZAN_HOME || '../zan-lang');
const files = {
  'src/App.zan': `class App {
    public static void Main() {
        Lookup lookup = new Lookup();
        lookup.Find(7);
    }
}`,
  'src/Records.zan': `public class Records<T> {
    public T Current;
    public T Read(int id) { return Current; }
    public void Write(T value) { Current = value; }
}`,
  'src/Report.zan': `public class Invoice { public int Amount() { return 1; } }
public class Ledger : Records<Invoice> {}`,
  'src/Totals.zan': `class Totals {
    int Sum(Ledger ledger) {
        ledger.Write(new Invoice());
        return ledger.Read(1).Amount();
    }
}`,
  'src/Stock.zan': `class Stock {
    public int Units;
    void Set(int Units) { this.Units = Units; }
}
class Bin { public int Units; }`,
  'src/Ship.zan': `class Ship {
    int Take(Stock stock, Bin bin) { stock.Units--; return stock.Units + bin.Units; }
}`,
  'src/Usage.zan': `class Usage {
    public int Resolve(int n) { return n; }
    public int Check(Lookup book) {
        // Resolve is an unrelated comment
        string tag = "Resolve";
        return Resolve(book.Resolve(3)) + book.Resolve(5);
    }
}`,
  'src/ILookup.zan': `public interface ILookup<T> { void Save(T value); }`,
  'src/Lookup.zan': `public class Lookup : ILookup<string> {
    public string Find(string name) { return name; }
    public int Find(int id) { return id; }
    private readonly int _id;
    public int Resolve(int key) { return key + 1; }
}`
};
function start(root, onDiagnostics) {
  const exe = process.platform === 'win32' ? 'zan-lsp.exe' : 'zan-lsp';
  const tools = fs.existsSync(path.join(sdk,'toolchain',exe)) ? 'toolchain' : 'build';
  const proc = spawn(path.join(sdk, tools, exe), ['--stdio', '--root', root, '--search-root', path.join(sdk, 'stdlib')],
    { cwd: root, windowsHide: true, env: { ...process.env, ZAN_HOME: sdk }, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let buffer = Buffer.alloc(0), seq = 0;
  function fail(error) { for (const request of pending.values()) request.reject(error); pending.clear(); }
  proc.on('error', fail);
  proc.on('exit', () => fail(new Error('zan-lsp exited')));
  proc.stdout.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      const size = Number(/Content-Length:\s*(\d+)/i.exec(buffer.toString('ascii', 0, end))[1]);
      if (buffer.length < end + 4 + size) return;
      const msg = JSON.parse(buffer.toString('utf8', end + 4, end + 4 + size));
      buffer = buffer.subarray(end + 4 + size);
      if (msg.method === 'textDocument/publishDiagnostics') onDiagnostics?.(msg.params);
      const request = pending.get(msg.id);
      if (!request) continue;
      pending.delete(msg.id);
      if (msg.error) request.reject(new Error(msg.error.message));
      else request.resolve(msg.result);
    }
  });
  function send(method, params, notify = false) {
    const id = notify ? undefined : ++seq;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    proc.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    if (!notify) return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => { if (pending.delete(id)) reject(new Error('Timeout ' + method)); }, 20000).unref();
    });
  }
  const closed = new Promise(resolve => proc.once('close', resolve));
  return { send, async stop() { proc.kill(); await closed; } };
}
async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zan-monaco-'));
  const uri = f => pathToFileURL(path.join(root, f)).href;
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'zan.proj'), 'name = LookupTest\ntype = console\nentry = src/App.zan\n');
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
  const server = start(root);
  const { send } = server;
  let browser;
  try {
    const init = await send('initialize', { rootUri: uri(''), rootPath: root, processId: null, capabilities: { textDocument: { completion: { completionItem: { snippetSupport: true } } } } });
    assert.ok(init.capabilities.signatureHelpProvider && init.capabilities.completionProvider);
    send('initialized', {}, true);
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
    const page = await browser.newPage({ viewport: { width: 1536, height: 960 } });
    page.setDefaultTimeout(20000);
    const errors = [], versions = new Map(), answers = {}, saves = [];
    let externalChange = false, conflict = true, damagedRename='';
    let forceDrift=false,repairVersion=0,repairWrites=0;
    function unitLocations(file) {
      return files[file].split('\n').flatMap((text,line)=>[...text.matchAll(/Units/g)].map(({index})=>({path:file,
        range:{start:{line,character:index},end:{line,character:index+5}}})));
    }
    page.on('pageerror', e => errors.push(e.message));
    await page.exposeFunction('bridge', async (method, p = {}) => {
      const file = p.path;
      const textDocument = { uri: uri(file || '') };
      const position = { line: p.line, character: p.character };
      switch (method) {
        case 'wb_lsp_start': return { workspaceRoot: root.replaceAll('\\', '/'), initialized: true, warmed: true, running: true, incrementalSync: true };
        case 'wb_list_files': return { ok: true, files: Object.keys(files).map(path => ({ path, isZan: true })) };
        case 'wb_read_file': return { ok: true, path: file,
          content: externalChange && file === 'src/Usage.zan' ? files[file] + '\n// external' : files[file], mtime: 1 };
        case 'wb_write_file': throw new Error('Unexpected direct write');
        case 'wb_lsp_save':
          saves.push(p);
          return conflict && file === 'src/Lookup.zan' ? {ok:false, conflict:true} : {ok:true, mtime:2};
        case 'wb_stat_file': return { ok: true, exists: true, mtime: 1 };
        case 'wb_lsp_open':
          versions.set(file, 1);
          send('textDocument/didOpen', { textDocument: { ...textDocument, text: p.content, languageId: 'zan', version: 1 } }, true);
          return { ok: true, version: 1 };
        case 'wb_lsp_change': {
          if(repairVersion && file==='src/App.zan') {
            assert.equal(p.range,undefined,'cannot patch a divergent base');
            assert.ok(p.content.includes('lookup.Find(7);'));
            repairWrites++;
          }
          const version = versions.get(file) + 1;
          versions.set(file, version);
          send('textDocument/didChange', { textDocument: { ...textDocument, version }, contentChanges: [{ range: p.range, text: p.content }] }, true);
          return { ok: true, version };
        }
        case 'wb_lsp_prepare_rename': {
          const result = await send('textDocument/prepareRename', { textDocument, position });
          return { ok:true, result };
        }
        case 'wb_lsp_rename': {
          const result = await send('textDocument/rename', { textDocument, position, newName:p.newName });
          const edits = Object.entries(result.changes).map(([uri, edits]) => ({
            path:path.relative(root, fileURLToPath(uri)).replaceAll('\\','/'), edits
          }));
          if (damagedRename) {
            const list=unitLocations('src/Stock.zan'), ship=unitLocations('src/Ship.zan');
            const changes=(path,locations)=>({path,edits:locations.map(({range})=>({range,newText:p.newName}))});
            return {ok:true,files:[changes(file,[list[0],list[2],...(damagedRename==='extra'?[list[3]]:[])]),
              changes('src/Ship.zan',ship.slice(0,damagedRename==='missing'?1:2))]};
          }
          return { ok:true, files:edits };
        }
        case 'wb_lsp_code_actions': {
          const range = { start: { line: p.startLine, character: p.startCharacter }, end: { line: p.endLine, character: p.endCharacter } };
          const actions = await send('textDocument/codeAction', { textDocument, range, context: { diagnostics: p.diagnostics } });
          return { ok: true, actions: (actions || []).map(({ title, kind }) => ({ title, kind })) };
        }
        case 'wb_lsp_complete': {
          const r = await send('textDocument/completion', { textDocument, position });
          answers.items = r?.items || r;
          return { ok: true, items: answers.items };
        }
        case 'wb_lsp_signature': {
          answers.signature = await send('textDocument/signatureHelp', { textDocument, position });
          return { ok: true, result: answers.signature };
        }
        case 'wb_lsp_references': {
          const result=await send('textDocument/references',{textDocument,position,context:{includeDeclaration:p.includeDeclaration}});
          const locations=(result||[]).map(loc=>({...loc,path:path.relative(root,fileURLToPath(loc.uri)).replaceAll('\\','/')}));
          if (file==='src/Stock.zan') {
            answers.fieldRefs=locations.length;
            // Simulate a broad server result with duplicate uses, a parameter and another field.
            locations.push(...unitLocations(file),...unitLocations('src/Ship.zan'));
          }
          return {ok:true,locations};
        }
        case 'wb_lsp_definition': {
          if(forceDrift && file==='src/App.zan') {
            // Shift the actual language server by one line while the editor is
            // still on the old version. The retry must send the complete buffer.
            forceDrift=false;
            repairVersion=versions.get(file)+1;
            versions.set(file,repairVersion);
            send('textDocument/didChange',{textDocument:{...textDocument,version:repairVersion},
              contentChanges:[{text:'// shifted 😀\n'+files[file]}]},true);
          }
          if(p.documentVersion!==versions.get(file)) return {ok:false,staleDocument:true};
          const result = await send('textDocument/definition', { textDocument, position });
          const locations = [result].flat().filter(Boolean).map(loc => ({ ...loc, path: path.relative(root, fileURLToPath(loc.uri)).replaceAll('\\', '/') }));
          answers.locations = locations;
          return { ok: true, locations };
        }
        default: return { ok: true };
      }
    });
    await loadEditor(page, () => {
      window.zan = { on() {}, async invoke(method, params) {
        const result = await window.bridge(method, params);
        if (method === 'wb_lsp_change' && params.path === 'src/Lookup.zan') window.lookupChanged = result.version;
        if (method === 'wb_lsp_complete') window.completed = true;
        if (method === 'wb_lsp_signature') window.signature = result.result;
        return result;
      } };
    });
    await page.waitForFunction(() => ZanIntelliSense.searchSymbols('Lookup.Find').length === 2);
    await page.locator('#lspStatusBadge.lsp-ready').waitFor();
    await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.focus();
      ed.setPosition({ lineNumber: 4, column: 22 });
    });
    await page.keyboard.press('Control+Shift+Space');
    await page.waitForFunction(() => window.signature?.signatures?.length === 2);
    assert.equal(answers.signature.signatures[answers.signature.activeSignature].label, 'int Find(int id)');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      ed.setSelection(new monaco.Range(4, 15, 4, 23));
      ed.trigger('keyboard', 'type', { text: '.' });
    });
    await page.waitForFunction(() => window.completed && document.querySelector('.suggest-widget.visible')?.innerText.includes('Find'));
    assert.ok(answers.items.some(it => it.label === 'Find'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.parameter-hints-widget.visible'));
    await page.keyboard.type('7');
    await page.waitForFunction(() => document.querySelector('.parameter-hints-widget.visible')?.innerText.includes('int id'));
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getModel().getLineContent(4).trim()), 'lookup.Find(7);');
    await page.keyboard.press('Escape');
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 4, column: 18 }));
    forceDrift=true;
    await page.keyboard.press('F12');
    await page.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/Lookup.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber === 3);
    assert.equal(answers.locations[0].range.start.line, 2);
    assert.equal(repairWrites,1);
    assert.equal(versions.get('src/App.zan'),repairVersion+1);
    repairVersion=0;
    console.log('PASS F12 after a one-line shift on real zan-lsp, one full resync, correct overload');
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 1, column: 15 }));
    await page.keyboard.press('Control+.');
    await page.getByText('实现接口方法（1 项）', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.lookupChanged > 1);
    const savedLine = await page.evaluate(() => monaco.editor.getEditors()[0].getValue().split('\n').findIndex(l => l.includes('void Save(string value)')));
    assert.ok(savedLine >= 0);
    answers.locations = null;
    await page.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan', 4, 18);
      const ed = monaco.editor.getEditors()[0];
      ed.executeEdits('test', [{ range: new monaco.Range(4, 16, 4, 23), text: 'Save("test")' }]);
      ed.setPosition({ lineNumber: 4, column: 18 });
    });
    await page.keyboard.press('F12');
    await page.waitForFunction(line => ZanEditor.getActiveFile().path === 'src/Lookup.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber === line + 1, savedLine);
    assert.equal(answers.locations?.[0]?.range.start.line, savedLine);
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 1, column: 15 }));
    await page.keyboard.press('Control+.');
    await page.getByText('生成构造函数（1 个字段）', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.lookupChanged > 2);
    const ctorLine = await page.evaluate(() => monaco.editor.getEditors()[0].getValue().split('\n').findIndex(l => l.includes('public Lookup(int id)')));
    assert.ok(ctorLine >= 0);
    answers.locations = null;
    await page.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan', 3, 31);
      const ed = monaco.editor.getEditors()[0];
      const line = ed.getModel().getLineContent(3);
      const arg = line.indexOf('()') + 2;
      ed.executeEdits('test', [{ range: new monaco.Range(3, arg, 3, arg), text: '7' }]);
      ed.setPosition({ lineNumber: 3, column: line.lastIndexOf('Lookup') + 2 });
    });
    await page.keyboard.press('F12');
    await page.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/Lookup.zan');
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getPosition().lineNumber), ctorLine + 1,
      JSON.stringify(answers.locations));
    const priorLookup = await page.evaluate(() => monaco.editor.getEditors()[0].getValue());
    await page.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan', 4, 20);
      const ed = monaco.editor.getEditors()[0];
      ed.executeEdits('test', [{range:new monaco.Range(4, 1, 4, ed.getModel().getLineMaxColumn(4)), text:'        bool exists = lookup.Contains(7);'}]);
      ed.setPosition({ lineNumber: 4, column: 33 });
    });
    await page.keyboard.press('Control+.');
    await page.getByText('生成方法 Lookup.Contains', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.lookupChanged > 3 && ZanEditor.getActiveFile().path === 'src/Lookup.zan');
    const updated = await page.evaluate(() => monaco.editor.getEditors()[0].getValue());
    assert.ok(updated.startsWith(priorLookup.slice(0, -1)));
    const containsLine = updated.split('\n').findIndex(l => l.includes('public bool Contains(int arg1)'));
    assert.ok(containsLine >= 0);
    answers.locations = null;
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/App.zan');
    await page.keyboard.press('F12');
    await page.waitForFunction(() => ZanEditor.getActiveFile().path === 'src/Lookup.zan');
    assert.equal(answers.locations?.[0]?.range.start.line, containsLine);
    assert.equal(fs.readFileSync(path.join(root, 'src/Lookup.zan'), 'utf8'), files['src/Lookup.zan']);
    await page.evaluate(async () => {
      await ZanEditor.openFile('src/App.zan', 4, 32);
      const ed = monaco.editor.getEditors()[0];
      const expression = 'lookup.Contains(7)';
      const start = ed.getModel().getLineContent(4).indexOf(expression) + 1;
      ed.setSelection(new monaco.Range(4, start, 4, start + expression.length));
      ed.focus();
    });
    await page.keyboard.press('Control+Alt+m');
    await page.locator('#extractName').fill('HasEntry');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes('private static bool HasEntry(Lookup lookup)'));
    answers.locations = null;
    await page.keyboard.press('F12');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getPosition().lineNumber === 7);
    assert.equal(answers.locations?.[0]?.range.start.line, 6);
    assert.equal(answers.locations[0].path, 'src/App.zan');
    assert.equal(fs.readFileSync(path.join(root, 'src/App.zan'), 'utf8'), files['src/App.zan']);
    await page.evaluate(() => ZanEditor.openFile('src/Lookup.zan', 5, 19));
    const modelText = file => page.evaluate(file => monaco.editor.getModels().find(m => m.uri.path.endsWith('/'+file))?.getValue(), file);
    const originalLookup = await modelText('Lookup.zan');
    await page.keyboard.press('F2');
    await page.locator('#extractName').fill('class');
    assert.ok(await page.locator('#extractApply').isDisabled());
    await page.locator('#extractName').fill('GetValue');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.getElementById('extractApply').disabled || document.getElementById('extractMessage').classList.contains('error'));
    const summary = await page.locator('#extractMessage').innerText();
    assert.match(summary, /2 个文件 · 3 处修改/);
    assert.equal(await modelText('Lookup.zan'), originalLookup);
    assert.equal(await modelText('Usage.zan'), undefined);
    externalChange = true;
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('extractMessage').textContent.includes('已在磁盘上变化'));
    assert.equal(await modelText('Usage.zan'), undefined);
    assert.equal(await modelText('Lookup.zan'), originalLookup);
    assert.equal(saves.length, 0);
    externalChange = false;
    await page.keyboard.press('Escape');
    await page.locator('#extractDialog').waitFor({state:'hidden'});
    await page.keyboard.press('F2');
    // A queued close from the old session can arrive after the new dialog opens.
    await page.locator('#extractDialog[open]').dispatchEvent('close');
    await page.locator('#extractName').fill('GetValue');
    await page.keyboard.press('Enter');
    await page.locator('.rename-file').nth(1).waitFor();
    if (process.env.SHOT_DIR) await page.locator('#extractDialog').screenshot({path:process.env.SHOT_DIR+'/zan-rename.png'});
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.getElementById('extractDialog').open || document.getElementById('extractMessage').classList.contains('error'));
    assert.ok(!await page.locator('#extractDialog').isVisible(), await page.locator('#extractMessage').textContent());
    assert.equal(await modelText('Lookup.zan'), originalLookup.replace('Resolve(', 'GetValue('));
    const updatedUsage = files['src/Usage.zan'].replaceAll('book.Resolve(', 'book.GetValue(');
    assert.equal(await modelText('Usage.zan'), updatedUsage);
    await page.keyboard.press('Control+z');
    assert.equal(await modelText('Usage.zan'), files['src/Usage.zan']);
    assert.equal(await modelText('Lookup.zan'), originalLookup);
    await page.keyboard.press('Control+y');
    assert.equal(await modelText('Usage.zan'), updatedUsage);
    assert.equal(await modelText('Lookup.zan'), originalLookup.replace('Resolve(', 'GetValue('));
    for (const file of Object.keys(files)) assert.equal(fs.readFileSync(path.join(root, file),'utf8'), files[file]);
    assert.equal(saves.length, 0);
    assert.equal(await page.locator('.editor-tab-dirty').count(), 3);
    await page.keyboard.press('Control+Shift+s');
    await page.waitForFunction(() => document.querySelectorAll('.editor-tab-dirty').length === 1);
    assert.equal(saves.length, 3);
    assert.ok(saves.every(p => p.force === false && p.expectedMtime === 1));
    assert.equal(saves.find(p => p.path === 'src/Usage.zan').content, updatedUsage);
    assert.equal(await page.locator('[data-path="src/Lookup.zan"] .editor-tab-dirty').count(), 1);
    conflict = false;
    await page.locator('#btnEditorMore').click();await page.locator('#btnEditorSaveAll').click();
    await page.waitForFunction(() => !document.querySelector('.editor-tab-dirty'));
    assert.equal(saves.length, 4);
    assert.equal(saves[3].path, 'src/Lookup.zan');
    assert.equal(saves[3].content, originalLookup.replace('Resolve(', 'GetValue('));
    await page.evaluate(()=>ZanEditor.openFile('src/Totals.zan',3,22));
    await page.keyboard.press('Control+Shift+Space');
    await page.locator('.parameter-hints-widget:visible').filter({hasText:'Invoice value'}).first().waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>monaco.editor.getEditors()[0].setPosition({lineNumber:4,column:32}));
    await page.keyboard.press('F12');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Report.zan' && monaco.editor.getEditors()[0].getPosition().lineNumber===1);
    await page.evaluate(()=>ZanEditor.openFile('src/Stock.zan',2,17));
    await page.keyboard.press('Shift+F12');
    await page.locator('#referenceSummary').filter({hasText:'3 处引用 · 2 个文件'}).waitFor();
    assert.ok(answers.fieldRefs>=0);
    await page.locator('#referenceAccess').selectOption('write');
    assert.equal(await page.locator('#referenceSummary').innerText(),'2 / 3 处引用 · 2 个文件');
    for (const [mode,reason] of [['missing','遗漏了已知的字段或属性引用'],['extra','其他声明的同名引用']]) {
      damagedRename=mode;
      await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
      await page.keyboard.press('F2');await page.locator('#extractName').fill('Remaining');
      await page.keyboard.press('Enter');
      await page.locator('#extractMessage.error').waitFor();
      assert.ok((await page.locator('#extractMessage').innerText()).includes(reason),await page.locator('#extractMessage').innerText());
      await page.keyboard.press('Escape');await page.locator('#extractDialog').waitFor({state:'hidden'});
      assert.equal(await modelText('Stock.zan'),files['src/Stock.zan']);
      assert.equal(saves.length,4);
    }
    console.log('PASS merged field references, same-name filtering and rejection of incomplete or overbroad field renames');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await server.stop();
    for (const file of [...Object.keys(files), 'zan.proj']) fs.unlinkSync(path.join(root, file));
    fs.rmdirSync(path.join(root, 'src'));
    if (!fs.readdirSync(root).length) fs.rmdirSync(root);
  }
  console.log('PASS Monaco + zan-lsp over stdio: incremental changes, completion, signature selection, cross-file definition and navigation to unsaved generated methods, constructors, new calls, extracted methods, semantic rename, stale disk checks, grouped undo/redo and save-all conflicts');
}
module.exports = { start };
if (require.main === module) run().catch(e => { console.error(e); process.exitCode = 1; });
