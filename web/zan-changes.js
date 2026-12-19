// Session-only change checklist. Optional bounded disk baselines are kept only in memory.
(function (global) {
  'use strict';
  const bytes = text=>new TextEncoder().encode(text).length;
  const relative = path=>path && !/[\x00-\x1f:|]/.test(path) && path.split('/').every(s=>s && s!=='.' && s!=='..');
  const writable = path=>/^(src|tests|web)\//.test(path) && !/[,，*?"<>]/.test(path) && bytes(path)<=240;
  const limit=200, perFile=40;

  const groups=['存储','接口','界面','测试','实现'];
  function createLookup({el,esc,rpc,root,show,add}) {
    const dialog=el('impactLookup'), terms=el('impactTerms'), results=el('impactResults');
    const field=el('impactField');
    const status=el('impactStatus'), apply=el('impactApply'), run=el('impactRun');
    let generation=0, hits=[], workspace='', partial=false;
    function clear() {
      generation++; hits=[]; workspace=''; partial=false;
      results.replaceChildren(); status.textContent=''; run.disabled=false; apply.disabled=true;
    }
    function close() {
      clear();
      if (dialog.open) dialog.close();
    }
    function find() {
      if (dialog.open) return;
      clear(); show(); dialog.showModal(); terms.select();
    }
    el('changeFind').onclick=find;
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.oncancel=el('impactCancel').onclick=close;
    terms.oninput=clear;
    field.onchange=clear;
    el('impactForm').onsubmit=async event=>{
      event.preventDefault();
      if (run.disabled) return;
      clear();
      const id=generation, query=terms.value.trim(), expectedRoot=root();
      if (!query || !expectedRoot) {
        status.textContent=query?'请先打开项目':'请输入已有实体、表名、字段或接口';
        terms.focus(); return;
      }
      run.disabled=true; status.textContent='正在查找已保存的文件…';
      let data;
      try { data=await rpc('wb_change_impact',{terms:query,expectedRoot,field:field.checked}); }
      catch { data={ok:false,error:'查找失败，请重试'}; }
      if (id!==generation || !dialog.open) return;
      run.disabled=false;
      if (expectedRoot!==root()) return close();
      if (!data?.ok || !Array.isArray(data.hits)) {
        status.textContent=data?.error || '查找失败，请重试'; terms.focus(); return;
      }
      hits=data.hits; workspace=expectedRoot; partial=!!(data.limited || data.skipped);
      status.textContent=`已查 ${data.scanned} 个文件，找到 ${hits.length} 个候选`+
        (data.limited?' · 超出范围，请缩小查找条件':'')+(data.skipped?` · 跳过 ${data.skipped} 个文件`:'');
      const layers=data.field?[...groups,'文档']:groups;
      if(data.field) {
        const direct=hits.filter(hit=>hit.sites?.length);
        const missing=groups.filter(group=>!direct.some(hit=>hit.group===group));
        status.textContent+=` · ${direct.length} 份有字段线索`+(missing.length?` · ${missing.join('、')}未见字段，请核对`:'');
      }
      results.innerHTML=layers.map(group=>{
        const items=hits.map((hit,index)=>hit.group===group?`<label><input type="checkbox" checked value="${index}"><code>${esc(hit.path)} · ${hit.line}:${hit.column}</code><span>${esc(hit.matched)}${hit.sites?.length?` · ${hit.sites.length}${hit.more?'+':''} 处`:''}</span></label>`:'').join('');
        return `<strong>${group}${items?'':' · 未发现候选，请核对'}</strong>${items}`;
      }).join('');
      apply.disabled=!hits.length;
    };
    results.onchange=()=>{apply.disabled=!results.querySelector('input:checked');};
    apply.onclick=()=>{
      if (root()!==workspace) return close();
      const points=[...results.querySelectorAll('input:checked')].flatMap(input=>{
        const hit=hits[Number(input.value)];
        if(hit.sites?.length) return hit.sites.map(site=>({...site,path:hit.path,group:hit.group,
          label:`${site.role} · ${site.name}`,candidate:true,partial:partial||hit.more,field:field.checked}));
        return [{...hit,label:`${hit.group}候选 · ${hit.matched}`,candidate:true,partial}];
      });
      close(); add(points);
    };
    return {find,reset(){close();terms.value='';field.checked=false;}};
  }

  function create({el,escapeHtml:esc,pathKey,rpc,root,active,tabFor,open,collect,show,flush}) {
    const files=new Map(), rows=el('changeRows'), goal=el('changeGoal'), pending=el('changePending');
    const revision=path=>global.ZanRelations.revisionOf(path);
    const warn=text=>global.showToast?.(text,'warning');
    let last='', ticket=0, frame=0;
    const record=el('changeBaseline'), compare=el('changeCompare');
    let scan=0, busy=false;
    function forget(f) { delete f.base; delete f.check; }
    const readable=(reply,path)=>reply?.ok===true && !reply.retry && !reply.agentActive && !reply.pendingSave &&
      (reply.path===undefined || typeof reply.path==='string' && pathKey(reply.path)===pathKey(path));
    async function inspect(capture) {
      if (busy) return;
      const writes=[...files.values()].filter(f=>f.write), workspace=root();
      if (!writes.length || !workspace) return;
      if (capture && writes.some(f=>f.base) && !global.confirm('用当前磁盘内容替换必改文件的基线？')) return;
      const id=++scan, valid=(f,path)=>id===scan && workspace===root() && files.get(f.key)===f && f.write && f.path===path;
      busy=true;
      if (capture) {
        // Free legacy text before allocating another bounded set. Keep known raw
        // versions until a successful read can replace them.
        for (const f of writes) {
          if (!f.base?.rawDigest) forget(f);
          else delete f.check;
        }
      }
      render();
      let remaining=4*1024*1024;
      try {
        for (const f of writes) {
          const path=f.path;
          if (!valid(f,path)) continue;
          if (!capture && !f.base) { f.check='无基线'; continue; }
          try {
            const stat=await rpc('wb_stat_file',{path,expectedRoot:workspace});
            if (!valid(f,path)) continue;
            if (!readable(stat,path)) { f.check='读取失败'; continue; }
            if (!stat.exists) { f.check='文件缺失'; continue; }
            const cap=Math.min(512*1024,remaining);
            if (!cap || Number(stat.size)>cap) { f.check='超出上限'; continue; }
            const disk=await rpc('wb_read_file',{path,expectedRoot:workspace,withDigest:true});
            if (!valid(f,path)) continue;
            if (!readable(disk,path) || typeof disk.content!=='string') { f.check='读取失败'; continue; }
            // Prefer the byte count from the read. Older hosts may only include BOM bytes in stat.
            const raw=disk.rawDigest;
            const size=raw && disk.size!==undefined ? Number(disk.size) :
              Math.max(Number(disk.size??stat.size??0),bytes(disk.content)+(disk.bom?3:0));
            if (size>cap) { f.check='超出上限'; continue; }
            if (!Number.isSafeInteger(size) || size<disk.content.length) { f.check='读取失败'; continue; }
            remaining-=size;
            if ((raw!==undefined || f.base?.rawDigest) && (typeof raw!=='string' || !/^[0-9a-f]{64}$/i.test(raw))) {
              f.check='读取失败'; continue;
            }
            if (capture) {
              // Only legacy hosts need the bounded text fallback. Never downgrade a raw baseline.
              f.base=raw ? {rawDigest:raw.toLowerCase()} : {content:disk.content,bom:disk.bom,size};
              f.check='已记基线';
            } else if (f.base.rawDigest) {
              f.check=raw.toLowerCase()===f.base.rawDigest?'磁盘未改':'磁盘已改';
            } else if (raw || typeof f.base.bom!==typeof disk.bom) {
              f.check='读取失败';
            } else {
              f.check=size===f.base.size && disk.bom===f.base.bom && disk.content===f.base.content?'磁盘未改':'磁盘已改';
            }
          } catch { if (valid(f,path)) f.check='读取失败'; }
        }
      } finally { if (id===scan) { busy=false; render(); } }
    }
    record.onclick=()=>inspect(true);
    compare.onclick=()=>inspect(false);
    function notify() {
      if (!frame && el('changePanel').style.display!=='none') frame=requestAnimationFrame(()=>{frame=0; render();});
    }
    function invalidate(file) {
      if (!file) return;
      file.done=false;
      if (file.base) file.check="待复查";
      if (file.sites.length) file.outdated=true;
      file.sites=[]; file.index=0; file.extra=false;
      file.revision=revision(file.path);
    }
    function sync(file) {
      const latest=revision(file.path);
      if (file.revision!==latest) {
        // Opening a previously unindexed candidate can establish its first revision.
        if (!file.revision && file.sites.length && file.sites.every(s=>s.candidate)) file.revision=latest;
        else invalidate(file);
      }
      return file;
    }
    function add(points) {
      let skipped=0;
      for (const {path:raw,line,column,label,name,candidate,group,partial,field} of points) {
        const path=raw?.replaceAll('\\','/');
        if (!relative(path)) { skipped++; continue; }
        const key=pathKey(path);
        if (!files.has(key)) {
          if (files.size>=limit) { skipped++; continue; }
          files.set(key,{key,path,done:false,write:false,sites:[],index:0,revision:revision(path)});
        }
        const f=sync(files.get(key));
        if (!line || !column || (!f.revision && !candidate)) continue;
        if (candidate) { f.group=group; f.partial=partial; }
        const duplicate=f.sites.findIndex(s=>s.line===line && s.column===column);
        if (duplicate>=0) {
          if (!f.sites[duplicate].candidate || (candidate && !field)) continue;
          f.sites.splice(duplicate,1);
        }
        f.done=false; f.outdated=false;
        if (f.sites.length>=perFile) { f.extra=true; continue; }
        f.sites.push({line,column,label:Array.from(label).slice(0,120).join(''),name,candidate,field});
      }
      pending.checked=false;
      show();
      if (skipped) warn(`已跳过 ${skipped} 个工程外或超限的位置，清单最多 ${limit} 个文件`);
    }
    function render() {
      const all=Array.from(files.values(),sync);
      const left=all.filter(f=>!f.done), writes=all.filter(f=>f.write);
      el('changeCount').textContent=all.length;
      el('changeProgress').textContent=`已核对 ${all.length-left.length} / ${all.length}　必改 ${writes.length} / 32`+
        (all.some(f=>f.extra) ? `　每文件仅保留前 ${perFile} 处` : '');
      record.disabled=busy || !writes.length;
      compare.disabled=busy || !writes.some(f=>f.base);
      const unchanged=writes.filter(f=>f.check==='磁盘未改').length;
      if (busy || unchanged) el('changeProgress').textContent+=busy?'　读取磁盘中…':`　未改 ${unchanged}`;
      el('changeNext').disabled=!left.length;
      el('changeTask').disabled=!writes.length;
      el('changeTask').title=writes.length?'打开任务向导，确认后才会创建任务':'请先勾选至少一个必改文件';
      const visible=pending.checked?left:all;
      rows.innerHTML=visible.map(f=>{
        const tab=tabFor(f.key), site=f.sites[f.index];
        f.dirty=!!tab?.dirty;
        const status=[tab?.saving?'正在保存':tab?.diskChanged?'磁盘冲突':tab?.dirty?'未保存':f.outdated?'位置已失效':'', f.check].filter(Boolean).join(' · ');
        const text=site?`${site.label} · ${site.line}:${site.column}`:f.outdated?'已编辑，请重新收集位置':'手动加入';
        return `<div class="change-file" data-path="${esc(f.path)}">
          <button class="change-path" data-act="open" title="${esc(f.path)}">${status?`<span class="change-status">${status} · </span>`:''}${esc(f.path)}</button>
          <div class="change-sites"><button data-act="open" title="${esc(text)}">${esc(text)}</button>
            ${f.sites.length>1?`<button data-act="cycle" title="转到文件内下一处">${f.index+1}/${f.sites.length}${f.extra?'+':''} ›</button>`:''}</div>
          <label title="手动核对进度，编辑后重置"><input type="checkbox" data-act="done" ${f.done?'checked':''}>已核对</label>
          <label title="${writable(f.path)?'Agent 必须修改这份文件':'只支持 src、tests、web 下的有效路径'}"><input type="checkbox" data-act="write" ${f.write?'checked':''} ${writable(f.path)?'':'disabled'}>必改</label>
          <button data-act="remove" title="移出清单" aria-label="移出 ${esc(f.path)}">×</button></div>`;
      }).join('') || `<div class="drawer-empty">${all.length?'全部已核对，可取消「只看待核对」查看所有文件':'在符号上点「＋ 影响范围」，或从引用面板加入筛选结果。勾选「必改」后可交给 Agent。'}</div>`;
    }
    async function jump(f, cycle=false) {
      const id=++ticket, site=f.sites[cycle?(f.index+1)%f.sites.length:f.index];
      const valid=()=>id===ticket && files.get(f.key)===f;
      const ok=await open(f.path,site,()=>valid() && (!site || sync(f).sites.includes(site)));
      if (!valid()) return;
      if (!ok) { invalidate(f); warn('位置已变化或文件无法打开，请重新核对'); }
      else { last=f.key; if (site) f.index=f.sites.indexOf(site); }
      render();
      rows.querySelector(`[data-path="${CSS.escape(f.path)}"]`)?.scrollIntoView({block:'nearest'});
    }
    rows.onclick=e=>{
      const action=e.target.closest('[data-act]')?.dataset.act;
      if (!action) return;
      const f=files.get(pathKey(e.target.closest('[data-path]').dataset.path));
      if (!f) return;
      if (action==='open' || action==='cycle') return jump(f,action==='cycle');
      if (action==='remove') files.delete(f.key);
      else if (action==='write' && e.target.checked && Array.from(files.values()).filter(x=>x.write).length>=32) warn('必改文件最多 32 个，请拆分任务');
      else if (action==='write' || action==='done') { flush(); sync(f)[action]=e.target.checked; if (action==='write') forget(f); }
      render();
      rows.querySelector(`[data-path="${CSS.escape(f.path)}"] [data-act="${action}"]`)?.focus({preventScroll:true});
    };
    const lookup=createLookup({el,esc,rpc,root,show,add});
    function reset() {
      lookup.reset(); scan++; busy=false; ticket++; files.clear(); last=''; goal.value=''; pending.checked=false; render();
    }
    el('changeClear').onclick=()=>{if ((!files.size && !goal.value) || global.confirm('清空改动清单和目标？工程文件保持不变。')) reset();};
    function step(back=false) {
      const all=Array.from(files.values(),sync);
      if (back) all.reverse();
      const i=all.indexOf(files.get(last))+1;
      const next=all.slice(i).concat(all.slice(0,i)).find(f=>!f.done);
      if (next) jump(next); else render();
    }
    el('changeNext').onclick=()=>step();
    el('changeAdd').onclick=()=>{ flush(); active()?add([{path:active().path}]):warn('请先打开工程文件'); };
    el('changeImpact').onclick=()=>collect();
    el('changeCheck').onclick=()=>el('btnBuildCheck').click();
    pending.onchange=render;
    el('changeTask').onclick=()=>{
      flush(); render();
      const all=Array.from(files.values()), writes=all.filter(f=>f.write), scope=writes.map(f=>f.path).join(',');
      if (!scope || !root()) return;
      if (bytes(scope)>4096) return warn('文件路径合计超过 4096 字节，请拆分任务');
      if (all.some(f=>{
        const tab=tabFor(f.key);
        return tab?.saving || tab?.dirty || tab?.diskChanged;
      })) return warn('清单中存在未保存文件或磁盘冲突，请先处理再交接');
      const lines=['改动清单（创建草稿时的快照，写入范围以最终必改文件栏为准，位置请核对当前源码）','仅修改必改文件，核对关联调用和测试。如需扩大范围，请说明缺口。'];
      const layers=new Set(all.map(f=>f.group).filter(Boolean));
      const missing=groups.filter(group=>!layers.has(group));
      if (layers.size) {
        lines.push(`跨层查找按路径分类，仅供核对。清单涉及${[...layers].join('、')}。`);
        if (missing.length) lines.push(`清单未含${missing.join('、')}候选，请核实是否涉及。`);
        if (all.some(f=>f.sites.some(s=>s.field))) {
          const absent=groups.filter(g=>!all.some(f=>f.group===g && f.sites.some(s=>s.field)));
          lines.push('字段位置为词法线索，请核对实际对象、表列、序列化键和文档。'+(absent.length?`清单中${absent.join('、')}未见字段位置。`:''));
        }
        if (all.some(f=>f.partial)) lines.push('查找范围受限或有文件跳过，请补充核对。');
      }
      let budget=7000, omitted=0;
      for (const f of [...writes,...all.filter(f=>!f.write)]) {
        const sites=f.sites.slice(0,3).map(s=>`${s.line}:${s.column} ${s.label}`).join('、');
        const line=`${f.write?'必改':'参考'} ${f.path}${sites?' · '+sites:''}${f.extra || f.sites.length>3?' 等':''}`;
        const size=bytes(line)+1;
        if (size>budget) { omitted++; continue; }
        budget-=size; lines.push(line);
      }
      if (omitted) lines.push(`省略 ${omitted} 个文件的定位信息，写入范围以必改文件栏为准。`);
      const combined=writes.some(f=>/^src\/.+\.zan$/.test(f.path)) && writes.some(f=>/^tests\/.+\.zan$/.test(f.path));
      const acceptance=layers.size?'核实历史数据兼容和默认值，验证新增、修改、重新读取后结果一致。\n核对接口返回和界面显示，运行关联业务测试。列明不涉及或未能验证的环节。':'';
      global.openChangeTask?.({root:root(),goal:goal.value.trim(),features:lines.join('\n'),writeFiles:scope,combined,acceptance});
    };
    return {add,render,reset,notify,step,find:lookup.find,
      edited(path){
        const f=files.get(pathKey(path));
        if (f && (f.done || f.sites.length || !f.dirty)) {invalidate(f);notify();}
      },
      deleted(path){if(files.delete(pathKey(path))) render();},
      renamed(matches,moved){
        for (const f of [...files.values()]) if(matches(f.path)) {
          files.delete(f.key); f.path=moved(f.path); f.key=pathKey(f.path);
          f.write=false; delete f.group; delete f.partial; forget(f); invalidate(f); files.set(f.key,f);
        }
        render();
      }
    };
  }
  global.ZanChanges={create,writable:path=>relative(path) && writable(path)};
})(window);
