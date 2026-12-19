'use strict';

// This is the protocol red test for the claim-aware recovery handoff.
// It deliberately loads the current web module without a browser or native host.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = { confirm: () => true };
global.document = {
  body: {},
  activeElement: {},
  querySelector: () => null
};

class FakeOption {
  constructor(text, value) {
    this.text = text;
    this.value = value;
  }
}
global.Option = FakeOption;

class FakeElement {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.value = '';
    this.textContent = '';
    this.title = '';
    this.options = [];
    this.classList = { toggle() {} };
    this.onclick = null;
    this.onchange = null;
  }
  click() {
    return this.onclick?.();
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.onclose?.();
  }
  replaceChildren(...children) {
    this.options = children;
    if (!this.options.some(option => option.value === this.value))
      this.value = this.options[0]?.value || '';
  }
  dispatchEvent(event) {
    if (event.type === 'change') return this.onchange?.(event);
  }
}

function waitFor(predicate, message) {
  const deadline = Date.now() + 3000;
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (predicate()) return resolve();
      if (Date.now() >= deadline) return reject(new Error(message));
      setTimeout(poll, 1);
    };
    poll();
  });
}

function recoveryElements() {
  return new Map([
    'editorRecovery', 'recoveryDialog', 'recoveryList', 'recoveryEnabled',
    'recoveryPreview', 'recoveryNotice', 'recoveryRestore', 'recoveryDelete',
    'recoveryClose'
  ].map(id => [id, new FakeElement(id)]));
}

function makeRecovery({
  claimSupported = true,
  claimReply,
  putReply,
  putReplies,
  dropReply
} = {}) {
  const elements = recoveryElements();
  const root = 'D:/recovery-protocol';
  const item = {
    id: 'a'.repeat(32),
    version: 'b'.repeat(64),
    path: 'src/Invoice.zan',
    time: String(Date.now())
  };
  const doc = {
    ok: true,
    id: item.id,
    version: item.version,
    root,
    path: item.path,
    content: 'class Invoice { /* restored */ }',
    base: 'c'.repeat(64),
    rawBase: 'd'.repeat(64),
    claimNonce: '1'.repeat(32)
  };
  const tab = {
    path: item.path,
    content: doc.content,
    digest: doc.base,
    rawDigest: doc.rawBase,
    dirty: true,
    saving: false
  };
  const calls = [];
  const listRows = [item];
  let lostPut;
  let restoreCallback = async () => {};
  const rpc = async (method, args) => {
    calls.push({ method, args: { ...args } });
    assert.equal(args.expectedRoot, root, `${method} missed expectedRoot`);
    if (method !== 'wb_editor_recovery') throw new Error(`unexpected ${method}`);
    if (args.op === 'list') {
      const rows = lostPut ? [{
        id: lostPut.id,
        version: 'e'.repeat(64),
        path: lostPut.path,
        time: String(Date.now())
      }] : listRows.slice();
      return { ok: true, disabled: false, damaged: 0, items: rows, claimSupported };
    }
    if (args.op === 'get') {
      if (lostPut && args.id === lostPut.id)
        return { ...doc, id: args.id, version: args.version, content: 'different content' };
      return { ...doc };
    }
    if (args.op === 'claim') {
      if (claimReply) return claimReply(args);
      return {
        ok: true,
        id: args.id,
        version: args.version,
        claimToken: args.claimToken
      };
    }
    if (args.op === 'put') {
      if (putReply) lostPut = { ...args };
      if (putReplies?.length) {
        const reply = putReplies.shift();
        if (!reply?.ok && !reply?.retry) lostPut = { ...args };
        return reply?.id === '__request__' ? { ...reply, id: args.id } : reply;
      }
      return putReply || {
        ok: true,
        id: args.id,
        version: 'e'.repeat(64),
        replacedOriginal: false
      };
    }
    if (args.op === 'drop' && dropReply) return dropReply(args);
    if (args.op === 'drop' || args.op === 'release')
      return { ok: true, id: args.id, version: args.version, claimToken: args.claimToken };
    throw new Error(`unexpected recovery op ${args.op}`);
  };
  const tabs = () => [tab];
  const focus = () => calls.push({ method: 'focus', args: {} });
  const recovery = window.ZanRecovery.create({
    el: id => elements.get(id),
    root,
    rpc,
    tabs,
    restore: (...args) => restoreCallback(...args),
    focus
  });
  return {
    elements, root, item, doc, tab, calls, recovery,
    setRestore(callback) { restoreCallback = callback; }
  };
}

require('../web/zan-recovery.js');

test('claim is requested after confirmation and before restore mutation', async () => {
  const fixture = makeRecovery();
  const { elements, item, doc, calls, recovery, tab } = fixture;
  let mutation = false;
  const claimOrder = [];

  elements.get('editorRecovery').click();
  await waitFor(() => elements.get('recoveryList').options.length === 1, 'recovery list');
  elements.get('recoveryList').value = item.id;
  elements.get('recoveryList').dispatchEvent({ type: 'change' });
  await waitFor(() => !elements.get('recoveryRestore').disabled, 'recovery preview');

  // The third callback argument is the narrow handoff from the recovery UI to
  // editor.js. It must be invoked only after disk/conflict confirmation.
  fixture.setRestore(async (restored, valid, claim) => {
    assert.equal(restored.content, doc.content);
    assert.equal(typeof claim, 'function');
    const lease = await claim();
    claimOrder.push(calls.at(-1).args.op);
    assert.match(lease.claimToken, /^[a-f0-9]{32}$/);
    assert.equal(lease.id, item.id);
    assert.equal(lease.version, item.version);
    recovery.adopt(tab, restored, lease);
    mutation = true;
  });
  await elements.get('recoveryRestore').onclick();

  assert.equal(mutation, true);
  assert.deepEqual(claimOrder, ['claim']);
  const claim = calls.find(call => call.args.op === 'claim');
  assert.deepEqual(claim.args, {
    expectedRoot: fixture.root,
    op: 'claim',
    id: item.id,
    version: item.version,
    claimNonce: doc.claimNonce,
    claimToken: claim.args.claimToken
  });
});

test('reloaded preview deletion carries claimNonce without inventing a claim token', async () => {
  const fixture = makeRecovery();
  const { elements, item, calls } = fixture;
  elements.get('editorRecovery').click();
  await waitFor(() => elements.get('recoveryList').options.length === 1, 'recovery list');
  elements.get('recoveryList').value = item.id;
  elements.get('recoveryList').dispatchEvent({ type: 'change' });
  await waitFor(() => calls.some(call => call.args.op === 'get') &&
    !elements.get('recoveryDelete').disabled, 'recovery preview');
  await elements.get('recoveryDelete').onclick();
  const drop = calls.find(call => call.args.op === 'drop');
  assert.equal(drop.args.id, item.id);
  assert.equal(drop.args.version, item.version);
  assert.equal(drop.args.claimNonce, fixture.doc.claimNonce);
  assert.equal(Object.hasOwn(drop.args, 'claimToken'), false);
});

test('a delayed claim reply is released after the selection becomes stale', async () => {
  let finish;
  const fixture = makeRecovery({
    claimReply: args => new Promise(resolve => { finish = () => resolve({
      ok: true, id: args.id, version: args.version, claimToken: args.claimToken
    }); })
  });
  const { elements, item, calls, recovery } = fixture;
  let mutated = false;
  fixture.setRestore(async (doc, valid, claim) => {
    const pending = claim();
    await waitFor(() => calls.some(call => call.args.op === 'claim'), 'claim request');
    elements.get('recoveryDialog').close();
    finish();
    await assert.rejects(pending);
    mutated = false;
  });
  elements.get('editorRecovery').click();
  await waitFor(() => elements.get('recoveryList').options.length === 1, 'recovery list');
  elements.get('recoveryList').value = item.id;
  elements.get('recoveryList').dispatchEvent({ type: 'change' });
  await waitFor(() => !elements.get('recoveryRestore').disabled, 'recovery preview');
  await elements.get('recoveryRestore').onclick();
  assert.equal(mutated, false);
  const release = calls.find(call => call.args.op === 'release');
  assert.ok(release);
  assert.equal(release.args.id, item.id);
  assert.equal(release.args.version, item.version);
  assert.match(release.args.claimToken, /^[a-f0-9]{32}$/);
  assert.ok(recovery);
});

test('legacy list without claimSupported keeps the old restore path', async () => {
  const fixture = makeRecovery({ claimSupported: false });
  const { elements, item, doc, calls, recovery } = fixture;
  let restored = false;
  fixture.setRestore(async (value, valid, claim) => {
    assert.equal(value.content, doc.content);
    assert.equal(claim, undefined);
    restored = true;
  });
  elements.get('editorRecovery').click();
  await waitFor(() => elements.get('recoveryList').options.length === 1, 'legacy recovery list');
  elements.get('recoveryList').value = item.id;
  elements.get('recoveryList').dispatchEvent({ type: 'change' });
  await waitFor(() => !elements.get('recoveryRestore').disabled, 'legacy recovery preview');
  await elements.get('recoveryRestore').onclick();
  assert.equal(restored, true);
  assert.equal(calls.some(call => call.args.op === 'claim'), false);
});

test('claimed recovery put carries the original lease and cleanup releases the actual copy',
  async () => {
    const fixture = makeRecovery();
    const { elements, item, calls, recovery, tab } = fixture;
    const lease = {
      id: item.id,
      version: item.version,
      claimToken: 'f'.repeat(32)
    };
    await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
    recovery.adopt(tab, fixture.doc, lease);
    tab.content = 'class Invoice { /* changed after restore */ }';
    recovery.edited(tab);
    await waitFor(() => calls.some(call => call.args.op === 'put'), 'claimed put');
    const put = calls.find(call => call.args.op === 'put');
    assert.deepEqual(put.args, {
      expectedRoot: fixture.root,
      op: 'put',
      id: put.args.id,
      path: tab.path,
      base: tab.digest,
      rawBase: tab.rawDigest,
      content: tab.content,
      originalId: item.id,
      originalVersion: item.version,
      claimToken: lease.claimToken
    });
    assert.match(put.args.id, /^[a-f0-9]{32}$/);
    await waitFor(() => calls.some(call => call.args.op === 'drop'), 'original retirement');
    const drop = calls.find(call => call.args.op === 'drop');
    assert.equal(drop.args.id, item.id);
    assert.equal(drop.args.version, item.version);
    assert.equal(drop.args.claimToken, lease.claimToken);

    recovery.clear(tab);
    await waitFor(() => calls.filter(call => call.args.op === 'drop').length === 2,
      'current copy cleanup');
    assert.equal(calls.some(call => call.args.op === 'release'), false,
      'successful drop already releases the claim');
  });

test('normal discard before the first put drops the original copy', async () => {
  const fixture = makeRecovery();
  const { calls, recovery, tab, item } = fixture;
  await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
  recovery.adopt(tab, fixture.doc, {
    id: item.id, version: item.version, claimToken: 'f'.repeat(32)
  });
  recovery.clear(tab);
  await waitFor(() => calls.some(call => call.args.op === 'drop'), 'original discard');
  const drop = calls.find(call => call.args.op === 'drop');
  assert.equal(drop.args.id, item.id);
  assert.equal(drop.args.version, item.version);
  assert.equal(calls.some(call => call.args.op === 'release'), false,
    'successful discard drop already releases the claim');
});

test('cancelAdopt releases a claim without deleting its only original copy', async () => {
  const fixture = makeRecovery();
  const { calls, recovery, tab, item } = fixture;
  await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
  recovery.adopt(tab, fixture.doc, {
    id: item.id, version: item.version, claimToken: 'f'.repeat(32)
  });
  recovery.cancelAdopt(tab);
  await waitFor(() => calls.some(call => call.args.op === 'release'), 'cancel release');
  assert.equal(calls.some(call => call.args.op === 'drop'), false,
    'cancel before model mutation must retain the original');
  const release = calls.find(call => call.args.op === 'release');
  assert.equal(release.args.id, item.id);
  assert.equal(release.args.version, item.version);
});

test('directory retry backs off only while the same live copy remains active', async () => {
  const fixture = makeRecovery({
    putReplies: [
      { ok: false, retry: true, error: 'busy' },
      { ok: true, id: '__request__', version: '2'.repeat(64), replacedOriginal: false }
    ]
  });
  const { calls, recovery, tab } = fixture;
  await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
  recovery.edited(tab);
  await waitFor(() => calls.filter(call => call.args.op === 'put').length === 2, 'retry put');
  assert.equal(calls.filter(call => call.args.op === 'put').length, 2);
  assert.equal(calls.find(call => call.args.op === 'put').args.content, tab.content);
});

test('failed original retirement switches later puts to versioned mode', async () => {
  const fixture = makeRecovery({
    dropReply: () => ({ ok: false, error: 'cannot retire original' })
  });
  const { calls, recovery, tab, item } = fixture;
  await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
  recovery.adopt(tab, fixture.doc, {
    id: item.id, version: item.version, claimToken: 'f'.repeat(32)
  });
  tab.content = 'class Invoice { /* first */ }';
  recovery.edited(tab);
  await waitFor(() => calls.some(call => call.args.op === 'put'), 'first claimed put');
  await waitFor(() => calls.some(call => call.args.op === 'drop'), 'failed original retirement');
  tab.content = 'class Invoice { /* second */ }';
  recovery.edited(tab);
  await waitFor(() => calls.filter(call => call.args.op === 'put').length === 2, 'second claimed put');
  const second = calls.filter(call => call.args.op === 'put')[1].args;
  assert.equal(second.version, 'e'.repeat(64));
  assert.equal(Object.hasOwn(second, 'originalId'), false);
  assert.equal(Object.hasOwn(second, 'originalVersion'), false);
});

test('a lost put reply is verified by list and matching get before retirement',
  async () => {
    const fixture = makeRecovery({
      putReply: { ok: false, error: 'transport closed' }
    });
    const { calls, recovery, tab } = fixture;
    await waitFor(() => calls.some(call => call.args.op === 'list'), 'initial recovery list');
    recovery.edited(tab);
    await waitFor(() => calls.some(call => call.args.op === 'put'), 'lost put');
    await waitFor(() => calls.filter(call => call.args.op === 'list').length > 1,
      'lost put list recovery');
    assert.equal(calls.some(call => call.args.op === 'get' && call.args.id !== fixture.item.id), true);
    assert.equal(calls.some(call => call.args.op === 'drop'), false,
      'an unverified lost reply must not be retired');
  });

// Drive the real debounce/queue with a virtual clock. Replies and durable
// writes are separate: a missing acknowledgement never undoes a stored version.
const recoverySource = require('node:fs').readFileSync(require.resolve('../web/zan-recovery.js'), 'utf8');
const drain = () => new Promise(resolve => setImmediate(resolve));
async function lostReply({ full=false, ordinary=false, legacy=false, versioned=!legacy, firstLost=1, rejected=false }={}) {
  const elements = recoveryElements(), el = id => elements.get(id);
  const clock = new Map();
  let time=0, seq=0;
  let state;
  const host = { confirm:()=>state.confirm };
  let digest;
  require('node:vm').runInNewContext(recoverySource, {
    window:host, document, Option:FakeOption, Uint8Array, TextEncoder,
    crypto:{
      randomUUID:()=>crypto.randomUUID(),
      getRandomValues:data=>crypto.getRandomValues(data),
      subtle:{digest(...args){return digest=crypto.subtle.digest(...args);}}
    },
    performance:{ now:()=>time },
    setTimeout(fn,ms) { clock.set(++seq,{at:time+ms,fn}); return seq; },
    clearTimeout(id) { clock.delete(id); }
  });
  async function tick(ms=10000) {
    await drain();
    const end=time+ms;
    for (let i=0;i<100;i++) {
      if (digest) {
        const pending=digest;
        digest=null;
        await pending;
        await drain();
        continue;
      }
      const due=[...clock].sort((a,b)=>a[1].at-b[1].at)[0];
      if (!due || due[1].at>end) { time=end; return; }
      clock.delete(due[0]);
      time=due[1].at;
      due[1].fn();
      await drain();
    }
    assert.fail('unbounded timers');
  }
  const root='D:/same-root', path='src/Order.zan', claimToken='f'.repeat(32);
  const version=n=>String(n).padStart(64,'0');
  const tab={path,digest:'b'.repeat(64),rawDigest:'d'.repeat(64),content:'首笔😀\r\n',dirty:false};
  const original={id:'a'.repeat(32),version:version(0),path,root,content:tab.content,base:tab.digest,rawBase:tab.rawDigest};
  const disk=new Map(), calls=[], receipts=new Map(), invalid=[];
  if (!ordinary) disk.set(original.id,original);
  const ops=op=>calls.filter(c=>c.op===op);
  state={offline:false, miss:false, refuse:false, bad:null, hold:null, disabled:false, confirm:true, tabs:[tab]};
  const deliver=async(method,q)=>{
    if (method!=='wb_editor_recovery' || q.expectedRoot!==root) invalid.push(q);
    if (q.op==='put') {
      const n=ops('put').length;
      const prior=disk.get(q.id);
      if ((!ordinary && (q.claimToken!==claimToken ||
          (prior ? q.version!==prior.version || 'originalId' in q :
            q.originalId!==original.id || q.originalVersion!==original.version || !disk.has(original.id)))) ||
          ((!ordinary || !versioned) && 'expectedVersion' in q) ||
          (ordinary && ('version' in q || 'claimToken' in q || 'originalId' in q))) {
        invalid.push(q);
        return {ok:false,error:'wrong lease or stale version'};
      }
      if (ordinary && versioned && q.expectedVersion!==(prior?.version ?? ''))
        return {ok:false,error:'草稿已变化，请刷新后重试'};
      if (state.refuse) {
        const error=state.refuse;
        if (state.holdRefusal) await state.holdRefusal;
        return {ok:false,...(legacy?{}:{stored:false}),error};
      }
      if (state.unsent) throw Error('connection interrupted');
      const replacedOriginal=full && !prior;
      const id=replacedOriginal?original.id:q.id;
      const result={ok:true,id,version:version(n),replacedOriginal};
      if (!(n===firstLost && state.noStore)) {
        disk.set(id,{id,version:result.version,root,path:q.path,content:q.content,base:q.base,rawBase:q.rawBase});
        receipts.set(q.putId,result);
      }
      if (n!==firstLost) return result;
      if (rejected) throw Error('bridge rejected after publish');
      return state.lostResponse || {ok:false,error:'response body lost'};
    }
    if (q.op==='check_put') {
      if (state.hold) await state.hold;
      if (state.offline) throw Error('check failed');
      if (state.refuse) return {ok:false,stored:false,error:state.refuse};
      if (state.miss) return {ok:false};
      if (state.bad) return state.bad;
      return receipts.get(q.putId) || {ok:false};
    }
    if (q.op==='list' || q.op==='configure') {
      if (state.offline) return {ok:false,error:'list unavailable'};
      if (q.op==='configure') state.disabled=q.disabled;
      const items=[...disk.values()].map(({id,version,path})=>({id,version,path}));
      return {ok:true,claimSupported:true,checkPutSupported:!legacy,...(versioned?{putVersionSupported:true}:{}),
        items,disabled:state.disabled};
    }
    if (q.op==='get') {
      if (state.noGet) throw Error('read failed');
      return {ok:true,...disk.get(q.id),...state.bad};
    }
    if (q.op==='drop') {
      if (!disk.has(q.id) || disk.get(q.id).version!==q.version ||
          q.claimToken!==(ordinary?undefined:claimToken)) {
        invalid.push(q);
        return {ok:false};
      }
      disk.delete(q.id);
      return {ok:true};
    }
    invalid.push(q);
    return {ok:false};
  };
  const rpc=(method,req)=>{
    calls.push({...req});
    return deliver(method,req);
  };
  const recovery=host.ZanRecovery.create({el,root,rpc,tabs:()=>state.tabs,focus(){}});
  await drain();
  if (!ordinary) recovery.adopt(tab,original,{claimToken});
  function edit(content) {
    tab.dirty=true;
    tab.content=content;
    recovery.edited(tab);
  }
  return {recovery,tab,original,edit,state,tick,ops,root,claimToken,el,disk,invalid,version,
    replayOlder:q=>deliver('wb_editor_recovery',q),
    status:()=>el('editorRecovery').textContent};
}

test('ordinary put chains confirmed versions and earlier requests cannot replay over newer edits',async()=>{
  const f=await lostReply({ordinary:true,firstLost:0});
  for (const text of ['one','two','three']) {
    f.edit(text);
    await f.tick();
  }
  const puts=f.ops('put');
  assert.deepEqual(puts.map(q=>q.expectedVersion),['',f.version(1),f.version(2)]);
  assert.deepEqual(puts.map(q=>q.content),['one','two','three']);
  assert.equal(new Set(puts.map(q=>q.id)).size,1);
  assert.equal(new Set(puts.map(q=>q.putId)).size,3);
  // Deliver captured requests again at the mock host, outside the client's send log.
  for (const older of puts.slice(0,2)) assert.equal((await f.replayOlder(older)).ok,false);
  assert.equal(f.disk.get(puts[0].id).version,f.version(3));
  assert.equal(f.disk.get(puts[0].id).content,'three');
  assert.equal(f.ops('check_put').length,0);
  assert.equal(f.status(),'草稿已备份');
  assert.deepEqual(f.invalid,[]);
});

test('a rejected ordinary update leaves the confirmed version for the next edit',async()=>{
  const f=await lostReply({ordinary:true,firstLost:0});
  f.edit('confirmed');
  await f.tick();
  f.state.refuse='单份草稿超过 1 MiB';
  f.edit('rejected');
  await f.tick();
  assert.equal(f.el('editorRecovery').title,f.state.refuse);
  f.state.refuse=false;
  f.edit('small');
  await f.tick();
  const puts=f.ops('put');
  assert.deepEqual(puts.map(q=>q.expectedVersion),['',f.version(1),f.version(1)]);
  assert.deepEqual(puts.map(q=>q.content),['confirmed','rejected','small']);
  assert.notEqual(puts[1].putId,puts[2].putId);
  assert.equal(f.ops('check_put').length,0);
  assert.equal(f.disk.get(puts[0].id).content,'small');
  assert.deepEqual(f.invalid,[]);
});

test('an ordinary version conflict never resends or drops an unconfirmed write',async()=>{
  const f=await lostReply({ordinary:true,firstLost:0});
  f.edit('confirmed');
  await f.tick();
  const first=f.ops('put')[0];
  assert.equal(first.expectedVersion,'');
  const newer={...f.disk.get(first.id),version:f.version(99),content:'newer on disk'};
  f.disk.set(first.id,newer);
  f.edit('stale');
  await f.tick();
  f.edit('latest local input');
  await f.tick();
  const puts=f.ops('put');
  assert.deepEqual(puts.map(q=>q.expectedVersion),['',f.version(1)]);
  assert.equal(f.status(),'草稿异常');
  assert.equal(f.tab.content,'latest local input');
  f.recovery.clear(f.tab);
  await f.tick();
  assert.equal(f.ops('put').length,2);
  assert.equal(f.ops('drop').length,0);
  assert.equal(f.disk.get(first.id),newer);
  const checks=f.ops('check_put');
  assert.ok(checks.length>0 && checks.length<=6);
  for (const q of checks) assert.deepEqual(q,{op:'check_put',expectedRoot:f.root,id:first.id,putId:puts[1].putId});
  assert.deepEqual(f.invalid,[]);
});

test('ordinary lost update waits for the actual version before writing only the latest input',async()=>{
  const f=await lostReply({ordinary:true,firstLost:2});
  f.edit('confirmed');
  await f.tick();
  f.state.offline=true;
  f.edit('stored');
  await f.tick();
  f.edit('superseded');
  await f.tick();
  assert.deepEqual(f.ops('put').map(q=>q.expectedVersion),['',f.version(1)]);
  f.state.offline=false;
  f.edit('latest');
  await f.tick();
  const puts=f.ops('put');
  assert.deepEqual(puts.map(q=>q.content),['confirmed','stored','latest']);
  assert.equal(puts[2].expectedVersion,f.version(2));
  assert.notEqual(puts[1].putId,puts[2].putId);
  assert.equal(f.disk.get(puts[0].id).content,'latest');
  assert.equal(f.status(),'草稿已备份');
  assert.deepEqual(f.invalid,[]);
});

for (const legacy of [false,true]) test(`ordinary put omits expectedVersion without capability (check_put=${!legacy})`,async()=>{
  const f=await lostReply({ordinary:true,legacy,versioned:false,firstLost:0});
  f.edit('first');
  await f.tick();
  f.edit('second');
  await f.tick();
  const puts=f.ops('put');
  assert.equal(puts.length,2);
  for (const q of puts) {
    assert.equal('expectedVersion' in q,false);
    assert.equal('putId' in q,!legacy);
  }
  assert.equal(f.disk.get(puts[0].id).content,'second');
  assert.deepEqual(f.invalid,[]);
});

for (const mode of ['ordinary','claimed','full','later','full-later']) {
  test(`lost ${mode} put and failed lookup resume on the exact durable version`,async()=>{
    const ordinary=mode==='ordinary', full=mode.startsWith('full'), later=mode.endsWith('later');
    const f=await lostReply({ordinary,full,firstLost:later?2:1,rejected:full});
    const {state,edit,tab,tick,ops,original,version,disk,recovery}=f;
    if (later) { edit('before'); await tick(); }
    state.offline=true;
    edit('lost');
    await tick(800);
    const put=ops('put').at(-1);
    assert.match(put.putId,/^[0-9a-f]{32}$/);
    const query={expectedRoot:f.root,op:'check_put',id:put.id,putId:put.putId};
    if (!ordinary) query.claimToken=f.claimToken;
    if (!ordinary && !later) query.originalId=original.id;
    assert.deepEqual(ops('check_put')[0],query);
    edit('intermediate');
    edit('最新输入');
    await tick(60000);
    assert.equal(ops('put').length,later?2:1);
    assert.equal(ops('drop').length,later && !full?1:0);
    assert.notEqual(f.status(),'草稿已备份');
    const reads=ops('check_put').length;
    assert.ok(reads>=2 && reads<=8);
    await tick(60000);
    assert.equal(ops('check_put').length,reads);
    state.offline=false;
    recovery.show();
    await tick();
    const id=full?original.id:put.id;
    const writes=ops('put');
    assert.deepEqual(writes.map(q=>q.content),later?['before','lost','最新输入']:['lost','最新输入']);
    assert.equal(new Set(writes.map(q=>q.putId)).size,writes.length);
    assert.equal(writes.at(-1).id,id);
    assert.equal(writes.at(-1).version,ordinary?undefined:version(later?2:1));
    assert.equal(disk.size,1);
    assert.equal(disk.get(id).content,tab.content);
    assert.equal(f.status(),'草稿已备份');
    assert.equal(ops('drop').length,ordinary||full?0:1);
    for (const check of ops('check_put')) assert.deepEqual(check,query);
    recovery.clear(tab);
    await tick();
    assert.equal(disk.size,0);
    assert.deepEqual(f.invalid,[]);
  });
}

for (const full of [false,true]) test(`explicit ${full?'discard':'save'} while put is unconfirmed`,async()=>{
  const f=await lostReply({full});
  f.state.offline=true;
  f.edit('lost');
  await f.tick(800);
  f.edit('discard this too');
  if (full) { f.recovery.clear(f.tab); f.state.tabs=[]; }
  else { f.tab.dirty=false; f.recovery.edited(f.tab); }
  await f.tick(50);
  assert.equal(f.ops('drop').length,0);
  f.state.offline=false;
  await f.tick();
  assert.equal(f.disk.size,0);
  assert.equal(f.ops('put').length,1);
  assert.deepEqual(f.invalid,[]);
});

for (const firstLost of [1,2]) test(`continued typing after losing write ${firstLost} uses its actual version`,async()=>{
  const f=await lostReply({firstLost});
  if (firstLost===2) { f.edit('first'); await f.tick(); }
  f.state.offline=true;
  f.edit('durable');
  await f.tick(800);
  f.state.offline=false;
  f.edit('latest');
  await f.tick();
  const puts=f.ops('put');
  assert.equal(puts.length,firstLost+1);
  assert.equal(puts.at(-1).version,f.version(firstLost));
  assert.equal(f.disk.get(puts.at(-1).id).content,'latest');
  assert.equal(f.disk.size,1);
  assert.deepEqual(f.invalid,[]);
});

test('a read-only retry confirms an idle copy without rewriting or dropping the replacement',async()=>{
  const f=await lostReply({full:true});
  f.state.offline=true;
  f.edit(f.original.content);
  await f.tick(800);
  f.state.offline=false;
  await f.tick();
  assert.equal(f.status(),'草稿已备份');
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('drop').length,0);
  assert.equal(f.disk.get(f.original.id).version,f.version(1));
});

test('stale and non-matching check results never acknowledge or authorize cleanup',async()=>{
  const f=await lostReply();
  f.state.miss=true;
  f.edit('lost');
  await f.tick();
  f.state.miss=false;
  const id=f.ops('put')[0].id;
  for (const [target,version,replacedOriginal] of [
    ['1'.repeat(32),f.version(1),false],[f.original.id,f.original.version,true],
    [id,'',false],[id,f.version(1),true],[f.original.id,f.version(1),false]
  ]) {
    f.state.bad={ok:true,id:target,version,replacedOriginal};
    f.edit('not yet durable');
    await f.tick();
    assert.equal(f.ops('put').length,1);
    assert.equal(f.ops('drop').length,0);
    assert.notEqual(f.status(),'草稿已备份');
  }
  f.state.bad=null;
  f.edit('latest');
  await f.tick();
  assert.equal(f.ops('put').at(-1).version,f.version(1));
  assert.deepEqual(f.invalid,[]);
});

test('workspace disposal invalidates a pending check and its retry',async()=>{
  const f=await lostReply();
  let finish;
  f.state.hold=new Promise(resolve=>{finish=resolve;});
  f.edit('lost');
  await f.tick(800);
  assert.equal(f.ops('check_put').length,1);
  f.edit('new');
  f.recovery.dispose();
  finish();
  await f.tick();
  assert.equal(f.ops('drop').length,0);
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('check_put').length,1);
});

test('legacy recovery rechecks list and get after both fail, without sending new fields',async()=>{
  const f=await lostReply({legacy:true});
  f.state.offline=true;
  f.edit('lost');
  await f.tick(800);
  f.state.offline=false;
  f.state.noGet=true;
  await f.tick();
  assert.ok(f.ops('get').length);
  assert.equal(f.ops('drop').length,0);
  f.state.noGet=false;
  f.edit('next');
  await f.tick();
  assert.equal(f.ops('put').at(-1).version,f.version(1));
  assert.equal(f.ops('put').some(q=>'putId' in q),false);
  assert.equal(f.ops('check_put').length,0);
  assert.deepEqual(f.invalid,[]);
});

for (const legacy of [false,true]) {
  for (const reason of ['单份草稿超过 1 MiB','当前工程已关闭草稿保护','当前工程已有 32 份草稿，请先处理旧草稿']) {
    test(`${legacy?'legacy':'checked'} refusal preserves "${reason}" and accepts a smaller edit`,async()=>{
      const f=await lostReply({legacy});
      f.state.refuse=reason;
      f.edit('测'.repeat(350000)); // Below the character limit but above 1 MiB as UTF-8.
      await f.tick();
      assert.equal(f.el('editorRecovery').title,reason);
      assert.equal(f.status(),'草稿异常');
      assert.equal(f.ops('put').length,1);
      assert.equal(f.ops('check_put').length,0);
      assert.equal(f.ops('drop').length,0);
      f.state.refuse=false;
      f.edit('smaller');
      await f.tick();
      const put=f.ops('put')[1];
      assert.equal(put.originalId,f.original.id);
      assert.equal(f.disk.get(put.id).content,'smaller');
      assert.equal(f.status(),'草稿已备份');
      assert.equal(f.disk.size,1);
      assert.deepEqual(f.invalid,[]);
    });
  }
}

for (const later of [false,true]) test(`discard after explicit non-storage clears only the ${later?'confirmed':'original'} version`,async()=>{
  const f=await lostReply({firstLost:0});
  if (later) { f.edit('confirmed'); await f.tick(); }
  f.state.refuse='未写入测试错误';
  f.edit('rejected');
  await f.tick();
  assert.equal(f.el('editorRecovery').title,f.state.refuse);
  f.recovery.clear(f.tab);
  await f.tick();
  assert.equal(f.ops('check_put').length,0);
  assert.equal(f.ops('drop').at(-1).version,f.version(later?1:0));
  assert.equal(f.disk.size,0);
  assert.deepEqual(f.invalid,[]);
});

test('clearance verification is bounded after repeated outages and never deletes unknown versions',async()=>{
  const f=await lostReply({ordinary:true});
  f.state.unsent=true;
  f.state.miss=true;
  for (let i=0;i<40;i++) {
    f.edit('not acknowledged '+i);
    await f.tick(800);
    f.recovery.clear(f.tab);
    await f.tick();
  }
  const count=f.ops('check_put').length;
  await f.tick(600000);
  assert.equal(f.ops('check_put').length,count);
  f.recovery.show();
  await f.tick();
  const delta=f.ops('check_put').length-count;
  assert.ok(delta>0 && delta<=32,`retained ${delta} unknown tickets`);
  assert.equal(f.ops('drop').length,0);
  assert.notEqual(f.status(),'草稿已备份');
});

test('disable pauses verification, re-enable uses the latest edit and the confirmed lease',async()=>{
  const f=await lostReply();
  f.state.miss=true;
  f.edit('unconfirmed');
  await f.tick(800);
  const enabled=f.el('recoveryEnabled');
  enabled.checked=false;
  enabled.onchange();
  await f.tick();
  f.edit('while disabled');
  await f.tick();
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('check_put').length,1);
  assert.equal(f.ops('drop').length,0);
  f.state.miss=false;
  enabled.checked=true;
  enabled.onchange();
  await f.tick();
  assert.deepEqual(f.ops('put').map(q=>q.content),['unconfirmed','while disabled']);
  assert.equal(f.ops('put')[1].version,f.version(1));
  assert.equal(f.disk.size,1);
  assert.deepEqual(f.invalid,[]);
});

test('typing while a receipt is held coalesces to exactly one new write',async()=>{
  const f=await lostReply();
  let finish;
  f.state.hold=new Promise(resolve=>{finish=resolve;});
  f.edit('published');
  await f.tick(800);
  f.edit('waiting');
  await f.tick(800);
  f.edit('last edit');
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('drop').length,0);
  finish();
  await f.tick();
  assert.deepEqual(f.ops('put').map(q=>q.content),['published','last edit']);
  assert.equal(f.ops('put')[1].version,f.version(1));
  assert.equal(f.status(),'草稿已备份');
  assert.deepEqual(f.invalid,[]);
});

test('a late check after clear cannot drop a new copy on the same tab',async()=>{
  const f=await lostReply({ordinary:true});
  let finish;
  f.state.hold=new Promise(resolve=>{finish=resolve;});
  f.edit('old');
  await f.tick(800);
  f.recovery.clear(f.tab);
  f.edit('new');
  await f.tick(800);
  finish();
  await f.tick();
  const [old,next]=f.ops('put');
  assert.notEqual(old.id,next.id);
  assert.deepEqual(f.ops('drop').map(q=>[q.id,q.version]),[[old.id,f.version(1)]]);
  assert.deepEqual([...f.disk.keys()],[next.id]);
  assert.equal(f.disk.get(next.id).content,'new');
  assert.deepEqual(f.invalid,[]);
});

test('a stale later version stays pending through discard and can be verified at workspace preflight',async()=>{
  const f=await lostReply({firstLost:2});
  f.edit('before');
  await f.tick();
  const id=f.ops('put')[0].id;
  f.state.bad={ok:true,id,version:f.version(1),replacedOriginal:false};
  f.edit('lost');
  await f.tick();
  assert.equal(f.status(),'草稿异常');
  f.recovery.clear(f.tab);
  await f.tick();
  f.state.confirm=false;
  assert.equal(await f.recovery.settle(),false);
  assert.deepEqual(f.ops('drop').map(q=>q.id),[f.original.id]);
  assert.equal(f.disk.get(id).content,'lost');
  f.state.bad=null;
  assert.equal(await f.recovery.settle(),true);
  await f.tick();
  assert.equal(f.disk.size,0);
  assert.equal(f.ops('put').length,2);
  assert.deepEqual(f.invalid,[]);
});

test('new host never infers a refusal from transport text or an unconfirmed busy hint',async()=>{
  const f=await lostReply();
  f.state.miss=true;
  f.state.lostResponse={ok:false,retry:true,error:'单份草稿超过 1 MiB'};
  f.edit('actually stored');
  await f.tick();
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('drop').length,0);
  assert.equal(f.status(),'草稿异常');
  f.state.miss=false;
  f.edit('changed');
  await f.tick();
  assert.equal(f.ops('put')[1].version,f.version(1));
  assert.deepEqual(f.invalid,[]);
});

test('stored:false from check_put without new input keeps the error until a smaller edit',async()=>{
  const f=await lostReply();
  f.state.noStore=true;
  f.state.miss=true;
  f.edit('first uncertain');
  await f.tick(800);
  assert.equal(f.ops('check_put').length,1);
  f.state.miss=false;
  f.state.refuse='当前工程已有 32 份草稿，请先处理旧草稿';
  await f.tick();
  assert.equal(f.ops('put').length,1);
  assert.equal(f.ops('check_put').length,2);
  assert.equal(f.status(),'草稿异常');
  f.state.refuse=false;
  f.edit('smaller');
  await f.tick();
  assert.equal(f.ops('put').length,2);
  assert.equal(f.disk.get(f.ops('put')[1].id).content,'smaller');
  assert.equal(f.status(),'草稿已备份');
  assert.deepEqual(f.invalid,[]);
});

async function holdOversize(f) {
  const refusal=Promise.withResolvers();
  f.state.refuse='单份草稿超过 1 MiB';
  f.state.holdRefusal=refusal.promise;
  f.edit('测'.repeat(350000));
  await f.tick(800);
  assert.ok(Buffer.byteLength(f.ops('put').at(-1).content)>1048576);
  f.state.refuse=false;
  return refusal.resolve;
}

for (const mode of ['claimed','ordinary','full-later','legacy']) {
  test(`late refusal preserves only the latest smaller edit (${mode})`,async()=>{
    const later=mode==='full-later', legacy=mode==='legacy';
    const f=await lostReply({ordinary:mode==='ordinary',full:later,legacy,firstLost:0});
    if (later) { f.edit('confirmed'); await f.tick(); }
    const finish=await holdOversize(f);
    const count=later?2:1;
    f.edit('intermediate');
    await f.tick(later || legacy ? 800 : 0); // Queued behind put, or still debouncing.
    f.edit('latest');
    assert.equal(f.ops('put').length,count);
    finish();
    await f.tick();
    const puts=f.ops('put');
    assert.equal(puts.length,count+1);
    const next=puts.at(-1);
    assert.equal(next.content,'latest');
    if (!legacy) assert.notEqual(next.putId,puts.at(-2).putId);
    if (later) assert.equal(next.version,f.version(1));
    assert.equal(f.ops('check_put').length,0);
    assert.equal(f.disk.size,1);
    assert.equal(f.disk.get(next.id).content,'latest');
    assert.equal(f.status(),'草稿已备份');
    assert.deepEqual(f.invalid,[]);
  });
}

for (const held of [true,false]) {
  test(`late refusal from check_put preserves input ${held?'during lookup':'triggering lookup'}`,async()=>{
    const f=await lostReply();
    const check=Promise.withResolvers();
    f.state.noStore=true;
    f.state.miss=true;
    if (held) f.state.hold=check.promise;
    f.edit('uncertain');
    await f.tick();
    assert.equal(f.ops('check_put').length,held?1:4);
    f.state.miss=false;
    f.state.bad={ok:false,stored:false,error:'单份草稿超过 1 MiB'};
    f.edit('latest');
    await f.tick(800);
    check.resolve();
    await f.tick();
    assert.equal(f.ops('check_put').length,held?1:5);
    assert.deepEqual(f.ops('put').map(q=>q.content),['uncertain','latest']);
    assert.equal(f.disk.get(f.ops('put')[1].id).content,'latest');
    assert.equal(f.status(),'草稿已备份');
    assert.deepEqual(f.invalid,[]);
  });
}

for (const save of [true,false]) for (const before of [true,false]) {
  test(`${save?'save':'discard'} ${before?'before':'after'} late refusal cancels the smaller edit`,async()=>{
    const f=await lostReply({firstLost:0});
    if (save) { f.edit('confirmed'); await f.tick(); }
    const [prior]=f.disk.values();
    const finish=await holdOversize(f);
    f.edit('smaller');
    if (before) await f.tick(800);
    else {
      finish();
      await f.tick(0);
      assert.equal(f.el('editorRecovery').title,'单份草稿超过 1 MiB');
    }
    if (save) { f.tab.dirty=false; f.recovery.edited(f.tab); }
    else { f.recovery.clear(f.tab); f.state.tabs=[]; }
    if (before) finish();
    await f.tick();
    assert.equal(f.ops('put').length,save?2:1);
    assert.equal(f.ops('check_put').length,0);
    assert.equal(f.ops('drop').length,save?2:1);
    const last=f.ops('drop').at(-1);
    assert.deepEqual([last.id,last.version],[prior.id,prior.version]);
    assert.equal(f.disk.size,0);
    assert.deepEqual(f.invalid,[]);
  });
}
