// Called after the offline callback test switches to light with a dirty editor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
module.exports = async function checkThemes(page,dir,shot) {
  const pick = selector => page.locator(selector).first();
  const click = selector => pick(selector).click();
  const bg = selector => pick(selector).evaluate(el=>getComputedStyle(el).backgroundColor);
  const toggle = () => click('#btnToggleTheme');
  const saved = dir+'/.test/localdata/ZanWorkbench/theme.txt';
  const waitSaved = async mode => {
    for(let i=0;i<60;i++) {
      if(fs.existsSync(saved) && fs.readFileSync(saved,'utf8')===mode) return;
      await page.waitForTimeout(80);
    }
    assert.fail('Desktop did not save '+mode);
  };
  await waitSaved('light');
  assert.ok(await pick('img.brand-icon').evaluate(el=>el.complete && el.naturalWidth>0 &&
    el.currentSrc===document.querySelector('link[rel=icon]').href));
  const original = await page.evaluate(()=>ed.getValue());
  await click('#btnModeDesigner');
  const preview = await bg('.ds-win-frame');
  assert.equal(await bg('.ds-toolbar'),'rgb(255, 255, 255)');
  await pick('.ds-pal-item').hover();
  await page.waitForTimeout(250);
  assert.equal(await bg('.ds-pal-item'),'rgb(240, 244, 248)');
  await toggle();
  assert.equal(await bg('.ds-toolbar'),'rgb(22, 27, 34)');
  assert.equal(await bg('.ds-win-frame'),preview,'Preview must retain the form theme');
  await waitSaved('dark');
  await toggle();
  await click('#btnModeEditor');
  assert.equal(await page.evaluate(()=>ed.getValue()),original);
  await click('#btnEditorMore');await click('#btnPublishProject');
  await pick('#pubStudioLog').waitFor();
  assert.equal(await bg('#pubStudioLog'),'rgb(243, 245, 248)');
  await click('#btnClosePubModal');
  await click('#btnProjectMap');
  await click('#mapHome');
  const canvas=pick('#mapDrawing svg > rect');
  await canvas.waitFor();
  for (const layout of ['network','layers','radial','matrix']) {
    await pick('#mapLayout').selectOption(layout);
    assert.equal(await canvas.getAttribute('fill'),'#f6f8fc',layout);
  }
  await click('#mapHeat');
  const [download] = await Promise.all([page.waitForEvent('download'),click('#mapExport')]);
  const svg=fs.readFileSync(await download.path(),'utf8');
  assert.match(svg,/代码热点/);
  assert.match(svg,/fill="#f6f8fc"/);
  assert.doesNotMatch(svg,/#0c1520|undefined|var\(--/);
  await click('#mapClose');
  await page.evaluate(()=>{for(let i=0;i<3;i++) document.getElementById('btnToggleTheme').click()});
  await waitSaved('dark');
  await click('#btnProjectMap');
  await canvas.waitFor();
  assert.equal(await canvas.getAttribute('fill'),'#0c1520');
  await click('#mapClose');
  await toggle();await waitSaved('light');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.monaco?.editor?.getEditors()[0]?.getModel());
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  const surface=page.locator('#monacoEditorContainer .monaco-editor-background:visible').first();
  await surface.waitFor();
  assert.equal(await surface.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  await shot('light-reload');
  console.log('PASS icon, live themes, preview isolation, hover, publish log, five graph layouts, exported SVG, rapid toggles, persisted profile and reload');
};
