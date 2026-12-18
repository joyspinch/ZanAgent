// Static source references only. Do not retain SQL text, arguments or default values.
(function(global) {
  'use strict';
  const id=s=>typeof s==='string' && /^[A-Za-z_]\w{0,79}$/.test(s);
  const dbTypes=new Set(['IDbExecutor','IDbConnection','IZanSql','SqliteConnection','DbConnection','ZanSql','IUnitOfWork']);
  const getters=new Set(['GetInt32','GetInt64','GetDouble','GetBoolean','GetString']);
  const orm=new Map([['Select','查询'],['Insert','新增'],['Update','更新'],['Delete','删除']]);
  const position=({line,column})=>({line,column});
  function site(project,path,at,label,fields) {
    return {project,path,...position(at),role:'database',label,...fields};
  }
  // Limit the grammar to direct single-table statements. Preserve UTF-16 offsets through comments and literals.
  function script(project,path,source,base={line:1,column:1},bindings=null) {
    const result=[], words=[], pos=[];
    // Dollar-quoted bodies and procedures need dialect-specific parsing. Never scan their contents as statements.
    if (/\$\w*\$|\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TRIGGER|PROCEDURE|FUNCTION)\b/i.test(source)) return result;
    const pattern=/\s+|--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*'?|"(?:""|[^"])*"?|`[^`]*`?|\[[^\]]*\]?|[A-Za-z_]\w*|\d+(?:\.\d+)?|\S/g;
    let line=base.line, start=1-base.column, newline=source.indexOf('\n');
    function statement() {
      const upper=words.map(w=>w.toUpperCase());
      if (!words.length || words.length>2048 || words.some(w=>w.startsWith("'") && (w.length<2 || !w.endsWith("'"))) || words.some(w=>w.startsWith('"') || w.startsWith('`') || w.startsWith('['))) return;
      let table,op;
      const add=i=>{if (id(table) && id(words[i])) result.push(site(project,path,pos[i],op,{table,dbColumn:words[i]}));};
      // Bind only a single VALUES row or simple SET list. A WHERE slot consumes a
      // parameter but never counts as writing its column. Do not store its value.
      function bind(cols,first,end,update) {
        if (!bindings || !cols?.length || !id(table) || new Set(cols.map(i=>upper[i])).size!==cols.length) return;
        if (words.some((w,i)=>[':', '@', '$'].includes(w) || w==='?' && /^\d/.test(words[i+1]))) return;
        const slots=[];
        let i=first;
        for (const col of cols) {
          if (update) {
            if (i!==col || words[i+1]!=='=') return;
            i+=2;
          }
          if (words[i]==='?') slots.push(col);
          else if (!/^(?:NULL|TRUE|FALSE|\d+(?:\.\d+)?|'(?:''|[^'])*')$/i.test(words[i])) return;
          if (++i!==end && words[i++]!==',') return;
        }
        if (i!==end || words[end-1]===',' || !slots.length) return;
        const count=words.filter(w=>w==='?').length;
        if (count!==bindings.length || count>64) return;
        slots.forEach((col,k)=>{
          const arg=bindings[k];
          if (arg) result.push(site(project,path,arg.at,update?'更新参数':'新增参数',{
            owner:arg.owner,member:arg.member,table,dbColumn:words[col],slot:k+1,
            sqlLine:pos[col].line,sqlColumn:pos[col].column
          }));
        });
      }
      const list=(a,b,alias=false)=>{
        const cols=[];
        for(let i=a;i<b;) {
          if (!id(words[i])) return null;
          cols.push(i++);
          if (alias && upper[i]==='AS' && id(words[i+1])) i+=2;
          if (i===b) return cols;
          if (words[i++]!==',') return null;
        }
        return null;
      };
      if (upper[0]==='ALTER' && upper[1]==='TABLE' && upper[3]==='ADD') {
        table=words[2];op='SQL 加列';
        const col=upper[4]==='COLUMN'?5:4;
        if (id(words[col+1]) && !['CONSTRAINT','CHECK','PRIMARY','UNIQUE','FOREIGN','IF'].includes(upper[col])) add(col);
        return;
      }
      if (upper[0]==='CREATE' && upper[1]==='TABLE') {
        const at=upper.slice(2,5).join(' ')==='IF NOT EXISTS'?5:2;
        if (words[at+1]!=='(' || words.at(-1)!==')') return;
        table=words[at];op='SQL 建表';
        let depth=0;const cols=[];
        for(let j=at+2;j<words.length-1;j++) {
          if (!depth && (j===at+2 || words[j-1]===',') && id(words[j+1]) &&
              !['PRIMARY','CONSTRAINT','FOREIGN','UNIQUE','CHECK'].includes(upper[j])) cols.push(j);
          if (words[j]==='(') depth++;
          if (words[j]===')' && --depth<0) return;
        }
        if (!depth) cols.forEach(add);
        return;
      }
      if (upper.some((w,i)=>i && ['SELECT','JOIN','UNION','EXCEPT','INTERSECT','RETURNING','WITH'].includes(w))) return;
      if (upper[0]==='SELECT') {
        const at=upper.indexOf('FROM');
        if (at<2 || upper.lastIndexOf('FROM')!==at || words[at+2] && !['WHERE','ORDER','LIMIT','GROUP'].includes(upper[at+2])) return;
        table=words[at+1];op='SQL 查询';
        list(1,at,true)?.forEach(add);
      } else if (upper[0]==='INSERT' && upper[1]==='INTO' && words[3]==='(') {
        const close=words.indexOf(')',4);
        if (close<0 || upper[close+1]!=='VALUES' || words[close+2]!=='(' || words.at(-1)!==')') return;
        table=words[2];op='SQL 新增';
        const columns=list(4,close);
        columns?.forEach(add);
        bind(columns,close+3,words.length-1,false);
      } else if (upper[0]==='UPDATE' && upper[2]==='SET' && !upper.includes('FROM')) {
        table=words[1];op='SQL 更新';
        let depth=0;const cols=[];
        for (let i=3;i<words.length && (depth || upper[i]!=='WHERE');i++) {
          if (!depth && (i===3 || words[i-1]===',')) {
            if (!id(words[i]) || words[i+1]!=='=' || !words[i+2]) return;
            cols.push(i);
          }
          if (words[i]==='(') depth++;
          if (words[i]===')' && --depth<0) return;
        }
        if (!depth) {
          cols.forEach(add);
          const where=upper.indexOf('WHERE',3);
          bind(cols,3,where<0?words.length:where,true);
        }
      } else if (upper[0]==='DELETE' && upper[1]==='FROM' && upper[3]==='WHERE' && words[5]==='=' && words[6]) {
        table=words[2];op='SQL 删除条件';add(4);
      }
    }
    for (const token of source.matchAll(pattern)) {
      const word=token[0];
      if (/^\s|^--|^\/\*/.test(word)) continue;
      if (word===';') {statement();words.length=pos.length=0;continue;}
      while (newline>=0 && newline<token.index) {line++;start=newline+1;newline=source.indexOf('\n',start);}
      words.push(word);pos.push({line,column:token.index-start+1});
    }
    statement();
    return result;
  }
  function zan(project,path,{text:t,positions,pair,parts}) {
    const uses=[],locals=new Map(),blocks=[];
    let repositoryEnd=-1;
    // SqliteConnection.BindAll binds DbParams in append order. Walk back only
    // through adjacent builder statements, never aliases or conditional appends.
    function parameters(receiver,open) {
      const end=pair[open], start=open+3;
      if (t[open+2]!==',' || end-start>512 || t[end+1]!==';') return null;
      const values=[];
      function chain(i,until) {
        while (i<until) {
          const fn=t[i+1],close=pair[i+2],a=i+3;
          if (t[i]!=='.' || !['Add','AddInt','AddLong','AddDouble','AddNull'].includes(fn) ||
              t[i+2]!=='(' || !(close>=a && close<until) || values.length>=64) return false;
          let arg=null;
          if (fn==='AddNull') { if (a!==close) return false; }
          else if (a+3===close && id(t[a]) && t[a+1]==='.' && id(t[a+2])) {
            const owner=locals.get(t[a])?.type;
            if (owner && id(owner)) arg={owner,member:t[a+2],at:positions[a+2]};
          } else if (a+1!==close || !(id(t[a]) || /^\d+(?:\.\d+)?$/.test(t[a]) || /^".*"$/.test(t[a]))) return false;
          values.push(arg);i=close+1;
        }
        return i===until;
      }
      const fresh=(i,until)=>t[i]==='new' && t[i+1]==='DbParams' && t[i+2]==='(' && t[i+3]===')' && chain(i+4,until);
      if (t[start]==='new') return fresh(start,end)?values:null;
      const name=t[start];
      if (end!==start+1 || !id(name) || locals.get(name)?.type!=='DbParams') return null;
      let stop=receiver;
      if (t[stop-1]==='await') stop--;
      if (t[stop-1]==='return') stop--;
      else if (t[stop-1]==='=' && id(t[stop-2])) {
        stop-=2;
        if (['int','var'].includes(t[stop-1])) stop--;
      }
      const calls=[];
      while (t[stop-1]===';' && receiver-stop<512) {
        let j=stop-2;
        while (j>=0 && receiver-j<512 && !['{','}',';'].includes(t[j])) j--;
        if (j<0 || receiver-j>=512) return null;
        const a=j+1;
        if (['var','DbParams'].includes(t[a]) && t[a+1]===name && t[a+2]==='=') {
          if (!fresh(a+3,stop-1)) return null;
          for (const [i,b] of calls.reverse()) if (!chain(i,b)) return null;
          return values;
        }
        if (t[a]!==name || t[a+1]!=='.') return null;
        calls.push([a+1,stop-1]);stop=a;
      }
      return null;
    }
    const bind=(name,type,rows)=>{
      const old=locals.get(name);
      if (blocks.length) blocks.at(-1).push(()=>old?locals.set(name,old):locals.delete(name));
      locals.set(name,{type,rows});
    };
    for (let i=0;i<t.length;i++) {
      if (t[i]==='class' && t[i+2]===':' && t[i+3]==='BaseRepository' && t[i+4]==='<' && t[i+6]==='>' && t[i+7]==='{') repositoryEnd=pair[i+7] ?? -1;
      if (t[i]==='=>' && t[i+1]==='{' && pair[i+1]>i) {i=pair[i+1];continue;}
      if (t[i]==='{') {
        blocks.push([]);
        if (t[i-1]===')' && pair[i-1]!=null && !['if','while','for','foreach','switch','catch','using'].includes(t[pair[i-1]-1])) {
          for (const [a,b] of parts(pair[i-1]+1,i-1,true)) if (b===a+2 && id(t[a+1])) bind(t[a+1],t[a]);
        }
        continue;
      }
      if (t[i]==='}') {for (const undo of (blocks.pop() || []).reverse()) undo();continue;}
      if (['foreach','for','catch','using'].includes(t[i]) && t[i+1]==='(' && pair[i+1]>i && t[pair[i+1]+1]==='{' && pair[pair[i+1]+1]>i) {
        i=pair[pair[i+1]+1];continue;
      }
      if (!id(t[i]) || ['.','?.'].includes(t[i-1])) continue;
      if ([';','{','}'].includes(t[i-1]) && id(t[i+1]) && ['=',';'].includes(t[i+2]) && !['return','await','throw'].includes(t[i])) {
        let type=t[i];
        if (type==='var' && t[i+2]==='=') {
          if (t[i+3]==='new' && t[i+5]==='(' && t[pair[i+5]+1]===';') type=t[i+4];
          else if (t[i+3]==='new' && t[i+4]==='DbParams' && t[i+5]==='(' && t[i+6]===')' && t[i+7]==='.') type='DbParams';
          else if (t[i+3]==='SqliteConnection' && t[i+4]==='.' && t[i+5]==='Open' && t[i+6]==='(' && t[pair[i+6]+1]===';') type='SqliteConnection';
        }
        bind(t[i+1],type);i++;continue;
      }
      if (t[i+1]==='=' && t[i+2]!=='=' || ['out','ref'].includes(t[i-1])) {locals.delete(t[i]);continue;}
      if (t[i+1]!=='.') continue;
      const local=locals.get(t[i]);
      if (local && ['{',';','}'].includes(t[i-1]) && t[i+3]==='=' && t[i+5]==='.' && getters.has(t[i+6]) && t[i+7]==='(' &&
          /^(0|[1-9]\d{0,3})$/.test(t[i+8]) && t[i+9]===')' && t[i+10]===';' && id(t[i+2])) {
        const col=locals.get(t[i+4])?.rows?.[Number(t[i+8])];
        if (col) uses.push(site(project,path,positions[i+2],'结果赋值',{owner:local.type,member:t[i+2],table:col.table,dbColumn:col.dbColumn,sqlLine:col.line,sqlColumn:col.column}));
      }
      if (local?.rows && !['Read','GetInt32','GetInt64','GetDouble','GetBoolean','GetString','IsDBNull'].includes(t[i+2])) local.rows=null;
      const repository=i<repositoryEnd && t[i]==='this' && t[i+2]==='GetExecutor' && t[i+3]==='(' && t[i+4]===')' && t[i+5]==='.';
      if (!repository && !dbTypes.has(local?.type)) continue;
      const at=repository?i+6:i+2, method=t[at];
      if (!['{',';','}','await','return','=','(','!'].includes(t[i-1])) continue;
      if (orm.has(method) && t[at+1]==='<' && id(t[at+2]) && t[at+3]==='>' && t[at+4]==='(' && pair[at+4]>at) {
        const owner=t[at+2],op='ORM '+orm.get(method);
        uses.push(site(project,path,positions[at],op+'（实体）',{owner}));
        let j=pair[at+4]+1;
        while (t[j]==='.' && ['Where','Set','OrderBy','OrderByDescending'].includes(t[j+1]) && t[j+2]==='(' && pair[j+2]>j) {
          const close=pair[j+2],name=t[j+3],set=t[j+1]==='Set';
          if (close-j>512 || !id(name) || t[j+4]!=='=>' || t.slice(j+5,close).some(x=>x==='=>' || x==='{')) break;
          for (let k=j+5;k<close;k++) {
            if (set && (method!=='Update' || k!==j+5 || t[k+3]!==',')) break;
            if (t[k]===name && t[k+1]==='.' && !['.','?.'].includes(t[k-1]) && id(t[k+2]) && t[k+3]!=='(')
              uses.push(site(project,path,positions[k+2],op+(set?'目标':t[j+1]==='Where'?'条件':'排序'),{owner,member:t[k+2]}));
          }
          j=close+1;
        }
        continue;
      }
      if (!/^(?:Query|Execute(?:Reader|Scalar)?)(?:Async)?$/.test(method) || t[at+1]!=='(' || !(pair[at+1]>at) || ![',',')'].includes(t[at+3])) continue;
      const raw=t[at+2];
      if (!/^"[^"\\]*"$/.test(raw)) continue;
      const p=positions[at+2];
      const text=raw.slice(1,-1);
      const args=local?.type==='SqliteConnection' && ['Execute','ExecuteAsync'].includes(method) &&
        !text.trim().replace(/;$/,'').includes(';')?parameters(i,at+1):null;
      const cols=script(project,path,text,{line:p.line,column:p.column+1},args);
      for (const col of cols) uses.push(col);
      if (method==='ExecuteReader' && t[i-1]==='=' && ['SqliteDataReader','IDataReader','var'].includes(t[i-3]) &&
          t[pair[at+1]+1]===';' && !raw.slice(1,-1).trim().replace(/;$/,'').includes(';') && cols.every(c=>c.label==='SQL 查询'))
        bind(t[i-2],t[i-3],cols);
    }
    return uses;
  }
  function index(uses,resolve) {
    const byColumn=new Map(),byField=new Map(),byOwner=new Map(),atColumn=new Map(),cache=new Map();
    const key=m=>[m.project,m.path,m.line,m.column].join('\n');
    const put=(map,k,v)=>{if (!map.has(k)) map.set(k,[]);map.get(k).push(v);};
    for (const u of uses) {
      if (!u.owner) {
        put(byColumn,u.project+'\n'+u.table+'.'+u.dbColumn,u);
        atColumn.set(key(u),u);
      }
      else if (u.scope) {
        const model=resolve(u,u);
        if (model) put(u.member?byField:byOwner,u.member?key(model):model.ownerKey,u);
      }
    }
    return model=>{
      const fieldKey=key(model), entity=byOwner.get(model.ownerKey) || [];
      delete model.ownerKey;
      if (cache.has(fieldKey)) return Object.assign(model,cache.get(fieldKey));
      const members=byField.get(fieldKey) || [];
      const names=new Set(members.filter(u=>u.dbColumn).map(u=>u.table+'.'+u.dbColumn));
      const reads=new Set(members.filter(u=>u.label==='结果赋值').map(u=>u.table+'.'+u.dbColumn));
      const writes=new Set(members.filter(u=>u.slot).map(u=>u.table+'.'+u.dbColumn));
      const mapping=model.mapping.includes('.')?model.mapping:names.size===1?[...names][0]:'';
      const exact=mapping && (!model.table || mapping.split('.')[0]===model.table) &&
        (!model.mapping || model.mapping===mapping || model.mapping===mapping.split('.')[1]);
      const sql=exact?byColumn.get(model.project+'\n'+mapping) || []:[];
      const conflict=n=>!!(model.table && n.split('.')[0]!==model.table ||
        model.mapping && model.mapping!==n && model.mapping!==n.split('.')[1]);
      const problems=[];
      if ([...reads].some(conflict)) problems.push('结果列与实体标注不同');
      if ([...writes].some(conflict)) problems.push('写入列与实体标注不同');
      if (!problems.length && reads.size===1 && writes.size===1 && names.size===2 &&
          new Set([...names].map(n=>n.split('.')[0])).size===1) problems.push('同表读写列不同');
      model.dbConflict=problems.length>0;
      model.dbReason=problems.join(' · ');
      const direct=members.filter(u=>u.dbColumn);
      if (problems.length) direct.sort((a,b)=>Number(conflict(b.table+'.'+b.dbColumn))-Number(conflict(a.table+'.'+a.dbColumn)));
      const ordered=direct.length?[...direct,...members.filter(u=>!u.dbColumn)]:members;
      // Include only the exact statement behind a conflicting assignment. Never
      // expand the unrelated column to every query against that table.
      const columns=new Set();
      for (const use of direct.slice(0,24)) {
        if (exact && mapping===use.table+'.'+use.dbColumn) continue;
        const col=atColumn.get([use.project,use.path,use.sqlLine,use.sqlColumn].join('\n'));
        if (col) columns.add(col);
      }
      const count=columns.size+sql.length;
      model.database=[...ordered.slice(0,24),...columns,...sql.slice(0,24-columns.size),...entity.slice(0,8)];
      model.dbLimited=members.length>24 || count>24 || entity.length>8;
      cache.set(fieldKey,{dbConflict:model.dbConflict,dbReason:model.dbReason,database:model.database,dbLimited:model.dbLimited});
    };
  }
  const describe=u=>u.label+' · '+[u.owner,u.member].filter(Boolean).join('.')+
    (u.table?(u.slot?' → ':u.owner?' ← ':'')+u.table+'.'+u.dbColumn:'')+(u.slot?` · 参数 #${u.slot}`:'');
  global.ZanHttpDatabase={script,zan,index,describe};
})(window);
