/**
 * editor-language.js
 * Zan Monaco 词法/语义高亮与全部 LSP Language Providers（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, tools, navigation, watchPresentation, completionEdits, ZAN_KNOWN_STD_TYPES, ambiguityAtPosition, ensureModelsForPaths, findTabByModel, flushPendingIndexEdits, fullPathForRel, getActiveTab, getDiagsForPath, getOrCreateModel, holdModels, indexTab, libraryAtPosition, lspPosFromMonaco, matchesSymbolSource, modelUriForTab, openFile, outsideModel, outsideProject, pathKey, previewExtraction, queryDocument, querySymbol, queryWithDependencies, readableLocation, referenceHits, refreshCompletion, registerRelations, relPathFromAny, relationAtPosition, relationLabel, sameTarget, selectionPlans, siteRange, slowGate, slowRelease, toMonacoRange, withModelHolds, getCompletionRevision, getDebugInspector, getSwitchingWorkspace, getWorkspaceRevision } = ctx;

    const LSP_TO_MONACO_KIND = {
      1: 18, // Text
      2: 0,  // Method
      3: 1,  // Function
      4: 2,  // Constructor
      5: 3,  // Field
      6: 4,  // Variable
      7: 5,  // Class
      8: 7,  // Interface
      9: 8,  // Module
      10: 9, // Property
      11: 12, // Unit
      12: 13, // Value
      13: 15, // Enum
      14: 17, // Keyword
      15: 27, // Snippet
      16: 19, // Color
      17: 20, // File
      18: 21, // Reference
      19: 22, // Folder
      20: 16, // EnumMember
      21: 14, // Constant
      22: 6,  // Struct
      23: 10, // Event
      24: 11, // Operator
      25: 24  // TypeParameter
    };

    const ZAN_SEMANTIC_LEGEND = {
      tokenTypes: [
        "namespace", "type", "class", "enum", "interface", "struct",
        "parameter", "variable", "property", "function", "method"
      ],
      tokenModifiers: []
    };

    const ZAN_MONARCH = {
      defaultToken: "",
      tokenPostfix: ".zan",
      keywords: [
        "using", "namespace", "public", "private", "protected", "internal", "static",
        "class", "struct", "interface", "enum", "delegate", "event", "const", "readonly",
        "void", "bool", "byte", "sbyte", "short", "ushort", "int", "uint", "long", "ulong",
        "float", "double", "decimal", "char", "string", "object", "var", "nint", "nuint",
        "true", "false", "null", "this", "base", "new", "deinit",
        "if", "else", "switch", "case", "default", "for", "foreach", "in", "while", "do",
        "break", "continue", "return", "try", "catch", "finally", "throw", "lock",
        "async", "await", "ref", "out", "params", "is", "as", "typeof", "sizeof",
        "partial", "abstract", "virtual", "override", "sealed", "extern", "operator",
        "implicit", "explicit", "yield", "checked", "unchecked", "DllImport",
        "命名空间", "引入", "类", "结构体", "接口", "枚举", "委托",
        "公开", "私有", "保护", "内部", "静态", "虚拟", "重写", "抽象", "密封",
        "只读", "常量", "异步", "等待", "外部", "不安全", "弱引用",
        "如果", "否则", "循环", "遍历", "当", "执行", "匹配", "分支", "默认",
        "返回", "跳出", "继续", "尝试", "捕获", "最终", "抛出", "延迟", "锁定", "跳转",
        "无返回", "空", "布尔", "字节", "有符号字节", "窄整", "短整数", "短整", "无符号短整数", "无短",
        "整数", "无符号整数", "无整", "长整数", "长整", "无符号长整数", "无长", "原生整数", "指整",
        "单精度", "浮点", "双精度", "小数", "高精度", "高精", "字符", "字符串", "文本", "对象", "自动", "绑定",
        "新建", "当前", "基类", "真", "假", "空值", "属于", "转为", "在", "引用", "输出",
        "类型信息", "字节大小", "运算符", "约束", "条件", "非", "栈分配", "固定", "读取", "写入"
      ],
      tokenizer: {
        root: [
          [/^\s*#\s*(?:if|elif|else|endif|region|endregion|define|undef|pragma).*$/, "keyword.preprocessor"],
          [/\/\*/, "comment", "@comment"],
          [/\/\/.*$/, "comment"],
          [/\$"/, { token: "string.quote", bracket: "@open", next: "@istring" }],
          [/@"/, { token: "string.quote", bracket: "@open", next: "@vstring" }],
          [/"/, { token: "string.quote", bracket: "@open", next: "@dstring" }],
          [/'/, { token: "string.quote", bracket: "@open", next: "@sstring" }],
          [/([.])([a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)(?=\s*\()/, ["delimiter", "method"]],
          [/([.])([a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)/, ["delimiter", "identifier"]],
          [/[\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*(?=\s*\()/, {
            cases: {
              "@keywords": "keyword",
              "@default": "method"
            }
          }],
          [/[\u4e00-\u9fff\u3400-\u4dbf][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/, {
            cases: {
              "@keywords": "keyword",
              "@default": "identifier"
            }
          }],
          [/[A-Z][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/, "type.identifier"],
          [/[a-z_][a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/, {
            cases: {
              "@keywords": "keyword",
              "@default": "identifier"
            }
          }],
          [/0[xX][0-9a-fA-F_]+(?:[uUlL]{0,2})/, "number.hex"],
          [/0[bB][01_]+(?:[uUlL]{0,2})/, "number.binary"],
          [/\d[\d_]*\.\d[\d_]*(?:[eE][-+]?\d+)?[fFdDmM]?/, "number.float"],
          [/\d[\d_]*(?:[eE][-+]?\d+)?[fFdDmMuUlL]*/, "number"],
          [/[{}()\[\]]/, "@brackets"],
          [/=>|\?\?|\?\.|==|!=|<=|>=|&&|\|\||<<|>>|\+\+|--|\+=|-=|\*=|\/=|%=/, "operator"],
          [/[=+\-*\/%^!<>&|~?:]/, "operator"],
          [/[;,.]/, "delimiter"],
          [/[ \t\r\n]+/, ""]
        ],
        dstring: [
          [/[^\\"]+/, "string"],
          [/\\./, "string.escape"],
          [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
        ],
        istring: [
          [/[^\\"{}]+/, "string"],
          [/\\./, "string.escape"],
          [/\{\{/, "string.escape"],
          [/\}\}/, "string.escape"],
          [/\{[^}]*\}/, "identifier"],
          [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
        ],
        vstring: [
          [/[^"]+/, "string"],
          [/""/, "string.escape"],
          [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }]
        ],
        sstring: [
          [/[^\\']+/, "string"],
          [/\\./, "string.escape"],
          [/'/, { token: "string.quote", bracket: "@close", next: "@pop" }]
        ],
        comment: [
          [/[^/*]+/, "comment"],
          [/\*\//, "comment", "@pop"],
          [/[/*]/, "comment"]
        ]
      }
    };

    function registerProviders(monaco) {
      monaco.languages.setMonarchTokensProvider("zan", ZAN_MONARCH);
      // Standalone Monaco creates tab and peek models outside the editor. They
      // otherwise keep their own default rainbow colors even when the editor opts out.
      monaco.editor.onDidCreateModel(model=>{
        if(model.getLanguageId()==='zan') model.updateOptions({bracketColorizationOptions:{enabled:false,independentColorPoolPerBracketType:false}});
      });
      monaco.languages.setLanguageConfiguration("zan", {
        wordPattern: /[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*|\d+(?:\.\d+)?/,
        comments: { lineComment: "//", blockComment: ["/*", "*/"] },
        brackets: [["{", "}"], ["(", ")"], ["[", "]"], ["<", ">"]],
        autoClosingPairs: [
          { open: "{", close: "}" },
          { open: "(", close: ")" },
          { open: "[", close: "]" },
          { open: '"', close: '"', notIn: ["string", "comment"] },
          { open: "'", close: "'", notIn: ["string", "comment"] }
        ],
        surroundingPairs: [
          { open: "{", close: "}" },
          { open: "(", close: ")" },
          { open: "[", close: "]" },
          { open: '"', close: '"' },
          { open: "'", close: "'" }
        ],
        indentationRules: {
          increaseIndentPattern: /^.*\{[^}"']*$/,
          decreaseIndentPattern: /^\s*\}.*$/
        }
      });

      // Keep punctuation, fields, parameters and locals in the text color.
      // The same roles apply before indexing, offline and after LSP warm-up.
      function codeRules(text,keyword,type,method,string,number,comment){
        const group=(foreground,...roles)=>roles.map(token=>({token,foreground}));
        return [
          ...group(text,'identifier','variable','parameter','property','namespace','operator','delimiter'),
          ...group(keyword,'keyword','keyword.preprocessor'),
          ...group(type,'type.identifier','type','class','struct','interface','enum'),
          ...group(method,'method','function'),
          ...group(string,'string','string.quote','string.escape'),
          ...group(number,'number'),
          ...group(comment,'comment')
        ];
      }
      monaco.editor.defineTheme("zan-dark", {
        base: "vs-dark",
        inherit: true,
        semanticHighlighting: true,
        rules: codeRules('E6EDF3','83B7E8','79C9BC','DCDCAA','DDA98E','B5CEA8','8AA584'),
        colors: {
          "editor.background": "#0d1117",
          "editor.foreground": "#e6edf3",
          "editorLineNumber.foreground": "#8994a1",
          "editorLineNumber.activeForeground": "#e6edf3",
          "editor.lineHighlightBackground": "#161b22",
          "editor.selectionBackground": "#264f78",
          "editorCursor.foreground": "#58a6ff",
          "editorIndentGuide.background1": "#21262d",
          "editorIndentGuide.activeBackground1": "#30363d",
          "editorCodeLens.foreground": "#96a4b5",
          "editorWidget.background": "#161b22",
          "editorWidget.border": "#30363d",
          "editorHoverWidget.background": "#161b22",
          "editorHoverWidget.border": "#30363d",
          "editorSuggestWidget.background": "#161b22",
          "editorSuggestWidget.border": "#30363d",
          "editorSuggestWidget.selectedBackground": "#173a66",
          "editorSuggestWidget.selectedForeground": "#e6edf3"
        }
      });

      monaco.editor.defineTheme("zan-light", {
        base: "vs",
        inherit: true,
        semanticHighlighting: true,
        rules: codeRules('1F2328','174FA3','096F69','795514','983D26','386445','50734C'),
        colors: {
          "editor.background": "#ffffff",
          "editor.foreground": "#1f2328",
          "editorLineNumber.foreground": "#627181",
          "editorLineNumber.activeForeground": "#1f2328",
          "editor.lineHighlightBackground": "#f6f8fa",
          "editor.selectionBackground": "#b6d7ff",
          "editorCursor.foreground": "#0969da",
          "editorIndentGuide.background1": "#eaeef2",
          "editorIndentGuide.activeBackground1": "#d0d7de",
          "editorCodeLens.foreground": "#59687a",
          "editorWidget.background": "#ffffff",
          "editorWidget.border": "#d0d7de",
          "editorHoverWidget.background": "#ffffff",
          "editorHoverWidget.border": "#d0d7de",
          "editorSuggestWidget.background": "#ffffff",
          "editorSuggestWidget.border": "#d0d7de",
          "editorSuggestWidget.selectedBackground": "#dcecff",
          "editorSuggestWidget.selectedForeground": "#1f2328"
        }
      });

      window.setZanEditorTheme = function (mode) {
        try {
          monaco.editor.setTheme(mode === "light" ? "zan-light" : "zan-dark");
        } catch (e) {}
      };

      function completionItems(model, position, items) {
        const word = model.getWordUntilPosition(position);
        const defaultRange = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        // Never let a late completion edit replace a different line, the
        // receiver or a neighboring argument. Both LSP ranges are zero-based.
        const current=model.getWordAtPosition(position);
        const line=position.lineNumber-1, cursor=position.column-1;
        return items.filter(it=>{
          if(!it?.label) return false;
          if(!it.textEdit) return true;
          const {start,end}=it.textEdit.range || it.textEdit.insert || {};
          return start?.line===line && end?.line===line && Number.isInteger(start.character) &&
            Number.isInteger(end.character) && start.character>=word.startColumn-1 &&
            start.character<=cursor && end.character>=cursor && end.character<=(current ? current.endColumn-1 : cursor);
        }).map((it, idx) => {
          const kind = (it.kind != null && LSP_TO_MONACO_KIND[it.kind] !== undefined)
            ? LSP_TO_MONACO_KIND[it.kind]
            : monaco.languages.CompletionItemKind.Text;
          let insertText = it.insertText || it.label || "";
          let range = defaultRange;
          if (it.textEdit) {
            insertText = it.textEdit.newText || insertText;
            range = toMonacoRange(it.textEdit.range || it.textEdit.insert);
          }
          const isSnippet = it.insertTextFormat === 2;
          return {
            label: it.label || "",
            keepServerEdit: !!it.textEdit,
            kind: kind,
            detail: it.detail || "",
            documentation: typeof it.documentation === "string"
              ? it.documentation
              : (it.documentation && it.documentation.value ? { value: it.documentation.value } : undefined),
            insertText: insertText,
            insertTextRules: isSnippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            sortText: it.sortText || ("0_" + String(idx).padStart(5, "0")),
            filterText: global.ZanPinyin ? global.ZanPinyin.filterText(it.label || "", it.filterText || it.label) : (it.filterText || it.label),
            range: range
          };
        });
      }

      // The completion already inserted both edits in one undo step. Move only
      // if the exact new method is present and this is still the same document.
      monaco.editor.registerCommand('zan.selectHandler', (_accessor,uri,signature,placeholder)=>{
        const ed=state.editor, model=ed?.getModel();
        if (!model || model.uri.toString()!==uri) return;
        const text=model.getValue(), start=text.indexOf(placeholder);
        if (start<0 || text.indexOf(placeholder,start+1)!==-1 ||
            !text.slice(0,start).trimEnd().endsWith(signature+' {')) return;
        const previous=navigation.capture();
        const range=monaco.Range.fromPositions(model.getPositionAt(start),model.getPositionAt(start+placeholder.length));
        ed.setSelection(range);ed.revealRangeInCenterIfOutsideViewport(range);ed.focus();
        navigation.commit(previous);
      });

      function indexPendingDependencies(tab) {
        for (const other of completionEdits) {
          if (other !== tab && sameTarget(tab?.path,other.path) && global.ZanRelations.sourceOf(other.path) !== other.content) indexTab(other);
        }
      }

      // Serve the local list synchronously. Refresh only a still-visible list for this exact edit.
      monaco.languages.registerCompletionItemProvider("zan", {
        triggerCharacters: [".", ":", " ", "=", "(", ","],
        provideCompletionItems(model, position, context, token) {
          const tab = findTabByModel(model);
          if (outsideProject(tab?.path || model.uri?.fsPath)) return {suggestions:[]};
          indexPendingDependencies(tab);
          const revision = getCompletionRevision(), workspace = getWorkspaceRevision(), index = global.ZanRelations.revision;
          const key = `${workspace}:${revision}:${index}:${model.getVersionId()}:${position.lineNumber}:${position.column}`;
          const cached = state.lspStatus.warmed && tab?.completion?.key === key ? tab.completion : null;
          const merge = items => global.ZanIntelliSense.provideCompletions(monaco, model, position, items, ['=', '(', ','].includes(context?.triggerCharacter));
          const local = merge(cached?.items || []);
          if (cached?.items) cached.token = token;
          if (local.suppressed || !tab || cached?.items) return local;
          if (cached?.promise && !cached.token.isCancellationRequested) return local.suggestions.length ? local : cached.promise;
          const request = tab.completion = { key, token, model, position, version: model.getVersionId() };
          if (!state.lspStatus.warmed) return local;
          const current = () => tab.completion === request && !token.isCancellationRequested &&
            !getSwitchingWorkspace() && workspace === getWorkspaceRevision() && revision === getCompletionRevision() && index === global.ZanRelations.revision &&
            !model.isDisposed() && model.getVersionId() === request.version && state.editor.getModel() === model && state.editor.getPosition()?.equals(position);
          request.promise = (async () => {
            await new Promise(resolve => setTimeout(resolve, 110));
            if (!current()) {
              if (tab.completion === request) tab.completion = null;
              return { suggestions: [] };
            }
            const params = lspPosFromMonaco(model, position);
            const res = params && await queryWithDependencies("wb_lsp_complete", tab, params, current);
            if (!current()) {
              if (tab.completion === request) tab.completion = null;
              return { suggestions: [] };
            }
            // Keep the visible location on failure, but let a reopen retry the query.
            request.promise = null;
            if (!res?.ok || !Array.isArray(res.items)) return local;
            request.items = completionItems(model, position, res.items);
            if (!local.suggestions.length) return merge(request.items);
            if (request.items.length) refreshCompletion(tab, request);
            return local;
          })();
          return local.suggestions.length ? local : request.promise;
        }
      });

      // Hover (paused debugger variable inspection -> LSP -> local ZanIntelliSense)
      monaco.languages.registerHoverProvider("zan", {
        provideHover: async function (model, position, token) {
          if (token.isCancellationRequested || outsideModel(model) || !global.ZanIntelliSense.isCodeWord(model,position)) return null;
          const binding = global.ZanIntelliSense.localAt(model,position);
          const st = state.dapStatus, frame = st.paused && st.frames?.find(f=>f.id===st.frameId);
          const inspector=getDebugInspector();
          let runtime=null;
          if (inspector && frame?.path && pathKey(findTabByModel(model)?.path)===pathKey(frame.path)) {
            runtime=await inspector.valueAt(position.lineNumber,position.column);
            if (token.isCancellationRequested || model.isDisposed()) return null;
            if (inspector!==getDebugInspector()) runtime=null;
          }
          const withRuntime=hover=>{
            if (runtime) hover.contents.unshift({value:'**当前栈帧**　`'+runtime.expression+' = '+String(runtime.value).replace(/`/g,'′')+'`'});
            return hover;
          };
          if (binding) return withRuntime(global.ZanIntelliSense.localHover(monaco,model,position,binding));
          const related = relationAtPosition(model, position);
          const tie=ambiguityAtPosition(model,position);
          if (tie) return withRuntime({contents:[{value:`**${tie.reason}**　Shift+F12 核对候选声明\n\n`+
            tie.candidates.map(s=>'`'+relationLabel(s)+'`').join('  \n'),isTrusted:false}]});
          const symbol = related?.resolvedSymbol || related?.symbol;
          const documented = global.ZanIntelliSense.symbolHover(monaco, model, position, symbol, related?.incoming, related?.memberRefs);
          if (documented && related?.ambiguous?.length) documented.contents.push({
            value:`${related.ambiguous.length} 处重载待核对，未计入引用。Shift+F12 查看`,isTrusted:false
          });
          if (documented && related.callbacks.length) {
            const d=related.delegate;
            const sig=d ? `${d.ret} ${symbol.name}(${d.params.map(p=>p.type+' '+p.name).join(', ')})` : '';
            documented.contents.push({value:(sig ? '`'+sig+'`\n\n' : '') +
              `**事件与委托**　${related.callbacks.length} 处 · Alt+Shift+H 查看关系`,isTrusted:false});
          }
          if (documented || runtime) return withRuntime(documented || {contents:[]});
          const local = global.ZanIntelliSense.provideHover(monaco, model, position);
          if (local?.hasSourceDocs || local?.specialized) {
            const library=libraryAtPosition(model,position);
            if (library) local.contents.push({value:`工程中已解析 ${library.incoming.length} 处${library.symbol.builtin?'内建':'库'}调用　Shift+F12 查看`,isTrusted:false});
            return local;
          }
          if (state.lspStatus.warmed) {
            const p = lspPosFromMonaco(model, position);
            if (p) {
              const res = await querySymbol("wb_lsp_hover", p, token);
              if (token.isCancellationRequested) return null;
              const r = res && res.ok ? res.result : null;
              if (r && r.contents) {
                if (r.range && !toMonacoRange(r.range).containsPosition(position)) return local;
                let text = "";
                if (typeof r.contents === "string") text = r.contents;
                else if (typeof r.contents.value === "string") text = r.contents.value;
                else if (Array.isArray(r.contents)) {
                  text = r.contents.map(c => typeof c === "string" ? c : (c && c.value) || "").join("\n\n");
                }
                text = text.trim();
                if (text) {
                  return {
                    range: r.range ? toMonacoRange(r.range) : undefined,
                    contents: [{ value: text }]
                  };
                }
              }
            }
          }
          return local;
        }
      });

      // The server can lose a parameter type while retaining the method, return
      // type and parameter names. Match the surviving parts, never the row number.
      function brokenSignatureMatches(remote,local) {
        if (!remote.label?.includes('<error>') || !Array.isArray(remote.parameters) ||
            remote.parameters.length!==local.parameters.length) return false;
        const head=sig=>sig.label.match(/^(\S+)\s+([\w.]+)\s*\(/);
        const server=head(remote), source=head(local);
        if (!server || !source || (server[1]!==source[1] && !server[1].endsWith('.'+source[1])) ||
            (server[2]!==source[2] && !source[2].endsWith('.'+server[2]))) return false;
        if (!remote.label.endsWith('('+remote.parameters.map(p=>p?.label).join(', ')+')')) return false;
        return remote.parameters.every((param,i)=>{
          const label=local.parameters[i].label;
          if (typeof param?.label!=='string' || label.includes('<error>')) return false;
          const error=param.label.match(/^<error>\s+(\w+)$/);
          return error ? label.endsWith(' '+error[1]) : param.label===label;
        });
      }

      // Show known parameters immediately while the edited document is still syncing.
      monaco.languages.registerSignatureHelpProvider("zan", {
        signatureHelpTriggerCharacters: ["(", ","],
        provideSignatureHelp: async function (model, position, token) {
          if (token.isCancellationRequested || outsideModel(model)) return null;
          const tab = findTabByModel(model);
          const localHint = () => {
            indexPendingDependencies(tab);
            return global.ZanIntelliSense.provideSignatureHelp(monaco, model, position);
          };
          const local = localHint();
          if (local && (tab?.sync?.text !== model.getValue() ||
              local.hasSourceDocs || local.specialized)) return local;
          if (state.lspStatus.warmed) {
            const p = lspPosFromMonaco(model, position);
            if (p) {
              const workspace = getWorkspaceRevision(), version = model.getVersionId();
              const revision = getCompletionRevision(), index = global.ZanRelations.revision;
              const sameCall = () => !token.isCancellationRequested && !getSwitchingWorkspace() && workspace === getWorkspaceRevision() &&
                !model.isDisposed() && model.getVersionId() === version && state.editor?.getModel() === model &&
                state.editor.getPosition()?.equals(position);
              const sameDependencies = () => revision === getCompletionRevision() && index === global.ZanRelations.revision;
              const res = await queryWithDependencies("wb_lsp_signature", tab, p, () => sameCall() && sameDependencies());
              if (!sameCall() || outsideProject(tab.path)) return null;
              if (!sameDependencies()) return localHint();
              const r = res && res.ok ? res.result : null;
              if (r && Array.isArray(r.signatures) && r.signatures.length > 0) {
                // Keep server documentation and the server's signature order. Use
                // a resolved local overload only when its parameter list is unique.
                const signatures = r.signatures.map(sig => ({
                  label: sig.label || "",
                  parameters: sig.parameters || [],
                  documentation: typeof sig.documentation === "string"
                    ? sig.documentation
                    : (sig.documentation && sig.documentation.value ? { value: sig.documentation.value } : undefined)
                }));
                let activeSignature = r.activeSignature || 0;
                if (local?.exactOverload) {
                  const params = sig => sig.label?.match(/\(.*\)/)?.[0].replace(/\s+/g,'');
                  const selected = local.value.signatures[local.value.activeSignature];
                  const expected = params(selected);
                  const matches = signatures.filter(sig=>expected && params(sig) === expected);
                  if (matches.length === 1) activeSignature = signatures.indexOf(matches[0]);
                  else if (!matches.length) {
                    const broken = signatures.filter(sig=>brokenSignatureMatches(sig,selected));
                    // Require a unique pairing in both directions.
                    if (broken.length===1 && !local.value.signatures.some(sig=>sig!==selected && brokenSignatureMatches(broken[0],sig))) {
                      const slot = broken[0];
                      activeSignature = signatures.indexOf(slot);
                      slot.label = selected.label;
                      slot.parameters = slot.parameters.map((p,i)=>({...p,label:selected.parameters[i].label}));
                    }
                  }
                }
                return {
                  value: {activeSignature, activeParameter: r.activeParameter || 0, signatures},
                  dispose: function () {}
                };
              }
            }
          }
          return local;
        }
      });

      registerRelations(monaco);

      // Only declarations confirmed by the current index may override a server target.
      monaco.languages.registerDefinitionProvider("zan", {
        provideDefinition: async function definition(model, position, token, localOnly=false) {
          if (token.isCancellationRequested || outsideModel(model) || !global.ZanIntelliSense.isCodeWord(model,position)) return null;
          const binding = global.ZanIntelliSense.localAt(model,position)?.binding;
          if (binding) return [{uri:model.uri,range:siteRange(binding.declaration)}];
          const version=model.getVersionId(), name=model.getWordAtPosition(position)?.word;
          flushPendingIndexEdits();
          const revision=global.ZanRelations.revision;
          const expired=()=>token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version;
          // A package refresh or move may finish while the server is answering.
          // Drop the old response and resolve once against the new index, without
          // a second RPC or an unbounded retry during background indexing.
          const changed=()=>global.ZanRelations.revision!==revision;
          const refresh=()=>localOnly ? null : definition(model,position,token,true);
          const tie=ambiguityAtPosition(model,position);
          if (tie) {
            const missing=await ensureModelsForPaths(tie.candidates.map(s=>s.path),token);
            if (expired()) return null;
            if (changed()) return refresh();
            if (missing.size || tie.candidates.length<2) return null;
            return tie.candidates.map(s=>({uri:modelUriForTab(s),range:siteRange(s)}));
          }
          const exact=relationAtPosition(model,position)?.symbol;
          const origin=findTabByModel(model)?.path;
          const targets = exact ? [exact] : global.ZanIntelliSense.definitionAt(model,position)
            .filter(t=>readableLocation(origin,t.path));
          const external=targets.length && targets.every(t=>/\.html?$/i.test(t.path) || global.ZanIntelliSense.sdkFile(t.path));
          if (!localOnly && !external && state.lspStatus.warmed) {
            const p = lspPosFromMonaco(model, position);
            if (p) {
              const res = await querySymbol("wb_lsp_definition", p, token);
              if (expired()) return null;
              if (changed()) return refresh();
              const sources = new Map();
              // An indexed call, shadowing local or other overload is never the
              // definition. Preserve additional targets outside the project index.
              const locations = res?.ok && Array.isArray(res.locations) ? res.locations.filter(loc=>{
                const path=relPathFromAny(loc?.fullPath || loc?.path);
                return readableLocation(origin,path) && (!exact || global.ZanRelations.sourceOf(path)===undefined) &&
                  matchesSymbolSource(path,loc?.range?.start,name,sources);
              }) : [];
              if (exact) {
                locations.unshift({path:exact.path,range:{start:{line:exact.line-1,character:exact.column-1}}});
              }
              if (locations.length) {
                // After a move the language server can still return a deleted URI. A failed
                // preview read must fall through to the current local declaration.
                const missing = await ensureModelsForPaths(locations.map(l => l.fullPath || l.path), token);
                if (expired()) return null;
                if (changed()) return refresh();
                const verified=new Map();
                const available = locations.filter(loc=>{
                  const path=relPathFromAny(loc.fullPath || loc.path);
                  return !missing.has(pathKey(path)) && matchesSymbolSource(path,loc.range.start,name,verified,true);
                });
                if (available.length) return available.map(loc => ({
                  uri: monaco.Uri.file(fullPathForRel(loc.fullPath || loc.path)),
                  range: siteRange({line:loc.range.start.line+1,column:loc.range.start.character+1,name})
                }));
              }
            }
          }
          if (!targets.length) return null;
          const missing=await ensureModelsForPaths(targets.map(t=>t.path),token);
          if (expired()) return null;
          if (changed()) return refresh();
          return targets.filter(t=>!missing.has(pathKey(t.path))).map(t=>({uri:modelUriForTab(t),range:siteRange(t)}));
        }
      });

      // References
      monaco.languages.registerReferenceProvider("zan", {
        async provideReferences(model, position, context, token) {
          flushPendingIndexEdits();
          const version=model.getVersionId(), revision=global.ZanRelations.revision;
          const hits = await referenceHits(model,position,context.includeDeclaration,token);
          const missing=await ensureModelsForPaths(hits.map(h=>h.path),token);
          if (token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version ||
              revision!==global.ZanRelations.revision) return [];
          return hits.filter(h=>!missing.has(pathKey(h.path))).map(h=>({uri:modelUriForTab(h),range:h.range}));
        }
      });

      // Formatting (优先走 zan-lsp，未就绪或空结果时自动降级本地 C#/Zan 智能缩进格式化)
      function localFormatZanCode(src,options) {
        const eol=src.includes('\r\n')?'\r\n':'\n',lines=src.split(/\r?\n/);
        const unit=options.insertSpaces?' '.repeat(options.tabSize):'\t';
        const {text,positions,inText}=global.ZanRelations.tokenize('',src);
        let index=0,depth=0,offset=0;
        return lines.map((line,n)=>{
          const initial=depth, start=index;
          while(index<text.length && positions[index].line===n+1){
            if(text[index]==='{') depth++;
            if(text[index]==='}') depth=Math.max(0,depth-1);
            index++;
          }
          // The indentation inside multiline strings is part of the literal.
          const protectedLine=inText(offset) || inText(offset+line.length);
          offset+=line.length+eol.length;
          if(protectedLine || !line.trim()) return line;
          const close=start<index && text[start]==='}'?1:0;
          return unit.repeat(Math.max(0,initial-close))+line.trim();
        }).join(eol);
      }
      monaco.languages.registerDocumentFormattingEditProvider("zan", {
        provideDocumentFormattingEdits: async function (model,options,token) {
          const version=model.getVersionId();
          const tab = findTabByModel(model);
          if (tab && state.lspStatus.warmed) {
            const res = await queryDocument("wb_lsp_format", { path: tab.path },token);
            if(token?.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return [];
            if (res && res.ok && Array.isArray(res.edits)) {
              return res.edits.map(te => ({
                range: toMonacoRange(te.range),
                text: te.newText || ""
              }));
            }
          }
          const original = model.getValue();
          const formatted = localFormatZanCode(original,model.getOptions());
          if (formatted === original) return [];
          return [{ range: model.getFullModelRange(), text: formatted }];
        }
      });

      // Share the current index with reference counts. Responses for an old
      // version must never overwrite highlights after an edit or a tab move.
      // Monaco normalizes mixed line endings at open. Both views still have
      // identical line/column pairs, including immediately after an undo.
      function presentationSource(model,tab){
        const source=model.getValue();
        return source!==tab.content && tab.content.replace(/\r\n/g,'\n')===source.replace(/\r\n/g,'\n') ? tab.content : source;
      }
      const keywordSet=new Set(ZAN_MONARCH.keywords);
      monaco.languages.registerDocumentSemanticTokensProvider('zan', {
        getLegend:()=>ZAN_SEMANTIC_LEGEND,
        onDidChange:watchPresentation,
        async provideDocumentSemanticTokens(model,previous,token){
          const tab=findTabByModel(model), version=model.getVersionId();
          if(!tab || !tools.settings.colors || outsideProject(tab.path)) return {data:new Uint32Array()};
          let remote;
          if(state.lspStatus.warmed && slowGate('semanticTokens',240)) {
            try {
              const res=await queryDocument('wb_lsp_semantic_tokens',{path:tab.path},token);
              if(token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return null;
              if(res?.ok) remote=res;
            } finally {slowRelease('semanticTokens');}
          }
          if(!tools.settings.colors) return {data:new Uint32Array()};
          const source=presentationSource(model,tab);
          const facts=!state.indexing && global.ZanRelations.facts(tab.path,source);
          return {data:tools.semanticTokens(facts,ZAN_SEMANTIC_LEGEND.tokenTypes,source,keywordSet,remote)};
        },
        releaseDocumentSemanticTokens() {}
      });

      // Merge server and local hints by kind and exact UTF-16 position.
      monaco.languages.registerInlayHintsProvider('zan', {
        onDidChangeInlayHints:watchPresentation,
        async provideInlayHints(model,range,token){
          const tab=findTabByModel(model), version=model.getVersionId(), empty={hints:[],dispose(){}};
          if(!tab || outsideProject(tab.path)) return empty;
          const facts=!state.indexing && global.ZanRelations.facts(tab.path,presentationSource(model,tab));
          const local=tools.hints(facts,model,range,tools.settings);
          let remote=[];
          if((tools.settings.types || tools.settings.parameters) && state.lspStatus.warmed && slowGate('inlayHints',300)){
            try {
              const res=await queryDocument('wb_lsp_inlay_hints',{path:tab.path,
                startLine:range.startLineNumber-1,startCharacter:range.startColumn-1,
                endLine:range.endLineNumber-1,endCharacter:range.endColumn-1},token);
              if(token.isCancellationRequested || model.isDisposed() || model.getVersionId()!==version) return empty;
              if(res?.ok && Array.isArray(res.hints) && res.hints.length) {
                remote=tools.serverHints(global.ZanIntelliSense.syntaxForModel(model).tokens,res.hints,range);
              }
            } finally {slowRelease('inlayHints');}
          }
          const hints=tools.mergeHints(local,remote,tools.settings);
          if(tools.settings.inlineDebug && getDebugInspector() && state.dapStatus.paused) {
            for(const item of getDebugInspector().inlineValues(tab.path,range,model.getValue())) {
              hints.push({position:{lineNumber:item.line,column:model.getLineMaxColumn(item.line)},kind:1,
                label:'  ◂ '+item.label,paddingLeft:true,tooltip:'暂停位置的当前值 · '+item.label});
            }
          }
          return {hints,dispose(){}};
        }
      });

      // VS C# 风格本地快速修复：自动导入缺失 using + 整理排序 using
      const ZAN_TYPE_TO_NS = {
        ...ZAN_KNOWN_STD_TYPES,
        List: "System.Collections.Generic", Dictionary: "System.Collections.Generic", HashSet: "System.Collections.Generic", Queue: "System.Collections.Generic", Stack: "System.Collections.Generic",
        File: "System.IO", Directory: "System.IO", Path: "System.IO", StreamReader: "System.IO", StreamWriter: "System.IO",
        StringBuilder: "System.Text", Encoding: "System.Text", Regex: "System.Text.RegularExpressions",
        Thread: "System.Threading", Mutex: "System.Threading", CancellationToken: "System.Threading",
        HttpClient: "Zan.Net.Http.Client", HttpServer: "Zan.Net.Http", WebSocket: "Zan.Net.WebSocket",
        WebSocketClient: "Zan.Net.WebSocket", WebSocketConnection: "Zan.Net.WebSocket",
        JsonValue: "Zan.Json", JsonParser: "Zan.Json",
        Form: "Zan.Gui.Markup.Forms", HtmlView: "Zan.Gui.Markup", Html: "Zan.Gui.Markup",
        Button: "Zan.Gui.Widget", Label: "Zan.Gui.Widget", Input: "Zan.Gui.Widget", Card: "Zan.Gui.Widget", Tabs: "Zan.Gui.Widget", Switch: "Zan.Gui.Widget",
        DataGrid: "Zan.Gui.DataTable", ChartHost: "Zan.Gui.Charts", QrCode: "Zan.Gui.Barcode",
        Process: "System.Diagnostics", Stopwatch: "System.Diagnostics"
      };
      // Open the destination as a real workbench tab so the edit participates in save,
      // dirty state, undo, navigation history and incremental language service updates.
      monaco.editor.registerCommand('zan.generateMethod', async (_accessor, request) => {
        const { root, path, modelId, version, line, column, fix } = request;
        const origin = state.modelsByKey[pathKey(path)];
        const validOrigin = () => root === state.workspaceRoot && origin?.id === modelId &&
          !outsideProject(path) && !outsideProject(fix.path) &&
          !origin.isDisposed() && origin.getVersionId() === version && !state.indexing;
        const stale = () => global.showToast?.('代码已变化，请在调用处重新按 Ctrl+.');
        const source=getActiveTab();
        if (!source || !validOrigin() || state.editor.getModel() !== origin) return stale();
        const same = pathKey(fix.path) === pathKey(path);
        return withModelHolds([source],async()=>{
          if (!same && !(await openFile(fix.path))) return;
          const model = state.editor.getModel(), tab = getActiveTab();
          if (!validOrigin() || !tab || pathKey(tab.path) !== pathKey(fix.path) || model !== state.modelsByKey[pathKey(tab.path)]) return stale();
          flushPendingIndexEdits();
          const options = model.getOptions();
          const indent = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
          // Recompute after opening, since the file or its declarations may have changed on disk.
          const edit = global.ZanActions.generateMethod(path, origin.getValue(), line, column, indent);
          if (!edit || edit.path !== fix.path || edit.signature !== fix.signature ||
              global.ZanRelations.sourceOf(tab.path) !== model.getValue()) return stale();
          const previous=same ? navigation.capture() : null;
          const at = model.getPositionAt(edit.start);
          state.editor.pushUndoStop();
          if (!state.editor.executeEdits('zan.generateMethod', [{ range: monaco.Range.fromPositions(at), text: edit.text }])) return navigation.release(previous);
          state.editor.pushUndoStop();
          indexTab(tab);
          const offset = edit.start + edit.text.indexOf(edit.placeholder);
          const range = monaco.Range.fromPositions(model.getPositionAt(offset), model.getPositionAt(offset + edit.placeholder.length));
          state.editor.setSelection(range);
          navigation.commit(previous);
          state.editor.revealRangeInCenter(range);
          state.editor.focus();
        });
      });

      // A sibling or a base can change while the menu is open without advancing this model's version.
      const memberGenerators = ['implement', 'generateConstructor', 'generateProperties'];
      monaco.editor.registerCommand('zan.generateMembers', (_accessor, request) => {
        const { root, workspace, path, modelId, version, line, column, selection, kind, fix } = request;
        const model = state.editor.getModel(), tab = getActiveTab();
        const stale = () => global.showToast?.('代码已变化，请重新按 Ctrl+.');
        if (getSwitchingWorkspace() || workspace !== getWorkspaceRevision() || root !== state.workspaceRoot || state.indexing ||
            !model || model.isDisposed() || model.id !== modelId || model.getVersionId() !== version ||
            !tab || tab.readOnly || tab.path !== path || outsideProject(path) || state.modelsByKey[pathKey(path)] !== model ||
            !memberGenerators.includes(kind)) return stale();
        flushPendingIndexEdits();
        const options = model.getOptions();
        const indent = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
        const edit = global.ZanActions[kind](path, model.getValue(), line, column, indent, selection);
        if (!edit || edit.start !== fix.start || edit.text !== fix.text) return stale();
        const range = monaco.Range.fromPositions(model.getPositionAt(edit.start));
        state.editor.pushUndoStop();
        if (!state.editor.executeEdits('zan.generateMembers', [{ range, text: edit.text }])) return stale();
        state.editor.pushUndoStop();
        indexTab(tab);
      });

      monaco.editor.registerCommand('zan.previewExtraction', (_accessor, request) => previewExtraction(request.kind, request));

      function buildLocalQuickFixes(model, range, tab, manual) {
        const actions = [];
        const text = model.getValue();
        const lines = text.split(/\r?\n/);
        const isCn = !!global.ZanRelations?.detectChineseStyle?.(text);
        // Automatic lightbulb requests inside method bodies should not defeat the edit debounce.
        if (tab && !state.indexing && (manual || /(?:\b(?:class|struct)\b|(?:^|[^A-Za-z0-9_\u4e00-\u9fff])(?:类|结构体)(?![A-Za-z0-9_\u4e00-\u9fff]))/.test(lines[range.startLineNumber - 1]) ||
            global.ZanRelations.declarationAt(tab.path, range.startLineNumber, range.startColumn) ||
            global.ZanRelations.fieldOwnerAt(tab.path, range.startLineNumber, range.startColumn) ||
            global.ZanRelations.callAt(tab.path, range.startLineNumber, range.startColumn, text))) {
          flushPendingIndexEdits();
          const options = model.getOptions();
          const indent = options.insertSpaces ? " ".repeat(options.tabSize) : "\t";
          const args = [tab.path, text, range.startLineNumber, range.startColumn, indent];
          const selection = range.isEmpty() ? null : {
            start: model.getOffsetAt(range.getStartPosition()), end: model.getOffsetAt(range.getEndPosition())
          };
          if (manual && selection) for (const plan of selectionPlans(model, tab, selection)) {
            actions.push({ title: plan.title, kind: 'refactor.extract.' + (plan.kind === 'local' ? 'variable' : 'function'),
              command: { id: 'zan.previewExtraction', title: plan.title, arguments: [{ kind: plan.kind, modelId: model.id,
                version: model.getVersionId(), selection }] } });
          }
          if(manual && !selection) {
            const syntax=global.ZanIntelliSense.syntaxForModel(model,tab.path);
            const cursor=model.getOffsetAt(range.getStartPosition());
            for(const body of syntax.bodies) for(const b of body.variables){
              if(!b.inferred || b.declaration.line!==range.startLineNumber) continue;
              const before=text.slice(0,b.declaration.offset), match=/(?:\bvar|自动)\s+$/.exec(before);
              if(!match || cursor<match.index || cursor>b.declaration.offset+b.name.length) continue;
              const actual=global.ZanIntelliSense.inferredType(model,b);
              if(!actual || !/^[a-zA-Z_\u4e00-\u9fff\u3400-\u4dbf][\w\u4e00-\u9fff\u3400-\u4dbf]*(?:<[a-zA-Z0-9_\u4e00-\u9fff\u3400-\u4dbf, <>\[\]]+>)?(?:\[\])*$/.test(actual) || ['var','void'].includes(actual)) continue;
              const kwLen=match[0].trim().length;
              const displayType=(isCn && global.ZanIntelliSenseCatalog?.EN_TO_CN_ALIASES?.[actual]?.[0]) || actual;
              const at=model.getPositionAt(match.index);
              actions.push({title:'使用显式类型 '+displayType,kind:'refactor.rewrite',edit:{edits:[{resource:model.uri,
                versionId:model.getVersionId(),textEdit:{range:new monaco.Range(at.lineNumber,at.column,at.lineNumber,at.column+kwLen),text:displayType}}]}});
            }
          }
          const method = global.ZanActions.generateMethod(...args);
          if (method) {
            actions.push({ title: method.title, kind: 'quickfix', isPreferred: true,
              command: { id: 'zan.generateMethod', title: method.title, arguments: [{ root: state.workspaceRoot,
                path: tab.path, modelId: model.id, version: model.getVersionId(), line: range.startLineNumber,
                column: range.startColumn, fix: { path: method.path, signature: method.signature } }] } });
          }
          for (const kind of memberGenerators) {
            const fix = global.ZanActions[kind](...args, selection);
            if (!fix) continue;
            actions.push({
              title: fix.title, kind: 'quickfix', isPreferred: kind === 'implement',
              command: { id: 'zan.generateMembers', title: fix.title, arguments: [{
                root: state.workspaceRoot, workspace: getWorkspaceRevision(), path: tab.path, modelId: model.id,
                version: model.getVersionId(), line: range.startLineNumber, column: range.startColumn, selection, kind, fix
              }] }
            });
          }
        }
        if (!manual && (!tab || global.ZanRelations.sourceOf(tab.path) !== text)) return actions;
        const syntax = global.ZanIntelliSense.syntaxForModel(model, tab?.path);
        if (!syntax.meta.safe) return actions;
        const usingLines = syntax.meta.imports.map(({line}) => ({line,raw:lines[line-1].trim()}));
        const word = model.getWordAtPosition(range.getStartPosition());
        if (word) {
          const offset = model.getOffsetAt({lineNumber:range.startLineNumber,column:word.startColumn});
          const plan = global.ZanRelations.importPlan(syntax, offset, word.word, ZAN_TYPE_TO_NS);
          const importKw = isCn ? '引入' : 'using';
          for (const ns of plan?.namespaces || []) {
            actions.push({
              title: `添加 ${importKw} ${ns};`, kind: 'quickfix', isPreferred: plan.namespaces.length === 1,
              edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(),
                textEdit: { range: new monaco.Range(plan.line, 1, plan.line, 1), text: `${importKw} ${ns};${model.getEOL()}` }
              }] }
            });
          }
        }
        // Never replace comments, declarations or separate scopes between imports.
        if (usingLines.length >= 2 && usingLines.every((u, i) => u.line === usingLines[0].line + i &&
            /^(?:using|引入)\s+[A-Za-z0-9_.\u4e00-\u9fff\u3400-\u4dbf]+\s*;$/.test(u.raw) &&
            (lines[u.line - 1].startsWith('using') || lines[u.line - 1].startsWith('引入')))) {
          const firstLn = usingLines[0].line;
          const lastLn = usingLines[usingLines.length - 1].line;
          const uniqueSorted = Array.from(new Set(usingLines.map(u => u.raw))).sort();
          const curBlock = lines.slice(firstLn - 1, lastLn).map(s => s.trim()).filter(Boolean).join("\n");
          const newBlock = uniqueSorted.join("\n");
          if (curBlock !== newBlock) {
            actions.push({
              title: isCn ? "整理 引入 / using 指令（去重并排序）" : "整理 using 指令（去重并排序）",
              kind: "source.organizeImports",
              edit: {
                edits: [{
                  resource: model.uri,
                  versionId: model.getVersionId(),
                  textEdit: {
                    range: new monaco.Range(firstLn, 1, lastLn, lines[lastLn - 1].length + 1),
                    text: newBlock
                  }
                }]
              }
            });
          }
        }
        return actions;
      }

      // Code Actions (Ctrl+. QuickFix & Organize Usings：本地即时响应 + zan-lsp 合并)
      monaco.languages.registerCodeActionProvider("zan", {
        provideCodeActions: async function (model, range, context, token) {
          const tab = findTabByModel(model);
          if (outsideProject(tab?.path || model.uri?.fsPath)) return { actions:[], dispose() {} };
          const version = model.getVersionId();
          const manual = context.trigger === monaco.languages.CodeActionTriggerType.Invoke;
          const localActions = buildLocalQuickFixes(model, range, tab, manual);
          if (!tab) return { actions: localActions, dispose() {} };
          const rawDiags = getDiagsForPath(tab.path).filter(d => monaco.Range.areIntersectingOrTouching(toMonacoRange(d.range), range));
          const fixes = rawDiags.filter(d => d.fix).map(({fix}) => ({
            title: fix.title, kind: 'quickfix', isPreferred: true,
            edit: { edits: [{resource: model.uri, versionId:version, textEdit:{range:toMonacoRange(fix.range), text:fix.text}}] }
          }));
          localActions.unshift(...fixes);
          if (!state.lspStatus.warmed || (!manual && !slowGate('codeAction', 350))) {
            return { actions: localActions, dispose() {} };
          }
          let timeout;
          try {
            const query = queryDocument("wb_lsp_code_actions", {
              path: tab.path,
              startLine: Math.max(0, range.startLineNumber - 1),
              startCharacter: Math.max(0, range.startColumn - 1),
              endLine: Math.max(0, range.endLineNumber - 1),
              endCharacter: Math.max(0, range.endColumn - 1),
              diagnostics: rawDiags
            }, token).finally(() => { if (!manual) slowRelease("codeAction"); });
            // Keep local fixes available when the language server is busy.
            const res = localActions.length ? await Promise.race([query, new Promise(resolve => {
              timeout = setTimeout(() => resolve(null), 180);
            })]) : await query;
            if (token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version || outsideProject(tab.path)) {
              return { actions: [], dispose() {} };
            }
            // Standalone bulk edits require an existing model for each URI.
            // Keep open targets available until Monaco releases this action list.
            const targets=new Set();
            const lspActions = (res && res.ok && Array.isArray(res.actions)) ? res.actions.filter(a => {
              if (a.files?.some(f=>outsideProject(f.path) || outsideProject(f.fullPath) ||
                  !sameTarget(tab.path,relPathFromAny(f.path || f.fullPath)))) return false;
              const addImport = /^Add 'using ([\w.]+);'$/.exec(a.title);
              if (addImport) {
                const meta = global.ZanIntelliSense.syntaxForModel(model, tab.path).meta;
                if (!meta.safe || meta.namespace === addImport[1] || meta.imports.some(u => u.name === addImport[1]) ||
                    localActions.some(f => f.title === `添加 using ${addImport[1]};` || f.title === `添加 引入 ${addImport[1]};`)) return false;
              }
              // Reject an unverified typo edit targeting an argument, punctuation,
              // or another word. Prefer the checked, version-bound local action.
              if (!/^Change to '/.test(a.title)) return true;
              const file = a.files?.[0], edit = file?.edits?.[0];
              if (!edit || a.files.length !== 1 || file.edits.length !== 1 ||
                  pathKey(relPathFromAny(file.path || file.fullPath)) !== pathKey(tab.path)) return false;
              const target = toMonacoRange(edit.range);
              if (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(model.getValueInRange(target))) return false;
              return rawDiags.some(d => d.identifier === model.getValueInRange(target) &&
                target.equalsRange(toMonacoRange(d.range)) && d.fix?.text !== edit.newText);
            }).map(a => {
              const edits = [];
              (a.files || []).forEach(f => {
                const rel=relPathFromAny(f.path || f.fullPath), key=pathKey(rel);
                const owner=key===pathKey(tab.path) ? tab : state.tabs.find(t=>pathKey(t.path)===key);
                const target=owner===tab ? model : owner && getOrCreateModel(owner);
                if (target) targets.add(owner);
                const resource=target?.uri || monaco.Uri.file(fullPathForRel(rel));
                const versionId=target===model ? version : target?.getVersionId();
                (f.edits || []).forEach(te => {
                  edits.push({
                    resource,versionId,
                    textEdit: { range: toMonacoRange(te.range), text: te.newText || "" }
                  });
                });
              });
              return {
                title: a.title || "Quick Fix",
                kind: a.kind || "quickfix",
                isPreferred: !!a.isPreferred,
                edit: edits.length > 0 ? { edits } : undefined
              };
            }) : [];
            return {
              actions: localActions.concat(lspActions),
              dispose: holdModels(targets)
            };
          } finally {
            clearTimeout(timeout);
          }
        }
      });

      // DocumentHighlight
      monaco.languages.registerDocumentHighlightProvider("zan", {
        provideDocumentHighlights: async function (model, position, token) {
          if (outsideModel(model) || !global.ZanIntelliSense.isCodeWord(model,position)) return [];
          const binding = global.ZanIntelliSense.localAt(model,position)?.binding;
          if (binding) {
            const kind = monaco.languages.DocumentHighlightKind;
            return [binding.declaration,...binding.uses].map(site=>({
              range:siteRange(site),kind:site.access === 'read' ? kind.Read : kind.Write
            }));
          }
          const data=relationAtPosition(model,position);
          if (data?.memberRefs) {
            const path=pathKey(findTabByModel(model).path), kind=monaco.languages.DocumentHighlightKind;
            return [data.symbol,...data.memberRefs.map(e=>e.site)].filter(site=>pathKey(site.path)===path)
              .map(site=>({range:siteRange(site),kind:site.access==='read'?kind.Read:kind.Write}));
          }
          // Method calls and delegate references are separate from field reads.
          // Use the same resolved declaration as Shift+F12, never just its spelling.
          if (data?.symbol.kind==='method' && !data.symbol.ctor && !state.indexing && !ambiguityAtPosition(model,position)) {
            const tab=findTabByModel(model), path=pathKey(tab.path);
            const word=model.getWordAtPosition(position);
            if (word?.word===data.symbol.name && global.ZanRelations.sourceOf(tab.path)===presentationSource(model,tab)) {
              const sites=[data.symbol,...data.incoming.map(e=>e.site),...data.callbackRefs.map(e=>e.site)]
                .filter(site=>pathKey(site.path)===path && site.name===word.word);
              if (sites.some(site=>site.line===position.lineNumber && site.column===word.startColumn))
                return sites.map(site=>({range:siteRange(site),kind:monaco.languages.DocumentHighlightKind.Text}));
            }
          }
          if (!state.lspStatus.warmed) return [];
          const p = lspPosFromMonaco(model, position);
          if (!p) return [];
          if (!slowGate("docHighlight", 180)) return [];
          try {
            const name=model.getWordAtPosition(position)?.word;
            const res = await queryDocument("wb_lsp_highlight", p, token);
            if (!res?.ok || !Array.isArray(res.highlights) || model.isDisposed()) return [];
            const tokens=global.ZanIntelliSense.syntaxForModel(model).tokens;
            return res.highlights.filter(h=>tools.nameAt(tokens,h?.range?.start,name)).map(h => ({
              range: siteRange({line:h.range.start.line+1,column:h.range.start.character+1,name}),
              kind: Math.max(0, (h.kind || 1) - 1)
            }));
          } finally {
            slowRelease("docHighlight");
          }
        }
      });

      // FoldingRange
      monaco.languages.registerFoldingRangeProvider("zan", {
        provideFoldingRanges: async function (model) {
          if (!state.lspStatus.warmed) return [];
          const tab = findTabByModel(model);
          if (!tab) return [];
          if (!slowGate("folding", 500)) return [];
          try {
            const res = await queryDocument("wb_lsp_folding", { path: tab.path });
            if (!res || !res.ok || !Array.isArray(res.ranges)) return [];
            return res.ranges.map(fr => ({
              start: Math.max(1, (fr.startLine || 0) + 1),
              end: Math.max(1, (fr.endLine || 0) + 1),
              kind: fr.kind === "comment"
                ? monaco.languages.FoldingRangeKind.Comment
                : (fr.kind === "imports" ? monaco.languages.FoldingRangeKind.Imports : monaco.languages.FoldingRangeKind.Region)
            }));
          } finally {
            slowRelease("folding");
          }
        }
      });

      // Cross-file Ctrl+Click / F12 opener
      monaco.editor.registerEditorOpener({
        openCodeEditor: async function (_source, resource, selectionOrPosition) {
          const fsPath = resource?.scheme==='zan-builtin' ? resource.toString() : resource && resource.fsPath ? resource.fsPath : (resource ? resource.path : "");
          if (!fsPath) return false;
          const rel = relPathFromAny(fsPath);
          let ln = 1;
          let col = 1;
          if (selectionOrPosition) {
            ln = selectionOrPosition.startLineNumber || selectionOrPosition.lineNumber || 1;
            col = selectionOrPosition.startColumn || selectionOrPosition.column || 1;
          }
          await openFile(rel, ln, col);
          return true;
        }
      });

      global.ZanEditorHtmlCss?.registerProviders?.(monaco, ctx);
    }

    return { registerProviders };
  }

  const CN_PUNCT_MAP = {
    '（': '(', '）': ')',
    '「': '{', '」': '}', '『': '{', '』': '}', '｛': '{', '｝': '}',
    '【': '[', '】': ']', '［': '[', '］': ']',
    '《': '<', '》': '>', '＜': '<', '＞': '>',
    '；': ';', '，': ',', '：': ':', '。': '.',
    '“': '"', '”': '"', '‘': "'", '’': "'",
    '！': '!', '？': '?',
    '＝': '=', '＋': '+', '－': '-', '＊': '*', '／': '/', '％': '%',
    '＆': '&', '｜': '|', '～': '~', '＠': '@', '＃': '#', '＄': '$', '＾': '^', '＿': '_'
  };

  function hasConvertiblePunctuation(text) {
    for (let i = 0; i < text.length; i++) {
      if (CN_PUNCT_MAP[text[i]]) return true;
    }
    return false;
  }

  function computePunctuationEdits(source, spans) {
    if (!source || !Array.isArray(spans) || !spans.length) return [];
    let anyCandidate = false;
    for (const sp of spans) {
      const start = Math.max(0, sp.start | 0);
      const end = Math.min(source.length, sp.end | 0);
      if (end > start && hasConvertiblePunctuation(source.slice(start, end))) {
        anyCandidate = true;
        break;
      }
    }
    if (!anyCandidate) return [];
    const tok = global.ZanRelations?.tokenize?.('', source);
    if (!tok) return [];
    const edits = [];
    for (const sp of spans) {
      const start = Math.max(0, sp.start | 0);
      const end = Math.min(source.length, sp.end | 0);
      let openQuote = null;
      let inLineComment = false;
      let prevOut = start > 0 ? source[start - 1] : '';
      for (let i = start; i < end; i++) {
        const ch = source[i];
        if (ch === '\n' || ch === '\r') {
          openQuote = null;
          inLineComment = false;
          prevOut = ch;
          continue;
        }
        if (inLineComment) {
          prevOut = ch;
          continue;
        }
        if (openQuote) {
          const mapped = CN_PUNCT_MAP[ch];
          if ((ch === openQuote || mapped === openQuote) && prevOut !== '\\') {
            const closing = openQuote;
            if (mapped === closing) edits.push({ offset: i, text: closing });
            openQuote = null;
            prevOut = closing;
          } else {
            prevOut = ch;
          }
          continue;
        }
        if (tok.inText(i)) {
          prevOut = ch;
          continue;
        }
        const mapped = CN_PUNCT_MAP[ch];
        if (mapped) {
          edits.push({ offset: i, text: mapped });
          if (mapped === '"' || mapped === "'") {
            openQuote = mapped;
          } else if (mapped === '/' && prevOut === '/') {
            inLineComment = true;
          }
          prevOut = mapped;
        } else {
          if (ch === '/' && prevOut === '/') inLineComment = true;
          prevOut = ch;
        }
      }
    }
    return edits;
  }

  function attachPunctuationConverter(monaco, ed, state) {
    if (!monaco || !ed) return;
    let converting = false;
    let composing = false;
    let compModel = null;
    let compStart = Infinity;
    let compEnd = -1;

    function applySpans(model, spans) {
      if (converting || !model || model.isDisposed() || model.getLanguageId() !== 'zan') return;
      if (ed.getModel() !== model) return;
      if (ed.getOption?.(monaco.editor.EditorOption.readOnly)) return;
      const source = model.getValue();
      const rawEdits = computePunctuationEdits(source, spans);
      if (!rawEdits.length) return;
      const monacoEdits = rawEdits.map(e => {
        const startPos = model.getPositionAt(e.offset);
        const endPos = model.getPositionAt(e.offset + 1);
        return {
          range: new monaco.Range(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column),
          text: e.text,
          forceMoveMarkers: false
        };
      });
      const selections = ed.getSelections();
      converting = true;
      try {
        ed.executeEdits('zan.imePunctuation', monacoEdits, selections);
      } finally {
        converting = false;
      }
    }

    ed.onDidCompositionStart(() => {
      composing = true;
      compModel = ed.getModel();
      compStart = Infinity;
      compEnd = -1;
    });

    ed.onDidCompositionEnd(() => {
      composing = false;
      const model = compModel;
      const start = compStart;
      const end = compEnd;
      compModel = null;
      compStart = Infinity;
      compEnd = -1;
      if (!model || model.isDisposed() || start === Infinity || end <= start || (end - start) > 64) return;
      setTimeout(() => {
        if (composing || ed.getModel() !== model || model.isDisposed()) return;
        const clampedEnd = Math.min(end, model.getValueLength());
        if (clampedEnd > start) applySpans(model, [{ start, end: clampedEnd }]);
      }, 0);
    });

    ed.onDidChangeModelContent(ev => {
      if (converting || ev.isUndoing || ev.isRedoing || ev.isFlush || state?.suppressModelSync) return;
      const model = ed.getModel();
      if (!model || model.isDisposed() || model.getLanguageId() !== 'zan') return;
      const sorted = ev.changes.slice().sort((a, b) => a.rangeOffset - b.rangeOffset);
      let delta = 0;
      const spans = [];
      for (const ch of sorted) {
        const start = ch.rangeOffset + delta;
        const end = start + ch.text.length;
        delta += ch.text.length - ch.rangeLength;
        if (ch.text.length > 0 && ch.text.length <= 32) {
          spans.push({ start, end });
        }
      }
      if (!spans.length) return;
      if (composing) {
        if (compModel !== model) {
          compModel = model;
          compStart = Infinity;
          compEnd = -1;
        }
        if (compEnd >= 0) compEnd = Math.max(0, compEnd + delta);
        for (const sp of spans) {
          if (sp.start < compStart) compStart = sp.start;
          if (sp.end > compEnd) compEnd = sp.end;
        }
        return;
      }
      applySpans(model, spans);
    });
  }

  global.ZanEditorLanguage = { init, computePunctuationEdits, attachPunctuationConverter };
})(window);
