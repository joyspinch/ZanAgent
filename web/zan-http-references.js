// Local HTTP references are source evidence, not verified network calls. Keep
// them out of the compiler's definition/reference providers and rename edits.
(function(global) {
  const verbs=/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/;
  const id=s=>typeof s==='string' && /^[A-Za-z_]\w*$/.test(s);
  function literal(word) {
    if (!word || word.length<2 || !['"',"'",'`'].includes(word[0]) || word.at(-1)!==word[0] || word.includes('\\') || word.includes('${')) return null;
    return word.slice(1,-1);
  }
  function scriptOnly(source) {
    const blocks=/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
    let result='', end=0;
    for (const block of source.matchAll(blocks)) {
      const start=source.indexOf('>',block.index)+1;
      result+=source.slice(end,start).replace(/[^\r\n]/g,' ')+block[1];
      end=start+block[1].length;
    }
    return result;
  }
  // Accept only literal method/url fields. Spreads and computed keys can override either.
  function options(t,field,pair,axios) {
    if (!field) return null;
    const [start,end]=field;
    if (t[start]!=='{' || pair[start]!==end-1) return null;
    let verb='GET', url=null;
    for(let i=start+1;i<end-1;) {
      const key=literal(t[i]) ?? t[i];
      if (!id(key) || t[i+1]!==':') return null;
      i+=2;
      if (key==='method' || (axios && key==='url')) {
        const value=literal(t[i]);
        if (!value || (i+1!==end-1 && t[i+1]!==',')) return null;
        if (key==='url') url=value; else verb=value.toUpperCase();
      }
      while (i<end-1 && t[i]!==',') i=pair[i]>i?pair[i]+1:i+1;
      i++;
    }
    return {verb,url};
  }
  function typeArguments(t,start) {
    let depth=0;
    for (let j=start;j<start+64 && j<t.length;j++) {
      if (t[j]==='<') depth++;
      else if (t[j]==='>') { if (!--depth) return j+1; }
      else if (!id(t[j]) && !['[',']',',','|','&','.'].includes(t[j])) break;
    }
    return -1;
  }
  // Follow the static branches of Zan.Mvc's MvcRoutesGenerator. Omit runtime
  // convention paths, non-actions and attributes we cannot resolve literally.
  function mvc({text:t,pair},add) {
    function attrs(start) {
      const data=new Map();
      let i=start;
      while(t[i]==='[' && pair[i]>i) {
        const end=pair[i];
        data.set(t[i+1],end===i+2?true:end===i+5 && t[i+2]==='(' && t[i+4]===')'?literal(t[i+3]):null);
        i=end+1;
      }
      return {data,i};
    }
    for (let k=0;k<t.length;k++) {
      if(t[k]!=='class' && (t[k]!=='[' || !(pair[k]>k))) continue;
      const top=attrs(k);
      k=Math.max(k,top.i-1);
      let i=top.i;
      while(['public','internal','partial','sealed','abstract'].includes(t[i])) i++;
      if (t[i]!=='class' || !id(t[i+1])) continue;
      const owner=t[i+1], base=top.data.get('Route');
      let body=i+2;
      while (body<t.length && body<i+40 && t[body]!=='{') body++;
      if (t[body]!=='{' || !pair[body] || !t.slice(i+2,body).some(x=>x.endsWith('Controller'))) continue;
      const prefix=typeof base==='string' && base?('/'+base.replace(/^\//,'').replaceAll('[controller]',owner.replace(/Controller$/,'').toLowerCase())).replace(/\/\[action\]$/,'') || '/':null;
      for (let j=body+1;j<pair[body];j++) {
        if (t[j]==='{') { j=pair[j] || j; continue; }
        const plain=t[j]!=='[';
        if (plain && !['{','}',';'].includes(t[j-1])) continue;
        if (!plain && !(pair[j]>j)) continue;
        const {data,i:begin}=attrs(j);
        j=Math.max(j,begin-1);
        let open=begin;
        while (open<begin+24 && open<pair[body] && !['(',';','{','=','['].includes(t[open])) open++;
        const name=t[open-1];
        if (t[open]!=='(' || !id(name) || name.startsWith('__') || name===owner || data.has('NonAction') ||
            t.slice(begin,open).some(w=>['private','protected','abstract'].includes(w))) continue;
        const http=[...data.keys()].filter(a=>/^Http(Get|Post|Put|Patch|Head|Options|Delete)$/.test(a));
        if (http.length>1 || (http.length && data.get(http[0])!==true) || (!http.length && name!=='Index' && !['Route','Action','Custom','Description'].some(a=>data.has(a)))) continue;
        const verb=http.length?http[0].slice(4).toUpperCase():'GET';
        const route=data.get('Route');
        if (data.has('Route') && typeof route!=='string') continue;
        const sub=route || (name==='Index'?'':name.toLowerCase());
        const url=sub.startsWith('/')?sub:!prefix?null:!sub?prefix:(prefix==='/'?'':prefix)+'/'+sub;
        const handler={body:pair[open]+1,base:t[i+2]===':'?t[i+3]:''};
        add('server',verb,url,open-1,owner+'.'+name,handler);
        if (url && name==='Index' && !route && url!=='/' && !url.endsWith('/index')) add('server',verb,url+'/index',open-1,owner+'.'+name,handler);
      }
      k=pair[body];
    }
  }
  const dataKey=/^data\.[A-Za-z_][\w-]{0,79}$/;
  const delimiter=c=>/^:?-{3,}:?$/.test(c.value);
  // Simple pipe tables only. Reject ambiguous separators rather than attributing
  // an example in a different column to the endpoint. Offsets are UTF-16.
  function cells(raw) {
    if(!raw || raw.length>4097 || !raw.includes('|') || raw.includes('\\|') ||
       /^(?: {4}| *[\t>#]| {0,3}(?:`{3,}|~{3,}|(?:[-+*]|\d{1,9}[.)])[ \t]))/.test(raw))return null;
    const text=raw.trimEnd();
    if(text.length>4096)return null;
    const parts=text.split('|');
    let offset=0;
    if(!parts[0].trim())offset=parts.shift().length+1;
    if(text.endsWith('|'))parts.pop();
    return parts.map(part=>{
      const value=part.trim(), start=offset+part.indexOf(value);
      offset+=part.length+1;
      return {value,start};
    });
  }
  function fieldTable(lines,at) {
    if(!lines[at]?.trim())at++;
    const header=cells(lines[at]), rule=cells(lines[at+1]);
    if(!header?.length || header.length!==rule?.length || !rule.every(delimiter))return null;
    const fields=header.filter(c=>/^(?:字段名?|field(?: name)?)$/i.test(c.value));
    if(fields.length!==1)return null;
    return {first:at+2,width:header.length,index:header.indexOf(fields[0])};
  }
  // Only explicit method/path references in headings or inline code. Keep no
  // document prose. An adjacent data key is a lead for review, never a caller.
  function documentLinks(project,path,source) {
    const links=[],lines=source.split('\n');
    let fence='';
    for(let i=0;i<lines.length;i++) {
      const text=lines[i].trimEnd();
      if (fence) {
        const end=text.trimStart();
        if(!/^(?: {4}| *\t)/.test(text)&&end.startsWith(fence)&&[...end].every(c=>c===fence[0]))fence='';
        continue;
      }
      const start=text.match(/^ {0,3}(`{3,}|~{3,})/);
      if(start){fence=start[1];continue;}
      if(text.length>4096||/^(?: {4}|\t| *>)/.test(text))continue;
      const spans=[...text.matchAll(/(?<![\\`])`([^`\n]+)`(?!`)/g)];
      const heading=text.match(/^ {0,3}#{1,6}\s+(`?)([A-Z]+ \/[^`\s]*)\1$/);
      const mentions=spans.map(m=>m[1]).filter(s=>/^[A-Z]+ \//.test(s));
      if(heading&&!heading[1])mentions.push(heading[2]);
      if(mentions.length!==1)continue;
      const [verb,url,extra]=mentions[0].split(' ');
      if(!verbs.test(verb)||extra!==undefined||!/^\/[\w./%~:{}-]{0,255}$/.test(url)||url.includes('..')||url.includes('//'))continue;
      // A malformed table can fall through here. Keep explicit inline pairs
      // within the same cell, using the actual code span, not a prose match.
      const at=spans.find(m=>m[1]===mentions[0])?.index ?? text.indexOf(mentions[0]);
      const left=text.lastIndexOf('|',at), right=text.indexOf('|',at);
      const keys=spans.filter(m=>m.index>left && (right<0 || m.index<right) && dataKey.test(m[1]));
      const add=(field,column)=>links.push({project,path,line:i+1,column,verb,url,role:'document',label:'文档提及',field});
      if(!keys.length)add('',at+(text[at]==='`'?2:1));
      for(const m of keys) {
        add(m[1],m.index+2);
        if(links.length>=128)break;
      }
      if(links.length>=128)return {links,limited:true};
      if(!heading)continue;
      const table=fieldTable(lines,i+1);
      if(!table)continue;
      i=table.first-1;
      while(i+1<lines.length) {
        const row=cells(lines[i+1]);
        if(!row || row.length!==table.width)break;
        i++;
        if(row.every(delimiter) || row.some(c=>/\b[A-Z]+ \//.test(c.value)))break;
        const {value,start}=row[table.index];
        const field=literal(value);
        if(value[0]!=='`' || !dataKey.test(field))continue;
        add(field,start+2);
        if(links.length>=128)return {links,limited:true};
      }
    }
    return {links};
  }
  function analyze(project,path,source,includeModels=true) {
    if (/\.(md|markdown)$/i.test(path)) return {sites:[],models:[],database:[],...documentLinks(project,path,source)};
    if (path.endsWith('.sql')) return {sites:[],models:[],database:includeModels?global.ZanHttpDatabase.script(project,path,source):[]};
    const zan=path.endsWith('.zan');
    if (path.endsWith('.vue')) source=scriptOnly(source);
    const http=/(?:Route|Http|fetch|axios|\.Is(?:Get|Post|Put|Delete|Patch)\b)/.test(source);
    const declarations=includeModels && zan && /\b(?:class|interface|struct)\b/.test(source);
    const databaseEvidence=includeModels && zan && /\b(?:Select|Insert|Update|Delete|Execute\w*|Query\w*)\b/.test(source);
    if (!http && !declarations && !databaseEvidence) return {sites:[],models:[],database:[]};
    const tokens=global.ZanRelations.tokenize(path,source,!zan);
    const sites=http?references(project,path,zan,tokens):[];
    const database=databaseEvidence?global.ZanHttpDatabase.zan(project,path,tokens):[];
    const models=declarations?global.ZanHttpModels.declarations(project,path,source,tokens,sites,database):[];
    return {sites,models,database};
  }
  const extract=(project,path,source)=>analyze(project,path,source,false).sites;
  function references(project,path,zan,tokens) {
    const {text:t,positions,pair,parts}=tokens;
    const sites=[], calls=new Map();
    function add(role,verb,url,at,label,handler) {
      if (!verbs.test(verb) || !url?.startsWith('/') || url.startsWith('//')) return;
      if (role==='client') url=url.split(/[?#]/,1)[0];
      if (url.length>256 || !/^\/[\w./%~:{}-]*$/.test(url) || url.includes('..') || url.includes('//')) return;
      const {line,column}=positions[at];
      const site={project,path,line,column,role,verb,url,label};
      sites.push(site);
      if (handler?.body) {
        const response=global.ZanHttpFields.server(tokens,handler.body,handler.base);
        if (response) site.response=response;
      } else if (role==='client' && handler) calls.set(handler.start,{site,...handler});
    }
    if (zan) mvc(tokens,add);
    // Restore outer bindings when leaving a block, including method parameters.
    const receivers=new Map(), paths=new Map(), scopes=[];
    const shadowFetch=!zan && t.some((word,i)=>word==='fetch' &&
      (['const','let','var','function','import'].includes(t[i-1]) || t[i+1]==='=>' ||
      (['(',','].includes(t[i-1]) && [')',',',':'].includes(t[i+1]))));
    const shadowAxios=!zan && t.some((word,i)=>word==='axios' && (
      (['const','let','var','function','class'].includes(t[i-1]) && !(t[i+1]==='=' && t[i+2]==='require' && t[i+3]==='(' && literal(t[i+4])==='axios' && t[i+5]===')')) ||
      (t[i-1]==='import' && !(t[i+1]==='from' && literal(t[i+2])==='axios')) || t[i+1]==='=>' ||
      (['(',','].includes(t[i-1]) && [')',',',':'].includes(t[i+1]))));
    function bind(map,key,value) {
      const old=map.get(key);
      if (scopes.length) scopes.at(-1).undo.push(()=>old===undefined?map.delete(key):map.set(key,old));
      map.set(key,value);
    }
    for(let i=0;i<t.length;i++) {
      if (zan) {
        while (scopes.length && scopes.at(-1).end<=i) for (const undo of scopes.pop().undo.reverse()) undo();
        if (t[i]==='(' && t[pair[i]+1]==='{' && pair[pair[i]+1]>i) scopes.push({end:pair[pair[i]+1],undo:[]});
        if (t[i]==='{' && pair[i]>i) scopes.push({end:pair[i],undo:[]});
        if (id(t[i]) && id(t[i+1]) && ['=',',',';',')'].includes(t[i+2]) && !['return','await','new','throw'].includes(t[i])) {
          bind(receivers,t[i+1],t[i]);
          if (paths.has(t[i+1])) bind(paths,t[i+1],null);
        }
        if (t[i]==='=' && id(t[i-1]) && t[i+1]!=='=' && t[i-2]!=='.') {
          if (t[i+1]==='new') bind(receivers,t[i-1],t[i+2]);
          if (receivers.get(t[i+1])==='HttpRequest' && t[i+2]==='.' && t[i+3]==='path' && t[i+4]===';') bind(paths,t[i-1],t[i+1]);
          else if(paths.has(t[i-1])) bind(paths,t[i-1],null);
        }
      }
      // The SDK HTTP template dispatches by path and then by req.IsGet() etc.
      if (zan && t[i]==='if' && t[i+1]==='(' && paths.get(t[i+2]) && t[i+3]==='=' && t[i+4]==='=' && t[i+6]===')' && t[i+7]==='{') {
        const request=paths.get(t[i+2]);
        for(let j=i+8;j<pair[i+7];j++) {
          if(t[j]==='{') { j=pair[j] || j; continue; }
          if(t[j]==='if' && t[j+1]==='(' && t[j+2]===request && t[j+3]==='.' && /^Is[A-Z]/.test(t[j+4]) && t.slice(j+5,j+8).join('')==='())')
            add('server',t[j+4].slice(2).toUpperCase(),literal(t[i+5]),j+4,request+'.'+t[j+4],{body:j+8,base:'HttpResponse'});
        }
      }
      let open=i+1;
      if (!zan && t[open]==='<' && (t[i]==='axios' || t[i-2]==='axios')) open=typeArguments(t,open);
      if (t[open]!=='(' || !(pair[open]>open)) continue;
      const obj=t[i-1]==='.'?t[i-2]:null;
      if (t[i-1]==='?.' || (obj && ['.','?.'].includes(t[i-3]))) continue;
      const receiver=receivers.get(obj), word=t[i];
      const fetchCall=!zan && word==='fetch' && ((!obj && !shadowFetch) || obj==='window' || obj==='globalThis');
      const axios=!zan && !shadowAxios && (obj==='axios' || (!obj && word==='axios'));
      const config=axios && (!obj || word==='request');
      const server=zan && (receiver==='Router' || receiver==='HttpRouter');
      const client=zan && (obj==='HttpClient' || receiver==='HttpClient');
      if (!fetchCall && !axios && !server && !client) continue;
      if (axios && !config && !/^(get|post|put|patch|delete|head|options)$/.test(word)) continue;
      if (server && !(receiver==='Router'?/^(Get|Post|Put|Delete)(Sync)?$/:/^(Get|Post|Put|Delete|Patch|Head|Options)$/).test(word)) continue;
      if (pair[open]-i>4096) continue;
      const args=parts(open+1,pair[open]);
      const handler={start:obj?i-2:i,end:pair[open]+1,kind:zan?'zan':axios?'axios':'fetch',
        shape:axios && open===i+4 && id(t[i+2])?t[i+2]:''};
      if (config) {
        const opts=args.length===1 && options(t,args[0],pair,true);
        if (opts?.url) add('client',opts.verb,opts.url,i,obj?'axios.request':'axios',handler);
        continue;
      }
      if (server && args.length!==2) continue;
      const index=client && obj==='HttpClient'?2:0;
      const field=args[index];
      if (!field || field[1]!==field[0]+1) continue;
      if (client && !(index===2?/^(GetHttps|Get|Post|PostJson|PutJson)Async$/:/^(Get|Post|Put|Delete|Patch|Head|Options|(?:Post|Put|Patch|Delete)Json)Async$/).test(word)) continue;
      const verb=fetchCall?(args.length===1?'GET':args.length===2?options(t,args[1],pair,false)?.verb:''):word.replace(/(?:(?:Json|Https)?Async|Sync)$/,'').toUpperCase();
      add(server?'server':'client',verb,literal(t[field[0]]),i,fetchCall?'fetch':obj+'.'+word,handler);
    }
    if (calls.size) {
      if (zan) global.ZanHttpFields.zanClients(tokens,calls);
      else global.ZanHttpFields.clients(tokens,calls);
    }
    return sites;
  }

  function group(sites,models=[],database=[],complete=true) {
    const resolve=global.ZanHttpModels.index(models,database);
    const routes=new Map();
    for(const s of sites) {
      const key=s.verb+' '+s.url;
      if (!routes.has(key)) routes.set(key,{key,verb:s.verb,url:s.url,servers:[],clients:[],alternatives:[]});
      routes.get(key)[s.role==='server'?'servers':'clients'].push(s);
    }
    const byPath=new Map();
    for (const r of routes.values()) if (r.servers.length) {
      if (!byPath.has(r.url)) byPath.set(r.url,[]);
      byPath.get(r.url).push(r);
    }
    for (const r of routes.values()) {
      if (r.clients.length && !r.servers.length) r.alternatives=byPath.get(r.url) || [];
      r.fields=global.ZanHttpFields.compare(r,resolve,complete);
      r.state=!r.clients.length?'unused':!r.servers.length?(r.alternatives.length?'verb':'missing'):r.servers.length>1?'multiple':'matched';
    }
    return [...routes.values()].sort((a,b)=>a.url.localeCompare(b.url) || a.verb.localeCompare(b.verb));
  }
  global.ZanHttpReferences={analyze,extract,group};
})(window);
