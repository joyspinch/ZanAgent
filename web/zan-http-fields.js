// Static JSON evidence only. No inferred properties from DTO names or arbitrary surrounding text.
(function(global) {
  'use strict';
  const id=s=>typeof s==='string' && /^[A-Za-z_$][\w$]{0,79}$/.test(s);
  const key=s=>s && /^(["'])[A-Za-z_][\w-]{0,79}\1$/.test(s)?s.slice(1,-1):'';
  const primitive=s=>['number','boolean','string'].includes(s)?s:'';
  const point=(pos,name,type='')=>({name,type,line:pos.line,column:pos.column});
  const put=new Map([['PutInt','number'],['PutDouble','number'],['PutStr','string'],['PutBool','boolean'],['Put','']]);
  function literalType(s) {
    if (/^\d+(\.\d+)?$/.test(s)) return 'number';
    if (s==='true' || s==='false') return 'boolean';
    return s?.startsWith('"')?'string':'';
  }
  // Only claim an object shape for a single, straight-line builder sent to the actual response.
  function server(tokens,body,base) {
    const {text:t,pair,positions,parts}=tokens;
    const end=pair[body];
    if (t[body]!=='{' || !end || end-body>4096) return null;
    let send,depth=0;
    for(let i=body+1;i<end;i++) {
      if (t[i]==='{') depth++;
      if (t[i]==='}') depth--;
      if (!['Json','Ok','OkMsg'].includes(t[i]) || t[i+1]!=='(') continue;
      const http=base==='HttpResponse';
      if (depth || send || t[i-1]!=='.' || t[i-2]!== (http?'HttpResponse':'this') ||
          (http && (t[i-3]!=='return' || t[i]!=='Json')) || (!http && !['{',';','}'].includes(t[i-3]))) return null;
      if (t[i]!=='Json' && !['ApiController','Controller'].includes(base)) return null;
      const close=pair[i+1];
      if (!close || close>=end || t[close+1]!==';') return null;
      const args=parts(i+2,close);
      if (args.length!==(t[i]==='OkMsg'?2:1)) return null;
      const [a,b]=args.at(-1);
      if (b-a!==5 || !id(t[a]) || t.slice(a+1,b).join('')!=='.ToJson()') return null;
      send={name:t[a],start:http?i-3:i-2,prefix:t[i]==='Json'?'':'data'};
    }
    if (!send) return null;
    let init=-1,writer=false;
    for(let i=body+1;i<send.start;i++) {
      if (t[i]==='{') { if (!pair[i]) return null; i=pair[i];continue; }
      if (t[i]!==send.name || t[i+1]!=='=' || !['{',';','}'].includes(t[i-2])) continue;
      const expr=t.slice(i+2,i+7).join('');
      if (init>=0) return null;
      if (['JsonValue','var'].includes(t[i-1]) && expr==='JsonValue.NewObject()' && t[i+7]===';') init=i+8;
      if (['JsonWriter','var'].includes(t[i-1]) && expr==='newJsonWriter();') {init=i+7; writer=true;}
    }
    if (init<0) return null;
    const fields=new Map();
    let opened=false, closed=false, resolve;
    for(let i=init;i<send.start;i++) {
      if (['{','}','if','else','switch','while','for','foreach','return','=>'].includes(t[i])) return null;
      if (t[i]!==send.name) continue;
      const method=t[i+2], close=pair[i+3];
      if (closed || t[i-1]!==';' || t[i+1]!=='.' || t[i+3]!=='(' || !close || close>=send.start || t[close+1]!==';') return null;
      if (writer && !opened && method==='WriteStartObject' && close===i+4) {opened=true;continue;}
      if (writer && opened && method==='WriteEndObject' && close===i+4) {closed=true;continue;}
      if (writer?(!opened || !['WriteProperty','WriteRawProperty','WriteNullProperty'].includes(method)):!put.has(method)) return null;
      const args=parts(i+4,close), name=key(t[i+4]);
      if (!name || fields.has(name) || fields.size>=96 || args.length!==(method==='WriteNullProperty'?1:2) || args[0][1]!==i+5) return null;
      const type=put.get(method) || (method==='WriteProperty' && args[1][1]===args[1][0]+1?literalType(t[args[1][0]]):'');
      const field=point(positions[i+4],name,type);
      if (args[1] && args[1][1]-args[1][0]===3 && method!=='WriteRawProperty') {
        const at=args[1][0];
        if (id(t[at]) && t[at+1]==='.' && id(t[at+2])) {
          resolve ??= global.ZanHttpModels.bindings(tokens,body,base!=='HttpResponse');
          const owner=resolve(t[at],i);
          if (owner) field.origin={owner,member:t[at+2],writer:method==='WriteProperty'};
        }
      }
      fields.set(name,field);
    }
    if (writer && !closed) return null;
    return {prefix:send.prefix,fields:[...fields.values()]};
  }

  function remember(site,field,fallback=false) {
    if (fallback) field.defaulted=true;
    if (!site.reads) site.reads=[];
    if (site.reads.length<96) site.reads.push(field);
    else site.limited=true;
  }
  // At parse time the response may still be either Json(body) or Ok({data:body}).
  // Passing a leaf to a helper is safe. Passing the envelope or payload is not.
  function uncertain({site,path}) {
    if (!path?.length) site.unresolvedFields=true;
    else if (path.length===1 && path[0]==='data') site.unresolvedData=true;
  }
  // Zan.Net verb helpers return a string. Require a direct Parse of that response before following accessors.
  const getters=new Map([['Str','string'],['Int','number'],['Long','number'],['Double','number'],['Bool','boolean'],
    ['Get',''],['PathInt','number'],['PathStr','string'],['PathGet','']]);
  function zanClients({text:t,pair,positions},calls) {
    const locals=new Map(), blocks=[];
    function bind(name,value) {
      const old=locals.get(name);
      if (blocks.length) blocks.at(-1).push(()=>old?locals.set(name,old):locals.delete(name));
      if (value) locals.set(name,value); else locals.delete(name);
    }
    function read(value,start) {
      let {site,path}=value, end=start;
      while (path.length<2 && t[end]==='.' && getters.has(t[end+1]) && t[end+2]==='(' && pair[end+2]>end) {
        const fn=t[end+1], at=end+3, close=pair[end+2], type=getters.get(fn);
        if (type?t[at+1]!==',':close!==at+1) {uncertain({site,path});return null;}
        const name=fn.startsWith('Path') && /^"[A-Za-z_]\w{0,79}\.[A-Za-z_]\w{0,79}"$/.test(t[at])?t[at].slice(1,-1):key(t[at]);
        if (!name) {
          uncertain({site,path});
          return null;
        }
        path=path.concat(name.split('.'));
        if (path.length>2) return null;
        remember(site,point(positions[at],path.join('.'),type),!!type);
        if (type) return null;
        end=close+1;
      }
      if (t[end]===';') return {site,path};
      uncertain({site,path});
      return null;
    }
    for(let i=0;i<t.length;i++) {
      if (t[i]==='{') {blocks.push([]);continue;}
      if (t[i]==='}') {for(const undo of (blocks.pop() || []).reverse()) undo();continue;}
      if ([';','{','}'].includes(t[i-1]) && id(t[i]) && id(t[i+1]) && t[i+2]==='=') {
        const a=i+3;
        let value=null;
        if (['string','var'].includes(t[i]) && t[a]==='await') {
          const call=calls.get(a+1);
          if (call && t[call.end]===';') value={site:call.site,raw:true};
        }
        if (['JsonValue','var'].includes(t[i])) {
          if (t[a]==='JsonValue' && t[a+1]==='.' && ['Parse','ParseLenient'].includes(t[a+2]) && t[a+3]==='(') {
            const at=a+4, end=pair[a+3], call=t[at]==='await'?calls.get(at+1):null;
            const raw=locals.get(t[at]);
            const site=call && call.end===end?call.site:raw?.raw && at+1===end?raw.site:null;
            if (site && t[end+1]===';') value={site,path:[]};
          } else if (locals.get(t[a])?.path) {
            value=read(locals.get(t[a]),a+1);
          }
        }
        if (!['JsonValue','var'].includes(t[i]) && locals.get(t[a])?.path) read(locals.get(t[a]),a+1);
        bind(t[i+1],value);
        i=t[a]==='{'?a-1:a;
        continue;
      }
      if (!locals.has(t[i]) || t[i-1]==='.') continue;
      if (t[i+1]==='=' && t[i+2]!=='=') locals.delete(t[i]);
      else if (locals.get(t[i]).path) read(locals.get(t[i]),i+1);
    }
  }
  function member(t,i) {
    if (t[i]==='?.' && t[i+1]==='[') i++;
    if (['.','?.'].includes(t[i]) && id(t[i+1])) return {name:t[i+1],at:i+1,end:i+2};
    if (t[i]==='[' && key(t[i+1]) && t[i+2]===']') return {name:key(t[i+1]),at:i+1,end:i+3};
    return null;
  }
  // Follow const bindings within this block only. Do not follow callbacks, arbitrary helpers or casts.
  function clients({text:t,pair,positions,parts},calls) {
    if (!calls.size) return;
    const shapes=new Map();
    for(let i=0;i<t.length;i++) {
      if (!['interface','type'].includes(t[i]) || !id(t[i+1])) continue;
      const body=i+(t[i]==='type'?3:2), fields=new Map(), name=t[i+1];
      if (shapes.has(name) || t[body]!=='{' || !pair[body] || pair[body]-body>512) { shapes.set(name,null); continue; }
      for(let j=body+1;j<pair[body];) {
        const k=t[j++];
        if (t[j]==='?') j++;
        if (!id(k) || t[j++]!==':' || !id(t[j])) { fields.clear();break; }
        fields.set(k,t[j++]);
        if ([',',';'].includes(t[j])) j++;
        else if (j<pair[body] && positions[j].line===positions[j-1].line) { fields.clear();break; }
      }
      shapes.set(name,fields);
    }
    const bindings=new Map(), scopes=[];
    let skipUntil=-1;
    function bind(name,value) {
      const parent=bindings.get(name);
      if (scopes.length) scopes.at(-1).push(()=>parent?bindings.set(name,parent):bindings.delete(name));
      if (value) bindings.set(name,value);else bindings.delete(name);
    }
    // Destructuring reads the original key even with a fallback. Never infer the
    // response type from the fallback, or follow an alias to a fallback object.
    function destructure(open,value,depth=0) {
      if (depth>3 || pair[open]-open>512) {if(value) uncertain(value);bindings.clear();return;}
      for (const [a,b] of parts(open+1,pair[open])) {
        const keyName=id(t[a])?t[a]:key(t[a]);
        const target=t[a+1]===':'?a+2:a;
        const nested=t[target]==='{' && pair[target]>target;
        const after=nested?pair[target]+1:target+1;
        const fallback=t[after]==='=' && after+1<b;
        let next=null;
        if (value && keyName && (after===b || fallback) && (nested || id(t[target]))) {
          if (value.kind==='axios' && keyName==='data') next={...value,kind:'body'};
          if (value.kind==='body' && value.path.length<2) {
            const path=value.path.concat(keyName),shape=shapes.get(value.shape)?.get(keyName);
            next={...value,path,shape};
            remember(value.site,point(positions[a],path.join('.'),primitive(shape)),fallback);
          }
        } else if (value) uncertain(value);
        if (fallback) next=null;
        if (nested) destructure(target,next,depth+1);
        else if (id(t[target])) bind(t[target],next);
        else if (t[a]==='.' && t[a+1]==='.' && t[a+2]==='.' && id(t[a+3])) bind(t[a+3],null);
      }
    }
    function access(value,i) {
      if (!value) return null;
      let {site,kind,path,shape}=value;
      if (kind==='fetch' && member(t,i)) {
        if (t[i]!=='.' || t[i+1]!=='json' || t[i+2]!=='(' || t[i+3]!==')') return null;
        kind='body';i+=4;
      }
      let field=member(t,i);
      if (kind==='axios' && field) {
        if (field.name!=='data') return null;
        kind='body';i=field.end;field=member(t,i);
      }
      while (field && path.length<2) {
        path=path.concat(field.name);i=field.end;
        shape=shapes.get(shape)?.get(field.name);
        const op=t[i];
        if (op==='(' || (op==='=' && t[i+1]!=='=') || (['+','-'].includes(op) && t[i+1]===op) ||
            (['+','-','*','/','%'].includes(op) && t[i+1]==='=')) return null;
        const type=primitive(shape);
        const annotation=t[value.start-1]==='=' && t[value.start-3]===':' && [';',',',')','}'].includes(t[i])?primitive(t[value.start-2]):'';
        const fallback=op==='?' && t[i+1]==='?' && t[i+2]!=='=';
        remember(site,point(positions[field.at],path.join('.'),type || annotation),fallback);
        field=member(t,i);
      }
      if (t[i]==='[' || (t[i]==='?.' && t[i+1]==='[')) uncertain({site,path});
      return {site,kind,path,shape,end:i};
    }
    for(let i=0;i<t.length;i++) {
      if (t[i]==='{') { scopes.push([]);continue; }
      if (t[i]==='}') { for (const undo of (scopes.pop() || []).reverse()) undo();continue; }
      if (t[i]==='=>' || t[i]==='function' || t[i]==='class' || t[i]==='catch') {
        // Avoid resolving a captured or shadowed name across a function boundary.
        for (const value of bindings.values()) uncertain(value);
        bindings.clear();
      }
      if (t[i].startsWith('`') && t[i].includes('${')) {
        // Template expressions are opaque to the tokenizer.
        for (const [word] of t[i].matchAll(/[A-Za-z_$][\w$]*/g))
          if (bindings.has(word)) uncertain(bindings.get(word));
      }
      if (['const','let','var'].includes(t[i])) {
        const name=t[i+1], destructured=name==='{' && pair[i+1]>i+1;
        if (!destructured && !id(name)) continue;
        let eq=destructured?pair[i+1]+1:i+2, declared='';
        if (t[eq]===':' && id(t[eq+1])) {declared=t[eq+1];eq+=2;}
        let value=null;
        if (t[eq]==='=' && t[i]==='const') {
          let start=eq+1;
          const awaited=t[start]==='await';
          if (awaited) start++;
          const wrapped=t[start]==='(' && t[start+1]==='await';
          if (wrapped) start+=2;
          const call=calls.get(start);
          if (call && (awaited || wrapped)) {
            let end=call.end;
            if (wrapped && pair[start-2]===end) end++;
            if (wrapped || !member(t,end)) value=access({...call,path:[],start:eq+1},end);
            if (call.kind==='fetch' && wrapped && !awaited && value?.kind==='body') value=null;
          } else if (bindings.has(t[start])) {
            const bound=bindings.get(t[start]);
            if (bound.kind!=='fetch' || awaited) {
              value=access({...bound,start:eq+1},start+1);
              skipUntil=start;
            }
          }
          if (value && t[value.end] && ![';','}'].includes(t[value.end]) &&
              (positions[value.end].line===positions[value.end-1].line || ['.','?.','[','(','?','|','&'].includes(t[value.end]))) {
            uncertain(value);value=null;
          }
          if (value && declared && value.kind==='body') value.shape=declared;
          if (value) skipUntil=value.end-1;
        }
        if (!destructured) bind(name,value);
        else {
          destructure(i+1,value);
          i=pair[i+1];
        }
        continue;
      }
      if (i<=skipUntil || !bindings.has(t[i]) || ['.','?.'].includes(t[i-1])) continue;
      if (t[i+1]==='=' && t[i+2]!=='=') {bindings.delete(t[i]);continue;}
      const bound=bindings.get(t[i]);
      if (bound.kind!=='fetch') {
        const used=access({...bound,start:i},i+1);
        if (used) uncertain(used);
      }
    }
  }
  // Compare only within one known response. Keep the actual read and write
  // separate: a plausible spelling never makes a missing key a successful read.
  function words(name) {
    if (!/^[a-zA-Z][a-zA-Z0-9]*(?:[_-][a-zA-Z0-9]+)*$/.test(name)) return '';
    return name.replace(/([A-Z]+)([A-Z][a-z])/g,'$1_$2').replace(/([a-z0-9])([A-Z])/g,'$1_$2')
      .replaceAll('-','_').toLowerCase();
  }
  function nameKey(name) {
    if (typeof name!=='string' || !name) return '';
    const parts=name.split('.');
    if (parts.some(part=>!words(part))) return '';
    return parts.map(words).join('.');
  }
  function matchName(name,query) {
    const actual=nameKey(name), wanted=nameKey(query);
    if (!actual || !wanted) return false;
    return actual===wanted || (!wanted.includes('.') && actual.split('.').at(-1)===wanted);
  }
  function alternatives(writes) {
    const index=new Map();
    function keys(name) {
      const split=words(name);
      return split?['case:'+name.toLowerCase(),'words:'+split]:[];
    }
    for (const row of writes) {
      const names=[[row.write.field.name,'输出键']];
      if (row.model) {
        names.push([row.model.label.split('.').at(-1),'实体成员']);
        if (row.model.mapping) names.push([row.model.mapping.split('.').at(-1),'列标注']);
      }
      for (const [name,via] of names) for (const k of keys(name)) {
        if (!index.has(k)) index.set(k,{row,via});
        else if (index.get(k)?.row!==row) index.set(k,null);
      }
    }
    return name=>{
      let hit;
      for (const k of keys(name)) {
        if (!index.has(k)) continue;
        const candidate=index.get(k);
        if (!candidate || hit && hit.row!==candidate.row) return null;
        if (!hit || candidate.via==='输出键') hit=candidate;
      }
      if (!hit) return null;
      const {row,via}=hit;
      return {name:row.name,write:row.write,type:row.type,via,model:row.model};
    };
  }
  function compare(route,resolve,complete=true) {
    const one=route.servers.length===1?route.servers[0]:null, response=one?.response;
    const rows=new Map();
    const prefix=response?.prefix?'data.':'';
    for (const f of response?.fields || []) {
      const model=resolve?.(one,f.origin);
      rows.set(prefix+f.name,{name:prefix+f.name,write:{site:one,field:f},model,type:f.type || model?.jsonType || '',reads:[]});
    }
    let suggest;
    let limited=false;
    for (const site of route.clients) {
      limited ||= !!site.limited;
      for (const field of site.reads || []) {
        if (prefix && !field.name.startsWith(prefix)) {
          if (['code','msg','data','traceId'].includes(field.name) || field.name.includes('.')) continue;
        } else if (response && field.name.slice(prefix.length).includes('.')) continue;
        if (!rows.has(field.name)) {
          if (rows.size>=180) {limited=true; continue;}
          rows.set(field.name,{name:field.name,reads:[]});
        }
        const row=rows.get(field.name);
        if (row.reads.length<48) row.reads.push({site,field}); else limited=true;
      }
    }
    const result=[...rows.values()];
    limited ||= result.some(r=>r.model?.dbLimited);
    for (const r of result) {
      const type=r.type;
      const mismatch=type && r.reads.some(x=>x.field.type && x.field.type!==type);
      if (!response) r.reason='返回结构未知';
      else if (r.write) r.reason=!r.reads.length?'未见直接读取':mismatch?'类型不同':'同名读写';
      else if (prefix && !r.name.startsWith(prefix)) r.reason='请核对 data 层级';
      else {
        if (complete && !limited) suggest ??= alternatives(result.filter(row=>row.write));
        const candidate=suggest?.(r.name.slice(prefix.length));
        r.reason='未见对应写入';
        if (candidate) {
          r.candidate=candidate;
          r.reason=candidate.via!=='输出键'?`与${candidate.via}写法相近，候选输出为 ${candidate.name}`:
            candidate.name.toLowerCase()===r.name.toLowerCase()?'大小写不同，服务端为 '+candidate.name:
            '命名格式不同，候选输出为 '+candidate.name;
        }
      }
      if (r.model?.dbConflict) r.reason=(mismatch?'类型不同 · ':'')+r.model.dbReason;
      r.defaulted=r.reads.some(x=>x.field.defaulted);
      r.risk=!!response && (!r.write || !!mismatch || !!r.model?.dbConflict);
    }
    return {rows:result.sort((a,b)=>Number(b.risk)-Number(a.risk)),risks:result.filter(r=>r.risk).length,limited,complete};
  }
  global.ZanHttpFields={server,clients,zanClients,compare,matchName};
})(window);
