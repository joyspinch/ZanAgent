// Offline semantic handoff with the same Monaco instance and reference filters as the IDE.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const files={
  'src/App.zan':'class App {\n    int Total(Checkout order) { return order.Pay(); }\n}',
  'src/Checkout.zan':'class Checkout {\n    Invoice bill;\n    int Pay() { return bill.Price(1) + bill.Price(3); }\n}',
  'src/Invoice.zan':'class Invoice {\n    public int Price(int count) { return count; }\n    public int Price(string code) { return 2; }\n}',
  'src/Product.zan':'class Product { int ByName(Invoice bill) { return bill.Price("A"); } }',
  'tests/InvoiceTest.zan':'class InvoiceTest { int First(Invoice item) { return item.Price(1); } }',
  'src/Customer.zan':'class Customer { public int Points { get; set; } }',
  'src/Grant.zan':'class Grant { void Add(Customer user) { user.Points += 1; } }',
  'src/Report.zan':'class Report { int Balance(Customer user) { return user.Points; } }',
  'docs/Notes.md':'# Notes'
};
// node tests/editor.changes.cjs --desktop <running isolated zan-project-check directory>
async function desktopBaseline(page,dir){
  const fs=require('node:fs'),path=require('node:path');
  const root=fs.realpathSync(dir);
  assert.match(root,/[\\/]zan-project-check-[a-f\d]{32}$/i);
  assert.equal(fs.realpathSync(path.join(root,'src')),path.join(root,'src'));
  const url=fs.readFileSync(path.join(root,'out.log'),'utf8').match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)?.[1];
  assert.ok(url,'Expected a running isolated desktop fixture');
  page.setDefaultTimeout(17000);
  await page.addInitScript(()=>localStorage.setItem('zan.projectDiagnostics','off'));
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
  await page.click('#btnModeEditor');
  const workspace=await page.evaluate(()=>ZanEditor.workspaceRoot());
  assert.equal(fs.realpathSync(workspace),root);
  const rel=`src/Changes-${randomUUID()}.txt`, file=path.join(root,rel);
  const text='发票🙂\r\n正文\uFEFF保留\n', original=Buffer.from(text);
  const row=page.locator(`#changeRows [data-path="${rel}"]`);
  const compare=async(bytes,status)=>{
    fs.writeFileSync(file,bytes);
    await page.click('#changeCompare');
    await page.locator('#changeCompare:enabled').waitFor();
    assert.match(await row.innerText(),status);
    assert.deepEqual(fs.readFileSync(file),bytes);
  };
  fs.writeFileSync(file,original,{flag:'wx'});
  try {
    await page.evaluate(rel=>ZanEditor.openFile(rel),rel);
    await page.click('[data-dtab="changes"]');
    await page.click('#changeAdd');
    await row.locator('[data-act=write]').check();
    await page.click('#changeBaseline');
    await row.filter({hasText:'已记基线'}).waitFor();
    const marked=Buffer.from('\uFEFF'+text);
    await compare(marked,/磁盘已改/);
    const disk=await page.evaluate(({rel,workspace})=>zan.invoke('wb_read_file',
      {path:rel,expectedRoot:workspace,withDigest:true}),{rel,workspace});
    assert.equal(disk.content,text);
    assert.equal(disk.rawDigest.toLowerCase(),createHash('sha256').update(marked).digest('hex'));
    assert.equal(disk.digest.toLowerCase(),createHash('sha256').update(original).digest('hex'));
    await compare(original,/磁盘未改/);
    await compare(Buffer.from(text.replace('发票','账单')),/磁盘已改/);
    await compare(original,/磁盘未改/);
    console.log('PASS desktop change panel compares raw bytes across BOM-only edits, same-size text edits and restoration');
  } finally { fs.unlinkSync(file); }
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page=await browser.newPage({viewport:{width:1512,height:962}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack || e.message));
  page.setDefaultTimeout(7000);
  try {
    if (process.argv[2]==='--desktop') {
      await desktopBaseline(page,process.argv[3]);
      assert.deepEqual(errors,[]);
      return;
    }
    await loadEditor(page,files=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.disk=files; window.drafts=[]; window.openChangeTask=d=>drafts.push(d);
      window.zan={on(){},async invoke(method,params){
        if (window.baselineCalls && params?.path==='src/Invoice.zan' && ['wb_stat_file','wb_read_file'].includes(method))
          baselineCalls.push([method,params.expectedRoot,params.withDigest===true]);
        switch(method){
          case 'wb_solution_sources':
            if (params.only) return new Promise(resolve=>{window.httpRead={params,resolve};});
            window.httpPage=params;
            return new Promise(resolve=>{window.replyHttp=resolve;});
          case 'wb_change_impact':return new Promise(resolve=>{window.replyLookup=resolve;});
          case 'wb_lsp_start':return {workspaceRoot:'D:/Shop',warmed:false};
          case 'wb_list_files':return {ok:true,files:Object.keys(files).map(path=>({path,isZan:path.endsWith('.zan')}))};
          case 'wb_read_file': {
            const content=files[params.path], reply={ok:true,path:params.path,content,mtime:1};
            if (params.path!=='src/Invoice.zan' || !params.withDigest || window.omitRawVersion) return reply;
            const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
              byte=>byte.toString(16).padStart(2,'0')).join('');
            const bom=!!window.invoiceBom, digest=await hash(content);
            return {...reply,bom,digest,rawDigest:bom?await hash('\uFEFF'+content):digest,
              size:String(new TextEncoder().encode(content).length+(bom?3:0))};
          }
          case 'wb_stat_file': {
            const bom=params.path==='src/Invoice.zan'?window.invoiceBom:params.path==='tests/InvoiceTest.zan' && window.testBom;
            return {ok:true,exists:true,path:params.path,mtime:1,size:String(new TextEncoder().encode(files[params.path]).length+(bom?3:0))};
          }
          default:return {ok:true};
        }
      }};
    },files);
    const result=await page.evaluate(async()=>{
      const brief=document.getElementById('taskRequirements').cloneNode(true);
      brief.removeAttribute('id'); brief.style.width='316px';
      document.body.append(brief);
      const opened=[];
      const render=ZanTaskImpact.create(brief,path=>opened.push(path));
      const session={id:'alpha',taskId:7};
      const task={numericId:7,state:'RUNNING',writeFiles:'src/Invoice.zan,web/app.js,tests/InvoiceTest.zan',
        requirements:'<b>local only</b>',impactRows:[
          {path:'src/Invoice.zan',group:'实现',changed:true,test:'',field:'RewardPoints',fieldHint:'类型声明 · 第 2 行'},
          {path:'web/app.js',group:'界面',changed:false,test:''},
          {path:'tests/InvoiceTest.zan',group:'测试',changed:true,test:''}]};
      const show=()=>render(task,session,'one');
      show();brief.open=true;
      const draft=brief.textContent;
      task.state='FAILED';show();
      const failed=brief.textContent, noDraftOpen=!brief.querySelector('button');
      task.state='COMPLETED';
      task.impactRows[1].changed=true;
      task.impactRows[0].test=task.impactRows[2].test=task.impactRows[2].path;
      show();
      const button=brief.querySelector('li button');
      button.focus(); show();
      const stable=brief.open && document.activeElement===button && !brief.querySelector('b');
      const narrow=brief.querySelector('ul').scrollWidth<=brief.querySelector('ul').clientWidth;
      button.click();brief.querySelector('li span button').click();
      const completed=brief.textContent;
      render(task,session,'two');
      const collapsed=!brief.open;
      button.click();
      render(task,{id:'other',taskId:8},'two');
      const isolated=brief.hidden && !brief.textContent.includes('Invoice');
      render(task,{id:'free',taskId:0},'one');
      const empty=brief.hidden && !brief.textContent.includes('local only');
      brief.remove();
      return {stable,narrow,collapsed,isolated,empty,opened,draft,failed,noDraftOpen,completed};
    });
    assert.match(result.draft,/草稿已改 2\/3.*待改/s);
    assert.match(result.draft,/RewardPoints 线索 · 类型声明 · 第 2 行/);
    assert.match(result.failed,/上次草稿，未写入/);
    assert.match(result.completed,/已写入 3\/3.*直接链接于 tests\/InvoiceTest.zan.*未确认直接测试关联.*测试运行通过/s);
    assert.deepEqual(result.opened,['src/Invoice.zan','tests/InvoiceTest.zan']);
    for (const field of ['stable','narrow','collapsed','isolated','empty','noDraftOpen']) assert.equal(result[field],true,field);
    console.log('PASS task progress, failed draft, linked tests, narrow layout, focus and scope isolation');
    await page.evaluate(()=>{
      const root=ZanEditor.workspaceRoot();
      const data={activeProjectId:'shop',activeProjectRoot:root,taskWorkspace:root,activeSession:{taskId:1},
        tasks:[{numericId:1,id:'T-01',title:'计价',state:'RUNNING',writeFiles:'src/Invoice.zan'}]};
      data.activeTask={...data.tasks[0],state:'COMPLETED',evidenceKind:'targeted',updatedAtMs:123,reviewVersion:1};
      window.acceptanceCalls=0;
      const stats=window.trackStats={lists:0,reads:0,peak:0};
      const render=ZanTaskTracking.create(async(method,req)=>{
        if(method==='dispatchAction'&&req.startsWith('inspect_task_acceptance:')) {
          const call=++window.acceptanceCalls;
          if(call===1)throw Error('读取失败');
          if(call===4)await new Promise(resolve=>window.releaseCriteria=resolve);
          const offset=JSON.parse(req.slice(req.indexOf(':')+1)).offset;
          return {ok:true,total:2,next:offset?-1:1,criteria:['保留 <b>原文</b>','验证金额','重复','重复',...Array.from({length:35},(_,i)=>`条款${i}`)],skipped:[],
            files:offset?undefined:[{path:'src/Invoice.zan',group:'实现'},{path:'src/prices.sql',group:'存储'},
              {path:'web/Price.js',group:'界面'},{path:'tests/Case0.zan',group:'测试'},{path:'tests/Case1.zan',group:'测试'}],
            connections:[{test:`tests/Case${offset}.zan`,inputs:[{path:'src/Invoice.zan',line:1,read:false},...(offset?[{path:'src/prices.sql',line:2,read:true,readLine:10}]:[])]}],
            locations:[{path:`tests/Case${offset}.zan`,lines:offset?[9,12]:[],more:!!offset}],
            warnings:offset?[{message:'缺少原有需求标记 <i>金额</i>',path:'tests/Case1.zan',line:1}]:undefined,
            claims:[{index:0,line:offset+1,path:'tests/Case'+offset+'.zan',...(!offset?{check:'fee',conditionLine:2,reached:true}:{})},...(offset?[{index:-1,line:8,conditionLine:9,check:'check1',path:'tests/Case1.zan',text:'旧规则'}]:[])]};
        }
        if(method==='wb_list_files') {
          stats.lists++;
          return {ok:true,rootPath:root,files:Array.from({length:1500},(_,i)=>({path:`doc${i}.md`}))};
        }
        if(method!=='wb_index_sources'||!req.documents||req.rootPath!==root)throw Error('unexpected request');
        stats.reads+=req.files.length;stats.peak=Math.max(stats.peak,req.files.length);
        if(stats.lists===2)await new Promise(resolve=>window.releaseDocs=resolve);
        return {ok:true,items:req.files.map(({path})=>({ok:true,path,content:path==='doc0.md'?'T-01':'T-010'}))};
      },()=>{});
      window.pulseTracking=()=>{for(let i=0;i<50;i++){data.tasks[0].phase=String(i);render(data);}};
      window.pulseRecheck=()=>{
        const update=i=>render({...data,taskRecheck:{id:1,ticket:'run',state:'running',message:`复测 ${i}/50`}});
        update(1);
        const button=document.querySelector('#taskReviewList [role=status] button');
        button.focus();
        for(let i=2;i<=50;i++)update(i);
        return button.isConnected&&button.parentElement.textContent.includes('复测 50/50');
      };
      window.switchTracking=()=>render({...data,activeProjectId:'other',activeProjectRoot:'D:/Other',tasks:[]});
      pulseTracking();
    });
    assert.deepEqual(await page.evaluate(()=>trackStats),{lists:0,reads:0,peak:0});
    await page.evaluate(()=>document.getElementById('taskTracking').open=true);
    await page.waitForFunction(()=>document.getElementById('taskDocuments').textContent.includes('988 份未检查'));
    assert.equal(await page.evaluate(()=>acceptanceCalls),0);
    await page.evaluate(()=>document.getElementById('taskAcceptance').open=true);
    await page.waitForFunction(()=>document.querySelector('#taskAcceptance button')?.textContent==='重试');
    await page.evaluate(()=>document.querySelector('#taskAcceptance button').click());
    await page.waitForFunction(()=>document.getElementById('taskAcceptance').textContent.includes('1/39 有标记'));
    assert.equal(await page.locator('#taskAcceptance li').count(),32);
    assert.match(await page.locator('#taskAcceptance > summary').textContent(),/1 份测试需核对/);
    assert.match(await page.locator('#taskAcceptance').textContent(),/上次验收已执行 1\/1 条标记断言/);
    assert.match(await page.getByText('fee · tests/Case0.zan:2').getAttribute('title'),/上次验收已执行/);
    assert.match(await page.locator('#taskAcceptance .task-review').first().textContent(),/缺少原有需求标记 <i>金额<\/i>.*tests\/Case1.zan:1/);
    assert.equal(await page.locator('#taskAcceptance i').count(),0);
    assert.equal(await page.locator('#taskAcceptance details button').count(),0);
    const matrix=page.locator('#taskAcceptance .task-connections');
    assert.match(await matrix.innerText(),/跨层核对 · 5 个文件 · 1 个缺少直接关联/);
    await matrix.evaluate(el=>el.open=true);
    await page.waitForFunction(()=>document.querySelector('.task-connections')?.textContent.includes('运行时读取'));
    assert.match(await matrix.locator('div').first().textContent(),/界面 · web\/Price.js.*未确认直接测试关联/);
    assert.match(await matrix.textContent(),/运行时读取 · tests\/Case1.zan:10/);
    assert.equal(await matrix.getByText(/编译链接 · tests/).count(),2);
    await page.evaluate(()=>document.querySelector('#taskAcceptance details:not(.task-connections)').open=true);
    await page.waitForFunction(()=>document.querySelector('#taskAcceptance details:not(.task-connections)')?.textContent.includes('第 12 行'));
    assert.equal(await page.locator('#taskAcceptance details:not(.task-connections) button').count(),2);
    assert.match(await page.locator('#taskAcceptance details:not(.task-connections)').textContent(),/未识别，请人工核对.*仅列前 16 处/);
    const formats=page.locator('#taskAcceptance select');
    const copyLink=page.locator('#taskAcceptance li:first-child button').last();
    await formats.evaluate(element=>{element.value='+';element.dispatchEvent(new Event('change'))});
    assert.equal(await copyLink.getAttribute('title'),'// zan-check: T-01 check1_2 保留 <b>原文</b>');
    await formats.evaluate(element=>{element.value='check1';element.dispatchEvent(new Event('change'))});
    assert.equal(await copyLink.getAttribute('title'),'// zan-check: T-01 check1 保留 <b>原文</b>');
    await page.evaluate(()=>document.querySelector('#taskAcceptance > div > button').click());
    assert.match(await page.locator('#taskAcceptance li:last-child button').last().getAttribute('title'),/T-01 check1 条款34/);
    assert.equal(await page.locator('#taskAcceptance li').count(),39);
    assert.equal(await page.locator('#taskAcceptance li:first-child button').count(),3);
    assert.equal(await page.locator('#taskAcceptance li b').count(),0);
    assert.equal(await page.locator('#taskAcceptance li').filter({hasText:'需求重名'}).count(),2);
    await page.evaluate(()=>pulseTracking());
    assert.equal(await page.evaluate(()=>pulseRecheck()),true);
    assert.deepEqual(await page.evaluate(()=>trackStats),{lists:1,reads:512,peak:24});
    assert.equal(await page.locator('.task-doc-link').count(),1);
    assert.equal(await page.evaluate(()=>acceptanceCalls),3);
    await page.evaluate(()=>document.querySelector('#taskAcceptance > div > button:last-child').click());
    await page.waitForFunction(()=>window.releaseCriteria);
    await page.evaluate(()=>document.getElementById('findTaskDocuments').click());
    await page.waitForFunction(()=>window.releaseDocs);
    await page.evaluate(()=>{switchTracking();releaseDocs();releaseCriteria()});
    assert.equal(await page.locator('#taskDocuments').textContent(),'');
    assert.equal(await page.locator('#taskAcceptance > div').textContent(),'');
    console.log('PASS per-requirement lazy load, retry, paging, duplicates, no extra polling or cross-project response');
    assert.deepEqual(await page.evaluate(()=>trackStats),{lists:2,reads:536,peak:24});
    console.log('PASS 1500 document candidates, zero scans while collapsed, bounded batches, no rescans on progress and stale result isolation');
    const regression=await page.evaluate(async()=>{
      const root=ZanEditor.workspaceRoot(),path='tests/InvoiceTest.zan';
      const tasks=Array.from({length:34},(_,i)=>({numericId:i+1,id:`T-${String(i+1).padStart(2,'0')}`,state:'COMPLETED',
        title:`任务${i+1}`,dependencies:i===1?'T-01, 10':'',reviewVersion:1}));
      const data={activeProjectId:'shop',activeProjectRoot:root,taskWorkspace:root,tasks};
      const rows=tasks.map(t=>({id:t.numericId,reason:'需求变更',regression:{count:1,priority:1,missing:1,
        gaps:['<b>文本</b>'],tests:[{path,stale:1,example:'<i>旧规则</i>'}]}}));
      rows.at(-1).regression={skipped:true,count:1};
      const render=ZanTaskTracking.create(async(method,req)=>{
        if(method==='wb_list_files')return {ok:true,rootPath:root,files:[]};
        if(method==='dispatchAction'&&req.startsWith('sync_tasks_md:'))return {ok:true,rows,token:'preview'};
        throw Error(method);
      },()=>{});
      const panel=document.getElementById('taskTracking'),preview=document.getElementById('taskSyncPreview');
      render(data);await document.getElementById('btnSyncTasksMd').onclick();
      const firstPage=preview.querySelectorAll(':scope > div').length;
      const summary=preview.querySelector('.task-regression summary');
      summary.click();summary.focus();
      await new Promise(resolve=>setTimeout(resolve,20));
      tasks[0].reviewVersion++;render(data);
      const stable=summary.isConnected&&summary.parentNode.open&&preview.querySelectorAll('.task-regression button').length===1;
      const safe=!preview.querySelector('i,b')&&preview.textContent.includes('<i>旧规则</i>');
      const wait=preview.textContent.includes('先完成并复核 T-01、T-10');
      preview.querySelector(':scope > button').click();
      const lastPage=preview.querySelectorAll(':scope > div').length;
      const skipped=preview.textContent.includes('超出预览上限');
      preview.lastElementChild.click();
      tasks[0].review='需求变更';
      Object.assign(tasks[1],{review:'依赖 #1',testEntries:[path],evidenceFiles:[path]});
      render(data);
      const run=()=>[...panel.querySelectorAll('#taskReviewList button')].find(b=>b.textContent.includes('运行关联测试'));
      const blocked=run().disabled;
      tasks[0].review='';render(data);
      const ready=!run().disabled;
      for(const t of tasks)Object.assign(t,{review:'复核',evidenceFiles:Array.from({length:64},(_,i)=>`src/Unit${i}.zan`)});
      render(data);
      const reviews=panel.querySelector('#taskReviewList');
      const pageSize=reviews.querySelectorAll(':scope > div').length;
      const deferred=reviews.querySelectorAll(':scope > div > details button').length;
      reviews.querySelector(':scope > button').click();
      const reviewCount=reviews.querySelectorAll(':scope > div').length;
      reviews.querySelector('details').open=true;
      await new Promise(resolve=>setTimeout(resolve,25));
      const expanded=reviews.querySelectorAll(':scope > div > details button').length;
      render({...data,activeProjectId:'other',tasks:[]});
      return {firstPage,stable,safe,wait,lastPage,skipped,blocked,ready,pageSize,deferred,reviewCount,expanded};
    });
    assert.deepEqual(regression,{firstPage:32,stable:true,safe:true,wait:true,lastPage:34,skipped:true,blocked:true,ready:true,
      pageSize:24,deferred:0,reviewCount:34,expanded:64});
    console.log('PASS regression paging, lazy expansion, escaped text, dependency holds and release');
    await page.evaluate(async()=>{window.ed=monaco.editor.getEditors()[0];await ZanEditor.openFile('src/Invoice.zan',2,17);await ZanEditor.triggerReferences()});
    await page.locator('#referenceSummary').filter({hasText:'3 处引用'}).waitFor();
    await page.fill('#referenceFilter','Checkout');
    await page.click('#referenceCollect');
    const list=page.locator('#changeRows'), rows=list.locator('.change-file');
    const row=path=>list.locator(`[data-path="${path}"]`);
    const checkout=row('src/Checkout.zan');
    assert.equal(await rows.count(),2);
    await checkout.locator('[data-act=cycle]').click();
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Checkout.zan' && ed.getPosition().lineNumber===3);
    assert.equal(await page.evaluate(()=>ed.getPosition().column),files['src/Checkout.zan'].split('\n')[2].lastIndexOf('Price')+1);
    await page.click('[data-dtab=relations]');
    await page.click('.rel-collect');
    assert.equal(await rows.count(),4);
    assert.equal(await row('src/Product.zan').count(),0);
    assert.match(await row('src/App.zan').innerText(),/上游 2 层/);
    await page.click('#changeImpact');
    assert.equal(await rows.count(),4);
    await page.fill('#changeGoal','为发票计价增加数量折扣');
    await row('src/Invoice.zan').locator('[data-act=write]').check();
    await row('tests/InvoiceTest.zan').locator('[data-act=write]').check();
    await checkout.locator('[data-act=done]').check();
    await page.evaluate(()=>{window.baselineCalls=[];});
    await page.click('#changeBaseline');
    await row('src/Invoice.zan').filter({hasText:'已记基线'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>baselineCalls.slice(0,2)),[
      ['wb_stat_file','D:/Shop',false],['wb_read_file','D:/Shop',true]
    ]);
    await page.evaluate(()=>{disk['src/Invoice.zan']+=' ';});
    await page.click('#changeCompare');
    await row('src/Invoice.zan').filter({hasText:'磁盘已改'}).waitFor();
    assert.match(await row('tests/InvoiceTest.zan').innerText(),/磁盘未改/);
    await page.evaluate(()=>{disk['src/Invoice.zan']=disk['src/Invoice.zan'].slice(0,-1);});
    await page.click('#changeCompare');
    await row('src/Invoice.zan').filter({hasText:'磁盘未改'}).waitFor();
    await page.evaluate(()=>{window.invoiceBom=true;});
    await page.click('#changeCompare');
    await row('src/Invoice.zan').filter({hasText:'磁盘已改'}).waitFor();
    assert.match(await row('tests/InvoiceTest.zan').innerText(),/磁盘未改/);
    assert.match(await page.innerText('#changeProgress'),/未改 1/);
    await page.evaluate(()=>{window.invoiceBom=false;window.omitRawVersion=true;});
    await page.click('#changeCompare');
    await row('src/Invoice.zan').filter({hasText:'读取失败'}).waitFor();
    assert.match(await page.innerText('#changeProgress'),/未改 1/);
    await page.evaluate(()=>{window.omitRawVersion=false;window.testBom=true;});
    await page.click('#changeCompare');
    await row('tests/InvoiceTest.zan').filter({hasText:'磁盘已改'}).waitFor();
    assert.match(await row('src/Invoice.zan').innerText(),/磁盘未改/);
    await page.evaluate(()=>{window.testBom=false;delete window.baselineCalls;});
    await page.click('#changeCompare');
    await row('tests/InvoiceTest.zan').filter({hasText:'磁盘未改'}).waitFor();
    assert.match(await page.innerText('#changeProgress'),/未改 2/);
    console.log('PASS disk content and BOM-only changes, unavailable raw digest, restored bytes and legacy text comparison');
    assert.equal(await checkout.locator('[data-act=done]').isChecked(),true);
    if(process.env.SHOT_DIR) await page.locator('#editorWorkbenchStage').screenshot({path:process.env.SHOT_DIR+'/changes56.png'});
    await page.click('#changeTask');
    const task=await page.evaluate(()=>drafts[0]);
    assert.equal(task.writeFiles,'src/Invoice.zan,tests/InvoiceTest.zan');
    assert.match(task.features,/参考 src\/App.zan/);
    assert.doesNotMatch(task.features,/Product|return|bill\./);
    await page.check('#changePending');
    assert.equal(await rows.count(),3);
    await page.evaluate(()=>ed.executeEdits('test',[{range:new monaco.Range(1,1,1,1),text:'// moved\n'}]));
    await checkout.waitFor();
    assert.match(await checkout.innerText(),/未保存/);
    assert.equal(await checkout.locator('[data-act=cycle]').count(),0);
    await page.click('#changeTask');
    assert.equal(await page.evaluate(()=>drafts.length),1);
    await page.evaluate(()=>ZanEditor.openFile('docs/Notes.md'));
    await page.click('#changeAdd');
    assert.ok(await row('docs/Notes.md').locator('[data-act=write]').isDisabled());
    await page.click('#changeNext');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='tests/InvoiceTest.zan');
    await page.keyboard.press('Shift+F4');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='src/Checkout.zan');
    await page.keyboard.press('F4');
    await page.waitForFunction(()=>ZanEditor.getActiveFile().path==='tests/InvoiceTest.zan');
    await page.evaluate(()=>ZanEditor.onFileRenamed('tests/InvoiceTest.zan','tests/Billing.zan'));
    assert.equal(await row('tests/Billing.zan').locator('[data-act=write]').isChecked(),false);
    await page.evaluate(()=>ZanEditor.onFileDeleted('tests/Billing.zan'));
    assert.equal(await row('tests/Billing.zan').count(),0);
    page.once('dialog',dialog=>dialog.accept());
    await page.click('#changeClear');
    await page.evaluate(async()=>{await ZanEditor.openFile('src/Customer.zan',1,31);await ZanEditor.triggerReferences()});
    await page.selectOption('#referenceAccess','write');
    await page.click('#referenceCollect');
    assert.equal(await rows.count(),2);
    assert.match(await row('src/Grant.zan').innerText(),/读写/);
    assert.equal(await row('src/Report.zan').count(),0);
    await page.evaluate(()=>ed.getAction('zan.collectImpact').run());
    assert.equal(await rows.count(),3);
    assert.match(await row('src/Report.zan').innerText(),/读取/);
    await page.setViewportSize({width:1024,height:760});
    await page.waitForFunction(()=>document.getElementById('changePanel').clientWidth<650);
    assert.equal(await list.evaluate(e=>e.scrollWidth<=e.clientWidth && e.clientHeight>30),true);
    await page.fill('#changeGoal','核对积分');
    const lookup=async text=>{
      await page.click('#changeFind');await page.fill('#impactTerms',text);await page.press('#impactTerms','Enter');
      await page.waitForFunction(()=>typeof window.replyLookup==='function');
    };
    const reply=()=>page.evaluate(()=>{
      replyLookup({ok:true,scanned:1,hits:[{path:'web/test.js',group:'界面',name:'User',matched:'User',line:1,column:1}]});
      delete window.replyLookup;
    });
    await lookup('RewardPoints');await page.check('#impactField');await reply();
    assert.equal(await page.locator('#impactResults label').count(),0);
    assert.equal(await page.inputValue('#impactTerms'),'RewardPoints');
    assert.ok(await page.isDisabled('#impactApply'));
    await page.press('#impactTerms','Enter');
    await page.waitForFunction(()=>typeof window.replyLookup==='function');
    await page.evaluate(()=>{replyLookup({ok:false,error:'查找失败，请重试'});delete window.replyLookup;});
    await page.locator('#impactStatus').filter({hasText:'查找失败，请重试'}).waitFor();
    assert.ok(await page.evaluate(()=>document.activeElement===document.querySelector('#impactTerms')));
    await page.press('#impactTerms','Enter');
    await page.waitForFunction(()=>typeof window.replyLookup==='function');
    await page.evaluate(()=>{
      replyLookup({ok:true,scanned:2,field:'RewardPoints',hits:[{path:'web/test.js',group:'界面',name:'rewardPoints',matched:'界面成员',line:1,column:1,sites:[{name:'rewardPoints',line:1,column:1,role:'界面成员'}]},
        {path:'src/Account.zan',group:'实现',name:'Account',matched:'仅关键词 · account',line:2,column:2}]});
      delete window.replyLookup;
    });
    await page.locator('#impactStatus').filter({hasText:'1 份有字段线索'}).waitFor();
    assert.match(await page.innerText('#impactStatus'),/存储、接口、测试、实现未见字段/);
    await page.uncheck('#impactField');await page.keyboard.press('Escape');
    console.log('PASS field search ignores stale mode, keeps input and focus after failure, distinguishes keyword-only matches');
    await lookup('User');await page.keyboard.press('Escape');await reply();
    assert.ok(!await page.isVisible('#impactLookup'));
    assert.equal(await rows.count(),3);
    await lookup('User');await reply();await page.click('#impactApply');
    const text=row('web/test.js');assert.ok(await text.isVisible());
    await page.evaluate(()=>{disk['web/test.js']='renamed';});
    await text.locator('.change-path').click();
    await text.filter({hasText:'位置已失效'}).waitFor();
    assert.equal(await page.evaluate(()=>ZanEditor.getActiveFile().path),'src/Customer.zan');
    const openHttp=async root=>{
      await page.evaluate(root=>{
        const current=ZanEditor.workspaceRoot();
        ZanHttpPanel.setWorkspace(current,{root,projects:[{path:'Shop',manifest:'zan.proj'}]});
        ZanHttpPanel.open();
      },root);
      await page.waitForFunction(()=>typeof window.replyHttp==='function');
    };
    const apiSource='class Server { void Register(HttpRouter r) { r.Get("/points",handle); } }';
    const apiDigest=require('node:crypto').createHash('sha256').update(apiSource).digest('hex');
    const respond=async(overrides={})=>{
      await page.waitForFunction(()=>typeof window.replyHttp==='function');
      return page.evaluate(({source,digest,overrides})=>{
        const request=window.httpPage, name='src/Api.zan', stamp='1';
        const hit=request.verifyContent && request.knownDigests[name]===digest;
        replyHttp({ok:true,skipped:0,bytes:hit?0:source.length,directories:[],next:-1,
          directoryVersion:'page-v1',checkedBytes:source.length,
          files:[hit?{name,stamp,digest,unchanged:true}:{name,stamp,digest,source}],...overrides});
        delete window.replyHttp;
        return request;
      },{source:apiSource,digest:apiDigest,overrides});
    };
    const replyOnly=async source=>{
      await page.waitForFunction(()=>!!window.httpRead);
      const request=await page.evaluate(source=>{
        const {params,resolve}=window.httpRead;
        delete window.httpRead;
        resolve(source===null?{ok:false,retry:true}:{ok:true,skipped:0,files:[{name:params.only,stamp:'1',source}]});
        return [params.expectedRoot,params.path,params.directory,params.only];
      },source);
      assert.deepEqual(request,['D:/Shop','Shop','src','Api.zan']);
    };
    // A changed entity can invalidate the inferred JSON type even when the API file is clean.
    const originalModel=await page.evaluate(()=>ed.getValue());
    await page.evaluate(()=>ed.setValue('class Customer { public string Points { get; set; } }'));
    await openHttp('D:');
    await page.evaluate(()=>{
      replyHttp({ok:true,skipped:0,bytes:320,directories:[],next:-1,files:[
        {name:'src/Api.zan',stamp:'1',source:`[Route("points")] class C : ApiController {
          [HttpGet] void Show(Customer customer) { JsonWriter w=new JsonWriter(); w.WriteStartObject();
            w.WriteProperty("points", customer.Points);w.WriteEndObject();this.Json(w.ToJson()); } }`},
        {name:'src/Customer.zan',stamp:'1',source:disk['src/Customer.zan']}]});
      delete window.replyHttp;
    });
    await page.fill('#httpQuery','Customer.Points');
    await page.click('#httpTrack');
    const dirtyField=page.locator('.http-field');
    await dirtyField.waitFor();
    assert.match(await dirtyField.innerText(),/实体定义 · Customer.Points · string.*未保存/);
    assert.match(await dirtyField.innerText(),/写入 · string/);
    assert.ok(await page.locator('.http-site input').isDisabled());
    await page.click('.http-task summary');
    await page.locator('.http-task input[value="src/Api.zan"]').check();
    await page.click('.http-task button');
    assert.match(await page.innerText('#httpHint'),/请先保存/);
    assert.equal(await page.evaluate(()=>disk['src/Customer.zan']),files['src/Customer.zan']);
    await page.click('#httpTrack'); await page.click('#httpClose');
    await page.evaluate(text=>ed.setValue(text),originalModel);
    console.log('PASS unsaved entity takes precedence, blocks review and task handoff, preserves disk');
    await openHttp('D:'); await respond();
    await page.click('#httpTrack');
    const reviewBox=page.locator('.http-site input'), reviewProgress=page.locator('#httpProgress');
    await reviewBox.click();
    await replyOnly(null);
    await page.locator('#httpHint',{hasText:'稍后重试'}).waitFor();
    assert.match(await reviewProgress.innerText(),/0\/1/);
    assert.ok(!await reviewBox.isChecked());
    // Same stamp, length and route. Reject the old snapshot even if only the handler changed.
    await reviewBox.click();
    await replyOnly(apiSource.replace('handle','update'));
    // Even if the file changes back before the directory check, discard this click.
    await respond();
    await reviewProgress.filter({hasText:/0\/1.*重新核对/}).waitFor();
    assert.ok(!await reviewBox.isChecked());
    assert.ok(await reviewBox.evaluate(box=>document.activeElement===box && !box.indeterminate));
    assert.equal(await page.evaluate(()=>typeof window.replyHttp),'undefined');
    await page.locator('.http-site input').check();
    await replyOnly(apiSource);
    const first=await respond({next:1});
    assert.equal(first.verifyContent,true);
    assert.equal(first.knownDigests['src/Api.zan'],apiDigest);
    const second=await respond({ok:false,retry:true,files:[]});
    assert.equal(second.offset,1);
    assert.equal(second.directoryVersion,'page-v1');
    await page.locator('#httpHint',{hasText:'稍后重试'}).waitFor();
    assert.ok(!await reviewBox.isChecked());
    assert.match(await reviewProgress.innerText(),/0\/1/);
    await reviewBox.click();
    await replyOnly(apiSource);
    await respond({checkedBytes:32*1024*1024+1});
    await page.locator('#httpHint',{hasText:'稍后重试'}).waitFor();
    assert.ok(!await reviewBox.isChecked());
    await reviewBox.click();
    await replyOnly(apiSource);
    await page.waitForFunction(()=>typeof window.replyHttp==='function');
    await reviewBox.click();
    await respond();
    assert.ok(!await reviewBox.isChecked());
    assert.match(await reviewProgress.innerText(),/0\/1/);
    // A clean tab outside the old evidence can gain a caller and be saved or
    // reverted before the response. The model revision must retire that walk.
    await reviewBox.click();
    await replyOnly(apiSource);
    await page.waitForFunction(()=>typeof window.replyHttp==='function');
    await page.evaluate(()=>{
      const text=ed.getValue();
      ed.setValue(text+'\n// edit during review');
      ed.setValue(text);
    });
    await respond();
    await page.locator('#httpHint',{hasText:'稍后重试'}).waitFor();
    assert.ok(!await reviewBox.isChecked());
    assert.equal(await page.evaluate(()=>ed.getValue()),originalModel);
    await reviewBox.click();
    await replyOnly(apiSource);
    await respond();
    await reviewProgress.filter({hasText:/1\/1/}).waitFor();
    console.log('PASS HTTP single-file read failure, stale digest, directory retry, checked byte limit, retained focus and successful retry');
    await page.click('.http-task summary'); await page.locator('.http-task input').check();
    const totalDrafts=await page.evaluate(()=>drafts.length);
    await page.click('.http-task button');
    await respond({ok:false,retry:true});
    await page.locator('#httpHint',{hasText:'稍后重试'}).waitFor();
    assert.ok(await reviewBox.isChecked());
    assert.match(await reviewProgress.innerText(),/待核验.*1\/1/);
    assert.ok(await page.locator('.http-task input').isChecked());
    assert.equal(await page.evaluate(()=>drafts.length),totalDrafts);
    await page.click('.http-task button');
    await page.waitForFunction(()=>typeof window.replyHttp==='function');
    await page.keyboard.press('Escape'); await respond();
    await page.waitForFunction(()=>!document.querySelector('#httpPanel').open);
    assert.equal(await page.evaluate(()=>drafts.length),totalDrafts);
    await openHttp('D:');await respond();
    assert.ok(await page.locator('.http-site input').isChecked());
    await page.click('#httpRefresh');
    await page.waitForFunction(()=>typeof window.replyHttp==='function');
    await page.evaluate(()=>ZanHttpPanel.setWorkspace('D:/Elsewhere',undefined));
    await respond();
    assert.ok(!await page.isVisible('#httpPanel'));
    await lookup('User');
    await page.evaluate(()=>ZanEditor.onWorkspaceChanged('D:/Elsewhere',true));await reply();
    await openHttp('D:/Elsewhere');await respond();
    await page.locator('#httpList [data-key]').waitFor();
    assert.equal(await page.getAttribute('#httpTrack','aria-pressed'),'false');
    assert.equal(await page.locator('.http-site input').count(),0);
    await page.click('#httpClose');
    assert.ok(!await page.isVisible('#impactLookup'));
    assert.equal(await page.inputValue('#impactTerms'),'');
    assert.equal(await page.locator('#impactResults label').count(),0);
    assert.equal(await page.inputValue('#changeGoal'),'');
    assert.equal(await rows.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS filtered references, exact overload, indirect impact, review, navigation, stale/dirty handoff, rename, delete, HTTP handoff cancellation and workspace reset');
  }catch(error){console.error(errors,await page.locator('#changePanel').innerText());throw error;}
  finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
