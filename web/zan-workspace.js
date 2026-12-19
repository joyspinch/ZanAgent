// Semantic presentation and cross-file edits use the same indexed document versions as navigation.
(function(global){
  'use strict';
  const rel=global.ZanRelations, intel=global.ZanIntelliSense;
  const key=path=>path.replaceAll('\\','/').toLowerCase();
  const position=(p,offset=0)=>({lineNumber:p.line,column:p.column+offset});
  const edit=(line,start,length,newText)=>({range:{start:{line,character:start},end:{line,character:start+length}},newText});
  const location=p=>key(p.path)+'|'+p.line+'|'+p.column;
  const visible=(point,range)=>point.line>=range.startLineNumber && point.line<=range.endLineNumber;

  // The server indexes its own legend, which can vary between SDK versions.
  // Decode every delta (including lexical tokens) before filtering by name.
  function serverTokens(response,add){
    const {data,tokenTypes}=response||{};
    if(!Array.isArray(tokenTypes)||!Array.isArray(data)||data.length%5) return;
    let line=1,col=1;
    for(let i=0;i<data.length;i+=5){
      const dl=data[i],dc=data[i+1],len=data[i+2],type=data[i+3];
      if(!Number.isSafeInteger(dl)||dl<0||!Number.isSafeInteger(dc)||dc<0) break;
      line+=dl;col=(dl?1:col)+dc;
      if(!Number.isInteger(type)||type<0||type>=tokenTypes.length) continue;
      const kind=tokenTypes[type];
      add(line,col,len,kind==='typeParameter'?'type':kind);
    }
  }

  function semanticTokens(facts,legend,source,keywords,response){
    const tokens=new Map();
    function add(line,col,length,kind){
      const id=legend.indexOf(kind==='field'?'property':kind);
      if(id>=0 && Number.isInteger(length) && length>0) tokens.set(line+':'+col,{length,id});
    }
    serverTokens(response,add);
    if(facts && facts.file.source===source){
      for(const [line,items] of facts.lines) for(const item of items){
        const sym=item.symbol;
        add(line,item.column,item.end-item.column,sym.ctor?'class':sym.kind);
      }
      for(const body of facts.file.bodies) for(const b of body.variables){
        const kind=b.kind==='parameter'||b.kind==='lambda'?'parameter':'variable';
        const mark=p=>add(p.line,p.column,b.name.length,kind);
        mark(b.declaration);b.uses.forEach(mark);
      }
    }
    if(!tokens.size) return new Uint32Array();
    // Walk the current buffer in UTF-16 source order. A stale or partial span
    // must never repaint punctuation, a keyword, a comment or part of a name.
    const {positions,text}=rel.tokenize('',source),data=[];
    let line=1,col=1;
    for(let i=0;i<text.length;i++){
      const word=text[i];
      if(!/^[a-zA-Z_]\w*$/.test(word)||keywords.has(word)) continue;
      const p=positions[i],token=tokens.get(p.line+':'+p.column);
      if(!token||token.length!==word.length) continue;
      data.push(p.line-line,p.line===line?p.column-col:p.column-1,word.length,token.id,0);
      line=p.line;col=p.column;
    }
    return new Uint32Array(data);
  }

  // Keep call identity for this one merge, without retaining the index on
  // the hint objects Monaco keeps after the provider has returned.
  const hintSources=new WeakMap();
  function hints(facts,model,range,options){
    const result=[];
    if(!facts) return result;
    const sites=new Map();
    let uncertain;
    if(options.types) for(const body of facts.file.bodies) for(const b of body.variables){
      if(!b.inferred || !visible(b.declaration,range)) continue;
      const type=intel.inferredType(model,b);
      if(!type || type==='var'){
        const evidence=b.type?.call!=null && facts.uncertainResult(b.type.call);
        if(evidence){
          const p=position(b.declaration,b.name.length);
          (uncertain??=new Map()).set(p.lineNumber+':'+p.column+':1',evidence);
        }
        continue;
      }
      if(type==='void' || type.length>96) continue;
      result.push({position:position(b.declaration,b.name.length),kind:1,label:': '+type,
        tooltip:'推断类型 · Ctrl+. 可展开类型声明'});
      if(b.type?.call!=null) sites.set(result.at(-1),{index:b.type.call});
    }
    if(options.parameters) for(const call of facts.file.calls){
      if(!call.argumentSites.some(p=>p && visible(p,range))) continue;
      const method=facts.methodFor(call);
      if(!method) continue;
      call.argumentSites.forEach((p,i)=>{
        const param=method.params[i];
        if(!p || !param?.name || !visible(p,range) || p.name===param.name) return;
        // Literal arguments and positional flags benefit most. Keep named arguments and variables clean.
        if(!rel.literalType(p.name) && !['null','new','-','+'].includes(p.name)) return;
        result.push({position:position(p),kind:2,label:param.name+':',paddingRight:true,
          tooltip:method.owner+'.'+method.name+' · '+param.label});
        sites.set(result.at(-1),{index:call.index,parameter:i});
      });
    }
    if(sites.size || uncertain) hintSources.set(result,{facts,sites,revision:rel.revision,
      uncertain,model,version:model.getVersionId()});
    return result;
  }
  // A match in a string, a comment or a longer name is never a symbol site.
  function nameAt(tokens,start,name){
    if(!start || !Number.isInteger(start.line) || !Number.isInteger(start.character) ||
       start.line<0 || start.character<0 || !name) return false;
    const line=start.line+1,column=start.character+1;
    const i=intel.tokenAtPosition(tokens.positions,line,column),p=tokens.positions[i];
    return p?.line===line && p.column===column && tokens.text[i]===name;
  }

  // Zan's type hints follow inferred names. Parameter hints precede literal
  // arguments. Reject invalid anchors before Monaco can clamp or split them.
  function serverHints(tokens,hints,range){
    const {positions,text}=tokens,result=[];
    for(const h of hints){
      const line=h?.position?.line,character=h?.position?.character;
      if(!Number.isInteger(line)||!Number.isInteger(character)||line<0||character<0) continue;
      const lineNumber=line+1,column=character+1;
      if(lineNumber<range.startLineNumber || lineNumber>range.endLineNumber ||
        (lineNumber===range.startLineNumber && column<range.startColumn) ||
        (lineNumber===range.endLineNumber && column>range.endColumn)) continue;
      const i=intel.tokenAtPosition(positions,lineNumber,column);
      if(h.kind===1){
        const p=positions[i-1];
        if(p?.line!==lineNumber || p.column+text[i-1].length!==column ||
           !/^[A-Za-z_]\w*$/.test(text[i-1]) || !['var','let'].includes(text[i-2])) continue;
      }else if(h.kind===2){
        const p=positions[i],literal=text[i];
        if(p?.line!==lineNumber || p.column!==column || !['(',','].includes(text[i-1])) continue;
        if(!rel.literalType(literal) && literal!=='null' && !/^\d/.test(literal) &&
           !(['-','+'].includes(literal) && /^\d/.test(text[i+1]))) continue;
      }else continue;
      const label=typeof h.label==='string'?h.label:Array.isArray(h.label)?h.label.map(part=>part?.value||'').join(''):'';
      if(!label.trim() || /[\r\n]/.test(label)) continue;
      result.push({position:{lineNumber,column},label,kind:h.kind,paddingLeft:!!h.paddingLeft,paddingRight:!!h.paddingRight});
    }
    return result;
  }

  // The SDK may choose the first List<T> overload even for a different T.
  // Override only a conflicting label attributable to a known sibling.
  function siblingHint(source,local,remote){
    if(!source || source.revision!==rel.revision) return false;
    const site=source.sites.get(local);
    if(!site || local.label.trim()===remote.label.trim()) return false;
    const {facts}=source, {meta,calls}=facts.file;
    source.calls ??= new Map(calls.map(c=>[c.index,c]));
    const call=source.calls.get(site.index);
    if(!meta.valid || !meta.target || !call?.args.some(a=>a?.type?.includes('<'))) return false;
    const method=facts.methodFor(call);
    if(!method || method.sdk || method.specialized || method.parameters?.length) return false;
    const owner=rel.generationType(method.owner,method);
    if(!owner || owner.partialHeader || owner.parameters.length || owner.path!==method.path) return false;
    const declaration=rel.facts(method.path,rel.sourceOf(method.path))?.file.meta;
    const known=(t,scope)=>typeof t==='string' && rel.knownArgument(t,scope,intel,0,true,true);
    if(declaration?.target!==meta.target || !call.args.every(a=>known(a?.type,meta)) ||
        !method.params.every(p=>known(p.type,meta))) return false;
    const matches=(m,label)=>{
      if(site.parameter!=null) return label.trim()===m.params[site.parameter]?.name+':';
      const type=rel.generationType(m.ret,m);
      if(!type || type.partialHeader || type.parameters.length) return false;
      const value=label.replace(/^:\s*/,'').trim();
      return value===type.name || value===type.namespace+'.'+type.name;
    };
    return matches(method,local.label) && !matches(method,remote.label) && owner.methods.some(other=>
      other.name===method.name && other.offset!==method.offset && !other.parameters?.length &&
      other.modifiers.includes('static')===method.modifiers.includes('static') &&
      other.params.length===call.args.length && other.params.every(p=>known(p.type,declaration)) &&
      matches(other,remote.label));
  }
  function mergeHints(local,remote,options){
    const merged=new Map();
    const source=hintSources.get(local);
    const uncertain=source?.uncertain && source.revision===rel.revision &&
      !source.model.isDisposed?.() && source.version===source.model.getVersionId() && source.uncertain;
    for(const h of [...local,...remote]) {
      if(!h.label || !(h.kind===2?options.parameters:options.types)) continue;
      const {lineNumber,column}=h.position;
      const id=lineNumber+':'+column+':'+h.kind;
      const evidence=uncertain && uncertain.get(id);
      if(evidence && [...evidence.returns].some(t=>h.label.trim()===': '+t.name ||
          h.label.trim()===': '+t.namespace+'.'+t.name)){
        merged.set(id,{...h,label:h.label+'（类型未确认）',
          tooltip:`多个导入命名空间都声明了 ${evidence.name}，不同重载的返回类型不同。请用命名空间限定该类型。`});
      }else if(!merged.has(id) || !siblingHint(source,merged.get(id),h)) merged.set(id,h);
    }
    return [...merged.values()].sort((a,b)=>a.position.lineNumber-b.position.lineNumber || a.position.column-b.position.column);
  }

  function checkLocalName({binding,method},source,newName){
    const owner=rel.uniqueType(method.owner);
    if(!owner || rel.hierarchy(owner).entries.some(e=>e.type.fields.has(newName)||e.type.methods.some(m=>m.name===newName)))
      throw Error('新名称可能遮蔽同名成员');
    const body=rel.facts(method.path,source)?.file.bodies.find(b=>b.method===method);
    if(!body || body.variables.some(b=>b!==binding && b.name===newName)) throw Error('当前方法已经使用该名称');
    const tokens=rel.tokenize('',source.slice(method.begin,method.end));
    if(tokens.text.includes(newName)) throw Error('新名称与方法中的其他标识符冲突');
    return tokens;
  }

  // Compare both directions. Token equality alone cannot prove which overload,
  // contract, or lexical binding a language-server edit belongs to.
  function checkRenameCoverage(files,origin,name,newName){
    const edits=new Map(), expected=new Set(), shadows=new Map();
    for(const file of files) for(const {range:{start}} of file.edits){
      const point={path:file.path,line:start.line+1,column:start.character+1};
      edits.set(location(point),point);
    }
    if(!edits.has(location(origin))) throw Error('结果缺少当前符号，请刷新工程后重试');
    if(rel.ambiguityAt(origin)) throw Error('当前调用存在重载歧义，请先核对候选声明');
    const requireSite=(point,kind)=>{
      const id=location(point);
      if(!edits.has(id)) throw Error(`${point.path} 第 ${point.line} 行，语言服务遗漏了已知的${kind}，已停止重命名`);
      if(point.qualified===false && !point.isNew){
        // Restrict this check to bare member uses. this.Count, obj.Count and
        // object initializer keys still denote the member in a shadowing scope.
        if(!shadows.has(point.path)){
          const file=rel.facts(point.path,rel.sourceOf(point.path)).file;
          shadows.set(point.path,file.bodies.flatMap(body=>body.variables.filter(v=>v.name===newName)));
        }
        if(shadows.get(point.path).some(v=>v.start.offset<=point.offset && point.offset<v.end?.offset))
          throw Error(`${point.path} 第 ${point.line} 行，新名称会被参数或局部变量遮蔽，请先明确成员的接收对象`);
      }
      expected.add(id);
    };
    const local=rel.localAtPoint(origin);
    if(local){
      checkLocalName(local,rel.sourceOf(origin.path),newName);
      requireSite(local.binding.declaration,'局部声明');
      for(const site of local.binding.uses) requireSite(site,'局部引用');
    }else{
      const sym=rel.at(origin)?.symbol;
      const group=sym?.name===name && rel.renameGroup(sym);
      if(!group?.length) throw Error('本地索引无法确认此声明，请核对代码后重试');
      for(const data of group){
        const member=data.symbol;
        if(data.ambiguous?.length) throw Error('存在未确定重载的调用，请先在引用面板核对，已停止重命名');
        const pending=data.unconfirmedCalls?.find(site=>!rel.libraryAt(site));
        if(pending) throw Error(`${pending.path} 第 ${pending.line} 行无法确认 ${name} 的调用归属，已停止重命名`);
        requireSite(member,'声明、调用或实现');
        for(const {site} of data.callbackRefs) requireSite(site,'事件或委托引用');
        for(const {site} of data.memberRefs || []) requireSite(site,'字段或属性引用');
        for(const {site} of data.incoming) requireSite(site,'声明、调用或实现');
        for(const site of data.typeSites || []) requireSite(site,'类型引用');
        if(member.ctor) continue;
        if(data.typeSites){
          if(rel.uniqueType(newName)!==undefined) throw Error('工程中已有同名类型');
          continue;
        }
        const owner=rel.uniqueType(member.owner);
        if(owner && (owner.name===newName || rel.hierarchy(owner).entries.some(({type})=>
          type.fields.has(newName) || type.methods.some(m=>m.name===newName) || type.genericMethods.has(newName))))
          throw Error('所属类型或基类已有同名成员');
      }
    }
    for(const [id,point] of edits){
      if(expected.has(id)) continue;
      const reason=rel.localAtPoint(point) || rel.at(point) ? '其他声明的同名引用' : '无法确认的同名位置';
      throw Error(`${point.path} 第 ${point.line} 行第 ${point.column} 列包含${reason}，已停止重命名`);
    }
  }

  // Conservative rename. Refuse references the project index cannot account for.
  function localRename(origin,oldName,newName){
    if(!global.ZanRefactor.validName(newName)||oldName===newName) throw Error('请输入有效的新名称');
    if(rel.ambiguityAt(origin)) throw Error('当前调用存在重载歧义，请先核对候选声明');
    const local=rel.localAtPoint(origin), groups=new Map();
    const add=p=>{
      if(!p?.path || p.name!==oldName) throw Error('引用位置不完整，请刷新索引');
      if(!groups.has(p.path)) groups.set(p.path,new Map());
      groups.get(p.path).set(location(p),edit(p.line-1,p.column-1,oldName.length,newName));
    };
    if(local){
      const {binding,method}=local, source=rel.sourceOf(origin.path);
      if(binding.kind==='parameter' && (method.docs?.params?.[oldName] || method.modifiers.includes('override')))
        throw Error('参数涉及文档或重写，请使用语言服务重命名');
      const tokens=checkLocalName(local,source,newName);
      if(binding.kind==='parameter') for(const d of rel.documents()) {
        if(d.source.includes(oldName) && new RegExp('\\b'+oldName+'\\s*:').test(d.source)) throw Error('工程中可能存在命名实参，请使用语言服务');
      }
      add(binding.declaration);binding.uses.forEach(add);
      for(let i=0;i<tokens.text.length;i++){
        if(tokens.text[i]!==oldName || ['.','?.'].includes(tokens.text[i-1])) continue;
        const point=tokens.positions[i], absolute=method.begin+point.offset;
        const known=[binding.declaration,...binding.uses].some(p=>p.offset===absolute);
        if(!known && absolute>=binding.start.offset && absolute<binding.end.offset)
          throw Error('方法内存在有歧义的同名位置，请使用语言服务');
      }
    } else {
      const info=rel.at(origin), sym=info?.symbol;
      if(!sym || !['method','property','field'].includes(sym.kind) || sym.ctor || sym.name==='Main' || info.delegate || info.bases.length ||
          info.implementations.length || sym.modifiers.some(m=>['abstract','virtual','override','extern','partial'].includes(m)))
        throw Error('离线模式支持局部变量、普通参数和可确认的工程成员，当前符号需要语言服务');
      const owner=rel.uniqueType(sym.owner);
      if(!owner || owner.kind==='interface' || owner.modifiers.includes('partial') || !rel.hierarchy(owner).complete ||
          owner.name===newName || rel.uniqueType(newName) || rel.hierarchy(owner).entries.some(e=>
          e.type.fields.has(newName)||e.type.methods.some(m=>m.name===newName))) throw Error('所属类型或基类已有同名成员，或声明不唯一');
      add(sym);
      for(const ref of [...info.incoming,...(info.memberRefs||[]),...info.callbackRefs]) add(ref.site);
      // Method groups, reflection, inactive source and partially typed expressions can be unbound.
      // Do not silently change a subset of matching code tokens.
      for(const d of rel.documents()){
        if(!d.source.includes(oldName) && !d.source.includes(newName)) continue;
        const known=groups.get(d.path), {text,positions}=rel.tokenize(d.path,d.source);
        for(let i=0;i<text.length;i++){
          const word=text[i],point=positions[i];
          if(word!==oldName && word!==newName) continue;
          if(word===oldName && known?.has(location(point))) continue;
          const other=rel.at(point)?.symbol, binding=rel.localAtPoint(point);
          if(word===oldName && (binding || (other && other!==sym))) continue;
          if(word===newName){
            const enclosing=rel.methodAt(point)?.owner, type=rel.uniqueType(other?.owner || enclosing);
            const inherited=type && rel.hierarchy(type).entries.some(e=>e.type===owner);
            if(!inherited && !known && other?.owner!==sym.owner) continue;
            if(!inherited && other && other.owner!==sym.owner && !binding) continue;
          }
          throw Error(`${d.path} 第 ${point.line} 行存在${word===oldName?'无法确认的同名位置':'潜在名称冲突'}，请使用语言服务`);
        }
      }
    }
    return [...groups].map(([path,map])=>{
      const source=rel.sourceOf(path), plan=global.ZanRefactor.renameChanges(source,[...map.values()],oldName,newName);
      if(!plan) throw Error('代码位置已变化，请重新预览');
      return {path,source,...plan};
    });
  }

  // A change of signature is only valid when every use can be edited. Accept
  // one new scalar and a matching literal, so no caller-dependent names or side effects enter the edit.
  function appendParameter(origin,name,type,value){
    const info=rel.at(origin), m=info?.symbol, owner=m && rel.uniqueType(m.owner);
    if(!m || m.kind!=='method' || !owner || !m.concrete || m.ctor || m.name==='Main' ||
        m.parameters?.length || m.params.some(p=>p.name===name) || owner.parameters.length || owner.kind!=='class' || owner.modifiers.includes('partial') ||
        m.modifiers.some(k=>['extern','override','virtual','abstract','partial'].includes(k)) ||
        info.callbackRefs.length || info.implementations.length || info.bases.length ||
        !rel.hierarchy(owner).complete || rel.hierarchy(owner).entries.some(e=>e.type.methods.some(s=>s!==m && s.name===m.name)))
      throw Error('请定位到普通工程方法。重载、泛型、入口、继承契约及委托绑定暂不支持');
    if(!global.ZanRefactor.validName(name) || name===m.name || rel.uniqueType(name) ||
        rel.hierarchy(owner).entries.some(e=>e.type.fields.has(name) || e.type.methods.some(s=>s.name===name))) throw Error('参数名无效或与成员冲突');
    const allowed={int:/^(?:0|[1-9]\d{0,9})$/,bool:/^(?:true|false)$/,string:/^"[^"\\\r\n]*"$/};
    if(!Object.hasOwn(allowed,type) || !allowed[type].test(value) || (type==='int' && Number(value)>2147483647))
      throw Error('请填写与参数类型一致的字面量，例如 1、true 或 "文本"');
    const sites=new Map([m,...info.incoming.map(e=>e.site)].map(site=>[location(site),site]));
    const plans=[];
    for(const {path,source} of rel.documents()){
      if(!source.includes(m.name)) continue;
      const {text,positions,pair,parts}=rel.tokenize(path,source), edits=[], rows=new Map(), lines=source.split(/\r?\n/);
      for(let i=0;i<text.length;i++){
        const point=positions[i];
        if(path===m.path && point.offset>=m.begin && point.offset<m.end && text[i]===name) throw Error('方法中已有同名标识符');
        if(text[i]!==m.name) continue;
        const id=location(point), site=sites.get(id);
        if(!site){
          const other=rel.at(point)?.symbol;
          if(other && other!==m && other.owner!==m.owner) continue;
          throw Error(`${path} 第 ${point.line} 行存在未确认的同名引用，已停止修改`);
        }
        const open=i+1,close=pair[open];
        if(text[open]!=='(' || !close || text[close-1]===',' || parts(open+1,close,site===m).length!==m.params.length ||
            (site===m && text.slice(open+1,close).some(t=>['=','params','ref','out','in'].includes(t))) ||
            (site!==m && text.slice(open+1,close).includes(':'))) throw Error('不支持命名实参、可选参数或不完整调用');
        const {line,column}=positions[close];
        const inserted=(m.params.length?', ':'')+(site===m?type+' '+name:value);
        edits.push(edit(line-1,column-1,0,inserted));sites.delete(id);
        if(!rows.has(line))rows.set(line,{line,before:lines[line-1],after:lines[line-1]});
      }
      for(const e of [...edits].sort((a,b)=>b.range.start.character-a.range.start.character)){
        const {line,character}=e.range.start, row=rows.get(line+1);
        row.after=row.after.slice(0,character)+e.newText+row.after.slice(character);
      }
      if(edits.length)plans.push({path,source,edits,rows:[...rows.values()]});
    }
    if(sites.size || !plans.length) throw Error('方法或调用位置已变化');
    return plans;
  }

  // Literal, single-line edits. UTF-16 positions are shared by the preview and Monaco.
  function replacements(documents,{query,replacement,caseSensitive,wholeWord,codeOnly,filter=''}){
    if(!query || /[\r\n]/.test(query+replacement)) throw Error('请输入单行查找和替换内容');
    const wordEnd=/[\p{L}\p{N}\p{M}_]$/u,wordStart=/^[\p{L}\p{N}\p{M}_]/u;
    const regex=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),caseSensitive?'g':'gi');
    const files=[];
    let total=0;
    for(const {path,source} of documents){
      if(!/\.zan$/i.test(path) || !key(path).includes(key(filter.trim()))) continue;
      const edits=[],rows=[];
      const skip=codeOnly ? rel.tokenize(path,source).inText : null;
      const lines=source.split('\n');
      let offset=0;
      for(let line=0;line<lines.length;line++){
        const before=lines[line].replace(/\r$/,''), start=edits.length;
        let cursor=0,after='';
        for(const match of before.matchAll(regex)){
          const at=match.index,end=at+match[0].length;
          if(match[0]===replacement || (wholeWord && (wordEnd.test(before.slice(Math.max(0,at-2),at)) || wordStart.test(before.slice(end,end+2))))) continue;
          if(skip && (skip(offset+at) || skip(offset+end) || /["']|\/\/|\/\*/.test(match[0]))) continue;
          if(++total>5000) throw Error('超过 5000 处修改，请限定路径或缩小查找范围');
          after+=before.slice(cursor,at)+replacement;cursor=end;
          edits.push(edit(line,at,match[0].length,replacement));
        }
        if(edits.length>start) rows.push({line:line+1,before,after:after+before.slice(cursor)});
        offset+=lines[line].length+1;
      }
      if(edits.length) files.push({path,source,edits,rows});
    }
    return files;
  }
  global.ZanWorkspace={semanticTokens,hints,serverHints,nameAt,mergeHints,checkRenameCoverage,localRename,replacements,appendParameter};
})(window);
