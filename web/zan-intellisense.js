/**
 * ZanIntelliSense — Visual Studio C#-style instant IntelliSense for Zan Language.
 * Works immediately (zero cold-start wait) and merges cleanly with zan-lsp once warmed.
 */
(function () {
    "use strict";
    const { canonKeyword, canonType, tokenize, genericSuffix, bindMethods, selectOverload, valueExpression, operatorType, groupedValue, literalType, typeRef, elementType, anglePair, hierarchy, specialize, scopedType, scopedMember } = window.ZanRelations;

    if (typeof require === "function") {
        if (!window.ZanPinyin) require("./zan-pinyin.js");
        if (!window.ZanIntelliSenseCatalog) require("./zan-intellisense-catalog.js");
        if (!window.ZanIntelliSenseDocs) require("./zan-intellisense-docs.js");
        if (!window.ZanIntelliSenseProviders) require("./zan-intellisense-providers.js");
    }
    const { ZAN_KEYWORDS, ZAN_PRIMITIVES, ZAN_SNIPPETS, CONTROL_BASE_MEMBERS, TYPE_CATALOG } = window.ZanIntelliSenseCatalog;

    // =========================================================================
    // 4. Lightweight Current-File Symbol & Type Analyzer
    // =========================================================================
    function normalizeBaseType(rawType) {
        if (!rawType) return "";
        let t = canonType(rawType.trim().replace(/\?$/, "").replace(/\[\]$/, ""));
        const lt = t.indexOf("<");
        if (lt > 0) t = t.slice(0, lt);
        if (t === "String") return "string";
        return canonType(t);
    }

    const htmlViewControlsByFile = new Map();

    function parseHtmlControlIds(html, path) {
        // Match complete attribute values, so data-id and text like title='id="x"' never become fields.
        const controls = new Map(), duplicates = new Set();
        const tags = /<!--[\s\S]*?(?:-->|$)|<(?:script|style)\b[^>]*>[\s\S]*?(?:<\/(?:script|style)\s*>|$)|<([a-z][\w-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
        const attrs = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|[^\s>]+)/g;
        let line = 1, start = 0;
        for (const match of html.matchAll(tags)) {
            if (!match[1]) continue;
            for (const attr of match[2].matchAll(attrs)) {
                if (attr[1].toLowerCase() !== 'id') continue;
                const id = attr[2] ?? attr[3];
                if (!id || !/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(id)) break;
                if (controls.has(id)) { duplicates.add(id); break; }
                const offset = match.index + 1 + match[1].length + attr.index + attr[0].length - id.length - 1;
                for (let next; (next=html.indexOf('\n',start))>=0 && next<offset;) { start=next+1; line++; }
                controls.set(id,{id,tag:match[1].toLowerCase(),path,line,column:offset-start+1});
                break;
            }
        }
        for (const id of duplicates) controls.delete(id);
        return [...controls.values()];
    }

    function lookupHtmlViewControls(target, sourcePath) {
        if (!target || !sourcePath) return [];
        const parts = sourcePath.replace(/\\/g,'/').split('/').slice(0,-1);
        for (const part of target.replace(/\\/g,'/').split('/')) {
            if (part==='.' || !part) continue;
            if (part==='..') { if (!parts.length) return []; parts.pop(); }
            else parts.push(part);
        }
        const path = parts.join('/');
        if (htmlViewControlsByFile.has(path)) return htmlViewControlsByFile.get(path);
        const same = [...htmlViewControlsByFile.keys()].filter(k=>k.toLowerCase()===path.toLowerCase());
        return same.length===1 ? htmlViewControlsByFile.get(same[0]) : [];
    }

    function analyzeSource(sourceText, syntax, sourcePath) {
        const classes = new Map();
        const varTypes = new Map();
        const topSymbols = [];
        const defs = [];
        function declare(name, kind, owner, line, column, signature = "") {
            defs.push({ name, kind, owner, line: line + 1, column: column + 1, signature });
        }

        // Mask comments without shifting line/column offsets or stripping strings in attributes.
        const lines = (sourceText || "").replace(/@"(?:""|[^"])*"|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
            token => token.startsWith("/") ? token.replace(/[^\r\n]+/g, part => " ".repeat(part.length)) : token).split(/\r?\n/);
        let currentClass = null;
        let pendingHtmlView = "";

        const htmlViewAttrRe = /\[\s*HtmlView\s*\(\s*["']([^"']+)["']\s*\)\s*\]/;
        const classRe = /^\s*(?:(?:public|private|protected|internal|static|abstract|sealed|partial|公开|私有|保护|内部|静态|抽象|密封)\s+)*(?:class|struct|interface|enum|类|结构体|接口|枚举)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)(?:\s*:\s*([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>]*))?/;
        const methodRe = /^\s*(?:(?:public|private|protected|internal|公开|私有|保护|内部)\s+)?(?:(?:static|静态)\s+)?(?:(?:virtual|override|abstract|async|虚拟|重写|抽象|异步)\s+)?([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>\[\]\?]*)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\s*\(([^)]*)\)/;
        const fieldRe = /^\s*(?:public|private|protected|internal|公开|私有|保护|内部)\s+(?:(?:static|静态)\s+)?(?:(?:readonly|const|只读|常量)\s+)?([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>\[\]\?]*)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\s*(?:=|;|\{)/;
        const localDeclRe = /(?:^|[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>\[\]\?]*)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\s*=\s*(\S.*?);/;
        const newExprRe = /(?:^|[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])(?:new|新建)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>\[\]]*)\s*\(/;
        const staticCreateRe = /(?:^|[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\.Create\s*\(/;

        const controlKeywords = new Set(["if", "for", "foreach", "while", "switch", "catch", "return", "else", "using", "new"]);

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Masked comments can be hundreds of KB. Avoid scanning blank lines for
            // declarations and keep optional modifiers free of adjacent whitespace runs.
            if (!/\S/.test(line)) continue;

            const hv = htmlViewAttrRe.exec(line);
            if (hv && hv[1]) {
                pendingHtmlView = hv[1].trim();
            }

            const cm = classRe.exec(line);
            if (cm) {
                currentClass = cm[1];
                const keyword = /(?:^|\s)(class|struct|interface|enum|类|结构体|接口|枚举)\s+/.exec(line);
                if (keyword) declare(currentClass, canonKeyword(keyword[1]), null, i, keyword.index + keyword[0].length);
                const baseType = cm[2] ? normalizeBaseType(cm[2]) : "";
                if (!classes.has(currentClass)) {
                    classes.set(currentClass, { members: [], baseType: baseType, htmlView: pendingHtmlView });
                } else {
                    const existingCls = classes.get(currentClass);
                    if (baseType && !existingCls.baseType) existingCls.baseType = baseType;
                    if (pendingHtmlView && !existingCls.htmlView) existingCls.htmlView = pendingHtmlView;
                }
                const clsObj = classes.get(currentClass);
                if (clsObj.htmlView) {
                    const ctrls = lookupHtmlViewControls(clsObj.htmlView,sourcePath);
                    ctrls.forEach((c) => {
                        varTypes.set(c.id, "Control");
                        if (!clsObj.members.some((m) => m.name === c.id)) {
                            clsObj.members.push({
                                name:c.id, path:c.path, line:c.line, column:c.column, htmlControl:true,
                                owner:currentClass, modifiers:[], kind:"field",
                                type: "Control",
                                doc: "[HtmlView] " + c.path + " · 第 " + c.line + " 行 · <" + c.tag + " id=\"" + c.id + "\"> 绑定控件"
                            });
                            topSymbols.push({ name: c.id, htmlOwner:currentClass, kind: "field", detail: "Control (<" + c.tag + "#" + c.id + ">)", type: "Control" });
                        }
                    });
                }
                if (clsObj.baseType && TYPE_CATALOG[clsObj.baseType] && !hasSourceCatalog(clsObj.baseType)) {
                    TYPE_CATALOG[clsObj.baseType].members.forEach((bm) => {
                        if (!clsObj.members.some((m) => m.name === bm.name)) {
                            clsObj.members.push(bm);
                        }
                    });
                }
                pendingHtmlView = "";
                topSymbols.push({ name: currentClass, kind: "class", detail: "当前文件类型" });
                continue;
            }

            const mm = methodRe.exec(line);
            if (mm && mm[2] !== currentClass && !controlKeywords.has(canonKeyword(mm[1])) && !controlKeywords.has(canonKeyword(mm[2]))) {
                const retType = canonType(mm[1]);
                const mName = mm[2];
                const paramsRaw = (mm[3] || "").trim();
                declare(mName, "method", currentClass, i, line.slice(0, line.indexOf("(")).lastIndexOf(mName), "(" + paramsRaw + ")");
                const member = {
                    name: mName, line: i + 1,
                    kind: "method",
                    sig: "(" + paramsRaw + ")",
                    ret: retType,
                    doc: (currentClass ? currentClass + "." : "") + mName + "(" + paramsRaw + ") -> " + retType
                };
                if (currentClass && classes.has(currentClass)) {
                    classes.get(currentClass).members.push(member);
                }
                topSymbols.push({ name: mName, kind: "method", detail: retType + " " + mName + "(" + paramsRaw + ")", type: retType });

                // Register parameter types for local completion
                if (paramsRaw) {
                    paramsRaw.split(",").forEach((p) => {
                        const parts = p.trim().split(/\s+/);
                        if (parts.length >= 2) {
                            const pName = parts[parts.length - 1];
                            const pType = normalizeBaseType(parts[parts.length - 2]);
                            if (/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf]/.test(pName) && pType) {
                                varTypes.set(pName, pType);
                            }
                        }
                    });
                }
                continue;
            }

            const fm = fieldRe.exec(line);
            if (fm && !controlKeywords.has(canonKeyword(fm[1])) && !controlKeywords.has(canonKeyword(fm[2]))) {
                const rawFieldType = canonType(fm[1]);
                const fType = normalizeBaseType(rawFieldType);
                const fName = fm[2];
                const kind = fm[0].endsWith("{") ? "property" : "field";
                declare(fName, kind, currentClass, i, fm[0].lastIndexOf(fName));
                varTypes.set(fName, fType);
                if (currentClass && classes.has(currentClass)) {
                    const rawMods = fm[0].match(/(?:^|\s)(?:private|protected|public|internal|static|const|私有|保护|公开|内部|静态|常量)(?=\s)/g) || [];
                    classes.get(currentClass).members.push({
                        name: fName, line: i + 1,
                        kind, owner: currentClass, modifiers: rawMods.map(m => canonKeyword(m.trim())),
                        type: rawFieldType,
                        doc: currentClass + (kind === "property" ? " 属性 (" : " 成员字段 (") + fm[1] + ")"
                    });
                }
                topSymbols.push({ name: fName, kind, detail: fm[1], type: fType });
                continue;
            }

            const lm = localDeclRe.exec(line);
            if (lm && !controlKeywords.has(canonKeyword(lm[1])) && !controlKeywords.has(canonKeyword(lm[2]))) {
                let declaredType = lm[1];
                const varName = lm[2];
                const rhs = lm[3] || "";
                const declKw = canonKeyword(declaredType);
                if (declKw === "var" || declKw === "let") {
                    const nm = newExprRe.exec(rhs);
                    const sc = staticCreateRe.exec(rhs);
                    if (nm) declaredType = nm[1];
                    else if (sc) declaredType = sc[1];
                    else if (/^\s*"/.test(rhs)) declaredType = "string";
                    else if (/^\s*(?:true|false|真|假)(?![A-Za-z0-9_\u4e00-\u9fff])/.test(rhs)) declaredType = "bool";
                    else if (/^\s*\d+\.\d+/.test(rhs)) declaredType = "double";
                    else if (/^\s*\d+/.test(rhs)) declaredType = "int";
                }
                const normType = normalizeBaseType(declaredType);
                if (normType && normType !== "var" && normType !== "let") {
                    varTypes.set(varName, normType);
                    topSymbols.push({ name: varName, kind: "variable", detail: declaredType, type: normType });
                }
            }
        }

        // Fill in compact and multiline declarations that the line-oriented catalog misses.
        const declared = new Set(defs.map(d => d.line + ":" + d.column));
        for (const type of syntax?.types || []) {
            if (!declared.has(type.line + ":" + type.column)) {
                const { name, kind, line, column } = type;
                defs.push({ name, kind, line, column, owner: null, signature: "" });
            }
            if (!classes.has(type.name)) classes.set(type.name, { members: [], baseType: type.parents[0] || "" });
            const cls = classes.get(type.name);
            cls.docs = type.docs;
            cls.declaration = type;
            cls.baseType = type.parents[0] || cls.baseType;
            const members = cls.members;
            cls.constructors ||= [];
            for (const field of type.fieldDefs) {
                if (declared.has(field.line + ":" + field.column)) {
                    const member = members.find(m => m.line === field.line && m.name === field.name);
                    if (member) Object.assign(member,{docs:field.docs,type:field.type,column:field.column,modifiers:field.modifiers});
                    continue;
                }
                const { name, kind, owner, line, column } = field;
                defs.push({ name, kind, owner, line, column, signature: "" });
                members.push(field);
            }
            for (const method of type.methods) {
                if (method.ctor) {
                    if (method.modifiers.includes("static")) continue;
                    cls.constructors.push({ ...method, sig: "(" + method.params.map(p => p.label).join(", ") + ")" });
                    continue;
                }
                if (declared.has(method.line + ":" + method.column)) {
                    const member = members.find(m => m.line === method.line && m.name === method.name);
                    if (member) Object.assign(member, { params: method.params, ret: method.ret, column: method.column, docs: method.docs, owner: type.name, modifiers: method.modifiers, sig:'('+method.params.map(p=>p.label).join(', ')+')' });
                    continue;
                }
                const sig = genericSuffix(method.parameters) + "(" + method.params.map(p => p.label).join(", ") + ")";
                const { name, kind, line, column, owner, ret } = method;
                defs.push({ name, kind, owner, line, column, signature: sig });
                members.push({ name, kind, ret, sig, owner, line, column, parameters:method.parameters, modifiers: method.modifiers, params: method.params, docs: method.docs, doc: owner + "." + name + sig });
            }
        }
        return { classes, varTypes, topSymbols, defs, syntax };
    }

    const workspaceIndex = new Map(), htmlSources = new Map(), cssSources = new Map(), classFiles = new Map();

    function resolveRelativePath(basePath, target) {
        if (!target) return "";
        const normTarget = String(target).replace(/\\/g, "/").trim();
        if (/^(\/|[A-Za-z]:\/)/.test(normTarget)) return normTarget;
        const parts = String(basePath || "").replace(/\\/g, "/").split("/").slice(0, -1);
        for (const part of normTarget.split("/")) {
            if (part === "." || !part) continue;
            if (part === "..") { if (parts.length) parts.pop(); }
            else parts.push(part);
        }
        return parts.join("/");
    }

    function parseCssClasses(css, path) {
        const src = String(css || "");
        const masked = src.replace(/\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/g,
            tok => tok.replace(/[^\r\n]/g, " "));
        const found = new Map();
        let line = 1, lineStart = 0;
        const re = /(?:^|[^A-Za-z0-9_\-\u4e00-\u9fff])\.([A-Za-z_\u4e00-\u9fff][A-Za-z0-9_\-\u4e00-\u9fff]*)/g;
        let m;
        while ((m = re.exec(masked)) !== null) {
            const name = m[1];
            const dotIdx = m.index + m[0].length - name.length - 1;
            const nextBrace = masked.indexOf("{", dotIdx + name.length + 1);
            if (nextBrace < 0) continue;
            const between = masked.slice(dotIdx + name.length + 1, nextBrace);
            if (between.includes(";") || between.includes("}")) continue;
            if (found.has(name)) continue;
            for (let next; (next = src.indexOf("\n", lineStart)) >= 0 && next < dotIdx;) { lineStart = next + 1; line++; }
            found.set(name, { name, path, line, column: dotIdx - lineStart + 1 });
        }
        return [...found.values()];
    }

    // Publish one complete SDK snapshot. A partial download must never make a
    // conflicting name look unique. SDK declarations do not enter the project graph.
    const sdkKey = path => path.replace(/\\/g,'/').toLowerCase();
    let standardLibrary, sdk = {files:new Map(),delegates:new Map(),types:new Map(),namespaces:new Set(),byNamespace:new Map()};
    let packages = [], availablePackages = new Set();
    const packageFallback = new Map([
        ['JsonValue','Zan.Json'],['HttpClient','Zan.Net'],['Form','Zan.Gui.Markup'],
        ...'Signal App Control Label Button TextBox CheckBox Panel ComboBox ListBox ProgressBar'.split(' ').map(name=>[name,'Zan.Gui'])
    ]);
    const hasSourceCatalog = name => sdk.types.has(name) || availablePackages.has(packageFallback.get(name));

    function rebuildLibraryIndex() {
        const files=new Map(),delegates=new Map(),types=new Map(),namespaces=new Set(),byNamespace=new Map();
        for (const library of [standardLibrary,...packages]) {
            if (!library) continue;
            for (const [key,file] of library.files) files.set(key,file);
            for (const d of library.delegates || []) {
                if (!delegates.has(d.name)) delegates.set(d.name,[]);
                delegates.get(d.name).push(d);
            }
            for (const [name,entries] of library.types) {
                if (!types.has(name)) types.set(name,[]);
                types.get(name).push(...entries);
                for (const {namespace} of entries) {
                    if (namespace) namespaces.add(namespace);
                    if (!byNamespace.has(namespace)) byNamespace.set(namespace,new Set());
                    byNamespace.get(namespace).add(name);
                }
            }
        }
        sdk={files,delegates,types,namespaces,byNamespace};
        catalogRevision++;
        window.ZanRelations?.librariesChanged?.();
    }

    function setPackageIndexes(names,indexes) {
        availablePackages = new Set(names);
        packages = Array.from(indexes);
        rebuildLibraryIndex();
    }

    function workspaceImports() {
        const imports=new Set();
        for (const entry of workspaceIndex.values()) {
            if (entry.namespace) imports.add(entry.namespace);
            for (const item of entry.imports || []) imports.add(item.name);
        }
        return imports;
    }

    function visibleLibraryNames(meta) {
        const names=new Set();
        for (const ns of ['',meta.namespace,...meta.imports.map(u=>u.name)]) {
            for (const name of sdk.byNamespace.get(ns) || []) names.add(name);
        }
        return names;
    }

    // Blank inactive lines, retaining UTF-16 offsets, CRLF and the original file for F12.
    // Only evaluate the simple flag expressions used by the desktop standard library.
    function sdkSourceForHost(source,host) {
        if (!host || !source.includes('#if')) return source;
        const [os,arch] = host.toUpperCase().split('-');
        const cpu = arch==='X64' ? 'X86_64' : arch;
        const flags = new Set([os,cpu,'ARCH_'+cpu]);
        if (os==='MACOS') flags.add('APPLE');
        const stack = [];
        let active = true;
        return source.replace(/[^\r\n]+/g,line=>{
            const directive = /^\s*#(if|elif|else|endif)\b(.*)$/.exec(line);
            if (directive) {
                const [,kind,expr] = directive;
                if (kind==='if') stack.push({parent:active,taken:false});
                const frame = stack.at(-1);
                if (!frame) return ' '.repeat(line.length);
                if (kind==='endif') active = stack.pop().parent;
                else {
                    const condition = expr.split('//')[0].replace(/\s/g,'');
                    if (kind!=='else' && !/^!?\w+(?:(?:&&|\|\|)!?\w+)*$/.test(condition)) frame.taken=true;
                    active = frame.parent && !frame.taken && (kind==='else' || condition.split('||').some(group=>
                        group.split('&&').every(term=>term.startsWith('!') ? !flags.has(term.slice(1)) : flags.has(term))));
                    frame.taken ||= active;
                }
            }
            return !directive && active ? line : ' '.repeat(line.length);
        });
    }

    function createSdkIndex(host,packageName='') {
        const files = new Map(), types = new Map(), delegates=[];
        let members = 0, declarations = 0;
        function add(path,source) {
            if (files.has(sdkKey(path))) return;
            const syntax = window.ZanRelations.parseDeclarations(path,sdkSourceForHost(source,host));
            files.set(sdkKey(path),{path,source,packageName,meta:syntax.meta});
            for (const d of syntax.delegates) if (!d.owner && d.public) delegates.push(d);
            for (const type of syntax.types) {
                if (!type.modifiers.includes('public')) continue;
                const {name,namespace} = type;
                if (!types.has(name)) types.set(name,[]);
                const entries = types.get(name);
                const partial = type.modifiers.includes('partial');
                let entry = partial && entries.find(e=>e.namespace===namespace && e.partial &&
                    e.cls.declaration.parameters.join()===type.parameters.join());
                if (!entry) {
                    const cls = {members:[],constructors:[],hidden:new Set()};
                    entry = {path,namespace,partial,cls,sdk:true,packageName};
                    entries.push(entry);
                    declarations++;
                }
                const cls = entry.cls;
                if (!cls.declaration || path.endsWith('/'+name+'.zan')) {
                    entry.path = path;
                    cls.declaration = type;
                    cls.docs = type.docs;
                    cls.meta = syntax.meta;
                }
                for (const m of [...type.fieldDefs,...type.methods]) {
                    if (!m.modifiers.includes('public') && (type.kind!=='interface' ||
                        m.modifiers.some(x=>['private','protected','internal'].includes(x)))) {
                        cls.hidden.add(m.name);
                        continue;
                    }
                    if (m.ctor && m.modifiers.includes('static')) continue;
                    if (m.params) m.sig = genericSuffix(m.parameters)+'(' + m.params.map(p=>p.label).join(', ') + ')';
                    m.sdk = true;
                    (m.ctor ? cls.constructors : cls.members).push(m);
                    members++;
                }
            }
        }
        const snapshot=()=>({packageName,files,types,delegates,stats:{files:files.size,types:declarations,members}});
        return {add,snapshot,publish() {
            standardLibrary = snapshot();
            rebuildLibraryIndex();
            return standardLibrary.stats;
        }};
    }

    function visibleIn(namespace,meta) {
        return !namespace || namespace===meta?.namespace || meta?.imports.some(u=>u.name===namespace);
    }

    function sdkClass(name,analysis,meta=analysis.syntax.meta) {
        const entries = sdk.types.get(name);
        if (!entries) return null;
        if (meta===analysis.syntax.meta && (analysis.classes.has(name) ||
            [...(classFiles.get(name) || [])].some(entry=>visibleIn(entry.namespace,meta)))) return null;
        const same = entries.filter(e=>e.namespace===meta.namespace);
        const candidates = same.length ? same : entries.filter(e=>visibleIn(e.namespace,meta));
        return candidates.length===1 ? candidates[0] : null;
    }

    // Parse the compiler's public signatures once. Their virtual documents are
    // independent of SDK/package refreshes and never enter workspace indexing.
    const intrinsicNames=new Map([['string','String'],['int','Int32'],['long','Int64'],['double','Double'],['bool','Boolean']]);
    const builtins = (()=>{
        const index=createSdkIndex('', '编译器内建');
        for (const source of window.ZanBuiltinSignatures) {
            const name=/public (?:static )?class (\w+)/.exec(source)[1];
            index.add(`zan-builtin:/${name}.zan`,source);
        }
        const snapshot=index.snapshot();
        const docs={
            Console:{WriteLine:'输出到控制台并换行',Write:'输出到控制台',ReadLine:'读取一行文本',Clear:'清空控制台'},
            Convert:{ToInt32:'转换为 int',ToInt64:'转换为 long',ToDouble:'转换为 double',ToString:'转换为字符串'},
            Queue:{Enqueue:'添加到队尾',Dequeue:'取出队首元素',Peek:'查看队首元素'},
            Stack:{Push:'将元素压入栈顶',Pop:'取出栈顶元素',Peek:'查看栈顶元素'},
            String:{Length:'字符串长度',Contains:'判断是否包含指定子串或字符',StartsWith:'判断是否以指定前缀开头',EndsWith:'判断是否以指定后缀结尾',
                IndexOf:'查找首次出现的索引，未找到返回 -1',LastIndexOf:'查找最后出现的索引，未找到返回 -1',Substring:'从指定位置截取子串',
                Replace:'替换所有匹配项',Trim:'移除首尾空白或指定字符',TrimStart:'移除开头的空白字符',TrimEnd:'移除末尾的空白字符',
                ToLower:'转为小写',ToUpper:'转为大写',Split:'按分隔符拆分为字符串列表',Join:'用分隔符连接字符串列表或数组'},
            StringBuilder:{Append:'追加内容并返回当前构建器',AppendLine:'追加内容及换行并返回当前构建器',
                Clear:'清空缓冲区',Length:'当前长度',ToString:'导出最终字符串'},
            List:{Count:'当前元素数量',Add:'向末尾添加一个元素',AddRange:'将列表或数组中的元素追加到末尾',Remove:'移除首个匹配元素',
                RemoveAt:'按索引移除元素',Contains:'检查是否包含指定元素',Clear:'清空所有元素',Sort:'原地排序',ToArray:'将元素复制到新数组'},
            Dictionary:{Count:'键值对数量',Add:'插入键值对',ContainsKey:'检查键是否存在',Remove:'按键移除条目',Clear:'清空字典',
                Keys:'所有键的集合',Values:'所有值的集合',TryAdd:'键不存在时添加，返回是否添加成功',TryGetValue:'按键查找，通过 out 参数返回值，返回是否找到'}
        };
        for (const file of snapshot.files.values()) file.builtin=true;
        for (const [name,[entry]] of snapshot.types) {
            entry.builtin=true;
            const cls=entry.cls;
            const key=name==='String'?'string':name;
            const catalog=TYPE_CATALOG[key] ??= {doc:'Zan 编译器内建类型 '+name};
            catalog.members=cls.members;
            for (const m of [...cls.members,...cls.constructors]) m.builtin=true;
            const help=docs[name] || {Parse:'解析字符串',TryParse:'尝试解析字符串并写入结果',ToString:'转换为字符串'};
            for (const m of cls.members) m.doc=help[m.name];
        }
        return snapshot;
    })();
    function builtinClass(name) {
        if (hasSourceCatalog(name)) return null;
        return builtins.types.get(intrinsicNames.get(name) || name)?.[0];
    }
    function libraryType(name,meta) {
        return sdkClass(name,{syntax:{meta},classes:new Map()}) || builtinClass(name);
    }

    // Resolve from the API declaration's imports, never the consumer's imports.
    function sdkDelegate(raw,meta) {
        const ref=typeRef(raw);
        if (!meta || !ref || ref.args.length || sdk.types.has(ref.name)) return null;
        const all=(sdk.delegates.get(ref.name) || []).filter(d=>!d.parameters.length);
        const same=all.filter(d=>d.namespace===meta.namespace);
        const choices=same.length ? same : all.filter(d=>visibleIn(d.namespace,meta));
        return choices.length===1 ? choices[0] : null;
    }
    function parameterDelegate(m,i,analysis) {
        const raw=m.params[i]?.type;
        if (m.sdk) return sdkDelegate(raw,sdk.files.get(sdkKey(m.path))?.meta);
        if (!raw || !analysis) return null;
        return window.ZanRelations.delegateFor(raw,m.owner,m.path || analysis.syntax,analysis.path);
    }

    function uniqueLibraryType(name,meta) {
        return sdk.types.get(name)?.length>1 ? null : libraryType(name,meta);
    }
    function libraryMembers(raw,meta) {
        const ref=typeRef(raw);
        if (!ref) return null;
        const entry=libraryType(ref.name,meta);
        if (!entry || entry.cls.declaration.parameters.length!==ref.args.length) return null;
        return resolveMembersForIdentifier(raw,{syntax:{meta},classes:new Map()});
    }

    function forgetClasses(entry) {
        if (!entry) return;
        for (const name of entry.classes.keys()) {
            const files = classFiles.get(name);
            files.delete(entry);
            if (!files.size) classFiles.delete(name);
        }
    }

    // Digest and text share a lifetime. Editing, eviction or switching workspaces
    // must never let the server validate a different buffer with an old digest.
    function indexedSource(path) {
        if (/\.html?$/i.test(path)) return htmlSources.get(path);
        if (/\.css$/i.test(path)) return cssSources.get(path);
        return workspaceIndex.get(path);
    }

    function indexWorkspaceFile(filePath, sourceText, digest) {
        if (!filePath || typeof sourceText !== "string") return;
        const normPath = String(filePath).replace(/\\/g, "/");
        if (/\.html?$/i.test(normPath)) {
            const previous = htmlSources.get(normPath);
            if (previous?.source === sourceText) {
                if (digest) previous.digest = digest;
                return;
            }
            htmlSources.set(normPath, {source:sourceText,digest});
            catalogRevision++;
            htmlViewControlsByFile.set(normPath, parseHtmlControlIds(sourceText,normPath));
            return;
        }
        if (/\.css$/i.test(normPath)) {
            const previous = cssSources.get(normPath);
            if (previous?.source === sourceText) {
                if (digest) previous.digest = digest;
                return;
            }
            cssSources.set(normPath, {source:sourceText,digest,classes:parseCssClasses(sourceText,normPath)});
            return;
        }
        const previous = workspaceIndex.get(normPath);
        if (previous?.source === sourceText) {
            if (digest) previous.digest = digest;
            else digest = previous.digest;
        }
        if (previous?.source === sourceText && previous.catalogRevision === catalogRevision &&
            window.ZanRelations?.sourceOf(normPath) === sourceText) return;
        const parsed = analyzeSource(sourceText, window.ZanRelations?.update(normPath, sourceText),normPath);
        const defs = parsed.defs.map(d => ({ ...d, path: normPath }));
        const entry = { path: normPath, target:parsed.syntax?.meta.target, namespace: parsed.syntax?.meta.namespace, imports:parsed.syntax?.meta.imports, classes: parsed.classes, defs, source:sourceText, digest, catalogRevision };
        entry.search = searchDeclarations(parsed.syntax, normPath);
        forgetClasses(previous);
        workspaceIndex.set(normPath, entry);
        for (const name of entry.classes.keys()) {
            if (!classFiles.has(name)) classFiles.set(name, new Set());
            classFiles.get(name).add(entry);
        }
    }

    // Use the lexical declarations, not the line-based completion fallbacks. The latter
    // also see incomplete lines and can mistake text in verbatim strings for members.
    function searchDeclarations(syntax, path) {
        const rows = [], namespace = syntax.meta.namespace;
        function add(symbol, kind = symbol.kind, ownerGeneric = '') {
            const {name, owner, line, column, offset, params, parameters} = symbol;
            const plain = [namespace,owner,name].filter(Boolean).join('.');
            const qualified = ownerGeneric ? [namespace,owner+ownerGeneric,name].filter(Boolean).join('.') : plain;
            const generic = parameters?.length ? '<'+parameters.join(', ')+'>' : '';
            const signature = generic + (params ? '('+params.map(p=>p.label).join(', ')+')' : '');
            const types = params && '('+params.map(p=>p.type).join(', ')+')';
            const group = kind==='constructor' ? 'method' : ['method','property','field'].includes(kind) ? kind : 'type';
            const identity = [kind,qualified,ownerGeneric,generic,types].join('|');
            const item = {path, name, namespace, owner:owner || null, kind, group, qualified, signature,
                type:kind==='constructor' ? '' : symbol.ret || symbol.type || '', line, column, offset, identity};
            rows.push({item, ownerGeneric, full:plain.toLowerCase(), simple:name.toLowerCase(),
                initials:name.replace(/[^A-Z0-9]/g,'').toLowerCase(),
                pinyinInitials:window.ZanPinyin?.initialsList(name) || [],
                generic:compact(generic),
                types:params && compact(types), labels:params && compact(signature.slice(generic.length))});
        }
        const parameters=new Map();
        for (const type of syntax.types) {
            add(type);
            const generic=type.parameters.length ? '<'+type.parameters.join(',')+'>' : '';
            if (generic) parameters.set(type.name,generic);
            for (const field of type.fieldDefs) add(field,field.kind,generic);
            for (const method of type.methods) add(method,method.ctor ? 'constructor' : 'method',generic);
        }
        for (const d of syntax.delegates) add(d,'delegate',parameters.get(d.owner));
        for (const d of syntax.searchOnly) add(d,d.kind,parameters.get(d.owner));
        const seen=new Map();
        for (const {item} of rows) {
            const previous=seen.get(item.identity);
            if (previous) item.ambiguous=previous.ambiguous=true;
            seen.set(item.identity,item);
        }
        return rows.sort((a,b)=>a.item.offset-b.item.offset);
    }

    function compact(value) {
        return value.trim().toLowerCase().replace(/\s*([<>,.()\[\]?])\s*/g,'$1').replace(/\s+/g,' ');
    }

    function searchSymbols(query, limit = 80, group = '') {
        const term=compact(query), paren=term.indexOf('(');
        const prefix=paren<0 ? term : term.slice(0,paren);
        const ownerGeneric=prefix.match(/<[^<>]+>(?=\.)/)?.[0];
        const head=ownerGeneric ? prefix.replace(ownerGeneric,'') : prefix;
        const angle=head.indexOf('<'), q=angle<0 ? head : head.slice(0,angle);
        const generic=angle<0 ? '' : head.slice(angle), args=paren<0 ? '' : term.slice(paren);
        const exact=args.endsWith(')'), qualified=q.includes('.');
        const matches=[];
        for (const entry of workspaceIndex.values()) {
            for (const row of entry.search) {
                const {item,full,simple}=row;
                if (group && item.group!==group) continue;
                if (ownerGeneric && row.ownerGeneric.toLowerCase()!==ownerGeneric) continue;
                if (generic && !row.generic.startsWith(generic)) continue;
                if (args && !(exact ? row.types===args || row.labels===args :
                    row.types?.startsWith(args) || row.labels?.startsWith(args))) continue;
                let rank;
                if (qualified && full===q) rank=-2;
                else if (!q || simple===q || full===q || full.endsWith('.'+q)) rank=0;
                else if (item.kind==='constructor' && args && (full.slice(0,-simple.length-1)===q || item.owner.toLowerCase()===q)) rank=1;
                else if (exact) continue;
                else if (simple.startsWith(q)) rank=2;
                else if (qualified && (full.startsWith(q) || full.includes('.'+q))) rank=3;
                else if (simple.includes(q)) rank=4;
                else if (row.initials.startsWith(q) || row.pinyinInitials?.some(p => p.startsWith(q))) rank=5;
                else if (!qualified && (full.includes(q) || row.pinyinInitials?.some(p => p.includes(q)))) rank=6;
                else continue;
                const exactCase=rank<=0 && (item.name===query || item.qualified===query || item.qualified.endsWith('.'+query));
                matches.push({rank:exactCase?rank-1:rank,item});
            }
        }
        return matches.sort((a,b)=>a.rank-b.rank || a.item.qualified.localeCompare(b.item.qualified) ||
            a.item.path.localeCompare(b.item.path) || a.item.offset-b.item.offset).slice(0,limit).map(m=>m.item);
    }

    // A delayed disk read may have moved a declaration. Only relocate across
    // snapshots if both the original and current signature identify a single row.
    function resolveSearchSymbol(item) {
        const rows=workspaceIndex.get(item.path)?.search;
        if (!rows) return null;
        const same=rows.filter(r=>r.item.identity===item.identity);
        return same.find(r=>r.item===item)?.item || (same.length===1 && !item.ambiguous ? same[0].item : null);
    }

    function removeWorkspaceFile(filePath) {
        if (!filePath) return;
        const norm = String(filePath).replace(/\\/g, "/");
        forgetClasses(workspaceIndex.get(norm));
        workspaceIndex.delete(norm);
        window.ZanRelations?.remove(norm);
        htmlSources.delete(norm);
        cssSources.delete(norm);
        if (htmlViewControlsByFile.delete(norm)) catalogRevision++;
    }

    function retainWorkspaceFiles(paths) {
        const keep = new Set(paths.map(p => p.replace(/\\/g, '/')));
        for (const index of [workspaceIndex, htmlSources, cssSources]) {
            for (const path of index.keys()) if (!keep.has(path)) removeWorkspaceFile(path);
        }
    }

    function clearWorkspaceIndex() {
        htmlSources.clear();
        cssSources.clear();
        workspaceIndex.clear();
        classFiles.clear();
        window.ZanRelations?.clear();
        htmlViewControlsByFile.clear();
        catalogRevision++;
    }

    function findHtmlViewHost(htmlPath) {
        if (!htmlPath) return null;
        const target = String(htmlPath).replace(/\\/g, "/");
        const targetLow = target.toLowerCase();
        for (const entry of workspaceIndex.values()) {
            for (const [className, cls] of entry.classes.entries()) {
                if (!cls.htmlView) continue;
                const resolved = resolveRelativePath(entry.path, cls.htmlView);
                if (resolved === target || resolved.toLowerCase() === targetLow) {
                    return { zanPath: entry.path, className, cls, entry };
                }
            }
        }
        const stemZan = target.replace(/\.html?$/i, ".zan");
        const stemLow = stemZan.toLowerCase();
        for (const entry of workspaceIndex.values()) {
            if (entry.path === stemZan || entry.path.toLowerCase() === stemLow) {
                const first = entry.classes.entries().next().value;
                if (first) return { zanPath: entry.path, className: first[0], cls: first[1], entry };
                return { zanPath: entry.path, className: "", cls: null, entry };
            }
        }
        return null;
    }

    function getHtmlControls(htmlPath, liveHtml) {
        if (!htmlPath) return [];
        const norm = String(htmlPath).replace(/\\/g, "/");
        if (typeof liveHtml === "string") return parseHtmlControlIds(liveHtml, norm);
        if (htmlViewControlsByFile.has(norm)) return htmlViewControlsByFile.get(norm);
        const low = norm.toLowerCase();
        for (const [k, v] of htmlViewControlsByFile.entries()) {
            if (k.toLowerCase() === low) return v;
        }
        return [];
    }

    function getHtmlLinkedCssPaths(htmlPath, liveHtml) {
        if (!htmlPath) return [];
        const norm = String(htmlPath).replace(/\\/g, "/");
        const src = typeof liveHtml === "string" ? liveHtml : (htmlSources.get(norm)?.source || "");
        const out = [];
        const seen = new Set();
        const add = p => {
            if (!p) return;
            const k = p.toLowerCase();
            if (seen.has(k)) return;
            seen.add(k);
            out.push(p);
        };
        const linkRe = /<link\b[^>]*\bhref\s*=\s*(?:"([^"]+\.css)"|'([^']+\.css)')/gi;
        let m;
        while ((m = linkRe.exec(src)) !== null) {
            const href = (m[1] || m[2] || "").trim();
            if (href && !/^https?:/i.test(href)) add(resolveRelativePath(norm, href));
        }
        const sameStem = norm.replace(/\.html?$/i, ".css");
        for (const k of cssSources.keys()) {
            if (k.toLowerCase() === sameStem.toLowerCase()) add(k);
        }
        return out;
    }

    function getCssClasses(cssPaths) {
        const results = [];
        const seen = new Set();
        const addFrom = entry => {
            if (!entry?.classes) return;
            for (const c of entry.classes) {
                const k = c.name + "@" + c.path;
                if (seen.has(k)) continue;
                seen.add(k);
                results.push(c);
            }
        };
        if (Array.isArray(cssPaths) && cssPaths.length) {
            for (const p of cssPaths) {
                const low = String(p).replace(/\\/g, "/").toLowerCase();
                for (const [k, entry] of cssSources.entries()) {
                    if (k.toLowerCase() === low) addFrom(entry);
                }
            }
        }
        if (!results.length) {
            for (const entry of cssSources.values()) addFrom(entry);
        }
        return results;
    }

    function findHtmlForCss(cssPath) {
        if (!cssPath) return [];
        const norm = String(cssPath).replace(/\\/g, "/");
        const low = norm.toLowerCase();
        const matched = [];
        const seen = new Set();
        for (const [hp, hEntry] of htmlSources.entries()) {
            const linked = getHtmlLinkedCssPaths(hp, hEntry.source);
            if (linked.some(p => p.toLowerCase() === low)) {
                seen.add(hp.toLowerCase());
                matched.push(hp);
            }
        }
        const sameStem = norm.replace(/\.css$/i, ".html");
        for (const hp of htmlSources.keys()) {
            if (hp.toLowerCase() === sameStem.toLowerCase() && !seen.has(hp.toLowerCase())) {
                matched.push(hp);
            }
        }
        return matched;
    }

    function workspaceClass(entry,name) {
        if (entry.catalogRevision!==catalogRevision && (entry.source.includes('HtmlView') ||
            [...entry.classes.values()].some(c=>hasSourceCatalog(c.baseType)))) {
            entry.classes = analyzeSource(entry.source,window.ZanRelations.update(entry.path,entry.source),entry.path).classes;
            entry.catalogRevision = catalogRevision;
        }
        return {cls:entry.classes.get(name),path:entry.path,meta:entry};
    }

    function findWorkspaceClass(typeName, analysis) {
        if (!typeName) return null;
        const meta = analysis?.syntax?.meta;
        const dot = typeName.lastIndexOf('.');
        const namespace = dot < 0 ? null : typeName.slice(0,dot);
        if (namespace) typeName = typeName.slice(dot+1);
        let best = null, score = -1, ambiguous = false;
        for (const entry of classFiles.get(typeName) || []) {
            if (namespace && entry.namespace !== namespace) continue;
            const type=entry.classes.get(typeName).declaration;
            if (!window.ZanRelations.inPartialTarget(type,meta)) continue;
            const parts=window.ZanRelations.classParts(type);
            if (parts && (parts[0]!==type || (!namespace && !visibleIn(type.namespace,meta)))) continue;
            const priority = entry.namespace === meta?.namespace ? 3 : !entry.namespace ? 2 : meta?.imports.some(u => u.name === entry.namespace) ? 1 : 0;
            if (priority === score) ambiguous = true;
            if (priority <= score) continue;
            best = workspaceClass(entry,typeName);
            score = priority;
            ambiguous = false;
        }
        return ambiguous ? null : best;
    }

    function findDefinition(symbolName, ownerType, meta) {
        if (!symbolName) return [];
        const exact = [];
        const fallback = [];
        for (const entry of workspaceIndex.values()) {
            for (const d of entry.defs) {
                if (d.name !== symbolName) continue;
                if (meta && !window.ZanRelations.inPartialTarget(entry.classes.get(d.owner || d.name)?.declaration,meta)) continue;
                if (ownerType && d.owner === ownerType) exact.push(d);
                else if (!ownerType && !d.owner) exact.push(d);
                else fallback.push(d);
            }
        }
        return exact.length ? exact : fallback;
    }

    function canAccess(member, analysis, staticOnly, declaringType) {
        const mods = member.modifiers;
        if (!mods) return true;
        if (staticOnly != null && staticOnly !== (mods.includes("static") || mods.includes("const"))) return false;
        if (analysis.owner?.name === member.owner &&
            (!declaringType || declaringType.namespace === analysis.owner?.namespace)) return true;
        if (mods.includes("private")) return false;
        if (!mods.includes("protected")) return true;
        let base = (window.ZanRelations.classParts(analysis.owner)?.[0] || analysis.owner)?.parents[0];
        const seen = new Set();
        while (base && !seen.has(base)) {
            if (base === member.owner) return true;
            seen.add(base);
            base = (analysis.classes.get(base) || findWorkspaceClass(base, analysis)?.cls)?.baseType;
        }
        return false;
    }

    function getClassInFile(name,meta) {
        const context={syntax:{meta},classes:meta.classes};
        return sdkClass(name,context) || findWorkspaceClass(name,context);
    }

    function resolveMembersForIdentifier(ident, analysis, staticOnly) {
        const ref = typeRef(ident);
        if (!ref) return null;
        const name = ref.name === "String" && !analysis.classes.has("String") && !classFiles.has("String") && !hasSourceCatalog("String") ? "string" : ref.name;
        const typeName = ref.args.length ? `${name}<${ref.args.join(", ")}>` : name;
        if (canonKeyword(name) === "this") return null;
        const getClass = key => {
            const local=analysis.classes.get(key);
            if (local && !window.ZanRelations.classParts(local.declaration)) return {cls:local};
            return sdkClass(key,analysis) || findWorkspaceClass(key,analysis);
        };
        const origin = getClass(name) || (classFiles.has(name) ? null : builtinClass(name));
        // Project declarations such as class App can shadow SDK catalog names.
        // Do not substitute an unrelated class from an unimported namespace.
        const ns=origin?.cls.declaration?.namespace;
        const visible=origin && (name.includes('.') || visibleIn(ns,analysis.syntax.meta));
        if (!visible && (hasSourceCatalog(name) || builtinClass(name))) return null;
        if (!visible && Object.hasOwn(TYPE_CATALOG, name)) {
            if (TYPE_CATALOG[name].staticOnly && staticOnly===false) return null;
            const {members,parameters = []} = TYPE_CATALOG[name];
            if (!ref.args.length) return {typeName, members};
            if (parameters.length !== ref.args.length) return null;
            const bindings = new Map(parameters.map((param,i)=>[param,ref.args[i]]));
            return {typeName, members:members.map(m=>specialize(m,bindings))};
        }
        if (!origin) return null;
        const {cls,path} = origin;
        const sources = new Map([[cls.declaration,origin]]);
        const tree = cls.declaration && hierarchy(cls.declaration,ref.args,(key,parent)=>{
            const from = sources.get(parent);
            const base = from?.sdk ? sdkClass(key,analysis,from.cls.meta) :
                from?.meta ? getClassInFile(key,from.meta) : getClass(key);
            if (base?.cls.declaration) sources.set(base.cls.declaration,base);
            return base?.cls.declaration;
        },(arg,parent)=>scopedType(arg,sources.get(parent)?.meta,analysis.syntax.meta,parent));
        const entries = tree?.entries || [{type:{name},bindings:new Map(),depth:0}];
        if (!entries.length) return null;
        const members = [], constructors = [], hidden = new Set();
        function collect(entry,source,part=false) {
            for (const item of source.cls.hidden || []) hidden.add(item);
            const bind = m => {
                const member = specialize(scopedMember(m,entry.type,source.meta,analysis.syntax.meta),entry.bindings);
                if (member.builtin) return {...member,owner:intrinsicNames.has(name) && name!=='string' ? source.cls.declaration.name : typeName,depth:entry.depth,doc:m.doc};
                return {...member,path:member.htmlControl || member.sdk ? member.path : source.path || member.path,depth:entry.depth};
            };
            for (const member of source.cls.members) {
                // Only lexical declarations acquire a column in analyzeSource.
                // Don't export a line-only guess (e.g. text in a verbatim string).
                if (part && member.line && !member.column && !member.htmlControl) continue;
                if (canAccess(member,analysis,staticOnly,entry.type)) members.push(bind(member));
                else hidden.add(member.name);
            }
            if (!entry.depth) for (const ctor of source.cls.constructors || []) {
                if (canAccess(ctor,analysis,undefined,entry.type)) constructors.push(bind(ctor));
            }
        }
        // Resolve each part's imports before specializing the receiver. The
        // shared hierarchy supplies visibility, never a replacement path.
        let split=false;
        for (const entry of entries.sort((a,b)=>a.depth-b.depth)) {
            const parts=window.ZanRelations.classParts(entry.type);
            if (!parts) collect(entry,sources.get(entry.type) || origin);
            else for (const part of parts) {
                const file=workspaceIndex.get(part.path);
                if (file?.classes.get(part.name)?.declaration!==part) return null;
                collect(entry,workspaceClass(file,part.name),true);
                split=true;
            }
        }
        // System.Convert is split between SDK encoding helpers and compiler
        // intrinsics. Keep physical SDK methods authoritative on duplicates.
        if (origin.sdk && name==='Convert' && origin.namespace==='System' && !origin.packageName && staticOnly!==false) {
            const intrinsic=builtins.types.get(name)?.[0];
            for (const m of intrinsic?.cls.members || []) {
                if (canAccess(m,analysis,staticOnly) && !hidden.has(m.name) &&
                    !members.some(other=>other.name===m.name && other.signature===m.signature)) members.push({...m,depth:0});
            }
        }
        return { typeName, path, members, constructors, hidden, split, sdk:origin.sdk, builtin:origin.builtin,
            complete:tree?.complete && !split && !cls.declaration.partialHeader };
    }

    const modelCache = new WeakMap(), modelPaths = new WeakMap();
    let catalogRevision = 0;
    function modelAnalysis(model, path) {
        const version = model.getVersionId?.();
        if (path) modelPaths.set(model,path);
        path = modelPaths.get(model);
        let cached = modelCache.get(model);
        const revision=path && window.ZanRelations.revisionOf(path);
        if (!version || cached?.version !== version || cached.path !== path || cached.catalogRevision !== catalogRevision ||
            cached.revision!==revision) {
            const source = model.getValue();
            cached = { version, path, revision, catalogRevision, result: analyzeSource(source, window.ZanRelations?.analyze(source, path), path) };
            modelCache.set(model, cached);
        }
        return cached.result;
    }

    function scopedVariableTypes(result, scope) {
        const varTypes = new Map();
        for (const member of result.classes.get(scope.owner.name)?.members || []) {
            if (member.kind === "field" || member.kind === "property") varTypes.set(member.name, member.type);
        }
        for (const [name, type] of scope.owner.fields) varTypes.set(name, type);
        for (const [name, binding] of scope.bindings) varTypes.set(name, binding.type);
        return varTypes;
    }

    function analyzeModel(model, position) {
        const result = modelAnalysis(model);
        const scope = result.syntax && window.ZanRelations.scopeAt(result.syntax, position);
        if (!scope) return result;
        const varTypes = scopedVariableTypes(result, scope);
        const topSymbols = result.topSymbols.filter(s => s.kind !== "variable" && !scope.bindings.has(s.name));
        for (const [name, binding] of scope.bindings) {
            // Resolve factory expressions only when the user queries their result.
            const value = binding.type;
            topSymbols.push({ name, kind: "variable", detail: value?.expression ? "var" : value || "var" });
        }
        return { ...result, path:modelPaths.get(model), varTypes, topSymbols, owner: scope.owner, scope };
    }

    function resolveTypedReceiver(type, analysis, staticOnly = false) {
        if (!type) return null;
        type = type.replace(/\?$/, "");
        if (type==='byte[]' && !staticOnly && builtinClass('ByteArray') && !classFiles.has('ByteArray') && !analysis.classes.has('ByteArray')) {
            const view=resolveMembersForIdentifier('ByteArray',analysis,false);
            if (view?.builtin) return {...view,typeName:type,members:[{name:'Length',kind:'property',type:'int',doc:'数组长度'},...view.members]};
        }
        if (type.endsWith("[]")) return { typeName: type, members: [
            { name: "Length", kind: "property", type: "int", doc: "数组长度" }
        ] };
        return resolveMembersForIdentifier(type, analysis, staticOnly);
    }

    function siblingField(name,analysis) {
        const parts=window.ZanRelations.classParts(analysis.owner);
        const part=parts?.find(t=>t!==analysis.owner && t.fields.has(name));
        return part && scopedType(part.fields.get(name),workspaceIndex.get(part.path),analysis.syntax.meta,part);
    }

    function variableType(name, analysis, depth = 0, overload) {
        if (!analysis.varTypes.has(name)) return siblingField(name,analysis);
        const type = analysis.varTypes.get(name);
        if (!type?.expression) return type;
        if (depth > 10) return null;
        analysis.varTypes.set(name, null);
        const tokens=tokenize('',type.expression);
        // A deferred initializer sees the bindings just before its declaration.
        // Reuse the cursor's scope unless a name in the expression has since been rebound.
        let context = analysis;
        const binding = analysis.scope?.bindings.get(name);
        if (binding && tokens.text.some(word => analysis.scope.bindings.get(word)?.start.offset >= binding.start.offset)) {
            const {line,column} = binding.declaration;
            const scope = window.ZanRelations.scopeAt(analysis.syntax,{lineNumber:line,column:column-1});
            if (scope) context = {...analysis,scope,varTypes:scopedVariableTypes(analysis,scope),requireKnownType:true};
        }
        const inferred = valueType(tokens,0,tokens.text.length,context,depth+1,type.call!=null ? overload : null) || (!context.requireKnownType && /^([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\.Create\(/.exec(type.expression)?.[1]) || null;
        analysis.varTypes.set(name, inferred);
        return inferred;
    }

    function valueType(tokens,start,end,analysis,depth=0,overload) {
        if (depth>10) return null;
        const {text}=tokens;
        const dirKw = canonKeyword(text[start]);
        if (end===start+2 && ['out','ref','in'].includes(dirKw)) {
            const type=variableType(text[start+1],analysis,depth);
            return type ? dirKw+' '+type : null;
        }
        return valueExpression(tokens,start,end,(a,b)=>{
            if (b===a+1) return literalType(text[a]) || variableType(text[a],analysis,depth) || null;
            if (b===a+3 && canonKeyword(text[a])==='this' && text[a+1]==='.') {
                return analysis.owner?.fields.get(text[a+2]) || siblingField(text[a+2],analysis) || null;
            }
            return receiver(tokens.render(a,b)+'.',analysis,depth+1,a===start && b===end ? overload : null)?.rawType || null;
        },(op,left,right,condition)=>operatorType(op,left,right,condition,name=>{
            const cls=analysis.classes.get(name) || findWorkspaceClass(name,analysis)?.cls || libraryType(name,analysis.syntax.meta)?.cls;
            return cls?.declaration?.kind==='class' && visibleIn(cls.declaration.namespace,analysis.syntax.meta);
        }));
    }

    function argumentsOf(tokens, start, end, analysis, depth = 0) {
        return tokens.parts(start,end,false).map(([a,b])=>valueType(tokens,a,b,analysis,depth));
    }

    function methodGroup(owner, name) {
        if (!owner) return [];
        if (!owner.groups) {
            owner.groups = new Map();
            for (const m of owner.members) {
                if (m.kind !== "method") continue;
                if (!owner.groups.has(m.name)) owner.groups.set(m.name, []);
                owner.groups.get(m.name).push(m);
            }
        }
        const result = [], nearest = new Map();
        for (const member of owner.groups.get(name) || []) {
            let params = member.params;
            if (!params) {
                const tokens = tokenize("", member.sig || "()");
                params = tokens.parts(1, tokens.text.length - 1, true).map(([a, b]) => ({
                    type: tokens.text.slice(a, b - 1).join(""), name: tokens.text[b - 1]
                }));
            }
            const key = (member.parameters?.length || 0)+":"+params.map(p => p.type).join("|");
            // A derived declaration hides the base signature. Two declarations
            // at the same depth can become ambiguous after substituting T.
            if (nearest.has(key) && (member.depth == null || nearest.get(key) < member.depth)) continue;
            nearest.set(key, member.depth);
            result.push({ ...member, params });
        }
        return result;
    }

    function callMethods(owner,raw,args,analysis) {
        if (analysis.requireKnownType && args.some(t=>!t)) return [];
        const ref=typeRef(raw);
        if (!ref || (ref.args.length && !ref.args.every(t=>{
            const local=typeRef(t.replace(/(?:\[\]|\?)+$/,''));
            return (local && analysis.classes.get(local.name)?.declaration?.parameters.length===local.args.length) ||
                window.ZanRelations.knownArgument(t,analysis.syntax.meta,window.ZanIntelliSense,0,!owner?.sdk);
        }))) return [];
        return bindMethods(methodGroup(owner,ref.name),args,ref.args.length ? ref.args : null);
    }

    function callOwner(prefix, analysis, depth = 0) {
        if (prefix.trimEnd().endsWith(".")) return receiver(prefix, analysis, depth);
        return analysis.owner && resolveMembersForIdentifier(analysis.owner.name, analysis);
    }

    // Follow each call's selected return type, preserving arrays and generic element types.
    function receiver(prefix, analysis, depth = 0, overload) {
        if (depth > 10) return null;
        const tokens = tokenize("", prefix);
        const { text, pair } = tokens;
        const chain = [];
        let i = text.length - 1;
        while (i >= 0 && [".", "?."].includes(text[i])) {
            i--;
            let indexed = 0;
            while (text[i] === "]") {
                if (pair[i] === undefined) return null;
                i = pair[i] - 1;
                indexed++;
            }
            const call = text[i] === ")";
            let args;
            if (call) {
                if (pair[i] === undefined) return null;
                if (groupedValue(text,pair[i])) {
                    const type=valueType(tokens,pair[i]+1,i,analysis,depth+1);
                    if (!type) return null;
                    chain.push({type,indexed});
                    break;
                }
                args = argumentsOf(tokens, pair[i] + 1, i, analysis, depth);
                i = pair[i] - 1;
            }
            const last = i;
            if (text[i] === ">") i = anglePair(text,i)-1;
            if (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(text[i] || "") && literalType(text[i])!=="string") return null;
            chain.push({ name: text.slice(i,last+1).join(""), call, args, indexed });
            i--;
        }
        const root = chain.pop();
        if (!root) return null;
        // Carry only the terminal call's choice to this completion. Never
        // attach it to the cached model or to a subsequent field/index access.
        function pick(group,part) {
            const selected=selectOverload(group,part.args);
            if (overload && selected && !chain.length && !part.indexed && group.length>1) {
                Object.assign(overload,{selected,group,args:part.args});
            }
            return selected;
        }
        const rootKw = canonKeyword(root.name);
        let rawType = root.type || root.name;
        if (!root.type && !root.call) {
            if (literalType(root.name)==="string") rawType="string";
            else if (rootKw === "this" && analysis.owner) rawType = analysis.owner.name;
            else if (rootKw === "base" && analysis.owner) {
                const base = (window.ZanRelations.classParts(analysis.owner)?.[0] || analysis.owner).bases[0];
                rawType = base?.args.length ? `${base.name}<${base.args.join(",")}>` : base?.name;
            }
            else if (analysis.varTypes.has(root.name)) rawType = variableType(root.name, analysis, depth,
                !chain.length && !root.indexed ? overload : null);
            else if ((analysis.owner?.bases.length || window.ZanRelations.classParts(analysis.owner)) &&
                !classFiles.has(root.name) && !Object.hasOwn(TYPE_CATALOG,root.name)) {
                const inherited = callOwner("",analysis)?.members.find(m=>m.name === root.name && m.kind !== "method");
                if (inherited) rawType = inherited.type;
            }
        } else if (root.call && canonKeyword(text[i]) !== "new") {
            if (analysis.scope?.bindings.has(typeRef(root.name)?.name)) return null;
            let group = callMethods(callOwner("", analysis), root.name, root.args,analysis);
            if (analysis.scope?.method.modifiers.includes('static')) group=group.filter(m=>m.modifiers?.includes('static'));
            rawType = pick(group,root)?.ret;
        }
        const staticOnly = !root.call && rawType === root.name && !["this", "base"].includes(rootKw) && !analysis.varTypes.has(root.name);
        for (let n = 0; n < root.indexed; n++) rawType = elementType(rawType);
        let current = resolveTypedReceiver(rawType, analysis, staticOnly);
        while (current && chain.length) {
            const part = chain.pop();
            const member = part.call ? pick(callMethods(current, part.name, part.args,analysis),part) :
                current.members.find(m => m.name === part.name && m.kind !== "method");
            if (!member) return null;
            rawType = member.ret || member.type;
            for (let n = 0; n < part.indexed; n++) rawType = elementType(rawType);
            current = resolveTypedReceiver(rawType, analysis);
        }
        if (!current && rawType && !chain.length) return { rawType, typeName: rawType, members: [] };
        return current && { ...current, rawType };
    }

    // The language server can offer a plain field of a different overload's
    // result. Only remove an exact field match from a known sibling declaration.
    // Server edits, extensions and missing declarations carry no such proof.
    function otherOverloadFields(overload,resolved,analysis,available) {
        if (!overload?.selected || !resolved.complete || resolved.sdk || resolved.builtin) return;
        const {selected,group,args}=overload, r=window.ZanRelations;
        const meta=analysis.syntax.meta;
        if (!meta.valid || !meta.target || workspaceIndex.get(selected.path)?.target!==meta.target) return;
        const owner=r.generationType(selected.owner,selected), result=r.generationType(selected.ret,selected);
        const known=t=>typeof t==='string' && r.knownArgument(t,meta,window.ZanIntelliSense,0,true,true);
        if (!owner || owner.partialHeader || !result || result.path!==resolved.path || selected.ret!==resolved.rawType ||
            !args.every(known) || !selected.params.every(p=>known(p.type))) return;
        const fields=new Map();
        for (const other of group) {
            if (other===selected || other.ret===selected.ret || other.params.length!==args.length ||
                other.sdk || other.path!==selected.path || other.owner!==selected.owner ||
                !other.params.every(p=>known(p.type))) continue;
            const type=r.generationType(other.ret,other);
            if (!type || type===result || type.partialHeader || type.parameters.length) continue;
            for (const f of type.fieldDefs) if (f.kind==='field' && !available.has(f.name) &&
                f.modifiers.includes('public') && !f.modifiers.includes('static')) fields.set(f.name,f.type);
        }
        return fields;
    }

    // A chain can start on an earlier line. Reuse the model's comment-free
    // token stream, stopping at the previous statement or block boundary.
    function memberPrefix(prefix, analysis, lineNumber) {
        if (lineNumber <= 1 || !prefix.trimEnd().endsWith(".")) return prefix;
        const {positions,text} = analysis.syntax.tokens;
        let low = 0, high = positions.length;
        while (low < high) {
            const mid = (low + high) >>> 1;
            if (positions[mid].line < lineNumber) low = mid + 1;
            else high = mid;
        }
        if (![".","?."].includes(text[low-1]) && !/^\s*(?:\??\.|[)\]])/.test(prefix)) return prefix;
        let start = low;
        while (start && low-start < 2048 && ![";","{","}","="].includes(text[start-1])) start--;
        return analysis.syntax.tokens.render(start,low) + " " + prefix;
    }

    function tokenAtPosition(positions,line,column) {
        let lo=0,hi=positions.length;
        while (lo<hi) {
            const mid=(lo+hi)>>>1, p=positions[mid];
            if (p.line<line || p.line===line && p.column<column) lo=mid+1;
            else hi=mid;
        }
        return lo;
    }

    // Monaco's word API also returns words in comments and strings. Check the
    // lexical token at that coordinate before consulting any symbol provider.
    function isCodeWord(model,position) {
        const word = model.getWordAtPosition(position);
        if (!word) return false;
        if (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(word.word)) return true;
        const {positions,text} = modelAnalysis(model).syntax.tokens;
        const lo=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        return positions[lo]?.line===position.lineNumber && positions[lo].column===word.startColumn && text[lo]===word.word;
    }

    function localAt(model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const file = modelAnalysis(model).syntax;
        const hit = window.ZanRelations.localAt(file,{lineNumber:position.lineNumber,column:word.startColumn});
        return hit?.binding.name === word.word ? hit : null;
    }

    function localHover(monaco,model,position,hit) {
        const {binding,method} = hit;
        const {name,type,kind,uses,declaration} = binding;
        const word = model.getWordAtPosition(position);
        const inferred = type?.expression ? variableType(name,analyzeModel(model,{
            lineNumber:declaration.line,column:declaration.column
        })) : type;
        const label = kind === 'parameter' ? '方法参数' : kind === 'lambda' ? 'Lambda 参数' : '局部变量';
        const reads = uses.filter(u=>u.access !== 'write').length;
        const writes = uses.filter(u=>u.access !== 'read').length;
        const contents = [{value:codeExample(`${inferred || 'var'} ${name}`),isTrusted:false}];
        const docs = kind === 'parameter' && method.docs?.params[name];
        if (docs) contents.push({value:escapeDoc(docs),isTrusted:false});
        contents.push({value:`${label} · ${escapeDoc(method.owner+'.'+method.name)} · 第 ${declaration.line} 行声明`,isTrusted:false});
        contents.push({value:`${uses.length} 处引用 · ${reads} 次读取 · ${writes} 次写入　Shift+F12 查看`,isTrusted:false});
        return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),contents};
    }

    // Use the live document's token pairs so comments, newlines and nested calls
    // between the method name and its last argument preserve overload identity.
    function invocationAt(analysis,position,word) {
        const tokens = analysis.syntax.tokens;
        const {positions,text,pair} = tokens;
        const lo=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        if (text[lo]!==word.word) return {};
        let open=lo+1;
        if (text[open]==='<') open=Math.max(open,anglePair(text,open)+1);
        const args=text[open]==='(' && pair[open] ? argumentsOf(tokens,open+1,pair[open],analysis) : null;
        return {args,ctor:canonKeyword(text[lo-1])==='new',type:canonType(text.slice(lo,open).join(''))};
    }

    // An unqualified call can cross files via inheritance or another part of
    // the enclosing class. Local bindings still take precedence.
    function implicitCall(analysis,position,word) {
        const parts=window.ZanRelations.classParts(analysis.owner);
        if ((!parts && !analysis.owner?.parents.length) || !analysis.scope || analysis.scope.bindings.has(word.word)) return null;
        const {text,positions}=analysis.syntax.tokens;
        const i=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        if (text[i]!==word.word || text[i+1]!=='(' || ['new','.','?.'].includes(canonKeyword(text[i-1]))) return null;
        const owner=callOwner('',analysis);
        if (!owner) return null;
        const candidates=owner.members.filter(m=>m.name===word.word);
        if (!candidates.length || candidates.some(m=>m.kind!=='method' || (!parts && !m.sdk))) return null;
        const stat=analysis.scope.method.modifiers.includes('static');
        const members=candidates.filter(m=>!stat || m.modifiers.includes('static'));
        return members.length ? {...owner,members,sdk:members.every(m=>m.sdk)} : null;
    }

    function definitionAt(model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return [];
        const prefix = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
        const analysis = analyzeModel(model, position);
        const owner = receiver(memberPrefix(prefix,analysis,position.lineNumber), analysis) ||
            implicitCall(analysis,position,word);
        if (!owner && !prefix.trimEnd().endsWith('.') && analysis.owner && !analysis.scope.method.modifiers.includes('static') && !analysis.scope.bindings.has(word.word)) {
            const field = analysis.classes.get(analysis.owner.name)?.members.find(m=>m.htmlControl && m.name===word.word);
            if (field) return [field];
        }
        if (prefix.trimEnd().endsWith(".") && !owner) return [];
        if (owner) {
            const matches = owner.members.filter(m=>m.name === word.word);
            if (!matches.length && owner.hidden?.has(word.word)) return [];
            // A missing member cannot be supplied by another namespace's
            // identically named class through the global definition fallback.
            const receiverName=typeRef(owner.typeName)?.name.split('.').at(-1);
            if (!matches.length && classFiles.get(receiverName)?.size > 1) return [];
            const {args,type} = invocationAt(analysis,position,word);
            const group = args ? callMethods(owner,type,args,analysis) : methodGroup(owner, word.word);
            if (args && !group.length && (type!==word.word || matches.some(m=>m.parameters?.length))) return [];
            const selected = args && selectOverload(group,args);
            if(args && !selected && group.length===1 && group[0].params.length===args.length && args.every(Boolean)) return [];
            const exact = (selected ? [selected] : group.length ? group : matches).filter(m=>m.path && m.line && m.column);
            if (exact.length) return exact.map(m=>({name:m.name,kind:m.kind,owner:m.owner,path:m.path,line:m.line,column:m.column,signature:m.sig || ""}));
        }
        if (owner?.sdk) return [];
        if (!owner && !analysis.varTypes.has(word.word)) {
            const entry = sdkClass(word.word,analysis) || (!analysis.classes.has(word.word) && !classFiles.has(word.word) && builtinClass(word.word));
            if (entry) {
                const {args,ctor,type} = invocationAt(analysis,position,word);
                if (ctor && args) {
                    const constructors = resolveMembersForIdentifier(type,analysis)?.constructors || [];
                    const selected = selectOverload(constructors,args);
                    if (selected) return [selected];
                    if (constructors.length>1) return constructors;
                }
                return [entry.cls.declaration];
            }
        }
        // Global name lookup cannot establish a field's receiver. A resolved
        // local field has already been handled by the relationship index.
        let hits = findDefinition(word.word, owner && owner.typeName,analysis.syntax.meta)
            .filter(d=>d.kind!=='field' && d.kind!=='property');
        if (hits.length > 1) {
            const preferred = findWorkspaceClass(owner?.typeName || word.word, analysis);
            const parts=window.ZanRelations.classParts(preferred?.cls.declaration);
            if (parts) hits=hits.filter(d=>parts.some(t=>t.path===d.path));
            else if (preferred && hits.some(d => d.path === preferred.path)) hits = hits.filter(d => d.path === preferred.path);
        }
        return owner && owner.typeName !== "this" ? hits.filter(d => d.owner === owner.typeName) : hits;
    }

    function mapMemberKind(monaco, kind) {
        const K = monaco.languages.CompletionItemKind;
        switch (kind) {
            case "method": return K.Method;
            case "property": return K.Property;
            case "event": return K.Event;
            case "field": return K.Field;
            case "class": return K.Class;
            case "variable": return K.Variable;
            default: return K.Property;
        }
    }

    const _docs = window.ZanIntelliSenseDocs.createDocs({
        argumentsOf,
        callOwner,
        classFiles,
        methodGroup,
        modelPaths,
        parameterDelegate,
        receiver,
        resolveMembersForIdentifier,
        resolveTypedReceiver,
        sdkDelegate,
        variableType
    });
    const { symbolHover } = _docs;
    const { provideCompletions, provideHover, provideSignatureHelp } = window.ZanIntelliSenseProviders.createProviders({
        analyzeModel,
        argumentsOf,
        builtinClass,
        callMethods,
        classFiles,
        findWorkspaceClass,
        getAvailablePackages: () => availablePackages,
        getSdk: () => sdk,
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
    }, _docs);

    window.ZanIntelliSense = {
        TYPE_CATALOG,
        createSdkIndex, setPackageIndexes, workspaceImports, libraryMembers, libraryType, uniqueLibraryType, parameterDelegate, sdkFile: path=>sdk.files.get(sdkKey(path)) || builtins.files.get(sdkKey(path)),
        inferredType(model,binding) {
            if (!binding.inferred) return null;
            if (typeof binding.type==='string') return binding.type;
            const point=binding.declaration;
            const scope=analyzeModel(model,{lineNumber:point.line,column:point.column});
            return variableType(binding.name,{...scope,requireKnownType:true,varTypes:new Map(scope.varTypes)},0);
        },
        provideCompletions,
        provideHover, symbolHover, localAt, localHover, isCodeWord, tokenAtPosition,
        bindModelPath: (model,path) => modelPaths.set(model,path),
        syntaxForModel: (model, path) => modelAnalysis(model, path).syntax,
        provideSignatureHelp,
        indexWorkspaceFile,
        indexedDigest: path => indexedSource(path)?.digest,
        matchingSource(path, digest) {
            const entry = indexedSource(path);
            if (digest && entry?.digest === digest) return entry.source;
        },
        removeWorkspaceFile,
        clearWorkspaceIndex, retainWorkspaceFiles,
        findDefinition, definitionAt, searchSymbols, resolveSearchSymbol,
        resolveRelativePath, parseCssClasses, findHtmlViewHost, getHtmlControls, getHtmlLinkedCssPaths, getCssClasses, findHtmlForCss
    };
})();
