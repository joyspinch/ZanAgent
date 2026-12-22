// Selection-based refactorings. Offsets use UTF-16, like Monaco and ZanRelations.
(function (global) {
  'use strict';
  const rel = global.ZanRelations;
  const kw = w => (rel.canonKeyword ? rel.canonKeyword(w) : w);
  const identifier = /^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/;
  const typeName = t => typeof t === 'string' && /^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf.<>?,\[\]]*$/.test(t) && !['var', 'void'].includes(rel.canonType ? rel.canonType(t) : t);
  const memberDot = w => w === '.' || w === '?.';
  const lineStart = (s, at) => s.lastIndexOf('\n', at - 1) + 1;
  function lineEnd(s, at) {
    const end = s.indexOf('\n', at);
    return end < 0 ? s.length : end - (s[end - 1] === '\r' ? 1 : 0);
  }
  const validName = name => typeof name === 'string' && identifier.test(name) && !global.ZanActions.isReserved(name);
  function plan(kind, suggested, used, render) {
    let name = suggested;
    for (let n = 2; used.has(name); n++) name = suggested + n;
    return { kind, name, title: kind === 'local' ? '提取局部变量' : '提取方法', build(input) {
      if (!validName(input)) return { error: '请输入有效的 Zan 标识符，不能使用关键字' };
      if (used.has(input)) return { error: '名称已在当前作用域或所属类型中使用' };
      return { edits: render(input) };
    } };
  }
  function analyze(path, source, selection, indentUnit = '    ') {
    const choices = [];
    if (!selection || selection.start < 0 || selection.end > source.length || selection.end <= selection.start) return choices;
    const raw = source.slice(selection.start, selection.end);
    const selected = raw.trim();
    if (!selected) return choices;
    const start = selection.start + raw.length - raw.trimStart().length, end = start + selected.length;
    const file = rel.analyze(source, path);
    const { text, positions: pos, pair } = file.tokens;
    const a = pos.findIndex(p => p.offset === start), b = pos.findIndex(p => p.offset >= end);
    if (a < 0 || b <= a || pos[b - 1].offset + text[b - 1].length !== end) return choices;
    const body = file.bodies.find(it => it.start.offset < start && it.end?.offset >= end);
    if (!body || source[body.start.offset] !== '{') return choices;
    const scope = rel.scopeAt(file, { lineNumber: pos[a].line, column: pos[a].column });
    const owner = scope?.owner, method = body.method;
    if (!owner?.close || owner.kind !== 'class' || owner.modifiers.includes('partial')) return choices;
    const first = lineStart(source, start), last = lineEnd(source, end);
    const prefix = source.slice(first, start), indent = prefix.match(/^[ \t]*/)[0];
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const isCn = !!rel.detectChineseStyle?.(source);
    const fmtType = t => global.ZanActions?.formatType ? global.ZanActions.formatType(t, isCn) : t;
    const words = text.slice(a, b);
    if (words.some((w, j) => ['{', '}', '=>', '#', 'await', 'yield', 'ref', 'out', 'stackalloc', '$', 'delegate'].includes(kw(w)) ||
        ('()[]'.includes(w) && !(pair[a + j] >= a && pair[a + j] < b)) || /[\r\n]/.test(w))) return choices;
    const used = new Set(text.filter((w, i) => pos[i].offset >= owner.start.offset && pos[i].offset <= owner.close.offset && identifier.test(w)));
    const hierarchy = rel.hierarchy(owner);
    const members = new Set([owner.name, ...owner.parameters]);
    for (const { type } of hierarchy.entries) {
      for (const m of type.methods) members.add(m.name);
      for (const m of type.genericMethods) members.add(m);
      for (const f of type.fieldDefs) members.add(f.name);
    }
    for (const name of members) used.add(name);
    const statement = text[b - 1] === ';';
    let head = a;
    if (!statement) while (head > 0 && pos[head - 1].offset >= first) head--;
    if (!['{', '}', ';'].includes(text[head - 1]) || source.slice(first, pos[head].offset).trim()) return choices;
    // A semicolon in a for header is not a statement boundary. A lambda may
    // introduce names and a return type that belong to a different scope.
    for (let i = head - 1; i >= 0 && pos[i].offset > body.start.offset; i--) {
      if (pair[i] < i) { i = pair[i]; continue; }
      if (['(', '[', '=>', 'delegate'].includes(kw(text[i]))) return choices;
      if (text[i] === '{' && ['=', '=>'].includes(text[i - 1])) return choices;
    }
    let ret = 'void', result = '', callPrefix = '';
    if (!statement) {
      // Only lift a whole, eagerly evaluated RHS, return value or if condition.
      // Moving a short-circuited operand, loop condition or later argument changes behavior.
      if (words.includes(';') || (words.length === 1 && kw(words[0]) === 'null')) return choices;
      const lead = text.slice(head, a);
      const condition = lead.length === 2 && kw(lead[0]) === 'if' && lead[1] === '(' && pair[a - 1] === b;
      if (condition) ret = 'bool';
      else {
        if (text[b] !== ';') return choices;
        if (lead.length === 1 && kw(lead[0]) === 'return' && !method.ctor) ret = method.ret;
        else if (lead.at(-1) === '=' && identifier.test(lead.at(-2))) {
          const variable = lead.at(-2);
          const declared = body.variables.find(v => v.start.offset === pos[a - 2].offset);
          if (declared && lead.length >= 3 && /^[A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf.<>?,\[\]]+$/.test(lead.slice(0, -2).join(''))) {
            ret = ['var', 'let'].includes(kw(lead[0])) ? null : declared.type;
          } else if (lead.length === 2) ret = scope.variables.get(variable) || owner.fields.get(variable);
          else if (lead.length === 4 && kw(lead[0]) === 'this' && lead[1] === '.') ret = owner.fields.get(variable);
          else return choices;
        } else return choices;
      }
      const localKw = isCn ? '自动' : 'var';
      choices.push(plan('local', isCn ? '结果' : 'result', used, name => [{ start: first, end: last, nameOffset: indent.length + localKw.length + 1,
        text: `${indent}${localKw} ${name} = ${selected};${eol}${prefix}${name}` + source.slice(end, last) }]));
      if (!typeName(ret)) return choices;
    } else {
      // Complete straight-line statements only. Never detach an unbraced control-flow body.
      if (words.some(w => ['if', 'else', 'for', 'foreach', 'while', 'do', 'switch',
        'case', 'try', 'catch', 'finally', 'using', 'lock', 'throw', 'goto', 'break', 'continue', 'defer', ':'].includes(kw(w)))) return choices;
      const returns = words.findIndex(w => kw(w) === 'return');
      if (returns >= 0) {
        if (method.ctor || !typeName(method.ret) || words.indexOf(';', returns) !== words.length - 1 ||
            (returns && words[returns - 1] !== ';')) return choices;
        ret = method.ret;
        callPrefix = isCn ? '返回 ' : 'return ';
      }
    }
    if (!hierarchy.complete || method.ctor || method.modifiers.some(m => ['async', 'readonly'].includes(m))) return choices;
    const locals = body.variables.filter(v => v.start.offset >= start && v.start.offset < end);
    const declared = new Set(locals.map(v => v.name));
    // The completion index can guess a var type from the first literal. Only
    // use that guess in a signature if the initializer is a single literal.
    const uncertain = new Set();
    for (let i = b - 1; i >= 0 && pos[i].offset > body.start.offset; i--) {
      if (['var', 'let'].includes(kw(text[i])) && text[i + 2] === '=' && text[i + 4] !== ';') uncertain.add(text[i + 1]);
    }
    const inputs = new Map();
    for (let i = a; i < b; i++) {
      const w = text[i], prev = text[i - 1], next = text[i + 1];
      // Moving a write to an argument (including a struct member) may only
      // change a copy. Only allow assignment to locals declared in the block.
      if ((w === '+' || w === '-') && next === w && pos[i + 1].offset === pos[i].offset + 1) return choices;
      if (w === '=' && next !== '=' && !['!', '='].includes(prev)) {
        const comparison = ['<', '>'].includes(prev) && prev !== text[i - 2];
        if (!comparison && (!declared.has(prev) || memberDot(text[i - 2]))) return choices;
      }
      if (!identifier.test(w) || memberDot(prev) || declared.has(w)) continue;
      if (!scope.variables.has(w)) {
        // Unknown bare names may refer to a binding missed by the local index.
        if (!members.has(w) && !global.ZanActions.isReserved(w) && !rel.uniqueType(w)) return choices;
        continue;
      }
      const type = scope.variables.get(w);
      if (uncertain.has(w) || !typeName(type)) return choices;
      inputs.set(w, type);
    }
    for (const local of locals) {
      let live = false;
      for (let j = b; j < text.length && pos[j].offset < local.end.offset; j++) {
        if (text[j] === '$') return choices;
        if (text[j] === local.name && !memberDot(text[j - 1])) { live = true; break; }
      }
      if (!live) continue;
      if (result || callPrefix || uncertain.has(local.name) || !typeName(local.type)) return choices;
      ret = local.type;
      result = local.name;
      callPrefix = `${fmtType(ret)} ${result} = `;
    }
    const closing = body.end.offset, insert = lineEnd(source, closing);
    const tail = source.slice(closing + 1, insert).trim();
    if (tail && !tail.startsWith('//')) return choices;
    const outer = source.slice(lineStart(source, closing), closing);
    if (outer.trim()) return choices;
    const unit = indent.startsWith(outer) && indent.length > outer.length ? indent.slice(outer.length) : indentUnit;
    const inner = outer + (unit.length > indentUnit.length ? indentUnit : unit);
    const params = [...inputs].map(([name, type]) => `${fmtType(type)} ${name}`).join(', ');
    const args = [...inputs.keys()].join(', ');
    const mods = isCn ? (method.modifiers.includes('static') ? '私有 静态' : '私有') : (method.modifiers.includes('static') ? 'private static' : 'private');
    const retKw = isCn ? '返回' : 'return';
    const lines = (statement ? selected : `${retKw} ${selected};`).split(/\r?\n/).map((line, i) =>
      line ? inner + (i && line.startsWith(indent) ? line.slice(indent.length) : line) : '');
    if (result) lines.push(`${inner}${retKw} ${result};`);
    choices.push(plan('method', isCn ? '提取方法' : 'ExtractedMethod', used, name => {
      const call = `${name}(${args})`;
      const leading = statement ? indent + callPrefix : prefix;
      const replacement = leading + call + (statement ? ';' : '');
      return [
        { start: first, end: last, nameOffset: leading.length, text: replacement + source.slice(end, last) },
        { start: insert, end: insert, text: ['', '', `${outer}${mods} ${fmtType(ret)} ${name}(${params}) {`, ...lines, `${outer}}`].join(eol) }
      ];
    }));
    return choices;
  }
  // Keep LSP coordinates in UTF-16. A stale range must never be clamped to
  // the end of a line or allowed to replace text inside strings and comments.
  function renameChanges(source, edits, oldName, newName) {
    if (!validName(newName) || newName === oldName || !Array.isArray(edits) || !edits.length) return null;
    const { text, positions } = rel.tokenize('', source);
    const spans = new Set();
    for (let i = 0; i < text.length; i++) if (text[i] === oldName) {
      spans.add(`${positions[i].line - 1}:${positions[i].column - 1}`);
    }
    const lines = source.split(/\r?\n/), byLine = new Map(), unique = [];
    for (const edit of edits) {
      const { start, end } = edit?.range || {};
      if (!start || !end || !Number.isInteger(start.line) || !Number.isInteger(start.character) ||
          end.line !== start.line || end.character !== start.character + oldName.length || edit.newText !== newName ||
          !spans.has(`${start.line}:${start.character}`)) return null;
      if (!byLine.has(start.line)) byLine.set(start.line, new Set());
      const offsets = byLine.get(start.line);
      if (offsets.has(start.character)) continue;
      offsets.add(start.character);
      unique.push(edit);
    }
    const rows = [...byLine].sort(([a], [b]) => a - b).map(([line, offsets]) => {
      const before = lines[line];
      let after = '', cursor = 0;
      for (const offset of [...offsets].sort((a, b) => a - b)) {
        after += before.slice(cursor, offset) + newName;
        cursor = offset + oldName.length;
      }
      return { line: line + 1, before, after: after + before.slice(cursor) };
    });
    return { edits: unique, rows };
  }
  global.ZanRefactor = { analyze, validName, renameChanges };
})(window);
