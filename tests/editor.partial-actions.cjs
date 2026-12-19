// Runner for the isolated editor.semantic-parity.ps1 fixture: --prepare, --desktop, --verify.
// Exercise the real code-action widget and F2 dialog. No substituted command, provider or RPC.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');
const [mode, root, output, scenario, assets] = process.argv.slice(2);
const sdk = path.resolve(__dirname, '../bin/sdk');
const tool = name => path.join(sdk, 'toolchain', name + '.exe');
const read = name => fs.readFileSync(path.join(root, name));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const save = (name, data) => fs.writeFileSync(path.join(output, name), JSON.stringify(data, null, 2) + '\n');
const load = name => JSON.parse(fs.readFileSync(path.join(output, name), 'utf8'));
assert.ok(['--prepare', '--desktop', '--verify'].includes(mode));
assert.ok(['actions', 'partial-actions'].includes(scenario));
assert.ok(['packaged', 'source'].includes(assets));
assert.match(path.basename(root), /^zan-semantic-[a-f0-9]{32}$/);
assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(require('node:os').tmpdir()));
assert.equal(read('.test/owner').toString(), path.basename(root).slice(-32));
assert.equal(path.basename(output), scenario);
assert.match(path.basename(path.dirname(output)), new RegExp(`^semantic-parity-${assets}-[a-f0-9]{32}$`));

const ledger = 'src/Ledger.zan', sibling = 'src/Ledger.More.zan';
const product = 'src/Product.zan', more = 'src/Product.More.zan', caller = 'src/Page.zan';
const project = 'name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n';
const files = {
  'src/App.zan': 'class App { public static void Main() { Page page = new Page(); page.Run(new Product()); } }\n',
  'src/ISink.zan': 'public interface ISink { void Save(); }\n',
  [ledger]: 'public partial class Ledger {\n}\n',
  [sibling]: '// Additional members\n',
  [product]: `public partial class Product {
    public int Pick(int id) { return id; }
}
`,
  [more]: `public partial class Product {
    public string Pick(string code) { return code; }
    public int Get() { return 1; }
}
`,
  [caller]: `class Page {
    public void Run(Product p) {
        int number=p.Pick(1);
        string text=p.Pick("x");
    }
}
`
};
const needsSave = files[ledger].replace('Ledger {', 'Ledger : ISink {');
const implemented = files[sibling] + 'public partial class Ledger {\n    public void Save() {}\n}\n';
const needsMethod = files[caller].replace('    }\n', '        Missing(p.Get());\n    }\n');
const returnsString = files[more].replace('int Get() { return 1;', 'string Get() { return "x";');
const host = {
  exe: hash(read('bin/ZanAgent.exe')), web: hash(read('bin/web_assets.bin')),
  sdk: fs.readFileSync(path.join(sdk, 'VERSION'), 'utf8').trim(),
  compiler: hash(fs.readFileSync(tool('zanc'))), lsp: hash(fs.readFileSync(tool('zan-lsp'))),
  runner: hash(fs.readFileSync(__filename))
};
function disk() {
  const result = {};
  for (const [name, text] of Object.entries({'zan.proj': project, ...files})) {
    const bytes = read(name);
    assert.ok(bytes.equals(Buffer.from(text)), `Changed disk bytes: ${name}`);
    result[name] = hash(bytes);
  }
  assert.deepEqual(fs.readdirSync(path.join(root, 'src')).sort(), Object.keys(files).map(f => path.basename(f)).sort());
  return result;
}

// Only compile copies, before startup or after shutdown. The live project must never be saved.
function compile(cases, name, edits, diagnostic) {
  const dir = path.join(root, '.test', 'check');
  fs.mkdirSync(path.join(dir, 'src'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'zan.proj'), project);
  for (const [file, original] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), edits[file] ?? original);
  const temp = path.join(root, '.test/temp'), profile = path.join(root, '.test/profile');
  const run = spawnSync(tool('zanc'), ['src', '--check-only', '--auto-stdlib', '--pkg-dir', path.join(sdk, 'packages'),
    '--package-project', dir], {cwd: dir, windowsHide: true, timeout: 60000, encoding: 'utf8',
    env: {...process.env, TEMP: temp, TMP: temp, HOME: profile, USERPROFILE: profile,
      APPDATA: path.join(root, '.test/appdata'), LOCALAPPDATA: path.join(root, '.test/localdata'),
      ZAN_HOME: sdk, ZAN_SDK_PATH: sdk, ZAN_TOOLCHAIN_DIR: path.dirname(tool('zanc')),
      ZAN_STDLIB_DIR: path.join(sdk, 'stdlib'), ZAN_PACKAGES_PATH: path.join(sdk, 'packages'),
      ZAN_BUILD_CACHE: '0', ZAN_RUNTIME_CACHE_DIR: path.join(root, '.test/rt_cache')}});
  if (run.error) throw run.error;
  const log = run.stdout + run.stderr;
  const pass = diagnostic ? run.status === 1 && diagnostic.test(log) : run.status === 0;
  cases.push({name, exit: run.status, pass, edits, log});
  console.log(pass ? 'PASS' : 'FAIL', 'zanc', name, run.status);
}
if (mode === '--prepare') {
  assert.ok(read('bin/ZanAgent.exe').includes(read('bin/web_assets.bin')), 'EXE and assets differ');
  for (const [file, text] of Object.entries({'zan.proj': project, ...files}))
    fs.writeFileSync(path.join(root, file), text, {flag: 'wx'});
  const cases = [];
  compile(cases, 'original', {});
  compile(cases, 'missing-interface', {[ledger]: needsSave}, /\[E1015\].*ISink\.Save/);
  compile(cases, 'implemented-in-sibling', {[ledger]: needsSave, [sibling]: implemented});
  compile(cases, 'duplicate-implementation', {
    [ledger]: needsSave.replace('\n}', '\n    public void Save() {}\n}'), [sibling]: implemented
  }, /\[E1000\].*duplicate method 'Save'/);
  compile(cases, 'missing-method', {[caller]: needsMethod}, /\[S0114\].*Missing/);
  compile(cases, 'wrong-overload', {[caller]: files[caller].replace('int number', 'string number')},
    /\[S0110\].*'int'.*'number'.*'string'/);
  // Remove only our compiler inputs so the project index cannot see a second copy.
  for (const name of ['zan.proj', ...Object.keys(files)]) fs.unlinkSync(path.join(root, '.test/check', name));
  save('compiler.json', {host, assets, files, disk: disk(), cases});
  assert.ok(cases.every(c => c.pass), 'Compiler controls failed');
  return;
}
const meta = load('compiler.json');
assert.deepEqual(meta.host, host);
assert.equal(meta.assets, assets);
assert.deepEqual(meta.disk, disk());
assert.ok(meta.cases.length === 6 && meta.cases.every(c => c.pass));
if (mode === '--verify') {
  const actual = load('report.json'), cases = [];
  assert.deepEqual(actual.host, host);
  for (const [name, snapshot] of Object.entries(actual.generated)) compile(cases, name, snapshot);
  save('after.json', {host, disk: disk(), cases});
  assert.deepEqual(Object.keys(actual.generated).sort(), ['interface', 'method', 'rename']);
  assert.ok(cases.every(c => c.pass), 'Generated Monaco buffers failed compiler verification');
  return;
}

const report = {host, scenario, assets, scripts: {}, stages: [], rpc: [], generated: {}, errors: []};
const required = ['editor.js', 'zan-actions.js', 'zan-relations.js', 'zan-workspace.js'];
function observe(page) {
  const pending = new Set(), requests = new Map();
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', req => {
    if (!req.url().endsWith('/api/rpc') || req.method() !== 'POST') return;
    const {method, params} = req.postDataJSON();
    if (!/^wb_lsp_(open|change|prepare_rename|rename|code_actions|save|save_batch)$/.test(method)) return;
    const {path, documentVersion, newName, op} = typeof params === 'string' ? JSON.parse(params) : params;
    if (method === 'wb_lsp_save_batch' && op !== 'save') return;
    const item = {method, path, documentVersion, newName};
    report.rpc.push(item);
    requests.set(req, item);
  });
  page.on('response', response => {
    const req = response.request(), name = path.basename(new URL(req.url()).pathname);
    const task = (async () => {
      if (req.resourceType() === 'script' && required.includes(name)) {
        const bytes = await response.body();
        assert.ok(assets === 'source' ? bytes.equals(fs.readFileSync(path.resolve(__dirname, '../web', name))) :
          read('bin/web_assets.bin').includes(bytes.map(b => b ^ 0xa5)), 'Unexpected script ' + name);
        report.scripts[name] = hash(bytes);
      }
      const item = requests.get(req);
      if (!item) return;
      const reply = await response.json();
      Object.assign(item, {ok: reply.ok, error: reply.error, version: reply.version,
        prepared: !!reply.result, files: reply.files?.map(f => ({path: f.path, count: f.edits.length}))});
    })().catch(e => report.errors.push(e.message));
    pending.add(task);
    task.finally(() => pending.delete(task));
  });
  return () => Promise.all([...pending]);
}

async function exercise(page, url, drain) {
  page.setDefaultTimeout(12000);
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ?
    route.continue() : route.abort());
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => window.ZanEditor?.getActivePath() === 'src/App.zan' &&
    window.monaco?.editor.getEditors()[0]?.getModel());
  await page.locator('#btnModeEditor').click();
  await page.locator('#lspStatusBadge.lsp-ready').waitFor({state: 'attached', timeout: 45000});
  const info = report.workspace = await page.evaluate(async () => {
    const {rootPath, sdkRoot, zancPath, lspPath} = await zan.invoke('wb_workspace_info', {});
    const {warmed, running, workspaceRoot} = await zan.invoke('wb_lsp_status', {});
    return {rootPath, sdkRoot, zancPath, lspPath, warmed, running, workspaceRoot};
  });
  assert.ok(info.running && info.warmed);
  for (const [got, want] of [[info.rootPath, root], [info.workspaceRoot, root], [info.sdkRoot, sdk],
    [info.zancPath, tool('zanc')], [info.lspPath, tool('zan-lsp')]])
    assert.equal(fs.realpathSync(got).toLowerCase(), fs.realpathSync(want).toLowerCase());
  await drain();
  for (const name of required) assert.ok(report.scripts[name], `Missing loaded script: ${name}`);

  const ids = {}, expected = {...files};
  const key = k => page.keyboard.press(k);
  const shot = name => page.screenshot({path: path.join(output, name + '.png')});
  const active = p => page.waitForFunction(p => ZanEditor.getActivePath() === p, p);
  for (const p of Object.keys(files)) {
    if (p !== 'src/App.zan') await page.evaluate(p => ZanEditor.openFile(p), p);
    await active(p);
    ids[p] = await page.evaluate(() => monaco.editor.getEditors()[0].getModel().id);
  }
  assert.equal(new Set(Object.values(ids)).size, Object.keys(ids).length);
  const indexed = () => page.waitForFunction(want =>
    Object.entries(want).every(([p, text]) => ZanRelations.sourceOf(p) === text), expected);
  const focus = () => page.waitForFunction(() => monaco.editor.getEditors()[0].hasTextFocus());
  const place = async (p, needle) => {
    if (await page.evaluate(() => ZanEditor.getActivePath()) !== p)
      await page.locator(`#editorTabsBar .editor-tab[data-path="${p}"]`).click();
    await active(p);
    await page.evaluate(({id, needle}) => {
      const ed = monaco.editor.getEditors()[0], m = ed.getModel(), text = m.getValue();
      if (m.id !== id || !text.includes(needle) || text.indexOf(needle) !== text.lastIndexOf(needle))
        throw Error('Ambiguous test position: ' + needle);
      ed.setPosition(m.getPositionAt(text.indexOf(needle) + 1));
      ed.revealPositionInCenterIfOutsideViewport(ed.getPosition());
      ed.focus();
    }, {id: ids[p], needle});
    await focus();
  };
  const snapshot = () => page.evaluate(ids => {
    const ed = monaco.editor.getEditors()[0], models = {}, versions = {}, dirty = [];
    for (const [p, id] of Object.entries(ids)) {
      const m = monaco.editor.getModels().find(m => m.id === id);
      if (!m || m.isDisposed()) throw Error('Missing original model: ' + p);
      models[p] = m.getValue();
      versions[p] = m.getVersionId();
      if (ZanEditor.isFileDirty(p)) dirty.push(p);
    }
    return {models, versions, dirty, active: ZanEditor.getActivePath(), selection: ed.getSelection(),
      model: ed.getModel().id, focus: ed.hasTextFocus()};
  }, ids);
  async function check(stage, p) {
    const state = await snapshot();
    const {models, ...details} = state;
    report.stages.push({stage, ...details});
    assert.equal(state.active, p, stage);
    assert.equal(state.model, ids[p], stage);
    assert.deepEqual(models, expected, stage);
    assert.deepEqual(state.dirty, Object.keys(files).filter(k => expected[k] !== files[k]), stage);
    assert.deepEqual(disk(), meta.disk);
    return state;
  }
  async function edit(p, text) {
    await page.evaluate(({id, text}) => {
      const ed = monaco.editor.getEditors()[0], model = ed.getModel();
      if (model.id !== id) throw Error('Unexpected edit target');
      ed.pushUndoStop();
      if (!ed.executeEdits('partial-actions', [{range: model.getFullModelRange(), text}])) throw Error('Edit rejected');
      ed.pushUndoStop();
    }, {id: ids[p], text});
    expected[p] = text;
    await check('manual-edit', p);
  }
  async function undo(p, restore) {
    await focus();
    await key('Control+z');
    Object.assign(expected, restore);
    await page.waitForFunction(text => monaco.editor.getEditors()[0].getValue() === text, expected[p]);
    await check('single-undo', p);
    await indexed();
  }
  await indexed();
  await check('opened', caller);

  const action = title => page.locator('.action-widget').getByText(title, {exact: true});
  async function menu(p, needle, title) {
    await place(p, needle);
    await key('Control+.');
    const item = action(title);
    await item.waitFor();
    // Monaco keeps a pointer shield over keyboard-opened menus until the first
    // pointer move. Playwright's click waits for hit testing before moving.
    const box = await item.boundingBox();
    assert.ok(box, title);
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.locator('.context-view-pointerBlock').waitFor({state: 'hidden'});
    return item;
  }
  async function stale(name, p, needle, title, other, text) {
    const item = await menu(p, needle, title);
    const before = await check(name + '-menu', p);
    await shot(name + '-menu');
    // The capture listener changes only the other live Monaco buffer. The same pointer
    // event still selects the real menu item, before the normal index debounce runs.
    await item.evaluate((el, {id, text, other}) => {
      delete window.pendingPartEdit;
      const row = el.closest('.monaco-list-row') || el;
      row.addEventListener('pointerdown', () => {
        const m = monaco.editor.getModels().find(m => m.id === id);
        const old = m.getValue();
        m.pushStackElement();
        m.pushEditOperations(null, [{range: m.getFullModelRange(), text}], () => null);
        m.pushStackElement();
        window.pendingPartEdit = {pending: ZanRelations.sourceOf(other) === old && old !== text,
          dirty: ZanEditor.isFileDirty(other), version: m.getVersionId(), menu: row.isConnected};
      }, {capture: true, once: true});
    }, {id: ids[other], text, other});
    await item.click();
    expected[other] = text;
    const pending = await page.evaluate(() => window.pendingPartEdit);
    report.stages.push({stage: name + '-pending', pending});
    assert.ok(pending?.pending && pending.dirty && pending.menu, 'Sibling must change while the menu is open');
    assert.equal(pending.version, before.versions[other] + 1);
    await item.waitFor({state: 'hidden'});
    const notice = name === 'interface' ? '代码已变化，请重新按 Ctrl+.' : '代码已变化，请在调用处重新按 Ctrl+.';
    await page.waitForFunction(({id, version, notice}) => {
      const model = monaco.editor.getModels().find(m => m.id === id);
      return model.getVersionId() !== version ||
        document.querySelector('#workbenchToast:not([hidden])')?.textContent === notice;
    }, {id: ids[p], version: before.versions[p], notice});
    const after = await check(name + '-stale', p);
    assert.deepEqual(after.versions, {...before.versions, [other]: pending.version});
    assert.deepEqual(after.selection, before.selection);
    await page.locator('#workbenchToast').filter({hasText: notice}).waitFor();
    await shot(name + '-stale');
    await focus();
    await indexed();
    assert.deepEqual((await check(name + '-indexed', p)).versions, after.versions);
    console.log('PASS', name, 'stale menu rejected with pending unsaved sibling');
  }
  async function generate(name, p, needle, title, signature) {
    const item = await menu(p, needle, title);
    const original = expected[p], before = await check(name + '-fresh-menu', p);
    await item.click();
    await item.waitFor({state: 'hidden'});
    await page.waitForFunction(text => monaco.editor.getEditors()[0].getValue() !== text, original);
    const text = (await snapshot()).models[p];
    const prefix = original.slice(0, original.lastIndexOf('}'));
    assert.ok(text.startsWith(prefix) && text.endsWith('}\n'), 'Original class must be intact');
    assert.match(text.slice(prefix.length, -2), signature);
    expected[p] = text;
    await focus();
    const generated = await check(name + '-generated', p);
    assert.equal(generated.versions[p], before.versions[p] + 1);
    report.generated[name] = generated.models;
    await shot(name + '-generated');
    await undo(p, {[p]: original});
    console.log('PASS', name, 'inserted once and undone without losing manual edits');
  }

  // Initially the additional file is an open comment-only buffer. The class is split
  // only after the existing single-declaration quick fix has been offered.
  await place(ledger, 'Ledger');
  await edit(ledger, needsSave);
  const implement = '实现接口方法（1 项）';
  await stale('interface', ledger, 'Ledger', implement, sibling, implemented);
  await place(sibling, 'Save');
  await undo(sibling, {[sibling]: files[sibling]});
  await generate('interface', ledger, 'Ledger', implement,
    /^\s*public void Save\(\) \{\s*throw new System\.Exception\("TODO Ledger\.Save"\);\s*\}\s*$/);
  await undo(ledger, {[ledger]: files[ledger]});

  await place(caller, 'Run');
  await edit(caller, needsMethod);
  const method = '生成方法 Page.Missing';
  await stale('method', caller, 'Missing', method, more, returnsString);
  await generate('method', caller, 'Missing', method,
    /^\s*private void Missing\(string arg1\) \{\s*throw new System\.Exception\("TODO Page\.Missing"\);\s*\}\s*$/);
  await undo(caller, {[caller]: files[caller]});
  await place(more, 'Get()');
  await undo(more, {[more]: files[more]});

  // Keep a real dirty buffer in the other part. Require a native proposal and
  // a precise local refusal, not an unavailable server or a generic error.
  const app = 'src/App.zan';
  const dialog = page.locator('#extractDialog[open]');
  async function rename(p, needle, replacement, blocked) {
    await place(p, needle);
    const step = 'F2-' + replacement, before = await check(step + '-before', p);
    const start = report.rpc.length;
    await key('F2');
    await dialog.waitFor();
    const word = needle.match(/^\w+/)[0];
    assert.equal(await page.locator('#extractTitle').innerText(), '重命名 ' + word);
    const input = page.locator('#extractName');
    assert.equal(await input.inputValue(), word);
    await input.fill(replacement);
    await key('Enter');
    await page.waitForFunction(() => document.querySelector('#extractMessage.error') ||
      document.querySelector('#extractApply')?.textContent === '应用重命名');
    await drain();
    const message = await page.locator('#extractMessage').innerText();
    report.stages.push({stage: step + '-result', message});
    await shot(step);
    const rpc = report.rpc.slice(start);
    const prep = rpc.find(r => r.method === 'wb_lsp_prepare_rename' && r.path === p);
    const plan = rpc.find(r => r.method === 'wb_lsp_rename' && r.path === p && r.newName === replacement);
    assert.ok(prep?.ok && prep.prepared && prep.documentVersion > 0, message);
    assert.ok(plan?.ok && plan.files?.length && plan.documentVersion === prep.documentVersion, message);
    const preview = await check(step + '-preview', p);
    assert.deepEqual(preview.versions, before.versions);
    assert.deepEqual(preview.selection, before.selection);
    if (blocked) {
      assert.match(message, /本地索引无法确认此声明/);
      assert.equal(await page.locator('#extractMessage.error').count(), 1);
      assert.equal(await page.locator('#extractPreview .rename-file').count(), 0);
      assert.equal(await page.locator('#extractApply').innerText(), '预览修改');
      assert.equal(await input.inputValue(), replacement);
      await key('Escape');
      await dialog.waitFor({state: 'hidden'});
      await focus();
      const after = await check(step + '-cancel', p);
      assert.deepEqual(after.versions, before.versions);
      assert.deepEqual(after.selection, before.selection);
    } else {
      assert.match(message, /2 个文件 · 2 处修改/);
      assert.equal(await page.locator('#extractPreview .rename-file').count(), 2);
      await key('Enter');
      await dialog.waitFor({state: 'hidden'});
      await focus();
      expected[caller] = files[caller].replace('Run(', replacement + '(');
      expected[app] = files[app].replace('.Run(', '.' + replacement + '(');
      report.generated.rename = (await check(step + '-apply', p)).models;
      await undo(p, {[caller]: files[caller], [app]: files[app]});
    }
    console.log('PASS', step, blocked ? 'partial rename refused, cancelled with inputs intact' : 'two-file rename and grouped undo');
  }
  await edit(more, files[more] + '// keep unsaved input\n');
  await indexed();
  await rename(caller, 'Run(', 'RunReport', false);
  await rename(product, 'Pick(int', 'PickNumber', true);
  await rename(caller, 'Pick("x")', 'PickText', true);
  await rename(more, 'Product', 'OtherProduct', true);
  await place(more, 'Get()');
  await undo(more, {[more]: files[more]});
  assert.deepEqual(expected, files);
  await check('all-clean', more);
  await drain();
  assert.deepEqual(report.errors, []);
  assert.ok(!report.rpc.some(r => r.method.startsWith('wb_lsp_save')), 'Unexpected save during refactoring');
}

async function main() {
  let url;
  const deadline = Date.now() + 25000;
  while (!url && Date.now() < deadline) {
    if (fs.existsSync(path.join(root, 'out.log')))
      url = read('out.log').toString().match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1];
    if (!url) await sleep(35);
  }
  assert.ok(url, 'Missing isolated workbench endpoint');
  const browser = await require('playwright-core').chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}, serviceWorkers: 'block'});
    const drain = observe(page);
    try {
      await exercise(page, url, drain);
    } catch (e) {
      await page.screenshot({path: path.join(output, 'failure.png')}).catch(() => {});
      throw e;
    }
  } finally {
    await browser.close();
  }
}
main().catch(e => {
  report.failure = e.stack;
  console.error(e);
  process.exitCode = 1;
}).finally(() => save('report.json', report));
