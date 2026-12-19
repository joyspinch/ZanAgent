'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const puppeteer=require('puppeteer-core');

test('package panel with local and catalog fixtures and simulated native picker events',async t=>{
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  const web=file=>join(__dirname,'../web',file);
  const html=readFileSync(web('index.html'),'utf8');
  const markup=html.slice(html.indexOf('<div id="modalPkgMgr"'),html.indexOf('<dialog id="ideHub"'));
  await page.setRequestInterception(true);
  page.on('request',req=>req.respond({status:200,contentType:'text/html',body:'<!doctype html>'}));
  await page.goto('http://127.0.0.1/');
  await page.setContent(`<button id="btnZanPkgMgr">依赖包</button>${markup}`);
  for(const css of ['style.css','zan-package-panel.css']) await page.addStyleTag({path:web(css)});
  for(const js of ['zan-bridge.js','zan-package-panel.js']) await page.addScriptTag({path:web(js)});
  await page.evaluate(()=>{
    window.calls=[];window.project='p1';
    const expires=Math.floor(Date.now()/1000)+3600;
    const trial={name:'Demo.Charts',version:'1.0.0',ok:true,status:'trial',existing:true,expires};
    const expired={name:'Old.Tools',version:'1.2',ok:false,status:'expired',existing:true,expires:expires-7200};
    const local={ok:true,available:['Shared.Tools'],shared:['Shared.Tools'],installed:[trial.name,expired.name],licenses:[trial,expired],
      projectRoot:'C:\\app',packagesDir:'C:/sdk/packages',sharedPackagesDir:'C:/packages'};
    const catalog=window.catalog=[{...trial,pricing:'paid',author:'ChartVendor',purchase:'https://example.com/buy',summary:'<img src=x>',
      license:'Commercial',publisherId:'a'.repeat(64),dependencies:['Zan.Json@1.0.0'],details:'https://example.com/fake'},
      {...expired,pricing:'paid',purchase:'javascript:alert(1)'},{name:'Zan.Free',version:'1.0.0',publisherId:'official',
        license:'MIT',pricing:'free',downloadable:true,dependencies:[]}];
    ZanPackagePanel.mount(async(method,params)=>{
      calls.push({method,params});
      if(params==='zan_pkg_list') return structuredClone(local);
      if(params==='zan_pkg_search') return {ok:true,packages:structuredClone(catalog)};
      if(params==='zan_pkg_install:Shared.Tools') {local.installed.push('Shared.Tools');return {ok:true};}
      if(method==='wb_package_review') {
        const {action,name,root}=JSON.parse(params);
        if(action==='forget') return {ok:true};
        if(action==='confirm') {
          if(window.stale) return {ok:false,error:'发行版本已变化，请重新预览'};
          local.installed.push(name);
          return {ok:true,added:['Other.Tools',name],requiresLicense:[name]};
        }
        const dep={name:'Other.Tools',version:'1.0.0',author:'Tools Studio',license:'MIT',pricing:'free',
          publisherId:'a'.repeat(64),trusted:false,source:'github:tools/core#main',gitCommit:'1'.repeat(40),
          integrity:'sha256:'+'f'.repeat(64),dependencies:[]};
        return {ok:true,root,name,revision:'reviewed',blocked:local.installed.includes(name)?'工程版本冲突，未覆盖':'',
          items:[dep,{...dep,name,author:'报告工作室',source:'github:reports/sheets#main',pricing:'paid',license:'Commercial',
            purchase:'https://example.org/buy',publisherId:'b'.repeat(64),gitCommit:'2'.repeat(40),integrity:'sha256:'+'e'.repeat(64),
            dependencies:['Other.Tools@1.0.0'],localIntegrity:local.installed.includes(name)?'sha256:'+'0'.repeat(64):''}]};
      }
      if(method==='wb_package_license_pick') {window.pick=JSON.parse(params);return {ok:true};}
      if(method==='wb_package_license_apply' && params==='single-use') {
        trial.status='paid';trial.expires=0;return {ok:true};
      }
      return {ok:false};
    },()=>project);
  });
  const click=id=>page.click('#'+id),text=id=>page.$eval('#'+id,n=>n.textContent);
  const press=async label=>page.evaluate(label=>{
    const btn=[...document.querySelectorAll('#availablePkgList button,.pkg-review-actions button')].find(b=>b.textContent===label);
    if(!btn || btn.disabled) throw Error(label+' unavailable');btn.click();
  },label);
  const focus=()=>page.evaluate(()=>document.activeElement.id);
  const notify=ticket=>page.evaluate(ticket=>__zan_event_dispatch('package_grant_picked',{id:pick.id,ticket}),ticket);
  const count=method=>page.evaluate(method=>calls.filter(c=>c.method===method).length,method);
  await click('btnZanPkgMgr');assert.equal(await focus(),'pkgSearchInput');
  await page.click('#availablePkgList .btn-install-pkg');assert.match(await text('installedPkgList'),/Shared.Tools/);
  await click('btnPackageGrants');
  assert.match(await text('availablePkgList'),/即将到期.*不能正式发布.*已过期/);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.params==='zan_pkg_search')),false);
  await click('btnPackageCenter');
  assert.equal(await page.$$eval('#availablePkgList img',nodes=>nodes.length),0);
  assert.deepEqual(await page.$$eval('#availablePkgList a',nodes=>nodes.map(n=>n.hostname)),['example.com']);
  await page.select('#pkgPricing','free');assert.doesNotMatch(await text('availablePkgList'),/Charts/);
  await press('详情');
  assert.match(await text('availablePkgList'),/许可协议 MIT/);
  assert.ok(await page.$('.pkg-detail a[href="https://www.zanlang.top/zh-cn/publishers/official/"]'));
  await press('关注版本变化');
  await page.evaluate(()=>{catalog[2].version='1.1.0';});
  await click('btnRefreshPackages');
  await page.waitForSelector('.pkg-state.warn:not([hidden])',{visible:true});
  await press('详情');
  assert.match(await text('availablePkgList'),/上次查看 1\.0\.0/);
  assert.equal(await page.$('.pkg-state.warn:not([hidden])'),null);
  await press('取消关注');
  await press('收起');
  await page.select('#pkgPricing','paid');await page.type('#pkgSearchInput','chartvendor');
  assert.doesNotMatch(await text('availablePkgList'),/Old.Tools/);
  await press('详情');
  assert.deepEqual(await page.$$eval('.pkg-detail a',nodes=>nodes.map(n=>n.href)),[
    'https://www.zanlang.top/zh-cn/packages/Zan.Json/#v1.0.0',
    'https://www.zanlang.top/zh-cn/packages/Demo.Charts/',
    'https://www.zanlang.top/zh-cn/publishers/'+'a'.repeat(64)+'/']);
  assert.equal(await page.$('.btn-install-pkg'),null);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.params.startsWith('zan_pkg_download:'))),false);
  await page.setViewport({width:360,height:640});
  assert.ok(await page.$eval('#modalPkgMgr .modal-body',node=>node.scrollWidth<=node.clientWidth));
  await page.setViewport({width:900,height:720});
  await press('管理授权');assert.match(await text('availablePkgList'),/试用中/);
  page.once('dialog',dialog=>dialog.dismiss());await press('替换授权');
  assert.equal(await count('wb_package_license_pick'),0);
  const replace=async()=>{page.once('dialog',dialog=>dialog.accept());await press('替换授权');};
  await replace();await notify('');assert.equal(await count('wb_package_license_apply'),0);
  await replace();
  assert.deepEqual(await page.evaluate(()=>({...pick,id:''})),{id:'',root:'C:/app',name:'Demo.Charts',version:'1.0.0',replace:true});
  await notify('single-use');await notify('single-use');
  assert.equal(await count('wb_package_license_apply'),1);
  assert.match(await text('availablePkgList'),/永久有效.*正式授权/);
  await page.setViewport({width:360,height:640});
  assert.equal(await page.$eval('#modalPkgMgr .modal-body',node=>node.scrollWidth<=node.clientWidth),true);
  await replace();await page.evaluate(()=>{window.project='p2';});await notify('late');
  assert.equal(await count('wb_package_license_apply'),1);
  await page.keyboard.press('Escape');assert.equal(await focus(),'btnZanPkgMgr');
  await page.evaluate(()=>catalog.push({name:'Demo.Reports',version:'1.0.0',pricing:'paid',reviewable:true}));
  await click('btnZanPkgMgr');await click('btnPackageCenter');await page.type('#pkgSearchInput','reports');
  const reviews=()=>page.evaluate(()=>calls.filter(c=>c.method==='wb_package_review').map(c=>JSON.parse(c.params)));
  await press('预览安装');
  assert.deepEqual(await reviews(),[{action:'preview',name:'Demo.Reports',root:'C:/app'}]);
  assert.deepEqual(await page.$$eval('.pkg-plan input',nodes=>nodes.map(n=>n.checked)),[false,false]);
  assert.match(await text('availablePkgList'),/Other.Tools@1.0.0.*Demo.Reports@1.0.0.*付费.*example.org/);
  assert.ok(await page.$eval('#modalPkgMgr .modal-body',node=>node.scrollWidth<=node.clientWidth));
  assert.ok(await page.$eval('.pkg-confirm',node=>{
    const box=node.getBoundingClientRect();
    return document.elementFromPoint(box.x+5,box.y+5)===node && box.right<=innerWidth && box.bottom<=innerHeight;
  }));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.review),'Demo.Reports');
  assert.equal(await page.$eval('#pkgSearchInput',n=>n.value),'reports');
  await page.setViewport({width:940,height:820});
  await press('预览安装');await page.click('.pkg-pin input[value="Demo.Reports"]');
  if(process.env.ZAN_PACKAGE_SHOTS)
    await page.screenshot({path:join(process.env.ZAN_PACKAGE_SHOTS,'agent-package-review.png')});
  await page.evaluate(()=>{window.stale=true;document.querySelector('.pkg-confirm').click();});
  assert.match(await text('pkgInstallStatusBox'),/重新预览/);
  assert.deepEqual((await reviews()).at(-1),{action:'confirm',name:'Demo.Reports',root:'C:/app',revision:'reviewed',remember:['Demo.Reports']});
  await press('预览安装');
  await page.evaluate(()=>{window.stale=false;const btn=document.querySelector('.pkg-confirm');btn.click();btn.click();});
  assert.equal((await reviews()).filter(r=>r.action==='confirm').length,2);
  assert.deepEqual((await reviews()).at(-1).remember,[]);
  assert.match(await text('pkgInstallStatusBox'),/已安装.*授权管理/);
  await press('核对版本');
  assert.match(await text('availablePkgList'),/保留已有版本.*本地记录.*冲突/);
  assert.equal(await page.$('.pkg-plan input,.pkg-confirm'),null);
  await press('返回列表');
  page.once('dialog',dialog=>dialog.dismiss());await click('pkgForget');
  assert.equal((await reviews()).at(-1).action,'preview');
  page.once('dialog',dialog=>dialog.accept());await click('pkgForget');
  assert.deepEqual((await reviews()).at(-1),{action:'forget',root:'C:/app'});
  assert.equal(await focus(),'pkgForget');
  await page.evaluate(()=>catalog.push({name:'Demo.Reports2',version:'1.0.0',pricing:'free',reviewable:true}));
  await click('btnRefreshPackages');await press('预览安装');
  const before=await reviews();
  await page.evaluate(()=>{window.project='p3';document.querySelector('.pkg-confirm').click();});
  assert.deepEqual(await reviews(),before);
  assert.match(await text('pkgInstallStatusBox'),/工程已切换/);
  assert.deepEqual(errors,[]);
});
