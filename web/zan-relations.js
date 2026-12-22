// Local Zan call sites and inheritance. Cache token-derived scope and call information per file.
// Locations are one-based UTF-16 positions, as in Monaco.
(function (global) {
  const files = new Map(), listeners = new Set();
  const key = path => path.replace(/\\/g, '/').toLowerCase();
  const identifier = s => !!s && /^[a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(s);
  const CN_PRIMITIVE_TO_EN = Object.assign(Object.create(null), {
    '无返回': 'void', '空': 'void',
    '布尔': 'bool', '字节': 'byte',
    '有符号字节': 'sbyte', '窄整': 'sbyte',
    '短整数': 'short', '短整': 'short',
    '无符号短整数': 'ushort', '无短': 'ushort',
    '整数': 'int',
    '无符号整数': 'uint', '无整': 'uint',
    '长整数': 'long', '长整': 'long',
    '无符号长整数': 'ulong', '无长': 'ulong',
    '原生整数': 'nint', '指整': 'nint',
    '单精度': 'float', '浮点': 'float',
    '双精度': 'double', '小数': 'double',
    '高精度': 'decimal', '高精': 'decimal',
    '字符': 'char',
    '字符串': 'string', '文本': 'string',
    '对象': 'object'
  });
  const CN_TO_EN_KW = Object.assign(Object.create(null), CN_PRIMITIVE_TO_EN, {
    '命名空间': 'namespace', '引入': 'using',
    '类': 'class', '结构体': 'struct', '接口': 'interface', '枚举': 'enum', '委托': 'delegate',
    '公开': 'public', '私有': 'private', '保护': 'protected', '内部': 'internal',
    '静态': 'static', '虚拟': 'virtual', '重写': 'override', '抽象': 'abstract', '密封': 'sealed',
    '只读': 'readonly', '常量': 'const', '异步': 'async', '等待': 'await', '外部': 'extern',
    '不安全': 'unsafe', '弱引用': 'weak',
    '如果': 'if', '否则': 'else', '循环': 'for', '遍历': 'foreach', '当': 'while', '执行': 'do',
    '匹配': 'switch', '分支': 'case', '默认': 'default',
    '返回': 'return', '跳出': 'break', '继续': 'continue',
    '尝试': 'try', '捕获': 'catch', '最终': 'finally', '抛出': 'throw',
    '延迟': 'defer', '锁定': 'lock', '跳转': 'goto',
    '自动': 'var', '绑定': 'let', '新建': 'new', '当前': 'this', '基类': 'base',
    '真': 'true', '假': 'false', '空值': 'null',
    '属于': 'is', '转为': 'as', '在': 'in', '引用': 'ref', '输出': 'out',
    '类型信息': 'typeof', '字节大小': 'sizeof', '运算符': 'operator',
    '约束': 'where', '条件': 'when', '非': 'not', '栈分配': 'stackalloc', '固定': 'fixed',
    '读取': 'get', '写入': 'set'
  });
  const canonKeyword = w => (typeof w === 'string' && CN_TO_EN_KW[w]) || w;
  const typeNameTokenRe = /[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/g;
  function canonType(raw) {
    if (typeof raw !== 'string' || !raw) return raw;
    if (CN_PRIMITIVE_TO_EN[raw]) return CN_PRIMITIVE_TO_EN[raw];
    if (!/[\u4e00-\u9fff\u3400-\u4dbf]/.test(raw)) return raw;
    return raw.replace(typeNameTokenRe, tok => CN_PRIMITIVE_TO_EN[tok] || tok);
  }
  const CN_STYLE_RE = /(?:^|[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])(?:命名空间|引入|公开|私有|保护|内部|静态|类|结构体|接口|枚举|自动|空|无返回|文本|字符串|整数|长整|短整|小数|浮点|布尔|新建|当前|基类|如果|循环|遍历|返回)(?![A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])/g;
  const EN_STYLE_RE = /\b(?:namespace|using|public|private|protected|internal|static|class|struct|interface|enum|var|void|string|int|long|short|double|float|bool|new|this|base|if|for|foreach|return)\b/g;
  function detectChineseStyle(source) {
    if (typeof source !== 'string' || !source) return false;
    const stripped = source.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|@"(?:""|[^"])*"|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/g, ' ');
    const cn = (stripped.match(CN_STYLE_RE) || []).length;
    if (!cn) return false;
    const en = (stripped.match(EN_STYLE_RE) || []).length;
    return cn >= en;
  }
  const keywords = new Set('return throw new if else for foreach while do switch catch using lock typeof sizeof nameof await is as in'.split(' '));
  let graph = null, declarations = null, importsByType = null, revision = 0;
  let duplicates, resolvedNames, partialParts, qualifiedParts, partialTargets;

  // Argument and parameter splitting uses the same lexical rules as the call index.
  function tokenize(path, source, script=false) {
    const excluded = [], text = [], positions = [], pair = [], starts = { '(': [], '{': [], '[': [] };
    const ends = { ')': '(', '}': '{', ']': '[' };
    const pattern = script ? /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|`(?:\\.|[^`\\])*`?|@"(?:""|[^"])*(?:"|$)|"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|[a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|0[xX][a-fA-F0-9]+|\d+(?:\.\d+)?|=>|\?\.|\S/g :
      /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|@"(?:""|[^"])*(?:"|$)|"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|[a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|0[xX][a-fA-F0-9]+|\d+(?:\.\d+)?|=>|\?\.|\S/g;
    let line = 1, lineStart = 0, newline = source.indexOf('\n');
    for (const match of source.matchAll(pattern)) {
      const word = match[0];
      const comment = word.startsWith('//') || word.startsWith('/*');
      const quote = word.startsWith('@"') ? '@"' : word[0];
      if (comment || (script && quote==='`') || quote==='"' || quote==="'" || quote==='@"') {
        const closed = comment ? word.startsWith('/*') && word.endsWith('*/') && word.length>=4 :
          quote==='@"' ? /^@"(?:""|[^"])*"$/.test(word) :
          word.length>1 && word.endsWith(quote) && !(word.slice(0,-1).match(/\\+$/)?.[0].length%2);
        excluded.push({start:match.index,end:match.index+word.length,closed});
        if (comment) continue;
      }
      while (newline >= 0 && newline < match.index) {
        line++;
        lineStart = newline + 1;
        newline = source.indexOf('\n', lineStart);
      }
      const i = text.length;
      if (Object.hasOwn(starts, word)) starts[word].push(i);
      if (Object.hasOwn(ends, word)) {
        const left = starts[ends[word]].pop();
        if (left !== undefined) { pair[left] = i; pair[i] = left; }
      }
      text.push(word);
      positions.push({ path, line, column: match.index - lineStart + 1, offset: match.index });
    }
    // Split only top-level commas, including those in generic parameter types.
    function parts(start, end, generic) {
      const result = [];
      let depth = 0;
      for (let i = start; i < end; i++) {
        if (pair[i] > i) i = pair[i];
        else if (text[i] === '<' && (generic || depth || canonKeyword(text[i - 2]) === 'new' || expressionAngles(text,i)>i)) depth++;
        else if (text[i] === '>' && depth) depth--;
        else if (!depth && text[i] === ',') { result.push([start, i]); start = i + 1; }
      }
      if (end > start) result.push([start, end]);
      return result;
    }
    function inText(offset) {
      let lo = 0, hi = excluded.length;
      while (lo<hi) {
        const mid = (lo+hi)>>>1;
        if (excluded[mid].start<offset) lo=mid+1;
        else hi=mid;
      }
      const span = excluded[lo-1];
      return !!span && (offset<span.end || (!span.closed && offset===span.end));
    }
    // Keep adjacent operators intact when a receiver is tokenized again. A
    // comment or whitespace between two punctuation tokens must stay a gap.
    function render(start,end) {
      let result='';
      for (let i=start;i<end;i++) {
        if (i>start && positions[i].offset!==positions[i-1].offset+text[i-1].length) result+=' ';
        result+=text[i];
      }
      return result;
    }
    return { text, positions, pair, parts, inText, render };
  }

  // A constructed type is kept intact until member lookup. Splitting at
  // top-level commas preserves nested generic arguments and array suffixes.
  const typeName = value => value.includes('.') ? value.split('.').every(identifier) : identifier(value);
  function typeRef(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 4096) return null;
    const value = canonType(raw.replace(/\s+/g, '').replace(/\?$/, ''));
    const left = value.indexOf('<');
    if (left < 0) return typeName(value) ? {name:value, args:[]} : null;
    const name = value.slice(0,left);
    if (!typeName(name) || !value.endsWith('>')) return null;
    const args = [];
    let first = left + 1, depth = 0;
    for (let i = first; i < value.length; i++) {
      if (value[i] === '<') depth++;
      if (value[i] === '>' && i < value.length-1) {
        if (!depth) return null;
        depth--;
      }
      if (!depth && (value[i] === ',' || i === value.length-1)) {
        if (i === first) return null;
        args.push(value.slice(first,i));
        first = i + 1;
      }
    }
    return depth ? null : {name,args};
  }
  function elementType(raw) {
    if (typeof raw !== 'string') return null;
    const value = canonType(raw.replace(/\?$/, ''));
    if (value.endsWith('[]')) return value.slice(0,-2);
    if (value === 'string' || value === 'String') return 'char';
    const ref = typeRef(value);
    if (ref?.name === 'List' && ref.args.length === 1) return ref.args[0];
    if (ref?.name === 'Dictionary' && ref.args.length === 2) return ref.args[1];
    return null;
  }
  // Match angle brackets only in a type position. A comparison elsewhere
  // in the expression must not absorb the next call or statement.
  function anglePair(text, start) {
    const step = text[start] === '<' ? 1 : -1;
    let depth = 0;
    for (let i = start; i >= 0 && i < text.length && Math.abs(i-start) < 512; i += step) {
      if (text[i] === '<') depth++;
      else if (text[i] === '>') depth--;
      else if (!identifier(text[i]) && ![',','.','?','[',']'].includes(text[i])) break;
      if (!depth) return i;
    }
    return -1;
  }

  // Only skip a type list in an expression if a call or member access follows.
  function expressionAngles(text,i) {
    if (!identifier(text[i-1])) return -1;
    const last=anglePair(text,i);
    return last>i+1 && ['(','.','?.'].includes(text[last+1]) ? last : -1;
  }

  function literalType(value) {
    if (/^@?"/.test(value)) return 'string';
    if (/^'/.test(value)) return 'char';
    if (/^[+-]?\d+$/.test(value) || (/^0x[\da-f]+$/i.test(value) && Number(value)<=2147483647)) return 'int';
    if (/^[+-]?\d+\.\d+$/.test(value)) return 'double';
    if (value === 'true' || value === 'false' || value === '真' || value === '假') return 'bool';
    return null;
  }

  // Parse complete value expressions only. The graph keeps symbolic operands
  // until cross-file binding, while the editor evaluates them in the live buffer.
  function valueExpression(tokens,start,end,leaf,combine,depth=0) {
    const {text,pair,positions}=tokens;
    if (start>=end || end-start>512 || depth>24) return null;
    while (text[start]==='(' && pair[start]===end-1) {start++;end--}
    if (start>=end) return null;
    if (end===start+1) return identifier(text[start]) || literalType(text[start]) ? leaf(start,end) : null;
    const parse=(a,b)=>valueExpression(tokens,a,b,leaf,combine,depth+1);
    let split=-1,priority=7,operand=true,operator,question=-1,nested=0;
    for (let i=start;i<end;i++) {
      let op=text[i];
      if (op==='(' || op==='[') {
        if (!(pair[i]>i && pair[i]<end)) return null;
        i=pair[i];operand=false;continue;
      }
      if (op==='<' && (canonKeyword(text[i-2])==='new' || expressionAngles(text,i)>i)) {
        const close=anglePair(text,i);
        if (close<0 || close>=end) return null;
        i=close;continue;
      }
      // The first top-level question mark owns the matching colon. Both
      // branches recurse independently so nested conditionals associate right.
      if (op==='?') {
        if (question===-1) question=i;
        else nested++;
        continue;
      }
      if (op===':') {
        if (question<0) return null;
        if (nested) {nested--;continue}
        const test=parse(start,question), yes=parse(question+1,i), no=parse(i+1,end);
        return test && yes && no ? combine('?:',yes,no,test) : null;
      }
      if (question>=0) continue;
      const adjacent=i+1<end && positions[i+1].offset===positions[i].offset+1;
      if (adjacent && ['==','!=','>=','<=','&&','||'].includes(op+text[i+1])) op+=text[i+1];
      if (adjacent && (op==='+' || op==='-') && text[i+1]===op) return null;
      const rank=precedence.get(op);
      if (rank || op==='!') {
        if (operand) {
          if (!['+','-','!'].includes(op)) return null;
          continue;
        }
        if (!rank) return null;
        if (rank<=priority) {split=i;priority=rank;operator=op}
        i+=op.length-1;
        operand=true;
      } else operand=false;
    }
    if (operand || question>=0) return null;
    if (split>=0) {
      const next=split+operator.length;
      if (operator==='==' || operator==='!=') {
        if (next+1===end && canonKeyword(text[next])==='null') return combine('nullTest',parse(start,split));
        if (start+1===split && canonKeyword(text[start])==='null') return combine('nullTest',parse(next,end));
      }
      return combine(operator,parse(start,split),parse(next,end));
    }
    if (['+','-','!'].includes(text[start])) return combine(text[start],parse(start+1,end));
    // Verify that the entire range is one receiver chain. In particular, do
    // not infer the type of a comparison from its final call or indexer.
    let i=start;
    if (canonKeyword(text[i])==='new') i++;
    if (text[i]==='(') i=pair[i]+1;
    else {
      if (!identifier(text[i]) && !literalType(text[i])) return null;
      i++;
      if (canonKeyword(text[start])==='new' && text[i]==='<') i=anglePair(text,i)+1;
    }
    while (i<end) {
      // Invoking a returned function or an indexed delegate needs its own signature.
      if (text[i]==='(' && [')',']'].includes(text[i-1])) return null;
      if (text[i]==='(' || text[i]==='[') i=pair[i]+1;
      else if (text[i]==='<' && expressionAngles(text,i)>i) i=anglePair(text,i)+1;
      else if (['.','?.'].includes(text[i]) && identifier(text[i+1])) i+=2;
      else return null;
    }
    return i===end ? leaf(start,end) : null;
  }
  const precedence=new Map([['||',1],['&&',2],['==',3],['!=',3],['<',4],['>',4],['<=',4],['>=',4],
    ['+',5],['-',5],['*',6],['/',6],['%',6]]);
  function operatorType(op,left,right,condition,isClass) {
    if (!left) return null;
    if (op==='nullTest') {
      const ref=typeRef(left);
      return left==='string' || left==='object' || left.endsWith('[]') || left.endsWith('?') ||
        (ref && !scalarTypes.has(ref.name) && isClass?.(ref.name)) ? 'bool' : null;
    }
    if (op==='!') return left==='bool' ? 'bool' : null;
    if (right===undefined) return ['+','-'].includes(op) && ['int','long','double'].includes(left) ? left : null;
    if (!right) return null;
    const numeric=left===right && ['int','long','double'].includes(left) ? left :
      (left==='int' && right==='long' || left==='long' && right==='int') ? 'long' : null;
    if (op==='?:') return condition==='bool' && left!=='void' ? (left===right ? left : numeric) : null;
    if (op==='&&' || op==='||') return left==='bool' && right==='bool' ? 'bool' : null;
    if (op==='==' || op==='!=') return numeric || (left===right && ['string','char','bool'].includes(left)) ? 'bool' : null;
    if (['<','<=','>','>='].includes(op)) return numeric ? 'bool' : null;
    if (op==='+' && (left==='string' || right==='string')) {
      return scalarTypes.has(left) && scalarTypes.has(right) ? 'string' : null;
    }
    return numeric;
  }
  function operation(op,left,right,condition) {
    if (!left || right===null) return null;
    if (!right && left.type && op!=='nullTest') return {type:operatorType(op,left.type)};
    return {op,left,right,condition};
  }
  function evaluateOperation(expr,resolve,isClass) {
    // Preserve the distinction between a unary operator and an unresolved RHS.
    return operatorType(expr.op,resolve(expr.left),expr.right ? resolve(expr.right) || null : undefined,
      expr.condition && resolve(expr.condition),isClass);
  }
  function groupedValue(text,open) {
    const before=text[open-1];
    if (before===')' || before===']' || (before==='>' && anglePair(text,open-1)>0)) return false;
    return !identifier(before) || ['return','throw','in'].includes(canonKeyword(before));
  }

  // A closed call may omit only a contiguous suffix of parameters with defaults.
  // Signature help also visits prefixes where required arguments are still being typed.
  function acceptsArity(params,count,partial=false) {
    if (count>params.length) return false;
    if (!partial) for (let i=count;i<params.length;i++) if (!params[i].optional) return false;
    return true;
  }

  // The member view is already bound to the caller's namespace. Keep this
  // context through specialization without changing the declaration or label.
  const callScope = Symbol('callScope');

  // Match a method's type parameters afresh at each call site. The editor and
  // reference graph share this code, but graph candidates keep their original declaration.
  function bindMethods(methods,args,explicit,partial=false) {
    if (!explicit && !methods.some(m=>(m.member || m).parameters?.length)) return methods;
    if (!partial && args.some(t=>!t)) return [];
    const result=[];
    for (const candidate of methods) {
      const m=candidate.member || candidate, names=m.parameters;
      if (!names?.length) {
        if (!explicit && args.every((t,i)=>conversion(t,m.params[i]?.type,m[callScope])>=0)) result.push(candidate);
        continue;
      }
      if (explicit && explicit.length!==names.length) continue;
      if (!acceptsArity(m.params,args.length,partial)) continue;
      const bindings=new Map(explicit ? names.map((n,i)=>[n,explicit[i]]) : []);
      function match(pattern,actual,depth=0) {
        if (depth>16) return false;
        if (names.includes(pattern)) {
          if (bindings.has(pattern)) return bindings.get(pattern)===actual;
          bindings.set(pattern,actual);
          return true;
        }
        if (pattern.endsWith('[]')) return actual.endsWith('[]') && match(pattern.slice(0,-2),actual.slice(0,-2),depth+1);
        const a=typeRef(pattern), b=typeRef(actual);
        if (!a?.args.length) return pattern===actual;
        return a.name===b?.name && a.args.length===b.args.length && a.args.every((t,i)=>match(t,b.args[i],depth+1));
      }
      if (!args.every((t,i)=>t ? match(m.params[i].type,t) : partial)) continue;
      if (!partial && bindings.size!==names.length) continue;
      const member=specialize(m,bindings,names.map(n=>bindings.get(n)||n));
      if (member!==m) member.genericSignature=m.signature;
      result.push(candidate.member ? {...candidate,member,params:member.params} : member);
    }
    return result;
  }

  // Compare constructed types invariantly. Keep all punctuation and argument
  // positions; only a resolved project name can change its spelling. An
  // ambiguous element must not silently send the call to an object overload.
  const constructed = raw => typeof raw==='string' && (raw.includes('<') || raw.endsWith('[]'));
  const typeNames = /[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)*/g;
  function constructedKey(raw,scope) {
    const types=typeIndex();
    let ambiguous=false;
    const key=raw.replace(typeNames,name=>{
      if (!types.has(name)) return name;
      const type=boundType(name,scope);
      if (!type || scope.typeParameters?.has(name)) ambiguous=true;
      return type?.namespace ? type.namespace+'.'+type.name : name;
    });
    return ambiguous ? null : key;
  }

  // Rank the conversions we can prove locally. A known bad argument must
  // never select a method simply because it is the only one with this arity.
  function conversion(actual, expected, scope) {
    if (!actual) return 0;
    if (typeof actual!=='string' || !expected) return -1;
    actual = canonType(actual);
    expected = canonType(expected);
    if (scope && constructed(actual) && (actual!==expected || duplicates?.size)) {
      const arg=constructedKey(actual,scope);
      if (!arg) return -1;
      if (constructed(expected) && arg===constructedKey(expected,scope)) return 0;
    }
    if (actual===expected) return 0;
    if (actual==='int' && ['long','nint','uint','double','float'].includes(expected)) return 1;
    // scopedMember has already qualified a short formal if its declaration
    // differs from the caller's. Never infer identity by suffix alone.
    if (scope && duplicates?.size && (duplicates.has(actual) || duplicates.has(expected))) {
      if (scope.typeParameters?.has(actual)) return expected==='object' ? 2 : -1;
      const arg=projectType(actual,scope);
      if (!arg && duplicates.has(actual)) return -1;
      if (arg && arg===projectType(expected,scope)) return 0;
    }
    if (expected==='object' && !actual.includes(' ')) return 2;
    const ref=typeRef(actual), parent=typeRef(expected);
    if (!ref || !parent || scalarTypes.has(ref.name) || scalarTypes.has(parent.name)) return -1;
    const type=typeIndex().get(ref.name), base=typeIndex().get(parent.name);
    if (type && base && hierarchy(type,ref.args).entries.some(e=>e.type===base &&
        base.parameters.length===parent.args.length && base.parameters.every((n,i)=>e.bindings.get(n)===parent.args[i]))) return 1;
    return -1;
  }
  function selectOverload(methods, args, partial = false, ties = null) {
    const ranked=[];
    for (const m of methods) {
      if (!acceptsArity(m.params,args.length,partial)) continue;
      if (!partial && args.length<m.params.length && args.some(t=>!t)) continue;
      const scope=(m.member || m)[callScope];
      const ranks=args.map((type,i)=>conversion(type,m.params[i].type,scope));
      if (!ranks.includes(-1)) ranked.push({m,ranks});
    }
    // Require a unique best method. A better match on one argument cannot
    // compensate for a worse conversion on another.
    const best=ranked.filter(a=>!ranked.some(b=>b!==a && b.ranks.every((v,i)=>v<=a.ranks[i]) &&
      b.ranks.some((v,i)=>v<a.ranks[i])));
    if (partial && best.length>1) {
      const exact=best.filter(c=>c.m.params.length===args.length);
      if (exact.length===1) return exact[0].m;
    }
    if (ties && best.length>1) for (const candidate of best) ties.push(candidate.m);
    return best.length===1 ? best[0].m : null;
  }

  // The tokenizer skips comments. Only contiguous /// lines immediately
  // above a declaration belong to that symbol. Keep the text as plain data.
  function readDocs(lines, line, ordinary = false) {
    const block = [];
    for (let i = line - 2; i >= 0; --i) {
      const match = (ordinary ? /^\s*\/\/(?!\/)\s?(.*)$/ : /^\s*\/\/\/(?!\/)\s?(.*)$/).exec(lines[i]);
      if (!match) break;
      block.push(match[1]);
    }
    if (!block.length) return null;
    const text = block.reverse().join('\n');
    const clean = value => (value || '').replace(/<(?:see|paramref)\s+(?:cref|name)=["']([^"']+)["']\s*\/>/gi,'$1')
      .replace(/<\/?(?:c|para|code)>/gi,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
    const params = Object.create(null);
    for (const m of text.matchAll(/<param\s+name=["']([A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]+)["']\s*>([\s\S]*?)<\/param>/gi)) params[m[1]] = clean(m[2]);
    const returns = clean(text.match(/<returns>([\s\S]*?)<\/returns>/i)?.[1]);
    const summary = clean(text.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] ?? text.split(/<(?:param\s|returns>|example>)/i)[0]);
    const example = clean(text.match(/<example>([\s\S]*?)<\/example>/i)?.[1]);
    return example ? {summary,params,returns,example} : {summary,params,returns};
  }

  function qualifiedLast(text, first, end = text.length) {
    let i = first;
    while (i+2 < end && text[i+1] === '.' && identifier(text[i+2])) i += 2;
    return i;
  }

  // File-scoped namespaces only. Do not insert directives into conditional
  // blocks, alias lists or ambiguous headers.
  function header(tokens, lines) {
    const {text, positions} = tokens;
    const imports = [];
    let i = 0, namespace = '', safe = true, valid = true;
    while (canonKeyword(text[i]) === 'using' || canonKeyword(text[i]) === 'namespace') {
      const start = i++, kind = canonKeyword(text[start]);
      if (!identifier(text[i])) { valid = false; break; }
      const first = i;
      i = qualifiedLast(text,first)+1;
      const name = text.slice(first,i).join('');
      if (text[i] !== ';') { valid = false; break; }
      const line = positions[i].line;
      if (kind === 'namespace') {
        if (namespace) valid = false;
        namespace = name;
      } else {
        if (namespace) valid = false;
        if (positions[start].line !== line || !/^\s*(?:using\b|引入(?=\s))/.test(lines[line-1]) ||
            !/^\s*(?:\/\/.*)?$/.test(lines[line-1].slice(positions[i].column))) safe = false;
        imports.push({name,line});
      }
      i++;
    }
    if (text[i] === '#' || text.findIndex((t, idx) => idx >= i && canonKeyword(t) === 'namespace') !== -1) valid = false;
    let insert = imports.at(-1)?.line || 0;
    if (!insert) {
      // Preserve the file header and leave documentation attached to its type.
      const first = (positions[0]?.line || 1) - 1;
      insert = first;
      while (insert > 0 && /^\s*\/\/\//.test(lines[insert-1])) insert--;
      if (positions[0] && !/^\s*$/.test(lines[first].slice(0,positions[0].column-1))) safe = false;
    }
    // A compact using line can be read even when it is unsafe to insert an import.
    return {imports,namespace,insert,valid,safe:safe && valid};
  }

  function parse(path, source, declarationsOnly = false, tokens = tokenize(path, source)) {
    const { text, positions, pair, parts } = tokens;
    const lines = source.split(/\r?\n/), meta = header(tokens, lines);
    const types = [], symbols = [], calls = [], typeUses = [], bodies = [], delegates = [], fieldUses = [], searchOnly = [];
    function describe(symbol, first, last) {
      const pos = positions[first];
      symbol.begin = pos?.offset ?? symbol.offset;
      symbol.end = positions[last] ? positions[last].offset + text[last].length : source.length;
      if (pos && !lines[pos.line-1].slice(0,pos.column-1).trim()) {
        symbol.docs = readDocs(lines, pos.line);
        // SDK source also documents public APIs with ordinary line comments.
        if (declarationsOnly && !symbol.docs) {
          symbol.docs = readDocs(lines, pos.line, true);
        }
      }
    }
    const dot = i => text[i] === '.' || text[i] === '?.';
    const place = i => ({ ...positions[i], name: text[i] });
    // Bind the full name, but navigation and rename cover only the last token.
    // Type parameters can shadow a short name, never a qualified one.
    let enclosing, methodParams;
    const typeParameter = name => enclosing.parameters.includes(name) || methodParams?.includes(name);
    function useType(first, end = first + 1) {
      for (let n = first; n < end; n++) {
        if (!identifier(text[n]) || dot(n-1)) continue;
        const head = n;
        n = qualifiedLast(text,head,end);
        if (dot(n+1)) continue;
        if (head===n && typeParameter(text[n])) {
          (meta.typeParameters ??= new Set()).add(text[n]);
          continue;
        }
        const site = {...place(n), owner:enclosing.name};
        if (head!==n) site.qualifiedName = text.slice(head,n+1).join('');
        typeUses.push(site);
      }
    }
    function typeLast(i) {
      const last = qualifiedLast(text,i);
      return text[last+1]==='<' ? anglePair(text,last+1) : last;
    }
    function qualifiedFirst(i, start) {
      while (i >= start+2 && text[i-1] === '.' && identifier(text[i-2])) i -= 2;
      return i;
    }
    // Start at the head of a possible declaration, never inside a member chain.
    function variableIndex(i) {
      if (dot(i-1) || canonKeyword(text[i-1])==='new') return -1;
      let j = typeLast(i) + 1;
      if (!j) return -1;
      if (text[j] === '?') j++;
      if (text[j] === '[' && text[j + 1] === ']') j += 2;
      const caught = canonKeyword(text[i-2]) === 'catch' && text[i-1] === '(' && text[j+1] === ')';
      return identifier(text[j]) && (caught || ['=', ';', 'in'].includes(canonKeyword(text[j + 1]))) ? j : -1;
    }
    function readBody(method, start, end, params, paramNames) {
      const locals = new Map(), scopes = [], variables = [], pendingLocals = new Map();
      const lambdas = [], initializers = [];
      bodies.push({ method, variables, lambdas, initializers, start: positions[start - 1], end: positions[end] });
      function declare(index,type,kind,begin=index,initializerEnd) {
        const name = text[index], scope = scopes.at(-1);
        if (!identifier(name)) return;
        if (scope && !scope.previous.has(name)) scope.previous.set(name,locals.get(name));
        const binding = {name,type,kind,start:positions[begin],end:positions[scope?.stop ?? end],
          declaration:place(index),uses:[]};
        // The declaration owns its name token, but reads and calls on the RHS
        // still see the previous local, parameter or field.
        if (initializerEnd!=null) {
          binding.initializerStart=positions[index+1];
          binding.initializerEnd=positions[initializerEnd];
          if (initializerEnd<(scope?.stop ?? end)) pendingLocals.set(initializerEnd,binding);
        } else locals.set(name,binding);
        variables.push(binding);
      }
      params.forEach((p,n)=>declare(paramNames[n],p.type.replace(/^(ref|out|in|params) /,''),'parameter',start-1));
      function enter(stop) {
        scopes.push({previous:new Map(),stop:Math.min(stop ?? end,scopes.at(-1)?.stop ?? end)});
      }
      function statementEnd(first,expression=false) {
        if (text[first] === '{') return pair[first] ?? end;
        for (let n=first;n<end;n++) {
          if (text[n] === ';' || (expression && [',',')',']','}'].includes(text[n]))) return n;
          if (pair[n] > n) n=pair[n];
        }
        return end;
      }
      // A prefix operator belongs to the final member of a chain. In
      // ++items[i].Count the collection and index are only read.
      function accessAt(index) {
        const next=text[index+1];
        const doubled = n=>['+','-'].includes(text[n]) && text[n]===text[n+1] &&
          positions[n+1].offset===positions[n].offset+1;
        if (dot(index+1) || next==='[') return 'read';
        let first=index;
        while (dot(first-1)) {
          first-=2;
          while (text[first]===']' && pair[first]<first) first=pair[first]-1;
          if (text[first]===')' && pair[first]<first) first=pair[first]-1;
          if (text[first]==='>') first=anglePair(text,first)-1;
          if (first<0) break;
        }
        const prev=canonKeyword(text[first-1]);
        const compound = doubled(index+1) || doubled(first-2) || prev === 'ref' ||
          (['?','<','>'].includes(next) && text[index+2] === next && text[index+3] === '=') ||
          (['+','-','*','/','%','&','|','^'].includes(next) && text[index+2] === '=');
        const write = prev === 'out' || (next === '=' && text[index+2] !== '=');
        return compound ? 'readWrite' : write ? 'write' : 'read';
      }
      function use(index,binding) {
        const prev=text[index-1], next=text[index+1];
        if (dot(index-1) || canonKeyword(prev) === 'new' || next === ':' && ['(',','].includes(prev)) return;
        binding.uses.push({...place(index),access:accessAt(index)});
      }
      const calleeIndex = last => text[last]==='>' ? anglePair(text,last)-1 : last;
      function constructedType(last, callee) {
        const head=qualifiedFirst(callee,start);
        return identifier(text[head]) && canonKeyword(text[head-1])==='new' ? canonType(text.slice(head,last+1).join('')) : null;
      }
      function initializerType(open) {
        const last=text[open-1]===')' && pair[open-1]!=null ? pair[open-1]-1 : open-1;
        return constructedType(last,calleeIndex(last));
      }
      function receiver(i, depth = 0) {
        if (depth > 16) return null;
        if (text[i]==='}' && pair[i]!=null) {
          const type=initializerType(pair[i]);
          return type ? {type} : null;
        }
        if (text[i] === ')' && pair[i] !== undefined) {
          if (groupedValue(text,pair[i])) return argument(pair[i]+1,i,depth+1);
          const last = pair[i] - 1;
          const callee = calleeIndex(last);
          const type = constructedType(last,callee);
          return type ? {type} : {call:callee};
        }
        if (text[i] === ']' && pair[i] > 0) return { indexed: receiver(pair[i]-1, depth+1) };
        if (text[i] === '>') {
          const first = anglePair(text,i) - 1;
          if (first >= 0 && identifier(text[first])) return {type:text.slice(first,i+1).join(''),name:text[first],site:place(first)};
        }
        if (literalType(text[i])==='string') return {type:'string'};
        if (!identifier(text[i])) return null;
        if (dot(i - 1)) return { object: receiver(i - 2, depth + 1), member: text[i], memberSite:place(i) };
        if (locals.has(text[i])) {
          const local = locals.get(text[i]).type;
          return typeof local === 'object' && local ? local : { type: local };
        }
        return { name: text[i], site:place(i) };
      }
      function argument(a,b,depth=0) {
        if (depth>16) return null;
        const dirA = canonKeyword(text[a]);
        if (b===a+2 && ['out','ref','in'].includes(dirA) && locals.has(text[a+1])) {
          const type=locals.get(text[a+1]).type;
          return typeof type==='string' ? {type:dirA+' '+type} : null;
        }
        return valueExpression(tokens,a,b,(first,last)=>{
          if (last===first+1) {
            const type=literalType(text[first]);
            if (type) return {type};
          }
          return receiver(last-1,depth+1);
        },operation);
      }
      // Keep only possible member uses. Resolve them after all workspace files
      // are indexed, so that declaration order and unsaved cross-file edits work.
      const lambdaFields = new Map(), lambdaArguments = new Map();
      // Record the enclosing argument by token position before scanning its body.
      // The API spelling is source context, never a guessed API declaration.
      function callArgument(start,end,index,ordinal) {
        let a=start, b=end;
        while (text[a]==='(' && pair[a]===b-1) { a++; b--; }
        const close=text[a]==='(' ? pair[a] : identifier(text[a]) ? a : -1;
        if (!(close>=a && close+2<b && text[close+1]==='=>')) return argument(start,end);
        const first=close+2, block=text[first]==='{';
        if (block && pair[first]!==b-1) return null;
        const ranges=text[a]==='(' ? parts(a+1,close,true) : [[a,a+1]];
        if (ranges.some(([begin,end])=>begin>=end || !identifier(text[end-1])) || (text[a]==='(' && text[close-1]===',')) return null;
        const types=ranges.map(([begin,end])=>text.slice(begin,end-1).join(''));
        const receiver=dot(index-1) && identifier(text[index-2]) ? text[index-2]+'.' : '';
        const lambda={site:place(index),name:receiver+text[index],ordinal,types};
        // A nested arrow owns a different return scope. Keep navigation to the
        // inner calls even if the receiving overload cannot be established.
        const body=text.slice(first,b);
        if (!body.includes('=>')) {
          const returns=[];
          if (block) {
            for (let j=first+1;j<b-1;j++) if (canonKeyword(text[j])==='return') {
              returns.push(text[j+1]===';' ? 'void' : text[j+2]===';' ? literalType(text[j+1]) : null);
            }
            if (!returns.length) returns.push('void');
          } else returns.push(first+1===b ? literalType(text[first]) : null);
          lambda.returns=returns;
        }
        lambdaArguments.set(a,lambda);
        return {lambda};
      }
      function fieldUse(i, method, initializer) {
        const next = text[i+1];
        const invoke = dot(i+1) && text[i+2] === 'Invoke' && text[i+3] === '(';
        const direct = next === '(';
        const op = ['+','-'].includes(next) && text[i+2] === '=' ? next+'=' : next === '=' && text[i+2] !== '=' ? '=' : '';
        if (next===':' && ['(',','].includes(text[i-1])) return;
        const target=initializer ? {type:initializer} : dot(i-1) ? receiver(i-2) : {name:'this'};
        const implicit=!initializer && !dot(i-1);
        const use = {site:{...place(i),access:accessAt(i),qualified:!implicit}, method, implicit, target, kind:'读取'};
        if (direct || invoke) {
          use.call = invoke ? i+2 : i;
          use.direct=direct;
          use.kind = '触发';
        } else if (op) {
          const a = i+1+op.length;
          use.kind = op === '+=' ? '订阅' : op === '-=' ? '退订' : '赋值';
          if (canonKeyword(text[a]) === 'null' && text[a+1]===';' && op === '=') use.kind = '清空';
          else if (text[(text[a] === '(' ? pair[a] : a)+1] === '=>') {
            use.kind += ' Lambda';
            lambdaFields.set(a,use);
          } else {
            let last=a;
            while (identifier(text[last]) && dot(last+1)) last+=2;
            if (identifier(text[last]) && text[last+1] === ';' && (last!==a || !locals.has(text[a]))) {
              use.handlerSite={...place(last),qualified:last!==a};
              use.handlerTarget=last===a ? {name:'this'} : receiver(last-2);
              use.implicitHandler=last===a;
            }
          }
        }
        fieldUses.push(use);
      }
      for (let i = start; i < end; i++) {
        const word = text[i];
        while (scopes.length && scopes.at(-1).stop <= i) {
          scopes.pop().previous.forEach((binding,name)=>binding ? locals.set(name,binding) : locals.delete(name));
        }
        const ready=pendingLocals.get(i);
        if (ready) {
          locals.set(ready.name,ready);
          pendingLocals.delete(i);
        }
        if (word === '{') {
          enter(pair[i]);
          // The left side of an object initializer names a member, even if
          // a local with the same spelling is visible in the initializer.
          const type=initializerType(i);
          if (type) {
            scopes.at(-1).initializer=type;
            initializers.push({start:positions[i],end:positions[scopes.at(-1).stop]});
          }
          continue;
        }
        // Variables declared in control headers end with the controlled statement.
        const kwWord = canonKeyword(word);
        if (['for','foreach','catch','using'].includes(kwWord) && text[i+1] === '(' && pair[i+1]) {
          enter(statementEnd(pair[i+1]+1));
          continue;
        }
        const lambdaEnd = word === '(' ? pair[i] : identifier(word) ? i : -1;
        if (lambdaEnd >= i && text[lambdaEnd+1] === '=>') {
          const first = lambdaEnd+2;
          enter(statementEnd(first,true));
          lambdas.push({start:positions[lambdaEnd+1],end:positions[scopes.at(-1).stop]});
          scopes.at(-1).lambdaField = lambdaFields.get(i) || null;
          scopes.at(-1).lambdaArgument = lambdaArguments.get(i);
          const args = word === '(' ? parts(i+1,lambdaEnd,true) : [[i,i+1]];
          for (const [a,b] of args) {
            if (b<=a) continue;
            if (b>a+1) useType(a,b-1);
            declare(b-1,text.slice(a,b-1).join('') || null,'lambda',first);
          }
          i=lambdaEnd+1;
          continue;
        }
        if (!identifier(word) || keywords.has(kwWord)) continue;
        // Type positions cannot read a same-named field or local.
        if (['as','is'].includes(canonKeyword(text[i-1])) || (text[i-1]==='(' && ['typeof','sizeof'].includes(canonKeyword(text[i-2])))) {
          const last=Math.max(i,typeLast(i));
          useType(i,last+1);
          i=last;
          continue;
        }
        if (text[i+1]==='<' && canonKeyword(text[i-1])!=='new') {
          const last=anglePair(text,i+1);
          if (last>i && dot(last+1)) {
            useType(i+2,last);
            i=last;
            continue;
          }
        }
        const variable = variableIndex(i);
        if (variable >= 0) {
          let type = canonType(text.slice(i, variable).join(''));
          const isInferred = kwWord === 'var' || kwWord === 'let';
          const stop=text[variable+1]!=='=' ? undefined :
            canonKeyword(text[i-2])==='using' && text[i-1]==='(' && pair[i-1] ? pair[i-1] : statementEnd(variable+2);
          if (isInferred && canonKeyword(text[variable+1]) === 'in') {
            const collection = text[variable+2];
            type = text[variable+3] === ')' ? elementType(locals.get(collection)?.type || enclosing.fields.get(collection)) : null;
          } else if (isInferred) {
            const first = variable + 2, rhs = text[first] || '';
            type = stop===first+1 ? literalType(rhs) : null;
            if (!type && canonKeyword(rhs)==='new') {
              const nameEnd=typeLast(first+1);
              const next=nameEnd+1;
              if (nameEnd>first && text[next]==='[' && pair[next] && (pair[next]===stop-1 || text[pair[next]+1]==='{')) {
                type=canonType(text.slice(first+1,next).join(''))+'[]';
              } else if (nameEnd>first && text[next]==='(' && text[pair[next]+1]==='{') {
                type=canonType(text.slice(first+1,next).join(''));
              }
            }
            if (!type && text[stop]===';') {
              const value=argument(first,stop);
              if (value?.type) type=value.type;
              else if (value) type={...value,expression:source.slice(positions[first].offset,positions[stop].offset)};
            }
          }
          declare(variable,type,'local',variable,stop);
          if (isInferred && variables.at(-1)?.declaration.offset===positions[variable].offset) variables.at(-1).inferred=true;
          useType(i, variable);
          i = variable;
          continue;
        }
        const initializer=scopes.at(-1)?.initializer;
        if (initializer && ['{',','].includes(text[i-1]) && text[i+1]==='=' && text[i+2]!=='=') {
          fieldUse(i,method,initializer);
          continue;
        }
        if (locals.has(word) && !dot(i-1) && canonKeyword(text[i-1]) !== 'new') {
          use(i,locals.get(word));
          // An invoked delegate/local hides a method with the same name.
          continue;
        }
        const isNew = canonKeyword(text[i - 1]) === 'new';
        const first = i;
        if (isNew) i = qualifiedLast(text,i);
        if (!isNew && !['this','base','true','false','null'].includes(kwWord)) fieldUse(i,method);
        const open = text[i+1] === '<' ? anglePair(text,i+1) + 1 : i + 1;
        if (open <= i || text[open] !== '(' || !pair[open] || pair[open] > end) {
          if (isNew) {
            useType(first,Math.max(i+1,open));
            if (open>i+1) i=open-1;
          }
          continue;
        }
        const qualified = !isNew && dot(i - 1);
        const target = qualified ? receiver(i - 2) : { name: 'this' };
        if (open > i+1) {
          useType(i+2,open-1);
        }
        const partsOfCall=parts(open+1,pair[open],false);
        const args=partsOfCall.map(([a,b],n)=>callArgument(a,b,i,n+1));
        const argumentSites=partsOfCall.map(([a,b])=>a<b ? place(a) : null);
        const enclosingLambda=scopes.findLast(s=>'lambdaField' in s);
        calls.push({ ...place(i), endOffset:positions[pair[open]].offset+1, index: i, argumentSites, caller: method, lambdaField:enclosingLambda?.lambdaField,
          typeArgs:!isNew && open>i+1 ? typeRef(text.slice(i,open).join(''))?.args || [] : null,
          lambdaArgument:enclosingLambda?.lambdaArgument, target, args, isNew, qualified,
          constructed:isNew && (first!==i || !typeParameter(word)) ? canonType(text.slice(first,open).join('')) : null });
        i=open-1;
      }
    }
    function typeStart(i, start) {
      let ret = i - 1;
      while (ret >= start && (text[ret] === '?' || (text[ret] === ']' && pair[ret] === ret - 1))) {
        ret -= text[ret] === '?' ? 1 : 2;
      }
      if (text[ret] === '>') {
        let depth = 1;
        while (depth && --ret > start) {
          if (text[ret] === '>') depth++;
          else if (text[ret] === '<') depth--;
        }
        ret--;
      }
      return qualifiedFirst(ret,start);
    }
    function readDelegate(i,owner) {
      let open=i+2;
      while (open<text.length && !['(',';','{','}'].includes(text[open])) open++;
      const close=pair[open];
      if (text[open]!=='(' || !close || text[close+1]!==';') return i;
      const generic=text[open-1]==='>' ? anglePair(text,open-1) : open;
      const name=generic-1;
      if (name<=i+1 || !identifier(text[name])) return i;
      const parameters=generic===open ? [] : parts(generic+1,open-1,true).map(([a,b])=>text[b-1]);
      const params=parts(open+1,close,true).map(([a,b])=>{
        const dkw = canonKeyword(text[a]);
        const dir=['ref','out','in','params'].includes(dkw) ? (a++, dkw+' ') : '';
        const ptype = canonType(text.slice(a,b-1).join(''));
        return {type:dir+ptype,name:text[b-1],label:dir+ptype+' '+text[b-1]};
      });
      delegates.push({...place(name),owner,namespace:meta.namespace,public:canonKeyword(text[i-1])==='public' || (canonKeyword(text[i-1])==='async' && canonKeyword(text[i-2])==='public'),async:canonKeyword(text[i-1])==='async',parameters,params,ret:canonType(text.slice(i+1,name).join(''))});
      return close+1;
    }
    function readMembers(type, first, end) {
      let start = first;
      for (let i = first; i < end; i++) {
        if (text[i] === '[' && pair[i]) { i = pair[i]; continue; }
        if (text[i] === ';') { start = i + 1; continue; }
        if (text[i] === '{') { i = pair[i] ?? end; start = i + 1; continue; }
        if (!identifier(text[i])) continue;
        if (canonKeyword(text[i])==='delegate') { i=readDelegate(i,type.name); start=i+1; continue; }
        const next = text[i + 1];
        let open=i+1, parameters;
        if (next==='<') {
          const last=anglePair(text,i+1);
          if (last<=i+2 || last>=end || text[last+1]!=='(') continue;
          type.genericMethods.add(text[i]);
          if (text[last-1]===',') continue;
          const names=parts(i+2,last,true);
          if (!names.every(([a,b])=>b===a+1 && identifier(text[a]))) continue;
          parameters=names.map(([a])=>text[a]);
          if (new Set(parameters).size!==parameters.length) continue;
          open=last+1;
        }
        if (['=', ';', '{'].includes(next)) {
          const at = typeStart(i, start);
          if (at < start || !identifier(text[at]) || ['class', 'struct', 'interface', 'enum'].includes(canonKeyword(text[at]))) continue;
          const fieldType = canonType(text.slice(at, i).join(''));
          type.fields.set(text[i], fieldType);
          type.fieldDefs.push({ ...place(i), kind: next === '{' ? 'property' : 'field', owner: type.name,
            type: fieldType, modifiers: text.slice(start, at).map(canonKeyword), initialized: next === '=' });
          useType(at, i);
          const first = start;
          if (next === '=') {
            while (i + 1 < end && text[i + 1] !== ';') { i++; if (pair[i] > i) i = pair[i]; }
          }
          describe(type.fieldDefs.at(-1), first, next === '{' ? pair[i+1] : i+1);
          continue;
        }
        if (text[open] !== '(' || !pair[open] || text[i - 1] === '.' || canonKeyword(text[i - 1]) === 'new') continue;
        const close = pair[open];
        let body = close + 1;
        if (text[body] === ':' && pair[body + 2]) body = pair[body + 2] + 1;
        if (!['{', ';', '=>'].includes(text[body])) { i = close; continue; }
        methodParams=parameters;
        const paramNames = [];
        const params = parts(open + 1, close, true).map(([a, b]) => {
          const end=b;
          for (let n = a; n < b; n++) if (text[n] === '=') { b = n; break; }

          paramNames.push(b-1);
          const label = source.slice(positions[a].offset, positions[b].offset).trim().replace(/\s+/g, ' ');
          const dkw = canonKeyword(text[a]);
          const direction = ['ref', 'in', 'out', 'params'].includes(dkw) ? dkw : '';
          useType(a + (direction ? 1 : 0), b - 1);
          const paramType = canonType(text.slice(a + (direction ? 1 : 0), b - 1).join(''));
          const param={ type: direction ? direction + ' ' + paramType : paramType, name: text[b - 1], label };
          if (!direction && b>a+1 && identifier(param.name) && b+1<end) {
            const value=tokens.render(b+1,end);
            // Do not turn an unfinished default (e.g. `= -` or a broken string)
            // into a new call edge while the developer is editing a declaration.
            if (/^(?:-?\d+(?:\.\d+)?|0[xX][\da-fA-F]+|[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?:\.[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])')$/.test(value)) {
              param.optional=true;
              param.defaultValue=value;
              param.label+=' = '+value;
            }
          }
          return param;
        });
        const signature = genericSuffix(parameters) + '(' + params.map(p => p.type).join(', ') + ')';
        const ctor = text[i] === type.name && text[i - 1] !== '~';
        const ret = ctor ? i : typeStart(i, start);
        const method = { ...place(i), parameters, params, kind: 'method', owner: type.name, signature, arity: params.length,
          ctor, ret: ctor ? type.name : canonType(text.slice(ret, i).join('')), concrete: text[body] !== ';', modifiers: text.slice(start, ret).map(canonKeyword) };
        if (!ctor && identifier(text[ret])) useType(ret, i);
        symbols.push(method);
        type.methods.push(method);
        let last = body;
        if (text[body] === '{') last = Math.min(pair[body] ?? end, end);
        if (text[body] === '=>') while (last < end && text[last] !== ';') last++;
        describe(method, start, last);
        if (!declarationsOnly && last > body) readBody(method, body + 1, last, params, paramNames);
        methodParams=undefined;
        i = last;
        start = last + 1;
      }
    }
    for (let i = 0; i < text.length; i++) {
      const topKw = canonKeyword(text[i]);
      if (topKw === 'delegate') { i=readDelegate(i); continue; }
      if (path && !declarationsOnly && topKw==='enum' && identifier(text[i+1]) && ['{',':'].includes(text[i+2])) {
        searchOnly.push({...place(i+1),kind:'enum'});
      }
      if (!['class', 'interface', 'struct'].includes(topKw) || !identifier(text[i + 1])) continue;
      const type = { ...place(i + 1), kind: topKw, fields: new Map(), fieldDefs: [], methods: [], genericMethods: new Set(), parents: [] };
      let body = i + 2;
      while (body < text.length && text[body] !== '{' && text[body] !== ';') body++;
      if (text[body] !== '{') continue;
      let first = i;
      while (['public', 'internal', 'protected', 'private', 'abstract', 'sealed', 'partial', 'static'].includes(canonKeyword(text[first - 1]))) first--;
      type.modifiers = text.slice(first, i).map(canonKeyword);
      type.abstract = type.kind === 'interface' || type.modifiers.includes('abstract');
      type.start = positions[first];
      type.namespace = meta.namespace;
      describe(type, first, pair[body]);
      type.open = positions[body];
      type.close = positions[pair[body]];
      enclosing = type;
      type.parameters = [];
      type.bases = [];
      let colon = i + 2;
      if (text[colon] === '<') {
        const last = text.indexOf('>', colon + 1);
        if (last > colon && last < body) {
          type.parameters = parts(colon + 1, last, true).map(([a, b]) => text.slice(a, b).join(''));
          colon = last + 1;
        }
      }
      if (text[colon] === ':') for (const [p, end] of parts(colon + 1, body, true)) {
        if (!identifier(text[p])) continue;
        // A nullable or unfinished base cannot establish a complete hierarchy.
        const base = text[end-1] !== '?' && typeRef(text.slice(p,end).join(''));
        type.bases.push(base ? {...base,simple:true} : {name:'',args:[],simple:false});
        if (base) type.parents.push(base.name);
        useType(p, end);
      }
      // Do not let an unfinished parameter list look like a non-generic
      // declaration (or silently drop a trailing comma while editing).
      if (!declarationsOnly && path && type.kind==='class' && type.modifiers.includes('partial') && type.close && meta.valid) {
        const params=type.parameters;
        type.partialHeader = new Set(type.modifiers).size===type.modifiers.length &&
          params.every(identifier) && new Set(params).size===params.length &&
          colon===i+2+(params.length ? 2*params.length+1 : 0) &&
          (colon===body || (text[colon]===':' && type.bases.length && text[body-1]!==',' && type.bases.every(b=>b.simple)));
      }
      types.push(type);
      symbols.push(type);
      i = pair[body] ?? text.length;
      readMembers(type, body + 1, i);
    }
    // Only the interactive model needs token offsets for incomplete calls.
    return { source, types, symbols, calls, typeUses, bodies, delegates, fieldUses, searchOnly, meta, tokens: path ? null : tokens };
  }
  // Quick fixes need the declarations, without rebuilding call sites as the cursor moves.
  let delegateIndex;
  // The active project listing spans several compile targets. Mirror
  // RunPublishService.ResolveCompileTarget for a preferred file: only root
  // src/ is a directory target. Tests have their own explicit input lists,
  // which are not a workspace-wide declaration of shared membership.
  function compileTarget(path) {
    if (!path) return;
    const p=key(path);
    if (!p.endsWith('.zan') || p.includes(':') ||
        p.split('/').some(part=>!part || part==='.' || part==='..' || part==='.zan-packages')) return null;
    return p.startsWith('src/') ? 'src/' : p;
  }
  function inPartialTarget(type,meta) {
    if (!type) return true;
    if (!partialTargets) typeIndex();
    if (!partialTargets.has(type)) return true;
    const target=partialTargets.get(type);
    // An anonymous buffer cannot establish membership even for a lone part.
    return !!target && target===meta?.target;
  }
  // A representative is only a lookup key. No parsed declaration is rewritten.
  function indexParts(name,choices) {
    if (!choices.some(t=>partialTargets.has(t))) return;
    const namespaces=new Map();
    for (const type of choices) {
      if (!namespaces.has(type.namespace)) namespaces.set(type.namespace,[]);
      namespaces.get(type.namespace).push(type);
    }
    for (const [ns,all] of namespaces) {
      if (!all.some(t=>partialTargets.has(t))) continue;
      // Include ordinary duplicates in this check, so an ordinary declaration
      // in src still blocks a merge, but an independent test cannot veto it.
      for (const t of all) partialTargets.set(t,files.get(key(t.path)).meta.target);
      if (ns) qualifiedParts.set(ns+'.'+name,all);
      const parts=all.filter(t=>partialTargets.get(t)==='src/');
      if (parts.length<2) continue;
      const paths=new Set(), fields=new Set(), first=parts[0];
      const modifiers=t=>[...t.modifiers].sort().join();
      if (!parts.every(t=>{
        const path=key(t.path);
        if (!t.partialHeader || t.parameters.join()!==first.parameters.join() ||
            modifiers(t)!==modifiers(first) || paths.has(path)) return false;
        paths.add(path);
        for (const field of t.fieldDefs) {
          if (fields.has(field.name)) return false;
          fields.add(field.name);
        }
        return true;
      })) continue;
      if (parts.some(t=>t.methods.some(m=>fields.has(m.name)))) continue;
      // One physical base list can be resolved in its own import context.
      // Conflicting or distributed base lists require compiler semantics.
      if (parts.filter(t=>t.bases.length).length>1) continue;
      const primary=t=>key(t.path).split('/').at(-1)===name.toLowerCase()+'.zan';
      parts.sort((a,b)=>b.bases.length-a.bases.length || primary(b)-primary(a) || (key(a.path)<key(b.path)?-1:1));
      Object.freeze(parts);
      for (const part of parts) partialParts.set(part,parts);
    }
  }
  function classParts(type) {
    if (!type?.partialHeader) return;
    typeIndex();
    return partialParts.get(type);
  }
  // Generation needs one physical declaration in the caller's compile target.
  // Do not use a partial group's read representative as an insertion point.
  function generationType(name, from) {
    if (!name || !from?.path) return null;
    const meta = files.get(key(from.path))?.meta;
    if (!meta?.target || !meta.valid) return null;
    const unique = typeIndex().get(name);
    if (unique === undefined) return null;
    const dot = name.lastIndexOf('.');
    const candidates = unique ? [unique] : duplicates.get(name.slice(dot + 1));
    let match;
    for (const type of candidates) {
      if (dot >= 0 && type.namespace !== name.slice(0, dot)) continue;
      const source = files.get(key(type.path));
      if (source?.meta.target !== meta.target) continue;
      if (match || !source.meta.valid || !type.close) return null;
      match = type;
    }
    if (dot < 0 && match?.namespace && match.namespace !== meta.namespace &&
        !meta.imports.some(u => u.name === match.namespace)) return null;
    return match || null;
  }
  function typeIndex() {
    if (!declarations) {
      declarations = new Map();
      duplicates = new Map();
      partialParts = new WeakMap();
      partialTargets = new WeakMap();
      qualifiedParts = new Map();
      resolvedNames = new WeakMap();
      delegateIndex = new Map();
      for (const file of files.values()) for (const d of file.delegates) {
        if (!delegateIndex.has(d.name)) delegateIndex.set(d.name,[]);
        delegateIndex.get(d.name).push(d);
      }
      importsByType = new Map();
      for (const file of files.values()) for (const type of file.types) {
        if (type.modifiers.includes('partial')) partialTargets.set(type,file.meta.target);
        if (declarations.has(type.name)) {
          if (!duplicates.has(type.name)) duplicates.set(type.name,[declarations.get(type.name)]);
          duplicates.get(type.name).push(type);
          declarations.set(type.name,null);
        } else declarations.set(type.name,type);
        if (type.namespace) {
          const qualified=type.namespace+'.'+type.name;
          declarations.set(qualified,declarations.has(qualified) ? null : type);
        }
        if (!type.namespace || !file.meta.safe) importsByType.set(type.name, null);
        if (!importsByType.has(type.name)) importsByType.set(type.name, new Set());
        if (type.modifiers.includes('public')) importsByType.get(type.name)?.add(type.namespace);
      }
      for (const [name,choices] of duplicates) indexParts(name,choices);
    }
    return declarations;
  }
  // A short name may denote a different declaration in each source file.
  // Equal-priority imports never break a tie by indexing order.
  function projectType(name,meta) {
    const types=typeIndex();
    const qualified=qualifiedParts.get(name);
    if (!qualified && !duplicates.has(name)) {
      const type=types.get(name);
      return inPartialTarget(type,meta) ? type : null;
    }
    let scope=resolvedNames.get(meta);
    if (!scope) resolvedNames.set(meta,scope=new Map());
    if (!scope.has(name)) {
      const choices=(qualified || duplicates.get(name)).filter(t=>inPartialTarget(t,meta) &&
        (!partialParts.has(t) || partialParts.get(t)[0]===t));
      let matches=qualified ? choices : choices.filter(t=>t.namespace===meta.namespace);
      if (!matches.length) matches=choices.filter(t=>!t.namespace && partialTargets.has(t));
      if (!matches.length) matches=choices.filter(t=>meta.imports.some(u=>u.name===t.namespace));
      scope.set(name,matches.length===1 ? matches[0] : null);
    }
    return scope.get(name);
  }
  // A unique project declaration can be used by the compiler when no visible
  // package declaration competes with it. Once a package is visible, an
  // unimported namespaced project type must not shadow that package.
  function visibleProjectType(name,meta) {
    const type=projectType(name,meta);
    if (!type || name.includes('.')) return type;
    return !type.namespace || type.namespace===meta?.namespace ||
      meta?.imports?.some(u=>u.name===type.namespace) ? type : null;
  }

  // A unique but unimported project declaration can still lose to a visible
  // library. Resolve the name in its own file before comparing type arguments.
  function boundType(name,meta) {
    const project=projectType(name,meta);
    if (!project || visibleProjectType(name,meta)) return project;
    return global.ZanIntelliSense?.libraryType(name,meta)?.cls.declaration || project;
  }

  // Preserve the declaration's meaning across a file boundary. Bind before
  // substituting T: actual type arguments already belong to the caller.
  function scopedType(raw,from,to,owner,method) {
    if (!raw || !from || from===to) return raw;
    if (!declarations) typeIndex();
    const composite=constructed(raw);
    if (!duplicates.size && !composite) return raw;
    let ambiguous=false;
    const result=raw.replace(typeNames,name=>{
      if (name.includes('.') || owner?.parameters?.includes(name) || method?.parameters?.includes(name)) return name;
      if (!duplicates.has(name) && !(composite && declarations.get(name)?.namespace)) return name;
      const type=boundType(name,from);
      if (type && type===boundType(name,to) && !to.typeParameters?.has(name)) return name;
      if (type?.namespace) return type.namespace+'.'+name;
      ambiguous=true;
      return name;
    });
    return ambiguous ? null : result;
  }
  // Keep a concrete local distinct from a same-named type parameter used
  // elsewhere in the file. Both completion and the graph see this spelling.
  function argumentType(raw,meta,owner,method) {
    if (!meta.typeParameters) return raw;
    function qualify(name) {
      if (!meta.typeParameters.has(name) || owner?.parameters.includes(name) || method.parameters?.includes(name)) return name;
      const type=boundType(name,meta);
      return type?.namespace ? type.namespace+'.'+name : name;
    }
    return constructed(raw) ? raw.replace(typeNames,qualify) : qualify(raw);
  }
  function scopedMember(member,owner,from,to) {
    if (!declarations) typeIndex();
    if (!to) return member;
    const scoped=duplicates.size || member.params?.some(p=>constructed(p.type));
    if (member.params?.length && (scoped || to.typeParameters)) member={...member,[callScope]:to};
    if (!scoped || !from || from===to) return member;
    const bind=raw=>scopedType(raw,from,to,owner,member);
    const result=member.ret ? 'ret' : 'type';
    const type=bind(member[result]);
    let params=member.params;
    for (let i=0;i<params?.length;i++) {
      const p=params[i], value=bind(p.type);
      if (value===p.type) continue;
      if (params===member.params) params=params.slice();
      params[i]={...p,type:value || ''};
    }
    return type===member[result] && params===member.params ? member : {...member,[result]:type,params};
  }
  // Share instantiated ancestors between implementation navigation and quick fixes.
  // An incomplete hierarchy can still supply links, but must never drive an insertion.
  function substitute(text, bindings) {
    return bindings.size ? text.replace(typeNames, word => bindings.get(word) || word) : text;
  }
  function genericSuffix(types) {
    return types?.length ? '<'+types.join(', ')+'>' : '';
  }
  function specialize(member, bindings, typeArgs) {
    if (!bindings.size) return member;
    if (!typeArgs && member.kind==='method' && member.parameters?.length) {
      bindings=new Map([...bindings].filter(([name])=>!member.parameters.includes(name)));
      if (!bindings.size) return member;
    }
    const result = {...member};
    if (member.type) result.type = substitute(member.type,bindings);
    if (member.ret) result.ret = substitute(member.ret,bindings);
    if (member.params) {
      result.params = member.params.map(p => {
        const type = substitute(p.type,bindings);
        return type === p.type ? p : {...p,type,label:type + ' ' + p.name + (p.optional ? ' = '+p.defaultValue : '')};
      });
      if (!typeArgs && result.ret === member.ret && !member.ctor && result.params.every((p,i)=>p===member.params[i])) return member;
      const suffix=member.kind==='method' ? genericSuffix(typeArgs || member.parameters) : '';
      result.signature = suffix+'(' + result.params.map(p=>p.type).join(', ') + ')';
      result.sig = suffix+'(' + result.params.map(p=>p.label).join(', ') + ')';
      if (member.doc && member.owner) result.doc = member.owner + '.' + member.name + result.sig + ' -> ' + result.ret;
    } else if (member.sig) result.sig = substitute(member.sig,bindings);
    if (!member.params && result.type === member.type && result.ret === member.ret && result.sig === member.sig) return member;
    result.specialized = true;
    return result;
  }
  function hierarchy(target, args = [], resolve = name => typeIndex().get(name), bindBase = arg=>arg) {
    const entries = [], seen = new Set(), active = new Set();
    let complete = true;
    function visit(type, bindings) {
      if (active.has(type) || active.size >= 64 || entries.length >= 1024) { complete = false; return; }
      const key = (type.namespace || '') + '.' + type.name + '<' + [...bindings.values()].join(',') + '>';
      if (seen.has(key)) return;
      seen.add(key);
      if (!type.close) complete = false;
      entries.push({ type, bindings, depth:active.size });
      active.add(type);
      for (const base of type.bases) {
        const parent = resolve(base.name,type);
        if (!base.simple || !parent || parent.parameters.length !== base.args.length) { complete = false; continue; }
        const args = base.args.map(arg => substitute(bindBase(arg,type) || '', bindings));
        if (args.some(arg => !arg || arg.length > 4096)) { complete = false; continue; }
        visit(parent, new Map(parent.parameters.map((name, i) => [name, args[i]])));
      }
      active.delete(type);
    }
    if (args.length && args.length !== target.parameters.length) return {entries,complete:false};
    visit(target, new Map(args.map((arg,i)=>[target.parameters[i],arg])));
    return { entries, complete };
  }
  // Completion can overlay a newer, incomplete buffer without linking the graph.
  function delegateFor(raw,owner,syntax,path) {
    const ref=typeRef(raw);
    const file=typeof syntax==='string' ? files.get(key(syntax)) : syntax;
    if (!ref || !file || visibleProjectType(ref.name,file.meta)) return null;
    let choices=delegateIndex.get(ref.name) || [];
    if (file.tokens) {
      choices=choices.filter(d=>!path || key(d.path)!==key(path));
      for (const d of file.delegates) if (d.name===ref.name && !choices.includes(d)) choices.push(d);
    }
    const all=choices.filter(d=>d.parameters.length===ref.args.length);
    let matches=all.filter(d=>d.owner && d.owner===owner && d.namespace===file.meta.namespace);
    if (!matches.length) matches=all.filter(d=>!d.owner && d.namespace===file.meta.namespace);
    if (!matches.length) matches=all.filter(d=>!d.owner && (!d.namespace || file.meta.imports.some(u=>u.name===d.namespace)));
    if (matches.length!==1) return null;
    const d=matches[0];
    return specialize(d,new Map(d.parameters.map((p,i)=>[p,ref.args[i]])));
  }
  // A method group conversion needs an exact signature. Do not use the
  // single-candidate fallback used for ordinary calls with implicit conversions.
  function matchesDelegate(method,signature) {
    return !method.ctor && !method.parameters?.length && method.ret===signature.ret &&
      !!method.modifiers?.includes('async')===!!signature.async &&
      method.params?.length===signature.params.length &&
      method.params.every((p,i)=>p.type===signature.params[i].type);
  }
  // Short names for project and library types may denote different declarations.
  // Until their identities can be proven, accept only value types with intrinsic names.
  function simpleDelegate(d) {
    return d && !d.async && (d.ret==='void' || scalarTypes.has(d.ret)) && d.params.every(p=>scalarTypes.has(p.type));
  }
  function argumentMatch(params,types,groups,signature,project=false) {
    if (!acceptsArity(params,types.length)) return null;
    const bindings=[];
    let exact=true;
    for (let i=0;i<types.length;i++) {
      if (types[i]===params[i].type) continue;
      if (types[i]==='int' && params[i].type==='long') {exact=false;continue}
      const group=groups?.[i];
      if (types[i] || !group) return null;
      const d=signature(i);
      if (!simpleDelegate(d)) return null;
      if (group.lambda) {
        const {types:parameters,returns}=group.lambda;
        // For project declarations an unknown value may match a unique value
        // delegate, but never distinguish two otherwise compatible overloads.
        if (!returns || returns.some(t=>t ? t!==d.ret : !project || d.ret==='void') ||
            d.params.length!==parameters.length ||
            parameters.some((type,n)=>type && type!==d.params[n].type)) return null;
        continue;
      }
      const hits=group.methods.filter(m=>matchesDelegate(m.member,d));
      if (hits.length!==1) return null;
      bindings.push({site:group.site,handler:hits[0].declaration,param:params[i]});
    }
    return {exact,bindings};
  }
  function recordArgument(binding,call,api,entry) {
    const {site,handler,param}=binding, method=call.caller;
    const kind='委托实参 · '+api.owner+'.'+api.name+api.signature+' · '+param.name;
    const edge={method,handler,site,api,kind};
    for (const s of new Set([method,handler])) entry(s).callbacks.push(edge);
    entry(handler).callbackRefs.push({site,kind});
  }
  // A short generic argument such as T or Model may mean different things in
  // two files. Keep unresolved/ambiguous arguments out of global reference groups.
  const scalarTypes=new Set('bool byte sbyte short ushort int uint long ulong float double decimal char string object nint nuint'.split(' '));
  function knownArgument(raw,meta,intel,depth=0,projectCall=false,completion=false) {
    if (depth>16) return false;
    const ref=typeRef(raw.replace(/(?:\[\]|\?)+$/,''));
    if (!ref) return false;
    if (scalarTypes.has(ref.name)) return !ref.args.length;
    // Project methods bind explicit arguments in the caller. A builtin's
    // shared reference group still requires a globally unique argument.
    const project=projectCall ? projectType(ref.name,meta) : typeIndex().get(ref.name);
    if (project===null) return false;
    const declaration=project || intel?.uniqueLibraryType(ref.name,meta)?.cls.declaration;
    if (!declaration || declaration.parameters.length!==ref.args.length) return false;
    // Filtering server fields needs a concrete declaration for every argument.
    // A fully qualified argument doesn't need a matching using directive.
    if (completion && (meta.typeParameters?.has(ref.name) || (project && (!project.close ||
        compileTarget(project.path)!==meta.target || boundType(ref.name,meta)!==project)))) return false;
    if (project?.namespace && !(completion && ref.name.includes('.')) && project.namespace!==meta.namespace &&
        !meta.imports.some(u=>u.name===project.namespace)) return false;
    return ref.args.every(arg=>knownArgument(arg,meta,intel,depth+1,projectCall,completion));
  }
  // Presentation only. Try both meanings of a short generic argument without
  // choosing an import order or turning a possible overload into a graph edge.
  function uncertainResult(record,meta) {
    const choices=record?.possible;
    if (!choices || !meta.valid || !meta.target) return;
    const {site,args}=record, ref=typeRef(args[0]);
    if (ref?.args.length!==1 || args[0].endsWith('?')) return;
    const name=ref.args[0];
    if (!duplicates.has(name) || meta.typeParameters?.has(name) || projectType(name,meta)) return;
    const elements=duplicates.get(name).filter(t=>meta.imports.some(u=>u.name===t.namespace) &&
      compileTarget(t.path)===meta.target);
    if (elements.length!==2 || elements.some(t=>!t.close || t.partialHeader || t.parameters.length ||
        !t.modifiers.includes('public') || generationType(t.namespace+'.'+name,site)!==t)) return;
    const owner=choices[0].ownerType;
    if (owner.partialHeader || owner.parameters.length || generationType(record.raw,site)!==owner ||
        choices.some(c=>c.ownerType!==owner || c.declaration.parameters?.length || c.params.length!==1 ||
          !knownArgument(c.params[0].type,meta,global.ZanIntelliSense,0,true,true))) return;
    const returns=new Set();
    for (const t of elements) {
      const actual=`${ref.name}<${t.namespace}.${name}>`;
      if (!knownArgument(actual,meta,global.ZanIntelliSense,0,true,true)) return;
      const match=selectOverload(choices,[actual]);
      if (!match) return;
      const result=generationType(match.declaration.ret,match.declaration);
      if (!result || result.partialHeader || result.parameters.length) return;
      returns.add(result);
    }
    if (returns.size>1) return {name,returns};
  }
  const libraryKey=m=>JSON.stringify([m.path,m.line,m.column,m.parameters?.length ? m.genericSignature || m.signature : m.signature,m.builtin ? m.owner : null]);
  // Resolve only calls left over after project binding. Keep the result separate
  // so loading a package never changes project edge identities or heat scores.
  function libraryCalls({pending,info}) {
    const intel=global.ZanIntelliSense, result={calls:[],builtinCount:0,bySite:new Map(),methods:new Map(),arguments:new Map()}, groups=new Map();
    if (!intel?.libraryMembers) return result;
    // Package replacement discards this overlay without mutating project-only snapshots.
    function entry(symbol) {
      if (!result.methods.has(symbol)) {
        const data=info.get(symbol);
        result.methods.set(symbol,{...data,callbacks:data.callbacks.slice(),callbackRefs:data.callbackRefs.slice()});
      }
      return result.methods.get(symbol);
    }
    for (const [file,{records,localTypes}] of pending) {
      const views=new Map(), matches=new Map(), values=new WeakMap();
      function lookup(index,depth=0) {
        if (depth>32 || !records.has(index)) return null;
        if (matches.has(index)) return matches.get(index);
        matches.set(index,null);
        const {site,raw,stat,args,methodGroups,shadowed}=records.get(index);
        function returned(expr,level=0) {
          if (!expr || level>32) return null;
          const local=localTypes.get(expr);
          if (local) return local;
          if (values.has(expr)) return values.get(expr);
          const type=evaluate(expr,level);
          values.set(expr,type);
          return type;
        }
        function evaluate(expr,level) {
          if (expr.op) {
            return evaluateOperation(expr,x=>returned(x,level+1),name=>!visibleProjectType(name,file.meta) &&
              intel.libraryType(name,file.meta)?.cls.declaration.kind==='class');
          }
          if (expr.member) {
            const base=expr.object;
            let raw=returned(base,level+1);
            // A qualified SDK static property can provide the instance for
            // another call. Never reinterpret a field or local as a type.
            const isType=!raw && base?.site && !base.expression && !shadowed?.has(base.name) &&
              !visibleProjectType(base.name,file.meta);
            if (isType) raw=base.name;
            if (expr.member==='Length' && (raw==='string' || raw?.endsWith('[]'))) return 'int';
            const view=libraryView(raw);
            if (!view?.sdk || view.hidden.has(expr.member)) return null;
            const matches=view.members.filter(m=>m.name===expr.member);
            const member=matches[0];
            if (matches.length!==1 || !['field','property'].includes(member.kind) ||
                member.modifiers.some(mod=>mod==='static' || mod==='const')!==!!isType) return null;
            return member.builtin ? member.type : visibleType(member.type,member.path);
          }
          if (expr?.indexed) return elementType(returned(expr.indexed,level+1));
          if (expr?.call==null) return null;
          const m=lookup(expr.call,depth+1)?.callee;
          if (!m || m.modifiers.includes('async')) return null;
          if (m.builtin) {
            const type=typeRef(m.ret);
            if (type && type.name==='List' && (visibleProjectType('List',file.meta) ||
                !intel.libraryType('List',file.meta)?.builtin)) return null;
            return m.ret;
          }
          return visibleType(m.ret,m.path);
        }
        function visibleType(raw,path) {
          // A short member type can refer to a different class at the call site.
          const ref=typeRef(raw);
          if (ref && !['int','long','string','double','char','bool','byte','float'].includes(ref.name)) {
            const origin=intel.libraryType(ref.name,intel.sdkFile(path).meta);
            if (!origin || origin!==intel.libraryType(ref.name,file.meta)) return null;
          }
          return raw;
        }
        const receiver=raw || returned(site.target);
        const view=libraryView(receiver==='byte[]' && !stat && intel.libraryType('ByteArray',file.meta)?.builtin ? 'ByteArray' : receiver);
        if (!view?.sdk) return null;
        const types=args.map((t,i)=>t || returned(site.args[i]));
        if (!types.every(Boolean) && !methodGroups) return null;
        const group=site.isNew ? view.constructors : view.members.filter(m=>m.name===site.name &&
          m.kind==='method' && m.modifiers.includes('static')===stat);
        // Never use the single-arity fallback for the graph. Reject unknown
        // arguments, incompatible types and equally good overloads.
        const fits=[];
        if(site.typeArgs && !site.typeArgs.every(t=>knownArgument(t,file.meta,intel))) return null;
        for (const m of bindMethods(group,types,site.typeArgs)) {
          const match=m.sdk && argumentMatch(m.params,types,methodGroups,i=>intel.parameterDelegate(m,i));
          if (match) fits.push({callee:m,...match});
        }
        const exact=fits.filter(m=>m.exact);
        const best=exact.length ? exact : fits;
        if (best.length!==1) return null;
        const {callee,bindings}=best[0], source=intel.sdkFile(callee.path);
        if (!source) return null;
        const edge={site,caller:site.caller,callee,library:source.packageName || 'SDK',bindings};
        matches.set(index,edge);
        return edge;
      }
      function libraryView(receiver) {
        const ref=typeRef(receiver);
        if (!ref || visibleProjectType(ref.name,file.meta)) return null;
        if (!views.has(receiver)) {
          const candidate=intel.libraryMembers(receiver,file.meta);
          const ambiguous=candidate?.builtin && !ref.args.every(arg=>knownArgument(arg,file.meta,intel));
          views.set(receiver,ambiguous ? null : candidate);
        }
        return views.get(receiver);
      }
      for (const index of records.keys()) {
        const edge=lookup(index);
        if (!edge) continue;
        for (const binding of edge.bindings) {
          recordArgument(binding,edge.site,edge.callee,entry);
          const {site,handler}=binding, id=key(site.path)+'|'+site.line;
          if (!result.arguments.has(id)) result.arguments.set(id,[]);
          result.arguments.get(id).push({column:site.column,end:site.column+site.name.length,symbol:handler});
        }
        result.calls.push(edge);
        if (edge.callee.builtin) result.builtinCount++;
        const {callee:m,library}=edge;
        const id=libraryKey(m);
        if (!groups.has(id)) groups.set(id,{symbol:m,library,incoming:[]});
        const group=groups.get(id);
        group.incoming.push(edge);
        result.bySite.set(edge.site,m.parameters?.length ? {...group,symbol:m} : group);
      }
    }
    return result;
  }

  function externalIndex() {
    return graph.external ??= libraryCalls(graph);
  }
  function entryFor(symbol) {
    return (symbol?.kind==='method' && externalIndex().methods.get(symbol)) || graph.info.get(symbol);
  }
  function link() {
    let deferred=0,lambdaArgumentCount=0,dependsOnLibraries=false;
    const types = typeIndex(), info = new Map(), byFile = new Map(), tiesByLine = new Map();
    const owners = new Map();
    const membersByFile = new Map(), fieldNames = new Set(), pending=new Map();
    function register(symbol) {
      const data = {symbol, incoming:[], outgoing:[], bases:[], implementations:[], callbacks:[], callbackRefs:[]};
      info.set(symbol,data);
      return data;
    }
    for (const file of files.values()) {
      for (const type of file.types) owners.set(type,file);
      for (const symbol of file.symbols) {
        const data = register(symbol);
        if (symbol.kind !== 'method') { data.dependencies = []; data.dependents = []; data.typeSites = []; }
      }
    }
    for (const type of owners.keys()) {
      const parts=partialParts.get(type);
      if (parts) info.get(type).typeSites=info.get(parts[0]).typeSites;
    }
    const resolve = (name,file) => {
      const project=projectType(name,file.meta);
      if (!project || visibleProjectType(name,file.meta)) return project;
      // An unimported project type wins when it is the only declaration. If a
      // visible package supplies the same short name, the compiler gives the
      // package the call-site meaning and the project type stays out of this
      // graph.
      dependsOnLibraries=true;
      const library=global.ZanIntelliSense?.libraryType(name,file.meta);
      return library ? null : project;
    };
    const parentType = (name,owner) => resolve(name,owners.get(owner));
    // Associate a delegate signature with its declaring field, never with a
    // spelling alone. Equal-priority imports cannot select a callback target.
    for (const [type,file] of owners) for (const f of type.fieldDefs) {
      if (resolve(type.name,file)!==type && !partialParts.has(type)) continue;
      const signature=f.kind==='field' && !type.parameters.includes(f.type) && delegateFor(f.type,type.name,file);
      const data=register(f);
      if (signature) data.delegate=signature;
      else data.memberRefs=[];
      fieldNames.add(f.name);
      if (!membersByFile.has(file)) membersByFile.set(file,[]);
      membersByFile.get(file).push(data);
    }
    // Keep dependencies separate from call sites and references. Type edges point
    // to the first resolved source location for each distinct pair of types.
    const seenUses = new Map();
    function dependency(caller, callee, site) {
      if (!caller || !callee || caller === callee) return;
      if (!seenUses.has(caller)) seenUses.set(caller, new Map());
      const uses = seenUses.get(caller), previous = uses.get(callee);
      if (previous) {
        if (site.offset < previous.site.offset) previous.site = site;
        return;
      }
      const edge = {caller, callee, site};
      uses.set(callee, edge);
      info.get(caller).dependencies.push(edge);
      info.get(callee).dependents.push(edge);
    }
    for (const [type,file] of owners) {
      if (resolve(type.name,file) !== type) continue;
      info.get(type).bases = type.parents.map(p=>resolve(p,file)).filter(Boolean);
      if (!type.bases.length) continue;
      const linked = new Set();
      for (const { type: parent, bindings } of hierarchy(type,[],parentType).entries.slice(1)) {
        if (!type.abstract && !linked.has(parent)) info.get(parent).implementations.push(type);
        linked.add(parent);
        for (const part of partialParts.get(type) || [type]) for (const method of part.methods) {
          if (method.ctor || method.modifiers.includes('static') || method.modifiers.includes('private')) continue;
          if (parent.kind !== 'interface' && !method.modifiers.includes('override')) continue;
          for (const source of partialParts.get(parent) || [parent]) for (const base of source.methods) {
            if (base.name !== method.name || base.modifiers.includes('static') ||
                substitute(base.signature, bindings) !== method.signature || substitute(base.ret, bindings) !== method.ret ||
                info.get(method).bases.includes(base)) continue;
            info.get(method).bases.push(base);
            // Rename must also reach abstract overrides and derived interfaces.
            (info.get(base).overrides ??= []).push(method);
            if (method.concrete && type.kind !== 'interface') info.get(base).implementations.push(method);
          }
        }
      }
    }
    // Cache each constructed receiver independently. The signature is used
    // for overload selection, while edges always refer to the declaration.
    const views = new Map();
    let viewScope;
    function viewOf(raw,file) {
      if (!raw) return null;
      const ref = typeRef(raw), type = resolve(ref?.name,file);
      if (!type) return null;
      const cacheKey = duplicates.has(type.name) ? type.path + ':' + raw : raw;
      if (views.has(cacheKey)) return views.get(cacheKey);
      const {entries} = hierarchy(type,ref.args,parentType,
        (arg,base)=>scopedType(arg,owners.get(base).meta,file.meta,base));
      const fields = new Map(), methods = new Map(), constructors = [], hidden = new Map(), slots = new Map();
      function collect(entry,part) {
        const bind = member => specialize(scopedMember(member,part,owners.get(part).meta,file.meta),entry.bindings);
        for (const f of part.fieldDefs) {
          const previous=slots.get(f.name);
          if (previous?.depth===entry.depth) {
            previous.data=null;
            fields.delete(f.name);
          }
          if (previous) continue;
          const member=bind(f);
          slots.set(f.name,{depth:entry.depth,data:info.get(f),bindings:entry.bindings,owner:entry.type,member});
          fields.set(f.name,member.type);
        }
        for (const declaration of part.methods) {
          if (declaration.ctor && (entry.depth || declaration.modifiers.includes('static'))) continue;
          const member = bind(declaration);
          const candidate = {params:member.params, declaration, member, ownerType:entry.type};
          if (declaration.ctor) { constructors.push(candidate); continue; }
          const id = member.name + member.signature;
          if (hidden.get(id) < entry.depth) continue;
          hidden.set(id,entry.depth);
          if (!methods.has(member.name)) methods.set(member.name,[]);
          methods.get(member.name).push(candidate);
        }
      }
      for (const entry of entries.sort((a,b)=>a.depth-b.depth)) {
        const parts=partialParts.get(entry.type);
        if (parts) for (const part of parts) collect(entry,part);
        else collect(entry,entry.type);
      }
      const view = {type,fields,methods,constructors,slots,ancestors:new Set(entries.map(e=>e.type))};
      views.set(cacheKey,view);
      return view;
    }
    for (const [path, file] of files) {
      // Share constructed views only while the same short names can be used.
      const scope=[file.meta.target,file.meta.namespace,...file.meta.imports.map(u=>u.name),
        '',...(file.meta.typeParameters || [])].join('|');
      if (viewScope!==scope) views.clear();
      viewScope=scope;
      const resolved = new Map(), lines = new Map();
      const calls = new Map(file.calls.map(c => [c.index, c]));
      const unbound=new Map();
      const localTypes=new WeakMap();
      const unmatched=[];
      pending.set(file,{records:unbound,localTypes,resolved,unmatched});
      byFile.set(path, lines);
      function bind(point, symbol, resolvedSymbol) {
        if (!lines.has(point.line)) lines.set(point.line, []);
        lines.get(point.line).push({ column: point.column, end: point.column + point.name.length, symbol, resolvedSymbol });
      }
      function typeReceiver(target,owner) {
        return target?.site && !viewOf(owner?.name,file)?.slots.has(target.name) && resolve(target.name,file);
      }
      // Apply visibility and static rules at every step of a chain. If a
      // receiver is inaccessible, do not attribute any of its nested uses.
      function accessible(slot,owner,method,target) {
        if (!slot?.data) return false;
        const mods=slot.member.modifiers;
        const isStatic=mods.includes('static') || mods.includes('const');
        const staticContext=method.modifiers.includes('static');
        if (target ? !!typeReceiver(target,owner)!==isStatic : staticContext && !isStatic) return false;
        if (staticContext && ['this','base'].includes(canonKeyword(target?.name))) return false;
        if (mods.includes('private') && owner!==slot.owner) return false;
        return !mods.includes('protected') || viewOf(owner?.name,file)?.ancestors.has(slot.owner);
      }
      // Repeated var initializers can share subexpressions. Remember local
      // results for the deferred library pass, without caching SDK symbols.
      function expressionType(target,owner,method,depth=0) {
        if (!target || depth>32) return null;
        if (localTypes.has(target)) return localTypes.get(target);
        localTypes.set(target,null);
        const type=resolveExpression(target,owner,method,depth);
        localTypes.set(target,type);
        return type;
      }
      function resolveExpression(target, owner, method, depth) {
        if (target.lambda) return null;
        if (target.op) {
          return evaluateOperation(target,x=>expressionType(x,owner,method,depth+1),name=>{
            const type=resolve(name,file);
            return type?.kind==='class' && (!type.namespace || type.namespace===file.meta.namespace ||
              file.meta.imports.some(u=>u.name===type.namespace));
          });
        }
        if ('type' in target) return target.type;
        if ('call' in target) return resolveCall(calls.get(target.call), depth + 1)?.member.ret;
        if ('indexed' in target) return elementType(expressionType(target.indexed,owner,method,depth+1));
        if (target.member) {
          const raw=expressionType(target.object,owner,method,depth+1), ref=typeRef(raw);
          if (target.member==='Length' && (raw==='string' || raw?.endsWith('[]'))) return 'int';
          if (ref?.name==='Dictionary' && !types.has(ref.name) && ref.args.length===2 && ['Keys','Values'].includes(target.member)) {
            return `List<${ref.args[target.member==='Keys' ? 0 : 1]}>`;
          }
          const slot=viewOf(raw,file)?.slots.get(target.member);
          return accessible(slot,owner,method,target.object) ? slot.member.type : null;
        }
        if (canonKeyword(target.name) === 'this') return owner?.name;
        if (canonKeyword(target.name) === 'base') {
          const base = owner?.bases.find(b => resolve(b.name,file)?.kind === 'class');
          return base?.args.length ? base.name + '<' + base.args.join(',') + '>' : base?.name;
        }
        const slot=viewOf(owner?.name,file)?.slots.get(target.name);
        if (slot) return accessible(slot,owner,method) ? slot.member.type : null;
        return resolve(target.name,file)?.name;
      }
      function argumentGroups(call,args,owner) {
        let groups;
        for (let i=0;i<args.length;i++) {
          const arg=call.args[i];
          if (arg?.lambda) { (groups??=[])[i]=arg; continue; }
          if (args[i] || !arg || arg.expression || !(arg.site || arg.memberSite)) continue;
          const site=arg.memberSite || arg.site, target=arg.object;
          if (arg.memberSite && (!target || (!target.name && !target.type))) continue;
          const raw=target ? expressionType(target,owner,call.caller) : owner?.name;
          const v=viewOf(raw,file);
          if (!v || v.slots.has(site.name)) continue;
          const stat=call.caller.modifiers.includes('static');
          if (stat && ['this','base'].includes(canonKeyword(target?.name))) continue;
          const methods=v.methods.get(site.name)?.filter(({member:m,ownerType})=>
            (ownerType===owner || !m.modifiers.some(x=>x==='private' || x==='protected')) &&
            (target ? m.modifiers.includes('static')===!!typeReceiver(target,owner) : !stat || m.modifiers.includes('static')));
          if (methods?.length) (groups??=[])[i]={site:{...site,qualified:!!target},methods};
        }
        return groups;
      }
      const failures=new Map();
      function resolveCall(call, depth = 0) {
        if (!call || depth > 32) return null;
        if (resolved.has(call.index)) return resolved.get(call.index);
        const owner = resolve(call.caller.owner,file);
        const args = call.args.map(a => argumentType(expressionType(a, owner, call.caller, depth),file.meta,owner,call.caller));
        const raw = call.isNew ? call.constructed : expressionType(call.target,owner,call.caller,depth);
        const view = viewOf(raw,file);
        let candidates = call.isNew ? view?.constructors : view?.methods.get(call.name);
        const declared=candidates?.length || 0, ties=[];
        if (call.isNew && candidates && view.type!==owner) {
          candidates=candidates.filter(c=>!c.declaration.modifiers.some(m=>m==='private' || m==='protected'));
        }
        if (call.typeArgs && !call.typeArgs.every(t=>knownArgument(t,file.meta,global.ZanIntelliSense,0,true))) candidates=[];
        if (!call.isNew && candidates) {
          const visible=(candidates || []).filter(({member:m,ownerType})=>
            (ownerType===owner || (!m.modifiers.includes('private') && (!m.modifiers.includes('protected') || viewOf(owner?.name,file)?.ancestors.has(ownerType)))) &&
            (call.qualified ? m.modifiers.includes('static')===!!typeReceiver(call.target,owner) :
              !call.caller.modifiers.includes('static') || m.modifiers.includes('static')));
          candidates=bindMethods(visible,args,call.typeArgs);
        }
        const groups=candidates && argumentGroups(call,args,owner);
        let callee;
        if (groups) {
          const matches=[];
          for (const c of candidates) {
            const mods=c.member.modifiers;
            if (c.ownerType!==owner && (mods.includes('private') || mods.includes('protected'))) continue;
            if (!call.isNew && (call.qualified ? mods.includes('static')!==!!typeReceiver(call.target,owner) :
                call.caller.modifiers.includes('static') && !mods.includes('static'))) continue;
            const match=argumentMatch(c.params,args,groups,i=>delegateFor(c.params[i].type,c.member.owner,c.declaration.path),true);
            if (match) matches.push({...c,...match});
          }
          const exact=matches.filter(m=>m.exact), best=exact.length ? exact : matches;
          if (best.length===1) callee=best[0];
          else for (const candidate of best) ties.push(candidate);
        } else {
          callee=selectOverload(candidates || [],args,false,ties);
          // A unique signature can guide editing, but an unresolved argument
          // cannot establish a call edge or the type of a dependent receiver.
          if (callee && args.some(t=>!t)) callee=null;
        }
        if (!callee) {
          const reason=ties.length ? `重载歧义，${ties.length} 个候选` :
            !view ? '未确定目标类型或库声明' :
            !declared ? (call.isNew ? '未找到显式构造声明' : '未找到同名方法') :
            !candidates?.length ? '未匹配可访问的方法或泛型参数' :
            !candidates.some(c=>acceptsArity(c.params,args.length)) ? '实参数量不匹配' :
            args.some(t=>!t) ? '未确定实参类型' : '未匹配参数类型或访问条件';
          // An unresolved type argument can exclude every overload, leaving
          // no tie. Keep possible owners for rename only, never as call edges.
          let possible=ties.length ? ties : candidates;
          if (!view && call.target?.call!=null) {
            // var v = r.Pick(b); v.Save(); also depends on the failed Pick.
            const previous=failures.get(call.target.call)?.possible;
            if (previous?.length) {
              const returns=new Set(previous.map(c=>c.member.ret));
              possible=[...returns].flatMap(ret=>viewOf(ret,file)?.methods.get(call.name) || [])
                .filter(c=>!c.member.modifiers.includes('static'));
            }
          }
          // Even an unknown element type cannot make List<T> an int.
          possible=possible?.filter(c=>file.meta.target && compileTarget(c.declaration.path)===file.meta.target &&
            acceptsArity(c.params,args.length) && args.every((arg,i)=>!constructed(arg) ||
              c.params[i].type==='object' || !scalarTypes.has(c.params[i].type)));
          failures.set(call.index,{reason,ties,possible});
        }
        resolved.set(call.index, callee);
        return callee;
      }
      for (const symbol of file.symbols) bind(symbol, symbol);
      for (const data of membersByFile.get(file) || []) bind(data.symbol,data.symbol);
      const triggers=new Set(), lambdas=new Map();
      function record(data,use,handler,handlerSite) {
        const edge={field:data.symbol,method:use.method,site:use.site,kind:use.kind,handler,handlerSite};
        for (const s of new Set([edge.field,edge.method,handler])) if (s) info.get(s).callbacks.push(edge);
        if (handler) info.get(handler).callbackRefs.push({site:handlerSite,kind:use.kind,lambda:use.kind==='Lambda 内调用'});
        if (use.kind!=='Lambda 内调用') data.callbackRefs.push({site:use.site,kind:use.kind});
      }
      for (const use of file.fieldUses) {
        if (!fieldNames.has(use.site.name)) continue;
        const owner=resolve(use.method.owner,file);
        const view=viewOf(expressionType(use.target,owner,use.method),file);
        const slot=view?.slots.get(use.site.name), data=slot?.data;
        if (!accessible(slot,owner,use.method,use.implicit ? null : use.target)) continue;
        if (data.memberRefs) {
          // An invocation token is handled by the call/handler binder. A
          // normal field or property access never creates a method call.
          if (use.direct) continue;
          const edge={site:use.site,caller:use.method,callee:data.symbol};
          data.memberRefs.push(edge);
          (info.get(use.method).accesses ??= []).push(edge);
          bind(use.site,data.symbol,slot.member);
          const referencedType=typeReceiver(use.target,owner);
          if (referencedType) {
            const site=use.target.site;
            bind(site,referencedType);
            info.get(referencedType).typeSites.push({...site,owner:use.method.owner});
            dependency(owner,referencedType,site);
          }
          continue;
        }
        const signature=specialize(data.delegate,slot.bindings);
        if (use.call!==undefined) {
          const call=calls.get(use.call);
          if (!call || call.args.length!==signature.params.length) continue;
          if (call.args.some((arg,i)=>{
            const actual=arg?.type, expected=signature.params[i].type;
            if (actual===expected || !actual) return false;
            const primitive=['string','bool','int','double','char'];
            return primitive.includes(actual) && primitive.includes(expected) &&
              (['string','bool'].includes(actual) || ['string','bool'].includes(expected));
          })) continue;
          triggers.add(call);
        }
        bind(use.site,data.symbol);
        if (use.kind.endsWith(' Lambda')) lambdas.set(use,data);
        let handler;
        if (use.handlerSite) {
          const target=use.handlerTarget, name=use.handlerSite.name;
          const v=viewOf(expressionType(target,owner,use.method),file);
          const isType=typeReceiver(target,owner);
          const matches=v && !v.fields.has(name) && v.methods.get(name)?.filter(({member:m,ownerType})=>
            (!m.modifiers.includes('private') || ownerType===owner) &&
            (use.implicitHandler ? !use.method.modifiers.includes('static') || m.modifiers.includes('static') :
              m.modifiers.includes('static')===!!isType) && matchesDelegate(m,signature));
          if (matches?.length===1) {
            handler=matches[0].declaration;
            bind(use.handlerSite,handler,matches[0].member);
          }
        }
        record(data,use,handler,handler && use.handlerSite);
      }
      for (const use of file.typeUses) {
        const type = resolve(use.qualifiedName || use.name,file);
        if (!type) continue;
        bind(use,type);
        info.get(type).typeSites.push(use);
        dependency(resolve(use.owner,file),type,use);
      }
      for (const call of file.calls) {
        if (triggers.has(call)) {
          unmatched.push({site:call,kind:'delegate',reason:'委托运行时目标未确定'});
          continue;
        }
        const match = resolveCall(call), callee = match?.declaration;
        const type = call.isNew ? resolve(typeRef(call.constructed)?.name,file) : match?.ownerType;
        if (call.isNew && type) info.get(type).typeSites.push(call);
        dependency(resolve(call.caller.owner,file),type,call);
        if (!callee) {
          if (!call.lambdaField && (call.isNew || call.qualified)) {
            const owner=resolve(call.caller.owner,file), target=call.target;
            let raw=call.isNew ? call.constructed : expressionType(target,owner,call.caller);
            const stat=!!(!call.isNew && target?.site && !target.expression && !viewOf(owner?.name,file)?.slots.has(target.name));
            if (stat) raw=target.type || target.name;
            if (raw || target?.call!=null || target?.indexed || target?.op || target?.member) {
              const args=call.args.map(a=>expressionType(a,owner,call.caller));
              unbound.set(call.index,{site:call,raw,stat,args,shadowed:viewOf(owner?.name,file)?.slots,methodGroups:argumentGroups(call,args,owner)});
            }
          }
          // Only confirmed targets become edges. Keep the original call site
          // so the user can inspect what was excluded from the project map.
          const failure=failures.get(call.index);
          const record=unbound.get(call.index);
          if (record && !call.isNew && !failure?.ties.length && failure?.possible?.length>1 &&
              record.args.length===1 && record.args[0]?.includes('<') && file.meta.imports.length>1) {
            record.possible=failure.possible;
          }
          if (!call.isNew && !failure?.ties.length) for (const c of failure?.possible || []) {
            (info.get(c.declaration).unconfirmedCalls ??= []).push(call);
          }
          const item={site:call,kind:call.isNew?'constructor':call.qualified?'qualified':'direct',reason:failure?.reason || '未确定唯一声明'};
          unmatched.push(item);
          if (failure?.ties.length) {
            const lineKey=path+'|'+call.line;
            if (!tiesByLine.has(lineKey)) tiesByLine.set(lineKey,[]);
            item.candidates=[...new Set(failure.ties.map(c=>c.declaration))];
            tiesByLine.get(lineKey).push(item);
          }
          for (const symbol of item.candidates || []) {
            const data=info.get(symbol);
            if (data) (data.ambiguous ??= []).push(item);
          }
          if (call.isNew && type) bind(call,type);
          continue;
        }
        // A static receiver is itself a reference, distinct from its method name.
        const receiver = call.target?.site;
        if (receiver && callee.modifiers.includes('static') && !viewOf(call.caller.owner,file)?.slots.has(receiver.name)) {
          const target = resolve(receiver.name,file);
          if (target) {
            bind(receiver,target);
            info.get(target).typeSites.push({...receiver,owner:call.caller.owner});
          }
        }
        bind(call, callee, match.member);
        for (const binding of match.bindings || []) {
          bind(binding.site,binding.handler);
          recordArgument(binding,call,callee,s=>info.get(s));
        }
        const slot=lambdas.get(call.lambdaField);
        if (slot) {
          record(slot,{...call.lambdaField,kind:'Lambda 内调用',site:call},callee,call);
          deferred++;
          continue;
        }
        if (call.lambdaArgument) {
          // Even when the receiving API isn't loaded, the lexical boundary is
          // unambiguous. Preserve F12 and reference counts without a direct edge.
          lambdaArgumentCount++;
          const lambda=call.lambdaArgument, method=call.caller;
          const kind=`委托实参 · ${lambda.name} · 第 ${lambda.ordinal} 个参数 · Lambda 内调用`;
          const fact={site:call,method,handler:callee,kind,lambda};
          for (const symbol of new Set([method,callee])) info.get(symbol).callbacks.push(fact);
          info.get(callee).callbackRefs.push({site:call,kind,lambda:true});
          deferred++;
          continue;
        }
        const edge = { site: call, caller: call.caller, callee };
        info.get(call.caller).outgoing.push(edge);
        info.get(callee).incoming.push(edge);
      }
    }
    return { info, byFile, membersByFile, pending, tiesByLine, deferred, lambdaArgumentCount, dependsOnLibraries };
  }
  function changed() {
    revision++;
    browserIndex = graph = declarations = importsByType = duplicates = resolvedNames = partialParts = qualifiedParts = partialTargets = null;
    listeners.forEach(fn => fn());
  }
  function scopeAt(file, position) {
    const before = p => p && (p.line < position.lineNumber || p.line === position.lineNumber && p.column <= position.column);
    const contains = range => before(range.start) && !before(range.end);
    const body = file.bodies.find(contains);
    if (!body) return null;
    const owner = file.types.find(t => t.methods.includes(body.method));
    const variables = new Map(), bindings = new Map(), initializing = new Map();
    for (const item of body.variables) if (contains(item)) {
      const stop=item.initializerEnd;
      if (before(item.initializerStart) && (!before(stop) || (stop.line===position.lineNumber && stop.column===position.column))) {
        initializing.set(item.name,item);
        // Code actions read the declared assignment type from variables.
        // Value lookup uses bindings, which still contains the outer name.
        if (!item.inferred) variables.set(item.name,item.type);
        continue;
      }
      variables.set(item.name,item.type);
      const type=argumentType(item.type,file.meta,owner,body.method);
      bindings.set(item.name,type===item.type ? item : {...item,type});
    }
    return {owner,variables,bindings,initializing,method:body.method,
      inLambda:body.lambdas.some(contains), inInitializer:body.initializers.some(contains)};
  }
  // Build the lookup only for documents in which a user requests navigation.
  function localAt(file,position) {
    if (!file.localSites) {
      const sites = file.localSites = new Map();
      for (const body of file.bodies) for (const binding of body.variables) {
        const hit = {binding,method:body.method};
        const add = point=>{
          if (!sites.has(point.line)) sites.set(point.line,new Map());
          sites.get(point.line).set(point.column,hit);
        };
        add(binding.declaration);
        binding.uses.forEach(add);
      }
    }
    return file.localSites.get(position.lineNumber)?.get(position.column);
  }
  function outline(path) {
    const file = files.get(key(path));
    if (!file) return null;
    if (!file.outline) file.outline = {
      namespace:file.meta.namespace,
      types:file.types.map(type => ({ type, members:[...type.fieldDefs,...type.methods].sort((a,b)=>a.offset-b.offset) }))
    };
    return file.outline;
  }

  // The class view only needs declarations. Never link the call graph on a filter keystroke.
  let browserIndex = null;
  function memberLabel(m) {
    return m.kind === 'method' ? `${m.name}${genericSuffix(m.parameters)}(${m.params.map(p=>p.label).join(', ')})${m.ctor ? '' : ' → ' + m.ret}`
      : `${m.name} · ${m.type}  ${m.kind === 'property' ? '属性' : '字段'}`;
  }
  function browseTypes(query = '') {
    if (!browserIndex) {
      browserIndex = [];
      for (const path of files.keys()) {
        const file = outline(path), seen = new Map();
        for (const {type, members} of file.types) {
          const n = seen.get(type.name) || 0;
          seen.set(type.name, n + 1);
          const id = `${path}:${type.name}:${n}`;
          const label = type.name + (type.parameters.length ? `<${type.parameters.join(', ')}>` : '');
          const qualified = file.namespace ? file.namespace + '.' + type.name : type.name;
          const typePy = global.ZanPinyin?.initialsList(type.name).join(' ') || '';
          const search = `${qualified} ${label} ${type.path} ${typePy}`.toLowerCase();
          browserIndex.push({id, type, label, search, members:members.map(symbol => {
            const label = symbol.kind === 'method' ? memberLabel(symbol) : `${symbol.name} · ${symbol.type}`;
            const memberPy = global.ZanPinyin?.initialsList(symbol.name).join(' ') || '';
            return {symbol, label, search:`${qualified}.${label} ${memberPy}`.toLowerCase()};
          })});
        }
      }
      browserIndex.sort((a,b)=>a.type.namespace.localeCompare(b.type.namespace) || a.label.localeCompare(b.label) ||
        a.type.path.localeCompare(b.type.path) || a.type.offset-b.type.offset);
    }
    const q = query.trim().toLowerCase();
    if (!q) return browserIndex;
    const results = [];
    for (const entry of browserIndex) {
      if (entry.search.includes(q)) results.push(entry);
      else {
        const members = entry.members.filter(m => m.search.includes(q));
        if (members.length) results.push({...entry,members});
      }
    }
    return results;
  }

  function importPlan(parsed, offset, name, builtins = {}) {
    typeIndex();
    const candidates = importsByType.has(name) ? importsByType.get(name) :
      Object.hasOwn(builtins, name) ? new Set([builtins[name]]) : null;
    if (!candidates?.size) return null;
    const {meta,tokens} = parsed;
    const {text,positions} = tokens;
    if (!meta.safe || parsed.types.some(t => t.name === name) || candidates.has(meta.namespace) ||
        meta.imports.some(entry=>candidates.has(entry.name))) return null;
    let i = 0, hi = positions.length;
    while (i < hi) {
      const mid = (i + hi) >>> 1;
      if (positions[mid].offset < offset) i = mid + 1;
      else hi = mid;
    }
    if (positions[i]?.offset !== offset || text[i] !== name || ['.','?.','namespace','using'].includes(canonKeyword(text[i-1]))) return null;
    const owner = parsed.types.find(t => t.begin <= offset && t.end >= offset);
    if (owner?.parameters.includes(name) || owner?.fields.has(name) || owner?.methods.some(m=>m.name === name)) return null;
    const scope = scopeAt(parsed,{lineNumber:positions[i].line,column:positions[i].column});
    if (scope?.variables.has(name)) return null;
    if (!parsed.typeUses.some(u => u.offset === offset) && canonKeyword(text[i-1]) !== 'new' && text[i+1] !== '.' &&
        text[i-1] !== '[' && text[i+1] !== '<' && !identifier(text[i+1])) return null;
    return {line:meta.insert+1, namespaces:[...candidates].sort()};
  }

  global.ZanRelations = {
    CN_PRIMITIVE_TO_EN, CN_TO_EN_KW, canonKeyword, canonType, detectChineseStyle,
    outline, browseTypes, memberLabel, importPlan, delegateFor, matchesDelegate, simpleDelegate, typeRef, elementType, anglePair, specialize, scopedType, scopedMember,
    // Completion must also work for edits that have not reached the workspace index yet.
    parseDeclarations: (path, source, tokens) => parse(path, source, true, tokens),
    analyze(source, path) {
      const cached = path && files.get(key(path));
      if (cached?.source === source) return { ...cached, tokens: tokenize(path, source) };
      const file=parse('',source);
      file.meta.target=compileTarget(path);
      return file;
    },
    scopeAt, localAt, tokenize, literalType, genericSuffix, bindMethods, conversion, selectOverload, hierarchy, substitute, valueExpression, operatorType, groupedValue,
    // A read group does not prove a unique insertion or rename target.
    classParts, inPartialTarget, generationType,
    uniqueType(name) { return typeIndex().get(name); },
    get revision() { return revision; },
    revisionOf(path) { return files.get(key(path))?.revision; },
    sourceOf(path) { return files.get(key(path))?.source; },
    documents() { return Array.from(files.values(),f=>({path:f.path,source:f.source})); },
    // Bind to the same snapshot as CodeLens and F12. Never color a new buffer
    // with positions from an older version, including while indexing a rename.
    facts(path,source) {
      const file=files.get(key(path));
      if (!file || file.source!==source) return null;
      graph ??= link();
      const pending=graph.pending.get(file), lines=graph.byFile.get(key(path));
      const snapshot=revision;
      return {file,lines,uncertainResult(index) {
        if (snapshot===revision) return uncertainResult(pending.records.get(index),file.meta);
      },methodFor(call) {
        const matched=pending.resolved.get(call.index)?.member;
        if (matched) return matched;
        if (!pending.records.has(call.index)) return null;
        return externalIndex().bySite.get(call)?.symbol;
      }};
    },
    callAt(path, line, column, source) {
      const file = files.get(key(path));
      if (!file || (source !== undefined && source !== file.source)) return null;
      const call = file.calls.find(c => !c.isNew && c.line === line && c.column <= column && column <= c.column + c.name.length);
      return call && { file, call };
    },
    declarationAt(path, line, column, source) {
      const file = files.get(key(path));
      if (source !== undefined && source !== file?.source) return null;
      return file?.types.find(t => t.close && t.start.line <= line && line <= t.open.line &&
        (line !== t.start.line || column >= t.start.column) &&
        (line !== t.open.line || column <= t.open.column + 1));
    },
    fieldOwnerInRange(path, source, range) {
      const file = files.get(key(path));
      if (!file || source !== file.source) return null;
      return file.types.find(t => t.close && t.open.offset < range.start && range.end <= t.close.offset);
    },
    fieldOwnerAt(path, line, column, source) {
      const file = files.get(key(path));
      if (!file || (source !== undefined && source !== file.source)) return null;
      return file.types.find(t => t.close && t.fieldDefs.some(f => f.kind === 'field' && f.line === line &&
        column >= f.column && column <= f.column + f.name.length));
    },
    update(path, source) {
      const cached = files.get(key(path));
      if (cached?.source === source) return cached;
      const file = parse(path, source);
      file.path=path;
      file.meta.target=compileTarget(path);
      file.revision = {}; // A detached identity token, without retaining the parsed file.
      files.set(key(path), file);
      changed();
      return file;
    },
    remove(path) { if (files.delete(key(path))) changed(); },
    clear() { files.clear(); changed(); },
    librariesChanged() {
      revision++;
      // A newly imported package can change a project overload when an
      // unimported project name was the only available short name before.
      if (graph?.dependsOnLibraries) graph=null;
      else if (graph) graph.external=null;
      listeners.forEach(fn=>fn('libraries'));
    },
    onChange(fn) { listeners.add(fn); return { dispose: () => listeners.delete(fn) }; },
    ambiguityAt(point) {
      if (!point) return null;
      graph ??= link();
      return graph.tiesByLine.get(key(point.path)+'|'+point.line)?.find(({site})=>
        site.column<=point.column && point.column<=site.column+site.name.length) || null;
    },
    renameGroup(symbol) {
      graph ??= link();
      if (!graph.info.has(symbol)) return [];
      if (symbol.ctor) symbol=files.get(key(symbol.path)).types.find(t=>t.methods.includes(symbol));
      if (!symbol) return [];
      const group=new Set([symbol]);
      for (const method of symbol.methods || []) if (method.ctor) group.add(method);
      for (const member of group) {
        if (member.kind!=='method' || member.ctor) continue;
        const data=graph.info.get(member);
        for (const base of data.bases) group.add(base);
        for (const override of data.overrides || []) group.add(override);
      }
      // A perfectly ordinary interface/override can lead to a split owner.
      // Validate the entire closure; dropping just that member would let an
      // incomplete rename pass the workspace coverage check.
      for (const member of group) {
        const owner=member.owner ? files.get(key(member.path))?.types.find(t=>
          t.name===member.owner && (t.methods.includes(member) || t.fieldDefs.includes(member))) : member;
        if (!owner || partialParts.has(owner) ||
            duplicates.get(owner.name)?.some(t=>t!==owner && t.namespace===owner.namespace)) return [];
      }
      return [...group].map(entryFor);
    },
    at(point) {
      if (!point) return null;
      graph ??= link();
      const line = graph.byFile.get(key(point.path))?.get(point.line);
      const contains=item=>item.column <= point.column && point.column <= item.end;
      const hit=line?.find(contains) || externalIndex().arguments.get(key(point.path)+'|'+point.line)?.find(contains);
      const result=entryFor(hit?.symbol);
      if (result && hit.resolvedSymbol && hit.resolvedSymbol !== hit.symbol) {
        return {...result,resolvedSymbol:hit.resolvedSymbol};
      }
      return result || null;
    },
    // Breadth-first traversal keeps one shortest example per declaration.
    // Parent pointers avoid copying long chains for every upstream caller.
    impact(symbol) {
      graph ??= link();
      if (!graph.info.has(symbol)) return [];
      const seen = new Set([symbol]), results = [];
      const queue = [{symbol, depth:0, via:null}];
      for (const next of queue) {
        const data = graph.info.get(next.symbol);
        for (const edge of data.dependents || data.memberRefs || data.incoming) {
          if (seen.has(edge.caller)) continue;
          seen.add(edge.caller);
          const item = {symbol:edge.caller, site:edge.site, depth:next.depth+1, via:next};
          results.push(item);
          queue.push(item);
        }
      }
      return results;
    },
    localAtPoint(point) {
      const file=point && files.get(key(point.path));
      return file && localAt(file,{lineNumber:point.line,column:point.column});
    },
    methodAt(point) {
      const file=point && files.get(key(point.path));
      return file && scopeAt(file,{lineNumber:point.line,column:point.column})?.method;
    },
    knownArgument, libraryKey,
    libraryAt(point) {
      const file=point && files.get(key(point.path));
      const call=file?.calls.find(c=>c.line===point.line && c.column<=point.column && point.column<=c.column+c.name.length);
      if (!call) return null;
      graph ??= link();
      if (!graph.pending.get(file)?.records.has(call.index)) return null;
      externalIndex();
      return graph.external.bySite.get(call) || null;
    },
    // Share the exact declaration identities and call sites used by F12 and CodeLens.
    projectCalls() {
      graph ??= link();
      const methods=[], paths=[];
      let candidates=0;
      for (const file of files.values()) {
        paths.push(file.path);
        candidates+=file.calls.length;
        for (const symbol of file.symbols) if (symbol.kind==='method') methods.push(graph.info.get(symbol));
      }
      const allMembers=[...graph.membersByFile.values()].flat();
      const slots=allMembers.filter(d=>d.delegate), members=allMembers.filter(d=>d.memberRefs);
      // Calls inside bound lambdas belong to the callback record, not the
      // method which stored the delegate. A trigger still has no known callee.
      const deferred=graph.deferred;
      externalIndex();
      const external=graph.external.calls;
      const unmatched=[];
      for (const {unmatched:sites} of graph.pending.values()) {
        for (const item of sites) if (!graph.external.bySite.has(item.site)) unmatched.push(item);
      }
      return {methods,paths,slots,members,external,unmatched,libraryCallbacks:graph.external.methods,lambdaArgumentCount:graph.lambdaArgumentCount,builtinCount:graph.external.builtinCount,candidates:candidates-deferred};
    },
    list(path) {
      graph ??= link();
      const file=files.get(key(path));
      return (file?.symbols || []).map(entryFor).concat(graph.membersByFile.get(file) || []);
    }
  };
})(window);
