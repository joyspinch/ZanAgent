// One latest copy per edited Zan buffer. Never reopen drafts as workspace files
// until the user has selected one and the editor has checked the live buffer.
(function(global){
  function create({el,root,rpc,tabs,restore,focus}) {
    const button=el('editorRecovery'), dialog=el('recoveryDialog'), list=el('recoveryList');
    const enabled=el('recoveryEnabled'), preview=el('recoveryPreview'), notice=el('recoveryNotice');
    const apply=el('recoveryRestore'), remove=el('recoveryDelete');
    const copies=new Map(), old=new Map();
    let live=true, ready=false, disabled=false, warning='', serial=Promise.resolve(), selection=0, delayed;
    const invoke=(op,args={})=>rpc('wb_editor_recovery',{expectedRoot:root,op,...args});
    const enqueue=fn=>serial=serial.then(async()=>{
      if (!live) return;
      try { await fn(); }
      catch { warning='未能更新本地草稿，请检查磁盘空间'; }
      if (live) render();
    });
    function render(){
      const records=[...copies.values()];
      const problem=warning || (delayed && '本地草稿仍在处理，可能残留副本') || records.find(c=>c.error)?.error;
      const pending=records.some(c=>c.timer || c.pending || c.writing);
      button.hidden=!problem && !old.size && !records.length;
      button.textContent=problem?'草稿异常':old.size?`恢复草稿 ${old.size}`:disabled?'草稿已停用':pending?'草稿待备份':'草稿已备份';
      button.title=problem || '本地代码草稿 · 仅保留未保存的 .zan 文件';
      button.classList.toggle('attention',!!problem || !!old.size);
    }
    async function drop(item){
      if (!item?.version) return;
      const result=await invoke('drop',{id:item.id,version:item.version});
      if (!result?.ok) warning=result?.error || '未能清理本地草稿，请重新检查';
    }
    function clear(tab){
      const copy=copies.get(tab);
      if (!copy) return;
      clearTimeout(copy.timer);
      copies.delete(tab);
      // A write already sent can finish after Save or Discard. Retire its exact
      // version only after that request settles.
      enqueue(async()=>{await drop(copy);await drop(copy.original);});
      render();
    }
    async function settle(){
      // Never hold a read-only editor or the exit dialog indefinitely if the
      // local service stops replying. Keep confirmed source saves intact.
      let timer;
      try {
        const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),3000);});
        const pending=serial;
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
        return true;
      } finally { clearTimeout(timer); }
    }
    function edited(tab) {
      if (!live || !ready) return;
      if (!tab.dirty && !tab.saving) return clear(tab);
      if (disabled || !/\.zan$/i.test(tab.path)) return;
      let copy=copies.get(tab);
      if (!copy) {
        copy={id:crypto.randomUUID().replaceAll('-','')};
        copies.set(tab,copy);
      }
      if (copy.pending) return;
      const refreshStatus=!copy.timer;
      clearTimeout(copy.timer);
      copy.since ??= performance.now();
      copy.timer=setTimeout(()=>{
        copy.timer=0;
        copy.pending=true;
        enqueue(async()=>{
          copy.pending=false;
          copy.since=null;
          if (copies.get(tab)!==copy || disabled || !tabs().includes(tab)) return;
          const {path,content}=tab, base=tab.recoveryBase || tab.digest;
          if (!base || content.length>1048576) {
            copy.error=base?'单份草稿超过 1 MiB':'缺少源文件摘要，未备份';
            return;
          }
          copy.writing=true;
          try {
            const res=await invoke('put',{id:copy.id,path,base,content});
            if (!res?.ok || !res.version) {
              copy.error=res?.error || '未能写入本地草稿，请手动保存';
              // Only this tab writes this random id. A lost reply can still
              // leave a newer copy that Save or Discard must retire.
              const found=(await invoke('list'))?.items?.find(item=>item.id===copy.id);
              if (found) copy.version=found.version;
              return;
            }
            copy.version=res.version;
            copy.error='';
            if (copy.original) { await drop(copy.original); copy.original=null; }
          } finally {
            copy.writing=false;
          }
        });
      },Math.min(800,Math.max(0,3000-(performance.now()-copy.since))));
      if (refreshStatus) render();
    }
    function adopt(tab,item){
      old.delete(item.id);
      copies.set(tab,{id:crypto.randomUUID().replaceAll('-',''),original:{id:item.id,version:item.version}});
      render();
    }
    async function select(){
      const ticket=++selection, item=old.get(list.value);
      const valid=()=>live && ticket===selection && dialog.open && old.get(list.value)===item;
      preview.value='';
      apply.disabled=remove.disabled=true;
      apply.hidden=remove.hidden=list.hidden=preview.hidden=!item;
      notice.textContent=warning || [...copies.values()].find(c=>c.error)?.error ||
        (item?'正在读取…':'没有待恢复的草稿。当前编辑中的副本会在保存或放弃后清理。');
      if (!item) return;
      const doc=await invoke('get',{id:item.id,version:item.version});
      if (!valid()) return;
      if (!doc?.ok || doc.version!==item.version || doc.root!==root || doc.path!==item.path ||
          doc.id!==item.id || typeof doc.content!=='string' || !/^[a-f\d]{64}$/i.test(doc.base)) {
        notice.textContent=doc?.error || '草稿无法读取，请关闭后重新检查';
        return;
      }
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
          await restore(doc,valid);
          if (live) {dialog.close();focus();}
        } catch (e) {
          if (valid()) {notice.textContent=e.message;apply.disabled=remove.disabled=false;}
        }
      };
      remove.onclick=async()=>{
        if (!valid() || !global.confirm(`确定永久删除 ${item.path} 的这份恢复副本？磁盘上的源文件不会改变。`)) return;
        apply.disabled=remove.disabled=true;
        const result=await invoke('drop',{id:item.id,version:item.version});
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
          const owned=new Set([...copies.values()].flatMap(c=>[c.id,c.original?.id]));
          old.clear();
          for (const item of res.items) if (!owned.has(item.id)) old.set(item.id,item);
          const restart=!ready || disabled;
          ready=true;
          disabled=!!res.disabled;
          if (!disabled && restart) for (const tab of tabs()) if (tab.dirty) edited(tab);
          if (disabled) for (const copy of copies.values()) {
            clearTimeout(copy.timer);copy.timer=0;copy.error='';
          }
        }
        if (dialog.open) populate();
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
    dialog.onclose=()=>{if(!dialog.open){++selection;preview.value='';apply.onclick=remove.onclick=null;}};
    refresh();
    return {show,edited,clear,adopt,settle,
      dispose(){
        live=false;
        for (const copy of copies.values()) clearTimeout(copy.timer);
        copies.clear();old.clear();
        dialog.close();button.hidden=true;button.onclick=null;
      }
    };
  }
  global.ZanRecovery={create};
})(window);
