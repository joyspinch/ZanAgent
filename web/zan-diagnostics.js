// Versioned diagnostics and verified single-token fixes. All coordinates are LSP UTF-16.
(function (global) {
  'use strict';
  function accepts(sync, content, packet, lastSequence) {
    return !!sync && !sync.closed && sync.text === content && sync.version > 0 &&
      packet?.version === sync.version && !packet.pending && Array.isArray(packet.diagnostics) &&
      (!lastSequence || packet.sequence > lastSequence);
  }

  const validPoint = p => Number.isInteger(p?.line) && p.line >= 0 && Number.isInteger(p.character) && p.character >= 0;
  const compare = (a, b) => a.line - b.line || a.character - b.character;
  const key = (line, character) => `${line}:${character}`;
  // One insertion, deletion, substitution or adjacent transposition.
  function closeSpelling(a, b) {
    if (a.length < 3 || b.length < 3 || Math.abs(a.length - b.length) > 1 || a === b) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length !== b.length) return a.length > b.length ? a.slice(i+1) === b.slice(i) : a.slice(i) === b.slice(i+1);
    return a.slice(i+1) === b.slice(i+1) || (a[i] === b[i+1] && a[i+1] === b[i] && a.slice(i+2) === b.slice(i+2));
  }

  function methodCandidate(path, source, start, name, indexed) {
    const rel = global.ZanRelations;
    const site = indexed || (path && rel.callAt(path, start.line+1, start.character+1, source));
    if (!site || !site.call.qualified || site.call.name !== name) return null;
    const {call} = site;
    if (typeof call.target?.type !== 'string' || call.args.some(arg => typeof arg?.type !== 'string')) return null;
    const owner = rel.uniqueType(call.target.type);
    if (!owner?.close || owner.kind !== 'class' || owner.modifiers.includes('partial')) return null;
    const {entries, complete} = rel.hierarchy(owner);
    if (!complete) return null;
    const names = new Set();
    for (const {type, bindings} of entries) {
      if (type.fields.has(name) || type.genericMethods.has(name) || type.methods.some(m => m.name === name)) return null;
      for (const m of type.methods) {
        if (m.ctor || !m.modifiers.includes('public') || m.modifiers.includes('static') ||
            m.arity !== call.args.length || !closeSpelling(name, m.name)) continue;
        if (m.params.every((p,i) => rel.substitute(p.type, bindings) === call.args[i].type)) names.add(m.name);
      }
    }
    return names.size === 1 ? [...names][0] : null;
  }

  function normalize(source, diagnostics, path) {
    let tokens, localOffsets;
    const ends = new Map();
    function index() {
      if (tokens) return;
      tokens = global.ZanRelations.tokenize('', source);
      tokens.positions.forEach((p, i) => ends.set(key(p.line - 1, p.column - 1 + tokens.text[i].length), i));
    }
    function span(i) {
      const p = tokens.positions[i];
      const start = {line:p.line - 1, character:p.column - 1};
      return {start, end:{line:start.line, character:start.character + tokens.text[i].length}};
    }
    const output = [];
    for (const raw of diagnostics) {
      const {start, end} = raw?.range || {};
      if (!validPoint(start) || !validPoint(end) || compare(start, end) > 0) continue;
      const d = { ...raw, severity:raw.severity || 1, fix:null };
      const msg = String(d.message || '');
      const name = ({
        S0114:/no matching overload for '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'/,
        S0101:/undeclared identifier '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'/,
        S0108:/has no member '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'/,
        S0010:/undefined type '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'/
      })[d.code]?.exec?.(msg)?.[1];
      if (name) {
        const args = msg.match(/with (\d+) argument/)?.[1];
        d.summary = ({S0114: args ? `找不到接受 ${args} 个参数的 ${name} 重载` : `找不到匹配的 ${name} 重载`,
          S0101:`未声明的标识符 ${name}`, S0108:`找不到成员 ${name}`, S0010:`未定义的类型 ${name}`})[d.code];
        index();
        const {text, pair} = tokens;
        let i = ends.get(key(end.line, end.character));
        // S0114 sometimes covers the tail of Foo(args), including its ')'.
        // Follow paired delimiters back to the callee, never replace an argument.
        if (d.code === 'S0114' && text[i] === ')' && pair[i] !== undefined) i = pair[i] - 1;
        if (text[i] === name && (d.code !== 'S0114' || text[i+1] === '(')) {
          d.range = span(i);
          d.identifier = name;
          const candidate = msg.match(/did you mean '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'\?/i)?.[1] ||
            (d.code === 'S0114' && methodCandidate(path, source, d.range.start, name));
          if (candidate && candidate !== name) {
            d.summary += `，是否为 ${candidate}？`;
            d.fix = {title:`将 ${name} 改为 ${candidate}`, range:d.range, text:candidate};
          }
        }
      }
      if (d.code === 'S0110') {
        // Only suggest a type change for a simple local initialized by one
        // literal. Do not change fields, assignments, or a method signature.
        const match = msg.match(/cannot assign value of type '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)' to variable '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)' of type '([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)'/);
        if (match) {
          index();
          const rel = global.ZanRelations;
          const ct = rel.canonType || (t => t);
          const {text, positions} = tokens;
          const i = ends.get(key(end.line, end.character));
          const [,actual, variable, declared] = match;
          d.summary = `不能将 ${actual} 赋给 ${declared} 类型的 ${variable}`;
          if (i >= 4 && ['{',';','}'].includes(text[i-4]) && ct(text[i-3]) === ct(declared) && text[i-2] === variable &&
              text[i-1] === '=' && text[i+1] === ';' && ct(rel.literalType(text[i])) === ct(actual) &&
              compare(span(i).start, start) === 0 && ct(actual) !== ct(declared)) {
            localOffsets ??= new Set(rel.analyze(source).bodies.flatMap(body => body.variables.map(v => v.start.offset)));
            if (localOffsets.has(positions[i-2].offset)) {
              const fixType = global.ZanActions?.formatType?.(ct(actual), !!rel.detectChineseStyle?.(source)) || actual;
              d.fix = {title:`将局部变量 ${variable} 的类型改为 ${fixType}`, range:span(i-3), text:fixType};
            }
          }
        }
      }
      output.push(d);
    }
    return output.sort((a, b) => compare(a.range.start, b.range.start) || a.severity - b.severity);
  }
  // zanc JSONL uses one-based UTF-8 byte columns. Monaco uses UTF-16 units.
  function projectColumn(line, col) {
    let bytes = 0, offset = 0;
    for (const ch of line) {
      if (bytes >= col - 1) break;
      const n = ch.codePointAt(0);
      bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
      if (bytes > col - 1) break;
      offset += ch.length;
    }
    return offset;
  }

  function projectSnapshot(root, packet, readSource) {
    const slash = s => s.replace(/\\/g,'/').replace(/\/+$/, '');
    const prefix = slash(root).toLowerCase() + '/';
    if (!packet?.ok || typeof packet.output !== 'string' || typeof packet.root !== 'string' ||
        slash(packet.root).toLowerCase() + '/' !== prefix || !Number.isInteger(packet.exitCode)) {
      throw new Error(packet?.error || '未收到当前工程的检查结果');
    }
    const groups = new Map(), seen = new Set();
    const extra = [];
    let errors = 0, detail = '';
    for (const raw of packet.output.split(/\r?\n/)) {
      if (!raw.trim()) continue;
      let d;
      try { d = JSON.parse(raw); } catch {
        if (raw.trim().startsWith('{')) throw new Error('工程诊断数据不完整');
        if (!detail) detail = raw.slice(0, 240);
        continue;
      }
      if (d?.format !== 'zan-diagnostic-v1' || !d.message || typeof d.message !== 'string') {
        throw new Error('无法识别 zanc 的诊断格式');
      }
      const severity = ({error:1,warning:2,info:3,note:3,hint:4})[d.severity] || 1;
      if (severity === 1) errors++;
      const file = typeof d.file === 'string' ? slash(d.file) : '';
      const path = file.toLowerCase().startsWith(prefix) ? file.slice(prefix.length) : file.replace(/^\.\//, '');
      const outside = /^(?:[a-z]:\/|\/)/i.test(path);
      const other = {outside,file,line:d.line,col:d.col,severity,code:d.code,message:d.message};
      if (!/\.zan$/i.test(path) || /[:\0]|(^|\/)\.{0,2}(\/|$)/.test(path) ||
          !Number.isInteger(d.line) || d.line < 1 || !Number.isInteger(d.col) || d.col < 1) {
        extra.push(other); continue;
      }
      const key = path.toLowerCase();
      let group = groups.get(key);
      if (!group) {
        const source = readSource(path);
        if (typeof source !== 'string') { extra.push(other); continue; }
        group = {path, source, lines:source.split(/\r?\n/), diagnostics:[]};
        groups.set(key, group);
      }
      const line = d.line - 1, text = group.lines[line];
      if (text == null) { extra.push(other); continue; }
      const character = projectColumn(text, d.col);
      const id = JSON.stringify([key,line,character,severity,d.code,d.message]);
      if (seen.has(id)) continue;
      seen.add(id);
      const width = text.slice(character).match(/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|^./u)?.[0].length || 0;
      group.diagnostics.push({code:d.code, severity, message:d.message, source:'zanc',
        range:{start:{line,character},end:{line,character:character+width}}});
    }
    if (packet.exitCode !== 0 && !errors) throw new Error(detail || `工程检查失败，退出码 ${packet.exitCode}`);
    for (const group of groups.values()) {
      delete group.lines;
      // A saved diagnostic is navigable. Only the live document can authorize an edit.
      group.diagnostics = normalize(group.source, group.diagnostics, group.path).map(d => ({...d,fix:null}));
    }
    return {groups, extra};
  }
  // Rows have already been reconciled with the language service by the editor.
  function treeCounts(rows) {
    const result = new Map();
    for (const row of rows) {
      const severity = row.diag.severity;
      if (severity !== 1 && severity !== 2) continue;
      let key = row.tab.path.replace(/\\/g, '/').replace(/^\.\//,'').toLowerCase();
      while (key) {
        const counts = result.get(key) || {errors:0, warnings:0, first:row};
        if (severity === 1) counts.errors++; else counts.warnings++;
        if (counts.first.diag.severity > severity) counts.first = row;
        result.set(key, counts);
        const slash = key.lastIndexOf('/');
        if (slash < 0) break;
        key = key.slice(0,slash);
      }
    }
    return result;
  }
  // Local notes are suggestions only. Disable them when a compiler snapshot is
  // available for this file. Never offer to invent a method or a conversion here.
  function localSuggestions(path,source) {
    const rel=global.ZanRelations, facts=rel.facts(path,source);
    if(!facts || /^\s*#(?:if|else|endif)\b/m.test(source)) return [];
    const result=[];
    for(const call of facts.file.calls){
      if(call.isNew || call.typeArgs || !call.qualified || !call.target?.type || facts.methodFor(call)) continue;
      const start={line:call.line-1,character:call.column-1};
      const replacement=methodCandidate(path,source,start,call.name,{call});
      if(!replacement) continue;
      const range={start,end:{line:start.line,character:start.character+call.name.length}};
      result.push({severity:3,source:'Zan 本地索引',code:'本地建议',range,
        message:`${call.target.type} 中未找到 ${call.name}，是否要调用 ${replacement}？`,
        fix:{title:'改为 '+replacement,text:replacement,range}});
    }
    return result;
  }
  global.ZanDiagnostics = { accepts, normalize, projectSnapshot, treeCounts, localSuggestions };
})(window);
