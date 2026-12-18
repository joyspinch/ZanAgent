// Public data contract for portable local workflows. Imported JSON never selects an RPC method.
(function (root) {
  'use strict';
  const tools = Object.freeze({
    open: {label:'打开文件', fields:['path','line','column']},
    search: {label:'全局搜索', fields:['query','minHits']},
    format: {label:'格式化', fields:['path'], edit:true},
    replace: {label:'唯一替换', fields:['path','find','text'], edit:true},
    check: {label:'工程检查', fields:[]}
  });
  const object = v => v && typeof v==='object' && !Array.isArray(v);
  const fail = msg => {throw Error(msg)};
  function keys(obj, allowed) {
    if (!object(obj)) fail('请使用 JSON 对象');
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail('不支持的字段 '+key);
  }
  function validate(step) {
    const tool = typeof step?.op==='string' && Object.hasOwn(tools,step.op) && tools[step.op];
    if (!tool) fail('未知操作，仅支持 '+Object.keys(tools).join(' / '));
    keys(step,['op',...tool.fields]);
    for (const key of tool.fields) {
      const value=step[key];
      if (['line','column','minHits'].includes(key)) {
        if (value!==undefined && (!Number.isSafeInteger(value) || value<(key==='minHits'?0:1) || value>(key==='minHits'?200:1e7))) fail(key+' 数值无效');
      } else if (typeof value!=='string' || value.length>4096 || (key!=='text' && !value.trim())) fail('请检查 '+key);
    }
    if (tool.fields.includes('path')) {
      const p=step.path;
      if (p.length>500 || /[\\:\x00-\x1f<>"|?*]/.test(p) || p.split('/').some(s=>!s || /[. ]$/.test(s) || /^\.(git|zan|env)(\.|$)/i.test(s)) || !/\.(zan|js|ts|css|html?|md|json|txt|proj)$/i.test(p)) fail('请使用工程内相对源码路径，例如 src/App.zan');
      if (tool.edit && !/\.zan$/i.test(p)) fail('仅允许编辑 .zan 文件');
    }
    if (step.op==='search' && /[\r\n]/.test(step.query)) fail('全局搜索仅支持单行文本');
    return step;
  }
  function compile(doc, values={}) {
    keys(doc,['version','name','steps']);
    if (doc.version!==1 || typeof doc.name!=='string' || !doc.name.trim() || doc.name.length>64) fail('需要 version 1 和 1–64 字符的名称');
    if (!Array.isArray(doc.steps) || !doc.steps.length || doc.steps.length>50) fail('工作流需要 1–50 步');
    const variables=new Set();
    const steps=doc.steps.map((item,i)=>{
      try {
        if (!object(item)) fail('操作需要 JSON 对象');
        const step={...item};
        for (const k of ['path','query','find','text']) if (typeof step[k]==='string') {
          step[k]=step[k].replace(/\$\{([A-Za-z][A-Za-z0-9_]{0,31})\}/g,(_,key)=>{
            variables.add(key);
            if (!Object.hasOwn(values,key) || typeof values[key]!=='string') fail('请填写参数 '+key);
            return values[key];
          });
        }
        return validate(step);
      } catch(e) {fail(`第 ${i+1} 步 · ${e.message}`)}
    });
    return {steps,variables:[...variables]};
  }
  function variables(doc) {
    const result=new Set();
    if (Array.isArray(doc?.steps)) for(const s of doc.steps) for(const k of ['path','query','find','text']) {
      if(typeof s?.[k]==='string') for(const m of s[k].matchAll(/\$\{([A-Za-z][A-Za-z0-9_]{0,31})\}/g)) result.add(m[1]);
    }
    return [...result];
  }
  function uniqueChange(source,find,text) {
    const at=source.indexOf(find);
    if (!find || at<0) fail('未找到要替换的原文');
    if (source.indexOf(find,at+1)!==-1) fail('原文不唯一，请增加上下文');
    if (find===text) fail('替换前后相同');
    return {at,end:at+find.length,text};
  }
  async function run(steps,start,execute,stopped,one=false) {
    let index=start;
    while (index<steps.length && !stopped()) {
      await execute(steps[index],index);
      index++;
      if (one) break;
    }
    return index;
  }
  // Consecutive supported operations, grouped by role and task. A model turn,
  // commit, failure or an unsupported tool breaks the pair.
  const codes={open:'O',search:'S',format:'F',replace:'R',check:'C'};
  const signature=steps=>steps.map(s=>codes[s.op]).join('');
  const sequenceLabel=code=>Array.from(code,c=>tools[Object.keys(codes).find(k=>codes[k]===c)]?.label||'?').join(' → ');
  function suggest(rows) {
    const pairs=new Map();let prev=null;
    for(const r of rows) {
      const op=r.kind==='tool' && r.ok && (r.name==='search_code'||r.name==='search'?'search':
        r.name==='mem_read'||r.name==='open'?'open':r.name==='zan_check'?'check':null);
      if(!op){prev=null;continue}
      if(prev && prev.op!==op && prev.task===r.task && prev.role===r.role && r.at>=prev.at && r.at-prev.at<=120000){
        const steps=[prev.op,op].map(key=>key==='open'?{op:key,path:'${file}',line:1,column:1}:
          key==='search'?{op:key,query:'${symbol}',minHits:1}:{op:key});
        const key=signature(steps);
        const item=pairs.get(key)||{count:0,doc:{version:1,name:sequenceLabel(key),steps}};
        item.count++;pairs.set(key,item);
      }
      prev={op,task:r.task,role:r.role,at:r.at};
    }
    return [...pairs.values()].filter(p=>p.count>=2).sort((a,b)=>b.count-a.count);
  }
  function summarize(rows) {
    let tokens=0, estimated=0, calls=0, cached=0, failed=0, local=0, commits=0;
    const stats=new Map(),runs=new Map();
    for(const row of rows) {
      if(row.kind==='commit'){commits++;continue}
      if(row.kind==='run'){
        if(!/^[OSFRC]{1,50}$/.test(row.name))continue;
        const v=runs.get(row.name)||{count:0,passed:0,ms:0,stops:new Map()};
        v.count++;
        if(row.ok){v.passed++;v.ms+=Number(row.ms)||0}
        else {const step=Number(row.completed)+1;v.stops.set(step,1+(v.stops.get(step)||0))}
        runs.set(row.name,v);continue;
      }
      if(!row.ok) failed++;
      if(row.kind==='model') {
        calls++; cached+=Number(row.cached)||0;
        if(row.estimated) estimated+=Number(row.tokens)||0; else tokens+=Number(row.tokens)||0;
      }
      if(row.role==='local') local++;
      const key=`${row.role} · ${row.name}`;
      const v=stats.get(key)||{key,count:0,failed:0,ms:0};
      v.count++; v.ms+=Number(row.ms)||0; if(!row.ok)v.failed++;
      stats.set(key,v);
    }
    return {calls,tokens,estimated,cached,failed,commits,local,runs,stats:[...stats.values()].sort((a,b)=>b.count-a.count)};
  }
  // Graph follow-ups resend the assembled messages. Prior observations can also
  // be included in later turns. Neither event performs another file read.
  function contextRuns(rows) {
    const groups=new Map();
    for(const row of rows) {
      if(!groups.has(row.run))groups.set(row.run,{rows:[],reads:0,repeated:0,reused:0});
      const group=groups.get(row.run);
      group.rows.push(row);
      if(row.graph)continue;
      for(const p of row.parts)if(p.kind==='read' && !p.carried){
        group.reads++;
        if(p.repeat)group.repeated++;
        if(p.reused)group.reused++;
      }
    }
    for(const group of groups.values())group.usage=summarize(group.rows);
    return groups;
  }
  const api=Object.freeze({contextRuns,tools,validate,compile,variables,uniqueChange,run,summarize,signature,sequenceLabel,suggest});
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.ZanWorkflow=api;
})(globalThis);
