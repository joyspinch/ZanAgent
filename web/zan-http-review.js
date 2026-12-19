// A review belongs to one solution and one HTTP method/path. Never save source text.
(function(global) {
  'use strict';
  const labels={matched:'静态匹配',multiple:'多个候选',verb:'方法不同',missing:'未找到服务端',unused:'未找到请求',lost:'本次未找到接口'};
  const sites=r=>[...r.servers,...r.clients];
  const location=s=>`${s.project}/${s.path}:${s.line}:${s.column}`;
  const identity=s=>JSON.stringify([s.project,s.path,s.role,s.line,s.column,s.verb,s.label]);
  const models=r=>r.fields?.rows.filter(row=>row.model).map(row=>row.model) || [];
  const dependencies=r=>{
    const linked=models(r);
    return [...linked,...new Set(linked.flatMap(m=>m.database || []))];
  };
  const sources=r=>[...sites(r),...dependencies(r)];
  const participants=r=>[...sources(r),...(r.links||[])];
  const fileKey=s=>s.project+'\n'+s.path;
  // HTTP sites are already refreshed by tracked URL. Only retain additional file dependencies here.
  const trackedFiles=r=>[...new Set([...dependencies(r),...(r.links||[])].map(fileKey))];
  const evidence=r=>[...participants(r),...r.alternatives.flatMap(other=>other.servers)];
  const version=r=>JSON.stringify([r.state,!!r.fields?.limited,!!r.linksLimited,evidence(r).map(s=>identity(s)+'|'+s.digest+'|'+!!s.dirty).sort()]);
  const eligible=(route,project,canWrite)=>[...new Set(participants(route).filter(s=>s.role!=='document'&&s.project===project && canWrite(s.path)).map(s=>s.path))];
  const linkLabel=s=>s.role==='document'?`${s.label}${s.field?' · '+s.field:''}${s.mismatch?' · 未见同名写入':''}`:
    s.target?`${s.label} · ${s.target}`:s.label;
  function fieldGaps(route,partial=false,query='') {
    if (!query || partial || route?.state!=='matched' || !route.fields?.complete ||
        route.fields.limited || route.linksLimited) return [];
    const rows=route.fields.rows.filter(item=>item.write && global.ZanHttpFields.matchName(item.name,query));
    // A spelling query that maps to multiple actual outputs is ambiguous.
    // Leave it for the ordinary field review instead of inventing a gap.
    if (rows.length!==1 || !route.clients?.length) return [];
    const row=rows[0], wrapped=!!row.write.site.response.prefix;
    const excluded=new Set(row.reads.map(read=>fileKey(read.site))), candidates=new Map();
    // Accumulate before deciding. A later call in the same file may read the
    // field or access it dynamically, even if the first call only reads name.
    for (const site of route.clients) {
      const key=fileKey(site);
      if (site.unresolvedFields || (wrapped && site.unresolvedData) || !site.reads?.length) excluded.add(key);
      if (!candidates.has(key) && site.reads?.some(f=>wrapped?f.name.startsWith('data.'):!f.name.includes('.')))
        candidates.set(key,site);
    }
    for (const key of excluded) candidates.delete(key);
    return [...candidates.values()].map(site=>({...site,output:row}));
  }
  const gapText=site=>{
    const {name,write}=site.output;
    const output=location({...write.site,line:write.field.line,column:write.field.column});
    return `请求 ${location(site)} 所在文件未见直接读取 ${name}，输出位于 ${output}。`;
  };
  function connect(routes,links,limited=new Set()) {
    const files=new Map(),urls=new Map();
    for(const link of links) {
      const map=link.target?files:urls,key=link.target?link.project+'\n'+link.target:link.verb+' '+link.url;
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(link);
    }
    let remaining=16384;
    for(const route of routes) {
      route.links=[];route.linksLimited=false;
      if(!remaining){route.linksLimited=true;continue;}
      const owners=new Map(),projects=new Map();
      for(const site of sources(route)) {
        if(limited.has(site.project))route.linksLimited=true;
        if(!projects.has(site.project))projects.set(site.project,site);
        if(!owners.has(fileKey(site)))owners.set(fileKey(site),site);
      }
      const response=route.servers.length===1&&route.servers[0].response;
      const written=new Set(route.fields.rows.filter(r=>r.write).map(r=>r.name));
      function append(link,anchor) {
        if(!remaining||route.links.length>=64){route.linksLimited=true;return false;}
        const mismatch=!!(link.field&&response?.prefix==='data'&&!written.has(link.field));
        route.links.push({...link,anchor,mismatch});remaining--;
        return true;
      }
      for(const link of urls.get(route.key)||[]) {
        const anchor=projects.get(link.project);
        if(anchor&&!append(link,anchor))break;
      }
      outer:for(const [key,anchor] of owners) {
        for(const link of files.get(key)||[])if(!append(link,anchor))break outer;
      }
      route.links.sort((a,b)=>Number(b.mismatch)-Number(a.mismatch));
    }
    return routes;
  }
  function create() {
    const tracked=new Map();
    function track(route) {
      if (!tracked.has(route.key) && tracked.size<64)
        tracked.set(route.key,{version:version(route),files:trackedFiles(route),count:sites(route).length,done:new Set(),changed:false});
      return tracked.get(route.key);
    }
    function invalidate(key) {
      const item=tracked.get(key);
      if (item) { item.done.clear(); item.changed=true; item.unverified=false; }
    }
    function setVerified(key,verified) {
      const item=tracked.get(key);
      if (item) item.unverified=!verified;
    }
    const hasCompleted=()=>[...tracked.values()].some(item=>item.count && item.done.size===item.count);
    // Keep the selected detail and its controls intact, but do not advertise a
    // completed sibling once a verified walk has disproved its old snapshot.
    function flagStale(routes) {
      const completed=new Set();
      for (const [key,item] of tracked)
        if (item.count && item.done.size===item.count) completed.add(key);
      if (completed.size) {
        for (const route of routes)
          if (completed.has(route.key) && tracked.get(route.key).version===version(route)) completed.delete(route.key);
        for (const key of completed) setVerified(key,false);
      }
      return completed;
    }
    function reconcile(routes) {
      const index=new Map(routes.map(r=>[r.key,r])), lost=[];
      for (const [key,item] of tracked) {
        const route=index.get(key), next=route?version(route):'';
        item.count=route?sites(route).length:0;
        item.unverified=false;
        if (item.version!==next) {
          item.version=next; item.files=route?trackedFiles(route):[];
          invalidate(key);
        }
        if (!route) lost.push({key,state:'lost',servers:[],clients:[],alternatives:[]});
      }
      return routes.concat(lost);
    }
    function status(route,partial) {
      const item=tracked.get(route.key);
      if (!item) return null;
      const count=route.servers.length+route.clients.length;
      const pending=!!item.unverified || partial || !!route.fields?.risks || !!route.fields?.limited || route.linksLimited || route.links?.some(s=>s.mismatch) || route.state!=='matched' || item.done.size<count || participants(route).some(s=>s.dirty);
      return {pending,count,done:item.done.size,changed:item.changed,unverified:!!item.unverified};
    }
    function mark(route,site,done) {
      const item=tracked.get(route.key);
      if (!item || site.dirty || dependencies(route).some(m=>m.dirty) || !sites(route).includes(site)) return;
      if (done) item.done.add(identity(site)); else item.done.delete(identity(site));
      item.unverified=false;
      item.changed=false;
    }
    const checked=(route,s)=>!!tracked.get(route.key)?.done.has(identity(s));
    function summary(route,partial,project='',fieldQuery='') {
      const state=status(route,partial);
      const lines=[`请核对 ${route.key} 的前后端调用关系和改动影响。以下为本地静态匹配，${labels[route.state]}${partial?'，结果不完整':''}。路径相对总目录，仅供参考。`];
      if (project) lines.push(`活动项目为 ${project}。以上为创建草稿时的快照，请核对当前源码。仅修改必改文件。其他项目的位置只作参考，请列出需另行核对的项目与原因。`);
      if (state) lines.push(`手动核对 ${state.done}/${state.count} 处${state.pending?'，仍需核对':''}，不代表联调通过。`);
      // Cover distinct projects before spending the remaining budget on repeated calls.
      const seen=new Set(), first=[], rest=[];
      for (const s of [...sites(route),...route.alternatives.flatMap(other=>other.servers)]) {
        const key=s.project+'\n'+s.verb+'\n'+s.role;
        (seen.has(key)?rest:first).push(s); seen.add(key);
      }
      let budget=8000, included=0;
      const clean=line=>line.replace(/[\x00-\x1f\u2028\u2029]/g,' ');
      const gaps=fieldGaps(route,partial,fieldQuery);
      if (gaps.length) {
        lines.push('以下字段线索仅供只读核对，请确认实际取值方式，不扩大修改范围。');
        let count=0;
        for (const site of gaps) {
          const text=clean(gapText(site)), size=new TextEncoder().encode(text).length+1;
          if (count===6 || budget-size<6200) break;
          lines.push(text);budget-=size;count++;
        }
        if (count<gaps.length) lines.push(`另有 ${gaps.length-count} 个消费者文件请在接口面板核对。`);
      }
      const fields=route.fields;
      if (fields?.risks) {
        lines.push(`响应字段静态核对有 ${fields.risks} 项待确认，请按实际返回验证。`);
        let count=0;
        for (const row of fields.rows) {
          if (!row.risk || count>=6) break;
          const where=entry=>`${entry.site.project}/${entry.site.path}:${entry.field.line}:${entry.field.column}`;
          const read=row.reads.find(r=>row.type && r.field.type && r.field.type!==row.type) ||
            row.reads.find(r=>r.field.defaulted) || row.reads[0];
          const text=clean(`${row.name} · ${row.reason}`+(read?` · 读 ${read.field.type?read.field.type+' ':''}${where(read)}`:'')+
            (row.write?` · 写 ${row.type} ${where(row.write)}`:'')+
            (row.candidate?` · 候选写入 ${where(row.candidate.write)}，请核对实际响应`:'')+
            (row.defaulted?' · 存在默认值，需验证缺字段时的行为':''));
          const size=new TextEncoder().encode(text).length+1;
          if (budget-size<5200) break;
          lines.push(text);budget-=size;count++;
        }
        if (count<fields.risks) lines.push(`另有 ${fields.risks-count} 项字段待核对。`);
      }
      let linked=0;
      for (const {model,name} of fields?.rows || []) {
        if (!model) continue;
        const text=clean(`${name} 来自 ${model.label}${model.type?' · '+model.type:''} ${location(model)}`+
          global.ZanHttpModels.annotation(model)+(model.dirty?'（未保存）':''));
        const size=new TextEncoder().encode(text).length+1;
        if (linked===6 || budget-size<3600) {lines.push('其余实体位置请在接口面板核对。');break;}
        lines.push(text);budget-=size;linked++;
      }
      // Keep the conflicting bindings visible even when earlier fields have many SQL references.
      const important=new Set((fields?.rows || []).filter(row=>row.model?.dbConflict)
        .flatMap(row=>row.model.database.filter(use=>use.slot || use.label==='结果赋值').slice(0,2)));
      const database=[...new Set([...important,...dependencies(route).filter(s=>s.role==='database')])];
      if (database.length) {
        lines.push('同项目数据库引用，需核对实际调用和迁移状态。实体操作未确认具体列。');
        let count=0;
        for (const use of database) {
          const text=clean(`${global.ZanHttpDatabase.describe(use)} ${location(use)}${use.dirty?'（未保存）':''}`);
          const size=new TextEncoder().encode(text).length+1;
          if (count>=8 || budget-size<2600) break;
          lines.push(text);budget-=size;count++;
        }
        if (count<database.length) lines.push(`另有 ${database.length-count} 处数据库引用请在面板核对。`);
      }
      if (fields?.limited) lines.push('字段分析到达上限，请检查其余读写。');
      if(route.links?.length) {
        lines.push('关联测试和文档仅供核对，尚未验证断言或执行结果。');
        let count=0;
        for(const link of route.links) {
          const text=clean(`${linkLabel(link)} ${location(link)}${link.dirty?'（未保存）':''}`);
          const size=new TextEncoder().encode(text).length+1;
          if(count>=6||budget-size<1600)break;
          lines.push(text);budget-=size;count++;
        }
        if(count<route.links.length)lines.push(`其余 ${route.links.length-count} 处请在接口面板核对。`);
      }
      if(route.linksLimited)lines.push('测试与文档关联未查完。');
      for (const s of [...first,...rest]) {
        if (included===18) break;
        const alt=s.verb!==route.verb;
        const role=alt?'其他方法 '+s.verb:s.role==='server'?'定义':'请求';
        const tag=s.dirty?'未保存':alt?'仅核对':state?(checked(route,s)?'已核对':'待核对'):'';
        const line=clean(`${role} ${s.label} @ ${location(s)}${tag?'（'+tag+'）':''}`);
        const size=new TextEncoder().encode(line).length+1;
        if (size>budget) continue;
        lines.push(line); budget-=size; included++;
      }
      const omitted=first.length+rest.length-included;
      if (omitted) lines.push(`另有 ${omitted} 处位置已省略，请在接口面板核对。`);
      return lines.map(clean).join('\n');
    }
    const paths=()=>new Set([...tracked.keys()].map(key=>key.slice(key.indexOf(' ')+1)));
    const files=()=>new Set([...tracked.values()].flatMap(item=>item.files));
    return {track,paths,files,untrack:key=>tracked.delete(key),clear:()=>tracked.clear(),size:()=>tracked.size,
      reconcile,invalidate,setVerified,hasCompleted,flagStale,mark,checked,status,summary};
  }
  global.ZanHttpReview={create,labels,sites,models,dependencies,participants,fileKey,location,version,eligible,evidence,connect,linkLabel,fieldGaps,gapText};
})(window);
