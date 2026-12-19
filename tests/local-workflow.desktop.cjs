const fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
module.exports=async(page,dir)=>{
  const click=id=>page.locator('#'+id).click();
  const status=text=>page.waitForFunction(text=>document.querySelector('#laNotice').textContent.includes(text),text);
  const json=async (steps,name='test')=>{
    await click('laJson');await page.locator('#laSource').fill(JSON.stringify({version:1,name,steps}));await click('laJson');
  };
  await click('btnEditorMore');await click('btnLocalAgent');await click('laRecord');
  await page.evaluate(async()=>{await ZanEditor.openFile('src/Checkout.zan',2,3);await ZanEditor.runProjectSearch('Invoice.Price')});
  await click('btnEditorMore');await click('btnLocalAgent');await status('共 2 步');
  await page.locator('#laName').fill('测试录制');await click('laSave');await status('已保存');
  const path=dir+'/.zan/local-agent/';
  const recorded=JSON.parse(fs.readFileSync(path+'workflows.json','utf8'))[0];
  assert.deepEqual(recorded.steps.map(s=>s.op),['open','search']);
  const library=path+'workflows.json';
  const other={...recorded,name:'another workflow'};
  fs.writeFileSync(library,JSON.stringify([recorded,other]));
  await page.locator('#laName').fill('second');await click('laSave');await status('工作流库已变更');
  assert.equal(JSON.parse(fs.readFileSync(library,'utf8'))[1].name,other.name);
  await click('laClose');await click('btnEditorMore');await click('btnLocalAgent');page.once('dialog',d=>d.accept());await click('laNew');
  await page.selectOption('#laLibrary','0');await click('laStep');await status('已暂停');
  await click('laRun');await status('回放完成');
  await click('laRun');await status('回放完成');
  await click('laUsage');await page.locator('#laSuggestions button').first().click();
  assert.equal(await page.locator('#laVariables input').count(),2);
  assert.equal(await page.locator('#laVariables input').first().inputValue(),'');
  await json([{op:'search',query:'${term}',minHits:1},{op:'open',path:'src/App.zan',line:3,column:9},{op:'check'}],'定位调用并检查工程');
  const arg=page.locator('#laVariables input');await arg.fill('nothing-here-123456');await click('laRun');await status('第 1 步停止');
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'src/Checkout.zan');
  const events=fs.readFileSync(path+'usage.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(Math.abs(Date.now()-events.at(-1).at)<60000,'stored timestamp must be UTC epoch milliseconds');
  if(process.env.SHOT_DIR) await page.locator('#localAgent').screenshot({path:process.env.SHOT_DIR+'/local-steps.png'});
  await arg.fill('Checkout.Pay');await click('laRun');await status('回放完成');
  assert.equal(await page.evaluate(()=>ZanEditor.getActivePath()),'src/App.zan');
  assert.equal(await page.evaluate(()=>ed.getPosition().lineNumber),3);
  if(process.env.SHOT_DIR) await page.locator('#localAgent').screenshot({path:process.env.SHOT_DIR+'/local-success.png'});
  await json([{op:'replace',path:'src/App.zan',find:'Checkout.',text:'X'}]);await click('laRun');await status('不唯一');
  await json([{op:'replace',path:'src/App.zan',find:'Pay(3)',text:'Pay(4)'},{op:'check'}]);
  page.once('dialog',d=>d.accept());await click('laRun');await status('未保存编辑');
  assert.ok(await page.evaluate(()=>ed.getValue().includes('Pay(4)')));
  assert.match(fs.readFileSync(dir+'/src/App.zan','utf8'),/Pay\(3\)/);
  await page.evaluate(()=>ed.trigger('test','undo'));assert.ok(await page.evaluate(()=>ed.getValue().includes('Pay(3)')));
  const source=dir+'/src/App.zan', original=fs.readFileSync(source,'utf8');
  const activity=()=>fs.readFileSync(path+'usage.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
  const checks=()=>activity().filter(e=>e.kind==='tool'&&e.role==='local'&&e.name==='zan_check').map(e=>e.ok);
  const baseline=checks();
  assert.ok(baseline.length && baseline.at(-1));
  const reopen=async()=>{
    await click('btnEditorMore');await click('btnLocalAgent');
    await page.locator('#laRun:enabled').waitFor();
  };
  const blocked=async(step,total,completed=step,priorChecks=baseline)=>{
    await click('laRun');await page.locator('#laRun:enabled').waitFor();
    assert.match(await page.innerText('#laNotice'),new RegExp(`无法确认第 ${step} 步的修改.*src/App\\.zan`));
    assert.equal(await page.innerText('#laProgress'),`${completed} / ${total}`);
    assert.deepEqual(checks(),priorChecks,'stale edits must stop before invoking the disk check');
  };
  await blocked(1,2);
  assert.equal(await page.evaluate(()=>ed.getValue()),original);
  await click('laReset');
  page.once('dialog',d=>d.accept());await click('laRun');await status('未保存编辑');
  await click('laClose');
  const closeApp=()=>page.locator('.editor-tab-close[data-close="src/App.zan"]').click();
  await closeApp();await click('tabCloseDiscard');
  await reopen();await blocked(1,2);
  assert.notEqual(await page.evaluate(()=>ZanEditor.getActivePath()),'src/App.zan');
  assert.equal(fs.readFileSync(source,'utf8'),original);

  // Cancel a second edit, then retry it. Undoing just that edit leaves a dirty
  // file, so neither the dirty flag nor the first edit proves step 2 survived.
  const replace=(a,b)=>({op:'replace',path:'src/App.zan',find:`Pay(${a})`,text:`Pay(${b})`});
  await json([replace(3,4),{...replace(4,5),path:'SRC/APP.ZAN'},{op:'check'}]);
  page.once('dialog',d=>d.accept());await click('laStep');await status('已暂停');
  page.once('dialog',d=>d.dismiss());await click('laRun');await status('已取消修改');
  assert.equal(await page.innerText('#laProgress'),'1 / 3');
  page.once('dialog',d=>d.accept());await click('laRun');await status('未保存编辑');
  assert.equal(await page.innerText('#laProgress'),'2 / 3');
  await page.evaluate(()=>ed.getModel().undo());
  assert.equal(await page.evaluate(()=>ed.getValue()),original.replace('Pay(3)','Pay(4)'));
  await blocked(2,3);
  await click('laClose');
  await page.evaluate(()=>ed.getModel().redo());
  assert.equal(await page.evaluate(()=>ZanEditor.saveActiveFile()),true);
  const saved=original.replace('Pay(3)','Pay(5)');
  assert.equal(fs.readFileSync(source,'utf8'),saved);
  await closeApp();
  const external=saved.replace('Pay(5)','Pay(6)'), stamp=fs.statSync(source);
  fs.writeFileSync(source,external);fs.utimesSync(source,stamp.atime,stamp.mtime);
  await reopen();await blocked(2,3);
  assert.equal(fs.readFileSync(source,'utf8'),external);
  // Closed tab, exact expected text, only a BOM added.
  fs.writeFileSync(source,'\uFEFF'+saved);
  await blocked(2,3);
  assert.deepEqual(fs.readFileSync(source),Buffer.from('\uFEFF'+saved));
  fs.writeFileSync(source,saved);
  await click('laRun');await status('回放完成');
  assert.deepEqual(checks(),[...baseline,true]);
  assert.equal(fs.readFileSync(source,'utf8'),saved);
  fs.writeFileSync(source,original);

  // A normal save with the original tab still open must also resume exactly once.
  await json([replace(3,4),{op:'check'}]);
  page.once('dialog',d=>d.accept());await click('laRun');await status('未保存编辑');
  await click('laClose');
  assert.equal(await page.evaluate(()=>ZanEditor.saveActiveFile()),true);
  await reopen();await click('laRun');await status('回放完成');
  assert.deepEqual(checks(),[...baseline,true,true]);
  assert.equal(fs.readFileSync(source,'utf8'),original.replace('Pay(3)','Pay(4)'));

  // The model omits the UTF-8 BOM. The byte baseline and saved file retain it.
  const checkout=dir+'/src/Checkout.zan', otherSource=fs.readFileSync(checkout,'utf8');
  const crlf='// 数量 🍎\r\n'+original.replace(/\r?\n/g,'\r\n');
  const readApp=()=>page.evaluate(()=>zan.invoke('wb_read_file',{
    expectedRoot:ZanEditor.workspaceRoot(),path:'src/App.zan',withDigest:true
  }));
  const sha=text=>createHash('sha256').update(text).digest('hex');
  fs.writeFileSync(source,'\uFEFF'+crlf);
  await page.evaluate(()=>ZanEditor.checkExternalChanges(['src/App.zan']));
  const before=await readApp();
  assert.equal(before.content,crlf);
  assert.equal(before.digest,sha(crlf));
  assert.notEqual(before.digest,sha(fs.readFileSync(source)));
  assert.equal(before.bom,true);
  assert.equal(before.rawDigest,sha(fs.readFileSync(source)));
  await json([replace(3,4),{op:'replace',path:'src/Checkout.zan',find:'Invoice.Price(1)',text:'Invoice.Price(units + 1)'},{op:'check'}]);
  page.once('dialog',d=>d.accept());await click('laStep');await status('已暂停');
  const first=await page.evaluateHandle(()=>ed.getModel());
  const priorChecks=[...baseline,true,true];
  const refreshApp=()=>page.evaluate(()=>ZanEditor.checkExternalChanges(['src/App.zan']));
  // A background read of a BOM-only change must not rebase the dirty tab.
  fs.writeFileSync(source,crlf);
  await refreshApp();await blocked(1,3,1,priorChecks);
  assert.equal(await first.evaluate(model=>model.getValue()),crlf.replace('Pay(3)','Pay(4)'));
  assert.deepEqual(fs.readFileSync(source),Buffer.from(crlf));
  fs.writeFileSync(source,'\uFEFF'+crlf);
  await refreshApp();
  page.once('dialog',d=>d.accept());await click('laRun');await status('未保存编辑');
  // A stat started by activateTab can finish during replay. Its independent
  // dirty-tab read must neither count as verification nor trigger the undo.
  const reads=await page.evaluate(async model=>{
    const invoke=zan.invoke, requested=[], completed=[], external=[], unexpected=[];
    let undos=0;
    zan.invoke=async(method,params)=>{
      if(method!=='wb_read_file' || !params?.withDigest)return invoke(method,params);
      // Classify at dispatch in Chromium, before awaiting erases the caller.
      // Keep only fixture paths, never stacks, URLs or file contents.
      const stack=new Error().stack || '', path=params.path;
      if(!/\bverifyWorkflowEdits \(/.test(stack)) {
        if(/\bat checkTabExternalChange \(/.test(stack))external.push(path);
        else unexpected.push(path);
        return invoke(method,params);
      }
      requested.push(path);
      const reply=await invoke(method,params);
      completed.push(path);
      if(path==='src/Checkout.zan') {
        undos++;
        await model.undo();
      }
      return reply;
    };
    try {
      await document.getElementById('laRun').onclick();
      return {requested,completed,external,unexpected,undos};
    } finally {zan.invoke=invoke;}
  },first);
  const expectedReads=['src/App.zan','src/Checkout.zan'];
  assert.deepEqual(reads.unexpected,[],'unclassified digest read during replay');
  assert.deepEqual(reads.requested,expectedReads);
  assert.deepEqual(reads.completed,expectedReads);
  assert.equal(reads.undos,1);
  if(reads.external.length)assert.deepEqual(reads.external,['src/Checkout.zan'],'only one independent tab refresh may overlap');
  assert.match(await page.innerText('#laNotice'),/无法确认第 1 步的修改.*src\/App\.zan/);
  assert.equal(await page.innerText('#laProgress'),'2 / 3');
  assert.equal(await first.evaluate(model=>model.getValue()),crlf);
  assert.ok(await page.evaluate(()=>ZanEditor.isFileDirty('src/Checkout.zan')));
  assert.deepEqual(checks(),[...baseline,true,true]);
  await click('laClose');
  await first.evaluate(model=>model.redo());await first.dispose();
  assert.equal(await page.evaluate(()=>ZanEditor.saveAllFiles()),true);
  const expected=crlf.replace('Pay(3)','Pay(4)');
  const savedBytes=fs.readFileSync(source);
  assert.equal(savedBytes.length,155);
  assert.deepEqual(savedBytes,Buffer.from('\uFEFF'+expected));
  const after=await readApp();
  assert.equal(after.content,expected);
  assert.equal(after.bom,true);
  assert.equal(after.digest,sha(expected));
  assert.equal(after.rawDigest,sha(savedBytes));
  assert.equal(fs.readFileSync(checkout,'utf8'),otherSource.replace('Invoice.Price(1)','Invoice.Price(units + 1)'));
  await reopen();
  fs.writeFileSync(source,expected);
  const stripped=await readApp();
  assert.equal(stripped.bom,false);
  assert.equal(stripped.digest,after.digest);
  assert.equal(stripped.rawDigest,sha(expected));
  assert.notEqual(stripped.rawDigest,after.rawDigest);
  await blocked(1,3,2,priorChecks);
  assert.deepEqual(fs.readFileSync(source),Buffer.from(expected));
  fs.writeFileSync(source,savedBytes);await refreshApp();
  await click('laRun');await status('回放完成');
  assert.deepEqual(checks(),[...baseline,true,true,true]);
  assert.ok(!activity().some(e=>e.kind==='model'));
  console.log(`PASS workflow undo, discard, alias retry, external change, two-file undo during read, save/resume, UTF-8 CRLF (${Buffer.byteLength('\uFEFF'+crlf)} bytes with BOM -> ${savedBytes.length} saved), native SHA-256, ${checks().length} checks, 0 model events`);
  assert.doesNotMatch(fs.readFileSync(path+'usage.jsonl','utf8'),/[a-f0-9]{64}/i);
  fs.writeFileSync(source,original);
  fs.writeFileSync(checkout,otherSource);
  await page.evaluate(async()=>{
    await ZanEditor.checkExternalChanges(['src/App.zan','src/Checkout.zan']);
    await ZanEditor.openFile('src/App.zan');
  });
  assert.equal(await page.evaluate(()=>ed.getValue()),original);
  await json([{op:'safe_exec'}]);await status('未知操作');
  await click('laUsage');await click('laPause');await page.getByText('恢复记录',{exact:true}).waitFor();
  assert.match(await page.locator('#laRuns').innerText(),/第 1 步停止/);
  if(process.env.SHOT_DIR) await page.locator('#localAgent').screenshot({path:process.env.SHOT_DIR+'/local-usage.png'});
  assert.doesNotMatch(fs.readFileSync(path+'usage.jsonl','utf8'),/Checkout|Pay|Invoice|nothing-here/);
  page.once('dialog',d=>d.accept());await click('laClear');await page.getByText('本工程还没有记录',{exact:true}).waitFor();
  assert.ok(fs.existsSync(path+'workflows.json'));
  await click('laEditor');await click('laCancelJson');
  page.once('dialog',d=>d.accept());await page.selectOption('#laLibrary','0');await click('laRun');await status('回放完成');
  await click('laUsage');await page.getByText('本工程还没有记录',{exact:true}).waitFor();
  assert.ok(!fs.existsSync(path+'usage.jsonl'),'paused usage tracking should remain empty');
  await click('laPause');await click('laClose');
  await page.evaluate(async()=>{await ZanEditor.openFile('src/App.zan',1,1)});
  console.log('PASS local capture, library, parameter substitution, step, retry, check, ambiguity, undo, privacy and clear');
};
