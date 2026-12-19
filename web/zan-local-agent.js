(function(global){
  'use strict';
  const W=global.ZanWorkflow, $=name=>document.getElementById('la'+name);
  const dialog=document.getElementById('localAgent'), trigger=document.getElementById('btnLocalAgent');
  const sample=()=>({version:1,name:'查找调用并检查工程',steps:[{op:'search',query:'${symbol}',minHits:1},{op:'check'}]});
  const labels={path:'相对路径',line:'行',column:'列',minHits:'至少命中',query:'搜索文本',find:'匹配原文',text:'替换为'};
  let session,contextVersion=0;
  let project,invoke,owner='',epoch=0,previous='',library=[],draft=sample(),values=Object.create(null),rows=[];
  let recording=false,running=false,stop=false,cursor=0,paused=false,busy=false,dirty=false;
  // Keep only the latest successful edit per file, never model text or a tab reference.
  const edits=new Map();
  const current=token=>epoch===token && owner && project()===owner;
  const notice=message=>{$('Notice').textContent=message};
  const fresh=()=>{edits.clear();cursor=0; $('Output').textContent='';notice(''); progress()};
  const changed=()=>{dirty=true;fresh()};
  function progress(){
    $('Progress').textContent=`${cursor} / ${draft.steps.length}`;
    $('Run').textContent=cursor && cursor<draft.steps.length?'继续回放':'回放';
    [...$('Steps').children].forEach((row,i)=>row.classList.toggle('la-next',i===cursor));
  }
  function controls(){
    dialog.querySelectorAll('button,input,textarea,select').forEach(el=>el.disabled=running||busy);
    $('Stop').disabled=!running;
    $('Request').disabled=running||busy||!$('Request').options.length;
    $('Remove').disabled=busy||running||!library.some(d=>d.name===draft.name);
    $('Run').disabled=$('Step').disabled=running||busy||!draft.steps.length;
    $('Name').disabled=running||busy||!$('Source').hidden;
    $('CancelJson').hidden=$('Source').hidden;
    if(!$('Source').hidden) $('Remove').disabled=$('Run').disabled=$('Step').disabled=$('Save').disabled=$('Record').disabled=true;
    $('Json').textContent=$('Source').hidden?'导入 / 导出 JSON':'应用 JSON';
    $('Pause').textContent=paused?'恢复记录':'暂停记录';
    trigger.textContent=recording?`● 录制中 ${draft.steps.length}`:'工作流';
    trigger.classList.toggle('la-recording',recording);
  }
  async function rpc(op,data={}){
    const token=epoch;
    if (!current(token)) throw Error('工程已切换，请重新打开');
    const res=await invoke({project:owner,op,...data});
    if (!current(token)) throw Error('工程已切换');
    if(!res?.ok) throw Error(res?.error||'本机操作失败，请检查工程权限');
    return res;
  }
  function button(label,action,title=label){
    const b=document.createElement('button'); b.className='btn btn-xs btn-outline';
    b.textContent=label;b.title=title;b.onclick=action;return b;
  }
  function field(container,label,value,update,numeric=false,multi=false){
    const wrap=document.createElement('label'),input=document.createElement(multi?'textarea':'input');
    wrap.textContent=label;input.value=value??'';input.spellcheck=false;
    if(numeric){input.type='number';wrap.className='la-numeric'}
    input.oninput=()=>update(numeric?Number(input.value):input.value);
    wrap.append(input);container.append(wrap);
  }
  function parameters(){
    const keys=W.variables(draft);
    $('Variables').replaceChildren();
    for(const k of keys) field($('Variables'),'运行参数 · '+k,values[k],v=>{values[k]=v;fresh()});
  }
  function render(){
    $('Name').value=draft.name;
    $('Library').replaceChildren(new Option('选择工作流…',''),new Option('示例 · 查找调用并检查工程','sample'));
    library.forEach((d,i)=>$('Library').add(new Option(d.name,''+i)));
    $('Steps').replaceChildren();
    draft.steps.forEach((s,i)=>{
      const tool=W.tools[s.op], row=document.createElement('div'), title=document.createElement('strong');
      row.className='la-row';title.textContent=`${i+1}  ${tool.label}`;row.append(title);
      for(const k of tool.fields) field(row,labels[k],s[k],v=>{s[k]=v;changed();parameters()},['line','column','minHits'].includes(k),['find','text'].includes(k));
      function move(delta){const to=i+delta;if(to<0||to>=draft.steps.length)return;draft.steps.splice(i,1);draft.steps.splice(to,0,s);changed();render()}
      row.append(button('↑',()=>move(-1),'上移'),button('↓',()=>move(1),'下移'),button('×',()=>{draft.steps.splice(i,1);changed();render()},'移除步骤'));
      $('Steps').append(row);
    });
    parameters();progress();controls();
  }
  function load(doc,modified=false){
    draft=structuredClone(doc);values=Object.create(null);dirty=modified;
    $('Source').hidden=true;$('Fields').hidden=false;fresh();render();
  }
  function discard(){return !dirty || global.confirm('放弃当前未保存的工作流草稿？')}
  function parseTemplate(doc){
    const placeholders=Object.fromEntries(W.variables(doc).map(k=>[k,'value.zan']));
    W.compile(doc,placeholders);
    return doc;
  }
  function applySource(){
    if ($('Source').hidden) return;
    const value=$('Source').value;
    if(value.length>60000) throw Error('JSON 超过 60,000 字符');
    load(parseTemplate(JSON.parse(value)),true);
  }
  function add(s){
    if(draft.steps.length>=50){notice('工作流最多 50 步');return}
    draft.steps.push(s);changed();if(dialog.open)render();else controls();
  }
  function capture(step){
    if(!recording||running||!current(epoch))return;
    try {W.validate(step);add(step)} catch {global.showToast?.('已跳过不支持的文件或参数')}
    if (draft.steps.length>=50) {recording=false;controls();global.showToast?.('已录满 50 步，请打开工作流查看')}
  }
  function reset(){
    resetContext();epoch++;owner='';previous='';library=[];rows=[];recording=running=busy=dirty=false;stop=true;
    dialog.close();$('Source').value='';$('Events').replaceChildren();$('Suggestions').replaceChildren();$('Runs').replaceChildren();$('Stats').replaceChildren();$('Totals').textContent='';load(sample());
  }
  function history(){
    const sum=W.summarize(rows);
    $('Totals').textContent=`模型 ${sum.calls} 次　令牌 ${sum.tokens}（缓存 ${sum.cached}）　另估 ${sum.estimated}　回放 ${sum.local} 步　提交 ${sum.commits} 次　失败 ${sum.failed} 次`;
    $('Suggestions').replaceChildren();
    for(const {doc,count} of W.suggest(rows))$('Suggestions').append(button(`${doc.name} · 出现 ${count} 次 · 生成草稿`,()=>{
      if(discard()){load(doc,true);page(false);notice('仅推断了操作顺序，请填写参数并核对步骤。')}
    }));
    $('Runs').replaceChildren();
    for(const [key,v] of sum.runs){
      const line=document.createElement('p'),common=[...v.stops].sort((a,b)=>b[1]-a[1])[0];
      line.textContent=`${W.sequenceLabel(key)}　完整回放通过 ${v.passed}/${v.count}`+
        (v.passed?` · 平均 ${Math.round(v.ms/v.passed)} ms`:'')+(common?` · 第 ${common[0]} 步停止 ${common[1]} 次`:'');
      $('Runs').append(line);
    }
    function show(key){
      const items=rows.filter(r=>!key||`${r.role} · ${r.name}`===key).slice(-100).reverse();
      $('Events').replaceChildren();
      for(const r of items){
        const line=document.createElement('div');
        if(!r.ok)line.className='la-error';
        const extra=r.kind==='model'?`输入 ${r.input} · 输出 ${r.output} · ${r.estimated?'估算 ':''}${r.tokens} tokens`:r.kind==='commit'?`已写入 ${r.files} 个文件${r.audited?' · 审计通过':''}`:'';
        const label=r.kind==='run'?'回放 · '+W.sequenceLabel(String(r.name).slice(0,50)):r.name;
        line.textContent=`${new Date(r.at).toLocaleString()}　${r.task?'#'+r.task+' ':''}${r.role} · ${label}　${r.ok?'成功':'失败'} · ${r.ms} ms　${extra}`;
        $('Events').append(line);
      }
      if(!items.length)$('Events').textContent='本工程还没有记录';
    }
    $('Stats').replaceChildren(button('最近 100 条',()=>show()));
    for(const s of sum.stats)$('Stats').append(button(`${s.key} × ${s.count} · 失败 ${s.failed} · 均耗 ${Math.round(s.ms/s.count)} ms`,()=>show(s.key)));
    show();controls();
  }
  const channels={chat:'自由对话',assist:'编辑器辅助',pause:'断点现场',coder:'托管开发',tester:'测试',auditor:'独立审查',architect:'架构规划',step:'单步开发'};
  const sources={guide:'开发规范',guideLimit:'规范总量上限',selection:'选中代码',snippet:'光标周边',diagnostics:'编辑器诊断',symbols:'API 签名',gallery:'官方示例',architecture:'架构摘要',impact:'影响检查',history:'对话历史',excerpt:'引用节选',pause:'断点现场',graph:'调用图结果',read:'文件读取',tool:'工具反馈',diff:'变更摘要',gate:'检查结果'};
  const bytes=n=>`${Number(n).toLocaleString()} B`;
  function resetContext(){
    contextVersion++;
    $('Request').onchange=null;$('Request').replaceChildren();$('Parts').replaceChildren();
    $('Detail').hidden=true;
    for(const id of ['Scope','RunTotal','CallTitle','CallUsage','Sizes'])$(id).textContent='';
    if(!$('Contexts').hidden && dialog.open)$('Scope').textContent='请刷新查看当前会话的请求。';
  }
  function canOpen(path){
    if(!path || /^(sdk|\.agents)\//i.test(path))return false;
    try{W.validate({op:'open',path});return !!global.ZanEditor?.isWorkspaceFile(path)}catch{return false}
  }
  function partRow(p,version){
    const row=document.createElement('div'),type=document.createElement('strong'),info=document.createElement('span'),size=document.createElement('small');
    type.textContent=sources[p.kind]||'其他';size.textContent=bytes(p.bytes);
    const lines=p.line?`:${p.line}`+(p.last>p.line?`–${p.last}`:''):'';
    const label=p.path?p.path+lines:p.tool||'';
    if(canOpen(p.path)){
      const jump=document.createElement('button');jump.textContent=label;jump.title='在编辑器中打开当前版本';
      jump.onclick=()=>guard(async()=>{
        const token=epoch,valid=()=>current(token)&&version===contextVersion&&canOpen(p.path);
        if(!valid() || !await global.ZanEditor.openFile(p.path,p.line||1,1,false,valid))throw Error('无法定位，请检查当前工程与文件');
        if(valid())dialog.close();
      });
      info.append(jump);
    }else info.textContent=label;
    const flags=[p.carried&&'此前反馈',p.repeat&&'同范围再读',p.reused&&'仅未变化提示',p.refresh&&'强制重读',p.cut&&'已截断',p.kind==='guideLimit'&&'规范合计已截断'].filter(Boolean);
    if(flags.length)info.append((label && !info.firstElementChild?' · ':'')+flags.join(' · '));
    row.append(type,info,size);return row;
  }
  function renderRequest(row,group,version){
    const u=group.usage;
    $('RunTotal').textContent=`本组已记录 ${u.calls} 次请求 · 返回 ${u.tokens} Token（缓存 ${u.cached}）`+
      (u.estimated?` · 另估 ${u.estimated} Token`:'')+
      (group.reads?` · 读取 ${group.reads} 次，同范围再读 ${group.repeated} 次，仅返回未变化提示 ${group.reused} 次`:'');
    $('CallTitle').textContent=`${row.name} · ${row.ok?'成功':'失败'} · ${row.ms} ms`;
    $('CallTitle').classList.toggle('la-error',!row.ok);
    $('CallUsage').textContent=row.estimated && !row.tokens?'未获得用量':
      `本次${row.estimated?'估算':''} ${row.tokens} Token　输入 ${row.input}（缓存 ${row.cached}）　输出 ${row.output}`;
    $('Sizes').textContent=`消息 JSON ${bytes(row.messages)}　工具定义 JSON ${bytes(row.tools)}`+
      (row.omitted?' · 本组部分来源未记录':'');
    $('Parts').replaceChildren(...row.parts.map(p=>partRow(p,version)));
    if(!row.parts.length)$('Parts').textContent='未记录附加来源';
    $('Parts').scrollTop=0;$('Detail').hidden=false;
  }
  async function loadContext(){
    resetContext();notice('');
    const version=contextVersion,id=session();
    const res=await rpc('contexts',{session:id});
    if(contextVersion!==version || session()!==id || !dialog.open)return;
    paused=res.paused;
    const calls=JSON.parse(res.rows),groups=W.contextRuns(calls);
    $('Scope').textContent=(paused?'记录已暂停，可在「AI 与工具记录」中恢复。':'')+
      (calls.length?'当前会话与本工程托管任务 · 最近 '+calls.length+' 次请求':'暂无请求。完成一次 AI 对话或编辑器辅助后刷新。');
    if(!calls.length)return;
    const picker=$('Request');
    for(const {rows} of groups.values()){
      const first=rows[0],group=document.createElement('optgroup');
      group.label=`${channels[first.channel]||first.channel} #${first.run}`+(first.task?` · 任务 ${first.task}`:'');
      for(const row of rows){
        const label=`${group.label} · 第 ${row.turn} 轮`+(row.graph?` · 图查询追问 ${row.graph}`:'')+` · ${new Date(row.at).toLocaleTimeString()}`;
        group.append(new Option(label,String(calls.indexOf(row))));
      }
      picker.append(group);
    }
    picker.onchange=()=>{
      const row=calls[Number(picker.value)];
      renderRequest(row,groups.get(row.run),version);
    };
    picker.selectedIndex=0;picker.onchange();
  }
  function page(usage){
    const contexts=usage==='contexts';
    if(!contexts)resetContext();
    $('Recipes').hidden=!!usage;$('History').hidden=usage!==true;$('Contexts').hidden=!contexts;
    $('Editor').setAttribute('aria-pressed',String(!usage));$('Usage').setAttribute('aria-pressed',String(usage===true));
    $('Context').setAttribute('aria-pressed',String(contexts));notice('');
  }
  async function refresh(){
    const res=await rpc('read');paused=res.paused;
    rows=(res.usage||'').split('\n').flatMap(line=>{try{const r=JSON.parse(line);return r&&['tool','model','commit','run'].includes(r.kind)?[r]:[]}catch{return []}});
    history();
    const list=JSON.parse(res.library||'[]');
    if(!Array.isArray(list)||list.length>40)throw Error('请检查工程工作流库格式');
    library=list.map(parseTemplate);previous=res.library||'';render();
  }
  async function guard(action){
    if(busy||running)return;
    const token=epoch;
    try{busy=true;controls();await action()}
    catch(e){if(current(token))notice(e.message)}
    finally{if(token===epoch){busy=false;controls()}}
  }
  function show(usage,name){
    if (!project?.())return global.showToast?.('请先打开工程');
    if(owner && owner!==project())reset();
    const wasRecording=recording;recording=false;owner=project();
    page(usage);dialog.showModal();
    guard(async()=>{
      if(usage==='contexts')return loadContext();
      await refresh();
      if(wasRecording)notice(`录制结束，共 ${draft.steps.length} 步。保存前请检查搜索词和路径。`);
      if(name!==undefined){
        const matches=library.filter(d=>d.name===name);
        if(matches.length!==1)return notice('工作流已变化或重名，请在工程工作流中重新选择');
        if(!discard())return;
        load(matches[0]);notice('请核对步骤和参数，点击回放后才会执行。');
      }
    });
  }
  async function verifyEdits(token){
    if(!current(token))throw Error('工程已切换');
    if(edits.size)await global.ZanEditor.verifyWorkflowEdits(edits.values(),()=>current(token));
    if(!current(token))throw Error('工程已切换');
  }
  async function execute(s,token,i){
    const ed=global.ZanEditor;
    if(!current(token))throw Error('工程已切换');
    switch(s.op){
      case 'open':
        if(!await ed.openFile(s.path,s.line||1,s.column||1))throw Error('打开失败或编辑器未就绪');
        return s.path;
      case 'search': {
        const n=await ed.runProjectSearch(s.query);
        if(!Number.isInteger(n))throw Error('搜索失败或已被中断');
        if(n<(s.minHits||0))throw Error(`仅命中 ${n} 处，期望至少 ${s.minHits} 处`);
        return `命中 ${n} 处（最多显示 200）`;
      }
      case 'format':case 'replace':
        return ed.workflowEdit(s,()=>current(token),false,result=>{
          if(current(token))edits.set(result.key,{...result,step:i+1});
        });
      case 'check':
        if(ed.hasDirtyFiles())throw Error('有未保存编辑，请先检查并保存，再继续此步');
        await rpc('check');
        await verifyEdits(token);
        return '工程检查通过';
      default:throw Error('操作未注册');
    }
  }
  async function replay(one){
    if(running||busy)return;
    const token=epoch;
    let sequence='',started=0;
    try{
      applySource();const {steps}=W.compile(draft,values);
      if(cursor===steps.length)fresh();
      if(!one && !cursor){sequence=W.signature(steps);started=performance.now()}
      running=true;stop=false;controls();
      if(cursor)await verifyEdits(token);
      await W.run(steps,cursor,async(s,i)=>{
        const name=`${i+1} · ${W.tools[s.op].label}`;
        notice('正在执行 '+name);const start=performance.now();let ok=false;
        try {
          const result=await execute(s,token,i);
          if(!current(token))return;
          ok=true;cursor=i+1;progress();
          $('Output').textContent+=`${name}　${result} · ${Math.round(performance.now()-start)} ms\n`;
          $('Output').scrollTop=$('Output').scrollHeight;
        } finally {
          if(current(token)&&s.op!=='check')await rpc('step',{name:s.op,ok,ms:Math.round(performance.now()-start)}).catch(()=>{});
        }
      },()=>stop||!current(token),one);
      if(current(token))notice(cursor===steps.length?'回放完成 · 未调用模型':`已暂停，下次从第 ${cursor+1} 步继续`);
    } catch(e){if(current(token))notice((running?`第 ${cursor+1} 步停止 · `:'')+e.message)}
    finally{
      if(sequence && current(token) && (!stop||cursor===draft.steps.length)){
        await rpc('run',{sequence,ok:cursor===draft.steps.length,completed:cursor,ms:Math.round(performance.now()-started)}).catch(()=>{});
      }
      if(token===epoch){running=false;controls()}
    }
  }
  function connect(getProject,call,getSession){
    session=getSession;dialog.onclose=resetContext;
    $('Context').onclick=()=>{page('contexts');guard(loadContext)};
    $('Reload').onclick=()=>guard(loadContext);
    project=getProject;invoke=call;
    trigger.onclick=()=>show(false);document.getElementById('btnLocalUsage').onclick=()=>show(true);
    dialog.oncancel=e=>{if(running||busy){e.preventDefault();stop=true}};
    $('Close').onclick=()=>dialog.close();$('Editor').onclick=()=>{const reload=!$('Contexts').hidden;page(false);if(reload)guard(refresh)};
    $('Usage').onclick=()=>{page(true);guard(refresh)};$('Refresh').onclick=()=>guard(refresh);
    $('Clear').onclick=()=>guard(async()=>{if(global.confirm('永久清空本工程的 AI 与工具调用记录？已保存的工作流会保留。')){await rpc('clear');await refresh()}});
    $('Pause').onclick=()=>guard(async()=>{await rpc(paused?'resume':'pause');await refresh()});
    $('Library').onchange=()=>{const v=$('Library').value;if(v && discard())load(v==='sample'?sample():library[Number(v)]);else $('Library').value=''};
    $('New').onclick=()=>{if(discard())load({version:1,name:'新工作流',steps:[]})};
    $('Record').onclick=()=>guard(()=>{
      applySource();if(!dirty && draft.name===sample().name)load({version:1,name:'录制工作流',steps:[]});
      recording=true;dialog.close();global.showToast?.('录制中，再点工具栏“录制中”结束');
    });
    $('Name').oninput=()=>{draft.name=$('Name').value;changed();controls()};
    $('Save').onclick=()=>guard(async()=>{
      applySource();parseTemplate(draft);
      const rest=library.filter(d=>d.name!==draft.name);
      if(rest.length<library.length && !global.confirm('覆盖同名工作流？'))return;
      const next=[...rest,structuredClone(draft)];previous=(await rpc('save',{library:next,previous})).library;library=next;dirty=false;render();notice('已保存到 .zan/local-agent/workflows.json，运行参数未保存');
    });
    $('Remove').onclick=()=>guard(async()=>{
      if(!global.confirm('删除工程中的同名工作流？'))return;
      const next=library.filter(d=>d.name!==draft.name);previous=(await rpc('save',{library:next,previous})).library;library=next;render();notice('已删除，当前草稿仍可编辑');
    });
    $('CancelJson').onclick=()=>{$('Source').hidden=true;$('Fields').hidden=false;notice('');controls()};
    $('Json').onclick=()=>{
      if(!$('Source').hidden){try{applySource()}catch(e){notice(e.message)}return}
      $('Source').value=JSON.stringify(draft,null,2);$('Source').hidden=false;$('Fields').hidden=true;
      controls();$('Source').select();notice('复制 JSON 分享，或粘贴后点“应用 JSON”。请核对字面量中是否含有敏感内容。');
    };
    $('Source').oninput=changed;
    for(const [op,tool] of Object.entries(W.tools))$('Add').append(button('+ '+tool.label,()=>{
      const path=global.ZanEditor.getActivePath()||'src/App.zan';
      add({open:{op,path,line:1,column:1},search:{op,query:'',minHits:1},format:{op,path},replace:{op,path,find:'',text:''},check:{op}}[op]);
    }));
    $('Run').onclick=()=>replay(false);$('Step').onclick=()=>replay(true);$('Stop').onclick=()=>{stop=true};$('Reset').onclick=fresh;
    render();
  }
  global.ZanLocalAgent={connect,capture,reset,resetContext,show};
})(window);
