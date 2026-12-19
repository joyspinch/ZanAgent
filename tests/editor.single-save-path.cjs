'use strict';
// Windows, pwsh 7.4+, NODE_PATH (playwright-core), CHROME_PATH (Chrome 159).
// node tests/editor.single-save-path.cjs [path/to/ZanAgent.exe] > evidence.jsonl
// Like editor.project.ps1 -Changes, use the packaged host's own loopback page.
// Its usual zan-project-check-<guid> root cannot fit a 219-unit leaf under MAX_PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn,spawnSync} = require('node:child_process');
const {createHash,randomUUID} = require('node:crypto');
const {setTimeout:delay} = require('node:timers/promises');
const {chromium} = require('playwright-core');

const repo = path.resolve(__dirname,'..');
const log = data=>console.log(JSON.stringify(data));
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const slash = name=>name.replaceAll('\\','/');
const before = '原稿😀\r\n正文\uFEFF保留\r\n', insert = '新增🚀', after = insert+before;
const bytes = (text,bom)=>Buffer.from((bom?'\uFEFF':'')+text);
const sibling = 'peer.txt', peerText = '未改动\r\n';

function launch(root,exe) {
  const sdk=fs.realpathSync(path.join(repo,'bin/sdk')), bin=path.join(root,'bin');
  fs.mkdirSync(bin);
  for (const name of ['ZanAgent.exe','web_assets.bin','WebView2Loader.dll']) {
    fs.copyFileSync(name==='ZanAgent.exe'?exe:path.join(path.dirname(exe),name),path.join(bin,name),fs.constants.COPYFILE_EXCL);
  }
  const binary=fs.readFileSync(path.join(bin,'ZanAgent.exe')), pack=fs.readFileSync(path.join(bin,'web_assets.bin'));
  assert.ok(pack.length && binary.includes(pack),'EXE and pack differ');
  log({event:'host',root,exe:sha(binary),pack:sha(pack)});
  const env={...process.env};
  for (const key of Object.keys(env)) if (/^(ZAN_|LLM_|WEBVIEW2_|.*_PROXY$)/i.test(key)) delete env[key];
  for (const key of ['USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','WEBVIEW2_USER_DATA_FOLDER','ZAN_RUNTIME_CACHE_DIR']) {
    env[key]=path.join(root,'.test',key);
    fs.mkdirSync(env[key],{recursive:true});
  }
  Object.assign(env,{HOME:env.USERPROFILE,TMP:env.TEMP,NO_PROXY:'127.0.0.1,localhost',
    ZAN_HOME:sdk,ZAN_SDK_PATH:sdk,ZAN_AGENT_EXTERNAL_SDK:'1',ZAN_BUILD_CACHE:'0',
    ZAN_TOOLCHAIN_DIR:path.join(sdk,'toolchain'),ZAN_STDLIB_DIR:path.join(sdk,'stdlib'),
    ZAN_PACKAGES_PATH:path.join(sdk,'packages'),ZAN_LSP_PATH:path.join(sdk,'toolchain/zan-lsp.exe'),
    ZANC_PATH:path.join(sdk,'toolchain/zanc.exe')});
  // Join a private, accounting-only job BEFORE creating the host. This includes
  // short-lived parents and surviving WebView2 descendants without matching PIDs.
  const owner=spawn('pwsh',['-NoProfile','-NonInteractive','-Command',`
    $ErrorActionPreference='Stop'
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class FixtureJob {
    [StructLayout(LayoutKind.Sequential)]
    public struct Accounting {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint Faults, Total, Active, Terminated;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern SafeFileHandle CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(SafeFileHandle job, int infoClass,
        out Accounting info, int size, IntPtr length);
    static readonly SafeFileHandle job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    public static void Join() {
        using (var self = Process.GetCurrentProcess())
            if (job.IsInvalid || !AssignProcessToJobObject(job, self.Handle))
                throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    public static Accounting Read() {
        Accounting info;
        if (!QueryInformationJobObject(job, 1, out info, Marshal.SizeOf<Accounting>(), IntPtr.Zero))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        return info;
    }
}
'@
    [FixtureJob]::Join()
    $app=Start-Process -FilePath "$pwd/bin/ZanAgent.exe" -WorkingDirectory $pwd -WindowStyle Hidden -PassThru -RedirectStandardOutput .test/out.log -RedirectStandardError .test/err.log
    try { $null=[Console]::ReadLine() }
    finally {
      $early=$app.HasExited
      $forced=$false
      if (!$early) {
        $null=$app.CloseMainWindow()
        if (!$app.WaitForExit(6000)) {
          $forced=$true
          $app.Kill()
          if (!$app.WaitForExit(3000)) { throw "Host exit timeout PID $($app.Id)" }
        }
      }
      @{event='exit';pid=$app.Id;early=$early;forced=$forced;code=$app.ExitCode} | ConvertTo-Json -Compress
      # Only this wrapper should remain. No job termination or global process scan.
      $watch=[Diagnostics.Stopwatch]::StartNew()
      $info=[FixtureJob]::Read()
      $initial=$info.Active-1
      while ($info.Active -gt 1 -and $watch.ElapsedMilliseconds -lt 15000) {
        Start-Sleep -Milliseconds 100
        $info=[FixtureJob]::Read()
      }
      @{event='children';ownerPid=$PID;totalDescendants=$info.Total-2;atHostExit=$initial;remaining=$info.Active-1;waitMs=$watch.ElapsedMilliseconds} | ConvertTo-Json -Compress
      if ($info.Total -lt 2 -or $info.Active -ne 1) { throw 'Unconfirmed fixture process exit' }
      if ($early -or $forced -or $app.ExitCode) { exit 1 }
    }
  `],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','inherit']});
  let ownerError,output='';
  owner.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;process.stdout.write(chunk);});
  owner.once('error',error=>{ownerError=error;});
  owner.stdin.on('error',error=>{ownerError??=error;});
  const closed=new Promise(resolve=>owner.once('close',(code,signal)=>resolve({code,signal})));
  return {pack,async url(){
    const file=path.join(root,'.test/out.log');
    for (let i=0;i<120 && owner.exitCode===null;i++) {
      const url=fs.existsSync(file) && fs.readFileSync(file,'utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index\.html)/)?.[1];
      if (url) return url;
      await delay(150);
    }
    throw Error('Missing isolated dev server');
  },async stop(){
    owner.stdin.end();
    const {code,signal}=await closed;
    if (ownerError) throw ownerError;
    assert.equal(code,0,`host owner failed (code=${code}, signal=${signal})`);
    const proof=JSON.parse(output.trim().split('\n').at(-1));
    assert.ok(proof.event==='children' && proof.ownerPid===owner.pid && proof.remaining===0 &&
      proof.totalDescendants>=0,'missing process exit confirmation');
  }};
}

// Compare the entire sample tree, including empty directories and temporary siblings.
// The host owns .zan and .test. Its separate saves directory must stay empty.
function snapshot(root) {
  const entries={};
  function walk(dir) {
    for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
      if (dir===root && ['bin','.test','.zan'].includes(item.name)) continue;
      const file=path.join(dir,item.name), rel=slash(path.relative(root,file));
      assert.ok(!item.isSymbolicLink() && (item.isFile() || item.isDirectory()),rel);
      entries[rel]=item.isFile()?sha(fs.readFileSync(file)):'directory';
      if (item.isDirectory()) walk(file);
    }
  }
  walk(root);
  const saves=path.join(root,'.test/LOCALAPPDATA/ZanWorkbench/saves');
  if (fs.existsSync(saves)) assert.deepEqual(fs.readdirSync(saves),[],'unexpected save record');
  return entries;
}

async function exercise(page,root,host) {
  const url=await host.url(), errors=[], failures=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async dialog=>{errors.push(dialog.message());await dialog.dismiss();});
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.addInitScript(()=>localStorage.setItem('zan.projectDiagnostics','off'));
  const loaded=page.waitForResponse(r=>r.url().split('?')[0]===new URL('editor.js',url).href);
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const script=await (await loaded).body();
  assert.ok(script.length && host.pack.includes(script.map(b=>b^0xa5)),'unexpected editor.js');
  await page.waitForFunction(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor.getEditors()[0]?.getModel());
  await page.click('#btnModeEditor');
  const workspace=await page.evaluate(()=>ZanEditor.workspaceRoot());
  assert.equal(fs.realpathSync(workspace),root);
  assert.equal(slash(workspace),slash(root));
  log({event:'page',editor:sha(script),browser:page.context().browser().version()});
  // Pass through the real bridge. Keep the native reply separate from UI reconciliation.
  await page.evaluate(()=>{
    const invoke=zan.invoke;
    window.saveTrace={writes:[],finished:[]};
    window.addEventListener('zan-editor-save-finished',e=>saveTrace.finished.push(e.detail));
    zan.invoke=async function(method,args,...rest) {
      const write=method==='wb_lsp_save' || method==='wb_write_file' || (method==='wb_lsp_save_batch' && args.op==='save');
      const call=write && {method,args};
      if (write) saveTrace.writes.push(call);
      const reply=await invoke.call(this,method,args,...rest);
      if (write) call.reply=reply;
      return reply;
    };
  });
  const open=async rel=>assert.equal(await page.evaluate(p=>ZanEditor.openFile(p),rel),true);
  const typeAtStart=async()=>{
    await page.evaluate(()=>{const ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:1,column:1});ed.focus();});
    await page.keyboard.insertText(insert);
  };
  const tab=rel=>page.locator(`.editor-tab[data-path="${rel}"]`);
  const close=rel=>page.evaluate(p=>ZanEditor.closeTab(p),rel);
  const dialog=page.locator('#tabCloseDialog');
  const state=rel=>page.evaluate(p=>{
    const active=document.querySelector('.editor-tab.active');
    return {active:active?.dataset.path,text:monaco.editor.getEditors()[0].getValue(),
      dirty:ZanEditor.isFileDirty(p),marker:!!active?.querySelector('.editor-tab-dirty'),
      draft:ZanEditor.httpBuffers().get(p)??null};
  },rel);
  const expected=(active,text,dirty)=>({active,text,dirty,marker:dirty,draft:dirty?text:null});
  await open(sibling);
  const disk=snapshot(root);
  for (const [id,length,leaf,bom] of [
    ['path222',222,'原稿😀.txt',true],['path223',223,'原稿😀.txt',true],
    ['path259',259,'原稿😀.txt',false],['leaf218',root.length+219,'x'.repeat(214)+'.txt',true],
    ['leaf219',root.length+220,'x'.repeat(215)+'.txt',true],['path260',260,'原稿😀.txt',true]
  ]) {
    const dir=id.startsWith('leaf')?root:path.join(root,'d'.repeat(length-root.length-leaf.length-2));
    if (dir!==root) fs.mkdirSync(dir);
    const file=path.join(dir,leaf), rel=slash(path.relative(root,file));
    assert.equal(file.length,length);
    fs.writeFileSync(file,bytes(before,bom),{flag:'wx'});
    if (dir!==root) {
      fs.writeFileSync(path.join(dir,'peer.txt'),peerText,{flag:'wx'});
      disk[path.basename(dir)]='directory';
      disk[path.basename(dir)+'/peer.txt']=sha(peerText);
    }
    disk[rel]=sha(bytes(before,bom));
    assert.deepEqual(snapshot(root),disk);
    const row={id,length,leaf:leaf.length,stage:length+37,bom,original:disk[rel]};
    await page.evaluate(()=>{saveTrace.writes=[];saveTrace.finished=[];});
    try {
      if (length===260) {
        // No valid tab can be created. Keep a real dirty sibling active, then separately
        // exercise the native save RPC for both an existing target and a missing parent.
        await open(sibling);
        assert.deepEqual(await state(sibling),expected(sibling,peerText,false));
        await typeAtStart();
        const draft=expected(sibling,insert+peerText,true);
        assert.deepEqual(await state(sibling),draft);
        row.opened=await page.evaluate(p=>ZanEditor.openFile(p),rel);
        assert.equal(row.opened,false);
        assert.equal(await tab(rel).count(),0);
        assert.deepEqual(await state(sibling),draft);
        assert.equal(await page.evaluate(()=>saveTrace.writes.length),0);
        const missing='absent/'+'n'.repeat(length-root.length-12)+'.txt';
        assert.equal(path.join(root,missing).length,260);
        row.direct=await page.evaluate(async({paths,workspace,content,raw,digest})=>{
          const send=(method,path,extra={})=>zan.invoke(method,{path,expectedRoot:workspace,...extra});
          const result=[];
          for (const [i,p] of paths.entries()) result.push({
            read:await send('wb_read_file',p,{withDigest:true}),stat:await send('wb_stat_file',p),
            save:await send('wb_lsp_save',p,{content,expectedDigest:i?'missing':digest,expectedRaw:i?'missing':raw})
          });
          return result;
        },{paths:[rel,missing],workspace,content:after,raw:disk[rel],digest:sha(before)});
        row.ui=await state(sibling);
        assert.deepEqual(row.ui,draft);
        row.createdParent=fs.existsSync(path.join(root,'absent'));
        assert.equal((await page.evaluate(()=>saveTrace.writes)).length,2);
        for (const {read,stat,save} of row.direct) {
          assert.ok(read.ok===false && !read.missing && stat.ok===false && !stat.missing && stat.exists===undefined);
          assert.ok(save.ok===false && !save.missing && !save.conflict);
          assert.match(save.error,/路径过长/);
        }
        assert.equal(row.createdParent,false);
        await close(sibling);
        await page.click('#tabCloseDiscard');
        await tab(sibling).waitFor({state:'detached'});
      } else {
        await open(rel);
        assert.deepEqual(await state(rel),expected(rel,before,false));
        await typeAtStart();
        assert.deepEqual(await state(rel),expected(rel,after,true));
        await page.keyboard.press('Control+s');
        await page.waitForFunction(()=>saveTrace.finished.length && !document.querySelector('.editor-tab-saving'));
        row.trace=await page.evaluate(()=>saveTrace);
        row.ui=await state(rel);
        const {writes,finished}=row.trace;
        assert.equal(writes.length,1);
        const [{method,args,reply}]=writes;
        assert.equal(method,'wb_lsp_save');
        assert.deepEqual([args.path,args.expectedRoot,args.content,args.expectedDigest.toLowerCase(),args.expectedRaw.toLowerCase()],
          [rel,workspace,after,sha(before),disk[rel]]);
        const saved=reply.ok===true;
        assert.deepEqual(finished.map(f=>[f.paths,f.ok]),[[[rel.toLowerCase()],saved]]);
        const shown=expected(rel,after,!saved);
        assert.deepEqual(row.ui,shown);
        const raw=bytes(saved?after:before,bom);
        assert.deepEqual(fs.readFileSync(file),raw);
        disk[rel]=sha(raw);
        if (saved) {
          assert.deepEqual([reply.path,reply.digest.toLowerCase(),reply.rawDigest.toLowerCase(),reply.bom],
            [rel,sha(after),disk[rel],bom]);
        } else assert.ok(reply.ok===false && reply.error && !reply.conflict && !reply.missing);
        await open(sibling);
        assert.deepEqual(await state(sibling),expected(sibling,peerText,false));
        await open(rel);
        assert.deepEqual(await state(rel),shown);
        await close(rel);
        if (!saved) {
          await dialog.waitFor();
          assert.equal(await page.locator('#tabCloseList li').textContent(),rel);
          await page.click('#tabCloseCancel');
          assert.deepEqual(await state(rel),shown);
          await close(rel);
          await page.click('#tabCloseDiscard');
        }
        await tab(rel).waitFor({state:'detached'});
        await open(rel);
        assert.deepEqual(await state(rel),expected(rel,saved?after:before,false));
        await close(rel);
        assert.equal(await page.evaluate(()=>saveTrace.writes.length),1);
        row.closeAndSwitch=true;
        assert.equal(saved,id!=='leaf219',`${id} native save result`);
        if (!saved) assert.match(reply.error,/暂存文件名过长/);
      }
    } catch (error) {
      row.error=error.message;
      row.trace??=await page.evaluate(()=>saveTrace).catch(()=>null);
      failures.push(id);
    } finally {
      row.actual=fs.existsSync(file)?sha(fs.readFileSync(file)):null;
      row.treeIntact=false;
      try { assert.deepEqual(snapshot(root),disk);row.treeIntact=true; }
      finally { log(row); }
    }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[]);
  return disk;
}

// Only the fresh directory created by this invocation is eligible. Do not search
// TEMP for stale runs. Check every entry before descending, including hidden ones.
function cleanFixture(temp,root,owner,nonce) {
  const actual=fs.lstatSync(root,{bigint:true});
  assert.ok(path.dirname(root)===temp && /^p[A-Za-z0-9]{6}$/.test(path.basename(root)) &&
    actual.isDirectory() && fs.realpathSync(root)===root && owner.ino===actual.ino &&
    owner.dev===actual.dev && owner.birthtimeNs===actual.birthtimeNs,'fixture identity changed');
  const result=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',String.raw`
    $ErrorActionPreference='Stop'
    $root=$env:SAVE_TEST_ROOT
    function Assert-FixtureRoot {
      $item=Get-Item -LiteralPath $root -Force
      if (!$item.PSIsContainer -or $item.FullName -cne $root -or
          $item.Parent.FullName -ne $env:SAVE_TEST_TEMP -or $item.Name -cnotmatch '^p[A-Za-z0-9]{6}$' -or
          ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
          $item.CreationTimeUtc.Ticks -ne [long]$env:SAVE_TEST_CREATED) { throw 'Unverified fixture root' }
    }
    Assert-FixtureRoot
    $folders=[Collections.Generic.Stack[string]]::new()
    $folders.Push($root)
    while ($folders.Count) {
      foreach ($entry in (Get-ChildItem -LiteralPath $folders.Pop() -Force)) {
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $entry.LinkType -or
            !$entry.FullName.StartsWith($root+'\',[StringComparison]::Ordinal)) {
          throw "Linked or out-of-scope entry: $($entry.FullName)"
        }
        if ($entry.PSIsContainer) { $folders.Push($entry.FullName) }
      }
    }
    Assert-FixtureRoot
    if ([IO.File]::ReadAllText((Join-Path $root '.test/.owner')) -cne $env:SAVE_TEST_OWNER) {
      throw 'Fixture owner mismatch'
    }
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
  `],{windowsHide:true,encoding:'utf8',env:{...process.env,SAVE_TEST_ROOT:root,SAVE_TEST_TEMP:temp,
    SAVE_TEST_OWNER:nonce,SAVE_TEST_CREATED:String(owner.birthtimeNs/100n+621355968000000000n)}});
  if (result.error) throw result.error;
  assert.equal(result.status,0,`fixture cleanup failed (${result.status}, ${result.signal}): ${result.stderr.trim()}`);
  assert.equal(fs.lstatSync(root,{throwIfNoEntry:false}),undefined,'fixture remains');
}

async function main() {
  assert.equal(process.platform,'win32');
  assert.ok(process.env.CHROME_PATH && process.argv.length<=3);
  const exe=fs.realpathSync(process.argv[2]||path.join(repo,'bin/ZanAgent.exe'));
  const temp=fs.realpathSync(os.tmpdir()), relative=path.relative(repo,temp);
  assert.match(temp,/^[a-z]:\\/i);
  assert.ok(relative.startsWith('..'+path.sep) || path.isAbsolute(relative));
  assert.ok(temp.length<=31,'use a local TEMP of at most 31 UTF-16 units for leaf219');
  const nonce=randomUUID(), root=fs.mkdtempSync(path.join(temp,'p')), owner=fs.lstatSync(root,{bigint:true});
  let host,browser,disk,failure,stage='setup',released=true;
  function report(stage,error) {
    failure??=error;
    log({event:'failure',stage,root,error:String(error.stack||error).replace(/http:\/\/127\.0\.0\.1:\d+\/\w+\//g,'[local]/')});
  }
  try {
    fs.mkdirSync(path.join(root,'.test'));
    fs.writeFileSync(path.join(root,'.test/.owner'),nonce,{flag:'wx'});
    fs.mkdirSync(path.join(root,'src'));
    fs.writeFileSync(path.join(root,'zan.proj'),'name = Example\ntype = console\nentry = src/App.zan\ncapabilities = []\n');
    fs.writeFileSync(path.join(root,'src/App.zan'),'class App { public static void Main() {} }\n');
    fs.writeFileSync(path.join(root,sibling),peerText);
    stage='host-launch';
    host=launch(root,exe);
    stage='browser-launch';
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    stage='exercise';
    assert.match(browser.version(),/^159\./);
    const page=await browser.newPage({viewport:{width:1440,height:880},serviceWorkers:'block'});
    disk=await exercise(page,root,host);
  } catch (error) { report(stage,error); }
  // Always try both shutdowns. Neither shutdown nor cleanup may mask a test failure.
  if (browser) {
    try { await browser.close(); }
    catch (error) { released=false;report('browser-close',error); }
  }
  if (host) {
    try { await host.stop(); }
    catch (error) { released=false;report('host-close',error); }
  }
  if (disk && released) {
    try {
      assert.deepEqual(snapshot(root),disk);
      log({event:'verified',ctrlS:5,blockedOpen:1,directDenials:2,treeIntactAfterExit:true});
    } catch (error) { report('after-exit',error); }
  }
  let removed=false;
  if (released) {
    try { cleanFixture(temp,root,owner,nonce);removed=true; }
    catch (error) { report('cleanup',error); }
  }
  log({event:'cleanup',root,removed,skipped:!released});
  if (failure) throw failure;
}

main().catch(error=>{
  console.error(String(error.stack||error).replace(/http:\/\/127\.0\.0\.1:\d+\/\w+\//g,'[local]/'));
  process.exitCode=1;
});
