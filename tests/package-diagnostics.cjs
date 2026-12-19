// Real zanc diagnostics and editor DOM. The project bridge and picker are simulated.
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync}=require('node:fs');
const {join,resolve,relative}=require('node:path');
const puppeteer=require('puppeteer-core');

function compilerFailure(t) {
  const sdk=resolve(process.env.ZAN_HOME||join(__dirname,'../../zan-lang'));
  mkdirSync(join(sdk,'_scratch'),{recursive:true});
  const root=mkdtempSync(join(sdk,'_scratch','package-diagnostic-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const pkg=join(root,'.zan-packages','Demo.Charts');
  mkdirSync(join(pkg,'src'),{recursive:true});
  writeFileSync(join(pkg,'zan.pkg'),`name = "Demo.Charts"\nversion = "1.0.0"\npricing = "paid"\nlicense_key = "04${'a'.repeat(128)}"\n`);
  writeFileSync(join(pkg,'src','Chart.zan'),'namespace Demo.Charts; public class Chart { public static int Count(){return 42;} }');
  const source='using Demo.Charts; class Program { static int Main(){return Chart.Count()-42;} }';
  writeFileSync(join(root,'App.zan'),source);
  const check=(...flags)=>{
    const exe=join(sdk,'build',process.platform==='win32'?'zanc.exe':'zanc');
    const run=spawnSync(exe,[join(root,'App.zan'),'--auto-stdlib','--package-project',root,'--check-only',...flags],
      {cwd:root,env:{...process.env,ZAN_LICENSE_DIR:join(root,'grants')},encoding:'utf8',timeout:45000});
    assert.ifError(run.error);
    assert.notEqual(run.status,0);
    assert.match(run.stdout+run.stderr,/D0013/);
    return run.stdout+run.stderr;
  };
  return {source,output:check('--diagnostics-format=jsonl'),plain:check()};
}

test('editor routes compiler failures to local grants, rechecks after import and keeps publication manual',async t=>{
  const fixture=compilerFailure(t);
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage(),errors=[];
  page.setDefaultTimeout(9000);
  page.on('pageerror',error=>errors.push(error.message));
  const web=resolve(__dirname,'../web'),origin='http://127.0.0.1';
  await page.setRequestInterception(true);
  page.on('request',req=>{
    const url=new URL(req.url()),path=join(web,url.pathname);
    if(url.origin!==origin || relative(web,path).startsWith('..') || !existsSync(path)) return req.abort();
    if(url.pathname==='/index.html') {
      const html=readFileSync(path,'utf8').replace(/<script src="(zan-bridge|app|designer)\.js"><\/script>/g,'');
      return req.respond({status:200,contentType:'text/html',body:html});
    }
    const type=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.svg')?'image/svg+xml':'application/octet-stream';
    req.respond({status:200,contentType:type,body:readFileSync(path)});
  });
  await page.evaluateOnNewDocument(({source,output})=>{
    const root='D:/Shop';
    window.project='shop';
    window.events={};window.calls=[];
    window.grant={name:'Demo.Charts',version:'1.0.0',status:'missing',ok:false,existing:false,expires:0};
    window.zan={on(name,fn){events[name]=fn;},async invoke(method,params){
      calls.push(method);
      switch(method) {
        case 'wb_lsp_start':return {workspaceRoot:root,warmed:false};
        case 'wb_list_files':return {ok:true,files:[{path:'src/App.zan',isZan:true}]};
        case 'wb_read_file':return {ok:true,path:params.path,content:source,mtime:1};
        case 'wb_stat_file':return {ok:true,exists:true,mtime:1};
        case 'wb_project_diagnostics':return {ok:true,root,exitCode:grant.ok?0:1,output:grant.ok?'':output};
        case 'dispatchAction':
          calls.push(params);
          return {ok:true,projectRoot:root,installed:[grant.name],available:[],shared:[],licenses:[{...grant},
            {...grant,name:'Demo.Charts.More'}]};
        case 'wb_package_license_pick':window.pick=JSON.parse(params);return {ok:true};
        case 'wb_package_license_apply':Object.assign(grant,{ok:true,existing:true,status:'trial',expires:Math.floor(Date.now()/1000)+600});
          return {ok:true};
        default:return {ok:true};
      }
    }};
    document.addEventListener('DOMContentLoaded',()=>ZanPackagePanel.mount(zan.invoke,()=>project));
  },fixture);
  await page.setViewport({width:1400,height:900});
  await page.goto(origin+'/index.html');
  await page.waitForFunction(()=>window.ZanEditor?.getActiveFile()?.path==='src/App.zan');
  const text=selector=>page.$eval(selector,node=>node.textContent);
  const visible=selector=>page.waitForSelector(selector,{visible:true});
  const shot=async name=>{
    if(process.env.ZAN_PACKAGE_SHOTS) await page.screenshot({path:join(process.env.ZAN_PACKAGE_SHOTS,name+'.png')});
  };
  await page.evaluate(()=>ZanEditor.recheckPackages());
  await visible('#pkgProjectDiagnostic button');
  assert.match(await text('#pkgProjectDiagnostic'),/Demo.Charts@1\.0\.0.*缺少/);
  await shot('agent-diagnostic');
  await page.click('#problemCurrentOnly');
  assert.equal(await page.$('#pkgProjectDiagnostic'),null);
  await page.click('#problemCurrentOnly');
  await page.evaluate(()=>{grant.version='1.1.0';});
  await page.click('#pkgProjectDiagnostic button');
  await page.waitForFunction(()=>document.querySelector('#availablePkgList').textContent.includes('未找到诊断对应'));
  assert.equal(await page.$('#availablePkgList button'),null);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{grant.version='1.0.0';});
  await page.click('#pkgProjectDiagnostic button');
  await visible('#availablePkgList button');
  assert.doesNotMatch(await text('#availablePkgList'),/Charts\.More/);
  assert.match(await text('#availablePkgList'),/未授权/);
  await shot('agent-grant');
  await page.click('#availablePkgList button:last-child');
  await page.evaluate(()=>events.package_grant_picked({id:pick.id,ticket:'one-time'}));
  await page.waitForFunction(()=>!document.querySelector('#pkgProjectDiagnostic') &&
    document.querySelector('#problemProjectState').textContent==='工程已检查');
  assert.match(await text('#availablePkgList'),/试用中/);
  await page.select('#pkgGrantFilter','soon');
  assert.match(await text('#availablePkgList'),/即将到期/);
  await page.select('#pkgGrantFilter','paid');
  assert.doesNotMatch(await text('#availablePkgList'),/试用中/);
  await page.select('#pkgGrantFilter','trial');
  assert.match(await text('#availablePkgList'),/试用中/);
  await page.evaluate(()=>{grant.expires=Date.now()/1000+0.6;});
  await page.click('#btnRefreshPackages');
  await page.focus('#pkgSearchInput');
  await page.waitForFunction(()=>document.querySelector('#availablePkgList').textContent==='未找到匹配的包');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pkgSearchInput');
  await page.select('#pkgGrantFilter','warn');
  assert.match(await text('#availablePkgList'),/已过期/);
  assert.equal(await page.$eval('#pkgSearchInput',input=>input.value),'Demo.Charts');
  await page.evaluate(()=>{grant.expires=Math.floor(Date.now()/1000)+600;});
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'problemRecheck');
  await page.evaluate(plain=>{
    events.dap_output({text:plain.slice(0,12)});
    events.dap_output({text:plain.slice(12)});
    document.getElementById('modalPublishStudio').style.display='flex';
    events.run_output({text:'error: [D0013] trial cannot authorize publication or unlimited use of Demo.Charts\n'});
  },fixture.plain);
  assert.match(await text('#editorRunOutput .pkg-diagnostic'),/缺少开发授权/);
  assert.match(await text('#pubStudioLog .pkg-diagnostic'),/正式发布/);
  await page.click('#pubStudioLog .pkg-diagnostic button');
  await visible('#pkgGrantFilter');
  assert.match(await text('#pkgInstallStatusBox'),/正式授权/);
  await page.click('#btnClosePkgMgrModal');
  assert.equal(await page.evaluate(()=>document.activeElement.closest('#pubStudioLog')?.id),'pubStudioLog');
  await page.evaluate(()=>{
    events.run_output({text:'error: [D0013] missing protected module for Demo.Charts on linux-arm64\n'});
    events.run_output({text:'error: [D0013] invalid protected module or publisher signature\n'});
    events.run_output({text:'error: [S0101] invalid publisher license for Demo.Charts@1.0.0\n'});
  });
  assert.match(await text('#pubStudioLog'),/缺少 linux-arm64 模块/);
  assert.equal((await page.$$('#pubStudioLog .pkg-diagnostic')).length,3);
  assert.equal((await page.$$('#pubStudioLog button')).length,1);
  await page.evaluate(()=>{project='other';});
  await page.click('#pubStudioLog button');
  assert.equal(await page.$eval('#modalPkgMgr',el=>el.style.display),'none');
  assert.equal(await page.evaluate(()=>calls.some(method=>/publish_start|zan_pkg_search|zan_pkg_download/.test(method))),false);
  assert.deepEqual(errors,[]);
});
