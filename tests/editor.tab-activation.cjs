// Playwright helper for an isolated editor.project fixture. The caller owns the
// host, disk checks and cleanup. Use two visible tabs and an empty sidebar filter.
'use strict';
const assert = require('node:assert/strict');

async function exercise(page, {root, file, other, phase = (_, run) => run()}) {
  assert.match(root, /[\\/]zan-project-check-[a-f0-9]{32}$/);
  assert.notEqual(file, other);
  const normalized = s => s.replaceAll('\\', '/').toLowerCase();
  assert.equal(normalized(await page.evaluate(() => ZanEditor.workspaceRoot())), normalized(root));
  assert.equal(await page.evaluate(() => ZanEditor.hasPendingEdits()), false);
  const key = k => page.keyboard.press(k);
  const editor = await page.evaluateHandle(() => monaco.editor.getEditors().find(
    ed => ed.getDomNode()?.closest('#monacoEditorContainer')));
  const stop = () => editor.evaluate(ed => ed.pushUndoStop());
  const snapshot = () => editor.evaluate(ed => {
    const model = ed.getModel(), s = ed.getSelection();
    return {
      active: ZanEditor.getActivePath(), model: model.id, text: model.getValue(),
      selection: [s.selectionStartLineNumber, s.selectionStartColumn, s.positionLineNumber, s.positionColumn],
      focus: ed.hasTextFocus() && ed.getDomNode().contains(document.activeElement),
      dirty: ZanEditor.isFileDirty(ZanEditor.getActivePath())
    };
  });
  const toggle = page.locator('#btnOpenFilesOnly');
  const sidebar = () => toggle.getAttribute('aria-pressed');
  const initial = await sidebar();
  assert.ok(['true', 'false'].includes(initial));
  try {
    for (const side of [false, true]) {
      const stage = (name, run) => phase(`${side ? 'sidebar' : 'top'}-${name}`, run);
      if (await sidebar() !== String(side)) await toggle.click();
      const target = path => page.locator(side
        ? `#openFilesList [data-path=${JSON.stringify(path)}]`
        : `#editorTabsBar .editor-tab[data-path=${JSON.stringify(path)}] .editor-tab-name`);
      const click = async path => {
        const box = await target(path).boundingBox();
        assert.ok(box && box.width && box.height, `Missing tab ${path}`);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        assert.equal(await page.evaluate(() => ZanEditor.getActivePath()), path);
      };
      await target(file).click();
      await key('Control+Home');
      await stop();
      const base = await snapshot();
      assert.equal(base.active, file);
      assert.ok(base.focus && !base.dirty);
      assert.deepEqual(base.selection, [1, 1, 1, 1]);
      await stage('first-key', () => key('x'));
      await stage('dirty-keys', () => page.keyboard.type('abcdefghij', {delay: 20}));
      await stop();
      await key('Shift+ArrowLeft');
      const edited = {...base, text: 'xabcdefghij' + base.text, dirty: true, selection: [1, 12, 1, 11]};
      assert.deepEqual(await snapshot(), edited);
      for (const repeat of [true, false]) {
        await stage(repeat ? 'same-dirty' : 'rapid-switch', async () => {
          for (let i = 0; i < 10; i++) {
            if (!repeat) await click(other);
            await click(file);
          }
        });
        assert.deepEqual(await snapshot(), edited);
        // No explicit focus() after clicking. The next keystroke must edit
        // the selection in the original model, with its undo history intact.
        await stage(repeat ? 'type-after-click' : 'type-after-switch', async () => {
          await key('z');
          await stop();
          assert.deepEqual(await snapshot(), {...edited, text: 'xabcdefghiz' + base.text, selection: [1, 12, 1, 12]});
          await key('Control+z');
          assert.deepEqual(await snapshot(), edited);
        });
      }
      await stage('undo', async () => {
        for (let i = 0; i < 2 && await page.evaluate(() => ZanEditor.hasPendingEdits()); i++) {
          await key('Control+z');
        }
      });
      assert.deepEqual(await snapshot(), base);
      assert.equal(await page.evaluate(() => ZanEditor.hasPendingEdits()), false);
    }
  } finally {
    await editor.dispose();
    if (await sidebar() !== initial) await toggle.click();
  }
}

// Toggle through the menu, never through storage or the layout class.
async function toggleRows(page, path, checked, via = 'mouse', captureMenu) {
  const row = page.locator(`#editorTabsBar .editor-tab[data-path=${JSON.stringify(path)}]`);
  const menu = page.locator('#tabMenu');
  const item = menu.getByRole('menuitemcheckbox', {name: '展开更多标签行', exact: true});
  if (via === 'mouse') {
    await row.locator('.editor-tab-name').click({button: 'right'});
  } else {
    await row.focus();
    await page.keyboard.press('Shift+F10');
  }
  await item.waitFor({state: 'visible'});
  assert.equal(await item.getAttribute('aria-checked'), String(checked));
  if (captureMenu) await captureMenu(menu);
  if (via === 'mouse') {
    await item.click();
  } else {
    await page.keyboard.press('ArrowDown');
    assert.ok(await item.evaluate(el => el === document.activeElement));
    await page.keyboard.press(via);
  }
  await menu.waitFor({state: 'hidden'});
  if (via !== 'mouse') assert.ok(await row.evaluate(el => el === document.activeElement));
}

module.exports = {exercise, toggleRows};
