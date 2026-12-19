// One latest copy per edited Zan buffer. Never reopen drafts as workspace files
// until the user has selected one and the editor has checked the live buffer.
(function(global){
  // Older hosts had no stored flag. Only these pre-publication refusals
  // distinguish a business error from a lost response on that protocol.
  const legacyRefusals=new Set(['单份草稿超过 1 MiB','当前工程已关闭草稿保护',
    '当前工程已有 32 份草稿，请先处理旧草稿','无法校验本地草稿']);
  function create({el,root,rpc,tabs,restore,focus}) {
    const button=el('editorRecovery'), dialog=el('recoveryDialog'), list=el('recoveryList');
    const enabled=el('recoveryEnabled'), preview=el('recoveryPreview'), notice=el('recoveryNotice');
    const apply=el('recoveryRestore'), remove=el('recoveryDelete');
    const copies=new Map(), old=new Map(), clearing=new Set();
    let live=true, ready=false, disabled=false, claimSupported=false, checkPutSupported=false,
      putVersionSupported=false, warning='', serial=Promise.resolve(), selection=0, delayed;
    async function invoke(op,args={}) {
      try { return await rpc('wb_editor_recovery',{expectedRoot:root,op,...args}); }
      catch (e) { return {ok:false,error:e?.message || '本地草稿服务未响应'}; }
    }
    function token() {
      const bytes=new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return [...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    }
    const enqueue=fn=>serial=serial.then(async()=>{
      if (!live) return;
      try { await fn(); }
      catch { warning='未能更新本地草稿，请检查磁盘空间'; }
      if (live) render();
    });
    function render(){
      const records=[...copies.values(),...clearing];
      const problem=warning || (delayed && '本地草稿仍在处理，可能残留副本') || records.find(c=>c.error)?.error;
      const pending=clearing.size || records.some(c=>c.timer || c.pending || c.writing || c.unknown);
      button.hidden=!problem && !old.size && !records.length;
      button.textContent=problem?'草稿异常':old.size?`恢复草稿 ${old.size}`:disabled?'草稿已停用':pending?'草稿待备份':'草稿已备份';
      button.title=problem || '本地代码草稿 · 仅保留未保存的 .zan 文件';
      button.classList.toggle('attention',!!problem || !!old.size);
    }
    async function drop(item){
      if (!live || !item?.version) return;
      const args={id:item.id,version:item.version};
      if (item.claimToken) args.claimToken=item.claimToken;
      else if (item.claimNonce) args.claimNonce=item.claimNonce;
      const result=await invoke('drop',args);
      if (!result?.ok) warning=result?.error || '未能清理本地草稿，请重新检查';
      return !!result?.ok;
    }
    async function release(item) {
      if (!live || !item?.claimToken || !item.version) return true;
      const result=await invoke('release',{
        id:item.id,version:item.version,claimToken:item.claimToken
      });
      if (!result?.ok) warning=result?.error || '未能释放本地草稿占用，请重新检查';
      return !!result?.ok;
    }
    async function claim(item,nonce,valid) {
      if (!claimSupported) return null;
      if (!valid()) throw Error('草稿选择已变化，请关闭后重新检查');
      if (!/^[a-f\d]{32}$/i.test(nonce || ''))
        throw Error('草稿预览已失效，请关闭后重新检查');
      const lease={id:item.id,version:item.version,claimNonce:nonce,claimToken:token()};
      const result=await invoke('claim',lease);
      if (!result?.ok || result.id!==lease.id || result.version!==lease.version ||
          result.claimToken!==lease.claimToken || !valid()) {
        try { await release(lease); } catch {}
        throw Error(result?.error || '草稿正在被其他窗口处理，请关闭后重新检查');
      }
      return lease;
    }
    function clear(tab){
      const copy=copies.get(tab);
      if (!copy) return;
      clearTimeout(copy.timer);
      clearTimeout(copy.checkTimer);
      copies.delete(tab);
      // Keep the ticket, not the closed tab. A late write can have replaced
      // the original in place, so neither known version is safe to drop yet.
      enqueue(async()=>{
        if (copy.unknown && clearing.size>=32) {
          // The store holds at most 32 drafts. A transport outage can leave
          // more unconfirmed requests than actual files. Never guess an id.
          const oldest=clearing.values().next().value;
          clearTimeout(oldest.checkTimer);
          clearing.delete(oldest);
          warning='待核实的草稿过多，可能残留副本。请打开草稿列表检查';
        }
        clearing.add(copy);
        await finishClear(copy);
      });
      render();
    }
    async function finishClear(copy) {
      if (!clearing.has(copy)) return;
      if (copy.unknown && !await reconcile(null,copy)) return;
      for (const item of [copy.version && copy,copy.original,copy.retire]) {
        if (item && !await drop(item)) await release(item);
      }
      clearing.delete(copy);
    }
    function cancelAdopt(tab) {
      const copy=copies.get(tab);
      if (!copy) return;
      clearTimeout(copy.timer);
      clearTimeout(copy.checkTimer);
      copies.delete(tab);
      enqueue(async()=>{await release(copy.original || copy);});
      render();
    }
    async function settle(){
      // Never hold a read-only editor or the exit dialog indefinitely if the
      // local service stops replying. Keep confirmed source saves intact.
      let timer;
      try {
        const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),3000);});
        const pending=clearing.size ? enqueue(async()=>{
          for (const copy of clearing) await finishClear(copy);
        }) : serial;
        const complete=await Promise.race([pending.then(()=>true),timeout]);
        if (!live) return false;
        if (!complete) {
          delayed=pending;
          pending.then(()=>{
            if (live && delayed===pending) {delayed=null;render();}
          });
          render();
          return !!global.confirm?.('本地草稿处理超时，可能留下未清理的副本。仍要继续吗？');
        }
        return !clearing.size || !!global.confirm?.('本地草稿写入结果未能核实，可能留下副本。仍要继续吗？');
      } finally { clearTimeout(timer); }
    }
    function active(tab,copy) {
      return live && !disabled && copies.get(tab)===copy && tabs().includes(tab);
    }
    function edited(tab) {
      if (!live || !ready) return;
      if (!tab.dirty && !tab.saving) return clear(tab);
      if (!/\.zan$/i.test(tab.path)) return;
      let copy=copies.get(tab);
      if (disabled) {
        if (copy?.unknown) copy.needsWrite=true;
        return;
      }
      if (!copy) {
        copy={id:token()};
        copies.set(tab,copy);
      }
      copy.needsWrite=true;
      if (copy.pending) return;
      const refreshStatus=!copy.timer;
      copy.since ??= performance.now();
      schedule(tab,copy,Math.min(800,Math.max(0,3000-(performance.now()-copy.since))));
      if (refreshStatus) render();
    }
    function schedule(tab,copy,delay) {
      clearTimeout(copy.timer);
      copy.timer=setTimeout(()=>{
        copy.timer=0;
        copy.pending=true;
        enqueue(async()=>{
          copy.pending=false;
          copy.since=null;
          if (!active(tab,copy)) return;
          copy.writing=true;
          try {
            if (copy.unknown && !await reconcile(tab,copy)) return;
            if (!active(tab,copy) || !copy.needsWrite || copy.timer || copy.pending) return;
            // Consume only this edit. A later edit can arrive before the reply.
            copy.needsWrite=false;
            await write(tab,copy);
          } finally {
            copy.writing=false;
          }
        });
      },delay);
    }
    async function write(tab,copy) {
      const {path,content}=tab, base=tab.recoveryBase || tab.digest;
      const rawBase=tab.recoveryBase ? tab.recoveryRawBase : tab.rawDigest;
      if (!base || content.length>1048576) {
        copy.error=base?'单份草稿超过 1 MiB':'缺少源文件摘要，未备份';
        return;
      }
      const request={id:copy.id,path,base,rawBase,content};
      if (checkPutSupported) request.putId=token();
      if (copy.claimToken) {
        request.claimToken=copy.claimToken;
        if (copy.version) request.version=copy.version;
        if (copy.original) {
          request.originalId=copy.original.id;
          request.originalVersion=copy.original.version;
        }
      } else if (putVersionSupported) request.expectedVersion=copy.version ?? '';
      const res=await invoke('put',request);
      if (!live) return;
      // Only a directory-busy response explicitly precedes execution. Never
      // resubmit a request after a timeout, a rejection or an invalid reply.
      if (res?.ok===false && res.retry===true && (!request.putId || res.stored===false)) {
        copy.retries=(copy.retries || 0)+1;
        if (copy.retries<=3 && active(tab,copy)) {
          copy.needsWrite=true;
          if (!copy.pending && !copy.timer) schedule(tab,copy,250*copy.retries);
        } else copy.error=res.error || '草稿目录正在更新，请稍后重试';
        return;
      }
      copy.retries=0;
      if (res?.ok===false && (res.stored===false ||
          (!request.putId && res.stored===undefined && legacyRefusals.has(res.error)))) {
        return refused(copy,res);
      }
      if (validReceipt(copy,res,!!request.putId)) return accept(copy,res);
      copy.error=res?.error || '未能核实本地草稿，请手动保存';
      if (request.putId) {
        const query={id:request.id,putId:request.putId};
        if (request.claimToken) query.claimToken=request.claimToken;
        if (request.originalId) query.originalId=request.originalId;
        copy.unknown={query};
      } else {
        // Hosts without check_put require a content comparison. Retain only
        // the digest even when a read fails for the rest of this session.
        copy.unknown={path,base,rawBase};
        copy.unknown.digest=await legacyDigest(content);
      }
      if (active(tab,copy)) await reconcile(tab,copy);
    }
    function refused(copy,res) {
      copy.unknown=null;
      clearTimeout(copy.checkTimer);
      copy.checkTimer=0;
      copy.error=res.error || '未能写入本地草稿，请手动保存';
    }
    function validReceipt(copy,res,checked) {
      if (res?.ok!==true || typeof res.version!=='string' || !/^[a-f\d]{64}$/.test(res.version)) return false;
      if (!checked && !copy.claimToken && res.id===undefined) return res.replacedOriginal===undefined;
      if (res.id===copy.id) return res.replacedOriginal===false ||
        (!checked && !copy.claimToken && res.replacedOriginal===undefined);
      return !!copy.claimToken && !!copy.original && res.id===copy.original.id &&
        res.replacedOriginal===true && res.version!==copy.original.version;
    }
    async function accept(copy,res) {
      copy.id=res.id ?? copy.id;
      copy.version=res.version;
      copy.error='';
      if (copy.original) {
        const original=copy.original;
        copy.original=null;
        if (copy.id!==original.id) {
          copy.retire=original;
          if (await drop(original)) copy.retire=null;
        }
      }
    }
    async function legacyDigest(content) {
      const bytes=new TextEncoder().encode(JSON.stringify(content));
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      return new Uint8Array(digest).join(',');
    }
    async function legacyReceipt(copy,attempt) {
      const list=await invoke('list');
      if (!live || list?.ok!==true || !Array.isArray(list.items)) return;
      for (const row of list.items) {
        if (!row || row.path!==attempt.path || !/^[a-f\d]{64}$/.test(row.version)) continue;
        const replaced=!!copy.claimToken && !!copy.original && row.id===copy.original.id;
        if (replaced ? row.version===copy.original.version : row.id!==copy.id || row.version===copy.version) continue;
        const doc=await invoke('get',{id:row.id,version:row.version});
        if (!live) return;
        if (doc?.ok===true && doc.id===row.id && doc.version===row.version && doc.root===root &&
            doc.path===attempt.path && doc.base===attempt.base && doc.rawBase===attempt.rawBase &&
            typeof doc.content==='string' && await legacyDigest(doc.content)===attempt.digest) {
          return {ok:true,id:row.id,version:row.version,replacedOriginal:replaced};
        }
      }
    }
    // Only the serial queue consumes a ticket. Edits during the lookup mark
    // needsWrite, so the next put reads the latest buffer and confirmed version.
    async function reconcile(tab,copy) {
      const attempt=copy.unknown;
      clearTimeout(copy.checkTimer);
      const res=attempt.query ? await invoke('check_put',attempt.query) : await legacyReceipt(copy,attempt);
      if (!live || (tab ? !active(tab,copy) : !clearing.has(copy))) return false;
      if (res?.ok===false && res.stored===false) {
        refused(copy,res);
        return true;
      }
      if (validReceipt(copy,res,!!attempt.query) && res.version!==copy.version) {
        copy.unknown=null;
        await accept(copy,res);
        return true;
      }
      copy.error='本地草稿写入结果未确认，点击重新核实或手动保存';
      const delay=[250,750,1500][attempt.checks || 0];
      if (delay!==undefined) {
        attempt.checks=(attempt.checks || 0)+1;
        copy.checkTimer=setTimeout(()=>enqueue(async()=>{
          if (copy.unknown!==attempt) return;
          if (!tab) return finishClear(copy);
          if (active(tab,copy)) await resume(tab,copy);
        }),delay);
      }
      return false;
    }
    async function resume(tab,copy) {
      if (!await reconcile(tab,copy)) return;
      if (active(tab,copy) && copy.needsWrite && !copy.timer && !copy.pending) schedule(tab,copy,0);
    }
    function adopt(tab,item,lease=null){
      old.delete(item.id);
      copies.set(tab,{
        id:crypto.randomUUID().replaceAll('-',''),
        original:{id:item.id,version:item.version,...(lease?.claimToken?
          {claimToken:lease.claimToken}: {})},
        ...(lease?.claimToken?{claimToken:lease.claimToken}: {})
      });
      render();
    }
    async function select(){
      const ticket=++selection, item=old.get(list.value);
      const valid=()=>live && ticket===selection && dialog.open && old.get(list.value)===item;
      preview.value='';
      apply.disabled=remove.disabled=true;
      apply.hidden=remove.hidden=list.hidden=preview.hidden=!item;
      notice.textContent=warning || [...copies.values(),...clearing].find(c=>c.error)?.error ||
        (item?'正在读取…':'没有待恢复的草稿。当前编辑中的副本会在保存或放弃后清理。');
      if (!item) return;
      const doc=await invoke('get',{id:item.id,version:item.version});
      if (!valid()) return;
      if (!doc?.ok || doc.version!==item.version || doc.root!==root || doc.path!==item.path ||
          doc.id!==item.id || typeof doc.content!=='string' || !/^[a-f\d]{64}$/i.test(doc.base) ||
          (doc.rawBase!==undefined && (typeof doc.rawBase!=='string' || !/^[a-f\d]{64}$/i.test(doc.rawBase))) ||
          (claimSupported && !/^[a-f\d]{32}$/i.test(doc.claimNonce || ''))) {
        notice.textContent=doc?.error || '草稿无法读取，请关闭后重新检查';
        return;
      }
      item.claimNonce=doc.claimNonce;
      preview.value=doc.content;
      notice.textContent=warning || '请先核对预览。恢复不会直接写入磁盘。';
      apply.disabled=remove.disabled=false;
      apply.onclick=async()=>{
        if (!valid()) return;
        apply.disabled=remove.disabled=true;
        try {
          const latest=await invoke('get',{id:item.id,version:item.version});
          if (!valid()) return;
          if (!latest?.ok || latest.version!==item.version) throw Error('草稿已变化，请关闭后重新检查');
          if (claimSupported && (!latest.claimNonce ||
              !/^[a-f\d]{32}$/i.test(latest.claimNonce)))
            throw Error('草稿预览已失效，请关闭后重新检查');
          item.claimNonce=latest.claimNonce;
          const claimRestore=claimSupported ? ()=>claim(item,latest.claimNonce,valid) : undefined;
          await restore(doc,valid,claimRestore);
          if (live) {dialog.close();focus();}
        } catch (e) {
          if (valid()) {notice.textContent=e.message;apply.disabled=remove.disabled=false;}
        }
      };
      remove.onclick=async()=>{
        if (!valid() || !global.confirm(`确定永久删除 ${item.path} 的这份恢复副本？磁盘上的源文件不会改变。`)) return;
        apply.disabled=remove.disabled=true;
        const args={id:item.id,version:item.version};
        if (item.claimNonce) args.claimNonce=item.claimNonce;
        const result=await invoke('drop',args);
        if (!live) return;
        if (result?.ok) {
          old.delete(item.id);
          render();
          if (dialog.open && ticket===selection) populate();
        } else if (valid()) notice.textContent=result?.error || '删除失败，请重新检查';
      };
    }
    function populate(){
      enabled.checked=!disabled;
      enabled.disabled=!ready;
      const rows=[...old.values()].sort((a,b)=>Number(b.time)-Number(a.time));
      list.replaceChildren(...rows.map(item=>new Option(`${item.path} · ${new Date(Number(item.time)).toLocaleString()}`,item.id)));
      select();
    }
    function refresh(op='list',args={}){
      return enqueue(async()=>{
        const res=await invoke(op,args);
        if (!live) return;
        if (!res?.ok || !Array.isArray(res.items)) {
          warning=res?.error || '读取本地草稿失败，点击重试';
        } else {
          warning=res.damaged?`${res.damaged} 份副本校验失败，已保留原件`:'';
          const owned=new Set([...copies.values(),...clearing].flatMap(c=>[c.id,c.original?.id,c.retire?.id]));
          old.clear();
          for (const item of res.items) if (!owned.has(item.id)) old.set(item.id,item);
          const restart=!ready || disabled;
          ready=true;
          disabled=!!res.disabled;
          claimSupported=!!res.claimSupported;
          checkPutSupported=res.checkPutSupported===true;
          putVersionSupported=res.putVersionSupported===true;
          if (!disabled) for (const tab of tabs()) {
            const copy=copies.get(tab);
            if (copy?.unknown) await resume(tab,copy);
            else if (restart && tab.dirty) edited(tab);
            if (!live) return;
          }
          if (disabled) for (const copy of copies.values()) {
            clearTimeout(copy.timer);clearTimeout(copy.checkTimer);copy.timer=0;
            if (!copy.unknown) copy.error='';
          }
          for (const copy of clearing) await finishClear(copy);
        }
        if (live && dialog.open) populate();
      });
    }
    function show(){
      if (!live || dialog.open) return;
      dialog.showModal();
      ++selection;
      list.hidden=preview.hidden=remove.hidden=apply.hidden=enabled.disabled=true;
      notice.textContent='正在读取…';
      refresh();
    }
    button.onclick=show;
    list.onchange=select;
    enabled.onchange=()=>{
      enabled.disabled=true;
      refresh('configure',{disabled:!enabled.checked});
    };
    el('recoveryClose').onclick=()=>dialog.close();
    dialog.onclose=()=>{
      if (dialog.open) return;
      ++selection;
      preview.value='';
      apply.onclick=remove.onclick=null;
      // Ctrl+Q can open this dialog before the first file makes Monaco focusable.
      // Keep native focus restoration whenever it found a target.
      if (live && document.activeElement===document.body && !document.querySelector('dialog[open]')) focus();
    };
    refresh();
    return {show,edited,clear,cancelAdopt,adopt,claim,release,settle,
      dispose(){
        live=false;
        for (const copy of [...copies.values(),...clearing]) {
          clearTimeout(copy.timer);
          clearTimeout(copy.checkTimer);
        }
        copies.clear();old.clear();clearing.clear();
        dialog.close();button.hidden=true;button.onclick=null;
      }
    };
  }
  global.ZanRecovery={create};
})(window);
