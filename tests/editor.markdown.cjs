// Real editor and tracking panel, fixed in-memory inputs, no project files or AI calls.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await loadEditor(page,()=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      const sections=Array.from({length:1100},(_,i)=>`## 章节 ${i}\n\n核对 **用户积分** 及 \`reward_points\` 的写入、读取和变更记录。[返回](#章节-0)\n\n- [x] 设计\n- [ ] 实现\n\n\`\`\`zan\nint points = ${i};\n\`\`\`\n`);
      window.guide=sections.join('\n');
      window.related='```zan-task T-01\n积分\n```\n\n'+sections.slice(0,450).join('\n');
      const files={'src/App.zan':'class App {}','Guide.md':guide,'Index.md':'# 导读\n\n[末节](Guide.md#章节-1099)'};
      files['List.md']=Array.from({length:4000},(_,i)=>`${i+7}. [x] 核对 **积分 ${i}** 和 \`reward_points\``).join('\n');
      files['Table.md']='| 序号 | 积分 | 说明 |\n|---|---:|---|\n'+
        Array.from({length:2000},(_,i)=>`| ${i} | ${i*20} | 验收 **结果** 与 \`reward_points\` |`).join('\n');
      window.zan={on(){},async invoke(method,params){
        if(method==='wb_lsp_start')return {workspaceRoot:'D:/Shop',warmed:false};
        if(method==='wb_list_files')return {ok:true,files:Object.keys(files).map(path=>({path,isZan:path.endsWith('.zan')}))};
        if(method==='wb_read_file')return {ok:true,path:params.path,content:files[params.path],mtime:1};
        if(method==='wb_stat_file')return {ok:true,exists:true,mtime:1};
        return {ok:true};
      }};
    });
    await page.evaluate(async()=>{
      window.$md=id=>document.getElementById(id);
      window.view=mode=>document.querySelector(`#mdBar [data-view=${mode}]`).click();
      const rootPath=ZanEditor.workspaceRoot();
      const render=ZanTaskTracking.create(async(method,params)=>{
        if(method==='wb_list_files')return {ok:true,rootPath,files:Array.from({length:24},(_,i)=>({path:`task-${i}.md`}))};
        return {ok:true,items:params.files.map(({path})=>({ok:true,path,content:related,digest:path}))};
      },()=>{});
      window.selectTask=(requirements='')=>render({activeProjectId:'Shop',activeProjectRoot:rootPath,taskWorkspace:rootPath,
        tasks:[{id:'T-01',numericId:1,title:'积分',requirements}],activeSession:{taskId:1}});
      selectTask();
      await ZanEditor.openFile('Guide.md',1,1);
    });
    await page.waitForTimeout(300);
    for(const action of ['preview','scan'])for(let i=0;i<4;i++){
      const result=await page.evaluate(async action=>{
        const preview=action==='preview',body=$md('mdBody'),outline=$md('mdOutline'),panel=$md('taskTracking'),docs=$md('taskDocuments');
        const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
        const start=performance.now();let last=start,max=0;
        const timer=setInterval(()=>{const now=performance.now();max=Math.max(max,now-last);last=now;},8);
        if(preview)view('preview');else panel.open=true;
        const ready=()=>preview?outline.length===1100&&!$md('mdPreview').hasAttribute('aria-busy'):docs.textContent.includes('需求段 24 份一致');
        while(!ready()&&performance.now()-start<10000)await delay(8);
        if(!ready())throw Error((preview?body:docs).textContent.slice(0,120));
        void $md('mdPreview').scrollHeight;
        const elapsed=Math.round(performance.now()-start);
        await delay(80);clearInterval(timer);
        const count=preview?body.querySelectorAll('li input:checked').length:docs.querySelectorAll('.task-doc-link').length;
        if(preview)view('source');else panel.open=false;
        await delay(120);
        return {maxTickMs:Math.round(max),readyMs:elapsed,count};
      },action);
      console.log(action,i?'warm':'cold',JSON.stringify(result));
      assert.equal(result.count,action==='preview'?1100:24);
    }
    for(const path of ['List.md','Table.md']){
      await page.evaluate(path=>ZanEditor.openFile(path,1,1),path);
      await page.waitForTimeout(200);
      for(let i=0;i<4;i++){
        const result=await page.evaluate(async path=>{
          const delay=ms=>new Promise(ok=>setTimeout(ok,ms)),body=$md('mdBody'),p=$md('mdPreview');
          const begin=performance.now();let last=begin,max=0;
          const timer=setInterval(()=>{const now=performance.now();max=Math.max(max,now-last);last=now;},8);
          view('preview');
          while(p.hasAttribute('aria-busy') && performance.now()-begin<10000)await delay(8);
          void p.scrollHeight;
          const readyMs=Math.round(performance.now()-begin);
          await delay(80);clearInterval(timer);
          const rows=body.querySelectorAll(path==='List.md'?'ol>li':'tbody>tr');
          const tail=rows[rows.length-1];
          if(!tail)throw Error(body.textContent.slice(0,100));
          const number=path==='List.md'?tail.parentElement.start+tail.parentElement.childElementCount-1:tail.cells[0].textContent;
          tail.scrollIntoView({block:'center'});await delay(80);
          const r=tail.getBoundingClientRect(),pRect=p.getBoundingClientRect();
          if(r.top<pRect.top || r.bottom>pRect.bottom)throw Error('last row unreachable');
          if(path==='Table.md'){
            const table=tail.closest('table'),headers=table.tHead.rows[0].cells;
            const aligned=()=>Array.from(tail.cells).every((cell,index)=>{
              const a=cell.getBoundingClientRect(),b=headers[index].getBoundingClientRect();
              return Math.abs(a.left-b.left)<1 && Math.abs(a.right-b.right)<1;
            });
            if(!aligned())throw Error('misaligned columns');
            table.style.width='275px';
            table.scrollLeft=150;
            if(!aligned() || table.scrollLeft<=0)throw Error('narrow table scroll');
            table.style.removeProperty('width');
            if(tail.dataset.line!=='2002' || getComputedStyle(tail.cells[1]).textAlign!=='right')throw Error('lost line or alignment');
          }
          view('source');await delay(120);
          return {maxTickMs:Math.round(max),readyMs,count:rows.length,number};
        },path);
        console.log(path,i?'warm':'cold',JSON.stringify(result));
        assert.equal(result.count,path==='List.md'?4000:2000);
        assert.equal(result.number,path==='List.md'?4006:'1999');
      }
    }
    await page.evaluate(()=>ZanEditor.openFile('Guide.md',1,1));
    await page.evaluate(async()=>{
      const RealWorker=window.Worker;
      window.pendingJobs=0;
      window.Worker=class extends RealWorker {
        constructor(url,...args){
          if(url==='zan-markdown-worker.js' && window.failNext){
            window.failNext=false;throw Error('test startup failure');
          }
          super(url,...args);
          if(url==='zan-markdown-worker.js'){
            pendingJobs++;
            this.terminate=()=>{pendingJobs--;super.terminate();};
          }
        }
      };
      window.failNext=true;
      view('preview');
    });
    await page.getByRole('button',{name:'重试预览'}).click();
    await page.waitForFunction(()=>$md('mdOutline').length===1100);
    await page.evaluate(async()=>{
      view('source');view('preview');
      if(pendingJobs!==1)throw Error('missing pending preview');
      await ZanEditor.openFile('Index.md');
    });
    await page.locator('#mdBody a').click();
    await page.waitForFunction(()=>$md('mdOutline').value==='1099');
    const visible=()=>page.evaluate(()=>{
      const h=$md('mdBody').querySelector('[data-anchor="章节-1099"]').getBoundingClientRect();
      const p=$md('mdPreview').getBoundingClientRect();
      return h.top>=p.top && h.bottom<=p.bottom;
    });
    await page.waitForTimeout(120);
    assert.ok(await visible(),'cross-document heading not visible');
    await page.evaluate(()=>{view('source');view('split')});
    await page.waitForFunction(()=>$md('mdOutline').length===1100);
    await page.waitForTimeout(120);
    assert.ok(await visible(),'scroll position lost');
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.getModel().setValue('# 草稿一');
      ed.focus();
    });
    await page.waitForFunction(()=>$md('mdBody').textContent.includes('草稿一'));
    await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      ed.getModel().setValue(guide);
      const change=()=>{
        if(!pendingJobs)return setTimeout(change,1);
        ed.getModel().setValue('# 未保存的最新草稿');
        ed.setSelection(new monaco.Selection(1,3,1,6));
      };
      change();
    });
    await page.waitForFunction(()=>$md('mdBody').textContent.includes('未保存的最新草稿'));
    assert.deepEqual(await page.evaluate(()=>{
      const ed=monaco.editor.getEditors()[0];
      return [ed.hasTextFocus(),ed.getModel().getValueInRange(ed.getSelection()),$md('mdOutline').length,pendingJobs];
    }),[true,'未保存',1,0]);
    await page.evaluate(()=>{window.failNext=true;$md('taskTracking').open=true});
    await page.locator('#taskDocuments button',{hasText:'重新检查'}).waitFor({state:'attached'});
    await page.evaluate(()=>$md('taskDocuments').querySelector('button').click());
    await page.waitForFunction(()=>$md('taskDocuments').textContent.includes('24 份一致'));
    await page.evaluate(()=>{
      $md('findTaskDocuments').click();
      queueMicrotask(()=>selectTask('新增核对规则'));
    });
    await page.waitForFunction(()=>$md('taskDocuments').textContent.includes('24 份待更新'));
    await page.evaluate(()=>{
      $md('findTaskDocuments').click();
      const close=()=>{
        if(!pendingJobs)return setTimeout(close,1);
        $md('taskTracking').open=false;
      };
      close();
    });
    await page.waitForFunction(()=>!$md('taskTracking').open && pendingJobs===0);
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#taskDocuments').textContent(),'');
    assert.deepEqual(errors,[]);
    console.log('PASS retry, cancellation, anchor, scroll, draft selection, requirement changes and panel close');
  } finally {await browser.close()}
}
main().catch(err=>{console.error(err);process.exitCode=1});
