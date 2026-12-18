// Local Zan call sites and inheritance. Cache token-derived scope and call information per file.
// Locations are one-based UTF-16 positions, as in Monaco.
(function (global) {
  const files = new Map(), listeners = new Set();
  const key = path => path.replace(/\\/g, '/').toLowerCase();
  const identifier = s => !!s && /^[a-zA-Z_]\w*$/.test(s);
  const keywords = new Set('return throw new if else for foreach while do switch catch using lock typeof sizeof nameof await is as in'.split(' '));
  let graph = null, declarations = null, importsByType = null, revision = 0;

  // Argument and parameter splitting uses the same lexical rules as the call index.
  function tokenize(path, source, script=false) {
    const excluded = [], text = [], positions = [], pair = [], starts = { '(': [], '{': [], '[': [] };
    const ends = { ')': '(', '}': '{', ']': '[' };
    const pattern = script ? /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|`(?:\\.|[^`\\])*`?|@"(?:""|[^"])*(?:"|$)|"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|[a-zA-Z_]\w*|0[xX][a-fA-F0-9]+|\d+(?:\.\d+)?|=>|\?\.|\S/g :
      /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|@"(?:""|[^"])*(?:"|$)|"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|[a-zA-Z_]\w*|0[xX][a-fA-F0-9]+|\d+(?:\.\d+)?|=>|\?\.|\S/g;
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
        else if (text[i] === '<' && (generic || depth || text[i - 2] === 'new' || expressionAngles(text,i)>i)) depth++;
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
  function typeRef(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 4096) return null;
    const value = raw.replace(/\s+/g, '').replace(/\?$/, '');
    const left = value.indexOf('<');
    if (left < 0) return identifier(value) ? {name:value, args:[]} : null;
    const name = value.slice(0,left);
    if (!identifier(name) || !value.endsWith('>')) return null;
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
    const value = raw.replace(/\?$/, '');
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
    if (value === 'true' || value === 'false') return 'bool';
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
      if (op==='<' && (text[i-2]==='new' || expressionAngles(text,i)>i)) {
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
        if (next+1===end && text[next]==='null') return combine('nullTest',parse(start,split));
        if (start+1===split && text[start]==='null') return combine('nullTest',parse(next,end));
      }
      return combine(operator,parse(start,split),parse(next,end));
    }
    if (['+','-','!'].includes(text[start])) return combine(text[start],parse(start+1,end));
    // Verify that the entire range is one receiver chain. In particular, do
    // not infer the type of a comparison from its final call or indexer.
    let i=start;
    if (text[i]==='new') i++;
    if (text[i]==='(') i=pair[i]+1;
    else {
      if (!identifier(text[i]) && !literalType(text[i])) return null;
      i++;
      if (text[start]==='new' && text[i]==='<') i=anglePair(text,i)+1;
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
    return !identifier(before) || ['return','throw','in'].includes(before);
  }

  // A closed call may omit only a contiguous suffix of parameters with defaults.
  // Signature help also visits prefixes where required arguments are still being typed.
  function acceptsArity(params,count,partial=false) {
    if (count>params.length) return false;
    if (!partial) for (let i=count;i<params.length;i++) if (!params[i].optional) return false;
    return true;
  }

  // Match a method's type parameters afresh at each call site. The editor and
  // reference graph share this code, but graph candidates keep their original declaration.
  function bindMethods(methods,args,explicit,partial=false) {
    if (!explicit && !methods.some(m=>(m.member || m).parameters?.length)) return methods;
    if (!partial && args.some(t=>!t)) return [];
    const result=[];
    for (const candidate of methods) {
      const m=candidate.member || candidate, names=m.parameters;
      if (!names?.length) {
        if (!explicit && args.every((t,i)=>conversion(t,m.params[i]?.type)>=0)) result.push(candidate);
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

  // Rank the conversions we can prove locally. A known bad argument must
  // never select a method simply because it is the only one with this arity.
  function conversion(actual, expected) {
    if (!actual || actual===expected) return 0;
    if (typeof actual!=='string' || !expected) return -1;
    if (actual==='int' && ['long','nint','uint','double','float'].includes(expected)) return 1;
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
      const ranks=args.map((type,i)=>conversion(type,m.params[i].type));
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
    for (const m of text.matchAll(/<param\s+name=["'](\w+)["']\s*>([\s\S]*?)<\/param>/gi)) params[m[1]] = clean(m[2]);
    const returns = clean(text.match(/<returns>([\s\S]*?)<\/returns>/i)?.[1]);
    const summary = clean(text.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] ?? text.split(/<(?:param\s|returns>|example>)/i)[0]);
    const example = clean(text.match(/<example>([\s\S]*?)<\/example>/i)?.[1]);
    return example ? {summary,params,returns,example} : {summary,params,returns};
  }

  // File-scoped namespaces only. Do not insert directives into conditional
  // blocks, alias lists or ambiguous headers.
  function header(tokens, lines) {
    const {text, positions} = tokens;
    const imports = [];
    let i = 0, namespace = '', safe = true;
    while (text[i] === 'using' || text[i] === 'namespace') {
      const start = i++, kind = text[start];
      if (!identifier(text[i])) { safe = false; break; }
      let name = text[i++];
      while (text[i] === '.' && identifier(text[i+1])) { name += '.' + text[i+1]; i += 2; }
      if (text[i] !== ';') { safe = false; break; }
      const line = positions[i].line;
      if (kind === 'namespace') {
        if (namespace) safe = false;
        namespace = name;
      } else {
        if (namespace || positions[start].line !== line || !/^\s*using\b/.test(lines[line-1]) ||
            !/^\s*(?:\/\/.*)?$/.test(lines[line-1].slice(positions[i].column))) safe = false;
        imports.push({name,line});
      }
      i++;
    }
    if (text[i] === '#' || text.indexOf('namespace',i) !== -1) safe = false;
    let insert = imports.at(-1)?.line || 0;
    if (!insert) {
      // Preserve the file header and leave documentation attached to its type.
      const first = (positions[0]?.line || 1) - 1;
      insert = first;
      while (insert > 0 && /^\s*\/\/\//.test(lines[insert-1])) insert--;
      if (positions[0] && !/^\s*$/.test(lines[first].slice(0,positions[0].column-1))) safe = false;
    }
    return {imports,namespace,insert,safe};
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
    // Keep the declaring type on each occurrence, including generic arguments.
    let enclosing, methodParams;
    function useType(first, end = first + 1) {
      for (let n = first; n < end; n++) {
        if (!identifier(text[n]) || enclosing.parameters.includes(text[n]) || methodParams?.includes(text[n]) || text[n+1] === '.') continue;
        typeUses.push({...place(n), owner:enclosing.name});
      }
    }
    // Recognize the identifier following a simple type, List<T>, T[] or T?.
    function variableIndex(i) {
      let j = i + 1;
      if (text[j] === '<') {
        const last = anglePair(text,j);
        if (last < 0) return -1;
        j = last + 1;
      }
      if (text[j] === '?') j++;
      if (text[j] === '[' && text[j + 1] === ']') j += 2;
      const caught = text[i-2] === 'catch' && text[i-1] === '(' && text[j+1] === ')';
      return identifier(text[j]) && (caught || ['=', ';', 'in'].includes(text[j + 1])) ? j : -1;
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
        const prev=text[first-1];
        const compound = doubled(index+1) || doubled(first-2) || prev === 'ref' ||
          (['?','<','>'].includes(next) && text[index+2] === next && text[index+3] === '=') ||
          (['+','-','*','/','%','&','|','^'].includes(next) && text[index+2] === '=');
        const write = prev === 'out' || (next === '=' && text[index+2] !== '=');
        return compound ? 'readWrite' : write ? 'write' : 'read';
      }
      function use(index,binding) {
        const prev=text[index-1], next=text[index+1];
        if (dot(index-1) || prev === 'new' || next === ':' && ['(',','].includes(prev)) return;
        binding.uses.push({...place(index),access:accessAt(index)});
      }
      function initializerType(open) {
        const last=text[open-1]===')' && pair[open-1]!=null ? pair[open-1]-1 : open-1;
        const head=text[last]==='>' ? anglePair(text,last)-1 : last;
        return identifier(text[head]) && text[head-1]==='new' ? text.slice(head,last+1).join('') : null;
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
          const callee = text[last] === '>' ? anglePair(text,last) - 1 : last;
          if (text[callee - 1] === 'new') return { type: text.slice(callee,last+1).join('') };
          return { call: callee };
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
        if (b===a+2 && ['out','ref','in'].includes(text[a]) && locals.has(text[a+1])) {
          const type=locals.get(text[a+1]).type;
          return typeof type==='string' ? {type:text[a]+' '+type} : null;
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
            for (let j=first+1;j<b-1;j++) if (text[j]==='return') {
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
          if (text[a] === 'null' && text[a+1]===';' && op === '=') use.kind = '清空';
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
        if (['for','foreach','catch','using'].includes(word) && text[i+1] === '(' && pair[i+1]) {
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
        if (!identifier(word) || keywords.has(word)) continue;
        // Type positions cannot read a same-named field or local.
        if (['as','is'].includes(text[i-1]) || (text[i-1]==='(' && ['typeof','sizeof'].includes(text[i-2]))) {
          const last=text[i+1]==='<' ? anglePair(text,i+1) : -1;
          useType(i,Math.max(i,last)+1);
          if (last>i) i=last;
          continue;
        }
        if (text[i+1]==='<' && text[i-1]!=='new') {
          const last=anglePair(text,i+1);
          if (last>i && dot(last+1)) {
            useType(i+2,last);
            i=last;
            continue;
          }
        }
        const variable = variableIndex(i);
        if (variable >= 0) {
          let type = text.slice(i, variable).join('');
          const stop=text[variable+1]!=='=' ? undefined :
            text[i-2]==='using' && text[i-1]==='(' && pair[i-1] ? pair[i-1] : statementEnd(variable+2);
          if (word === 'var' && text[variable+1] === 'in') {
            const collection = text[variable+2];
            type = text[variable+3] === ')' ? elementType(locals.get(collection)?.type || enclosing.fields.get(collection)) : null;
          } else if (word === 'var') {
            const first = variable + 2, rhs = text[first] || '';
            type = stop===first+1 ? literalType(rhs) : null;
            if (!type && rhs==='new') {
              const nameEnd=text[first+2]==='<' ? anglePair(text,first+2) : first+1;
              const next=nameEnd+1;
              if (nameEnd>first && text[next]==='[' && pair[next] && (pair[next]===stop-1 || text[pair[next]+1]==='{')) {
                type=text.slice(first+1,next).join('')+'[]';
              } else if (nameEnd>first && text[next]==='(' && text[pair[next]+1]==='{') {
                type=text.slice(first+1,next).join('');
              }
            }
            if (!type && text[stop]===';') {
              const value=argument(first,stop);
              if (value?.type) type=value.type;
              else if (value) type={...value,expression:source.slice(positions[first].offset,positions[stop].offset)};
            }
          }
          declare(variable,type,'local',variable,stop);
          if (word==='var' && variables.at(-1)?.declaration.offset===positions[variable].offset) variables.at(-1).inferred=true;
          useType(i, variable);
          i = variable;
          continue;
        }
        const initializer=scopes.at(-1)?.initializer;
        if (initializer && ['{',','].includes(text[i-1]) && text[i+1]==='=' && text[i+2]!=='=') {
          fieldUse(i,method,initializer);
          continue;
        }
        if (locals.has(word) && !dot(i-1) && text[i-1] !== 'new') {
          use(i,locals.get(word));
          // An invoked delegate/local hides a method with the same name.
          continue;
        }
        const isNew = text[i - 1] === 'new';
        if (!isNew && !['this','base','true','false','null'].includes(word)) fieldUse(i,method);
        const open = text[i+1] === '<' ? anglePair(text,i+1) + 1 : i + 1;
        if (open <= i || text[open] !== '(' || !pair[open] || pair[open] > end) {
          if (isNew) {
            useType(i,Math.max(i+1,open));
            if (open>i+1) i=open-1;
          }
          continue;
        }
        const target = dot(i - 1) ? receiver(i - 2) : { name: 'this' };
        if (open > i+1) {
          useType(i+2,open-1);
        }
        const partsOfCall=parts(open+1,pair[open],false);
        const args=partsOfCall.map(([a,b],n)=>callArgument(a,b,i,n+1));
        const argumentSites=partsOfCall.map(([a,b])=>a<b ? place(a) : null);
        const enclosingLambda=scopes.findLast(s=>'lambdaField' in s);
        calls.push({ ...place(i), endOffset:positions[pair[open]].offset+1, index: i, argumentSites, caller: method, lambdaField:enclosingLambda?.lambdaField,
          typeArgs:!isNew && open>i+1 ? typeRef(text.slice(i,open).join(''))?.args || [] : null,
          lambdaArgument:enclosingLambda?.lambdaArgument, target, args, isNew, constructed:isNew ? text.slice(i,open).join('') : null, qualified: dot(i - 1) });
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
      while (ret >= start + 2 && text[ret - 1] === '.' && identifier(text[ret - 2])) ret -= 2;
      return ret;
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
        const dir=['ref','out','in','params'].includes(text[a]) ? text[a++]+' ' : '';
        return {type:dir+text.slice(a,b-1).join(''),name:text[b-1],label:dir+text.slice(a,b-1).join('')+' '+text[b-1]};
      });
      delegates.push({...place(name),owner,namespace:meta.namespace,public:text[i-1]==='public' || (text[i-1]==='async' && text[i-2]==='public'),async:text[i-1]==='async',parameters,params,ret:text.slice(i+1,name).join('')});
      return close+1;
    }
    function readMembers(type, first, end) {
      let start = first;
      for (let i = first; i < end; i++) {
        if (text[i] === '[' && pair[i]) { i = pair[i]; continue; }
        if (text[i] === ';') { start = i + 1; continue; }
        if (text[i] === '{') { i = pair[i] ?? end; start = i + 1; continue; }
        if (!identifier(text[i])) continue;
        if (text[i]==='delegate') { i=readDelegate(i,type.name); start=i+1; continue; }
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
          if (at < start || !identifier(text[at]) || ['class', 'struct', 'interface', 'enum'].includes(text[at])) continue;
          const fieldType = text.slice(at, i).join('');
          type.fields.set(text[i], fieldType);
          type.fieldDefs.push({ ...place(i), kind: next === '{' ? 'property' : 'field', owner: type.name,
            type: fieldType, modifiers: text.slice(start, at), initialized: next === '=' });
          useType(at, i);
          const first = start;
          if (next === '=') {
            while (i + 1 < end && text[i + 1] !== ';') { i++; if (pair[i] > i) i = pair[i]; }
          }
          describe(type.fieldDefs.at(-1), first, next === '{' ? pair[i+1] : i+1);
          continue;
        }
        if (text[open] !== '(' || !pair[open] || text[i - 1] === '.' || text[i - 1] === 'new') continue;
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
          const direction = ['ref', 'in', 'out', 'params'].includes(text[a]) ? text[a] : '';
          useType(a + (direction ? 1 : 0), b - 1);
          const paramType = text.slice(a + (direction ? 1 : 0), b - 1).join('');
          const param={ type: direction ? direction + ' ' + paramType : paramType, name: text[b - 1], label };
          if (!direction && b>a+1 && identifier(param.name) && b+1<end) {
            const value=tokens.render(b+1,end);
            // Do not turn an unfinished default (e.g. `= -` or a broken string)
            // into a new call edge while the developer is editing a declaration.
            if (/^(?:-?\d+(?:\.\d+)?|0[xX][\da-fA-F]+|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])')$/.test(value)) {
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
          ctor, ret: ctor ? type.name : text.slice(ret, i).join(''), concrete: text[body] !== ';', modifiers: text.slice(start, ret) };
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
      if (text[i] === 'delegate') { i=readDelegate(i); continue; }
      if (path && !declarationsOnly && text[i]==='enum' && identifier(text[i+1]) && ['{',':'].includes(text[i+2])) {
        searchOnly.push({...place(i+1),kind:'enum'});
      }
      if (!['class', 'interface', 'struct'].includes(text[i]) || !identifier(text[i + 1])) continue;
      const type = { ...place(i + 1), kind: text[i], fields: new Map(), fieldDefs: [], methods: [], genericMethods: new Set(), parents: [] };
      let body = i + 2;
      while (body < text.length && text[body] !== '{' && text[body] !== ';') body++;
      if (text[body] !== '{') continue;
      let first = i;
      while (['public', 'internal', 'protected', 'private', 'abstract', 'sealed', 'partial', 'static'].includes(text[first - 1])) first--;
      type.modifiers = text.slice(first, i);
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
        const args = text[p + 1] === '<' && text[end - 1] === '>' ?
          parts(p + 2, end - 1, true).map(([a, b]) => text.slice(a, b).join('')) : [];
        type.bases.push({ name: text[p], args, simple: end === p + 1 || args.length > 0 });
        type.parents.push(text[p]);
        useType(p, end);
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
  function typeIndex() {
    if (!declarations) {
      declarations = new Map();
      delegateIndex = new Map();
      for (const file of files.values()) for (const d of file.delegates) {
        if (!delegateIndex.has(d.name)) delegateIndex.set(d.name,[]);
        delegateIndex.get(d.name).push(d);
      }
      importsByType = new Map();
      for (const file of files.values()) for (const type of file.types) {
        declarations.set(type.name, declarations.has(type.name) ? null : type);
        if (!type.namespace || !file.meta.safe) importsByType.set(type.name, null);
        if (!importsByType.has(type.name)) importsByType.set(type.name, new Set());
        if (type.modifiers.includes('public')) importsByType.get(type.name)?.add(type.namespace);
      }
    }
    return declarations;
  }
  // Share instantiated ancestors between implementation navigation and quick fixes.
  // An incomplete hierarchy can still supply links, but must never drive an insertion.
  function substitute(text, bindings) {
    return bindings.size ? text.replace(/\b[A-Za-z_]\w*\b/g, word => bindings.get(word) || word) : text;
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
  function hierarchy(target, args = [], resolve = name => typeIndex().get(name)) {
    const entries = [], seen = new Set(), active = new Set();
    let complete = true;
    function visit(type, bindings) {
      if (active.has(type) || active.size >= 64 || entries.length >= 1024) { complete = false; return; }
      const key = type.name + '<' + [...bindings.values()].join(',') + '>';
      if (seen.has(key)) return;
      seen.add(key);
      if (!type.close) complete = false;
      entries.push({ type, bindings, depth:active.size });
      active.add(type);
      for (const base of type.bases) {
        const parent = resolve(base.name,type);
        if (!base.simple || !parent || parent.parameters.length !== base.args.length) { complete = false; continue; }
        const args = base.args.map(arg => substitute(arg, bindings));
        if (args.some(arg => arg.length > 4096)) { complete = false; continue; }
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
    if (!ref || typeIndex().has(ref.name)) return null;
    const file=typeof syntax==='string' ? files.get(key(syntax)) : syntax;
    if (!file) return null;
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
  function knownArgument(raw,meta,intel,depth=0) {
    if (depth>16) return false;
    const ref=typeRef(raw.replace(/(?:\[\]|\?)+$/,''));
    if (!ref) return false;
    if (scalarTypes.has(ref.name)) return !ref.args.length;
    const project=typeIndex().get(ref.name);
    if (project===null) return false;
    const declaration=project || intel?.uniqueLibraryType(ref.name,meta)?.cls.declaration;
    if (!declaration || declaration.parameters.length!==ref.args.length) return false;
    if (project?.namespace && project.namespace!==meta.namespace && !meta.imports.some(u=>u.name===project.namespace)) return false;
    return ref.args.every(arg=>knownArgument(arg,meta,intel,depth+1));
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
            return evaluateOperation(expr,x=>returned(x,level+1),name=>!typeIndex().has(name) &&
              intel.libraryType(name,file.meta)?.cls.declaration.kind==='class');
          }
          if (expr.member) {
            const base=expr.object;
            let raw=returned(base,level+1);
            // A qualified SDK static property can provide the instance for
            // another call. Never reinterpret a field or local as a type.
            const isType=!raw && base?.site && !base.expression && !shadowed?.has(base.name) && !typeIndex().has(base.name);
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
            if (type && type.name==='List' && (typeIndex().has('List') || !intel.libraryType('List',file.meta)?.builtin)) return null;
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
        if (!ref || typeIndex().has(ref.name)) return null;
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
    let deferred=0,lambdaArgumentCount=0;
    const types = typeIndex(), info = new Map(), byFile = new Map(), tiesByLine = new Map();
    const duplicates = new Map(), owners = new Map(), scopes = new Map();
    const membersByFile = new Map(), fieldNames = new Set(), pending=new Map();
    function register(symbol) {
      const data = {symbol, incoming:[], outgoing:[], bases:[], implementations:[], callbacks:[], callbackRefs:[]};
      info.set(symbol,data);
      return data;
    }
    for (const file of files.values()) {
      for (const type of file.types) {
        owners.set(type,file);
        if (types.get(type.name) !== null) continue;
        if (!duplicates.has(type.name)) duplicates.set(type.name,[]);
        duplicates.get(type.name).push(type);
      }
      for (const symbol of file.symbols) {
        const data = register(symbol);
        if (symbol.kind !== 'method') { data.dependencies = []; data.dependents = []; data.typeSites = []; }
      }
    }
    // A short name may denote a different declaration in each source file.
    // Equal-priority imports never break a tie by indexing order.
    function resolve(name,file) {
      if (!duplicates.has(name)) return types.get(name);
      const meta = file.meta;
      if (!scopes.has(file)) scopes.set(file,new Map());
      const scope = scopes.get(file);
      if (!scope.has(name)) {
        const choices = duplicates.get(name);
        let matches = choices.filter(t=>t.namespace === meta.namespace);
        if (!matches.length) matches = choices.filter(t=>meta.imports.some(u=>u.name === t.namespace));
        scope.set(name,matches.length === 1 ? matches[0] : null);
      }
      return scope.get(name);
    }
    const parentType = (name,owner) => resolve(name,owners.get(owner));
    // Associate a delegate signature with its declaring field, never with a
    // spelling alone. Equal-priority imports cannot select a callback target.
    for (const [type,file] of owners) for (const f of type.fieldDefs) {
      if (resolve(type.name,file)!==type) continue;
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
        for (const method of type.methods) {
          if (method.ctor || method.modifiers.includes('static') || method.modifiers.includes('private')) continue;
          if (parent.kind !== 'interface' && !method.modifiers.includes('override')) continue;
          for (const base of parent.methods) {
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
    function viewOf(raw,file) {
      if (!raw) return null;
      const ref = typeRef(raw), type = resolve(ref?.name,file);
      if (!type) return null;
      const cacheKey = duplicates.has(type.name) ? type.path + ':' + raw : raw;
      if (views.has(cacheKey)) return views.get(cacheKey);
      const {entries} = hierarchy(type,ref.args,parentType);
      const fields = new Map(), methods = new Map(), constructors = [], hidden = new Map(), slots = new Map();
      for (const entry of entries.sort((a,b)=>a.depth-b.depth)) {
        for (const f of entry.type.fieldDefs) {
          const previous=slots.get(f.name);
          if (previous?.depth===entry.depth) {
            previous.data=null;
            fields.delete(f.name);
          }
          if (previous) continue;
          const member=specialize(f,entry.bindings);
          slots.set(f.name,{depth:entry.depth,data:info.get(f),bindings:entry.bindings,owner:entry.type,member});
          fields.set(f.name,member.type);
        }
        for (const declaration of entry.type.methods) {
          if (declaration.ctor && (entry.depth || declaration.modifiers.includes('static'))) continue;
          const member = specialize(declaration,entry.bindings);
          const candidate = {params:member.params, declaration, member, ownerType:entry.type};
          if (declaration.ctor) { constructors.push(candidate); continue; }
          const id = member.name + member.signature;
          if (hidden.get(id) < entry.depth) continue;
          hidden.set(id,entry.depth);
          if (!methods.has(member.name)) methods.set(member.name,[]);
          methods.get(member.name).push(candidate);
        }
      }
      const view = {type,fields,methods,constructors,slots,ancestors:new Set(entries.map(e=>e.type))};
      views.set(cacheKey,view);
      return view;
    }
    for (const [path, file] of files) {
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
        if (staticContext && ['this','base'].includes(target?.name)) return false;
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
        if (target.name === 'this') return owner?.name;
        if (target.name === 'base') {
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
          if (stat && ['this','base'].includes(target?.name)) continue;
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
        const args = call.args.map(a => expressionType(a, owner, call.caller, depth));
        const raw = call.isNew ? call.constructed : expressionType(call.target,owner,call.caller,depth);
        const view = viewOf(raw,file);
        let candidates = call.isNew ? view?.constructors : view?.methods.get(call.name);
        const declared=candidates?.length || 0, ties=[];
        if (call.isNew && candidates && view.type!==owner) {
          candidates=candidates.filter(c=>!c.declaration.modifiers.some(m=>m==='private' || m==='protected'));
        }
        if (call.typeArgs && !call.typeArgs.every(t=>knownArgument(t,file.meta,global.ZanIntelliSense))) candidates=[];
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
          failures.set(call.index,{reason,ties});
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
        const type = resolve(use.name,file);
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
        const type = call.isNew ? resolve(call.name,file) : match?.ownerType;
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
    return { info, byFile, membersByFile, pending, tiesByLine, deferred, lambdaArgumentCount };
  }
  function changed() {
    revision++;
    browserIndex = graph = declarations = importsByType = null;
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
      bindings.set(item.name,item);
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
          const search = `${qualified} ${label} ${type.path}`.toLowerCase();
          browserIndex.push({id, type, label, search, members:members.map(symbol => {
            const label = symbol.kind === 'method' ? memberLabel(symbol) : `${symbol.name} · ${symbol.type}`;
            return {symbol, label, search:`${qualified}.${label}`.toLowerCase()};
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
    if (positions[i]?.offset !== offset || text[i] !== name || ['.','?.','namespace','using'].includes(text[i-1])) return null;
    const owner = parsed.types.find(t => t.begin <= offset && t.end >= offset);
    if (owner?.parameters.includes(name) || owner?.fields.has(name) || owner?.methods.some(m=>m.name === name)) return null;
    const scope = scopeAt(parsed,{lineNumber:positions[i].line,column:positions[i].column});
    if (scope?.variables.has(name)) return null;
    if (!parsed.typeUses.some(u => u.offset === offset) && text[i-1] !== 'new' && text[i+1] !== '.' &&
        text[i-1] !== '[' && text[i+1] !== '<' && !identifier(text[i+1])) return null;
    return {line:meta.insert+1, namespaces:[...candidates].sort()};
  }

  global.ZanRelations = {
    outline, browseTypes, memberLabel, importPlan, delegateFor, matchesDelegate, simpleDelegate, typeRef, elementType, anglePair, specialize,
    // Completion must also work for edits that have not reached the workspace index yet.
    parseDeclarations: (path, source, tokens) => parse(path, source, true, tokens),
    analyze(source, path) {
      const cached = path && files.get(key(path));
      return cached?.source === source ? { ...cached, tokens: tokenize(path, source) } : parse('', source);
    },
    scopeAt, localAt, tokenize, literalType, genericSuffix, bindMethods, conversion, selectOverload, hierarchy, substitute, valueExpression, operatorType, groupedValue,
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
      return {file,lines,methodFor(call) {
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
      file.revision = {}; // A detached identity token, without retaining the parsed file.
      files.set(key(path), file);
      changed();
      return file;
    },
    remove(path) { if (files.delete(key(path))) changed(); },
    clear() { files.clear(); changed(); },
    librariesChanged() {
      revision++;
      if (graph) graph.external=null;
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
