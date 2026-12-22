/**
 * ZanIntelliSenseDocs — Documentation formatting, hover, call signatures & value ranking.
 * Extracted from web/zan-intellisense.js (T-24).
 */
(function () {
    "use strict";

    function createDocs(ctx) {
        const { anglePair, bindMethods, canonKeyword, genericSuffix, groupedValue, literalType, typeRef } = window.ZanRelations;
        const kw = canonKeyword || (w => w);
        const {
            argumentsOf,
            callOwner,
            classFiles,
            modelPaths,
            methodGroup,
            parameterDelegate,
            receiver,
            resolveMembersForIdentifier,
            resolveTypedReceiver,
            sdkDelegate,
            variableType
        } = ctx;

    // =========================================================================
    // 5. Public Providers (Completion / Hover / SignatureHelp)
    // =========================================================================
    // Source comments are plain text, including when they resemble Markdown links.
    function escapeDoc(text) {
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/[\\`*_{}\[\]()#+!|~]/g, '\\$&');
    }
    function codeExample(text) {
        // A code sample is untrusted source and may contain Markdown fences.
        const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) || []).map(s=>s.length+1)));
        return `${fence}zan\n${text}\n${fence}`;
    }
    function documentation(docs, includeParams = true) {
        const lines = [];
        if (docs?.summary) lines.push(escapeDoc(docs.summary));
        if (includeParams && docs) for (const [name, value] of Object.entries(docs.params)) {
            lines.push('`' + name + '`　' + escapeDoc(value));
        }
        if (docs?.returns) lines.push('**返回值**　' + escapeDoc(docs.returns));
        if (docs?.example) lines.push('**示例**\n\n' + codeExample(docs.example));
        return {value: lines.join('\n\n'), isTrusted: false};
    }
    function symbolHover(monaco, model, position, symbol, incoming = [], memberRefs) {
        const word = model.getWordAtPosition(position);
        if (!word || word.word !== symbol?.name) return null;
        const name = (symbol.owner || symbol.namespace) ? `${symbol.owner || symbol.namespace}.${symbol.name}` : symbol.name;
        const signature = symbol.kind === 'method' ? (symbol.ctor ? symbol.name : symbol.ret + ' ' + name) +
            (symbol.sig || genericSuffix(symbol.parameters)+'(' + symbol.params.map(p => p.label).join(', ') + ')') : `${symbol.type || symbol.kind} ${name}`;
        const contents = [{value: codeExample(signature),isTrusted:false}];
        if (symbol.docs) contents.push(documentation(symbol.docs));
        contents.push({value: escapeDoc(symbol.path) + ' · 第 ' + symbol.line + ' 行', isTrusted:false});
        if (memberRefs) {
            const reads=memberRefs.filter(e=>e.site.access!=='write').length;
            const writes=memberRefs.filter(e=>e.site.access!=='read').length;
            const kind=symbol.kind==='property'?'属性':'字段';
            contents.push({value:`${kind} · ${memberRefs.length} 处引用 · ${reads} 次读取 · ${writes} 次写入　Shift+F12 查看`,isTrusted:false});
        }
        if (incoming.length) {
            const examples = [`**工程用法**　${incoming.length} 处调用 · Alt+Shift+F12 预览`];
            const seen = new Set();
            for (const {site,caller} of incoming) {
                const source = window.ZanRelations.sourceOf(site.path);
                if (!source || seen.has(caller)) continue;
                const prefix = source.slice(Math.max(0,site.offset-70),site.offset);
                const start = site.offset-prefix.length+1+Math.max(prefix.lastIndexOf('\n'),prefix.lastIndexOf('{'),prefix.lastIndexOf(';'));
                const end = Math.min(site.endOffset,site.offset+120);
                const sample = source.slice(start,end).trim().replace(/\r?\n\s*/g,' ') + (end < site.endOffset ? '…' : '');
                examples.push(escapeDoc(`${caller.owner}.${caller.name} · ${site.path}:${site.line}`) + '\n\n' + codeExample(sample));
                seen.add(caller);
                if (seen.size === 2) break;
            }
            contents.push({value:examples.join('\n\n'),isTrusted:false});
        }
        return { range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),contents };
    }

    function callbackSignature(member,analysis,model) {
        if (member?.kind !== 'field' || member.htmlControl) return null;
        const d=window.ZanRelations.delegateFor(member.type,member.owner,member.path || analysis.syntax,modelPaths.get(model));
        if (!d) return null;
        return {...d, sig:'('+d.params.map(p=>p.label).join(', ')+')', docs:member.docs, specialized:true};
    }

    // Both signature help and value completion must start with the same set
    // of accessible declarations. Only signature help may pick a fallback.
    function callSignatures(analysis,model,open) {
        const {text} = analysis.syntax.tokens;
        const first = text[open-1] === ">" ? anglePair(text,open-1)-1 : open-1;
        if (first < 0 || !/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(text[first])) return null;
        const raw = text.slice(first,open).join("");
        const name=text[first];
        let owner, methods, explicit;
        if (kw(text[first-1]) === "new") {
            owner = resolveMembersForIdentifier(raw, analysis);
            methods = owner?.constructors || [];
        } else {
            if (raw!==name) explicit=typeRef(raw)?.args || [];
            const implicit = !['.','?.'].includes(text[first-1]);
            const start=chainStart(analysis.syntax.tokens,first);
            const stat=analysis.scope?.method.modifiers.includes('static');
            if (start<0 || (stat && ['this','base'].includes(kw(text[start])))) return null;
            owner = callOwner(analysis.syntax.tokens.render(start,first), analysis);
            const invoke=name==='Invoke' && ['.','?.'].includes(text[first-1]);
            const field=invoke ? first-2 : first;
            const qualified=['.','?.'].includes(text[field-1]);
            const local=!qualified && analysis.scope?.bindings.has(text[field]);
            const target=invoke ? callOwner(analysis.syntax.tokens.render(start,field),analysis) : owner;
            const member=!local && target?.members.find(m=>m.name===text[field]);
            const callback=callbackSignature(member,analysis,model);
            if (callback) {
                owner={typeName:target.typeName+(invoke ? '.'+member.name : '')};
                methods=[callback];
            } else methods=local && !invoke ? [] : methodGroup(owner,name);
            if (stat && (implicit || (callback && !qualified))) {
                methods = methods.filter(m => (callback ? member : m).modifiers?.includes('static'));
            }
        }
        return {name,owner,methods,explicit};
    }

    function tokenBoundary(positions,offset) {
        let low=0,high=positions.length;
        while (low<high) {
            const mid=(low+high)>>>1;
            if (positions[mid].offset<offset) low=mid+1; else high=mid;
        }
        return low;
    }

    // Assignment hints need the declared type on the left, while value
    // expressions on the right resolve against the still-visible outer scope.
    function assignmentBinding(scope,name,position) {
        const declared=scope.initializing.get(name);
        return declared?.declaration.offset===position.offset ? declared : scope.bindings.get(name);
    }

    // Read both sides of a bare method-group assignment from the live token
    // stream. Whitespace, comments and line breaks do not change its meaning.
    function bindingContext(analysis,model,low) {
        const {scope,syntax}=analysis;
        if (!scope) return null;
        const {text,pair}=syntax.tokens;
        const id=word=>!!word && /^[a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(word);
        let eq=low-1;
        while (text[eq]==='.' && id(text[eq-1])) eq-=2;
        if (text[eq]!=='=') return null;
        const compound=['+','-'].includes(text[eq-1]);
        const last=eq-(compound?2:1), name=text[last];
        if (!id(name) || text[last-1]==='?.') return null;
        const qualified=text[last-1]==='.';
        const isStatic=scope.method.modifiers.includes('static');
        const local=!qualified && assignmentBinding(scope,name,syntax.tokens.positions[last]);
        let signature,raw,fieldOwner;
        if (local) {
            raw=local.type;
            signature=window.ZanRelations.delegateFor(raw,scope.owner.name,syntax,modelPaths.get(model));
        } else {
            let start=last;
            if (qualified) {
                while (start>0 && last-start<512 && ![';','{','}','=',','].includes(text[start-1])) {
                    if (pair[start-1]<start-1) start=pair[start-1]; else start--;
                }
                if (isStatic && ['this','base'].includes(kw(text[start]))) return null;
            }
            const target=callOwner(syntax.tokens.render(start,last),analysis);
            const field=target?.members.find(m=>m.kind==='field' && m.name===name);
            if (!field || (!qualified && isStatic && !field.modifiers?.includes('static'))) return null;
            raw=field.type;fieldOwner=field.owner;
            signature=callbackSignature(field,analysis,model);
        }
        if (!signature) return null;
        const explicit=eq+1<low;
        const invalid=isStatic && ['this','base'].includes(kw(text[eq+1]));
        const target=invalid ? null : callOwner(syntax.tokens.render(eq+1,low),analysis);
        return {name,fieldOwner,signature,raw,explicit,target,staticOnly:!explicit && isStatic,remove:text[eq-1]==='-'};
    }

    function bindingSuggestions(monaco,model,analysis,context,range,tail) {
        const {name,signature,raw,explicit,target,staticOnly,remove}=context;
        const {scope}=analysis, kinds=monaco.languages.CompletionItemKind;
        const suggestions=[];
        const hidden=label=>!explicit && scope.bindings.has(label);
        const expected=`${name} · ${signature.ret} (${signature.params.map(p=>p.type).join(', ')})`;
        const sameDelegate=d=>d && signature.path===d.path && signature.offset===d.offset;
        // The language server may suggest a call snippet here. Accepting one
        // would execute the handler. Rebuild confirmed method groups as names.
        function matchingMethods(receiver,requireStatic) {
            if (!receiver) return [];
            const names=new Set(), blocked=new Set(), matches=[];
            for (const m of receiver.members) {
                if (m.kind==='method' && m.owner) names.add(m.name);
                else if (m.kind!=='method') blocked.add(m.name);
            }
            for (const label of names) {
                if (blocked.has(label)) continue;
                const group=methodGroup(receiver,label).filter(m=>m.owner &&
                    (!requireStatic || m.modifiers?.includes('static')) && window.ZanRelations.matchesDelegate(m,signature));
                if (group.length===1) matches.push(group[0]);
            }
            return matches;
        }
        // Names affect ordering only. They never override a signature mismatch
        // or resolve a declaration in the call index.
        const words=id=>new Set((id?.match(/[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+|[\u4e00-\u9fff\u3400-\u4dbf]+/g) || [])
            .map(word=>word.toLowerCase()).filter(word=>!['on','handle','handler','处理'].includes(word)));
        const fieldWords=words(name), ownerWords=words(context.fieldOwner);
        function rank(m) {
            const parts=words(m.name);
            const field=[...fieldWords].some(w=>parts.has(w));
            const owner=[...ownerWords].some(w=>parts.has(w));
            const params=m.params.length && m.params.every((p,i)=>p.name===signature.params[i].name);
            return 7-(field?4:0)-(owner?2:0)-(params?1:0);
        }
        function suggestMethod(m,prefix='') {
            const label=prefix+m.name;
            suggestions.push({label,kind:kinds.Method,insertText:label,range,sortText:(prefix?'02_':'00_')+rank(m)+'_'+label,
                detail:`${m.ret} ${m.owner}.${m.name}${m.sig} · 匹配 ${name}`,
                documentation:m.docs?documentation(m.docs):{value:escapeDoc(expected),isTrusted:false}});
        }
        for (const m of matchingMethods(target,staticOnly)) if (!hidden(m.name)) suggestMethod(m);
        if (!explicit) {
            // Only inspect project types in the current lexical scope. Cache by
            // constructed type, so repeated variables don't repeat the lookup.
            const groups=new Map();
            for (const [label,binding] of scope.bindings) {
                if (label===name && binding.type===raw) continue;
                if (binding.type===raw && sameDelegate(window.ZanRelations.delegateFor(raw,
                    scope.owner.name,analysis.syntax,modelPaths.get(model)) || sdkDelegate(raw,analysis.syntax.meta))) {
                    suggestions.push({label,kind:kinds.Variable,range,insertText:label,detail:`${raw} · ${name}`,sortText:'01_'+label});
                    continue;
                }
                const type=binding.type?.expression ? variableType(label,analysis) : binding.type;
                const root=typeRef(type)?.name;
                if (!root || (!analysis.classes.has(root) && !classFiles.has(root))) continue;
                if (!groups.has(type)) groups.set(type,matchingMethods(resolveTypedReceiver(type,analysis),false));
                for (const m of groups.get(type)) suggestMethod(m,label+'.');
            }
        }
        for (const m of target?.members || []) {
            if (m.kind!=='field' || m.type!==raw || hidden(m.name) || m.modifiers?.includes('event') ||
                (staticOnly && !m.modifiers?.includes('static')) || (!explicit && name===m.name)) continue;
            const other=callbackSignature(m,analysis,model) || sdkDelegate(raw,analysis.syntax.meta);
            if (sameDelegate(other))
                suggestions.push({label:m.name,kind:kinds.Field,range,insertText:m.name,detail:raw,sortText:'01_'+m.name});
        }
        if (!context.argument && !explicit && !remove && /^\s*(?:;|\/\/|$)/.test(tail) && model.getPositionAt &&
            analysis.scope.owner.close?.line>range.endLineNumber && window.ZanActions) {
            const opts=model.getOptions?.();
            const indent=opts?.insertSpaces===false?'\t':' '.repeat(opts?.tabSize || 4);
            const stub=window.ZanActions.handlerStub(scope,analysis.syntax.source,name,signature,indent);
            if (stub) {
                const pos=model.getPositionAt(stub.start);
                const insert={startLineNumber:pos.lineNumber,startColumn:pos.column,endLineNumber:pos.lineNumber,endColumn:pos.column};
                suggestions.push({label:stub.name+'  ·  生成处理方法',filterText:stub.name,kind:kinds.Snippet,range,sortText:'09_'+stub.name,
                    detail:stub.signature,documentation:{isTrusted:false,value:codeExample(stub.text.trim())},
                    insertText:stub.name+(/^\s*;/.test(tail)?'':';'),
                    additionalTextEdits:[{range:insert,text:stub.text}],
                    command:{id:'zan.selectHandler',title:'编辑新处理方法',arguments:[model.uri?.toString(),stub.signature,stub.placeholder]}});
            }
        }
        if (window.ZanPinyin) suggestions.forEach(item => window.ZanPinyin.applyToCompletionItem(item));
        return {suggestions,suppressed:true};
    }

    // Walk back across a complete receiver, skipping argument lists and
    // indexers. An operator before the chain is not part of the expression.
    function chainStart({text,pair},end,complete=false) {
        let i=end;
        while (complete || ['.','?.'].includes(text[i-1])) {
            i-=complete ? 1 : 2;
            complete=false;
            while (text[i]===']' && pair[i]<i) i=pair[i]-1;
            if (text[i]===')' && pair[i]<i) {
                if (groupedValue(text,pair[i])) return pair[i];
                i=pair[i]-1;
            }
            if (text[i]==='>') i=anglePair(text,i)-1;
            if (i<0 || (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(text[i]) && literalType(text[i])!=="string")) return -1;
            if (kw(text[i-1])==='new') return i-1;
        }
        return i;
    }

    function expectedValue(analysis,model,end) {
        const {scope,syntax}=analysis;
        if (!scope) return null;
        const {tokens}=syntax, {text,positions,pair}=tokens;
        const start=chainStart(tokens,end), prev=text[start-1];
        const result=(type,source,name,exclude)=>{
            if (typeof type!=='string' || !type || /^(?:void|var|unknown|ref|out|in|params)\b/.test(type)) return null;
            return {type,source,name,exclude,start};
        };
        if (kw(prev)==='return') {
            if (scope.inLambda || scope.method.ctor) return null;
            return result(scope.method.ret,'返回值');
        }
        if (prev==='=') {
            const last=start-2, name=text[last];
            if (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(name || '') || text[last-1]==='?.' || text[start]==='=') return null;
            const qualified=text[last-1]==='.';
            if (!qualified && scope.inInitializer) return null;
            const local=!qualified && assignmentBinding(scope,name,positions[last]);
            if (local) {
                // A var initializer cannot supply its own expected type, even
                // when the completed expression is already in the buffer.
                if (local.declaration.offset===positions[last].offset) {
                    return local.inferred ? null : result(local.type,'赋值 '+name,name);
                }
                return result(variableType(name,analysis),'赋值 '+name,name,start===end && name);
            }
            const first=chainStart(tokens,last), stat=scope.method.modifiers.includes('static');
            if (first<0 || (stat && ['this','base'].includes(kw(text[first])))) return null;
            const owner=callOwner(tokens.render(first,last),analysis);
            const target=owner?.members.find(m=>m.name===name && ['field','property'].includes(m.kind));
            if (!target || (!qualified && stat && !target.modifiers?.includes('static'))) return null;
            // Unqualified access and this.x denote the same field unless a
            // local hides x. Preserve other.x and inherited base.x as choices.
            const localName=scope.bindings.has(name);
            const self=(a,b)=>a===b ? !localName : b===a+2 &&
                (kw(text[a])==='this' || (text[a]===scope.owner.name && !analysis.varTypes.has(text[a]) &&
                    target.modifiers?.includes('static')));
            const sameReceiver=text.slice(first,last).join('')===text.slice(start,end).join('') ||
                (self(first,last) && self(start,end));
            const expected=result(target.type,'赋值 '+name,name,sameReceiver && name);
            if (expected) expected.qualifiedAssignment=qualified;
            return expected;
        }
        if (prev!=='(' && prev!==',') return null;
        let open=start-1;
        while (open>0 && text[open]!=='(') {
            if (pair[open]<open) open=pair[open];
            else if ([';','{','[',']','}',')'].includes(text[open])) return null;
            open--;
        }
        if (open<1) return null;
        const call=callSignatures(analysis,model,open);
        if (!call?.methods.length) return null;
        if (prev===',' && ['(',','].includes(text[start-2])) return null;
        const args=argumentsOf(tokens,open+1,start,analysis), index=args.length;
        // Never prefer a shorter overload just because the user hasn't yet
        // typed the next comma. All surviving signatures must agree here.
        const candidates=bindMethods(call.methods,args,call.explicit,true).filter(m=>m.params.length>index &&
            args.every((type,i)=>window.ZanRelations.conversion(type,m.params[i].type,analysis.syntax.meta)>=0));
        const params=candidates.map(m=>m.params[index]);
        const param=params[0];
        if (!param || params.some(p=>p.type!==param.type)) return null;
        const name=params.every(p=>p.name===param.name) ? param.name : null;
        const expected=result(param.type,name ? '参数 '+name : `第 ${index+1} 个参数`,name);
        if (expected) {
            expected.open=open;
            if (args.every(Boolean)) {
                const signature=parameterDelegate(candidates[0],index,analysis);
                if (window.ZanRelations.simpleDelegate(signature) && candidates.every(m=>{
                    const d=parameterDelegate(m,index,analysis);
                    return d && d.path===signature.path && d.offset===signature.offset;
                })) {
                    const explicit=start<end;
                    const target=callOwner(tokens.render(start,end),analysis);
                    if (target) expected.callback={signature,target,explicit,raw:param.type,argument:true,
                        name:call.name+' · '+(name || param.type),fieldOwner:call.owner?.typeName,
                        staticOnly:!explicit && scope.method.modifiers.includes('static')};
                }
            }
            // Short library parameter names like i and v convey little intent.
            // A literal key in a key/value API is better evidence for ranking only.
            if (name?.length===1 && call.methods.every(m=>m.sdk)) expected.rankName='';
            // In a key/value call the literal key is often the strongest name
            // signal. Do not change the signature or infer a new parameter type.
            if (index===1 && start===open+3 && (call.methods.every(m=>m.sdk) || ['v','val','value'].includes(name)) && candidates.every(m=>m.params[0]?.name==='key' && m.params[0].type==='string') &&
                /^"[a-zA-Z_]\w*"$/.test(text[open+1])) expected.rankName=text[open+1].slice(1,-1);
            if (call.methods.length===1 && !call.methods[0].ctor) {
                expected.repeatIndex=index;
                expected.arity=call.methods[0].params.length;
            }
            expected.used=new Set(tokens.parts(open+1,start,false).filter(([a,b])=>b===a+1).map(([a])=>text[a]));
        }
        return expected;
    }

    // Tie breakers only apply to values whose type has already been checked.
    // Split complete words so that filePath and file_path match, unlike profilePath.
    function nameWords(name) {
        return name?.match(/[A-Z]+(?=[A-Z][a-z]|\d|_|$)|[A-Z]?[a-z]+|\d+|[\u4e00-\u9fff\u3400-\u4dbf]+/g)?.map(w=>w.toLowerCase()) || [];
    }

    // A repeated argument is evidence only when it belongs to the same
    // binding at the same slot of two preceding calls. Do not scan past the
    // enclosing method or use later expressions in an edited document.
    function repeatedArgument(scope,tokens,first,open,index) {
        const {text,pair,positions,parts}=tokens;
        if (first<0 || ![1,3].includes(open-first) || kw(text[first-1])==='new') return;
        const receiver=open-first===3 && scope.bindings.get(text[first]);
        const call=text.slice(first,open);
        const refersTo=(binding,offset)=>binding?.uses[tokenBoundary(binding.uses,offset)]?.offset===offset;
        let previous;
        const stop=Math.max(open-384,call.length);
        for (let i=open-1;i>=stop && positions[i].offset>scope.method.offset;i--) {
            if (text[i]!=='(' || text[i-1]!==text[open-1] || !(pair[i]<open)) continue;
            const start=i-call.length;
            if (chainStart(tokens,i-1)!==start || !call.every((v,j)=>text[start+j]===v)) continue;
            if (kw(text[start-1])==='new') continue;
            if (receiver && !refersTo(receiver,positions[start].offset)) return;
            const arg=parts(i+1,pair[i],false)[index];
            if (!arg || arg[0]+1!==arg[1]) return;
            const pos=positions[arg[0]], name=text[arg[0]], binding=scope.bindings.get(name);
            if (!refersTo(binding,pos.offset)) return;
            if (previous) return previous===name ? name : undefined;
            previous=name;
        }
    }

    // Only a completed assignment immediately before return in this block
    // counts. A shadowed name and a write to a different instance do not.
    function justAssigned(analysis,expected,end) {
        const {scope,syntax:{tokens}}=analysis;
        const {text,pair}=tokens;
        const stop=expected.start-2;
        if (kw(text[expected.start-1])!=='return' || text[stop]!==';') return;
        let first=stop-1;
        while (first>=0 && ![';','{','}'].includes(text[first])) {
            if (stop-first>128 || text[first]==='=>') return;
            if (pair[first]<first) first=pair[first];
            first--;
        }
        first++;
        const qualified=text[first+1]==='.';
        const lhs=first+(qualified ? 2 : 0), name=text[lhs];
        if (text[lhs+1]!=='=' || lhs+2>=stop || text[lhs+2]==='=' || !scope.owner.fields.has(name)) return;
        // On read-modify-write, the caller may be returning a saved old value.
        if (text.slice(lhs+2,stop).includes(name)) return;
        const isStatic=scope.owner.fieldDefs.find(f=>f.name===name)?.modifiers.includes('static');
        const self=i=>isStatic ? text[i]===scope.owner.name && !analysis.varTypes.has(text[i]) : kw(text[i])==='this';
        if (qualified ? !self(first) : scope.bindings.has(name)) return;
        if (end===expected.start ? scope.bindings.has(name) : end!==expected.start+2 || !self(expected.start)) return;
        return name;
    }

    // A local derived from a parameter can be a better argument than the
    // unmodified input. Require prior use of the derived value and the same
    // source binding in the initializer, never just a similar spelling.
    function derivedArgument(scope,rankName,limit) {
        const source=scope.bindings.get(rankName);
        if (source?.kind!=='parameter' || rankName.length<2) return;
        const words=nameWords(rankName);
        let best;
        for (const [name,binding] of scope.bindings) {
            const end=binding.initializerEnd?.offset;
            if (!(end<limit) || binding.kind!=='local') continue;
            const parts=nameWords(name);
            if (parts.length<=words.length || !words.every((w,i)=>parts.at(i-words.length)===w)) continue;
            const ref=source.uses[tokenBoundary(source.uses,binding.declaration.offset)];
            if (!ref || ref.offset>=end || ref.access!=='read') continue;
            const i=tokenBoundary(binding.uses,limit), use=binding.uses[i-1];
            if (!use || use.offset<=end || use.access!=='read') continue;
            if (binding.uses.slice(0,i).some(u=>u.access!=='read')) continue;
            if (best) return;
            best=binding;
        }
        if (best && source.uses[tokenBoundary(source.uses,limit)-1]?.offset<best.initializerEnd.offset) return best.name;
    }

    // Learn naming conventions from *earlier* calls in this class. Use only
    // bare arguments, the same receiver spelling and the same parameter slot.
    // This is a tie breaker for compatible values, never a binding rule.
    function priorArgumentNames(analysis,first,open,index,arity) {
        const counts=new Map(), {text,positions,pair,parts}=analysis.syntax.tokens;
        if (first<0 || ![1,3].includes(open-first) || kw(text[first-1])==='new') return counts;
        const call=text.slice(first,open), stop=Math.max(open-6000,call.length);
        for(let i=first-1;i>=stop && positions[i].offset>analysis.owner.offset;i--) {
            if(text[i]!=='(' || text[i-1]!==text[open-1] || !(pair[i]<first)) continue;
            const start=i-call.length;
            if(!call.every((v,j)=>text[start+j]===v) || ['new','.','?.'].includes(kw(text[start-1]))) continue;
            const args=parts(i+1,pair[i],false);
            if(args.length!==arity) continue;
            const [a,b]=args[index] || [];
            if(a+1!==b || !/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(text[a])) continue;
            const name=text[a],binding=analysis.scope.bindings.get(name);
            // An out-of-scope homonym in this method must not boost a local.
            if(positions[a].offset>analysis.scope.method.offset && binding &&
               binding.uses[tokenBoundary(binding.uses,positions[a].offset)]?.offset!==positions[a].offset) continue;
            counts.set(name,(counts.get(name)||0)+1);
        }
        return counts;
    }

    function valueOrdering(analysis,expected,end) {
        const {scope,syntax:{tokens}}=analysis;
        const rankName=expected.rankName ?? expected.name;
        const words=nameWords(rankName || (expected.open==null ? scope.method.name : ''));
        const bare=expected.start===end;
        const open=expected.open;
        const start=open==null ? expected.start-1 : chainStart(tokens,open-1);
        const limit=tokens.positions[start<0 ? open : start].offset;
        const receiver=open && open-start===3 && tokens.text[start];
        const assigned=justAssigned(analysis,expected,end);
        const derived=bare && expected.name && open!=null && rankName===expected.name && derivedArgument(scope,rankName,limit);
        const repeated=bare && expected.repeatIndex!=null && repeatedArgument(scope,tokens,start,open,expected.repeatIndex);
        const previous=bare && expected.repeatIndex!=null ? priorArgumentNames(analysis,start,open,expected.repeatIndex,expected.arity) : null;
        const returning=bare && kw(tokens.text[expected.start-1])==='return';
        // Formatting a named field into a JSON string, e.g. "\"count\":" + Format(...).
        const key=bare && open!=null && tokens.text[start-1]==='+' &&
            /\\"([a-zA-Z_]\w*)\\"\s*:\s*(?:\\")?"$/.exec(tokens.text[start-2] || '')?.[1];
        const keyWords=nameWords(key || '');
        return (item,priority)=>{
            const label=item.label;
            if (priority>2) return String(priority);
            const binding=bare && scope.bindings.get(label);
            const parts=nameWords(label);
            let common=0;
            while (common<words.length && parts.at(-1-common)===words.at(-1-common)) common++;
            const exact=label===rankName || (common && common===words.length && common===parts.length);
            const reused=bare && (expected.used?.has(label) || receiver===label);
            const related=common>0 && words.at(-1).length>1;
            // Uses belong to this declaration, including when an inner block
            // shadows it. Ignore the current call's receiver and later uses.
            let recent=0;
            if (binding) {
                const index=tokenBoundary(binding.uses,limit);
                if (index) recent=binding.uses[index-1].offset;
                else if (binding.kind==='local') {
                    // In `int net = gross - tax; return ...` the last value
                    // produced was net, after both operands were read.
                    const initialized=binding.initializerEnd?.offset;
                    recent=initialized<limit ? initialized : binding.declaration.offset;
                }
            }
            const prior=previous?.get(label) || 0;
            const namedKey=keyWords.length && keyWords.every((w,i)=>parts.at(i-keyWords.length)===w);
            const shortForm=words.length>=2 && (label.toLowerCase()===words.map(w=>w[0]).join('') ||
                (parts.length===words.length && words.every((w,i)=>w===parts[i] || (parts[i].length<w.length && w.startsWith(parts[i]))) && common>0));
            const suffix=related && words.length===1 && words[0].length>=3 && parts.length>1;
            const prefix=open!=null && words.length>1 && parts.length===1 && parts[0].length>2 && words[0]===parts[0];
            const resultName=returning && binding?.kind==='local' && /^(?:res|result|output|response|retval|结果|返回值)$/i.test(label);
            let group;
            if (repeated===label && !reused) {
                group=0;
                item.detail+=' · 前两次调用使用此变量';
            } else if (assigned===label && priority===2) {
                group=0;
                item.detail+=' · 上一句刚赋值';
            } else if (!repeated && derived===label && !reused) {
                group=0;
                item.detail+=' · 由参数 '+rankName+' 初始化';
            } else if (exact) group=1;
            else if (reused) group=5;
            else if (namedKey || resultName || shortForm || (prior>=2 && priority===2)) group=2;
            else if (binding && expected.qualifiedAssignment && parts.length===1 &&
                parts[0].length>1 && words.includes(parts[0])) group=2;
            else if (related && common>1) group=2;
            else group=binding || related ? 3 : 4;
            const distance=String(limit-recent).padStart(10,'0');
            // A weak historical match should not outweigh a just-produced
            // local. Discount lexical distance for related names and repeated slots.
            const boost=(suffix ? 3 : prefix ? 2 : 1)*(1+Math.min(prior,4));
            const distanceRank=String(Math.floor((limit-recent)/boost)).padStart(10,'0');
            return '0'+group+priority+distanceRank+distance;
        };
    }


        return {
            escapeDoc,
            codeExample,
            documentation,
            symbolHover,
            callbackSignature,
            callSignatures,
            tokenBoundary,
            assignmentBinding,
            bindingContext,
            bindingSuggestions,
            chainStart,
            expectedValue,
            nameWords,
            repeatedArgument,
            justAssigned,
            derivedArgument,
            priorArgumentNames,
            valueOrdering
        };
    }

    window.ZanIntelliSenseDocs = { createDocs };
})();
