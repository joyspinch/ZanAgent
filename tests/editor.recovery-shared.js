// Only injected into the two isolated native windows by editor.recovery-shared.cjs.
(async()=>{
  'use strict';
  const {role,port,nonce,project}=document.currentScript.dataset;
  const root=decodeURIComponent(project);
  if (!window.chrome?.webview?.postMessage || location.hostname!=='127.0.0.1' ||
      !/\/zan-project-check-[a-f0-9]{32}\/project$/.test(root) ||
      !/^[AB]$/.test(role) || !/^\d+$/.test(port) || !/^[a-f0-9]{32}$/.test(nonce)) return;
  const file=role==='A'?'src/Invoice.zan':'src/Peer.zan';
  const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
  const el=id=>document.getElementById(id);
  let step='start',ed,model,version,selection,typed;
  const puts=[],drops=[],reads=[],claims=[];
  const target='src/Invoice.zan';
  let holdNext=false,held,accepted,previewDoc,putRequests=0;
  let fault,sizeGate;
  const check=(ok,label)=>{if (!ok) throw Error(label);};
  async function until(label,fn) {
    step=label;
    for (let i=0;i<240;i++) {
      if (fn()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('timeout');
  }
  async function report(data) {
    const response=await fetch(`http://127.0.0.1:${port}/${nonce}/${role}`,{
      method:'POST',body:JSON.stringify(data),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
    check(response.ok,'channel');
    return response.json();
  }
  const recovery=(op,args={})=>zan.invoke('wb_editor_recovery',{expectedRoot:root,op,...args});
  async function list() {
    const res=await recovery('list');
    check(res?.ok && !res.disabled && res.damaged===0 && Array.isArray(res.items),'list-failed');
    return res.items;
  }
  function intact(active=true) {
    check(model.getValue()===typed && model.getVersionId()===version && model.canUndo() &&
      ZanEditor.isFileDirty(file),'lost-own-edit');
    if (active) check(ed.getModel()===model && ed.getSelection().toString()===selection,'lost-selection');
  }
  async function edit() {
    el('btnModeEditor').click();
    check(await ZanEditor.openFile(file),'open');
    check(ZanEditor.getActivePath()===file && !ZanEditor.isFileDirty(file),'initial');
    model=ed.getModel();
    const original=model.getValue(),offset=original.indexOf('1;')+1,prior=model.getVersionId();
    check(offset>0,'fixture');
    ed.focus();
    ed.setPosition(model.getPositionAt(offset));
    ed.pushUndoStop();
    const text=role==='A'?'2':'7';
    ed.trigger('keyboard','type',{text});
    ed.pushUndoStop();
    ed.setSelection(new monaco.Selection(1,10,1,4));
    typed=original.slice(0,offset)+text+original.slice(offset);
    selection=ed.getSelection().toString();
    version=model.getVersionId();
    check(version>prior && !ed.getSelection().isEmpty(),'type');
    // Observe the actual backup ACK, even when the owner's own list hides live rows.
    await until('backup',()=>puts.some(p=>p.path===file));
    const own=puts.findLast(p=>p.path===file);
    check(own.ok && own.text===typed && own.root===root,'put');
    intact();
    return {id:own.id,version:own.version,typed:await hash(typed),modelVersion:version};
  }
  async function dialog(useCommand=false) {
    const box=el('recoveryDialog'), rows=el('recoveryList');
    check(!box.open,'already-open');
    if (useCommand) {
      const query=el('commandQuery');
      const key=(key,options={})=>document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options}));
      key('q',{ctrlKey:true,code:'KeyQ'});
      check(document.activeElement===query,'command-focus');
      query.value='本地代码草稿与恢复';
      query.dispatchEvent(new Event('input',{bubbles:true}));
      check(el('commandResults').querySelector('[aria-selected="true"] span')?.textContent===query.value,'command');
      key('Enter');
    } else {
      check(!el('editorRecovery').hidden,'button');
      el('editorRecovery').click();
    }
    await until('list-render',()=>box.open && !el('recoveryEnabled').disabled &&
      el('recoveryNotice').textContent!=='正在读取…');
    return [...rows.options].map(o=>o.value);
  }
  function rejection(reply) {
    const reason=reply?.error || '';
    return {ok:reply?.ok,used:/草稿正在使用/.test(reason),exists:/草稿已存在/.test(reason),
      changed:/草稿已变化/.test(reason),payload:['content','base','rawBase','version','items'].some(k=>Object.hasOwn(reply,k))};
  }
  async function inspectLive({id,version}) {
    const items=await list(), options=await dialog();
    el('recoveryClose').click();
    await until('close-preview',()=>!el('recoveryDialog').open);
    // Send the old API verbatim, without source-window identity or owner fields.
    const get=await recovery('get',{id,version});
    const drop=await recovery('drop',{id,version});
    intact();
    return {listed:items.some(x=>x.id===id),uiListed:options.includes(id),options:options.length,
      get:get?.ok,read:Object.hasOwn(get,'content'),readHash:typeof get.content==='string'?await hash(get.content):null,
      drop:drop?.ok,ownIntact:true,legacyGet:rejection(get),legacyDrop:rejection(drop)};
  }
  async function overwrite({id,base,rawBase}) {
    // Otherwise valid old put, with no owner token or version. A busy rejection
    // must not be a false positive caused by an invalid path or missing base.
    const result=await recovery('put',{id,path:'src/Invoice.zan',base,rawBase,content:'// peer overwrite\r\n'});
    intact();
    return {put:rejection(result)};
  }
  async function stale({id,version}) {
    const obsolete={id,version:(version.startsWith('0')?'1':'0')+version.slice(1)};
    const get=await recovery('get',obsolete);
    const drop=await recovery('drop',obsolete);
    const original=await recovery('get',{id,version});
    check(original?.ok && original.id===id && original.root===root && original.version===version &&
      original.path==='src/Invoice.zan','lost-released-copy');
    intact();
    return {get:rejection(get),drop:rejection(drop),original:await hash(original.content),
      base:original.base,rawBase:original.rawBase};
  }
  async function restore({id,version,other,foreign}) {
    const start=puts.length,firstDrop=drops.length;
    const options=await dialog();
    check(options.length===1 && options[0]===id,'wrong-recovery-list');
    await until('preview',()=>!el('recoveryRestore').disabled && el('recoveryPreview').value);
    const preview=await hash(el('recoveryPreview').value);
    intact();
    el('recoveryRestore').click();
    await until('restore',()=>!el('recoveryDialog').open && ZanEditor.getActivePath()==='src/Invoice.zan' &&
      ZanEditor.isFileDirty('src/Invoice.zan'));
    const restored=ed.getModel();
    check(restored!==model && restored.canUndo() && ed.getDomNode().contains(document.activeElement),'restore-focus');
    await until('adopt',()=>puts.slice(start).some(p=>p.path==='src/Invoice.zan' && p.ok));
    const adopted=puts.slice(start).find(p=>p.path==='src/Invoice.zan' && p.ok);
    check(adopted.root===root && adopted.id!==id && adopted.text===restored.getValue(),'adopt-content');
    await until('retire-original',()=>drops.length>firstDrop);
    const retired=drops[firstDrop];
    check(retired.root===root && retired.id===id && retired.version===version && retired.ok &&
      retired.after===adopted,'retire-order');
    intact(false);
    check(await ZanEditor.openFile(file),'return-peer');
    intact();
    for (const op of ['list','get','drop']) {
      const wrong=await recovery(op,{expectedRoot:other,...foreign});
      check(wrong?.ok===false && !rejection(wrong).payload,'wrong-root');
    }
    return {preview,restored:await hash(restored.getValue()),own:await hash(model.getValue()),ownIntact:true,otherRejected:true,
      id:adopted.id,version:adopted.version,typed:await hash(adopted.text),retiredAfterAck:true};
  }
  async function preview({id,version,disable}) {
    el('btnModeEditor').click();
    ed.focus();
    const enabled=el('recoveryEnabled'),rows=el('recoveryList'),area=el('recoveryPreview');
    const first=reads.length,options=await dialog(true);
    check(options.includes(id),'missing-preview');
    if (disable) {
      check(enabled.checked,'not-enabled');
      enabled.click();
      await until('disable',()=>!enabled.disabled && !enabled.checked &&
        el('recoveryNotice').textContent!=='正在读取…');
      const status=await recovery('list');
      check(status.ok && status.disabled,'disable-refused');
    }
    if (rows.value!==id) {
      rows.value=id;
      rows.dispatchEvent(new Event('change',{bubbles:true}));
    }
    await until('preview-ready',()=>rows.value===id && area.value && !el('recoveryRestore').disabled);
    const doc=reads.slice(first).findLast(r=>r?.ok && r.id===id);
    check(doc && doc.version===version && doc.root===root && doc.path===target &&
      area.value===doc.content.replaceAll('\r\n','\n'),'wrong-preview');
    previewDoc=doc;
    return {preview:await hash(area.value),typed:await hash(doc.content),version:doc.version,base:doc.base,
      rawBase:doc.rawBase,count:rows.options.length,disabled:!enabled.checked};
  }
  async function protectedState() {
    const current=ed.getModel();
    check(current===accepted.model && current.getVersionId()===accepted.version && current.canUndo() &&
      ZanEditor.getActivePath()===target && ZanEditor.isFileDirty(target) &&
      ed.getSelection().toString()===accepted.selection,'lost-adopted-input');
    return {typed:await hash(current.getValue()),held:!!held,sent:putRequests};
  }
  async function accept({mode,delayRejection}) {
    const button=el('recoveryRestore');
    check(el('recoveryDialog').open && !button.disabled && previewDoc,'no-preview');
    holdNext=mode==='claim';
    if (delayRejection) {
      check(role==='A' && mode==='failed' && !putRequests && !sizeGate,'rejection-context');
      sizeGate={returned:false,checks:0};
    }
    if (mode.startsWith('lost')) {
      check(role==='A' && !fault && !putRequests,'fault-context');
      fault={events:[],failGet:mode.endsWith('-get'),offline:false,write:1,priorDrops:0};
    }
    button.click();
    await until('accept',()=>!el('recoveryDialog').open && ZanEditor.getActivePath()===target &&
      ZanEditor.isFileDirty(target));
    const current=ed.getModel(),value=current.getValue();
    check(value===previewDoc.content && current.canUndo() && ed.getDomNode().contains(document.activeElement),'adopt-model');
    if (mode!=='reopen') {
      const offset=value.indexOf('12;')+2;
      check(offset>1,'seed-edit');
      ed.setPosition(current.getPositionAt(offset));
      ed.pushUndoStop();
      if (mode==='failed') {
        // Below the JS character cap but over the native 1 MiB UTF-8 limit.
        const text=('// '+'测'.repeat(90)+'\r\n').repeat(4000);
        check(ed.executeEdits('keyboard',[{range:new monaco.Range(1,1,1,1),text}]),'insert');
        check(current.getValueLength()<1048576 && new TextEncoder().encode(current.getValue()).length>1048576,'size');
      } else ed.trigger('keyboard','type',{text:'3'});
      ed.pushUndoStop();
      ed.setSelection(new monaco.Selection(1,10,1,4));
      check(current.getValue()!==value,'unchanged');
    }
    accepted={model:current,version:current.getVersionId(),selection:ed.getSelection().toString()};
    let result={};
    if (mode==='claim') {
      await until('held-put',()=>held);
      check(held.expectedRoot===root && held.content===current.getValue(),'held-body');
    } else if (mode==='disabled') {
      // A normal debounce would have queued a write by now.
      await new Promise(resolve=>setTimeout(resolve,1100));
      const status=await recovery('list');
      check(status?.ok && status.disabled,'enabled-after-restore');
      result.disabled=true;
    } else if (mode!=='reopen') {
      await until('write-result',()=>puts.some(p=>p.path===target && p.text===current.getValue()) &&
        (!fault || fault.release));
      const put=puts.findLast(p=>p.path===target && p.text===current.getValue());
      check(put.root===root,'backup-root');
      if (sizeGate) {
        check(sizeGate.release && !sizeGate.returned && putRequests===1 && !drops.length &&
          put.oversize && put.ok===false && put.stored===false,'expected-native-rejection');
      } else if (!put.ok) await until('backup-warning',()=>el('editorRecovery').textContent==='草稿异常');
      result={id:put.actualId,version:put.version,ok:put.ok,oversize:put.oversize,full:put.full,stored:put.stored,
        replaced:put.replaced,rejectionHeld:!!sizeGate?.release,
        warning:el('editorRecovery').textContent==='草稿异常'};
      if (fault) check(fault.release && put.ok && putRequests===1 && !drops.length,'first-ack');
      if (mode==='update') {
        check(put.ok && putRequests===1,'initial-backup');
        if (!put.replaced) {
          await until('initial-retirement',()=>drops.length);
          const retired=drops[0];
          check(retired.ok && retired.root===root && retired.id===previewDoc.id &&
            retired.version===previewDoc.version && retired.after===put,'initial-retirement-order');
        }
        check(drops.length===(put.replaced?0:1),'initial-drops');
      }
    }
    return {...result,restored:await hash(value),claimed:claims.some(c=>c.ok && c.id===previewDoc.id &&
      c.version===previewDoc.version),...await protectedState()};
  }
  async function shrink() {
    const prior=await protectedState(),current=ed.getModel(),failed=puts.at(-1);
    check(role==='A' && failed?.oversize && failed.ok===false && failed.text===current.getValue() &&
      !drops.length && !fault && (sizeGate?sizeGate.release && !sizeGate.returned:
        el('editorRecovery').textContent==='草稿异常'),'missing-size-rejection');
    // Delete 3999 of the 4000 inserted lines. The remaining line distinguishes
    // the new buffer from both the seed and the failed native request.
    const remaining='// '+'测'.repeat(90)+'\r\n'+previewDoc.content;
    ed.focus();
    ed.pushUndoStop();
    check(ed.executeEdits('keyboard',[{range:new monaco.Range(1,1,4000,1),text:''}]),'shrink-edit');
    ed.pushUndoStop();
    ed.setSelection(new monaco.Selection(2,10,2,4));
    check(current.getValue()===remaining && current.getVersionId()>accepted.version,'shrink-body');
    accepted={model:current,version:current.getVersionId(),selection:ed.getSelection().toString()};
    if (sizeGate) {
      // Let the new edit's normal debounce elapse while the serial queue still
      // awaits the first response. The controller inspects storage at this point.
      await new Promise(resolve=>setTimeout(resolve,1100));
      check(!sizeGate.returned && putRequests===1 && !drops.length,'write-before-rejection');
      sizeGate.prior=prior;
      return {previous:prior.typed,rejectionHeld:true,...await protectedState()};
    }
    return await verifyShrink(prior,remaining);
  }
  async function releaseRejection() {
    await protectedState();
    check(sizeGate?.prior && !sizeGate.returned && putRequests===1 && !drops.length,'rejection-order');
    const remaining=ed.getModel().getValue();
    sizeGate.release();
    return await verifyShrink(sizeGate.prior,remaining);
  }
  async function verifyShrink(prior,remaining) {
    await until('shrink-put',()=>puts.some(p=>p.path===target && p.text===remaining));
    const updated=puts.findLast(p=>p.path===target && p.text===remaining);
    check(updated.ok && updated.root===root && updated.actualId!==previewDoc.id &&
      updated.replaced===false && putRequests>prior.sent,'shrink-rejected');
    await until('shrink-retire',()=>drops.length && el('editorRecovery').textContent==='草稿已备份');
    const retired=drops[0];
    check(drops.length===1 && retired.after===updated && retired.root===root && retired.ok &&
      retired.id===previewDoc.id && retired.version===previewDoc.version,'shrink-retire-order');
    if (sizeGate) {
      check(sizeGate.returned && !sizeGate.checks && sizeGate.freshUpdate && puts.length===2 &&
        puts[1]===updated && putRequests===2,'unexpected-size-replay');
    }
    return {id:updated.actualId,version:updated.version,ok:updated.ok,retiredAfterAck:true,
      acceptedWrites:puts.filter(p=>p.ok===true).length,nativeRejections:puts.filter(p=>p.ok===false).length,
      previous:prior.typed,rejectionReturned:sizeGate?.returned,checks:sizeGate?.checks,...await protectedState()};
  }
  // Delay only delivery of an actual native size refusal. No synthesized
  // responses or additional invocations, including on failure.
  async function delayOversize(p,pending) {
    const res=await pending;
    if (res?.ok!==false || res.stored!==false || res.retry || !/超过 1 MiB/.test(res.error)) return res;
    sizeGate.putId=p.putId;
    await new Promise(resolve=>{sizeGate.release=resolve;});
    sizeGate.returned=true;
    return res;
  }
  // Always dispatch to the real host. Pause delivery of just the selected
  // put so the controller can independently verify the file before losing its ACK.
  async function observeBackup(p,pending) {
    const {op}=p,events=fault.events;
    const write=op==='put',selected=write && putRequests===fault.write;
    const read=['check_put','list','get'].includes(op);
    const lose=read && fault.offline && (op!=='list' || !fault.failGet);
    const event={op,order:events.length+1,root:p.expectedRoot===root};
    events.push(event);
    if (write) Object.assign(event,{write:putRequests,fromOriginal:p.originalId===previewDoc.id &&
      p.originalVersion===previewDoc.version,prior:p.version});
    if (op==='drop') Object.assign(event,{version:p.version,exact:p.id===fault.receipt?.id &&
      p.version===fault.receipt?.version && !!p.claimToken && p.claimToken===fault.claimToken});
    const res=await pending;
    event.ok=res?.ok;
    if (write) {
      event.typed=await hash(p.content);
      event.version=res?.version;
      event.changed=rejection(res).changed;
    }
    if (selected && res?.ok) {
      fault.receipt=res;
      fault.putId=p.putId;
      fault.claimToken=p.claimToken;
      await new Promise(resolve=>{fault.release=resolve;});
      fault.offline=true;
    }
    if (read && fault.receipt) {
      const row=op==='list'?res?.items?.find(r=>r.id===fault.receipt.id):res;
      event.matches=row?.version===fault.receipt.version && row?.id===fault.receipt.id;
      if (op==='check_put') event.samePut=!!fault.putId && p.putId===fault.putId;
    }
    if (!lose && !(selected && res?.ok)) return res;
    event.lost=true;
    throw new TypeError('Failed to fetch');
  }
  async function loseReply() {
    check(fault.release && !fault.offline && putRequests===fault.write,'not-held');
    fault.release();
    await until('failed-readback',()=>fault.events.some(e=>e.op!=='put' && e.lost));
    check(drops.length===fault.priorDrops && putRequests===fault.write && fault.offline,'early-retry');
    return {events:fault.events,...await protectedState()};
  }
  function typeNext(digits,text) {
    const current=ed.getModel(),before=current.getValue(),offset=before.indexOf(digits+';')+digits.length;
    check(offset>=digits.length,'edit-position');
    ed.focus();
    ed.setPosition(current.getPositionAt(offset));
    ed.pushUndoStop();
    ed.trigger('keyboard','type',{text});
    ed.pushUndoStop();
    ed.setSelection(new monaco.Selection(1,12,1,3));
    const latest=before.slice(0,offset)+text+before.slice(offset);
    check(current.getValue()===latest && current.getVersionId()>accepted.version,'second-edit');
    accepted={model:current,version:current.getVersionId(),selection:ed.getSelection().toString()};
    return latest;
  }
  async function updateBackup() {
    await protectedState();
    const prior=puts[0];
    check(role==='A' && !fault && putRequests===1 && prior.ok && prior.path===target,'update-context');
    fault={events:[],offline:false,write:2,priorDrops:drops.length};
    const latest=typeNext('123','4');
    await until('held-update',()=>fault.release);
    const put=puts[1];
    check(putRequests===2 && put.ok && put.root===root && put.path===target && put.text===latest &&
      put.actualId===prior.actualId && put.version!==prior.version && put.replaced===false,'update-ack');
    return {id:put.actualId,version:put.version,ok:put.ok,...await protectedState()};
  }
  async function continueEditing() {
    await protectedState();
    check(fault.offline && putRequests===fault.write && drops.length===fault.priorDrops,'outage-order');
    fault.offline=false;
    fault.events.push({op:'input'});
    const latest=fault.write===2?typeNext('1234','5'):typeNext('123','4');
    // Neither a successful check_put nor a replay of the first text counts.
    const digest=await hash(latest);
    const latestPut=()=>fault.events.findLast(e=>e.op==='put' && e.typed===digest);
    // The old error label can remain visible throughout the next save. Require
    // a fresh render after the latest real reply, including any fallback reads.
    const badge=el('editorRecovery');
    let rendered=0;
    const observer=new MutationObserver(()=>{
      if (latestPut() && badge.textContent!=='草稿待备份' &&
          fault.events.every(e=>e.op==='input' || typeof e.ok==='boolean')) rendered=fault.events.length;
    });
    observer.observe(badge,{childList:true,characterData:true,subtree:true});
    try {
      await until('latest-write',()=>rendered===fault.events.length);
    } finally { observer.disconnect(); }
    const put=puts.findLast(p=>p.text===latest && p.path===target && p.root===root);
    check(put && put.version===latestPut().version,'latest-response');
    return {events:fault.events,id:put.actualId,version:put.version,ok:put.ok,
      warning:el('editorRecovery').textContent==='草稿异常',...await protectedState()};
  }
  async function closeUpdated(discard) {
    const state=await protectedState(),box=el('tabCloseDialog');
    const button=()=>document.querySelector(`#editorTabsBar .editor-tab-close[data-close="${target}"]`);
    check(fault?.write===2 && fault.offline && state.sent===2 && button() && !box.open,'close-context');
    button().click();
    await until('dirty-close',()=>box.open);
    const rows=el('tabCloseList').children;
    check(rows.length===1 && rows[0].textContent===target && !el('tabCloseDiscard').disabled,'close-target');
    const start=fault.events.length;
    fault.events.push({op:discard?'discard':'cancel'});
    el(discard?'tabCloseDiscard':'tabCloseCancel').click();
    await until('close-choice',()=>!box.open);
    if (!discard) {
      check(button() && drops.length===fault.priorDrops,'cancel-removed-copy');
      return {events:fault.events,...await protectedState()};
    }
    await until('closed-readback',()=>!button() && ed.getModel()!==accepted.model &&
      !ZanEditor.isFileDirty(target) && fault.events.slice(start).some(e=>e.lost && e.op==='check_put'));
    check(putRequests===2 && drops.length===fault.priorDrops,'unverified-discard');
    return {events:fault.events,sent:putRequests,closed:true};
  }
  async function confirmDiscard() {
    check(fault.offline && fault.events.some(e=>e.op==='discard'),'discard-context');
    fault.events.push({op:'online'});
    fault.offline=false;
    // Use the workbench's own recovery refresh, including its pending cleanup.
    const options=await dialog(true);
    check(!options.includes(fault.receipt.id) && !options.includes(previewDoc.id),'discard-listed');
    el('recoveryClose').click();
    await until('discard-complete',()=>!el('recoveryDialog').open && drops.length>fault.priorDrops);
    const retired=drops.at(-1);
    check(retired.ok && retired.after===puts[1] && retired.id===fault.receipt.id &&
      retired.version===fault.receipt.version && drops.length===fault.priorDrops+1 &&
      putRequests===2 && el('editorRecovery').textContent!=='草稿异常','discard-version');
    return {events:fault.events,sent:putRequests,remaining:options.length};
  }
  async function compete() {
    const box=el('recoveryDialog'),button=el('recoveryRestore'),notice=el('recoveryNotice');
    const before=ed.getModel(),beforeVersion=before.getVersionId(),prior=notice.textContent;
    const getCount=reads.length,claimCount=claims.length;
    check(box.open && !button.disabled && !ZanEditor.isFileDirty(target),'lost-second-preview');
    button.click();
    await until('competing-restore',()=>!box.open || (notice.textContent!==prior &&
      /使用|占用|变化|失效|刷新|重新检查|其他窗口/.test(notice.textContent)));
    const dirty=ZanEditor.isFileDirty(target),unchanged=ed.getModel()===before && before.getVersionId()===beforeVersion;
    const refused=reads.slice(getCount).some(r=>r?.ok===false && /草稿正在使用/.test(r.error)) ||
      claims.slice(claimCount).some(c=>c.used && c.id===previewDoc.id && c.version===previewDoc.version);
    const rejected=box.open && !dirty && unchanged && refused;
    if (box.open) el('recoveryClose').click();
    return {rejected,dirty,unchanged,refused,acceptedSameText:dirty && ed.getValue()===previewDoc.content};
  }
  async function locked({id,version}) {
    const state=await recovery('list');
    check(state?.ok && state.damaged===0 && Array.isArray(state.items),'locked-list');
    const get=await recovery('get',{id,version});
    const drop=await recovery('drop',{id,version});
    return {listed:state.items.some(item=>item.id===id),get:rejection(get),drop:rejection(drop)};
  }
  async function close() {
    if (el('recoveryDialog')?.open) el('recoveryClose').click();
    el('btnClose').click();
    if (window.ZanEditor?.hasDirtyFiles()) {
      await until('close',()=>el('tabCloseDialog').open);
      el('tabCloseDiscard').click();
    }
  }
  try {
    await until('bridge',()=>window.zan?.invoke);
    const info=await zan.invoke('wb_workspace_info',{});
    check(info?.ok && info.rootPath===root && info.hasZanProj,'root');
    check(typeof (await zan.invoke('__get_window_state',{})).isMaximized==='boolean','native');
    await until('editor',()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor);
    ed=monaco.editor.getEditors().find(e=>e.getModel()?.uri.path.endsWith('/src/App.zan'));
    check(ed && ZanEditor.workspaceRoot()===root,'editor-root');
    const invoke=zan.invoke;
    zan.invoke=function(method,p) {
      // Simulate process death before the first adopted backup can reach the
      // host. Never acknowledge it, buffer a reply or alter B's real requests.
      if (holdNext && method==='wb_editor_recovery' && p.op==='put' && p.path===target) {
        holdNext=false;
        held=p;
        return new Promise(()=>{});
      }
      if (method==='wb_editor_recovery' && p.op==='put') putRequests++;
      const pending=invoke.apply(this,arguments);
      if (method==='wb_editor_recovery' && p.op==='put') {
        const {expectedRoot:root,id,path,content:text}=p;
        pending.then(res=>puts.push({root,id,path,text,ok:res?.ok,version:res?.version,actualId:res?.id??id,
          replaced:res?.replacedOriginal,stored:res?.stored,
          oversize:/超过 1 MiB/.test(res?.error),full:/已有 32 份草稿/.test(res?.error)}),()=>{});
      } else if (method==='wb_editor_recovery' && p.op==='get') {
        pending.then(res=>reads.push(res),()=>{});
      } else if (method==='wb_editor_recovery' && p.op==='claim') {
        const {id,version}=p;
        pending.then(res=>claims.push({id,version,ok:res?.ok===true && p.expectedRoot===root &&
          res.id===id && res.version===version && /^[a-f0-9]{32}$/.test(p.claimToken) &&
          res.claimToken===p.claimToken,used:res?.ok===false && /草稿正在使用/.test(res.error)}),()=>{});
      } else if (method==='wb_editor_recovery' && p.op==='drop') {
        const {expectedRoot:root,id,version}=p,after=puts.at(-1);
        pending.then(res=>drops.push({root,id,version,after,ok:res?.ok}),()=>{});
      }
      if (method==='wb_editor_recovery' && sizeGate) {
        if (p.op==='check_put') sizeGate.checks++;
        if (p.op==='put' && p.path===target) {
          if (putRequests===1) return delayOversize(p,pending);
          sizeGate.freshUpdate=sizeGate.returned && !!sizeGate.putId && !!p.putId &&
            sizeGate.putId!==p.putId && p.originalId===previewDoc.id && p.originalVersion===previewDoc.version;
        }
      }
      if (fault && method==='wb_editor_recovery') return observeBackup(p,pending);
      return pending;
    };
    let reply={stage:'ready',native:true};
    for (;;) {
      const cmd=await report(reply);
      step=cmd.stage;
      if (step==='close') return await close();
      check(ZanEditor.workspaceRoot()===root,'switched');
      let data;
      if (step==='preview') data=await preview(cmd);
      else if (step==='accept') data=await accept(cmd);
      else if (step==='shrink') data=await shrink();
      else if (step==='release-rejection') data=await releaseRejection();
      else if (step==='update') data=await updateBackup();
      else if (step==='lose') data=await loseReply();
      else if (step==='continue') data=await continueEditing();
      else if (step==='cancel-tab') data=await closeUpdated(false);
      else if (step==='discard-tab') data=await closeUpdated(true);
      else if (step==='confirm-discard') data=await confirmDiscard();
      else if (step==='protected') data=await protectedState();
      else if (step==='edit') data=await edit();
      else if (step==='intact') {
        intact();
        data={typed:await hash(model.getValue()),modelVersion:version,puts:puts.length};
      } else {
        check(role==='B','role');
        if (step==='compete') data=await compete();
        else if (step==='locked') data=await locked(cmd);
        else if (step==='discarded') {
          const items=await list();
          data={absent:!items.some(item=>item.id===cmd.id || item.path===target),remaining:items.length};
        }
        else if (step==='live') data=await inspectLive(cmd);
        else if (step==='overwrite') data=await overwrite(cmd);
        else if (step==='stale') data=await stale(cmd);
        else if (step==='released') {
          const items=await list(), row=items.find(r=>r.id===cmd.id);
          intact();
          data={visible:!!row,exact:row?.version===cmd.version && row?.path==='src/Invoice.zan'};
        } else if (step==='restore') data=await restore(cmd);
        else throw Error('command');
      }
      reply={stage:cmd.stage,...data};
    }
  } catch (e) {
    const reason=/^[a-z-]{1,40}$/.test(e.message)?e.message:e.name;
    if ((await report({stage:'error',step,reason})).stage==='close') await close();
  }
})();
