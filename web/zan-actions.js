// Local quick fixes. Each operation edits one target document against its indexed snapshot.
(function (global) {
  'use strict';
  const relations = global.ZanRelations;
  const ident = /^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/;
  const typeRe = /^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf.<>?,\[\]]*$/;
  const paramTypeRe = /^(?:(?:ref|out|in|params) )?[A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf.<>?,\[\]]+$/;
  const typeTokenRe = /[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)*/g;
  const { substitute, generationType } = relations;
  const canonKeyword = relations.canonKeyword || (w => w);
  const isCnStyle = src => !!relations.detectChineseStyle?.(src);
  const EN_PRIM_TO_CN = Object.assign(Object.create(null), {
    void: '空', bool: '布尔', byte: '字节', sbyte: '窄整',
    short: '短整', ushort: '无短', int: '整数', uint: '无整',
    long: '长整', ulong: '无长', nint: '指整', float: '浮点',
    double: '小数', decimal: '高精', char: '字符', string: '文本', object: '对象',
    ref: '引用', out: '输出', in: '在'
  });
  const EN_MOD_TO_CN = Object.assign(Object.create(null), {
    public: '公开', private: '私有', protected: '保护', internal: '内部',
    static: '静态', override: '重写', async: '异步', virtual: '虚拟', abstract: '抽象'
  });
  function formatType(type, cn) {
    const clean = String(type || '').replace(/,/g, ', ');
    if (!cn) return clean;
    return clean.replace(/\b(?:void|bool|byte|sbyte|short|ushort|int|uint|long|ulong|nint|float|double|decimal|char|string|object|ref|out|in)\b/g,
      tok => EN_PRIM_TO_CN[tok] || tok);
  }
  const formatMod = (mod, cn) => cn ? (EN_MOD_TO_CN[mod] || mod) : mod;
  const generationHierarchy = type => relations.hierarchy(type, [], generationType);

  function missingMethods(target) {
    if (!target?.bases.length || target.abstract || !['class', 'struct'].includes(target.kind) ||
        generationType(target.name, target) !== target) return [];
    const { entries, complete } = generationHierarchy(target);
    if (!complete) return [];
    const required = new Map(), existing = new Map();
    // Derived classes precede their bases. A concrete override satisfies its ancestors.
    for (const { type, bindings } of entries) {
      for (const method of type.methods) {
        const mods = method.modifiers;
        const isInterface = type.kind === 'interface';
        if (method.parameters?.length || method.name === type.name || (isInterface && (method.concrete || mods.includes('static')))) continue;
        const params = method.params.map(p => ({ name: p.name, type: substitute(p.type, bindings) }));
        const signature = method.name + '(' + params.map(p => p.type).join(',') + ')';
        const ret = substitute(method.ret, bindings);
        if (!isInterface && !mods.includes('abstract')) {
          if (!existing.has(signature)) existing.set(signature, { ret, static: mods.includes('static') });
          continue;
        }
        if (type === target || mods.includes('static')) continue;
        const other = required.get(signature);
        if (other && other.ret !== ret) return [];
        if (!other || !isInterface) {
          required.set(signature, { name: method.name, ret, params, override: !isInterface,
            access: mods.includes('protected') ? 'protected' : mods.includes('internal') ? 'internal' : 'public',
            async: mods.includes('async') });
        }
      }
    }
    const missing = [];
    for (const [signature, method] of required) {
      const implemented = existing.get(signature);
      if (implemented) {
        if (implemented.static || implemented.ret !== method.ret) return [];
        continue;
      }
      // Never paste an unparsed declaration or a source comment into a different file.
      if (target.fields.has(method.name) || !typeRe.test(method.ret) ||
          method.params.some(p => !ident.test(p.name) || !paramTypeRe.test(p.type))) return [];
      missing.push(method);
    }
    return missing;
  }

  function insertMembers(target, source, indentUnit, title, render) {
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const linePrefix = point => source.slice(point.offset - point.column + 1, point.offset);
    const outer = linePrefix(target.start).match(/^[ \t]*/)[0];
    const first = [...target.methods, ...target.fieldDefs].find(m => m.line > target.open.line);
    const inferred = first && linePrefix(first).match(/^[ \t]*/)[0];
    const indent = inferred && inferred.startsWith(outer) && inferred.length > outer.length ? inferred : outer + indentUnit;
    const inner = indent + indent.slice(outer.length);
    const body = render({ indent, inner, eol });
    const close = target.close.offset;
    const prefix = linePrefix(target.close);
    const inline = !!prefix.trim();
    const start = inline ? close : close - prefix.length;
    const gap = source.slice(target.open.offset + 1, start).trim() ? eol : '';
    const text = (inline ? eol : '') + gap + body + eol + (inline ? outer : '');
    return { title, start, text };
  }

  function implement(path, source, line, column, indentUnit = '    ') {
    const target = relations.declarationAt(path, line, column, source);
    const methods = missingMethods(target);
    if (!methods.length) return null;
    const cn = isCnStyle(source);
    const kind = methods.every(m => m.override) ? '实现抽象方法' : methods.some(m => m.override) ? '实现接口和抽象方法' : '实现接口方法';
    return insertMembers(target, source, indentUnit, `${kind}（${methods.length} 项）`, ({ indent, inner, eol }) =>
      methods.map(m => {
        const params = m.params.map(p => formatType(p.type, cn) + ' ' + p.name).join(', ');
        const mods = [m.access, m.override ? 'override' : '', m.async ? 'async' : ''].filter(Boolean).map(x => formatMod(x, cn)).join(' ');
        const throwStmt = cn ? `抛出 新建 System.Exception("TODO ${target.name}.${m.name}");` : `throw new System.Exception("TODO ${target.name}.${m.name}");`;
        return [
          `${indent}${mods} ${formatType(m.ret, cn)} ${m.name}(${params}) {`,
          `${inner}${throwStmt}`,
          `${indent}}`
        ].join(eol);
      }).join(eol + eol));
  }

  // Zan.Compiler.Frontend.TokenTable. Stripping an underscore or changing case can create a keyword.
  const reserved = new Set(`abstract as async await base bool break byte case catch char class const continue decimal default defer delegate do double else enum extern false finally fixed float for foreach get goto if in int interface internal is let lock long namespace nameof new nint not null nuint object operator out override params partial private protected public readonly ref return sbyte sealed set short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unsafe ushort using value var virtual void weak when where while`.split(' '));
  const isReserved = name => reserved.has(name) || !!relations.CN_TO_EN_KW?.[name];
  function parameterName(field, used) {
    const stem = field.replace(/^_+/, '').replace(/^[A-Z]+(?=[A-Z][a-z]|[^A-Z]|$)/, c => c.toLowerCase());
    const base = ident.test(stem) && !isReserved(stem) ? stem : field;
    let name = base;
    for (let i = 2; used.has(name); i++) name = base + i;
    used.add(name);
    return name;
  }
  const constructors = type => type.methods.filter(m => m.ctor && !m.modifiers.includes('static'));
  function fieldContext(path, source, line, column, selection) {
    const header = !selection && relations.declarationAt(path, line, column, source);
    const target = header || (selection ? relations.fieldOwnerInRange(path, source, selection) :
      relations.fieldOwnerAt(path, line, column, source));
    if (!target || target.kind !== 'class' || target.modifiers.includes('static') ||
        target.modifiers.includes('partial') || generationType(target.name, target) !== target) return null;
    const fields = target.fieldDefs.filter(f => f.kind === 'field' &&
      !f.modifiers.some(m => ['const', 'static', 'event'].includes(m)) &&
      (header || (selection ? f.offset >= selection.start && f.offset + f.name.length <= selection.end :
        f.line === line && column >= f.column && column <= f.column + f.name.length)));
    if (!fields.length || new Set(fields.map(f => f.name)).size !== fields.length ||
        fields.some(f => !typeRe.test(f.type) ||
          f.modifiers.some(m => !['public', 'private', 'protected', 'internal', 'readonly'].includes(m)))) return null;
    return { target, fields, header };
  }
  function generateConstructor(path, source, line, column, indentUnit = '    ', selection) {
    const context = fieldContext(path, source, line, column, selection);
    if (!context || context.target.abstract) return null;
    const { target } = context;
    const fields = context.fields.filter(f => !f.initialized);
    if (!fields.length || !generationHierarchy(target).complete) return null;
    // A generated constructor has no base arguments. Avoid silently bypassing required initialization.
    for (const base of target.bases) {
      const parent = generationType(base.name, target);
      if (!base.simple || !parent?.close || parent === target) return null;
      if (parent.kind === 'interface') continue;
      const ctors = constructors(parent);
      if (ctors.length && !ctors.some(c => !c.params.length && !c.modifiers.includes('private'))) return null;
    }
    const existing = constructors(target);
    if (existing.some(c => c.params.length === fields.length && c.params.every((p, i) => p.type === fields[i].type))) return null;
    const used = new Set(target.parameters);
    const params = fields.map(f => ({ field: f.name, type: f.type, name: parameterName(f.name, used) }));
    const cn = isCnStyle(source);
    const pub = formatMod('public', cn), self = cn ? '当前' : 'this';
    return insertMembers(target, source, indentUnit, `生成构造函数（${fields.length} 个字段）`, ({ indent, inner, eol }) => {
      const args = params.map(p => formatType(p.type, cn) + ' ' + p.name).join(', ');
      const lines = [];
      // The first explicit constructor removes the implicit parameterless constructor (E2018).
      if (!existing.length) lines.push(`${indent}${pub} ${target.name}() {}`, '');
      lines.push(`${indent}${pub} ${target.name}(${args}) {`);
      for (const p of params) lines.push(`${inner}${self}.${p.field} = ${p.name};`);
      lines.push(`${indent}}`);
      return lines.join(eol);
    });
  }
  function generateProperties(path, source, line, column, indentUnit = '    ', selection) {
    const context = fieldContext(path, source, line, column, selection);
    if (!context || context.header) return null;
    const { target, fields } = context;
    const { entries, complete } = generationHierarchy(target);
    if (!complete) return null;
    const occupied = new Set([target.name, ...target.parameters]);
    for (const { type } of entries) {
      for (const f of type.fieldDefs) occupied.add(f.name);
      for (const m of type.methods) occupied.add(m.name);
    }
    const properties = [];
    for (const field of fields) {
      if (!field.modifiers.includes('private')) continue;
      const name = field.name.replace(/^_+/, '').replace(/^[a-z]/, c => c.toUpperCase());
      if (!ident.test(name) || occupied.has(name)) continue;
      occupied.add(name);
      properties.push({ name, field });
    }
    if (!properties.length) return null;
    const cn = isCnStyle(source);
    const pub = formatMod('public', cn), self = cn ? '当前' : 'this';
    return insertMembers(target, source, indentUnit, `生成公开属性（${properties.length} 项）`, ({ indent, inner, eol }) =>
      properties.map(({ name, field }) => {
        const lines = [`${indent}${pub} ${formatType(field.type, cn)} ${name} {`,
          cn ? `${inner}读取 { 返回 ${self}.${field.name}; }` : `${inner}get { return ${self}.${field.name}; }`];
        if (!field.modifiers.includes('readonly')) {
          lines.push(cn ? `${inner}写入 { ${self}.${field.name} = value; }` : `${inner}set { ${self}.${field.name} = value; }`);
        }
        lines.push(`${indent}}`);
        return lines.join(eol);
      }).join(eol + eol));
  }
  // Infer only complete, standalone expressions. A nested result or an implicit var
  // initializer has no reliable expected type without compiler-level inference.
  function expectedReturn(tokens, call, start, scope, field) {
    const { text, pair } = tokens;
    const after = pair[call.index + 1] + 1;
    const before = text[start - 1];
    if (before === '(' && pair[start - 1] === after && ['if', 'while'].includes(canonKeyword(text[start - 2]))) return 'bool';
    if (text[after] !== ';') return null;
    if ([';', '{', '}'].includes(before)) return 'void';
    if (canonKeyword(before) === 'return') return call.caller.ctor || call.caller.ret === 'void' ? null : call.caller.ret;
    if (before !== '=' || !ident.test(text[start - 2])) return null;
    const name = text[start - 2];
    if (text[start - 3] === '.') return canonKeyword(text[start - 4]) === 'this' ? field(scope.owner, name) : null;
    if (scope.variables.has(name)) {
      const type = scope.variables.get(name);
      return typeof type === 'string' ? type : null;
    }
    return field(scope.owner, name);
  }

  function generateMethod(path, source, line, column, indentUnit = '    ') {
    const site = relations.callAt(path, line, column, source);
    if (!site) return null;
    const { file, call } = site;
    const scope = relations.scopeAt(file, { lineNumber: line, column });
    if (!scope || isReserved(call.name) || generationType(scope.owner.name, scope.owner) !== scope.owner) return null;
    const owner = scope.owner;
    function field(type, name) {
      if (!type) return null;
      for (const entry of generationHierarchy(type).entries) {
        if (entry.type.fields.has(name)) return substitute(entry.type.fields.get(name), entry.bindings);
      }
      return null;
    }
    function expressionType(expr) {
      if (!expr) return null;
      if ('type' in expr) return expr.type;
      if (canonKeyword(expr.name) === 'this') return owner.name;
      if (expr.name) return field(owner, expr.name);
      if (expr.member) return field(generationType(expressionType(expr.object), owner), expr.member);
      if ('call' in expr) {
        const nested = file.calls.find(c => c.index === expr.call);
        const hit = nested && relations.at(nested);
        const method = hit?.resolvedSymbol || hit?.symbol;
        if (method?.kind !== 'method' || !method.ret) return null;
        // The linked return is already specialized in the caller's scope.
        // A different insertion file can bind even the same short name differently.
        const dest = target.path === path ? file : relations.facts(target.path, relations.sourceOf(target.path))?.file;
        if (!dest) return null;
        // Substitution can introduce a new short name even in the same file.
        // Give scopedType a distinct scope so it also checks that name for ambiguity.
        const destMeta = dest === file ? { ...dest.meta } : dest.meta;
        const ret = relations.scopedType(method.ret, file.meta, destMeta, owner, call.caller);
        if (!ret) return null;
        const origin = method.path ? relations.facts(method.path, relations.sourceOf(method.path))?.file : null;
        if (origin && origin.meta.target !== file.meta.target) return null;
        const declaring = origin?.types.find(t => t.name === method.owner && t.methods.includes(hit.symbol));
        const names = ret.match(typeTokenRe) || [];
        const bindings = new Map();
        for (const name of names) {
          if (target === owner && owner.parameters.includes(name)) continue;
          if (declaring?.parameters.includes(name) || method.parameters?.includes(name) ||
              call.caller.parameters?.includes(name) || target.parameters.includes(name)) return null;
          // Bind substitutions in the caller and original names in the declaring part.
          const ns = !name.includes('.') && (generationType(name, owner) || generationType(name, declaring))?.namespace;
          if (ns && ns !== dest.meta.namespace && !dest.meta.imports.some(u => u.name === ns))
            bindings.set(name, ns + '.' + name);
        }
        return substitute(ret, bindings);
      }
      return null;
    }
    let target = owner, isStatic = call.caller.modifiers.includes('static');
    if (call.qualified) {
      const typeName = expressionType(call.target);
      isStatic = !typeName && !!call.target?.name && canonKeyword(call.target.name) !== 'this';
      target = generationType(isStatic ? call.target.name : typeName, owner);
    } else if (scope.variables.has(call.name)) return null;
    if (!target?.close || target.kind !== 'class' || target.modifiers.includes('partial') ||
        (!isStatic && target.modifiers.includes('static')) || target.name === call.name) return null;
    const { entries, complete } = generationHierarchy(target);
    if (!complete || entries.some(e => e.type.fields.has(call.name) || e.type.genericMethods.has(call.name) ||
        e.type.methods.some(m => m.name === call.name))) return null;
    // Tokenize only when no existing method can handle the call. Keep the common
    // lightbulb path for resolved calls independent of the size of the source file.
    const tokens = relations.tokenize(path, source);
    const { text, pair, parts } = tokens;
    const i = call.index;
    let first = i;
    if (call.qualified) {
      if (text[i - 1] !== '.') return null;
      first -= 2;
      if (text[i - 3] === '.' && canonKeyword(text[i - 4]) === 'this') first -= 2;
      if (!ident.test(text[first]) || canonKeyword(text[first]) === 'base' ||
          (canonKeyword(text[first]) === 'this' && call.caller.modifiers.includes('static'))) return null;
    }
    const ret = expectedReturn(tokens, call, first, scope, field);
    const valid = type => typeof type === 'string' && typeRe.test(type) &&
      !['var', 'null'].includes(type) && !(target !== owner && owner.parameters.some(p => type.split(/[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]/).includes(p)));
    if (!valid(ret)) return null;
    const close = pair[i + 1];
    if (text[close - 1] === ',') return null;
    const spans = parts(i + 2, close, false);
    const targetSource = relations.sourceOf(target.path);
    const cn = isCnStyle(targetSource);
    const used = new Set(target.parameters), params = [];
    for (let n = 0; n < call.args.length; n++) {
      const type = expressionType(call.args[n]);
      if (!valid(type) || type === 'void') return null;
      const [a, b] = spans[n];
      const word = text[b - 1];
      const hint = (b === a + 1 || text[b - 2] === '.') && ident.test(word) && !isReserved(word) ? word : 'arg' + (n + 1);
      params.push(formatType(type, cn) + ' ' + parameterName(hint, used));
    }
    const access = formatMod(target === owner ? 'private' : 'public', cn);
    const staticMod = isStatic ? ' ' + formatMod('static', cn) : '';
    const signature = `${access}${staticMod} ${formatType(ret, cn)} ${call.name}(${params.join(', ')})`;
    const placeholder = cn ? `抛出 新建 System.Exception("TODO ${target.name}.${call.name}");` : `throw new System.Exception("TODO ${target.name}.${call.name}");`;
    const edit = insertMembers(target, targetSource, indentUnit, `生成方法 ${target.name}.${call.name}`, ({ indent, inner, eol }) =>
      [`${indent}${signature} {`, inner + placeholder, indent + '}'].join(eol));
    return { ...edit, path: target.path, signature, placeholder };
  }
  // The binding and method body will be applied together by Monaco. Only
  // generate a simple void stub in the current closed class, never on -=.
  function handlerStub(scope,source,field,delegate,indentUnit='    ') {
    const target=scope.owner;
    if (delegate.ret!=='void' || delegate.async || !target.close || target.kind!=='class' ||
        target.modifiers.includes('partial') || scope.method.end>target.close.offset ||
        delegate.params.some(p=>!ident.test(p.name) || !typeRe.test(p.type))) return null;
    const {entries,complete}=relations.hierarchy(target);
    if (!complete) return null;
    const used=new Set([...scope.bindings.keys(),target.name,...target.parameters]);
    for (const {type} of entries) {
      for (const name of type.fields.keys()) used.add(name);
      for (const name of type.genericMethods) used.add(name);
      for (const m of type.methods) used.add(m.name);
    }
    const cn=isCnStyle(source);
    const stripped=field.replace(/^_+/,'');
    const hasCjk=/[\u4e00-\u9fff\u3400-\u4dbf]/.test(stripped);
    let base;
    if (hasCjk) {
      base=stripped.startsWith('处理')?stripped:'处理'+stripped;
    } else {
      const stem=stripped.replace(/^on(?=[A-Z])/,'On').replace(/^./,c=>c.toUpperCase());
      base=/^On[A-Z]/.test(stem)?stem:'On'+stem;
    }
    let name=base;
    for (let n=2;used.has(name);n++) name=base+n;
    const names=new Set(target.parameters);
    const params=delegate.params.map((p,i)=>{
      const label=isReserved(p.name) || names.has(p.name) ? parameterName('arg'+(i+1),names) : p.name;
      names.add(label);
      return formatType(p.type,cn)+' '+label;
    });
    const staticMod=scope.method.modifiers.includes('static')?' '+formatMod('static',cn):'';
    const signature=`${formatMod('private',cn)}${staticMod} ${formatType('void',cn)} ${name}(${params.join(', ')})`;
    const placeholder=`// TODO ${target.name}.${name}`;
    const edit=insertMembers(target,source,indentUnit,`生成处理方法 ${name}`,({indent,inner,eol})=>
      [`${indent}${signature} {`,inner+placeholder,indent+'}'].join(eol));
    return {...edit,name,signature,placeholder};
  }
  global.ZanActions = { handlerStub, implement, generateConstructor, generateProperties, generateMethod, isReserved, formatType };
})(window);
