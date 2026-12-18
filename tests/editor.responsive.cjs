const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(dir){
  let native;
  for(let i=0;i<250;i++){
    await sleep(200);
    try{native=JSON.parse(fs.readFileSync(dir+'/timing.json','utf8'))}catch{}
    if(native?.phase==='done')break;
    const fault=fs.readFileSync(dir+'/err.log','utf8');
    if(fault.includes('[zan-rt] guard'))throw Error(fault.slice(-500));
  }
  const log=fs.readFileSync(dir+'/out.log','utf8');
  console.log('WebView2',native);if(!native?.phase)console.log(log.slice(-500),fs.readFileSync(dir+'/err.log','utf8').slice(-450));
  const url=log.match(/dev server: (http:\/\/127\.0\.0\.1:\d+\/\w+\/index.html)/)[1];
  for(let i=1;i<=3;i++)if(!fs.existsSync(`${dir}/notes/doc${i}.md`))fs.writeFileSync(`${dir}/notes/doc${i}.md`,'# Doc '+i,{flag:'wx'});
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:860}});
    page.on('pageerror',e=>console.error(e));await page.goto(url+'#chrome');
    await page.waitForFunction(()=>window.measured,null,{timeout:50000});
    const test=await page.evaluate(()=>window.measured);console.log('Chrome',test);assert.ifError(test.error);
    assert.ok(native?.native);assert.ifError(native.error);
    assert.equal(native.lookupLimited,false,'non-source files consumed the impact scan allowance');
    assert.deepEqual(native.lookupPaths,['src/App.zan','src/Checkout.zan','src/Invoice.zan']);
    assert.ok(native.lookupWindow<500,'native window stalled during cross-layer search');
    assert.equal(native.window.length,3);
    assert.ok(!native.httpState,'window checks must use native IPC');
    assert.equal(native.largeOrdered,true,'large save followed by read must preserve content and order');
    assert.equal(native.markdown.length,3);
    assert.ok(native.markdown.every(m=>m.rows===2000 && m.windowMs<500 && m.maxTickMs>0 && m.maxTickMs<200),
      'WebView2 preview lost rows or stopped responding');
    assert.ok(native.graph.focus && native.graph.nodes===5 && native.graph.layerMs<500 && native.graph.windowMs<500 && native.graph.maxTickMs<200,
      'WebView2 graph filter lost focus, neighbors or window responsiveness');
    assert.ok(native.abortAck>=0,'abort acknowledgement must reach WebView2');
    assert.ok(native.search.every((ms,i)=>ms<500 || native.beats[i]>1),'window did not reply before search completion');
    assert.ok(Math.max(...native.window)<500,'native window took >=500ms to answer during full workspace search');
    for(const r of [native,test]){
      assert.equal(r.remaining,0);assert.equal(r.reads,0);assert.equal(r.reused,true);
      assert.equal(r.lists,3,'refresh once per click and no rescan after delete');
    }
    assert.ok(!fs.existsSync(dir+'/notes/doc3.md'));
    await page.fill('#fileTreeSearch','doc1500');
    assert.equal(await page.locator('.file-tree-row.is-file:visible').count(),1);
    await page.fill('#fileTreeSearch','');
    await page.locator('[data-path="notes/doc10.md"] .file-tree-row').waitFor();
    const sent=[];
    await page.route('**/api/rpc',async route=>{
      const {method,params}=route.request().postDataJSON();
      if(method!=='dispatchAction'||!params.startsWith('send_task_message:'))return route.continue();
      sent.push(JSON.parse(params.slice('send_task_message:'.length)));
      return route.fulfill({json:sent.length===1?{error:'fixture failed'}:{ok:true}});
    });
    await page.evaluate(()=>{
      const dt=new DataTransfer();dt.items.add(new File(['sample'],'test.png',{type:'image/png'}));
      const paste=()=>document.querySelector('#taskMessageInput').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
      paste();document.querySelector('.chip-close').click();paste();paste();
    });
    const chips=page.locator('#attachmentChipList .composer-chip');assert.equal(await chips.count(),2);
    await page.fill('#taskMessageInput','fixture');await page.click('#btnSendTaskMsg');
    await page.waitForFunction(()=>document.querySelector('#taskMessageInput').value==='fixture' && document.querySelectorAll('.composer-chip').length===2);
    await page.click('#btnSendTaskMsg');await page.waitForFunction(()=>!document.querySelector('#btnSendTaskMsg').disabled);
    assert.equal(sent.length,2);assert.equal(sent[1].attachmentData,'data:image/png;base64,c2FtcGxl');
    assert.equal(await chips.count(),1);
    await page.unroute('**/api/rpc');
    // A local slash command exercises actual attachment history without a model.
    await page.fill('#taskMessageInput','/api String');await page.click('#btnSendTaskMsg');
    await page.locator('#contextMessagesList .attachment-view-img img').waitFor({state:'attached'});
    const snapshots=await page.evaluate(async()=>{
      const get=args=>zan.invoke('getDashboardState',args);
      const full=await get({}),all=full.context.entries;
      const cursor={project:full.activeProjectId,session:full.activeSessionId,displayed:all.length,lastDisplayed:all.at(-1).timestampMs};
      const body=r=>r.context.entries.find(e=>e.attachmentType==='image')?.attachmentData;
      return [body(full),body(await get(cursor)),body(await get({...cursor,session:'another'})),body(await get({...cursor,lastDisplayed:cursor.lastDisplayed-1}))];
    });
    const image=sent[1].attachmentData;
    assert.deepEqual(snapshots,[image,'',image,image]);
    await page.evaluate(()=>{
      window.previousImage=document.querySelector('.attachment-view-img img');
      const invoke=zan.invoke.bind(zan);window.chatUpdates=[];
      zan.invoke=async(method,args)=>{
        const r=await invoke(method,args);
        if(method==='getDashboardState')chatUpdates.push({mode:r.context.mode,bodies:r.context.entries.filter(e=>e.attachmentData).length});
        return r;
      };
    });
    await page.fill('#taskMessageInput','/api StringBuilder');await page.click('#btnSendTaskMsg');
    await page.locator('#contextMessagesList .user-bubble').filter({hasText:'StringBuilder'}).waitFor();
    assert.ok(await page.evaluate(()=>previousImage.isConnected && chatUpdates.length>0 && chatUpdates.every(r=>r.mode==='poll' && !r.bodies)));
    console.log('PASS incremental send retains the image node, skips displayed attachment data and restores full history on cursor mismatch');
    console.log('PASS list reuse, filter, deferred encoding, paste, removal, failure recovery and queued second attachment');
  }finally{await browser.close()}
}
main(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
