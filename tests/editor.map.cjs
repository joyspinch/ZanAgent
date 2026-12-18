// Launched by editor.project.ps1 against an isolated desktop build.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function run(dir) {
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
  const requests=[], toolsets=[], replies=[];
  const server=require('node:http').createServer((req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',chunk=>body+=chunk);
    req.on('end',()=>{
      const parsed=JSON.parse(body);
      requests.push(parsed.messages);toolsets.push((parsed.tools || []).map(t=>t.function.name));
      const reply=replies.shift();
      const delta=typeof reply==='string'?{content:reply}:reply?{tool_calls:reply.map((args,index)=>({index,id:'call'+index,type:'function',function:{name:'zan_graph',arguments:JSON.stringify(args)}}))}:{content:'fixture reply'};
      const event={usage:{prompt_tokens:80,completion_tokens:20,total_tokens:100,prompt_cache_hit_tokens:10},choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
      res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(Number(process.argv[3]),'127.0.0.1',resolve));
  async function requestAfter(index) {
    for(let i=0;i<100 && requests.length<=index;i++) await wait(100);
    assert.ok(requests[index],`Missing loopback request ${index}`);
    return requests[index];
  }
  function verifyMap(messages,text) {
    const marked=messages.filter(m=>m.content.includes('[ZAN_STATIC_MAP]'));
    assert.equal(marked.length,1);assert.equal(marked[0].role,'user');
    assert.ok(marked[0].content.endsWith(`[ZAN_STATIC_MAP]\n${text}\n[/ZAN_STATIC_MAP]`));
    assert.ok(messages[0].role==='system' && !messages[0].content.includes('【焦点】'));
  }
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
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.ZanEditor && window.monaco?.editor?.getEditors()[0]?.getModel());
    await page.evaluate(()=>{document.getElementById('btnModeEditor').click();monaco.editor.getEditors()[0].focus()});
    const at=path=>page.waitForFunction(path=>ZanEditor.getActiveFile()?.path===path,path);
    const press=key=>page.keyboard.press(key);
    const active=async()=>page.evaluate(()=>ZanEditor.getActiveFile().path);
    await at('src/App.zan');
    const map=page.locator('#projectMap'),info=page.locator('#mapInfo');
    const shot=async name=>{if(process.env.SHOT_DIR) await map.screenshot({path:process.env.SHOT_DIR+'/zan-map-'+name+'.png'})};
    const node=name=>page.locator('#mapDrawing [data-node][aria-label^="'+name+' ·"]');
    const open=async()=>{await page.locator('#btnProjectMap').click();await map.waitFor()};
    await page.evaluate(()=>{window.ed=monaco.editor.getEditors()[0]});
    await require('./local-workflow.desktop.cjs')(page,dir);
    assert.equal(requests.length,0,'local workflow must not contact a model');
    await open();
    const price='Invoice.Price(int)';
    await node(price).waitFor();
    console.log('Project',await page.locator('#mapSummary').innerText());
    // Simulate opening before the rest of a large project has finished loading.
    const grow=()=>page.evaluate(()=>ZanRelations.update('src/Late.zan',
      'class Late { '+Array.from({length:60},(_,i)=>`void M${i}() {}`).join(' ')+' }') && true);
    const shrink=()=>page.evaluate(()=>ZanRelations.remove('src/Late.zan'));
    const countNodes=n=>page.waitForFunction(n=>document.querySelectorAll('#mapDrawing [data-node]').length===n,n);
    await grow();await countNodes(6);
    assert.equal(await page.locator('#mapLevel').inputValue(),'file');
    await page.locator('#mapLevel').selectOption('method');await countNodes(71);
    await shrink();await countNodes(11);
    await grow();await countNodes(71);
    assert.equal(await page.locator('#mapLevel').inputValue(),'method');
    await shrink();await countNodes(11);
    console.log('PASS automatic large project overview and persistent manual method view across indexing');
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),11);
    assert.equal(await page.locator('#mapDrawing [data-a]').count(),12);
    assert.match(await node(price).getAttribute('aria-label'),/4 处调用/);
    assert.match(await node('Invoice.Price(string)').getAttribute('aria-label'),/0 处调用/);
    await node(price).click();
    await shot('calls');
    const preview=page.locator('#architecturePreview'), text=page.locator('#architectureText');
    await info.getByText('架构摘要').click();await preview.waitFor();
    const expected=await text.innerText();
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}}));
    await page.locator('#architectureCopy').click();
    assert.equal(await page.evaluate(()=>window.copied),expected);
    assert.match(expected,/【焦点】Invoice.Price\(int\) 定义于 src\/Invoice.zan:2:23/);
    assert.match(expected,/App.Main\(\) → Checkout.Pay\(int\).*→ Invoice.Price\(int\).*→ Tax.Compute\(int\)/);
    assert.match(expected,/Checkout.Pay\(int\) → Invoice.Price\(int\) ×2，调用于 src\/Checkout.zan:3:17、src\/Checkout.zan:4:17/);
    if (process.env.SHOT_DIR) await preview.screenshot({path:process.env.SHOT_DIR+'/zan-architecture.png'});
    // A late SDK page must not invalidate a pinned, project-only query.
    await page.evaluate(()=>ZanRelations.librariesChanged());
    await page.locator('#graphInspector summary').click();
    const result=page.locator('#graphResult'), kind=page.locator('#graphKind'), symbol=page.locator('#graphSymbol');
    const find=async pattern=>{
      await page.locator('#graphFind').click();
      await page.waitForFunction(()=>{const r=document.getElementById('graphResult');return r.innerText && !r.innerText.includes('正在查询')});
      const body=await result.innerText();assert.match(body,pattern);return body;
    };
    assert.match(await find(/callers 共 4 处/),/src\/Checkout.zan:4:17/);
    await symbol.fill('Invoice.Price');assert.match(await find(/多个匹配/),/Invoice.Price\(string\)/);
    await symbol.fill('Invoice.Price(bool)');await find(/没有匹配/);
    await kind.selectOption('impact');await symbol.fill('Invoice.Price');await find(/多个匹配/);
    await symbol.fill(price);
    const impact=await find(/跨文件影响/);
    if (process.env.SHOT_DIR) await page.locator('#graphInspector').screenshot({path:process.env.SHOT_DIR+'/zan-impact.png'});
    const [big,tail,bad,contract]=await page.evaluate(async root=>{
      const main={symbol:'Ledger.Add(int)',file:'src/Ledger.zan',line:1,column:3};
      const peer={symbol:'Store.Save()',file:'src/Store.zan',line:2,column:8};
      const query=async (extra,offset=0)=>{
        const res=await zan.invoke('wb_architecture_query',{
          architectureRoot:root,architecture:'Zan 静态调用图 stress',architectureIndex:[{...main,...extra},peer],
          query:JSON.stringify({kind:'impact',symbol:main.symbol,offset})});
        return res.text;
      };
      const dense={callers:Array.from({length:530},(_,i)=>[1,i+1,12]).flat()};
      return [await query(dense),await query(dense,510),await query({callers:[99,2,3]}),await query({implementations:[1]})];
    },dir.replaceAll('\\','/'));
    assert.match(big,/已达 512 条上限.*可能不完整/);assert.match(big,/下一页 offset=10/);
    assert.match(tail,/Store.zan:512:12/);assert.doesNotMatch(tail,/下一页|Store.zan:513/);
    assert.match(bad,/索引无效/);
    assert.match(contract,/实现声明 · Store.Save/);assert.doesNotMatch(contract,/直接调用/);
    console.log('PASS impact page limit, invalid target and implementation separation');
    assert.match(impact,/直接调用 .*src\/Checkout.zan:4:17/);
    assert.doesNotMatch(impact,/Invoice.Price\(string\)/);
    await kind.selectOption('path');await symbol.fill('App.Main()');await page.locator('#graphTarget').fill('Tax.Compute(int)');
    assert.match(await find(/最短调用路径，共 3 跳/),/Invoice.Price\(int\) → Tax.Compute\(int\).*src\/Invoice.zan:2:53/);
    if (process.env.SHOT_DIR) await preview.screenshot({path:process.env.SHOT_DIR+'/zan-call-path.png'});
    await symbol.fill('Tax.Compute(int)');await page.locator('#graphTarget').fill('App.Main()');await find(/未找到有向路径/);
    await kind.selectOption('impact');await symbol.fill(price);await find(/跨文件影响/);
    await result.getByRole('button',{name:'src/Checkout.zan:4:17'}).click();
    await at('src/Checkout.zan');await map.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[ed.getPosition().lineNumber,ed.getPosition().column]),[4,17]);
    await open();await node(price).click();await info.getByText('架构摘要').click();
    await page.locator('#architectureUse').click();await map.waitFor({state:'hidden'});
    const input=page.locator('#taskMessageInput'), question=await input.inputValue();
    assert.ok(question.includes(price));assert.ok(await page.locator('#taskArchitecture').isChecked());
    await page.locator('#taskArchitecturePreview').click();assert.equal(await text.innerText(),expected);
    await press('Escape');await preview.waitFor({state:'hidden'});assert.equal(requests.length,0);
    assert.ok(!await page.locator('#taskGraphLookup').isChecked());
    await page.locator('#taskGraphLookup').check();
    replies.push([{kind:'callers',symbol:'Invoice.Price'}],
      [{kind:'callers',symbol:price,file:'src/Invoice.zan'},{kind:'path',symbol:'App.Main()',target:'Tax.Compute(int)'}]);
    await page.locator('#btnSendTaskMsg').click();
    const chat=await requestAfter(0);verifyMap(chat,expected);
    assert.equal(chat.at(-1).content.split(question).length,2);
    const finished=async count=>{
      for (let i=0;i<120;i++) {
        const done=await page.evaluate(async n=>{
          const d=await zan.invoke('getDashboardState',{});
          return !d?.isTaskRunning && d?.logs?.filter(x=>/^\[LLM (SUCCESS|ERROR)\]/.test(x)).length>=n;
        },count);
        if (done) return;
        await wait(200);
      }
      throw new Error('Chat worker timeout');
    };
    assert.ok(toolsets[0].includes('zan_graph'));
    const first=(await requestAfter(1)).at(-1).content;
    assert.match(first,/多个匹配/);assert.match(first,/Invoice.Price\(string\)/);
    const second=(await requestAfter(2)).at(-1).content;
    assert.match(second,/callers 共 4 处/);assert.match(second,/src\/Checkout.zan:4:17/);
    assert.match(second,/最短调用路径，共 3 跳/);
    assert.ok(!JSON.stringify(requests).includes('architectureIndex'));
    assert.ok(!await page.locator('#taskGraphLookup').isChecked());
    await finished(1);assert.equal(requests.length,3,'A valid multi-file console project should pass the first probe');
    const state=await page.evaluate(()=>zan.invoke('getDashboardState',{}));
    assert.ok(state.logs.some(x=>x.startsWith('[LLM SUCCESS]')),state.logs.slice(-3).join('\n'));
    assert.equal(state.context.tokensUsed,300);
    assert.equal(state.context.cachedTokensUsed,30);
    const history=JSON.stringify(state.context);
    assert.ok(history.includes(question) && !history.includes('ZAN_STATIC_MAP') && !history.includes('zan_graph') && !history.includes('最短调用路径'));
    await page.locator('#taskArchitecture').uncheck();
    const next=requests.length;
    const replyText='中文回包：数量为 3。\n请看“调用者” 📌';
    replies.push(replyText);
    await input.fill('继续检查');await page.locator('#btnSendTaskMsg').click();
    const follow=await requestAfter(next);
    assert.ok(!toolsets[next].includes('zan_graph'));
    assert.ok(follow.at(-1).content.includes('继续检查'));
    assert.ok(!follow.some(m=>m.content.includes('ZAN_STATIC_MAP')));
    await finished(2);
    const turns=await page.evaluate(async()=>(await zan.invoke('getDashboardState',{})).context.entries);
    assert.ok(turns.some(e=>e.role==='agent' && e.content.includes(replyText)),'ordinary model reply preserves UTF-8 and escaped newlines');
    await page.locator('#btnModeEditor').click();await open();await node(price).click();
    const multi=page.locator('#mapDrawing [data-a]').filter({hasText:'Checkout.Pay(int) → Invoice.Price(int)'});
    await multi.evaluate(e=>{const p=e.getPointAtLength(e.getTotalLength()/2).matrixTransform(e.getScreenCTM());return [p.x,p.y]}).then(([x,y])=>page.mouse.click(x,y));
    assert.equal(await info.locator('.map-site').count(),2);
    await info.getByText('返回节点详情').click();
    await page.locator('#mapCross').click();
    assert.match(await page.locator('#mapSummary').innerText(),/10 处跨文件调用/);
    await page.locator('#mapCross').click();
    const layout=page.locator('#mapLayout');
    await layout.selectOption('matrix');
    const cell=page.locator('g[data-a]').filter({hasText:'Checkout.Pay(int) → Invoice.Price(int)'});
    await cell.click();assert.equal(await info.locator('.map-site').count(),2);
    await shot('matrix');
    await layout.selectOption('network');
    await node(price).click();assert.equal(await map.locator('circle').count(),11);
    await shot('network');
    await layout.selectOption('radial');
    await shot('radial');
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),5);
    assert.equal(await page.locator('#mapDrawing [data-a]').count(),4);
    await node('Checkout.Pay(int)').click();
    await info.getByText('设为中心').click();
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),4);
    await page.locator('#mapHome').click();await node(price).click();
    await page.locator('#mapHeat').click();
    await shot('heat');
    const download=page.waitForEvent('download');await page.locator('#mapExport').click();
    const svg=fs.readFileSync(await (await download).path(),'utf8');
    assert.ok(svg.includes('Invoice.Price(int)') && svg.includes('4 处调用'));
    await page.locator('#mapCalls').click();
    await page.locator('#mapRefresh').click();await node(price).waitFor();
    await info.getByText('仅看直接关联').click();
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),5);
    await info.locator('.map-site .map-location').filter({hasText:'Checkout.zan:4:'}).click();
    await at('src/Checkout.zan');await map.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[ed.getPosition().lineNumber,ed.getPosition().column]),[4,17]);
    await page.evaluate(()=>{ed.executeEdits('test',[{range:new monaco.Range(4,1,5,1),text:''}]);ed.focus()});
    await press('Alt+Shift+g');await map.waitFor();
    await node(price).waitFor();
    assert.match(await node(price).getAttribute('aria-label'),/3 处调用/);
    assert.ok(fs.readFileSync(dir+'/src/Checkout.zan','utf8').includes('Price(1)'));
    await page.locator('#mapHome').click();await page.locator('#mapLevel').selectOption('file');
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),5);
    await node('Invoice.zan').click();
    assert.ok(await page.locator('#mapDrawing [data-a]').evaluateAll(edges=>edges.every(e=>e.dataset.a!==e.dataset.b)));
    assert.match(await page.locator('#mapSummary').innerText(),/3 处文件内部调用/);
    await info.getByText('文件内部调用 · 1 处').click();
    await info.getByText('Invoice.Price(int) → Tax.Compute(int)').waitFor();
    await info.getByText(price,{exact:true}).first().click();
    assert.equal(await info.locator('h2').innerText(),price);
    await page.locator('#mapQuery').fill('nothingMatches');
    assert.equal(await page.locator('#mapDrawing [data-node]').count(),0);
    await page.locator('#mapQuery').fill('Price(int)');
    await node(price).dblclick();await at('src/Invoice.zan');
    assert.deepEqual(await page.evaluate(()=>[ed.getPosition().lineNumber,ed.getPosition().column]),[2,23]);
    await press('Alt+Shift+g');await map.waitFor();await page.locator('#mapHome').click();
    await page.locator('#mapMore').click();await page.locator('#mapFit').click();
    await page.setViewportSize({width:390,height:844});await wait(300);await shot('narrow');
    assert.ok(await map.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await press('Escape');await map.waitFor({state:'hidden'});
    await page.setViewportSize({width:1480,height:910});
    await page.evaluate(()=>ed.setValue(ed.getValue().replace('int Price(int units) {','int Price(int units) { Price(1);')));
    await open();await page.locator('#mapHome').click();await node(price).click();
    await info.getByText('直接递归 · 1 处').waitFor();
    assert.ok(await page.locator('#mapDrawing [data-a]').evaluateAll(edges=>edges.every(e=>e.dataset.a!==e.dataset.b)));
    await page.locator('#mapClose').click();
    await page.locator('#btnToggleAiAssist').click();
    assert.ok(!await page.locator('#assistArchitecture').isChecked());
    await page.locator('#aiAssistPrompt').fill('解释 Invoice.Price(int)');
    await page.locator('#assistArchitecturePreview').click();
    const edited=await text.innerText();
    assert.match(edited,/含 2 个未保存文件/);assert.match(edited,/传入 3 处 · 传出 1 处 · 直接递归 1 处/);
    await page.locator('#architectureUse').click();
    await page.locator('#assistGraphLookup').check();
    replies.push('```tool:zan_graph\n{"kind":"callees","symbol":"Invoice.Price(int)"}\n```');
    const assist=requests.length;
    await page.locator('#btnAiAssistSend').click();verifyMap(await requestAfter(assist),edited);
    assert.deepEqual(toolsets[assist],['zan_graph']);
    const response=(await requestAfter(assist+1)).at(-1).content;
    assert.match(response,/未保存文件 2 个/);assert.match(response,/直接递归于/);assert.match(response,/Tax.Compute/);
    await page.locator('#aiAssistOutput').getByText('fixture reply').waitFor();
    // Verify the native declaration-only relations and the bound on extra requests.
    await page.evaluate(()=>ed.setValue(ed.getValue()+'\ninterface IRate { int Get(int x); }\nclass Rate : IRate { public int Get(int x){return x;} }'));
    await page.locator('#assistGraphLookup').check();
    await page.locator('#aiAssistPrompt').fill('IRate.Get(int) 的实现');
    const cap=requests.length;
    replies.push([{kind:'implementations',symbol:'IRate.Get(int)'},{kind:'bases',symbol:'Rate.Get(int)'},{kind:'definition',symbol:'App.Main'}],
      [{kind:'definition',symbol:'Rate.Get(int)'}],[{kind:'callers',symbol:'IRate.Get(int)'}],[{kind:'path',symbol:'IRate.Get(int)',target:'Rate.Get(int)'}]);
    await page.locator('#btnAiAssistSend').click();
    const inherited=(await requestAfter(cap+1)).at(-1).content;
    assert.match(inherited,/implementations 共 1 个关联声明/);assert.match(inherited,/bases 共 1 个关联声明/);
    assert.match(inherited,/仅处理前两个/);assert.doesNotMatch(inherited,/App.Main/);
    const stop=(await requestAfter(cap+4)).at(-1).content;
    assert.match(stop,/未找到有向路径/);assert.match(stop,/已到查询上限/);assert.deepEqual(toolsets[cap+4],[]);
    for (let tries=0;tries<50;tries++) {
      if (!await page.evaluate(async()=>(await zan.invoke('wb_ai_assist_status',{})).running)) break;
      await wait(100);
    }
    assert.equal(requests.length,cap+5);
    await page.evaluate(()=>zan.invoke('wb_ai_assist',{prompt:'unrelated',architectureRoot:'wrong-project',architecture:'Zan 静态调用图 old'}));
    assert.ok(!(await requestAfter(cap+5)).some(m=>m.content.includes('ZAN_STATIC_MAP')));
    // Unsaved events in the real Monaco buffer, independently of the initial map fixture.
    const clock=`public delegate void Notice(int n);
class Clock {
    public event Notice Tick;
    public void Fire() { Tick.Invoke(3); }
}
class Listener {
    static void Show(int n) {}
    static void Show(string s) {}
    static void Setup(Clock clock) {
        clock.Tick += Listener.Show;
        clock.Tick += (int n) => { Show(n); };
        clock.Tick -= Listener.Show;
    }
}
class Counter {
    public int Value { get; set; }
    void Reset() { Value = 0; }
    int Advance() { Value++; return Value; }
    void Batch() { Value++; Value++; Value++; Value++; Value++; Value++; Value++; Value++; Value++; Value++; }
}
class Queue {
    public static void Submit(Notice handler) {}
    public static void Register() { Queue.Submit(Record); }
    static void Record(int n) {}
    static void Record(string s) {}
    static void Send() { Queue.Submit((int n) => { Receive(n); }); }
    static void Receive(int value) {}
}`;
    await page.evaluate(src=>{ed.setValue(src);ed.setPosition({lineNumber:3,column:26});ed.focus()},clock);
    await press('Alt+Shift+h');
    const callbacks=page.locator('#editorRelations [data-relation=callbacks]');
    await callbacks.waitFor();
    assert.equal(await callbacks.locator('.rel-row').count(),5);
    await callbacks.locator('.rel-row').filter({hasText:'退订'}).locator('.rel-location').first().click();
    await page.waitForFunction(()=>ed.getPosition().lineNumber===12 && ed.getPosition().column===15);
    await callbacks.locator('.rel-row').filter({hasText:'退订'}).getByText('关联方法 Listener.Show(int)').click();
    await page.waitForFunction(()=>ed.getPosition().lineNumber===7 && ed.getPosition().column===17);
    await open();await page.locator('#mapHome').click();await page.locator('#mapQuery').fill('Listener.Show(int)');
    await node('Listener.Show(int)').click();
    assert.match(await node('Listener.Show(int)').getAttribute('aria-label'),/0 处调用/);
    assert.equal(await info.locator('.map-callback').count(),3);
    await info.getByText('架构摘要').click();await preview.waitFor();
    assert.match(await text.innerText(),/【事件与委托】3 处/);
    await page.locator('#graphInspector summary').click();await kind.selectOption('callbacks');
    await find(/事件与委托共 3 处/);
    await symbol.fill('Queue.Record(int)');
    const args=await find(/事件与委托共 1 处/);
    assert.match(args,/委托实参 · Queue.Submit\(Notice\) · handler.*Queue.Register.*关联方法 Queue.Record\(int\)/);
    await symbol.fill('Queue.Record(string)');await find(/事件与委托共 0 处/);
    await symbol.fill('Queue.Receive(int)');
    const deferred=await find(/事件与委托共 1 处/);
    assert.match(deferred,/Queue.Submit.*Lambda 内调用.*Queue.Send.*关联方法 Queue.Receive\(int\)/);
    await kind.selectOption('path');await symbol.fill('Queue.Send()');
    await page.locator('#graphTarget').fill('Queue.Receive(int)');await find(/未找到有向路径/);
    await kind.selectOption('callbacks');
    await symbol.fill('Clock.Tick');const facts=await find(/事件与委托共 5 处/);
    assert.match(facts,/触发.*Clock.Fire/);assert.match(facts,/退订.*Listener.Show\(int\)/);
    assert.match(facts,/Lambda 内调用/);assert.doesNotMatch(facts,/Listener.Show\(string\)/);
    if(process.env.SHOT_DIR) await preview.screenshot({path:process.env.SHOT_DIR+'/zan-callbacks.png'});
    await kind.selectOption('impact');await symbol.fill('Counter.Value');
    const change=await find(/直接关联 13 处/);
    assert.match(change,/写入 · Counter.Reset/);assert.match(change,/读取 · Counter.Advance/);
    await page.locator('#graphNext').click();await result.filter({hasText:'Counter.Batch'}).waitFor();
    await kind.selectOption('accesses');await symbol.fill('Counter.Value');
    const uses=await find(/字段和属性访问共 13 处/);
    assert.match(uses,/写入 · Counter.Reset/);assert.match(uses,/读取 · Counter.Advance/);
    await kind.selectOption('writes');await find(/写入共 12 处/);
    await page.locator('#graphNext').click();await page.locator('#graphNext').waitFor({state:'hidden'});
    await result.filter({hasText:'Counter.Batch'}).waitFor();
    assert.equal(((await result.innerText()).match(/读写 ·/g)||[]).length,2);
    await kind.selectOption('reads');await find(/读取共 12 处/);
    assert.doesNotMatch(await result.innerText(),/Counter.Reset/);
    await symbol.fill('Counter.Advance()');await find(/读取共 2 处/);
    assert.match(await result.innerText(),/Counter.Value.*访问于 src\/Invoice.zan/);
    await kind.selectOption('definition');await symbol.fill('Counter.Value');await find(/定义 Counter.Value/);
    await kind.selectOption('callbacks');await symbol.fill('Clock.Tick');await find(/事件与委托共 5 处/);
    await result.getByRole('button',{name:'src/Invoice.zan:10:15'}).click();
    await page.waitForFunction(()=>ed.getPosition().lineNumber===10 && ed.getPosition().column===15);
    await page.locator('#assistGraphLookup').check();
    await page.locator('#aiAssistPrompt').fill('Clock.Tick 的绑定');
    const request=requests.length;
    replies.push([{kind:'callbacks',symbol:'Clock.Tick'},{kind:'path',symbol:'Listener.Setup(Clock)',target:'Listener.Show(int)'}]);
    await page.locator('#btnAiAssistSend').click();
    const reply=(await requestAfter(request+1)).at(-1).content;
    assert.match(reply,/事件与委托共 5 处/);assert.match(reply,/未找到有向路径/);
    await page.locator('#aiAssistOutput').getByText('fixture reply').waitFor();
    const callbackRequest=requests.length;
    await page.locator('#assistGraphLookup').check();
    await page.locator('#aiAssistPrompt').fill('Queue.Record(int) 的委托实参');
    replies.push([{kind:'callbacks',symbol:'Queue.Record(int)'}]);
    await page.locator('#btnAiAssistSend').click();
    const callbackReply=(await requestAfter(callbackRequest+1)).at(-1).content;
    assert.match(callbackReply,/委托实参 · Queue.Submit/);
    await page.locator('#aiAssistOutput').getByText('fixture reply').waitFor();
    const accessRequest=requests.length;
    assert.ok(!await page.locator('#assistGraphLookup').isChecked());
    await page.locator('#assistGraphLookup').check();
    await page.locator('#aiAssistPrompt').fill('Counter.Value 是谁改的');
    replies.push([{kind:'writes',symbol:'Counter.Value'},{kind:'accesses',symbol:'Counter.Advance()'}]);
    await page.locator('#btnAiAssistSend').click();
    const accessReply=(await requestAfter(accessRequest+1)).at(-1).content;
    assert.match(accessReply,/字段和属性写入共 12 处/);assert.match(accessReply,/字段和属性访问共 2 处/);
    await page.locator('#aiAssistOutput').getByText('fixture reply').waitFor();
    console.log('PASS filtered read and write queries, property definition, pagination and model access queries');
    console.log('PASS event registrations, unsubscriptions, triggers, lambda separation, precise jumps, local and model callback queries');
    await page.locator('#assistArchitecturePreview').click();await preview.waitFor();
    if (!await result.isVisible()) await page.locator('#graphInspector summary').click();
    await kind.selectOption('writes');await symbol.fill('Counter.Value');await find(/写入共 12 处/);
    await result.getByRole('button',{name:'src/Invoice.zan:17:20',exact:true}).click();
    await page.waitForFunction(()=>ed.getPosition().lineNumber===17 && ed.getPosition().column===20);
    await page.locator('#btnEditorMore').click();await page.locator('#btnLocalAgent').click();await page.locator('#laUsage').click();
    await page.waitForFunction(()=>!document.querySelector('#laRefresh').disabled);
    const totals=await page.locator('#laTotals').textContent();
    if(process.env.SHOT_DIR) await page.locator('#localAgent').screenshot({path:process.env.SHOT_DIR+'/local-model-usage.png'});
    assert.ok(totals.includes(`模型 ${requests.length} 次`) && totals.includes(`令牌 ${requests.length*100}（缓存 ${requests.length*10}）`), totals);
    await page.locator('#laContext').click();
    const picker=page.locator('#laRequest'),panel=page.locator('#laContexts');
    await page.locator('#laDetail').waitFor();
    const trace=await page.evaluate(async()=>{
      const d=await zan.invoke('getDashboardState',{});
      const get=session=>zan.invoke('dispatchAction','local_agent:'+JSON.stringify({op:'contexts',project:d.activeProjectId,session}));
      const wrong=await get('wrong-session');
      if(wrong.ok || wrong.rows)throw Error('wrong session accepted');
      return JSON.parse((await get(d.activeSessionId)).rows).reverse();
    });
    assert.equal(trace.length,requests.length);
    assert.equal(await picker.locator('option').count(),requests.length);
    assert.ok(!JSON.stringify(trace).includes(question));
    assert.doesNotMatch(JSON.stringify(trace),/ZAN_STATIC_MAP|fixture reply|Counter\.Value|Clock\.Tick/);
    for(const [i,row] of trace.entries()){
      assert.deepEqual([row.tokens,row.input,row.output,row.cached,row.estimated],[100,80,20,10,false]);
      assert.equal(row.tools>0,toolsets[i].length>0);
      assert.equal(row.parts.some(p=>p.kind==='architecture'),requests[i].some(m=>m.content.includes('[ZAN_STATIC_MAP]')));
      assert.equal(row.parts.filter(p=>p.kind==='graph').length,row.graph);
    }
    assert.deepEqual(trace.slice(0,3).map(t=>t.graph),[0,1,2]);
    assert.equal(new Set(trace.slice(0,3).map(t=>t.run)).size,1);
    const guide=trace[0].parts.find(p=>p.path==='AGENTS.md');
    const guideText=chat.at(-1).content.split('[项目 AGENTS.md]\n')[1].split('…[节选]')[0]+'…[节选]';
    assert.match(guideText,/请核对调用关系/);assert.doesNotMatch(chat.at(-1).content,/guide-frontmatter|guide-tail/);
    assert.equal(guide.cut,true);assert.equal(guide.bytes,Buffer.byteLength(guideText));
    assert.doesNotMatch(JSON.stringify(trace),/请核对调用关系|文档内容/);
    assert.equal(trace[0].channel,'chat');assert.equal(trace[assist].channel,'assist');
    assert.ok(trace[next].parts.some(p=>p.kind==='history'));
    await picker.selectOption(String(trace.length-3));
    assert.match(await page.locator('#laRunTotal').innerText(),/3 次请求.*300 Token.*缓存 30/);
    assert.match(await page.locator('#laCallUsage').innerText(),/100 Token.*输入 80.*缓存 10.*输出 20/);
    assert.match(await page.locator('#laParts').innerText(),/AGENTS\.md/);
    assert.match(await page.locator('#laParts').innerText(),/已截断/);
    await picker.selectOption('0');
    const snippet=trace.at(-1).parts.find(p=>p.kind==='snippet');
    assert.equal(snippet.path,'src/Invoice.zan');
    const sent=requests.at(-1).find(m=>m.content.includes('【光标周边源码】')).content.split('【光标周边源码】\n```zan\n')[1].split('\n```')[0];
    const lines=[...sent.matchAll(/^(\d+): /gm)].map(m=>Number(m[1]));
    assert.deepEqual([snippet.line,snippet.last,snippet.bytes],[lines[0],lines.at(-1),Buffer.byteLength(sent)]);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.setViewportSize({width:1480,height:910});
    const dirty=await page.evaluate(()=>[...ZanEditor.httpBuffers()]);
    await page.locator('#laParts button').filter({hasText:'src/Invoice.zan:'}).first().click();
    await panel.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),snippet.line);
    assert.deepEqual(await page.evaluate(()=>[...ZanEditor.httpBuffers()]),dirty);
    await page.locator('#btnEditorMore').click();await page.locator('#btnLocalAgent').click();await page.locator('#laUsage').click();
    await page.locator('#laPause').click();await page.locator('#laContext').click();
    await page.locator('#laScope').filter({hasText:'已暂停'}).waitFor();
    await page.locator('#laUsage').click();await page.locator('#laPause').click();
    page.once('dialog',d=>d.accept());await page.locator('#laClear').click();await page.locator('#laContext').click();
    await page.locator('#laScope').filter({hasText:'暂无请求'}).waitFor();
    assert.equal(await picker.locator('option').count(),0);
    assert.equal(await page.locator('#laParts').textContent(),'');
    console.log('PASS request context matches '+trace.length+' loopback calls, graph grouping, source bounds, dirty jump, narrow view, pause, session isolation and clear');
    await page.locator('#laClose').click();
    await page.locator('#assistArchitecturePreview').click();await preview.waitFor();
    await page.evaluate(()=>{
      document.getElementById('taskArchitecture').checked=true;
      return ZanEditor.onWorkspaceChanged('another-test-project',true);
    });
    await preview.waitFor({state:'hidden'});
    for(const id of ['assistArchitecture','taskArchitecture']) assert.ok(!await page.locator('#'+id).isChecked());
    console.log('PASS call paths, overloaded names, native and text queries, token usage, pagination limits and implementation separation');
    console.log('PASS local model captured both AI entry points, unchecked, isolated history, wrong workspace and unsaved snapshots');
    assert.deepEqual(errors,[]);
    console.log('PASS project call map, static heat, overloads, export, focus, exact locations, unsaved edits, file drill-down, keyboard and narrow view');
  } catch(e) {
    console.error('workflow',await page.locator('#laNotice').textContent().catch(()=>''));
    console.error('requests',requests.length,requests.at(-1)?.at(-1)?.content.slice(-360),await page.evaluate(async()=>{const d=await zan.invoke('getDashboardState',{});return [d?.isTaskRunning,d?.logs?.slice(-3)]}));
    console.error(await page.evaluate(()=>[document.querySelector('#mapSummary')?.innerText,document.querySelector('#mapInfo')?.innerText,window.ed?.getPosition()]),errors);
    if(process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR+'/zan-map-error.png'});
    throw e;
  } finally {server.close();await browser.close()}
}
run(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1});
