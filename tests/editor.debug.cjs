// Launched by editor.project.ps1 against an isolated desktop build.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

// Observe the editor's own didOpen. Opening the file again would replace its version.
async function waitForAppOpen(page,root){
  const response=await page.waitForResponse(async res=>{
    const request=res.request();
    if(request.method()!=='POST'||!res.url().endsWith('/api/rpc')) return false;
    const {method,params}=request.postDataJSON();
    return method==='wb_lsp_open' && params?.path==='src/App.zan' && (await res.json()).ok===true;
  });
  const {path:file,expectedRoot,lspSession,targetSeq}=response.request().postDataJSON().params;
  const opened=await response.json();
  assert.equal(path.resolve(expectedRoot),root);
  assert.ok(Number.isInteger(lspSession)&&lspSession>0);
  assert.equal(targetSeq,0);
  assert.equal(opened.path,file);
  assert.equal(opened.lspSession,lspSession);
  assert.equal(opened.targetSeq,targetSeq);
  assert.ok(Number.isInteger(opened.version)&&opened.version>0);
  assert.equal(opened.openVersion,opened.version);
  return {path:file,expectedRoot,lspSession,targetSeq,documentVersion:opened.version};
}

// Verify actual Monaco paint, including nested brackets, partial spans and
// repeated identifiers. The fixture has mixed EOLs and is also used by DAP.
async function checkColors(page,rpc,doc){
  await page.locator('#lspStatusBadge').filter({hasText:'就绪'}).waitFor();
  const obsolete={path:doc.path,documentVersion:2147483647};
  assert.notEqual(doc.documentVersion,obsolete.documentVersion);
  const legacy=await rpc('wb_lsp_complete',obsolete);
  assert.equal(legacy.staleTarget,true);
  assert.equal(legacy.ok,false);
  console.log('PASS untagged completion rejected with staleTarget',doc.lspSession,doc.targetSeq,doc.documentVersion);
  // An obsolete version must never reach any of the position-based handlers.
  for(const query of ['complete','hover','signature','definition','references','symbols','format','semantic_tokens',
    'inlay_hints','prepare_rename','rename','code_actions','highlight','folding']){
    const stale=await rpc('wb_lsp_'+query,{...doc,documentVersion:obsolete.documentVersion});
    assert.equal(stale.staleDocument,true,query);
    assert.equal(stale.ok,false,query);
  }
  console.log('PASS all 14 native document queries reject stale versions');
  const remote=await rpc('wb_lsp_semantic_tokens',doc);
  assert.ok(remote.data?.length&&remote.tokenTypes?.includes('method'),'missing negotiated token types');
  await page.evaluate(()=>{
    ed.updateOptions({fontSize:20,lineHeight:30});
    ed.setPosition({lineNumber:18,column:24});
    ed.revealLineInCenter(17,monaco.editor.ScrollType.Immediate);
  });
  await page.mouse.move(0,0);
  for(const mode of ['dark','light']){
    if(mode==='light') await page.locator('#btnToggleTheme').click();
    const body=mode==='dark'?'rgb(230, 237, 243)':'rgb(31, 35, 40)';
    await page.waitForFunction(body=>{
      const lines=[...ed.getDomNode().querySelectorAll('.view-line')];
      const line=lines.find(el=>el.textContent.includes('prices[2]'));
      return line && [...line.querySelectorAll('span[class]')].some(el=>el.textContent.includes('prices')&&getComputedStyle(el).color===body);
    },body);
    // Theme changes first repaint Monarch, then asynchronously reapply the semantic layer.
    await page.waitForFunction(()=>{
      const spans=[...ed.getDomNode().querySelectorAll('.view-line span[class]')];
      const color=word=>{const el=spans.find(s=>s.textContent===word);return el&&getComputedStyle(el).color};
      return color('Main') && color('Main')===color('WriteLine');
    });
    const {colors,clip}=await page.evaluate(()=>{
      const editor=ed.getDomNode(),top=editor.getBoundingClientRect().top;
      const lines=[...editor.querySelectorAll('.view-line')];
      const colors={},rects=[];
      for(let n=10;n<=24;n++){
        const source=ed.getModel().getLineContent(n);
        // Several classes end with the same "}". Match the rendered line as well as its text.
        const pos=ed.getScrolledVisiblePosition({lineNumber:n,column:1});
        const center=top+pos.top+pos.height/2;
        const row=lines.find(el=>{
          if(el.textContent.replaceAll('\u00a0',' ')!==source) return false;
          const bounds=el.getBoundingClientRect();
          return bounds.top<=center && center<bounds.bottom;
        });
        if(!row) throw Error('Missing line '+n+' '+source);
        const rect=row.getBoundingClientRect();rects.push(rect);
        const paint=[...row.querySelectorAll('span[class]')].flatMap(el=>Array(el.textContent.length).fill(getComputedStyle(el).color));
        for(const match of source.matchAll(/\w+|\S/g)){
          const word=match[0];
          (colors[word]??=[]).push(...paint.slice(match.index,match.index+word.length));
        }
      }
      const x=Math.round(rects[0].left)-62,y=Math.round(rects[0].top)-2;
      return {colors,clip:{x,y,width:640,height:Math.round(rects.at(-1).bottom-y)+6}};
    });
    for(const [word,chars] of Object.entries(colors)) assert.equal(new Set(chars).size,1,mode+' inconsistent '+word);
    for(const word of ['prices','order','Total','adjustment','amount','Item','Units','=','+',';','.','[',']','(',')','{','}']) assert.equal(colors[word][0],body,mode+' '+word);
    for(const word of ['public','static','void','new']) assert.equal(colors[word][0],colors.int[0]);
    for(const word of Object.keys(colors)) if(/^\d+$/.test(word)) assert.equal(colors[word][0],colors['0'][0]);
    assert.equal(new Set([body,...['int','Receipt','Main','0'].map(w=>colors[w][0])]).size,5);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-ide46-colors-'+mode+'.png',clip});
  }
  await page.locator('#btnToggleTheme').click();
  await page.evaluate(()=>{ed.updateOptions({fontSize:13,lineHeight:20});ed.setPosition({lineNumber:20,column:9});ed.focus()});
  console.log('PASS negotiated semantic legend, whole identifiers, punctuation and bracket colors in both themes');
}
// The launcher owns the workspace and closes the desktop in its finally block.
// Refuse standalone runs, ambiguous siblings, stale PIDs and unrelated SDK sessions.
const interruptAdapter = String.raw`
$ErrorActionPreference = 'Stop'
$f = ConvertFrom-Json -InputObject $env:ZAN_DEBUG_FIXTURE
function Get-FixtureChild($parent, $image) {
    $name = [IO.Path]::GetFileName($image)
    $rows = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$($parent.Id)" |
        Where-Object Name -eq $name)
    if ($rows.Count -ne 1) { throw "Expected one $name under $($parent.Id), found $($rows.Count)" }
    $row = $rows[0]
    $child = [Diagnostics.Process]::GetProcessById($row.ProcessId)
    # Pin the Windows process object before comparing both views of its identity.
    $null = $child.Handle
    if ($child.HasExited -or $parent.HasExited -or $child.MainModule.FileName -ne $image -or
        $row.ExecutablePath -ne $image -or $child.StartTime -lt $parent.StartTime -or
        [Math]::Abs(($child.StartTime - $row.CreationDate).TotalMilliseconds) -gt 1) {
        throw "Unverified fixture process $name"
    }
    return $child
}
$runner = [Diagnostics.Process]::GetProcessById($f.runner)
$null = $runner.Handle
if ($runner.ProcessName -ne 'pwsh') { throw 'Expected the isolated PowerShell launcher' }
$node = Get-FixtureChild $runner $f.node
$app = Get-FixtureChild $runner $f.app
if ($node.Id -ne $f.test -or $app.StartTime -gt $node.StartTime) { throw 'Unexpected test ancestry' }
$adapter = Get-FixtureChild $app $f.adapter
if ([DateTimeOffset]::new($adapter.StartTime).ToUnixTimeMilliseconds() -lt $f.launch) {
    throw 'Adapter predates this F5'
}
$gdb = Get-FixtureChild $adapter $f.gdb
$target = Get-FixtureChild $gdb $f.target
foreach ($member in $runner,$node,$app,$adapter,$gdb,$target) {
    if ($member.HasExited) { throw 'Fixture changed during identity check' }
}
# Only the pinned adapter. GDB and the program are observed, never killed here.
$adapter.Kill()
if (!$adapter.WaitForExit(3000)) { throw 'Adapter did not exit' }
$clock = [Diagnostics.Stopwatch]::StartNew()
while ((!$gdb.HasExited -or !$target.HasExited) -and $clock.ElapsedMilliseconds -lt 6000) {
    Start-Sleep -Milliseconds 100
}
ConvertTo-Json -Compress -InputObject @{gdbExited=$gdb.HasExited; targetExited=$target.HasExited}
`;

function fixtureRoot(dir) {
  assert.equal(process.platform,'win32');
  const root=path.resolve(dir);
  assert.equal(path.dirname(root),path.resolve(process.env.TEMP));
  assert.match(path.basename(root),/^zan-project-check-[a-f0-9]{32}$/);
  assert.equal(fs.realpathSync.native(root).toLowerCase(),root.toLowerCase());
  return root;
}

async function interruptPausedFixture(dir,info,st,launch) {
  const root=fixtureRoot(dir);
  assert.equal(path.resolve(info.rootPath),root);
  assert.equal(path.resolve(st.workspaceRoot),root);
  assert.ok(st.running && st.paused && !st.compiling && !st.finishing);
  const target=path.resolve(st.builtExe), folder=path.dirname(target);
  assert.equal(path.dirname(folder),path.join(root,'.test','tool temp'));
  assert.match(path.basename(folder),/^zan-agent-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  assert.equal(path.basename(target),'debug.exe');
  const installs=[path.join(root,'bin'),path.join(root,'bin','Zan Agent')]
    .filter(folder=>fs.existsSync(path.join(folder,'ZanAgent.exe')));
  assert.equal(installs.length,1,'expected one isolated desktop installation');
  const app=path.join(installs[0],'ZanAgent.exe');
  const adapter=path.resolve(info.dapPath), gdb=path.resolve(info.gdbPath);
  const sdk=path.join(installs[0],'sdk');
  if(fs.existsSync(sdk)) {
    assert.equal(path.resolve(info.sdkRoot),sdk);
    assert.equal(adapter,path.join(sdk,'toolchain','zan-dap.exe'));
    assert.equal(gdb,path.join(sdk,'toolchain','debugger','bin','gdb.exe'));
  }
  assert.equal(adapter,path.resolve(st.dapPath));
  assert.equal(path.basename(adapter).toLowerCase(),'zan-dap.exe');
  assert.equal(path.basename(gdb).toLowerCase(),'gdb.exe');
  for(const file of [app,target,adapter,gdb])
    assert.equal(fs.realpathSync.native(file).toLowerCase(),file.toLowerCase());
  const fixture={runner:process.ppid,test:process.pid,node:process.execPath,app,adapter,gdb,target,launch};
  const {stdout}=await execFile('pwsh.exe',['-NoProfile','-NonInteractive','-Command',interruptAdapter],{
    windowsHide:true,timeout:25000,env:{...process.env,ZAN_DEBUG_FIXTURE:JSON.stringify(fixture)}
  });
  return JSON.parse(stdout);
}

async function checkAdapterExit(page,dir,rpc) {
  const file='src/App.zan', condition='adjustment > 0';
  const disk=()=>fs.readFileSync(path.join(dir,file),'utf8');
  const key=async chord=>{await page.evaluate(()=>ed.focus());await page.keyboard.press(chord)};
  async function save() {
    const text=await page.evaluate(()=>ed.getValue());
    await key('Control+s');
    await page.waitForFunction(file=>!ZanEditor.isFileDirty(file),file);
    assert.equal(disk(),text);
  }
  async function pause(line,value) {
    await key('F5');
    await page.locator('#debugLocalsList [data-name="adjustment"] .debug-var-val')
      .filter({hasText:new RegExp('^'+value+'$')}).waitFor({timeout:50000});
    const st=await rpc('wb_dap_status');
    assert.ok(st.running && st.paused);
    assert.equal(st.frames[0].path,file);
    assert.equal(st.frames[0].line,line);
    assert.deepEqual(st.breakpointResults[file].map(({line,condition,verified})=>({line,condition,verified})),
      [{line,condition,verified:true}]);
    return st;
  }
  // The existing color and dirty-source checks left a comment above the original line 20.
  await save();
  const original=disk();
  await page.click('#editorStatusBps');
  const point=page.locator('.bp-row');
  assert.match(await point.innerText(),/App\.zan:21.*order\.Total.*adjustment/);
  await point.locator('.bp-edit').click();
  await point.locator('input').fill(condition);
  await page.keyboard.press('Enter');
  assert.equal(await point.locator('.bp-edit').getAttribute('title'),condition);
  const launch=Date.now();
  const before=await pause(21,1);
  const {stopId,frameId,frameVersion}=before;
  const stale={stopId,frameId,frameVersion};
  const dirty=await page.evaluate(()=>{
    const line=ed.getModel().getLineContent(20);
    const col=line.indexOf('1;')+1;
    if(!line.includes('int adjustment = 1;') || !col) throw Error('Unexpected debug fixture');
    ed.executeEdits('test',[
      {range:new monaco.Range(20,col,20,col+1),text:'8'},
      {range:new monaco.Range(1,1,1,1),text:'// shifted while paused\n'}
    ]);
    ed.focus();
    return ed.getValue();
  });
  await page.locator('#debugStatusText').filter({hasText:'当前仍为旧版本'}).waitFor();
  assert.equal(disk(),original);
  const info=await rpc('wb_workspace_info'), current=await rpc('wb_dap_status');
  assert.equal(current.buildId,before.buildId);
  assert.equal(current.builtExe,before.builtExe);
  assert.equal(current.stopId,stopId);
  assert.equal(current.frameId,frameId);
  assert.equal(current.frameVersion,frameVersion);
  const children=await interruptPausedFixture(dir,info,current,launch);
  // Inspect spontaneous recovery before any Stop or new launch can hide a leak.
  const folder=path.dirname(before.builtExe);
  let ended;
  for(let n=0;n<60;n++) {
    ended=await rpc('wb_dap_status');
    if(!ended.running && !ended.finishing && !ended.compiling && !ended.builtExe && !fs.existsSync(folder)) break;
    await wait(100);
  }
  console.log('Adapter exit before recovery',children,{
    running:ended.running,paused:ended.paused,finishing:ended.finishing,error:ended.lastError,
    builtExe:ended.builtExe,folderExists:fs.existsSync(folder),frames:ended.frames.length,locals:ended.locals.length
  });
  await page.waitForFunction(()=>!document.querySelector('#btnDebugProject').disabled);
  assert.equal(await page.evaluate(()=>ed.getValue()),dirty);
  assert.ok(await page.evaluate(file=>ZanEditor.isFileDirty(file),file));
  assert.equal(disk(),original);
  assert.equal(await page.locator('#debugFramesList .debug-frame-item,#debugLocalsList .debug-var-item').count(),0);
  assert.ok(await page.isDisabled('#btnDbgAnalyze') && await page.isDisabled('#btnDebugEval'));
  assert.equal(await page.locator('#debugWatchList [data-name="prices[1]"] .debug-var-val').innerText(),'等待暂停');
  assert.equal((await rpc('wb_dap_eval',{...stale,expression:'adjustment'})).ok,false);
  const oldFrame=await rpc('wb_dap_frame',stale);
  const loss=/异常|断开|失联|意外|崩溃|连接中断/;
  const notice=await page.locator('#debugStatusText:visible, #editorRunOutput:visible')
    .filter({hasText:loss}).count();
  assert.deepEqual({
    ...children,oldFrameRejected:!!oldFrame.error,visibleError:notice>0,
    nativeError:loss.test(ended.lastError),revisionAdvanced:ended.revision>current.revision,
    frames:ended.frames.length,locals:ended.locals.length,frameId:ended.frameId,stopReason:ended.stopReason,
    running:ended.running,paused:ended.paused,finishing:ended.finishing,compiling:ended.compiling,
    builtExe:ended.builtExe,folderExists:fs.existsSync(folder)
  },{
    gdbExited:true,targetExited:true,oldFrameRejected:true,visibleError:true,
    nativeError:true,revisionAdvanced:true,frames:0,locals:0,frameId:-1,stopReason:'',
    running:false,paused:false,finishing:false,compiling:false,builtExe:'',folderExists:false
  });
  assert.match(oldFrame.error,/暂停位置已改变/);
  assert.deepEqual(await rpc('wb_dap_types'),{});
  assert.match((await rpc('wb_dap_variables',{...stale,variablesReference:3000})).error,/已改变/);
  assert.match((await rpc('wb_dap_set_int',{...stale,name:'adjustment',value:'2',previous:'1'})).error,/已改变/);
  await save();
  const next=await pause(22,8);
  assert.ok(next.stopId>before.stopId && next.buildId>before.buildId);
  assert.equal(next.lastError,'');
  assert.notEqual(next.builtExe,before.builtExe);
  assert.equal((await rpc('wb_dap_eval',{...stale,expression:'adjustment'})).ok,false);
  assert.match((await rpc('wb_dap_frame',stale)).error,/暂停位置已改变/);
  assert.equal((await rpc('wb_dap_status')).stopId,next.stopId);
  await key('F5');
  await page.locator('#editorDebugBar').waitFor({state:'hidden'});
  await page.waitForFunction(()=>/(?:^|\s)56(?:\s|$)/.test(document.querySelector('#editorRunOutput').textContent));
  assert.ok(!fs.existsSync(path.dirname(next.builtExe)));
  console.log('PASS isolated adapter loss, child and build cleanup, dirty text, relocated conditional breakpoint, stale frame rejection and amount=56');
}

async function run(dir) {
  const root=fixtureRoot(dir);
  let url;
  for(let i=0; i<80 && !url; i++) {
    await wait(200);
    url = fs.readFileSync(dir+'/out.log','utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  }
  assert.ok(url,'Desktop web server did not start');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:1480,height:910}});
  page.setDefaultTimeout(17000);
  const errors=[];
  page.on('response',res=>{if (res.status()===404) console.log('missing',new URL(res.url()).pathname.split('/assets/').pop())});
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  await page.addInitScript(()=>localStorage.setItem('zan.projectDiagnostics','off'));
  try {
    // Poll the listener outside the page so a Chromium error-page reload cannot interrupt the test.
    for (let attempt=0;;attempt++) {
      try {
        const response=await page.request.get(url,{timeout:2500});
        assert.equal(response.status(),200);
        break;
      } catch (error) {
        if (attempt>=20 || !/ECONNREFUSED|ECONNRESET|socket hang up/.test(error.message)) throw error;
        await wait(250);
      }
    }
    async function showEditor(){
      await page.goto(url,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
      await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    }
    const [doc]=await Promise.all([waitForAppOpen(page,root),showEditor()]);
    const at=path=>page.waitForFunction(path=>ZanEditor.getActiveFile()?.path===path,path);
    const press=key=>page.keyboard.press(key);
    const active=async()=>page.evaluate(()=>ZanEditor.getActiveFile().path);
    await at('src/App.zan');
    const rpc=(method,params={})=>page.evaluate(async ({method,params})=>{
      const response=await fetch('api/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,params})});
      return response.json();
    },{method,params});
    assert.equal(path.resolve((await rpc('wb_workspace_info')).rootPath),root);
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0];ed.setPosition({lineNumber:20,column:9});ed.focus()});
    await checkColors(page,rpc,doc);
    await press('F9');await press('F5');
    const locals=page.locator('#debugLocalsList'), watches=page.locator('#debugWatchList');
    const row=(box,name)=>box.locator(`.debug-var-item[data-name="${name}"]`);
    const value=(box,name)=>row(box,name).locator('.debug-var-val');
    const expectValue=async(box,name,text)=>value(box,name).filter({hasText:new RegExp('^'+text+'$')}).waitFor();
    const expand=async(box,name)=>row(box,name).locator('.debug-tree-toggle').click();
    const watch=async expr=>{await page.locator('#debugEvalInput').fill(expr);await press('Control+Enter')};
    const step=async n=>{await page.evaluate(()=>ed.focus());await press('F10');await page.waitForFunction(n=>ed.getPosition().lineNumber===n,n)};
    await row(locals,'order').waitFor({timeout:50000});
    const before=await rpc('wb_dap_status');
    console.log('Frame',before.frameId,'locals',await locals.innerText());
    await expectValue(locals,'amount','尚未进入作用域');
    await page.click('#btnDbgAnalyze');
    await page.locator('#pauseAttach:enabled').waitFor();
    assert.equal((await page.locator('#pauseLocals').innerText()).trim(),'adjustment = 1');
    assert.doesNotMatch(await page.locator('#pauseText').textContent(),/order|prices|0x|adjustment|amount/);
    await page.check('#pauseLocals input');await page.locator('#pauseText').filter({hasText:'int adjustment = 1'}).waitFor();
    await page.click('#pauseAttach');
    const question=page.locator('#taskMessageInput');
    await question.fill('保留当前问题');await page.click('#btnSendTaskMsg');
    await page.waitForFunction(()=>document.querySelector('#taskMessageInput').value==='保留当前问题');
    assert.ok(await page.isVisible('#pauseAttachment'));await page.click('#backToPause');
    await expand(locals,'order');await expectValue(locals,'Total','36');
    await expand(locals,'Item');await expectValue(locals,'Units','3');
    await expand(locals,'prices');await expectValue(locals,'[1]','12');
    await row(locals,'Units').locator('[data-watch]').click();
    await expectValue(watches,'order.Item.Units','3');
    await page.evaluate(()=>{ed.setPosition({lineNumber:14,column:22});ed.focus();ed.trigger('keyboard','editor.action.showHover',{})});
    await page.locator('.monaco-hover:visible').filter({hasText:'order.Item.Units = 3'}).first().waitFor();
    await press('Escape');
    await page.evaluate(()=>{ed.setPosition({lineNumber:17,column:16});ed.focus();return ed.getAction('zan.addWatch').run()});
    await expectValue(watches,'prices[1]','12');
    console.log('PASS runtime hover on nested field and add watch from array index');
    await watch('order.Total + prices[1]');await expectValue(watches,'order.Total + prices[1]','48');
    await watch('order');await expand(watches,'order');await expectValue(watches,'Total','36');
    const input=page.locator('#debugEvalInput');
    await input.fill('prices[adjustment]');await press('Enter');
    await page.locator('#debugEvalResult').filter({hasText:'prices[adjustment] = 12'}).waitFor();
    await input.fill('prices[3]');await press('Enter');
    await page.locator('#debugEvalResult').filter({hasText:'下标越界'}).waitFor();
    await input.fill('prices[1]');await press('Enter');
    await page.locator('#debugEvalResult').filter({hasText:'= 12'}).waitFor();
    console.log('PASS object, nested member, array, out-of-range, typed eval, editable watch tree');
    const edit=locals.locator('.debug-edit-int');
    await value(locals,'adjustment').focus();await press('F2');await edit.fill('6');await press('Escape');
    await expectValue(locals,'adjustment','1');
    await value(locals,'adjustment').dblclick();await edit.fill('2147483648');await press('Enter');assert.equal(await edit.count(),1);
    await edit.fill('7');await press('Enter');await expectValue(locals,'adjustment','7');
    assert.match(await value(locals,'adjustment').getAttribute('class'),/changed/);
    assert.match(await page.locator('#pauseAttachmentTitle').textContent(),/过期/);
    assert.equal(await page.locator('#pauseAttachmentText').textContent(),'');
    console.log('PASS only scoped int offered, no-model draft retained, F2 invalidates previous preview');
    const {stopId,frameId,frameVersion}=before;
    const stale={stopId,frameId,frameVersion};
    assert.match((await rpc('wb_dap_set_int',{...stale,name:'adjustment',value:'2',previous:'7'})).error,/已改变/);
    assert.equal((await rpc('wb_dap_eval',{...stale,expression:'adjustment'})).ok,false);
    assert.match((await rpc('wb_dap_variables',{...stale,variablesReference:3000})).error,/已改变/);
    await expectValue(locals,'Units','3');await expectValue(watches,'Total','36');
    await step(21);await expectValue(locals,'Total','43');await expectValue(watches,'Total','43');
    await expectValue(watches,'order.Total + prices[1]','55');
    assert.match(await value(locals,'Total').getAttribute('class'),/changed/);
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/zan-debug-tree.png'});
    await step(22);await expectValue(locals,'amount','55');await expectValue(locals,'[2]','19');
    await expand(locals,'prices');assert.equal(await row(locals,'[1]').count(),0);
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(1,1,1,1),text:'// unsaved edit\n'}]));
    await expectValue(watches,'prices[1]','无法求值');
    await expectValue(watches,'order.Item.Units','无法求值');
    assert.equal(await locals.locator('.debug-var-val.editable').count(),0);
    assert.equal(await row(locals,'order').locator('.debug-tree-toggle').count(),0);
    console.log('PASS F2 editing and unsaved source disables inferred reads and edits');
    await page.evaluate(()=>ed.focus());await press('F5');await page.locator('#editorDebugBar').waitFor({state:'hidden'});
    await expectValue(watches,'prices[1]','等待暂停');
    assert.equal(await row(locals,'Total').count(),0);
    assert.deepEqual(fs.readdirSync(dir+'/bin').filter(n=>n.includes('_debug_target') && n.endsWith('.json')),[]);
    await page.waitForFunction(()=>/(?:^|\s)55(?:\s|$)/.test(document.querySelector('#editorRunOutput').textContent));
    const output=await page.locator('#editorRunOutput').textContent();
    assert.doesNotMatch(output,/error: \[C0006\]/);
    console.log('Debug output',output);
    // The previous edit shifted all locations by one line. Shift this statement
    // again while the server is live and check the rendered UTF-16 positions.
    await page.evaluate(()=>{
      ed.focus();ed.setPosition({lineNumber:19,column:9});
      ed.revealLineInCenter(19,monaco.editor.ScrollType.Immediate);
      for(const text of ['/* 中文',' 😀',' */ ']) ed.trigger('keyboard','type',{text});
    });
    const ready=()=>page.waitForFunction(()=>{
      const row=[...ed.getDomNode().querySelectorAll('.view-line')].find(el=>el.textContent.includes('prices[2]'));
      if(!row) return false;
      const text=row.textContent.replaceAll('\u00a0',' '),start=text.indexOf('prices');
      if(!text.includes('/* 中文 😀 */ prices[2] = 19;')) return false;
      const colors=[...row.querySelectorAll('span[class]')].flatMap(el=>Array(el.textContent.length).fill(getComputedStyle(el).color));
      return [...'prices[2] = 19;'].every((c,i)=>colors[start+i]===(/\d/.test(c)?'rgb(181, 206, 168)':'rgb(230, 237, 243)'));
    });
    await ready();
    for(const enabled of [false,true]){
      await press('Control+,');await page.locator('#opt-colors').setChecked(enabled);await press('Escape');
      await page.waitForFunction(enabled=>ZanWorkspace.settings.colors===enabled,enabled);
      await ready();
    }
    console.log('PASS live edits with Unicode before an array reference, semantic colors off and on');
    assert.deepEqual(errors,[]);
    console.log('PASS inline int edit, Esc, overflow, stale handles, step refresh, changed values, amount=55 and cleanup');
    await checkAdapterExit(page,dir,rpc);
    assert.deepEqual(errors,[]);
  } catch(err) {
    // Ask the isolated desktop to close its managed job even if the adapter is
    // already dead. Never look for or terminate leftover processes by name.
    try {
      const call=async method=>(await page.request.post(new URL('api/rpc',url).href,{
        data:{method,params:{}},maxRedirects:0,timeout:5000
      })).json();
      const info=await call('wb_workspace_info'), st=await call('wb_dap_status');
      if(path.resolve(info.rootPath)===root && st.workspaceRoot && path.resolve(st.workspaceRoot)===root) {
        const stopped=await call('wb_dap_stop');
        assert.equal(stopped.running,false);
        assert.equal(stopped.compiling,false);
        assert.equal(stopped.builtExe,'');
        if(st.builtExe) assert.ok(!fs.existsSync(path.dirname(st.builtExe)),'debug directory still occupied');
        console.log('Fixture DAP stop acknowledged after failure');
      }
    } catch(cleanup) {console.error('Fixture DAP cleanup failed, launcher will close its isolated desktop',cleanup.message)}
    console.log(await page.evaluate(()=>['debugStatusText','debugLocalsList','debugEvalResult','debugWatchList','editorBreakpointPanel','editorStatusBps','debugFramesList','pubProgressText','pubStudioLog','newItemPreview','editorRunOutput'].map(id=>document.getElementById(id)?.textContent.slice(-1100))).catch(e=>e.message),errors);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-debug-failure.png'}).catch(()=>{});
    throw err;
  } finally {await browser.close()}
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});
