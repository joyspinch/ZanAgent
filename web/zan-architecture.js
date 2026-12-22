// This projection uses only declaration identities and resolved sites from the local index.
(function(global) {
  'use strict';
  const name=s=>`${s.owner}.${s.name}${s.signature || ''}`;
  const loc=s=>`${s.path}:${s.line}:${s.column}`;
  const compare=(a,b)=>a<b?-1:a>b?1:0;
  const rank=(a,b)=>b.incoming.length-a.incoming.length || b.outgoing.length-a.outgoing.length || compare(a.label,b.label) || compare(a.path,b.path);
  const limit=4600;

  // Prefer explicit signatures. Never silently select the hottest of several overloads.
  function focus(model,query,point) {
    const q=query.replace(/\\/g,'/');
    const tokens=new Set(q.match(/[A-Za-z_$\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_$\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_$\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_$\u4e00-\u9fff\u3400-\u4dbf]*)*/g) || []);
    const files=model.nodes.filter(n=>{
      const at=q.indexOf(n.path);
      return at>=0 && (!at || !/[\w./-]/.test(q[at-1])) && !/[\w.-]/.test(q[at+n.path.length] || '');
    });
    const candidates=files.length ? files : model.nodes.filter(n=>tokens.has(n.label));
    const members=(candidates.length?candidates:model.nodes).flatMap(n=>n.members);
    const exact=[],qualified=[],shortExact=[],simple=[];
    const explicit=new Set(),signatures=new Set();
    const normalize=s=>s.replace(/\s*([(),])\s*/g,'$1');
    for (const [,id,args] of q.matchAll(/([A-Za-z_$\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_$\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_$\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_$\u4e00-\u9fff\u3400-\u4dbf]*)*)\s*(\([^()]*\))/g)) {
      explicit.add(id);signatures.add(id+normalize(args));
    }
    for (const s of members) {
      const id=s.owner+'.'+s.name;
      if (tokens.has(id)) {
        if (signatures.has(id+normalize(s.signature))) exact.push(s);
        qualified.push(s);
      } else if (tokens.has(s.name)) {
        if (signatures.has(s.name+normalize(s.signature))) shortExact.push(s);
        simple.push(s);
      }
    }
    if (exact.length) return {matches:exact};
    if (qualified.length) return {matches:qualified,unconfirmed:qualified.some(s=>explicit.has(s.owner+'.'+s.name))};
    if (shortExact.length) return {matches:shortExact};
    if (simple.length) return {matches:simple,unconfirmed:simple.some(s=>explicit.has(s.name))};
    if (explicit.size) return {unconfirmed:true};
    if (candidates.length) return {files:candidates};
    const rel=global.ZanRelations, hit=rel.at(point)?.symbol;
    const method=model.methods.has(hit)?hit:rel.methodAt(point);
    if (model.methods.has(method)) return {matches:[method]};
    return {files:model.nodes.filter(n=>n.path===point?.path)};
  }

  function summarize({query='',point,dirty=[],indexing=false}={}) {
    const snapshot=global.ZanRelations.projectCalls();
    if (!snapshot.paths.length) return '';
    const files=global.ZanProjectMap.build(snapshot,'file');
    const methods=global.ZanProjectMap.build(snapshot,'method');
    const target=focus(files,query,point);
    const terms=new Set(query.match(/[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)*/g) || []);
    const hit=!query && global.ZanRelations.at(point)?.symbol;
    const named=({symbol:s})=>terms.has(name(s)) || hit===s;
    const fields=snapshot.slots.filter(named), members=snapshot.members.filter(named);
    const matches=target.matches || [], selected=target.files || [];
    const hot=methods.nodes.filter(n=>n.incoming.length).sort(rank);
    const changed=new Set(dirty.filter(p=>snapshot.paths.includes(p)));
    let text='',omitted=false;
    function line(value) {
      const clean=value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,' ');
      if (text.length+clean.length+1>limit-50) {omitted=true;return false}
      text+=clean+'\n';return true;
    }
    function take(list,count,format) {
      if (list.length>count) omitted=true;
      for(const item of list.slice(0,count)) line(format(item));
    }
    line(`Zan 静态调用图 · ${indexing?'索引中，结果不完整':'编辑器索引快照'} · ${files.fileCount} 个文件 · ${methods.nodes.length} 个方法`);
    line(`已解析 ${files.count} 处调用，跨文件 ${files.count-files.localCount}，直接递归 ${methods.localCount}。未解析候选 ${files.unresolved}，未推断目标。`);
    if (snapshot.lambdaArgumentCount) line(`另有 ${snapshot.lambdaArgumentCount} 处工程方法调用位于实参 Lambda 内，单列为委托关系，不计入直接调用路径和热度。`);
    line('箭头从调用方指向被调方。位置为文件:行:列（从 1 开始，UTF-16 列）。热度按静态调用位置计，不代表运行次数或耗时。');
    if (files.external) {
      const totals=new Map();
      for (const c of snapshot.external) totals.set(c.library,(totals.get(c.library)||0)+1);
      line(`另有 ${files.external-files.builtinCount} 处库调用、${files.builtinCount} 处内建调用，不计入工程热度及调用链。`);
      take([...totals].sort((a,b)=>b[1]-a[1]),6,([lib,n])=>`  ${lib} ×${n}`);
    }
    if (changed.size) {
      line(`含 ${changed.size} 个未保存文件，可能与磁盘或工具读取结果不同`);
      take([...changed].sort(),3,p=>'  '+p);
    }
    let center=null;
    function describeCallbacks(items) {
      if (!items.length) return;
      line(`【事件与委托】${items.length} 处，字段按声明汇总。传入回调不代表已执行，不能确定执行顺序。`);
      take(items,6,c=>`  ${c.kind}${c.field ? ' · '+name(c.field) : ''} · ${name(c.method)} @ ${loc(c.site)}${c.handler?' · 关联方法 '+name(c.handler)+' @ '+loc(c.handler):''}`);
    }
    function describeAccesses(edges) {
      if (!edges?.length) return;
      const label={read:'读取',write:'写入',readWrite:'读写'};
      const writes=edges.filter(e=>e.site.access!=='read');
      line(`【字段和属性访问】${edges.length} 处，其中 ${writes.length} 处可能写入。按声明汇总，未区分对象实例。`);
      take([...writes,...edges.filter(e=>e.site.access==='read')],5,({site,caller,callee})=>
        `  ${label[site.access]} ${name(callee)} · ${name(caller)} @ ${loc(site)}`);
    }
    if (members.length && !target.unconfirmed) {
      take(members,4,f=>`【字段或属性】${name(f.symbol)} @ ${loc(f.symbol)}`);
      if (members.length===1) describeAccesses(members[0].memberRefs);
      else line('同名成员请按路径消歧。');
    } else if (fields.length && !target.unconfirmed && !matches.some(m=>terms.has(name(m)))) {
      take(fields,4,f=>`【委托字段】${name(f.symbol)} @ ${loc(f.symbol)}`);
      if (fields.length===1) describeCallbacks(fields[0].callbacks);
      else line('同名字段请按路径消歧。');
    } else if (target.unconfirmed) {
      line('【待核对】没有匹配的完整签名。参数表达式不能直接当成参数类型，以下同名声明仅供核对。');
      take(matches,6,s=>`  ${name(s)} @ ${loc(s)}`);
    } else if (matches.length===1) {
      center=methods.methods.get(matches[0]);
      line(`【焦点】${center.label} 定义于 ${loc(center.symbol)}`);
      line(`传入 ${center.incoming.length} 处 · 传出 ${center.outgoing.length} 处 · 直接递归 ${center.local.length} 处`);
      take(center.local,2,c=>'  递归调用于 '+loc(c.site));
      describeCallbacks(center.callbacks);
      describeAccesses(snapshot.methods.find(m=>m.symbol===center.symbol)?.accesses);
    } else if (matches.length>1) {
      line(`【多个匹配】共 ${matches.length} 个声明，需按签名和路径区分`);
      take(matches,6,s=>`  ${name(s)} @ ${loc(s)}`);
    } else if (selected.length) {
      line(`【文件】${selected.length>1?'多个匹配，请核对路径':''}`);
      take(selected,4,n=>`  ${n.path} · ${n.members.length} 个方法 · 跨文件传入 ${n.incoming.length} / 传出 ${n.outgoing.length} · 文件内 ${n.local.length}`);
      if (selected.length===1) {
        center=selected[0];
        take(center.members.map(s=>methods.methods.get(s)).sort(rank),5,n=>`  ${n.label} @ ${loc(n.symbol)}`);
      }
    }
    const bySites=(x,y)=>y.sites.length-x.sites.length || compare(x.a.path,y.a.path) || compare(x.b.path,y.b.path) || compare(x.a.label,y.a.label) || compare(x.b.label,y.b.label);
    if (center) {
      if (center.external.length) {
        line(`【焦点使用的库与内建方法】${center.external.length} 处，仅列工程内调用位置`);
        take(global.ZanProjectMap.libraryGroups(center.external),5,g=>`  ${g.label} ×${g.sites.length}，调用于 ${loc(g.sites[0].site)}`);
      }
      const incoming=[...center.from].map(a=>a.to.get(center)).sort(bySites);
      const outgoing=[...center.to.values()].sort(bySites);
      // Show a contiguous upstream example even when the focus has no outgoing edges.
      if (center.symbol) {
        const prev=incoming[0]?.a, next=outgoing[0]?.b;
        const before=prev && [...prev.from].find(n=>n!==center && n!==next);
        const after=next && [...next.to.keys()].find(n=>n!==center && n!==prev && n!==before);
        const path=[before,prev,center,next,after].filter(Boolean);
        if (path.length>=3 && new Set(path).size===path.length) {
          line('【调用链示例】'+path.map((n,i)=>i?` → ${n.label}（调用于 ${loc(path[i-1].to.get(n).sites[0].site)}）`:n.label).join(''));
        }
      }
      function describe(edge) {
        const {caller,callee}=edge.sites[0];
        // File edges can aggregate unrelated methods. Attribute counts only to the file pair.
        const pair=center.symbol?`${name(caller)} → ${name(callee)}`:`${edge.a.path} → ${edge.b.path}`;
        const example=center.symbol?'':`，例 ${name(caller)} → ${name(callee)}`;
        const other=caller===center.symbol?callee:caller;
        return `  ${pair} ×${edge.sites.length}${example}，调用于 ${edge.sites.slice(0,2).map(c=>loc(c.site)).join('、')}${center.symbol?'，关联定义 '+loc(other):''}`;
      }
      for (const [group,label] of [[incoming,'上游'],[outgoing,'下游']]) if (group.length) {
        line(`【${label}】${group.length} 个${center.symbol?'方法':'文件'}，每组最多列两处调用`);
        take(group,5,describe);
      }
    }
    const mains=methods.nodes.filter(n=>n.symbol.name==='Main' && n.symbol.modifiers.includes('static'));
    if (mains.length) {
      line('【入口候选】静态 Main 声明');
      take(mains,3,n=>`  ${n.label} @ ${loc(n.symbol)}`);
    }
    if (files.edges.length) {
      line(`【跨文件调用】共 ${files.edges.length} 组，按位置数排序`);
      take(files.edges.sort(bySites),7,e=>`  ${e.a.path} → ${e.b.path} ×${e.sites.length}，例 ${name(e.sites[0].caller)} → ${name(e.sites[0].callee)} @ ${loc(e.sites[0].site)}`);
    }
    if (hot.length) {
      line('【静态热点】按传入位置数排序，排除直接递归');
      take(hot,5,n=>`  ${n.incoming.length} 处 · ${n.label} @ ${loc(n.symbol)}`);
    }
    if (!center && !matches.length) {
      line('【文件概览】');
      take(files.nodes.sort(rank),8,n=>`  ${n.path} · ${n.members.length} 个方法`);
    }
    if (omitted) text+='部分条目已省略，未列出不代表不存在。';
    return text.trimEnd();
  }
  // Flat triples keep the local RPC small. Never serialize parser tokens, source
  // text, Monaco buffers or model inputs. Only complete tables can be queried.
  function queryIndex(dirty=[]) {
    const snapshot=global.ZanRelations.projectCalls();
    const methods=[...snapshot.methods,...snapshot.slots,...snapshot.members];
    if (!methods.length) return {error:'没有已索引的 Zan 方法'};
    if (methods.length>20000) return {error:'声明数超过本地查询上限'};
    const ids=new Map(methods.map(({symbol},i)=>[symbol,i]));
    const links=list=>list.filter(s=>ids.has(s)).map(s=>ids.get(s));
    const sites=(list,key)=>{
      const result=[];
      for (const edge of list) {
        const id=ids.get(edge[key]);
        if (id!==undefined) result.push(id,edge.site.line,edge.site.column);
      }
      return result;
    };
    let resolved=0;
    const architectureIndex=methods.map(({symbol:s,incoming,outgoing,bases,implementations,delegate,callbacks,memberRefs,accesses})=>{
      const row={symbol:name(s),file:s.path,line:s.line,column:s.column};
      if (delegate) row.slot=true;
      if (memberRefs) row.member=true;
      // The peer is a method for a field query, or a field for a method query.
      // Keep these separate from callers/callees and shortest paths.
      const uses=memberRefs || accesses;
      if (uses?.length) row.accesses=uses.flatMap(({site,callee,caller})=>[
        ids.get(memberRefs ? caller : callee),site.line,site.column,site.access==='read'?1:site.access==='write'?2:3]);
      // Flat tuples contain declaration IDs, the operation and a position only.
      const linksForMethod=snapshot.libraryCallbacks?.get(s)?.callbacks || callbacks;
      if (linksForMethod.length) row.callbacks=linksForMethod.flatMap(c=>[
        c.api || c.lambda ? -1 : ids.get(c.field),ids.get(c.method),ids.get(c.handler) ?? -1,c.kind,c.site.line,c.site.column]);
      if (incoming.length) row.callers=sites(incoming,'caller');
      if (outgoing.length) {
        row.callees=sites(outgoing,'callee');
        resolved+=row.callees.length/3;
      }
      if (bases.length) row.bases=links(bases);
      if (implementations.length) row.implementations=links(implementations);
      return row;
    });
    if (new TextEncoder().encode(JSON.stringify(architectureIndex)).length>1500000) return {error:'调用索引超过 1.5 MB'};
    const paths=new Set(snapshot.paths);
    const architectureBuiltins=snapshot.builtinCount || 0, architectureExternal=snapshot.external.length-architectureBuiltins;
    return {architectureIndex,architectureExternal,architectureBuiltins,architectureUnresolved:snapshot.candidates-resolved-snapshot.external.length,
      architectureDirty:new Set(dirty.filter(path=>paths.has(path))).size};
  }
  global.ZanArchitecture={summarize,queryIndex};
})(window);
