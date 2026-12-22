/**
 * ZanIntelliSenseProviders — Monaco completion, hover & signature help providers.
 * Extracted from web/zan-intellisense.js (T-24).
 */
(function () {
    "use strict";

    function createProviders(ctx, docs) {
        const { anglePair, bindMethods, canonKeyword, detectChineseStyle, genericSuffix, literalType, selectOverload, tokenize, typeRef } = window.ZanRelations;
        const { EN_TO_CN_ALIASES, TYPE_CATALOG, ZAN_KEYWORDS, ZAN_PRIMITIVES, ZAN_SNIPPETS } = window.ZanIntelliSenseCatalog;
        const {
            bindingContext,
            bindingSuggestions,
            callSignatures,
            callbackSignature,
            chainStart,
            codeExample,
            documentation,
            escapeDoc,
            expectedValue,
            tokenBoundary,
            valueOrdering
        } = docs;
        const {
            analyzeModel,
            argumentsOf,
            builtinClass,
            callMethods,
            classFiles,
            findWorkspaceClass,
            getAvailablePackages,
            getSdk,
            hasSourceCatalog,
            implicitCall,
            invocationAt,
            mapMemberKind,
            memberPrefix,
            methodGroup,
            modelAnalysis,
            otherOverloadFields,
            receiver,
            resolveMembersForIdentifier,
            sdkClass,
            tokenAtPosition,
            valueType,
            variableType,
            visibleLibraryNames,
            workspaceIndex
        } = ctx;

    function provideCompletions(monaco, model, position, lspItems, contextTrigger=false) {
        const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        const word = model.getWordUntilPosition(position);
        const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn
        };

        const cached = modelAnalysis(model);
        const offset = model.getOffsetAt ? model.getOffsetAt(position) :
            model.getValue().split('\n').slice(0,position.lineNumber-1).reduce((n,line)=>n+line.length+1,position.column-1);
        if (cached.syntax?.tokens.inText(offset)) return { suggestions:[], suppressed:true };
        const analysis = analyzeModel(model, position);
        const suggestions = [];
        const seen = new Map();
        const tail=model.getLineContent(position.lineNumber).slice(word.endColumn-1).trimStart();
        const existingParen=tail.startsWith('(') || (tail.startsWith('<') && (()=>{
            const {text}=tokenize('',tail), last=anglePair(text,0);
            return last>1 && text[last+1]==='(';
        })());

        const end=tokenBoundary(analysis.syntax.tokens.positions,offset-(position.column-word.startColumn));
        const binding=!existingParen && bindingContext(analysis,model,end);
        if (binding) return bindingSuggestions(monaco,model,analysis,binding,range,
            model.getLineContent(position.lineNumber).slice(word.endColumn-1));

        const expected=expectedValue(analysis,model,end);
        if (!existingParen && expected?.callback) {
            return bindingSuggestions(monaco,model,analysis,expected.callback,range,'');
        }
        if (contextTrigger && !expected) return {suggestions:[],suppressed:true};
        const order=expected && valueOrdering(analysis,expected,end);
        // An ambiguous overload provides no safe expected type. In a value
        // position order locals by recency without claiming an exact match.
        const tokens=analysis.syntax.tokens;
        let fallbackStop;
        if (!expected && analysis.scope && ['(',',','=','return'].includes(canonKeyword(tokens.text[end-1]))) {
            const start=tokens.text[end-1]==='(' ? chainStart(tokens,end-2) : end-1;
            // The receiver in account.Save( is not evidence that account is
            // the best argument. Measure distance before the receiver chain.
            fallbackStop=tokens.positions[start]?.offset;
        }
        let preferred;
        function rankedList() {
            // Monaco also ranks by word distance. Keep its prefix filtering
            // and other completion contexts, but preselect our best type match.
            if (preferred) preferred.preselect=true;
            return {suggestions};
        }
        function promote(item,type,priority) {
            if (!expected || item.label===expected.exclude) return;
            const widen=expected.type==='long' && type==='int' && priority<=2;
            if (!widen && type!==expected.type) return;
            item.detail=`匹配${expected.source} · ${item.detail && item.detail!=="var" ? item.detail : type}`;
            if (widen) item.detail+=' · 可扩宽为 long';
            item.sortText=(widen ? '001' : '000')+order(item,priority)+'_'+item.label;
            if (!preferred || item.sortText<preferred.sortText) preferred=item;
        }

        function pushUnique(item) {
            const key = (item.label || "") + "::" + (item.kind || 0);
            const existing = seen.get(key);
            if (existing) return existing;
            const copy = { ...item };
            window.ZanPinyin?.applyToCompletionItem(copy);
            seen.set(key, copy);
            suggestions.push(copy);
            return copy;
        }

        // Merge LSP edits before adding local details and expected-type ordering.
        if (Array.isArray(lspItems) && lspItems.length > 0) {
            for (const item of lspItems) {
                pushUnique(item);
            }
        }

        function addMembers(resolved,bare,sources) {
            if (!resolved) return;
            const added = new Set();
            for (const m of resolved.members) {
                const isMethod = m.kind === "method";
                if (added.has(m.name)) continue;
                if (bare && analysis.scope.bindings.has(m.name)) continue;
                added.add(m.name);
                const group=isMethod && methodGroup(resolved,m.name);
                // A single list item represents every overload. A common return
                // type is required, and recursion should not become the default.
                const valueType=isMethod ? m.ret : m.type;
                const match=expected && (valueType===expected.type || (!isMethod && valueType==='int' && expected.type==='long')) && !m.modifiers?.includes('event') &&
                    (isMethod ? group.length && group.every(x=>x.ret===m.ret && !x.modifiers?.includes('async')) &&
                        !(m.owner===analysis.owner?.name && m.name===analysis.scope?.method.name) : !existingParen);
                const detail = isMethod ? `${m.ret || "void"} ${resolved.typeName}.${m.name}${m.sig || "()"}` :
                    `${m.type || "object"} (${resolved.typeName})`;
                const item = pushUnique({
                    label: m.name,
                    kind: mapMemberKind(monaco, m.kind),
                    detail,
                    documentation: { value: m.doc || "" },
                    insertText: m.name,
                    sortText: (bare ? "1_" : "0_") + m.name,
                    range
                });
                if (m.specialized || m.sdk || sources?.size > 1) item.detail = detail;
                const callback=callbackSignature(m,analysis,model);
                if (callback) item.detail=`${m.modifiers?.includes('event')?'事件':'委托'} · ${callback.ret} ${resolved.typeName}.${m.name}${callback.sig}`;
                if (m.docs) item.documentation = documentation(m.docs);
                if (match) promote(item,valueType,isMethod ? (group.some(x=>!x.params.length)?3:4) : 2);
                if (!isMethod) continue;
                if (group.length > 1) {
                    item.detail = `${item.detail} · ${group.length} 个重载`;
                    item.documentation = { isTrusted:false, value: group.map(x => "```zan\n" +
                        `${x.ret} ${x.name}${x.sig}` + "\n```\n\n" + documentation(x.docs).value).join("\n\n") };
                }
                // Keep server edits/snippets intact. Enrich plain LSP method names with the local call snippet.
                if (existingParen || item.insertTextRules || item.keepServerEdit || (item.insertText && item.insertText !== m.name)) continue;
                const hasParams = group.some(x => x.params.length > 0);
                // A return-only type parameter cannot be inferred from the value arguments.
                const explicit=group.length===1 && m.parameters?.some(name=>
                    !m.params.some(p=>p.type.split(/\W+/).includes(name)));
                const placeholders=explicit ? m.parameters.map((name,i)=>'${'+(i+1)+':'+name+'}') : [];
                item.insertText=m.name+genericSuffix(placeholders)+(hasParams ? '($'+(placeholders.length+1)+')$0' : '()$0');
                item.insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
                if (hasParams) item.command = { id: "editor.action.triggerParameterHints", title: "显示参数提示" };
            }
        }

        // Case A: Member access completion (`foo.bar` or `Form.`)
        const memberMatch = /\.\s*[\w\u4e00-\u9fff\u3400-\u4dbf]*$/.exec(linePrefix);
        if (memberMatch && !/^\s*(?:using|引入)\s+/.test(linePrefix)) {
            const field=monaco.languages.CompletionItemKind.Field;
            const overload=suggestions.some(item=>item.kind===field) ? {} : null;
            const resolved = receiver(memberPrefix(linePrefix.slice(0,memberMatch.index+1),analysis,position.lineNumber),analysis,0,overload);
            // A server may return the union of two same-named types. Discard
            // members exclusive to the other declaration or hidden by access rules.
            const receiverName = typeRef(resolved?.typeName)?.name.split('.').at(-1);
            const sources = classFiles.get(receiverName);
            if ((!analysis.owner || analysis.scope?.method.modifiers.includes('static')) && /(?:\b(?:this|base)|(?:当前|基类))\s*\??\.\s*[\w\u4e00-\u9fff\u3400-\u4dbf]*$/.test(linePrefix)) {
                return {suggestions:[],suppressed:true};
            }
            if (resolved?.hidden && suggestions.length) {
                const available = new Set(resolved.members.map(m=>m.name));
                const others = new Set([...resolved.hidden].filter(name=>!available.has(name)));
                for (const entry of getSdk().types.get(receiverName) || []) {
                    for (const m of entry.cls.members) if (!available.has(m.name)) others.add(m.name);
                }
                for (const entry of sources || []) {
                    for (const m of entry.classes.get(receiverName).members) if (!available.has(m.name)) others.add(m.name);
                }
                const siblings=otherOverloadFields(overload,resolved,analysis,available);
                for (let i=suggestions.length-1;i>=0;i--) {
                    const item=suggestions[i];
                    if (others.has(item.label) || (item.kind===field && item.detail && siblings?.get(item.label)===item.detail &&
                        !item.keepServerEdit && !item.additionalTextEdits && !item.insertTextRules && !item.command &&
                        (!item.filterText || item.filterText===item.label || item._pinyinFilter) &&
                        (!item.insertText || item.insertText===item.label))) suggestions.splice(i,1);
                }
            }
            addMembers(resolved,false,sources);
            return rankedList();
        }

        // Case B: `using ` / `引入 ` namespace completion
        if (/^\s*(?:using|引入)\s+[A-Za-z0-9_.\u4e00-\u9fff\u3400-\u4dbf]*$/.test(linePrefix)) {
            const namespaces = [
                { ns: "Zan.Gui", doc: "Zan 原生跨平台桌面窗口与控件库" },
                { ns: "Zan.Net", doc: "HTTP/TCP 网络通信库" },
                { ns: "Zan.Json", doc: "JSON 序列化与解析库" },
                { ns: "Zan.IO", doc: "文件系统与流操作库" },
                { ns: "Zan.Collections", doc: "泛型集合与算法库" },
                { ns: "Zan.Threading", doc: "多线程与并发原语" },
                { ns: "Zan.Testing", doc: "单元测试断言框架" }
            ];
            const project = new Set(Array.from(workspaceIndex.values(), entry => entry.namespace).filter(Boolean));
            for (const ns of getSdk().namespaces) namespaces.push({ns,doc:"本机 SDK 与依赖包源码"});
            for (const ns of getAvailablePackages()) namespaces.push({ns,doc:"本机可用依赖包，导入后加载公开声明"});
            for (const ns of project) namespaces.push({ns, doc:"当前工程命名空间"});
            const suffix = model.getLineContent(position.lineNumber).slice(position.column - 1);
            const tail = /^[\w.\u4e00-\u9fff\u3400-\u4dbf]*/.exec(suffix)[0];
            const semicolon = /^\s*;/.test(suffix.slice(tail.length)) ? "" : ";";
            const existing = new Set(analysis.syntax.meta.imports.filter(u=>u.line !== position.lineNumber).map(u=>u.name));
            for (const item of namespaces) {
                if (existing.has(item.ns) || item.ns === analysis.syntax.meta.namespace) continue;
                pushUnique({
                    label: item.ns,
                    kind: monaco.languages.CompletionItemKind.Module,
                    detail: project.has(item.ns) ? "工程命名空间" : "Zan 命名空间",
                    documentation: { value: item.doc },
                    insertText: item.ns + semicolon,
                    sortText: "0_" + item.ns,
                    range: { ...range, endColumn: position.column + tail.length, startColumn: linePrefix.match(/^\s*(?:using|引入)\s+/)[0].length + 1 }
                });
            }
            return { suggestions };
        }

        // Case C: General identifier / snippet / stdlib / local symbol completion
        // Unqualified names resolve to the innermost local. Keep the field
        // available under this., and keep the server's explicit insertion edits.
        const kinds = monaco.languages.CompletionItemKind;
        if (analysis.scope) for (let i=suggestions.length-1;i>=0;i--) {
            const item = suggestions[i];
            if ((analysis.scope.initializing.has(item.label) && !analysis.scope.bindings.has(item.label)) ||
                (analysis.scope.bindings.has(item.label) && [kinds.Field,kinds.Property].includes(item.kind))) suggestions.splice(i,1);
        }
        // The file-wide regex list cannot identify the declaring class and
        // misses fields without an explicit access modifier. Use the scoped
        // catalog even when the surrounding expression has no known type.
        const implicitOwner=analysis.scope && resolveMembersForIdentifier(analysis.owner.name,analysis,
            analysis.scope.method.modifiers.includes('static') ? true : undefined);
        addMembers(implicitOwner,true);
        for (const sym of analysis.topSymbols) {
            if (implicitOwner && ['field','property','method'].includes(sym.kind)) continue;
            if (analysis.scope?.initializing.has(sym.name) && !analysis.scope.bindings.has(sym.name)) continue;
            if (sym.htmlOwner && (sym.htmlOwner!==analysis.owner?.name || analysis.scope?.method.modifiers.includes('static'))) continue;
            const item = pushUnique({
                label: sym.name,
                kind: mapMemberKind(monaco, sym.kind),
                detail: sym.detail || sym.kind,
                insertText: sym.name,
                sortText: "1_" + sym.name,
                range
            });
            const binding = analysis.scope?.bindings.get(sym.name);
            if (binding) {
                const doc = binding.kind === 'parameter' && analysis.scope.method.docs?.params[sym.name];
                if (doc) item.documentation = {value:escapeDoc(doc),isTrusted:false};
                if (!item.detail || sym.detail !== 'var') item.detail = sym.detail;
                item.sortText = '00_' + sym.name;
                if(fallbackStop!=null){
                    const stop=fallbackStop;
                    const use=binding.uses[tokenBoundary(binding.uses,stop)-1];
                    const last=use?.offset ?? binding.initializerEnd?.offset ?? binding.declaration.offset;
                    item.sortText='00_'+String(Math.max(0,stop-last)).padStart(10,'0')+'_'+sym.name;
                }
                if (expected && !existingParen) promote(item,variableType(sym.name,analysis),1);
            }
        }

        // 1b) Cross-file workspace classes/structs/enums/interfaces
        workspaceIndex.forEach((entry) => {
            if (!entry.classes) return;
            entry.classes.forEach((clsObj, clsName) => {
                if (!window.ZanRelations.inPartialTarget(clsObj.declaration,analysis.syntax.meta)) return;
                if (sdkClass(clsName,analysis)) return;
                if (classFiles.get(clsName)?.size > 1) {
                    const preferred = findWorkspaceClass(clsName, analysis);
                    if (preferred && preferred.path !== entry.path) return;
                }
                pushUnique({
                    label: clsName,
                    kind: monaco.languages.CompletionItemKind.Class,
                    detail: "工作区类型 (" + entry.path + ")",
                    documentation: clsObj.docs ? documentation(clsObj.docs) : { value: "定义于 `" + entry.path + "`，包含 " + clsObj.members.length + " 个成员。" },
                    insertText: clsName,
                    sortText: "1b_" + clsName,
                    range
                });
            });
        });

        // 根据当前文件的中/英文风格动态调整补全排序（双语始终均可搜索）
        const isChineseFile = typeof detectChineseStyle === "function" && detectChineseStyle(model.getValue());
        const hasCjk = s => /[\u4e00-\u9fff\u3400-\u4dbf]/.test(s);

        // 2) VS C#-style & Chinese Snippets
        for (const sn of ZAN_SNIPPETS) {
            const matchStyle = hasCjk(sn.label) === isChineseFile;
            pushUnique({
                label: sn.label,
                kind: monaco.languages.CompletionItemKind.Snippet,
                detail: sn.detail,
                documentation: { value: sn.doc },
                insertText: sn.insertText,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                sortText: (matchStyle ? "2a_" : "2b_") + sn.label,
                range
            });
        }

        // 3) Stdlib & Zan.Gui Types
        for (const name of visibleLibraryNames(analysis.syntax.meta)) {
            const entry = sdkClass(name,analysis);
            if (!entry) continue;
            const type=entry.cls.declaration;
            const suffix=type.parameters.length ? '<'+type.parameters.join(', ')+'>' : '';
            pushUnique({label:name, kind:monaco.languages.CompletionItemKind.Class,
                detail:`${entry.packageName || 'SDK'} · ${entry.namespace ? entry.namespace+'.' : ''}${name}${suffix}`,
                documentation:documentation(type.docs),insertText:name,sortText:'3_'+name,range});
        }
        for (const typeName of Object.keys(TYPE_CATALOG)) {
            if (hasSourceCatalog(typeName)) continue;
            const entry = TYPE_CATALOG[typeName];
            pushUnique({
                label: typeName,
                kind: monaco.languages.CompletionItemKind.Class,
                detail: "Zan 标准/GUI 类型",
                documentation: { value: entry.doc },
                insertText: typeName,
                sortText: "3_" + typeName,
                range
            });
        }

        // 4) Primitives & Keywords
        for (const p of ZAN_PRIMITIVES) {
            const cnAliases = EN_TO_CN_ALIASES?.[p];
            pushUnique({
                label: p,
                kind: monaco.languages.CompletionItemKind.Keyword,
                detail: cnAliases ? `内置基础类型 (${cnAliases.join("/")})` : "内置基础类型",
                insertText: p,
                sortText: (isChineseFile ? "4b_" : "4a_") + p,
                range
            });
        }
        for (const kw of ZAN_KEYWORDS) {
            const matchStyle = hasCjk(kw.label) === isChineseFile;
            const cnAliases = EN_TO_CN_ALIASES?.[kw.label];
            const detail = cnAliases ? `${kw.detail} (${cnAliases.join("/")})` : kw.detail;
            const item = pushUnique({
                label: kw.label,
                kind: monaco.languages.CompletionItemKind.Keyword,
                detail,
                documentation: { value: kw.doc },
                insertText: kw.label,
                sortText: (matchStyle ? "5a_" : "5b_") + kw.label,
                range
            });
            if (expected && !existingParen && literalType(kw.label)) promote(item,literalType(kw.label),5);
        }
        if (contextTrigger && !preferred) return {suggestions:[],suppressed:true};
        return rankedList();
    }

    function provideHover(monaco, model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;

        const line = model.getLineContent(position.lineNumber);
        const beforeWord = line.slice(0, word.startColumn - 1);
        const analysis = analyzeModel(model, position);

        // Check qualified members and implicit inherited library calls.
        const resolved = beforeWord.trimEnd().endsWith(".") ?
            receiver(memberPrefix(beforeWord,analysis,position.lineNumber),analysis) : implicitCall(analysis,position,word);
        if (resolved) {
            const {args,type} = invocationAt(analysis,position,word);
            const group = args ? callMethods(resolved,type,args,analysis) : methodGroup(resolved, word.word);
            if (args && !group.length && (type!==word.word || resolved.members.some(m=>m.name===word.word && m.parameters?.length))) return null;
            const selected = args && selectOverload(group, args);
            if (!selected && group.length > 1) {
                return { hasSourceDocs:!!resolved.sdk, range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                    contents: [{ value: "```zan\n" + group.map(m => `${m.ret} ${resolved.typeName}.${m.name}${m.sig}`).join("\n") + "\n```" }] };
            }
            const m = selected || resolved.members.find((item) => item.name === word.word);
            if (m) {
                const sig = m.kind === "method"
                    ? `${m.ret || "void"} ${resolved.typeName}.${m.name}${m.sig || "()"}`
                    : `${m.type || "object"} ${resolved.typeName}.${m.name}`;
                const contents = [{ value: "```zan\n" + sig + "\n```" }, m.docs ? documentation(m.docs) : { value: m.doc || "" }];
                if ((m.docs || m.sdk) && m.path && m.line) {
                    if (m.builtin) contents.push({value:'编译器内建 · F12 查看只读签名',isTrusted:false});
                    else contents.push({value: escapeDoc(m.path) + ' · 第 ' + m.line + ' 行', isTrusted:false});
                }
                return {
                    range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                    hasSourceDocs: !!(m.docs || m.htmlControl || m.sdk), specialized:m.specialized, contents
                };
            }
        }

        // Type catalog hover
        const unqualified=!beforeWord.trimEnd().endsWith('.') && !analysis.varTypes.has(word.word);
        const entry = unqualified && sdkClass(word.word,analysis);
        if (entry) {
            const type = entry.cls.declaration;
            const suffix = type.parameters.length ? '<'+type.parameters.join(', ')+'>' : '';
            return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),
                hasSourceDocs:true,contents:[{value:'```zan\n'+type.kind+' '+[entry.namespace,type.name].filter(Boolean).join('.')+suffix+'\n```'},
                    documentation(type.docs),{value:escapeDoc(entry.path)+' · 第 '+type.line+' 行',isTrusted:false}]};
        }
        if (unqualified && !analysis.classes.has(word.word) && !classFiles.has(word.word)) {
            const builtin=builtinClass(word.word);
            if (builtin) {
                const {args,ctor,type}=invocationAt(analysis,position,word);
                const view=ctor && args && resolveMembersForIdentifier(type,analysis);
                const selected=view && selectOverload(view.constructors,args);
                const declaration=builtin.cls.declaration;
                const suffix=declaration.parameters.length ? '<'+declaration.parameters.join(', ')+'>' : '';
                const label=selected ? view.typeName+selected.sig : declaration.name==='String' ? 'string' : declaration.name+suffix;
                return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),
                    hasSourceDocs:true,contents:[{value:codeExample(label)},{value:'编译器内建 · F12 查看只读签名',isTrusted:false}]};
            }
        }
        if (!builtinClass(word.word) && !hasSourceCatalog(word.word) && Object.hasOwn(TYPE_CATALOG, word.word)) {
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\nclass " + word.word + "\n```" },
                    { value: TYPE_CATALOG[word.word].doc }
                ]
            };
        }

        // Local variable inferred type hover
        const t = variableType(word.word, analysis);
        if (t) {
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\n" + t + " " + word.word + "\n```" },
                    { value: "当前文件局部变量 / 字段（即时类型推断）" }
                ]
            };
        }

        // Keyword & primitive bidirectional hover
        const kw = ZAN_KEYWORDS.find((k) => k.label === word.word);
        if (kw) {
            const cnAliases = EN_TO_CN_ALIASES?.[kw.label];
            const aliasNote = cnAliases ? `\n\n中文别名：${cnAliases.map(a => "`" + a + "`").join(" / ")}` : "";
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\n" + kw.label + "\n```" },
                    { value: kw.detail + " — " + kw.doc + aliasNote }
                ]
            };
        }
        if (ZAN_PRIMITIVES.includes(word.word)) {
            const cnAliases = EN_TO_CN_ALIASES?.[word.word];
            const aliasNote = cnAliases ? `\n\n中文别名：${cnAliases.map(a => "`" + a + "`").join(" / ")}` : "";
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\n" + word.word + "\n```" },
                    { value: "内置基础类型" + aliasNote }
                ]
            };
        }

        return null;
    }

    // Tokens include the current incomplete line. Locate the innermost open call
    // without treating delimiters in comments, strings or nested calls as separators.
    function provideSignatureHelp(monaco, model, position) {
        const analysis = analyzeModel(model, position);
        const tokens = analysis.syntax.tokens;
        const { text, positions, pair } = tokens;
        const end = tokenAtPosition(positions,position.lineNumber,position.column);
        let open = end - 1;
        for (; open >= 0; --open) {
            if (pair[open] < open) { open = pair[open]; continue; }
            if ([";", "{"].includes(text[open])) return null;
            if (text[open] === "(") break;
        }
        if (open < 1) return null;
        const call = callSignatures(analysis,model,open);
        if (!call) return null;
        const {name,owner} = call;
        const args = argumentsOf(tokens, open + 1, end, analysis);
        if (text[end - 1] === ",") args.push(null);
        const methods=bindMethods(call.methods,args,call.explicit,true);
        if (!methods.length) return null;
        const ties=owner?.split ? [] : null;
        const resolved = selectOverload(methods,args,true,ties);
        if (ties?.length && args.every(Boolean) && ties.every(m=>m.params.length===args.length)) return null;
        const selected = resolved || methods.find(m => m.params.length >= args.length) || methods[0];
        const signatures = methods.map(m => ({
            label: (m.ctor ? owner.typeName : (m.ret || "void") + " " + owner.typeName + "." + name) + m.sig,
            documentation: m.docs ? documentation(m.docs, false) : m.doc || "",
            parameters: m.params.map(p => ({ label: p.label || p.type + " " + p.name,
                documentation: m.docs?.params[p.name] }))
        }));
        return {
            hasSourceDocs: methods.some(m=>m.docs || m.sdk), specialized:methods.some(m=>m.specialized),
            exactOverload: methods.length > 1 && !!resolved && args.length > 0 && args.every(Boolean),
            value: { signatures, activeSignature: methods.indexOf(selected),
                activeParameter: Math.max(0, Math.min(args.length - 1, selected.params.length - 1)) },
            dispose: () => {}
        };
    }


        return {
            provideCompletions,
            provideHover,
            provideSignatureHelp
        };
    }

    window.ZanIntelliSenseProviders = { createProviders };
})();
