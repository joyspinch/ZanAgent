// node --test tests/workbench.ux.test.cjs
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readWeb(name) {
  return fs.readFileSync(path.join(__dirname, '../web', name), 'utf8');
}

function makeEl(id, extra = {}) {
  const classes = new Set(extra.classes || []);
  return {
    id,
    hidden: false,
    textContent: '',
    title: '',
    innerHTML: '',
    style: {},
    dataset: {},
    classList: {
      add(...xs) { xs.forEach(x => classes.add(x)); },
      remove(...xs) { xs.forEach(x => classes.delete(x)); },
      toggle(x, on) { if (on === undefined) { if (classes.has(x)) classes.delete(x); else classes.add(x); } else if (on) classes.add(x); else classes.delete(x); },
      contains(x) { return classes.has(x); },
    },
    addEventListener() {},
    setAttribute() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
    ...extra,
  };
}

test('agentFlowBar auto-hides in editor/designer when idle and stays visible when active or in chat', () => {
  const nodes = {
    agentFlowBar: makeEl('agentFlowBar'),
    flowRolePill: makeEl('flowRolePill'),
    flowDetailText: makeEl('flowDetailText'),
    btnModeEditor: makeEl('btnModeEditor'),
    btnModeDesigner: makeEl('btnModeDesigner'),
  };
  const doc = {
    getElementById(id) { return nodes[id] || null; },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const win = { document: doc };
  const ctx = vm.createContext({ window: win, globalThis: win, document: doc, console });
  vm.runInContext(readWeb('app-devtools.js'), ctx, { filename: 'app-devtools.js' });

  const mod = win.ZanAppDevtools.init({
    rpcInvoke: async () => ({ ok: true }),
    showToast() {},
    escapeHtml: s => String(s),
    switchMainMode() {},
    loadLlmArchitectureData: async () => {},
    switchLlmModalTab() {},
    modalLlmConfig: makeEl('modalLlmConfig'),
  });

  // Idle in chat -> visible
  mod.renderLiveFlowBar({ stage: 'idle' }, null, false);
  mod.syncFlowBarVisibility('chat');
  assert.equal(nodes.agentFlowBar.hidden, false);

  // Idle in editor -> hidden
  nodes.btnModeEditor.classList.add('active');
  mod.syncFlowBarVisibility('editor');
  assert.equal(nodes.agentFlowBar.hidden, true);

  // Idle in designer -> hidden
  nodes.btnModeEditor.classList.remove('active');
  nodes.btnModeDesigner.classList.add('active');
  mod.syncFlowBarVisibility('designer');
  assert.equal(nodes.agentFlowBar.hidden, true);

  // Running in designer -> visible
  mod.renderLiveFlowBar({ stage: 'coding', detail: '编写代码中' }, null, true);
  assert.equal(nodes.agentFlowBar.hidden, false);

  // Back to idle in designer -> hidden again
  mod.renderLiveFlowBar({ stage: 'idle' }, null, false);
  assert.equal(nodes.agentFlowBar.hidden, true);
});

test('designer defaults to blank canvas and detects custom markup on disk import', () => {
  const designerSrc = readWeb('designer.js');
  // Blank default canvas on initial load (no pre-populated dashboard widgets)
  assert.match(designerSrc, /const doc = buildTemplate\("blank"\);/);
  assert.doesNotMatch(designerSrc, /const doc = buildTemplate\("dashboard"\);/);

  // Custom markup detection regex covers @keyframes, data-for, data-bind, <script>, <link>
  const m = designerSrc.match(/const hasCustomMarkup\s*=\s*(\/[^;]+\/[a-z]*)\.test\(raw\);/);
  assert.ok(m, 'hasCustomMarkup regex present in designer.js');
  const re = vm.runInNewContext(m[1]);
  assert.equal(re.test('<style>@keyframes pulse {}</style><body><button>OK</button></body>'), true);
  assert.equal(re.test('<body><div data-for="item in items"></div></body>'), true);
  assert.equal(re.test('<body><input data-bind="Title" /></body>'), true);
  assert.equal(re.test('<body><script>console.log(1)</script></body>'), true);
  assert.equal(re.test('<body><link rel="stylesheet" href="a.css" /></body>'), true);
  assert.equal(re.test('<body><div class="row"><button id="btnOk">确定</button></div></body>'), false);
});

test('token usage badge formats prompt cache hit rate and toolbar promotes btnOpenInDesigner', () => {
  const appSrc = readWeb('app.js');
  assert.match(appSrc, /const cachedTok = Number\(ctxTok\.cachedTokensUsed\) \|\| 0;/);
  assert.match(appSrc, /Tokens: \$\{totalTok\.toLocaleString\(\)\} · 缓存 \$\{cachePct\}%/);

  const html = readWeb('index.html');
  const moreIdx = html.indexOf('id="editorMore"');
  const openBtnIdx = html.indexOf('id="btnOpenInDesigner"');
  assert.ok(openBtnIdx > 0, 'btnOpenInDesigner exists in index.html');
  assert.ok(moreIdx > 0, 'editorMore exists in index.html');
  assert.ok(openBtnIdx < moreIdx, 'btnOpenInDesigner is promoted to primary toolbar before editorMore overflow');
});
