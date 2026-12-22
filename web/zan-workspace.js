// Semantic presentation and cross-file edits use the same indexed document versions as navigation.
(function(global){
  'use strict';
  const rel=global.ZanRelations, intel=global.ZanIntelliSense;
  const idRe=/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/;
  const kw=w=>rel.canonKeyword?rel.canonKeyword(w):w;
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
      if(!idRe.test(word)||keywords.has(word)||keywords.has(kw(word))) continue;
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
        if(!rel.literalType(p.name) && !['null','new','-','+'].includes(kw(p.name))) return;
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
           !idRe.test(text[i-1]) || !['var','let'].includes(kw(text[i-2]))) continue;
      }else if(h.kind===2){
        const p=positions[i],literal=text[i];
        if(p?.line!==lineNumber || p.column!==column || !['(',','].includes(text[i-1])) continue;
        if(!rel.literalType(literal) && kw(literal)!=='null' && !/^\d/.test(literal) &&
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
      if(binding.kind==='parameter') {
        const escOld=oldName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const namedArgRe=new RegExp('(?:^|[^A-Za-z0-9_\\u4e00-\\u9fff\\u3400-\\u4dbf])'+escOld+'\\s*:');
        for(const d of rel.documents()) {
          if(d.source.includes(oldName) && namedArgRe.test(d.source)) throw Error('工程中可能存在命名实参，请使用语言服务');
        }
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

  // A change of signature is only valid when every use in the full overload/contract
  // group can be edited. Accept one new scalar and a matching literal, so no
  // caller-dependent names or side effects enter the edit.
  function appendParameter(origin,name,type,value){
    if(rel.ambiguityAt(origin)) throw Error('当前调用存在重载歧义，请先核对候选声明');
    const info=rel.at(origin), m=info?.symbol;
    if(!m || m.kind!=='method' || m.ctor || m.name==='Main' ||
        m.modifiers.some(k=>['extern','partial'].includes(k)))
      throw Error('请定位到工程方法声明或调用处（入口、构造函数、extern 及 partial 方法暂不支持）');
    const group=rel.renameGroup(m);
    if(!group.length) throw Error('无法确认完整的继承契约或声明不唯一，暂不支持');
    const normType=t=>(t||'').replace(/\s+/g,'');
    const memberSet=new Set(group.map(d=>d.symbol));
    const owners=new Map();
    for(const data of group){
      const member=data.symbol, owner=rel.uniqueType(member.owner);
      if(!owner || owner.modifiers.includes('partial') || member.kind!=='method' || member.ctor || member.name==='Main' ||
          member.modifiers.some(k=>['extern','partial'].includes(k)) || member.params.length!==m.params.length ||
          !rel.hierarchy(owner).complete)
        throw Error('继承契约包含不完整或不支持的声明，已停止修改');
      if(data.ambiguous?.length) throw Error('存在未确定重载的调用，请先核对候选声明');
      const pending=data.unconfirmedCalls?.find(site=>!rel.libraryAt(site));
      if(pending) throw Error(`${pending.path} 第 ${pending.line} 行存在未确认的同名引用，已停止修改`);
      owners.set(member,owner);
    }
    if(!global.ZanRefactor.validName(name) || name===m.name || rel.uniqueType(name))
      throw Error('参数名无效或与成员冲突');
    for(const data of group){
      const member=data.symbol, owner=owners.get(member);
      if(member.params.some(p=>p.name===name) || owner.parameters.includes(name) || member.parameters?.includes(name) ||
          rel.hierarchy(owner).entries.some(e=>e.type.fields.has(name) || e.type.methods.some(s=>s.name===name)))
        throw Error('参数名无效或与成员冲突');
      const targetSig=[...member.params.map(p=>normType(p.type)),normType(type)].join(',');
      const genericArity=member.parameters?.length || 0;
      if(rel.hierarchy(owner).entries.some(e=>e.type.methods.some(s=>
          s.name===member.name && !memberSet.has(s) && (s.parameters?.length||0)===genericArity &&
          s.params.length===member.params.length+1 && s.params.map(p=>normType(p.type)).join(',')===targetSig)))
        throw Error('追加参数后会与现有重载签名冲突');
    }
    const allowed={int:/^(?:0|[1-9]\d{0,9})$/,bool:/^(?:true|false|真|假)$/,string:/^"[^"\\\r\n]*"$/};
    if(!Object.hasOwn(allowed,type) || !allowed[type].test(value) || (type==='int' && Number(value)>2147483647))
      throw Error('请填写与参数类型一致的字面量，例如 1、true 或 "文本"');
    const sites=new Map();
    for(const data of group){
      const member=data.symbol;
      sites.set(location(member),{site:member,kind:'decl',member});
      for(const {site} of data.incoming) sites.set(location(site),{site,kind:'call',member});
      for(const ref of data.callbackRefs){
        if(ref.lambda){
          sites.set(location(ref.site),{site:ref.site,kind:'call',member});
        }else{
          if(ref.kind==='退订') throw Error('事件退订使用委托方法组（-=），无法自动包装为 Lambda，请先手动调整');
          if(member.parameters?.length) throw Error('泛型方法组委托绑定暂不支持自动包装为 Lambda');
          sites.set(location(ref.site),{site:ref.site,kind:'delegate',refKind:ref.kind,member});
        }
      }
    }
    const memberBodies=group.map(d=>d.symbol).filter(s=>s.concrete && s.begin!=null && s.end!=null);
    const plans=[];
    for(const {path,source} of rel.documents()){
      if(!source.includes(m.name)) continue;
      const {text,positions,pair,parts}=rel.tokenize(path,source), edits=[], rows=new Map(), lines=source.split(/\r?\n/);
      const fileBodies=memberBodies.filter(s=>key(s.path)===key(path));
      for(let i=0;i<text.length;i++){
        const point=positions[i];
        if(text[i]===name && fileBodies.some(s=>point.offset>=s.begin && point.offset<s.end))
          throw Error('方法中已有同名标识符');
        if(text[i]!==m.name) continue;
        const id=location(point), entry=sites.get(id);
        if(!entry){
          if(rel.localAtPoint(point)) continue;
          const other=rel.at(point)?.symbol;
          if(other && !memberSet.has(other)) continue;
          throw Error(`${path} 第 ${point.line} 行存在未确认的同名引用，已停止修改`);
        }
        const {kind,member}=entry;
        if(kind==='delegate'){
          let start=i;
          while(start>=2 && text[start-1]==='.'){
            if(idRe.test(text[start-2])){start-=2;continue;}
            if(text[start-2]==='>'){
              const lt=rel.anglePair(text,start-2);
              if(lt>0 && idRe.test(text[lt-1])){start=lt-1;continue;}
            }
            throw Error(`${path} 第 ${point.line} 行委托方法组包含复杂接收者表达式，无法安全包装为 Lambda`);
          }
          if(start>=1 && text[start-1]==='.') throw Error(`${path} 第 ${point.line} 行委托方法组包含复杂接收者表达式，无法安全包装为 Lambda`);
          if(positions[start].line!==point.line) throw Error(`${path} 第 ${point.line} 行委托方法组跨行，暂不支持自动包装为 Lambda`);
          const rootId=start<i?text[start]:'';
          const used=new Set(rootId?[rootId]:[]);
          const fwdParams=member.params.map((p,idx)=>{
            let pname=p.name && idRe.test(p.name) ? p.name : 'p'+(idx+1);
            if(used.has(pname)){
              let n=1;
              pname='_p'+(idx+1);
              while(used.has(pname)) pname='_p'+(idx+1)+'_'+(++n);
            }
            used.add(pname);
            return pname;
          });
          const targetExpr=source.slice(positions[start].offset,point.offset+text[i].length);
          const fwdArgs=[...fwdParams,value].join(', ');
          const lambdaText=`(${fwdParams.join(', ')}) => ${targetExpr}(${fwdArgs})`;
          const spanLen=point.offset+text[i].length-positions[start].offset;
          edits.push(edit(point.line-1,positions[start].column-1,spanLen,lambdaText));
          sites.delete(id);
          if(!rows.has(point.line))rows.set(point.line,{line:point.line,before:lines[point.line-1],after:lines[point.line-1]});
          continue;
        }
        const open=text[i+1]==='<'?rel.anglePair(text,i+1)+1:i+1;
        const close=open>i?pair[open]:0;
        const isDecl=kind==='decl';
        if(open<=i || text[open]!=='(' || !close || text[close-1]===',' || parts(open+1,close,isDecl).length!==member.params.length ||
            (isDecl && text.slice(open+1,close).some(t=>['=','params','ref','out','in'].includes(kw(t)))) ||
            (!isDecl && text.slice(open+1,close).includes(':'))) throw Error('不支持命名实参、可选参数或不完整调用');
        const {line,column}=positions[close];
        const declType=isDecl ? (global.ZanActions?.formatType?.(type, !!rel.detectChineseStyle?.(source)) || type) : type;
        const inserted=(member.params.length?', ':'')+(isDecl?declType+' '+name:value);
        edits.push(edit(line-1,column-1,0,inserted));sites.delete(id);
        if(!rows.has(line))rows.set(line,{line,before:lines[line-1],after:lines[line-1]});
      }
      for(const e of [...edits].sort((a,b)=>b.range.start.character-a.range.start.character)){
        const {line,character}=e.range.start, endCol=e.range.end.character, row=rows.get(line+1);
        row.after=row.after.slice(0,character)+e.newText+row.after.slice(endCol);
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
