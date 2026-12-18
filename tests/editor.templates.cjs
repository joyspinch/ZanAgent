// Native template discovery and project creation in a relocated distribution.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function run(dir) {
  let url;
  for (let i=0;i<100;i++) {
    await wait(200);
    url = fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
    if (url && await fetch(url).then(r=>r.ok).catch(()=>false)) break;
  }
  assert.ok(url,'Desktop did not start');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:850}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.stack));
    page.setDefaultTimeout(15000);
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    if (process.argv[3]==='layout') {
      await require('./editor.layout.cjs')(page);
      assert.deepEqual(errors,[]);
      return;
    }
    const rpc = async(method,params={})=>{
      const response=await page.request.post(url.replace('index.html','api/rpc'),{data:{method,params:typeof params==='string'?params:JSON.stringify(params)}});
      assert.equal(response.status(),200,method);
      return response.json();
    };
    const app=dir+'/bin/Zan Agent', sdk=app+'/sdk', local=app+'/templates', output=dir+'/created projects';
    const info=await rpc('wb_workspace_info');
    for (const field of ['sdkRoot','zancPath','lspPath','dapPath','gdbPath','packagesDir','stdlibDir','templatesDir','knowledgePath']) {
      const path=info[field].replaceAll('\\','/');
      assert.ok((path+'/').toLowerCase().startsWith(sdk.toLowerCase()+'/') && fs.existsSync(path),field+' '+path);
    }
    assert.equal(info.sharedPackagesDir,app+'/packages');
    const locations=params=>rpc('wb_project_locations',params);
    const initial=await locations();
    assert.match(initial.parentDir,/\/ZanProjects$/);
    for(const preferred of [app,sdk+'/templates',dir+'/.test/tool temp/builds','./relative']){
      assert.equal((await locations({preferred})).ok,false,preferred);
    }
    assert.equal((await rpc('wb_project_create',{parentDir:sdk,name:'NeverCreate',autoSwitch:false})).ok,false);
    const available=await rpc('dispatchAction','zan_pkg_list');
    assert.ok(available.available.includes('Zan.Json') && available.shared.includes('Shared.Tools'));
    assert.ok((await rpc('wb_package_sources')).packages.includes('Shared.Tools'));
    const shared=await rpc('wb_package_sources',{package:'Shared.Tools'});
    assert.match(shared.files[0].source,/Score/);
    await page.click('#btnModeEditor');
    await page.waitForFunction(()=>document.querySelector('#editorStatusPackages').title.includes('Shared.Tools'));
    let lsp, ready=0;
    for (let i=0;i<80 && ready<4;i++) {
      await wait(300);
      lsp=await rpc('wb_lsp_status');
      ready=lsp.warmed && lsp.packages?.includes('Shared.Tools')?ready+1:0;
    }
    assert.equal(ready,4,JSON.stringify(lsp));
    assert.deepEqual(lsp.packages,['Shared.Tools']);
    const check=await rpc('dispatchAction','zan_check');
    assert.ok(check.ok,JSON.stringify(check));
    assert.ok(check.command.includes(info.sharedPackagesDir) && check.command.includes(info.packagesDir));
    assert.ok(!fs.existsSync(dir+'/.zan-packages/Shared.Tools'));
    await page.click('#btnEditorMore');
    await page.click('#btnZanPkgMgr');
    await page.fill('#pkgSearchInput','shared.to');
    await page.locator('#availablePkgList .btn-install-pkg').click();
    await page.waitForFunction(()=>document.getElementById('installedPkgList').textContent.includes('Shared.Tools')||document.getElementById('pkgInstallStatusBox').textContent.includes('失败'));
    assert.ok(fs.existsSync(dir+'/.zan-packages/Shared.Tools/zan.pkg'),await page.textContent('#pkgInstallStatusBox'));
    await page.click('#btnClosePkgMgrModal');
    await page.keyboard.press('Control+,');
    await page.fill('#preferredProjects',output);
    await page.click('#saveProjectsDir');
    await page.waitForFunction(()=>document.getElementById('optionsStatus').textContent.includes('已保存默认'));
    assert.equal((await locations()).parentDir,output);
    await page.click('#clearProjectsDir');
    await page.waitForFunction(()=>document.getElementById('optionsStatus').textContent.includes('自动选择'));
    await page.keyboard.press('Escape');
    assert.equal((await locations()).parentDir,initial.parentDir);
    console.log('PASS shared package check, source lookup, project copy and directory settings');
    const catalog=await rpc('wb_templates_list');
    const expected=fs.readdirSync(sdk+'/templates').flatMap(c=>fs.readdirSync(sdk+'/templates/'+c).filter(id=>fs.existsSync(`${sdk}/templates/${c}/${id}/zan.proj`)));
    assert.ok(expected.length>0);
    assert.deepEqual(catalog.templates.map(t=>t.id).sort(),expected.sort());
    assert.equal(catalog.templates.find(t=>t.id==='gui-empty').name,'空窗口');
    const create=(name,template)=>rpc('wb_project_create',{template,name,parentDir:output,autoSwitch:false,initTests:false});
    console.log('Relocated SDK',info.sdkVersion,catalog.count,'templates');
    let guiProject;
    for (const [i,t] of catalog.templates.entries()) {
      const name='Demo-'+i;
      const result=await create(name,t.key);
      assert.ok(result.ok,t.key+' '+JSON.stringify(result));
      const root=output+'/'+name;
      assert.ok(fs.existsSync(root+'/'+result.entry),result.entry);
      assert.ok(!fs.existsSync(root+'/template.manifest'));
      assert.ok(!result.files.some(f=>/\.(log|db|db-wal)$|\/uploads\//.test(f)));
      if(t.id==='gui-empty') {
        assert.equal(result.entry,`src/Demo${i}.zan`);
        assert.ok(fs.existsSync(`${root}/src/Demo${i}.html`));
        guiProject=root;
      }
    }
    console.log('All SDK projects generated');
    await page.evaluate(()=>document.getElementById('btnZanScaffold').click());
    await page.waitForFunction(n=>document.querySelectorAll('#tplCardGrid .tpl-card').length===n,catalog.count);
    assert.equal(await page.inputValue('#createProjParentDir'),initial.parentDir);
    await page.fill('#createProjName','Local-Tool');
    await page.fill('#createProjParentDir',output);
    await page.fill('#tplSearch','NoSuchTemplate123');
    assert.ok(await page.isDisabled('#btnSubmitCreateProj'));
    const fixture=local+'/team/console';
    fs.mkdirSync(fixture+'/src',{recursive:true});
    fs.writeFileSync(fixture+'/template.manifest','name.zh=积分工具\ndesc.zh=本地模板\ncategory.zh=团队应用\norder=1\n');
    fs.writeFileSync(fixture+'/zan.proj','name = {{NAME}}\ntype = console\nentry = src/{{NAME}}.zan\n');
    fs.writeFileSync(fixture+'/src/{{NAME}}.zan','class {{NAME}} { static void Main() {} }');
    fs.writeFileSync(fixture+'/debug.log','ignore');
    await page.fill('#tplSearch','积分');
    await page.click('#tplRefresh');
    await page.selectOption('#tplCategory','团队应用');
    await page.locator('#tplCardGrid button').filter({hasText:'积分工具'}).click();
    assert.match(await page.textContent('#tplSelection'),/local\/team\/console.*LocalTool.zan/);
    assert.equal(await page.inputValue('#createProjName'),'Local-Tool');
    await page.uncheck('#chkCreateInitTests');
    await page.click('#btnSubmitCreateProj');
    await page.waitForFunction(()=>document.getElementById('modalCreateProj').style.display==='none');
    assert.equal((await locations()).parentDir,output);
    const rejected=await rpc('wb_project_create',{parentDir:dir,name:'src',template:'console'});
    assert.equal(rejected.ok,false);
    assert.equal((await locations()).parentDir,output);
    const root=output+'/Local-Tool';
    assert.match(fs.readFileSync(root+'/src/LocalTool.zan','utf8'),/class LocalTool/);
    assert.ok(!fs.existsSync(root+'/debug.log') && !fs.existsSync(root+'/tests/test_smoke.zan'));
    assert.equal((await create('Local-Tool','console')).ok,false);
    fs.mkdirSync(output+'/Occupied');
    fs.writeFileSync(output+'/Occupied/saved.txt','saved');
    assert.equal((await create('Occupied','console')).ok,false);
    assert.equal(fs.readFileSync(output+'/Occupied/saved.txt','utf8'),'saved');
    fs.writeFileSync(fixture+'/zan.proj','entry = src/Missing.zan');
    assert.equal((await create('Broken','local/team/console')).ok,false);
    assert.ok(!fs.existsSync(output+'/Broken') && !fs.readdirSync(output).some(f=>f.startsWith('.zan-create-')));
    fs.renameSync(fixture,fixture+'2');
    assert.equal((await create('Gone','local/team/console')).ok,false);
    assert.deepEqual(errors,[]);
    console.log('PASS template refresh, search, exact selection, creation and rollback');
    const env={...process.env,PATH:process.env.SystemRoot+'\\System32'};
    for(const key in env) if(/^ZAN/i.test(key)) delete env[key];
    execFileSync(info.zancPath,['src','--auto-stdlib','--pkg-dir',info.packagesDir,'-o','desktop.exe'],{cwd:guiProject,env,timeout:300000,stdio:'inherit'});
    assert.ok(fs.existsSync(guiProject+'/desktop.exe'));
    console.log('PASS GUI build with isolated PATH');
  } finally { await browser.close(); }
}
run(process.argv[2].replaceAll('\\','/')).catch(e=>{console.error(e);process.exitCode=1});
