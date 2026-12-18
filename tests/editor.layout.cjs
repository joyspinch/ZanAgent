const assert = require('node:assert/strict');
module.exports = async function verifyLayout(page) {
  const click=id=>page.locator('#'+id).click();
  const shot=async name=>{if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/'+name+'.png',clip:{x:0,y:0,width:page.viewportSize().width,height:Math.min(page.viewportSize().height,420)}})};
  await click('btnModeEditor');
  await page.waitForTimeout(550);
  for(const width of [1600,1366,1280,1121,1024,940,900,760,600,480,390]) {
    await page.setViewportSize({width,height:820});
    await page.waitForTimeout(140);
    const issues=await page.evaluate(()=>{
      document.getElementById('currentProjectBadge').textContent='ZanWorkbench项目长名称'.repeat(9);
      const nodes=[...document.querySelectorAll('.app-header-main button,.app-header-main .app-brand,.editor-actions-bar > button')].filter(n=>n.offsetWidth);
      const problems=[];
      for(const [i,node] of nodes.entries()) {
        const a=node.getBoundingClientRect();
        if(a.left<0 || a.right>innerWidth+1) problems.push([node.id,'outside',a.left,a.right]);
        for(const other of nodes.slice(i+1)) {
          const b=other.getBoundingClientRect();
          if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1) problems.push([node.id,other.id]);
        }
      }
      return problems;
    });
    await shot('header'+width);
    assert.deepEqual(issues,[],width+'px '+JSON.stringify(issues));
  }
  await page.setViewportSize({width:1366,height:820});
  const grip=name=>page.locator(`.pane-grip[data-pane="${name}"]`);
  async function resize(name,px,axis='width'){
    const bar=grip(name);await bar.waitFor();
    const el=page.locator('#'+await bar.getAttribute('aria-controls'));
    const before=(await el.boundingBox())[axis];
    const box=await bar.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+(axis==='width'?px:0),y+(axis==='height'?px:0),{steps:4});await page.mouse.up();
    const after=(await el.boundingBox())[axis];
    assert.ok(Math.abs(after-before)>Math.abs(px)*.65,`${name} ${before} -> ${after}`);
    return {bar,el,before,after};
  }
  const left=await resize('left',55);await left.bar.press('ArrowRight');
  assert.equal((await left.el.boundingBox()).width,left.after+8);
  await click('btnToggleLeftSidebar');await left.bar.waitFor({state:'hidden'});await click('btnToggleLeftSidebar');
  assert.equal((await left.el.boundingBox()).width,left.after+8);
  const bottom=await resize('bottom',-64,'height');
  await click('btnToggleEditorDrawer');await bottom.bar.waitFor({state:'hidden'});await click('btnToggleEditorDrawer');
  await page.click('[data-dtab=debug]');assert.equal((await bottom.el.boundingBox()).height,bottom.after);
  await resize('stack',30);await resize('watch',-45);
  await bottom.bar.dblclick();await page.click('[data-dtab=problems]');
  assert.equal((await bottom.el.boundingBox()).height,bottom.before);
  await click('btnToggleAiAssist');await resize('ai',-65);await click('btnCloseAiDrawer');
  await click('btnModeWorkbench');await click('btnToggleRightSidebar');await resize('right',-40);
  await resize('composer',-50,'height');await click('btnCloseInspector');
  await click('btnModeDesigner');await resize('palette',-30);await resize('properties',-30);
  await click('btnModeEditor');
  await page.waitForFunction(async expected=>(await zan.invoke('workbenchLayout','read'))?.left===expected,left.after+8);
  await page.evaluate(()=>localStorage.removeItem('zan.panes.v1'));
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(w=>document.querySelector('.sidebar-left')?.offsetWidth===w,left.after+8);
  await click('btnModeEditor');await left.bar.press('Enter');
  assert.equal((await left.el.boundingBox()).width,left.before);
  console.log('PASS dock resizing, keyboard, collapse, double-click reset, debugger, AI, chat, designer and native profile restore');
  await click('btnEditorMore');
  await page.locator('#btnPublishProject').waitFor();
  await shot('headerMenu');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'btnPublishProject');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'btnEditorMore');
  await click('projectDrawerTrigger');
  await page.locator('#topProjRoot').waitFor();
  await shot('headerProject');
  await page.waitForTimeout(100);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'projectDrawerTrigger');
  await click('btnToggleTheme');
  await click('btnModeWorkbench');
  await shot('headerChat');
  await click('btnModeEditor');
  await click('btnOpenCreateProjModal');
  await page.locator('#tplCardGrid button').first().waitFor();
  if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/wizard.png'});
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'btnOpenCreateProjModal');
  console.log('PASS long project names, 11 widths, keyboard and focus, project drawer, theme and templates');
};
