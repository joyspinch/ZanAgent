// Configuration is local to this IDE profile. Only explicitly selected, freshly
// validated projects are sent to the native launcher. Opening never runs code.
(function(global) {
  const el=id=>document.getElementById(id), dialog=el('solutionDialog'), rows=el('solutionRows');
  const phases={queued:'排队中',building:'编译中',ready:'已编译',waiting:'等待中',running:'运行中',debug:'调试中',exited:'已结束',stopped:'已停止',failed:'失败'};
  let active='', level, status={}, pending=false, timer, generation=0;
  const rpc=(method,params={})=>global.zan.invoke(method,params);
  const controls=()=>Array.from(rows.querySelectorAll('select[data-path]'));
  function selected() {
    return controls().filter(c=>c.value!=='off').map(c=>{
      const item={path:c.dataset.path,debug:c.value==='debug'};
      const fields=c.closest('article').querySelector('.solution-wait');
      const waitFor=fields.querySelector('select').value;
      if (!item.debug && waitFor) {
        item.waitFor=waitFor;
        item.timeoutSec=fields.querySelector('.solution-timeout').valueAsNumber;
        if (waitFor==='tcp') item.port=fields.querySelector('.solution-port').valueAsNumber;
      }
      return item;
    });
  }
  function waitSettings(row,control,choice) {
    const box=document.createElement('details');
    box.className='solution-wait';
    box.innerHTML=`<summary></summary><div>
      <label>继续条件<select><option value="">直接继续</option><option value="tcp">监听 TCP 端口</option><option value="exit">成功退出</option></select></label>
      <label>端口<input type="number" class="solution-port" min="1" max="65535" required placeholder="1–65535"></label>
      <label>超时（秒）<input type="number" class="solution-timeout" min="1" max="300" required></label>
      </div><p></p>`;
    const mode=box.querySelector('select'), port=box.querySelector('.solution-port'), seconds=box.querySelector('.solution-timeout');
    if (!/Win/i.test(navigator.platform)) mode.querySelector('[value="tcp"]').disabled=true;
    const name=control.dataset.path;
    mode.setAttribute('aria-label',`${name} 继续条件`);
    port.setAttribute('aria-label',`${name} TCP 端口`);
    seconds.setAttribute('aria-label',`${name} 超时秒数`);
    mode.value=choice?.waitFor || '';
    port.value=choice?.port ?? '';
    seconds.value=choice?.timeoutSec ?? 30;
    box.addEventListener('input',edited);
    row.append(box);
  }
  function updateWait(control) {
    const box=control.closest('article').querySelector('.solution-wait');
    box.hidden=control.value!=='run';
    const mode=box.querySelector('select'), port=box.querySelector('.solution-port'), seconds=box.querySelector('.solution-timeout');
    const tcp=mode.value==='tcp';
    mode.disabled=control.disabled || box.hidden;
    port.disabled=mode.disabled || !tcp;
    seconds.disabled=mode.disabled || !mode.value;
    port.parentElement.hidden=!tcp;
    seconds.parentElement.hidden=!mode.value;
    box.querySelector('summary').textContent=tcp?`等待监听 TCP ${port.value || '端口'} · ${seconds.value || '—'} 秒`:mode.value?`等待成功退出 · ${seconds.value || '—'} 秒`:'启动条件 · 直接继续';
    box.querySelector('p').textContent=tcp?'仅检查本次启动的进程。监听端口后继续，不会向服务发送请求。':mode.value?'退出码为 0 时继续，适用于一次性初始化任务。':'进程创建后立即启动下一项。';
  }
  function edited() {
    if (!status.busy && status.items) status={session:status.session};
    render();
  }
  function hint(message,error=false) {
    el('solutionHint').textContent=message;
    el('solutionHint').dataset.error=String(error);
  }
  function render() {
    const busy=!!status.busy;
    el('btnSolution').textContent=busy?'运行状态':'联合启动';
    global.ZanEditor?.setSolutionBusy(busy);
    if (!dialog.open) return;
    const n=controls().filter(c=>c.value!=='off').length;
    el('solutionStart').hidden=busy;
    el('solutionStart').disabled=pending || !n || n>8;
    el('solutionStop').hidden=!busy;
    el('solutionStop').disabled=pending || !!status.stopping;
    for (const control of controls()) {
      control.disabled=busy || pending;
      updateWait(control);
      const up=control.previousElementSibling;
      up.hidden=busy || pending || control.value!=='run' || !control.closest('article').previousElementSibling;
    }
    for (const out of rows.querySelectorAll('output')) {
      const item=status.items?.find(t=>t.path===out.dataset.path);
      out.dataset.phase=item?.phase || '';
      out.textContent=item?.phase==='waiting' ? `等待中 · ${item.remainingSec} 秒` : item ? phases[item.phase]+(item.code && !item.failure?` (${item.code})`:'') : '';
    }
    const failed=status.items?.find(item=>item.phase==='failed');
    const waiting=status.items?.find(item=>item.phase==='waiting');
    const condition=waiting?.waitFor==='tcp'?`监听 TCP ${waiting.port}`:'成功退出';
    hint(status.stopping?'正在停止…':waiting?`正在等待 ${waiting.path} ${condition}`:busy?'可关闭此窗口，运行状态会保留':failed?`${failed.path} · ${failed.failure || '启动失败，请查看输出'}`:`已选 ${n} 项，最多 8 项`,!!failed || n>8);
  }
  function accept(result) {
    if (!result?.ok || result.session<(status.session || 0)) return;
    clearTimeout(timer);
    const previouslyBusy=status.busy;
    status=result.root===level?.root?result:{};
    if (previouslyBusy && !status.busy && !dialog.open) {
      const failed=status.items?.find(item=>item.phase==='failed');
      if (failed) global.showToast?.(`${failed.path} · ${failed.failure || '启动失败，请查看输出'}`,'error');
    }
    // The editor only needs transitions. Repaint a visible countdown, never
    // walk the entire project list twice a second for a closed dialog.
    if (dialog.open || previouslyBusy!==status.busy) render();
    if (status.busy) timer=setTimeout(refresh,500);
  }
  async function refresh() {
    const id=generation;
    try {
      const result=await rpc('wb_solution_status');
      if (id===generation && result?.ok) return accept(result);
    } catch {}
    if (id===generation && status.busy) timer=setTimeout(refresh,1000);
  }
  function setWorkspace(root,next) {
    const changed=active!==root || level?.root!==next?.root;
    active=root;
    level=next;
    if (changed) {
      generation++;
      if (dialog.open) dialog.close();
      clearTimeout(timer);
      status={};
      render();
      if (level) refresh();
    }
  }
  async function details(project,body) {
    body.textContent='读取中…';
    try {
      const d=await rpc('wb_solution_details',{root:level.root,expectedRoot:active,path:project.path});
      if (d.error) { body.textContent=d.error; return; }
      const lines=[d.manifest];
      if (d.manifest==='zan.proj') {
        lines.push(`入口  ${d.entry || '自动查找'}`, `本地安装  ${d.installed.join('、') || '无'}`);
      } else if (d.manifest==='package.json') {
        for (const [title,packages] of [['依赖',d.dependencies],['开发依赖',d.devDependencies]]) {
          const list=Object.entries(packages || {}).map(([name,v])=>`${name} ${v}`);
          lines.push(`${title}  ${list.join('、') || '无'}`);
        }
      } else lines.push('切换到该项目可查看清单');
      body.textContent=lines.join('\n');
    } catch { body.textContent='无法读取项目清单'; }
  }
  async function show() {
    if (!level || dialog.open) return;
    const id=generation;
    let saved;
    try { saved=(await rpc('wb_solution_plan',{root:level.root,expectedRoot:active}))?.items; } catch {}
    if (id!==generation || dialog.open) return;
    const choices=new Map((status.busy?status.items:Array.isArray(saved)?saved:[]).filter(Boolean).map(t=>[t.path,t]));
    const order=Array.from(choices.keys());
    const rank=p=>choices.has(p.path)?order.indexOf(p.path):order.length;
    rows.replaceChildren();
    for (const p of [...level.projects].sort((a,b)=>rank(a)-rank(b))) {
      const row=document.createElement('article');
      const current=level.root+'/'+p.path===active;
      row.innerHTML='<div><details><summary></summary><pre></pre></details><small></small></div><output></output>';
      row.querySelector('summary').textContent=p.path+(current?' · 活动项目':'');
      row.querySelector('small').textContent=p.manifest==='zan.proj'?`Zan ${p.type || ''}`:p.manifest+' · 仅查看';
      row.querySelector('details').addEventListener('toggle',()=>details(p,row.querySelector('pre')),{once:true});
      row.querySelector('output').dataset.path=p.path;
      if (p.manifest==='zan.proj') {
        const select=document.createElement('select');
        select.dataset.path=p.path;
        select.setAttribute('aria-label',`${p.path} 启动方式`);
        select.add(new Option('不启动','off'));
        select.add(new Option('运行','run'));
        if (current) select.add(new Option('调试','debug'));
        const choice=choices.get(p.path);
        select.value=choice?.debug?(current?'debug':'off'):choice?'run':'off';
        select.addEventListener('change',edited);
        const up=document.createElement('button');
        up.type='button';
        up.className='btn btn-xs btn-ghost';
        up.textContent='↑';
        up.title=`提前启动 ${p.path}`;
        up.setAttribute('aria-label',up.title);
        up.addEventListener('click',()=>{
          if (row.previousElementSibling) rows.insertBefore(row,row.previousElementSibling);
          edited();
          (up.hidden?select:up).focus();
        });
        const actions=document.createElement('div');
        actions.className='solution-actions';
        actions.append(up,select);
        row.append(actions);
        waitSettings(row,select,choice);
      }
      rows.append(row);
    }
    dialog.showModal();
    render();
    await refresh();
  }
  async function start() {
    if (pending || status.busy || !level) return;
    const invalid=rows.querySelector('input:invalid');
    if (invalid) {
      invalid.closest('details').open=true;
      invalid.focus();
      hint(invalid.classList.contains('solution-port')?'端口请输入 1 到 65535 的整数':'超时请输入 1 到 300 秒的整数',true);
      return;
    }
    const plan={root:level.root,expectedRoot:active,items:selected()};
    pending=true;
    generation++;
    render();
    let error;
    try {
      const result=await global.ZanEditor.startSolution(plan);
      if (!result?.ok) { error=result?.error || '启动失败'; return; }
      accept(result);
      dialog.close();
      el('btnModeEditor').click();
    } catch { error='请求失败，请检查启动状态'; refresh(); }
    finally { pending=false; render(); if (error) hint(error,true); }
  }
  async function stop() {
    if (pending || !status.busy) return;
    pending=true;
    generation++;
    clearTimeout(timer);
    render();
    try {
      const result=await rpc('wb_solution_stop',{session:status.session,expectedRoot:active});
      if (result?.ok) accept(result);
      else await refresh();
    } catch { refresh(); }
    finally { pending=false; render(); }
  }
  el('btnSolution').addEventListener('click',show);
  el('solutionClose').addEventListener('click',()=>dialog.close());
  el('solutionStart').addEventListener('click',start);
  el('solutionStop').addEventListener('click',stop);
  global.ZanSolution={setWorkspace,stop};
})(window);
