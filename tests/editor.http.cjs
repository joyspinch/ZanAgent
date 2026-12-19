// Same deterministic pages, source bytes, query sequence and result checks on each run.
const assert=require('node:assert/strict');
// Node-only checks use the same analyzer as the HTTP worker, without a browser.
function documentTables(){
  const fs=require('node:fs'),vm=require('node:vm');
  const {ZanHttpReferences:http}=vm.runInNewContext(
    fs.readFileSync(require.resolve('../web/zan-http-references.js'),'utf8')+'\nwindow;', {window:{}});
  const scan=lines=>http.analyze('server','docs/Guide.MARKDOWN',lines.join('\r\n'));
  const keys=lines=>Array.from(scan(lines).links.filter(s=>s.field),s=>[s.verb,s.url,s.field,s.line,s.column]);
  const heading='## GET /api/points', header='| 说明 | 字段 |', separator='| :--- | ---: |';
  const row='| 😀 `data.legacy_points` PRIVATE_GUIDE | `data.legacy_points` |';
  const table=[header,separator,row];
  const lines=[heading,...table,'| `data.private` | `data.amount` |',
    '## POST /api/points', ...table,'## GET /api/orders','Field | Description','--- | ---','`data.other` | PRIVATE_ORDER'];
  assert.deepEqual(keys(lines),[
    ['GET','/api/points','data.legacy_points',4,row.lastIndexOf('data.')+1],
    ['GET','/api/points','data.amount',5,21],
    ['POST','/api/points','data.legacy_points',9,row.lastIndexOf('data.')+1],
    ['GET','/api/orders','data.other',13,2]
  ]);
  assert.doesNotMatch(JSON.stringify(scan(lines)),/PRIVATE_|data\.private/);
  assert.deepEqual(keys(['### `GET /api/points`','',...table]),
    [['GET','/api/points','data.legacy_points',5,row.lastIndexOf('data.')+1]]);
  for(const marker of ['-','  +','*','1.','   23)']){
    const inline=marker+' `GET /api/orders` 返回 `data.amount`';
    assert.deepEqual(keys([heading,header,separator,marker+' 叙述 | `data.wrong`',row,inline]),
      [['GET','/api/orders','data.amount',6,inline.indexOf('data.')+1]]);
  }
  const inline='说明 | `GET /api/orders` 返回 `data.amount` | `data.wrong`';
  assert.deepEqual(keys([inline]),[['GET','/api/orders','data.amount',1,inline.indexOf('data.')+1]]);
  for(const prefix of ['### 其他接口','参见 `GET /api/orders`','> 引用','    代码','```md','~~~','x'.repeat(4097)])
    assert.deepEqual(keys([heading,prefix,...table]),[],prefix.slice(0,30));
  for(const title of ['GET /api/points','> '+heading,'    '+heading,'## GET /api/points 示例',
    '## GET /api/points?token=PRIVATE','## PATCH /a/../b','## GET /a `POST /b`','使用 `GET /api/points`'])
    assert.deepEqual(keys([title,...table]),[],title);
  for(const body of [
    ['| 字段 | 字段 |',separator,row],['| 参数 | 说明 |',separator,row],
    [header,'| --- |',row],[header,'| --- | note |',row],[header,row],
    [header,separator,'| `data.private` | 参见 `data.wrong` |'],
    [header,separator,'| `GET /api/orders` | `data.wrong` |',row],
    [header,separator,'| `GET /api/orders` | `data.wrong` | extra |',row],
    ['说明 | 字段 | 示例','--- | --- | ---','`data.wrong` | `GET /api/orders`',row],
    [header,separator,'| 示例 | 说明 |',separator,row],
    [header,separator,'| `data.private` | `data.wrong` `data.second` |'],
    [header,separator,'| 说明 | `data.bad?token=PRIVATE` |'],
    [header,separator,'| 说明 | `data.wrong` | extra |'],
    [header,separator,'| 说明 \\| `data.wrong` |'],
    [header,separator,'',row],[header,separator,'> '+row],[header,separator,'    '+row],
    [header,separator,'说明',row],[header,separator,'### GET /api/orders',row]
  ]) assert.deepEqual(keys([heading,...body]),[],body.join('\n'));
  for(const marker of ['```','~~~~'])assert.deepEqual(keys([marker,'    '+marker,heading,...table,marker]),[]);
  const capped=scan([heading,header,separator,...Array(140).fill(row)]);
  assert.equal(capped.limited,true);
  assert.equal(capped.links.length,128);
  assert.equal(capped.links.at(-1).line,130);
  console.log('PASS HTTP Markdown field tables, endpoint isolation, positions, privacy and cap');
}
async function main(){
  documentTables();
  if(process.argv.includes('--docs-only'))return;
  const {chromium}=require('playwright-core');
  const {loadEditor}=require('./editor.browser.cjs');
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await loadEditor(page,()=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      const files=Array.from({length:1800},(_,i)=>({name:`Service${i}.zan`,stamp:'old',source:
        `class Service${i} { void Register(HttpRouter r){`+
        Array.from({length:5},(_,j)=>` r.Get("/v1/points/${i}/${j}",handle);`).join('')+' } }'}));
      window.zan={on(){},async invoke(method,params){
        if(method==='wb_lsp_start')return {workspaceRoot:'D:/Shop',warmed:false};
        if(method==='wb_list_files')return {ok:true,files:[{path:'src/App.zan',isZan:true}]};
        if(method==='wb_read_file')return {ok:true,path:params.path,content:'class App {}',mtime:1};
        if(method==='wb_stat_file')return {ok:true,exists:true,mtime:1};
        if(method!=='wb_solution_sources')return {ok:true};
        const start=params.offset, end=start+90;
        const items=files.slice(start,end).map(file=>window.useCache&&params.known?.[file.name]===file.stamp?
          {name:file.name,stamp:file.stamp,unchanged:true}:file);
        return {ok:true,files:items,directories:[],bytes:items.reduce((n,f)=>n+(f.source?.length||0),0),skipped:0,next:end<files.length?end:-1};
      }};
    });
    await page.evaluate(()=>ZanHttpPanel.setWorkspace(ZanEditor.workspaceRoot(),{root:'D:',projects:[{path:'Shop',manifest:'zan.proj'}]}));
    for(let i=0;i<4;i++) {
      const result=await page.evaluate(async()=>{
        const delay=ms=>new Promise(r=>setTimeout(r,ms));
        const begin=performance.now(),ticks=[];
        let last=begin;
        const pulse=setInterval(()=>{const now=performance.now();ticks.push(now-last);last=now;},8);
        ZanHttpPanel.open();
        while(!document.querySelector('#httpList [data-key]')&&performance.now()-begin<15000)await delay(10);
        const ready=performance.now(),input=document.querySelector('#httpQuery');
        for(const term of ['p','po','poi','poin','points','points/1','points/17','points/1799/4']){
          input.value=term;input.dispatchEvent(new Event('input'));await delay(10);
        }
        const key='GET /v1/points/1799/4';
        while(document.querySelector('#httpDetail h3')?.textContent!==key&&performance.now()-ready<5000)await delay(10);
        await delay(40);
        clearInterval(pulse);
        const result={readyMs:Math.round(ready-begin),maxTickMs:Math.round(Math.max(...ticks)),
          stats:document.querySelector('#httpStats').textContent,key:document.querySelector('#httpDetail h3')?.textContent,
          focus:document.activeElement===input,count:document.querySelectorAll('#httpList [data-key]').length};
        document.querySelector('#httpClose').click();await delay(40);
        return result;
      });
      console.log(i?'warm':'cold',JSON.stringify(result));
      assert.match(result.stats,/9000 组 · 1800 个文件/);
      assert.equal(result.key,'GET /v1/points/1799/4');
      assert.equal(result.count,1);assert.equal(result.focus,true);
    }
    await page.evaluate(()=>{
      ZanHttpPanel.open();
      setTimeout(()=>document.querySelector('#httpClose').click(),15);
    });
    await page.waitForFunction(()=>!document.querySelector('#httpPanel').open);
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#httpList [data-key]').count(),0);
    await page.evaluate(()=>{
      window.useCache=true;
      const RealWorker=window.Worker;
      window.Worker=class extends RealWorker {
        constructor(url,...args){
          if(url==='zan-http-worker.js'){window.Worker=RealWorker;throw Error('test startup failure');}
          super(url,...args);
        }
      };
      ZanHttpPanel.open();
    });
    await page.locator('#httpHint',{hasText:'后台分析中断'}).waitFor();
    assert.equal(await page.locator('#httpList [data-key]').count(),0);
    await page.evaluate(()=>{
      document.querySelector('#httpRefresh').click();
      const input=document.querySelector('#httpQuery');
      input.focus();input.value='points/1789/4';input.dispatchEvent(new Event('input'));
    });
    await page.locator('#httpDetail h3',{hasText:'GET /v1/points/1789/4'}).waitFor();
    assert.equal(await page.inputValue('#httpQuery'),'points/1789/4');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'httpQuery');
    await page.click('#httpClose');
    await page.evaluate(()=>ZanHttpPanel.open({path:'Service0.zan',line:1,column:60}));
    await page.waitForFunction(()=>/组 ·|分析未完成/.test(document.querySelector('#httpStats').textContent),null,{timeout:5000});
    assert.match(await page.textContent('#httpStats'),/复用 1800/);
    await page.locator('#httpList [data-key="GET /v1/points/0/0"]').waitFor({timeout:5000});
    await page.click('#httpClose');
    console.log('PASS worker failure, retry, input during indexing and full metadata cache reuse');
    assert.deepEqual(errors,[]);
    console.log('PASS large HTTP index, rapid input, result count, focus, close and late updates');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
