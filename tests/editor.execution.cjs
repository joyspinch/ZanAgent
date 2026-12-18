// Only launched against the isolated -Execution desktop fixture.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

module.exports=async function checkExecution(page,dir) {
  const root=dir.replaceAll('\\','/');
  assert.match(root,/\/zan-project-check-[a-f0-9]{32}$/);
  const rpc=(method,params={})=>page.evaluate(([method,p])=>zan.invoke(method,p),[method,params]);
  assert.equal((await rpc('wb_workspace_info')).rootPath,root);
  const status=()=>rpc('wb_run_status');
  async function until(test) {
    let s;
    for(let i=0;i<320;i++) {
      s=await status();
      if(test(s))return s;
      await wait(60);
    }
    throw Error(`Timeout ${test} ${JSON.stringify(s)} ${JSON.stringify((await rpc('wb_run_logs')).lines.slice(-4))}`);
  }
  const done=s=>!s.running && !s.building && !s.publishing && !s.stopping;
  const stopped=async session=>{
    const s=await until(done);
    assert.equal(s.session,session);
    assert.ok(s.cancelled && !s.lastError && s.pid===0 && !s.progress,JSON.stringify(s));
    assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(x=>x.startsWith('zan-agent-')),[]);
  };
  const run=page.locator('#btnRunProject'),check=page.locator('#btnBuildCheck');
  const ready=()=>page.waitForFunction(()=>!document.querySelector('#btnRunProject').disabled && document.querySelector('#btnRunProject').textContent.trim()==='运行');
  const bad={expectedRoot:root+'/other'};
  const proj=fs.readFileSync(dir+'/zan.proj','utf8');
  for(const action of ['wb_run_start','wb_build_check_start','wb_publish_start','wb_publish_config_save']) {
    assert.equal((await rpc(action,{...bad,preBuild:'wrong'})).ok,false,action);
  }
  assert.equal(fs.readFileSync(dir+'/zan.proj','utf8'),proj);
  await check.click();
  const first=await until(s=>s.mode==='check' && s.pid>0);
  assert.equal(await check.isDisabled(),true);
  assert.match(await run.innerText(),/停止/);
  assert.equal((await rpc('wb_run_start')).ok,false);
  assert.equal((await rpc('wb_publish_start')).ok,false);
  assert.equal((await rpc('wb_run_stop',{session:first.session,...bad})).ok,false);
  await run.click();
  await stopped(first.session);
  await ready();
  console.log('PASS check cancellation, duplicate starts and stale workspace guards');

  const source=dir+'/src/App.zan';
  const original=fs.readFileSync(source,'utf8');
  fs.writeFileSync(source,'using System; using System.Threading; class App { static void Main() { Console.WriteLine("ready"); Thread.Sleep(60000); } }');
  await run.click();
  const second=await until(s=>s.running && s.pid>0);
  assert.notEqual(second.session,first.session);
  assert.equal((await rpc('wb_run_stop',{session:first.session})).ok,false);
  assert.equal((await status()).pid,second.pid);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
  await page.click('#btnModeEditor');
  await page.waitForFunction(()=>document.querySelector('#btnRunProject').textContent.includes('停止'));
  await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
  await page.keyboard.press('Shift+F5');
  await stopped(second.session);
  assert.throws(()=>process.kill(second.pid,0),{code:'ESRCH'});
  assert.equal(fs.existsSync(second.outputExe),false);
  await ready();
  console.log('PASS restored running session after reload, stale stop rejected, Shift+F5 released runtime and executable');

  fs.writeFileSync(source,original);
  const folder=dir+'/publish/windows-x64',exe=folder+'/Example.exe';
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(exe,'previous version');
  const previous=()=>assert.equal(fs.readFileSync(exe,'utf8'),'previous version');
  const clean=()=>assert.deepEqual(fs.readdirSync(folder).filter(f=>f.startsWith('.zan-')),[]);
  await page.click('#btnEditorMore');
  await page.click('#btnPublishProject');
  await page.click('#btnPubStartNow');
  const pub=await until(s=>s.publishing && s.pid>0);
  previous();
  await page.click('#btnPubStop');
  await stopped(pub.session);
  await page.waitForFunction(()=>document.querySelector('#pubProgressText').textContent.includes('发布已停止'));
  previous();clean();
  const options={expectedRoot:root,targets:['windows-x64','linux-x64']};
  const multi=await rpc('wb_publish_start',options);
  await until(s=>s.publishing && s.pid>0);
  await rpc('wb_run_stop',{session:multi.session});
  await stopped(multi.session);
  assert.equal(fs.existsSync(dir+'/publish/linux-x64'),false);
  previous();clean();
  console.log('PASS Publish Studio stop and multi-target cancellation preserve previous binary and skip later target');

  fs.writeFileSync(source,'class Broken {');
  const single={expectedRoot:root,targets:['windows-x64']};
  await rpc('wb_publish_start',single);
  const failure=await until(done);
  assert.ok(failure.lastError && !failure.cancelled && failure.exitCode!==0 && !failure.outputs.length,JSON.stringify(failure));
  previous();clean();
  fs.writeFileSync(source,original);
  await rpc('wb_publish_start',single);
  const success=await until(done);
  assert.ok(success.progress===100 && !success.lastError && success.exitCode===0,JSON.stringify({success,log:(await rpc('wb_run_logs')).lines.slice(-5)}));
  assert.deepEqual(success.outputs.map(s=>s.replaceAll('\\','/')),[root+'/publish/windows-x64/Example.exe']);
  clean();
  assert.equal(execFileSync(exe,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:5000}).trim(),'36');
  assert.deepEqual(fs.readdirSync(dir+'/.test/tool temp').filter(x=>x.startsWith('zan-agent-')),[]);
  console.log('PASS compiler failure kept prior output, successful retry published one runnable Windows executable returning 36');

  const legacy={outExe:'publish/legacy path/Example.exe'};
  const legacyPath=root+'/'+legacy.outExe;
  const started=await rpc('wb_publish_start',legacy);
  assert.ok(started.session>success.session,JSON.stringify(started));
  const published=await until(done);
  assert.equal(published.exitCode,0,JSON.stringify(published));
  assert.deepEqual(published.outputs.map(p=>p.replaceAll('\\','/')),[legacyPath]);
  assert.equal(execFileSync(legacyPath,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:5000}).trim(),'36');
  console.log('PASS legacy outExe publication with spaces, no targets or expectedRoot, returned 36');

  // Reach the replacement step with a valid, different executable and a read-only destination.
  const prior=fs.readFileSync(exe);
  fs.writeFileSync(source,original.replace('units * 12','units * 15'));
  fs.chmodSync(exe,0o444);
  try {
    const attempt=await rpc('wb_publish_start',single);
    assert.ok(attempt.session>published.session,JSON.stringify(attempt));
    const blocked=await until(done);
    assert.ok(blocked.lastError && blocked.exitCode!==0 && !blocked.cancelled && !blocked.outputs.length,JSON.stringify(blocked));
    assert.ok(prior.equals(fs.readFileSync(exe)));
    clean();
    assert.equal(execFileSync(exe,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:5000}).trim(),'36');
  } finally {
    fs.chmodSync(exe,0o666);
  }
  const retry=await rpc('wb_publish_start',single);
  const changed=await until(done);
  assert.equal(changed.session,retry.session);
  assert.equal(changed.exitCode,0,JSON.stringify(changed));
  clean();
  assert.equal(execFileSync(exe,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:5000}).trim(),'45');
  console.log('PASS read-only destination retained runnable 36, retry with write access produced 45');

  const pidFile=dir+'/.test/hook.pid';
  fs.writeFileSync(dir+'/.test/hook.cjs',`
    process.stdout.write('x'.repeat(2*1024*1024)+'HOOK-OUTPUT-END\\n',()=>{
      require('node:fs').writeFileSync('.test/hook.pid',String(process.pid));
      setTimeout(()=>{},60000);
    });
  `);
  const since=(await rpc('wb_run_logs')).seq;
  const config=fs.readFileSync(dir+'/zan.proj','utf8');
  fs.writeFileSync(dir+'/zan.proj',config+'\npreBuild = node .test/hook.cjs\n');
  try {
    const hook=await rpc('wb_build_check_start',{expectedRoot:root});
    const shell=await until(s=>s.session===hook.session && s.pid>0 && fs.existsSync(pidFile) && fs.statSync(pidFile).size>0);
    const child=Number(fs.readFileSync(pidFile,'utf8'));
    assert.ok(child>0 && child!==shell.pid);
    process.kill(child,0);
    await rpc('wb_run_stop',{session:hook.session});
    await stopped(hook.session);
    for(const pid of [shell.pid,child]) assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    const text=(await rpc('wb_run_logs',{since})).lines.join('');
    assert.ok(text.includes('输出过快') && text.includes('HOOK-OUTPUT-END') && !text.includes('[编译检查]'),text.slice(-250));
    assert.ok(text.length<2*1024*1024);
    console.log(`PASS preBuild stop released shell and child, 2 MiB burst limited to ${text.length} log characters including final marker`);
  } finally {
    fs.writeFileSync(dir+'/zan.proj',config);
  }

  // Leave this isolated instance running for the native close check in editor.project.ps1.
  fs.writeFileSync(source,'using System.Threading; class App { static void Main() { Thread.Sleep(60000); } }');
  const closing=await rpc('wb_run_start',{expectedRoot:root});
  const active=await until(s=>s.session===closing.session && s.running && s.pid>0);
  fs.writeFileSync(dir+'/.test/active.json',JSON.stringify(active));
};
