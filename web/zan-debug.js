// Zan debug builds currently describe managed references as byte* in DWARF.
// Prefer DAP children. Only decode simple layouts when the build and source agree.
(function(global) {
  const scalars = new Map([
    ['int',['int',4]], ['uint',['unsigned int',4]], ['long',['long long',8]], ['ulong',['unsigned long long',8]],
    ['float',['float',4]], ['double',['double',8]], ['short',['short',2]], ['ushort',['unsigned short',2]]
  ]);
  const ident = /^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/;
  const idCh = /[A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]/;
  const key = path=>path?.replace(/\\/g,'/').toLowerCase();
  const opaque = type=>/^byte\s*\*$/.test(type);
  const fail = error=>({ok:false,error});
  const stale = ()=>fail('暂停位置或栈帧已改变');
  const unsupported = ()=>fail('无法确认该变量的 Zan 类型或内存布局');
  const pageSize = 12;

  // Only the final, standalone line is a candidate. The model never supplies a
  // path, expression or breakpoint options. Resolve the method in local source.
  function suggestedBreakpoint(answer,origin,source) {
    if (!origin || !source || !answer || /<\/?(?:think|thought|reasoning)>/i.test(answer)) return null;
    const lines=answer.trimEnd().split(/\r?\n/);
    const match=/^建议断点 L([1-9]\d{0,6})$/.exec(lines.at(-1));
    if (!match || lines.filter(s=>s.startsWith('建议断点 L')).length!==1) return null;
    let fence='';
    for (const row of lines) {
      const marker=/^\s*(`{3,}|~{3,})/.exec(row)?.[1];
      if (!fence && marker) fence=marker;
      else if (marker?.startsWith(fence) && row.trim()===marker) fence='';
    }
    const line=Number(match[1]);
    if (fence || line===origin.line || Math.abs(line-origin.line)>2) return null;
    const code=source.split(/\r?\n/)[line-1];
    if (!code?.trim() || new TextEncoder().encode(code).length>400) return null;
    const rel=global.ZanRelations, file=rel.analyze(source,origin.path);
    const {positions,text}=file.tokens;
    const index=positions.findIndex(p=>p.line===line);
    const kw = rel.canonKeyword ? rel.canonKeyword(text[index]) : text[index];
    if (index<0 || !ident.test(text[index]) || ['else','catch','finally','case','default'].includes(kw)) return null;
    const column=positions[index].column;
    const from=rel.scopeAt(file,{lineNumber:origin.line,column:1});
    const to=rel.scopeAt(file,{lineNumber:line,column});
    if (!from?.method || from.method!==to?.method || from.inLambda || to.inLambda || to.inInitializer) return null;
    return {line,column,code:code.trim()};
  }

  function validWatch(expr) {
    return typeof expr==='string' && expr.length>0 && expr.length<=256 &&
      /^[\p{L}\p{N}_ .\[\]+*/%&|^~<>!?=()-]+$/u.test(expr) &&
      !/(?:\+\+|--|<<=|>>=|(?<![=!<>])=(?!=)|[\w\p{L}\])]\s*\(|\b(?:new|delete|call|set)\b)/u.test(expr);
  }

  // Select the path up to the hovered segment, never a suffix of a call or another receiver.
  function pathAt(line,column) {
    const offset=column-1;
    const pathRe=/[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\s*(?:\.\s*[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|\[\s*(?:\d+|[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\s*\]))*/g;
    const partRe=/[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|\[[^\]]+\]/g;
    for (const match of line.matchAll(pathRe)) {
      if (match.index>0 && idCh.test(line[match.index-1])) continue;
      if (offset<match.index || offset>match.index+match[0].length || /\.\s*$/.test(line.slice(0,match.index))) continue;
      for (const part of match[0].matchAll(partRe)) {
        const end=part.index+part[0].length;
        const inside=offset>=match.index+part.index && offset<match.index+end;
        const atEnd=offset===match.index+end && end===match[0].length;
        if (!inside && !atEnd) continue;
        if (/^\s*\(/.test(line.slice(match.index+end))) return null;
        return {expression:match[0].slice(0,end).replace(/\s/g,''),column:match.index+1};
      }
    }
    return null;
  }

  function create(st,api,invoke,current,edited) {
    const {frameId,stopId,frameVersion}=st;
    const context={frameId,stopId,frameVersion};
    const frame=st.frames.find(f=>f.id===frameId);
    const rel=global.ZanRelations;
    const source=frame.path && rel.sourceOf(frame.path);
    const supported=api?.target?.alias==='win-x64' && api.target.pointerBits===64 && Array.isArray(api.types);
    const syntax=source ? rel.analyze(source,frame.path) : null;
    const scope=syntax && rel.scopeAt(syntax,{lineNumber:frame.line,column:frame.column || 1});
    const types=new Map(), layouts=new Map(), roots=new Map(), reads=new Map();
    const valid=()=>current() && !edited.size;
    if (supported) for (const t of api.types) types.set(t.name,types.has(t.name) ? null : t);
    const owner=types.get(scope?.owner?.name);
    const exact=owner && key(owner.file)===key(frame.path) && owner.methods.some(m=>m.name===scope.method.name && m.line===scope.method.line);
    const declarations=new Map();
    const body=syntax?.bodies.find(b=>b.method===scope?.method);
    if (scope && !edited.size) for (const v of body?.variables || []) {
      if (!declarations.has(v.name)) declarations.set(v.name,[]);
      declarations.get(v.name).push(v);
    }
    const binding=name=>{
      const b=scope?.bindings.get(name);
      if (!exact || !b || typeof b.type!=='string' || !ident.test(name)) return null;
      if (st.locals.filter(v=>v.name===name).length!==1) return null;
      return b.type;
    };
    function descriptor(type) {
      if (scalars.has(type)) {
        const [cast,size]=scalars.get(type);
        return {type,cast,size};
      }
      if (type.endsWith('[]') && scalars.has(type.slice(0,-2))) return {type,cast:'void*',size:8,element:type.slice(0,-2)};
      if (types.get(type)?.kind==='class') return {type,cast:'void*',size:8,object:true};
      return null;
    }
    function fields(type) {
      if (layouts.has(type)) return layouts.get(type);
      layouts.set(type,null);
      const t=types.get(type), decl=rel.uniqueType(type);
      if (!t || !decl || key(t.file)!==key(decl.path) || t.line!==decl.line || t.isPartial || t.isAbstract ||
          t.baseType || t.interfaces.length || t.typeParams.length || t.methods.some(m=>m.isVirtual || m.isOverride) ||
          /\b(?:StructLayout|FieldOffset|Pack|LayoutKind|weak|virtual|override|extern)\b|^\s*#/m.test(rel.sourceOf(t.file) || '')) return null;
      const list=t.fields.filter(f=>!f.isStatic && !f.isConst);
      const defs=decl.fieldDefs.filter(f=>!f.modifiers.some(m=>m==='static'||m==='const'));
      if (defs.length!==list.length) return null;
      const result=[];
      let size=0;
      // Same sequential placement as FieldLayout.Place. Never skip an unknown field.
      for (const [i,f] of list.entries()) {
        const d=defs[i];
        if (f.kind!=='field' || d.kind!=='field' || !ident.test(f.name) || d.name!==f.name || d.line!==f.line ||
            (f.type!==d.type && f.type!==types.get(d.type)?.fullName)) return null;
        const info=descriptor(d.type);
        if (!info) return null;
        const offset=Math.ceil(size/info.size)*info.size;
        result.push({...info,name:f.name,offset});
        size=offset+info.size;
      }
      layouts.set(type,result);
      return result;
    }
    function fromValue(name,value,path,expr,info) {
      if (info?.object || info?.element) {
        const address=/^0x[0-9a-f]+/i.exec(value)?.[0];
        if (!address) return {name,value:'无法读取',error:'调试器未返回地址'};
        const empty=/^0x0+$/i.test(address);
        const children=info.object && !empty ? fields(info.type) : null;
        return {name,type:info.type,path,expr,value:empty?'null':`{${info.type}}`,address,empty,
          expandable:!empty && !!(info.element || children?.length),children,element:info.element};
      }
      return {name,value,type:info?.type,path,expr};
    }
    const locals=st.locals.map(v=>{
      const name=v.name, type=binding(name);
      const declared=declarations.get(name);
      if (declared && (!scope.bindings.has(name) || declared.length>1)) {
        const later=declared.every(d=>d.declaration.line>=frame.line);
        const label=declared.length>1?'同名变量无法区分':later?'尚未进入作用域':'不在当前作用域';
        roots.set(name,{error:label});
        return {name,type:declared.length===1 && typeof declared[0].type==='string'?declared[0].type:'',value:label,error:label};
      }
      const info=type && descriptor(type);
      let node={...v,path:name,expr:name,expandable:v.variablesReference>0};
      if (opaque(v.type) && !node.expandable) {
        if (!edited.size && (info?.object || info?.element)) node=fromValue(name,v.value,name,name,info);
        else node.value=v.value.match(/^0x[\da-f]+/i)?.[0] || '类型不可用';
      }
      node.editable=type==='int' && !edited.size && v.type==='int' && /^-?\d+$/.test(v.value) && ident.test(name) && st.locals.filter(x=>x.name===name).length===1;
      if (roots.has(name)) roots.set(name,null); else roots.set(name,node);
      return node;
    });
    async function read(expression) {
      if (!current()) return stale();
      const r=await invoke('wb_dap_eval',{...context,expression});
      return !current() ? stale() : r || fail('读取失败');
    }
    async function length(node) {
      if (!valid()) return unsupported();
      // Zan 64-bit one-dimensional arrays store an i64 length 16 bytes before element zero.
      const expr=`((long long*)(${node.expr}))[-2]`;
      if (!reads.has(expr)) reads.set(expr,read(expr));
      const r=await reads.get(expr);
      if (!r.ok || !/^\d+$/.test(r.result) || +r.result>2147483647) return fail('无法确认数组长度');
      return {ok:true,count:+r.result};
    }
    async function member(node,name) {
      if (!valid()) return unsupported();
      if (node.empty) return fail('对象为 null');
      let expr,info,path;
      if (node.element) {
        const size=await length(node);
        if (!size.ok) return size;
        if (name==='Length') return {ok:true,name,path:node.path+'.Length',type:'int',value:String(size.count),expr:String(size.count)};
        const subscript=/^\[(\d+|[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\]$/.exec(name)?.[1];
        const local=roots.get(subscript);
        const index=/^\d+$/.test(subscript) ? Number(subscript) : local?.editable ? Number(local.value) : NaN;
        if (!Number.isInteger(index) || index<0) return fail('数组下标需为非负整数或当前作用域内的 int 变量');
        if (index>=size.count) return fail(`下标越界，数组长度为 ${size.count}`);
        info=descriptor(node.element);
        expr=`((${info.cast}*)(${node.expr}))[${index}]`;
        path=node.path+name;
      } else {
        info=node.children?.find(f=>f.name===name);
        if (!info) return unsupported();
        expr=`(*(${info.cast}*)((unsigned char*)(${node.expr})+${info.offset}))`;
        path=node.path+'.'+name;
      }
      if (!reads.has(expr)) reads.set(expr,read(expr));
      const r=await reads.get(expr);
      if (!r.ok) return r;
      const child=fromValue(name,r.result,path,expr,info);
      return child.error ? fail(child.error) : {...child,ok:true};
    }
    async function expand(node,start=0) {
      if (!current()) return stale();
      if (node.variablesReference>0) {
        if (!node.items) {
          const res=await invoke('wb_dap_variables',{...context,variablesReference:node.variablesReference});
          if (!current()) return stale();
          if (!Array.isArray(res?.variables)) return fail(res?.error || '无法读取子变量');
          node.items=res.variables.map(v=>({...v,path:v.evaluateName,expandable:v.variablesReference>0}));
        }
        return {ok:true,items:node.items.slice(start,start+pageSize),count:node.items.length};
      }
      if (!valid()) return unsupported();
      const size=node.element ? await length(node) : {ok:true,count:node.children?.length || 0};
      if (!size.ok) return size;
      const items=[];
      for (let i=start;i<Math.min(start+pageSize,size.count);i++) {
        const name=node.element?`[${i}]`:node.children[i].name;
        const child=await member(node,name);
        if (!valid()) return stale();
        items.push(child.ok ? child : {name,value:'无法读取',error:child.error});
      }
      return {ok:true,items,count:size.count};
    }
    async function evaluate(expression) {
      if (!current()) return stale();
      if (/(?:\+\+|--|<<=|>>=|(?<![=!<>])=(?!=))/.test(expression)) return fail('请在局部变量中修改值');
      let translated='',last=0;
      const covered=new Set();
      const evalPathRe=/[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\s*(?:\.\s*[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|\[[^\]]*\]))*/g;
      for (const match of expression.matchAll(evalPathRe)) {
        if (match.index>0 && idCh.test(expression[match.index-1])) continue;
        const parts=match[0].match(/[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|\[[^\]]*\]/g).map(p=>p.replace(/^\[\s*/, '[').replace(/\s*\]$/, ']'));
        const root=parts.shift();
        if (!roots.has(root)) continue;
        let node=roots.get(root);
        if (!node) return fail('当前栈帧中存在同名变量');
        if (node.error) return fail(node.error);
        if (parts.length && opaque(node.type) && !node.variablesReference) return unsupported();
        if (!node.address && !node.variablesReference && !opaque(node.type)) continue;
        if (/\.\s*$/.test(expression.slice(0,match.index))) return unsupported();
        for (const bracket of match[0].matchAll(/\[|\]/g)) covered.add(match.index+bracket.index);
        if (node.variablesReference) continue;
        if (!validWatch(expression)) return unsupported();
        for (const part of parts) {
          node=await member(node,part);
          if (!node.ok) return node;
        }
        if (expression===match[0]) return {...node,ok:true,result:node.value};
        if (node.address || opaque(node.type)) return unsupported();
        translated+=expression.slice(last,match.index)+'('+node.expr+')';
        last=match.index+match[0].length;
      }
      // A residual subscript (e.g. (prices)[1]) would be evaluated as a byte offset by GDB.
      for (const bracket of expression.matchAll(/\[|\]/g)) if (!covered.has(bracket.index)) return unsupported();
      const r=await read(translated+expression.slice(last));
      return {...r,value:r.result,path:expression,expandable:r.variablesReference>0};
    }
    let lines;
    async function valueAt(lineNumber,column) {
      if (!valid() || !scope) return null;
      lines ||= source.split(/\r?\n/);
      const hit=pathAt(lines[lineNumber-1] || '',column);
      if (!hit) return null;
      const binding=rel.localAt(syntax,{lineNumber,column:hit.column})?.binding;
      if (!binding || binding!==scope.bindings.get(binding.name)) return null;
      const node=roots.get(binding.name);
      if (!node || node.error) return null;
      if (hit.expression===binding.name) return {expression:hit.expression,value:node.value};
      if (!node.address) return null;
      const result=await evaluate(hit.expression);
      return valid() && result.ok ? {expression:hit.expression,value:result.result} : null;
    }
    // Show each scalar once, next to its last occurrence up to the paused line.
    // Never evaluate an expression or trigger an additional DAP request to paint the editor.
    function inlineValues(path,range,text){
      if(!valid() || !scope || text!==source || key(path)!==key(frame.path)) return [];
      const lines=new Map();
      for(const b of scope.bindings.values()){
        const node=roots.get(b.name);
        const canonNodeType = rel.canonType ? rel.canonType(node?.type) : node?.type;
        if(!node || node.error || node.expandable || !/^(int|uint|byte|short|long|float|double|char|bool|string)$/.test(canonNodeType)) continue;
        if(declarations.get(b.name)?.length!==1 || (b.kind!=='parameter' && b.declaration.line>=frame.line)) continue;
        const point=b.uses.findLast(p=>p.line<=frame.line) || b.declaration;
        if(point.line<range.startLineNumber || point.line>range.endLineNumber) continue;
        const value=String(node.value).replace(/[\r\n\t]/g,' ');
        if(!lines.has(point.line)) lines.set(point.line,[]);
        lines.get(point.line).push(b.name+' = '+(value.length>42?value.slice(0,42)+'…':value));
      }
      return [...lines].map(([line,items])=>({line,label:items.slice(0,3).join('   ')+(items.length>3?' …':'')}));
    }
    return {locals,expand,evaluate,valueAt,context,inlineValues};
  }
  global.ZanDebug={create,validWatch,pathAt,suggestedBreakpoint};
})(window);
