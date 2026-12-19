// Executed only inside the isolated WebView2 exit fixture. All disk reads and writes use the app bridge.
async function verifyDesigner({root, rpc, el, until, click, check, ed, waitPreview}) {
  const html = 'src/OrderForm.html', zanPath = 'src/OrderForm.zan';
  const layout = '<body><button id="submit" data-on-click="OnSubmit">提交订单</button></body>';
  const business = 'class OrderForm {\n    public int KeepBusiness() { return 7; }\n}\n';
  const read = path => rpc('wb_read_file', {path, withDigest:true, expectedRoot:root});
  const write = (path, content, options={}) => rpc('wb_write_file', {path, content, expectedRoot:root, ...options});
  const log = () => el('dsPreviewLogPre').textContent;
  const pill = () => el('dsPreviewPill').textContent;
  const save = async (id='dsBtnWrite') => {
    click(id);
    await until(() => !ZanDesigner.isSaving());
    await Promise.resolve();
  };
  const fail = message => check(pill().includes('未完成') && log().includes(message), message+' expected, got '+pill()+' '+log());
  check(!(await read('../bad')).missing && !(await read('src')).missing && (await read(html)).missing, 'missing flag');
  check(!(await write(html, layout, {expectedRoot:root+'/wrong'})).ok, 'wrong root accepted');
  check((await write(html, layout, {expectedDigest:'missing'})).digest, 'missing create');
  check((await write(html, 'overwrite', {expectedDigest:'missing',force:true})).conflict, 'duplicate create');
  check((await write(html, 'overwrite', {expectedMtime:'invalid'})).conflict, 'mtime ignored');
  check((await write(zanPath, business)).ok, 'business setup');
  await ZanEditor.openFile(zanPath);
  await ZanEditor.openFile(html);
  await ZanEditor.openActiveInDesigner(false);
  check(el('dsWinTitle')?.textContent.includes(html), 'designer import '+el('workbenchToast')?.textContent);
  const canvas = () => ZanDesigner.getGeneratedCode().html;
  click('dsBtnCode');
  const area=el('dsCodeArea');
  area.value=area.value.replace('提交订单','提交订单确认');
  area.dispatchEvent(new Event('input'));
  window.dispatchEvent(new Event('resize'));
  click('dsBtnRunPreview');
  check(log().includes('同步回画布') && !el('dsBtnRunPreview').disabled,'preview ignored HTML draft');
  await save();
  fail('同步回画布');
  check(area.value.includes('提交订单确认') && (await read(html)).content===layout, 'draft lost on resize or Ctrl+S');
  click('dsBtnApplyCode');
  click('dsBtnCode');
  const preview = canvas();
  check(preview.includes('提交订单确认'),'draft did not reach canvas');
  const external = business.replace('7','9');
  await write(zanPath, external);
  await save('dsBtnOpenZan');
  fail('外部修改');
  check((await read(html)).content === layout && (await read(zanPath)).content === external &&
    canvas() === preview && el('btnModeDesigner').classList.contains('active'), 'conflict lost source or switched modes');
  await write(zanPath, business);
  await write(html, layout.replace('订单','外部'));
  await save();
  fail('外部修改');
  check((await read(html)).content.includes('外部'), 'stale layout overwritten');
  await write(html, layout);
  ed.setValue('pending');
  check(ZanEditor.isFileUnsettled(html.toUpperCase()), 'dirty path normalization');
  await save();
  fail('未保存');
  check(ed.getValue()==='pending' && (await read(html)).content===layout,'editor draft lost');
  ed.setValue(layout);

  // Inject a real competing write after preflight, then submit the original guarded request.
  const invoke = zan.invoke;
  const writes = [];
  let race = true, denied = true;
  zan.invoke = async (method, params) => {
    if (method==='wb_read_file' && params.path===zanPath && denied) return {ok:false,error:'模拟读取失败'};
    if (method==='wb_lsp_save_batch' && params.op==='save') {
      writes.push(...params.files.map(f=>f.path));
      if (race && params.files.some(f=>f.path===zanPath)) {
        race = false;
        await invoke('wb_write_file',{path:zanPath,content:external});
      }
    }
    return invoke(method,params);
  };
  try {
    await save();
    fail('模拟读取失败');
    check(!writes.length, 'wrote before preflight');
    denied = false;
    click('dsBtnWrite');
    check(ZanDesigner.isSaving() && !zan.window.canReload(), 'reload allowed during save');
    click('btnClose');
    click('dsBtnWrite');
    await until(()=>!ZanDesigner.isSaving());
    fail('外部修改');
    check(writes.join() === [html,zanPath].join() && (await read(html)).content === layout &&
      (await read(zanPath)).content === external && canvas() === preview, 'partial save or duplicate submission');
    await write(zanPath,business);
    await save();
    check(writes.join() === [html,zanPath,html,zanPath].join() && pill().includes('事件桩'), 'retry '+writes+' '+pill()+' '+log());
    await save();
    check(writes.length === 4 && !pill().includes('未完成'), 'unchanged files rewritten');
  } finally { zan.invoke = invoke; }
  check(ed.getValue()===preview, 'open layout not refreshed');
  await ZanEditor.openFile(zanPath);
  check(ed.getValue().includes('KeepBusiness') && ed.getValue().includes('void OnSubmit('), 'background tab not refreshed');
  const raw = '<body><!-- hand-written --><button id="custom" data-on-click="OnCustom">Check</button></body>';
  const code = '// [HtmlView("Wrong.html")]\n[HtmlView("CustomView.html")]\npublic partial class Logic {\n    public void OnCustom() {}\n}';
  await write('src/CustomView.html',raw);
  await write('src/Logic.zan',code);
  await ZanEditor.openFile('src/Logic.zan');
  await ZanEditor.openActiveInDesigner(false);
  check(ZanDesigner.focusNodeByEventOrId('custom').ok,'custom HtmlView not imported');
  document.querySelector('[data-event-jump="click"]').click();
  await until(()=>!ZanDesigner.isSaving() && el('btnModeEditor').classList.contains('active'));
  check(ZanEditor.getActivePath()==='src/Logic.zan' && ed.getPosition().lineNumber===4 &&
    (await read('src/CustomView.html')).content===raw && (await read('src/CustomView.zan')).missing,
    'event navigation changed original HTML or used wrong file');
  click('btnModeDesigner');
  click('dsBtnUndo');
  ZanDesigner.loadTemplate('blank');
  const newName = ZanDesigner.getGeneratedCode().className;
  click('dsBtnUndo');
  check(el('dsWinTitle').textContent.includes(html), 'undo target');
  await save();
  check(!pill().includes('未完成'), 'undo lost digest');
  click('dsBtnRedo');
  await save();
  check((await read('src/'+newName+'.html')).ok && (await read('src/'+newName+'.zan')).ok, 'new design '+pill()+' '+log());
  ZanDesigner.loadTemplate('blank');
  await save();
  fail('已存在');
  const status = () => rpc('wb_designer_preview_status',{});
  const start = params => rpc('wb_designer_preview',{...ZanDesigner.getGeneratedCode(),expectedRoot:root,...params});
  const stop = ticket => rpc('wb_designer_preview_stop',{ticket,expectedRoot:root});
  // Hold a successful loopback reply inside the real bridge, before it frees the run lane.
  async function withRunHeld(exercise) {
    const fetch = window.fetch, sent = [];
    let release, held = false, failure;
    const gate = new Promise(resolve=>{release=resolve});
    window.fetch = async function(url, init) {
      let method;
      if (typeof init?.body==='string' && String(url).endsWith('/api/rpc')) method=JSON.parse(init.body).method;
      if (method?.startsWith('wb_designer_preview')) sent.push(method);
      const reply = await fetch.apply(this,arguments);
      if (method==='wb_run_status' && !held) {
        const value = await reply.clone().json();
        check(reply.ok && Number.isInteger(value.session) && typeof value.running==='boolean','invalid run status reply');
        held=true;
        await gate;
      }
      return reply;
    };
    const pending = rpc('wb_run_status',{}).catch(error=>{failure=error});
    try {
      await until(()=>held || failure);
      if (failure) throw failure;
      await exercise(sent);
      release();
      await pending;
      if (failure) throw failure;
      return {sent, snapshot:await status()};
    } finally {
      release();
      window.fetch=fetch;
    }
  }
  const confirmProcess = async (kind, pid) => {
    await write('phase.txt',kind+' '+pid);
    await until(async () => (await read('confirmed.txt')).content===kind+' '+pid);
  };
  check(!(await start({expectedRoot:root+'/other'})).ok, 'wrong preview project');
  const beforeCancel=canvas();
  let readyBeforeRelease=false;
  const {sent,snapshot:afterCancel}=await withRunHeld(async ()=>{
    click('dsBtnRunPreview');
    check(el('dsBtnRunPreview').disabled,'queued start not guarded');
    click('dsBtnStopPreview');
    await new Promise(resolve=>setTimeout(resolve,0));
    readyBeforeRelease=!el('dsBtnRunPreview').disabled && pill().includes('取消');
  });
  check(!sent.includes('wb_designer_preview') && !sent.includes('wb_designer_preview_stop') &&
    afterCancel.phase==='idle' && readyBeforeRelease && canvas()===beforeCancel,
    `late preview after queue cancellation phase=${afterCancel.phase} ready=${readyBeforeRelease} calls=${sent.join(',')}`);
  click('dsBtnRunPreview');
  check(el('dsBtnRunPreview').disabled, 'preview not guarded');
  const build = await waitPreview('initial','building');
  await confirmProcess('compiler',build.pid);
  check(!(await start({})).ok && !(await stop('old')).ok, 'duplicate or stale stop accepted');
  window.__zan_event_dispatch('designer_preview_status',{ticket:'old',root,phase:'error',message:'stale'});
  check(pill()!=='stale' && (await status()).ticket===build.ticket,'preview superseded');
  await save();
  fail('已存在');
  check(el('dsBtnStopPreview').style.display!=='none','save hid preview stop');
  await withRunHeld(async sent=>{
    click('dsBtnStopPreview');
    check(el('dsBtnStopPreview').disabled,'duplicate stop enabled');
    let observed, failure;
    status().then(value=>{observed=value},error=>{failure=error});
    await until(()=>observed || failure);
    if (failure) throw failure;
    check(sent.includes('wb_designer_preview_stop') && observed.ticket===build.ticket &&
      ['stopping','cancelled'].includes(observed.phase),'preview stop/status did not pass the held run reply');
  });
  await waitPreview('initial','cancelled');
  await until(()=>!el('dsBtnRunPreview').disabled);
  await confirmProcess('released',build.pid);
  const retry = await start({className:'Retry',zan:'using System.Threading; class Retry { static void Main() { Thread.Sleep(60000); } }'});
  check(retry.ok && retry.ticket!==build.ticket,'preview retry rejected');
  const running = await waitPreview('retry','running');
  await confirmProcess('window',running.pid);
  check(!(await stop(build.ticket)).ok && (await stop(running.ticket)).ok, 'retry cancellation');
  await waitPreview('retry','cancelled');
  await confirmProcess('released',running.pid);
  check((await start({zan:'class Broken {'})).ok, 'compile error fixture');
  const failed = await waitPreview('broken','error');
  check(failed.message.includes('编译失败') && failed.output && failed.exitCode!==0, 'missing diagnostics '+JSON.stringify(failed));
  check((await start({zan:'class Done { static void Main() {} }'})).ok, 'normal exit fixture');
  check((await waitPreview('normal','exited')).exitCode===0,'normal exit not acknowledged');
  check((await start({zan:'using System; class Failed { static void Main() { Console.WriteLine("tail"); Environment.Exit(7); } }'})).ok,'failed process fixture');
  const crashed = await waitPreview('abnormal','error');
  check(crashed.exitCode===7 && crashed.message.includes('异常退出') && crashed.output.includes('tail'),
    'wrong runtime result '+JSON.stringify(crashed));
  const currentRoot = ZanEditor.workspaceRoot;
  try {
    ZanEditor.workspaceRoot = () => root+'/other';
    await save();
    fail('工程已切换');
    ZanDesigner.onWorkspaceChanged();
    check(el('dsBtnUndo').disabled, 'history crossed project boundary');
  } finally {
    ZanEditor.workspaceRoot = currentRoot;
    ZanDesigner.onWorkspaceChanged();
  }
  click('btnModeEditor');
}
