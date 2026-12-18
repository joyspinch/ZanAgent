// Project-local declaration evidence. Never register sibling files in the editor's live F12 index.
(function(global) {
  'use strict';
  const id=s=>typeof s==='string' && /^[A-Za-z_]\w{0,79}$/.test(s);
  const jsonTypes=new Map([['int','number'],['long','number'],['double','number'],['bool','boolean'],['string','string']]);
  // Accept only literal, unambiguous metadata used by Zan.Data.Orm.Meta and Zan.Json.FieldMapping.
  function mappedName(words,kind) {
    let name='',seen=false;
    for (let i=0;i<words.length;i++) {
      if (words[i]!=='[') continue;
      const attr=words[i+1]?.replace(/Attribute$/,'');
      if (kind==='Column' && ['NotMapped','JsonIgnore','Ignore','JsonProperty','JsonPropertyName'].includes(attr)) return '';
      if (attr!==kind) continue;
      if (seen || words[i+2]!=='(') return '';
      seen=true;
      let j=i+3;
      while (j<words.length && words[j]!==')') {
        let key='';
        if (['=',':'].includes(words[j+1])) {key=words[j];j+=2;}
        const value=words[j++];
        if (key==='Ignore' && value!=='false') return '';
        if (!key || key==='Name' || kind==='Table' && key==='TableName') {
          if (name || !/^"[A-Za-z_]\w{0,79}"$/.test(value)) return '';
          name=value.slice(1,-1);
        }
        if (words[j]===',') j++;
        else if (words[j]!==')') return '';
      }
      if (words[j+1]!==']') return '';
    }
    return name;
  }
  function declarations(project,path,source,tokens,sites,database=[]) {
    const {types,meta}=global.ZanRelations.parseDeclarations(path,source,tokens);
    const scope={namespace:meta.namespace,imports:meta.imports.map(u=>u.name)};
    for (const site of sites) if (meta.safe && site.response?.fields.some(f=>f.origin)) site.scope=scope;
    const {text,positions,pair}=tokens;
    const models=[];
    let cursor=0;
    for (const type of types) {
      while (positions[cursor]?.offset<type.start.offset) cursor++;
      let first=cursor;
      while (text[first-1]===']' && pair[first-1]!=null) first=pair[first-1];
      const table=mappedName(text.slice(first,cursor),'Table');
      const members=new Map();
      const valid=meta.safe && type.close && !type.parameters.length && ['class','struct'].includes(type.kind);
      if (valid) for (const f of type.fieldDefs) {
        if (members.has(f.name) || f.modifiers.some(w=>['private','protected','static','const'].includes(w))) {
          members.set(f.name,null);continue;
        }
        const column=f.kind==='field' && jsonTypes.has(f.type)?mappedName(f.modifiers,'Column'):'';
        members.set(f.name,{line:f.line,column:f.column,type:id(f.type)?f.type:'',dbColumn:column});
      }
      models.push({project,path,namespace:type.namespace,name:type.name,partial:type.modifiers.includes('partial'),
        valid:!!valid,table,members});
    }
    if (meta.safe && database.length) for (const use of database) if (use.owner) use.scope=scope;
    return models;
  }
  // Track only method parameters and straight-line declarations in the response block.
  function bindings({text:t,pair,parts},body,mvc) {
    const locals=new Map();
    const declare=(name,type)=>locals.set(name,locals.has(name) || !id(type) || type==='var'?'':type);
    if (mvc && t[body-1]===')' && pair[body-1]!=null) {
      for (const [a,b] of parts(pair[body-1]+1,body-1,true)) {
        if (b===a+2 && id(t[a+1])) declare(t[a+1],t[a]);
      }
    }
    let i=body+1;
    return (name,until)=>{
      for (;i<until;i++) {
        if (t[i]==='{') { if (!(pair[i]<until)) break; i=pair[i];continue; }
        if (!id(t[i]) || t[i-1]==='.') continue;
        if (id(t[i-1]) && ['{',';','}'].includes(t[i-2]) && t[i+1]==='=') {
          let type=t[i-1];
          if (type==='var' && t[i+2]==='new' && t[i+4]==='(' && t[pair[i+4]+1]===';') type=t[i+3];
          declare(t[i],type);
        } else if (t[i+1]==='=' && t[i+2]!=='=' || ['out','ref'].includes(t[i-1])) locals.set(t[i],'');
      }
      return locals.get(name);
    };
  }
  function index(models,dbUses=[]) {
    const types=new Map();
    for (const model of models) {
      const key=model.project+'\n'+model.name;
      if (!types.has(key)) types.set(key,[]);
      types.get(key).push(model);
    }
    function resolve(site,origin) {
      if (!origin || !site.scope) return null;
      const {owner,member}=origin, {namespace,imports}=site.scope;
      const all=types.get(site.project+'\n'+owner);
      if (!all) return null;
      let choices=all.filter(t=>t.namespace===namespace);
      if (!choices.length) choices=all.filter(t=>!t.namespace || imports.includes(t.namespace));
      if (!choices.length || choices.some(t=>!t.valid || t.namespace!==choices[0].namespace || choices.length>1 && !t.partial)) return null;
      const ownerKey=site.project+'\n'+choices[0].namespace+'\n'+owner;
      if (!member) return {ownerKey};
      const matches=choices.filter(t=>t.members.has(member));
      if (matches.length!==1) return null;
      const model=matches[0], field=model.members.get(member);
      if (!field) return null;
      const {project,path,digest,dirty}=model;
      const mapping=field.dbColumn && model.table && choices.length===1?model.table+'.'+field.dbColumn:field.dbColumn;
      return {project,path,digest,dirty,ownerKey,role:'model',label:owner+'.'+member,line:field.line,column:field.column,
        type:field.type,mapping,table:choices.length===1?model.table:'',
        jsonType:origin.writer?jsonTypes.get(field.type) || '':''};
    }
    const lookup=global.ZanHttpDatabase.index(dbUses,resolve);
    return (site,origin)=>{
      const model=resolve(site,origin);
      if (model) lookup(model);
      return model;
    };
  }
  const annotation=model=>model.mapping?' · 列标注 '+model.mapping:model.table?' · 表标注 '+model.table:'';
  global.ZanHttpModels={bindings,declarations,index,annotation};
})(window);
