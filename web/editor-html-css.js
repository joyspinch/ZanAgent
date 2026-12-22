/**
 * editor-html-css.js
 * Zan.Gui HTML / CSS 模板智能补全、悬停、双向 F12 跳转与快速生成事件方法
 */
(function (global) {
  "use strict";

  const ZAN_HTML_ATTRS = [
    { label: "@click", insertText: '@click="$1"', detail: "Zan.Gui 点击事件绑定", doc: "绑定到伴生 `.zan` 窗体类中的事件响应方法" },
    { label: "@change", insertText: '@change="$1"', detail: "Zan.Gui 值变更事件绑定", doc: "输入框/下拉框/开关值变更时触发的 `.zan` 方法" },
    { label: "@input", insertText: '@input="$1"', detail: "Zan.Gui 实时输入事件绑定", doc: "输入内容变化时实时触发的 `.zan` 方法" },
    { label: "@submit", insertText: '@submit="$1"', detail: "Zan.Gui 表单提交事件绑定", doc: "表单提交时触发的 `.zan` 方法" },
    { label: "@keydown", insertText: '@keydown="$1"', detail: "Zan.Gui 按键按下事件", doc: "键盘按下时触发的 `.zan` 方法" },
    { label: "@keyup", insertText: '@keyup="$1"', detail: "Zan.Gui 按键抬起事件", doc: "键盘抬起时触发的 `.zan` 方法" },
    { label: "@focus", insertText: '@focus="$1"', detail: "Zan.Gui 获得焦点事件", doc: "控件获得焦点时触发的 `.zan` 方法" },
    { label: "@blur", insertText: '@blur="$1"', detail: "Zan.Gui 失去焦点事件", doc: "控件失去焦点时触发的 `.zan` 方法" },
    { label: "z-if", insertText: 'z-if="$1"', detail: "Zan.Gui 条件渲染", doc: "根据伴生 `.zan` 中的布尔/Signal 表达式控制显隐" },
    { label: "z-for", insertText: 'z-for="$1"', detail: "Zan.Gui 列表渲染", doc: "遍历伴生 `.zan` 中的集合渲染重复节点" },
    { label: "z-model", insertText: 'z-model="$1"', detail: "Zan.Gui 双向数据绑定", doc: "与伴生 `.zan` 中的 `Signal<T>` 双向绑定" },
    { label: "variant", insertText: 'variant="${1|primary,secondary,danger,ghost|}"', detail: "Zan.Gui 控件变体样式", doc: "常用值：primary / secondary / danger / ghost" }
  ];

  const EVENT_ATTR_RE = /(?:@|data-on-)(?:click|change|input|submit|keydown|keyup|focus|blur|dblclick|mousedown|mouseup)\s*=\s*(["'])([^"']*)$/i;
  const BIND_ATTR_RE = /(?:z-if|z-for|z-model|z-bind(?::[\w-]+)?)\s*=\s*(["'])([^"']*)$/i;
  const CLASS_ATTR_RE = /\bclass\s*=\s*(["'])([^"']*)$/i;
  const MUSTACHE_RE = /\{\{\s*([A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf.]*)$/;

  function analyzeHtmlCursor(lineContent, column) {
    const col = Math.max(1, column | 0);
    const before = String(lineContent || "").slice(0, col - 1);
    const after = String(lineContent || "").slice(col - 1);

    // 1. Inside {{ ... }} interpolation
    const mm = MUSTACHE_RE.exec(before);
    if (mm) {
      const rest = /^([A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)/.exec(after)?.[1] || "";
      const token = mm[1] + rest;
      const startColumn = col - mm[1].length;
      return { kind: "binding", prefix: mm[1], value: token, startColumn, endColumn: col + rest.length };
    }

    // 2. Inside @event="..."
    const em = EVENT_ATTR_RE.exec(before);
    if (em) {
      const quote = em[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      const fullVal = (em[2] + tail).trim();
      const startColumn = col - em[2].length;
      return { kind: "event", prefix: em[2], value: fullVal, startColumn, endColumn: col + tail.length };
    }

    // 3. Inside z-if / z-model / z-bind="..."
    const bm = BIND_ATTR_RE.exec(before);
    if (bm) {
      const quote = bm[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      const wordBefore = /([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)$/.exec(bm[2])?.[1] || "";
      const wordAfter = /^([A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)/.exec(tail)?.[1] || "";
      return {
        kind: "binding",
        prefix: wordBefore,
        value: wordBefore + wordAfter,
        startColumn: col - wordBefore.length,
        endColumn: col + wordAfter.length
      };
    }

    // 4. Inside class="foo bar"
    const cm = CLASS_ATTR_RE.exec(before);
    if (cm) {
      const quote = cm[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      const wordBefore = /([A-Za-z0-9_\-\u4e00-\u9fff]*)$/.exec(cm[2])?.[1] || "";
      const wordAfter = /^([A-Za-z0-9_\-\u4e00-\u9fff]*)/.exec(tail)?.[1] || "";
      return {
        kind: "class",
        prefix: wordBefore,
        value: wordBefore + wordAfter,
        startColumn: col - wordBefore.length,
        endColumn: col + wordAfter.length
      };
    }

    // 5. Inside <link ... href="foo.css">
    const linkMatch = /<link\b[^>]*\bhref\s*=\s*(["'])([^"']*)$/i.exec(before);
    if (linkMatch) {
      const quote = linkMatch[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      return {
        kind: "linkHref",
        prefix: linkMatch[2],
        value: (linkMatch[2] + tail).trim(),
        startColumn: col - linkMatch[2].length,
        endColumn: col + tail.length
      };
    }

    // 6. Attribute name position inside an open HTML tag (`<button @...`)
    const lastLt = before.lastIndexOf("<");
    const lastGt = before.lastIndexOf(">");
    if (lastLt > lastGt && !/^<\s*\//.test(before.slice(lastLt))) {
      const tagBody = before.slice(lastLt);
      if (/\s[@A-Za-z0-9_-]*$/.test(tagBody)) {
        const attrPref = /([@A-Za-z0-9_-]*)$/.exec(tagBody)?.[1] || "";
        return { kind: "attrName", prefix: attrPref, value: attrPref, startColumn: col - attrPref.length, endColumn: col };
      }
    }

    return null;
  }

  function analyzeZanStringCursor(lineContent, column) {
    const col = Math.max(1, column | 0);
    const before = String(lineContent || "").slice(0, col - 1);
    const after = String(lineContent || "").slice(col - 1);

    // [HtmlView("MainForm.html")]
    const hv = /\[\s*HtmlView\s*\(\s*(["'])([^"']*)$/.exec(before);
    if (hv) {
      const quote = hv[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      return {
        kind: "htmlViewPath",
        prefix: hv[2],
        value: (hv[2] + tail).trim(),
        startColumn: col - hv[2].length,
        endColumn: col + tail.length
      };
    }

    // AddClass("kw-toolbar") / RemoveClass("kw-toolbar")
    const cls = /\.\s*(?:AddClass|RemoveClass|ToggleClass|HasClass)\s*\(\s*(["'])([^"']*)$/.exec(before);
    if (cls) {
      const quote = cls[1];
      const closeIdx = after.indexOf(quote);
      const tail = closeIdx >= 0 ? after.slice(0, closeIdx) : "";
      const wordBefore = /([A-Za-z0-9_\-\u4e00-\u9fff]*)$/.exec(cls[2])?.[1] || "";
      const wordAfter = /^([A-Za-z0-9_\-\u4e00-\u9fff]*)/.exec(tail)?.[1] || "";
      return {
        kind: "cssClass",
        prefix: wordBefore,
        value: wordBefore + wordAfter,
        startColumn: col - wordBefore.length,
        endColumn: col + wordAfter.length
      };
    }

    return null;
  }

  function findClassInsertOffset(zanSource, className) {
    const src = String(zanSource || "");
    const classRe = className
      ? new RegExp("(?:^|[^A-Za-z0-9_\\u4e00-\\u9fff\\u3400-\\u4dbf])(?:class|类)\\s+" + className.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_\\u4e00-\\u9fff\\u3400-\\u4dbf])")
      : /(?:^|[^A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf])(?:class|类)\s+[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/;
    const cm = classRe.exec(src);
    if (!cm) return -1;
    const openBrace = src.indexOf("{", cm.index + cm[0].length);
    if (openBrace < 0) return -1;
    let depth = 0;
    for (let i = openBrace; i < src.length; i++) {
      const ch = src[i];
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function registerProviders(monaco, ctx) {
    const { state, findTabByModel, fullPathForRel, openFile, ensureModelsForPaths, outsideProject } = ctx;
    const pinyinFilter = (label) => global.ZanPinyin ? global.ZanPinyin.filterText(label, label) : label;

    function tabPathForModel(model) {
      return findTabByModel(model)?.path || "";
    }

    function uriForRel(relPath) {
      return monaco.Uri.file(fullPathForRel(relPath));
    }

    // Command: generate missing event handler in host .zan file
    monaco.editor.registerCommand("zan.generateHtmlEventHandler", async (_accessor, req) => {
      if (!req?.zanPath || !req?.methodName) return;
      const ok = await openFile(req.zanPath);
      if (!ok) return;
      const model = state.editor?.getModel();
      if (!model || model.isDisposed()) return;
      const src = model.getValue();
      const insertAt = findClassInsertOffset(src, req.className);
      if (insertAt < 0) {
        global.showToast?.("未找到目标类体，无法自动生成方法 " + req.methodName);
        return;
      }
      const eol = model.getEOL();
      const opts = model.getOptions();
      const unit = opts.insertSpaces ? " ".repeat(opts.tabSize) : "\t";
      const isCn = !!global.ZanRelations?.detectChineseStyle?.(src);
      const header = isCn ? `公开 空 ${req.methodName}() {` : `public void ${req.methodName}() {`;
      const snippet = `${eol}${unit}${header}${eol}${unit}${unit}${eol}${unit}}${eol}`;
      const pos = model.getPositionAt(insertAt);
      state.editor.pushUndoStop();
      state.editor.executeEdits("zan.generateHtmlEventHandler", [{
        range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
        text: snippet
      }]);
      state.editor.pushUndoStop();
      const cursorPos = model.getPositionAt(insertAt + eol.length + unit.length + header.length + eol.length + unit.length * 2);
      state.editor.setPosition(cursorPos);
      state.editor.revealPositionInCenter(cursorPos);
      state.editor.focus();
      global.showToast?.(`✓ 已在 ${req.zanPath.split("/").pop()} 中生成 ${req.methodName}()`);
    });

    // 1. HTML Completion Provider (@click / {{Signal}} / class / Zan.Gui attrs)
    monaco.languages.registerCompletionItemProvider("html", {
      triggerCharacters: ["@", '"', "'", "{", " ", "-"],
      provideCompletionItems(model, position) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return { suggestions: [] };
        const info = analyzeHtmlCursor(model.getLineContent(position.lineNumber), position.column);
        if (!info) return { suggestions: [] };
        const range = new monaco.Range(position.lineNumber, info.startColumn, position.lineNumber, info.endColumn);
        const suggestions = [];

        if (info.kind === "event") {
          const host = global.ZanIntelliSense?.findHtmlViewHost?.(path);
          const methods = (host?.cls?.members || []).filter(m => m.kind === "method");
          methods.forEach((m, idx) => {
            suggestions.push({
              label: m.name,
              kind: monaco.languages.CompletionItemKind.Method,
              detail: `${host.className}.${m.name}${m.sig || "()"} -> ${m.ret || "void"}`,
              documentation: m.doc || `${host.zanPath} · 第 ${m.line || 1} 行`,
              insertText: m.name,
              filterText: pinyinFilter(m.name),
              sortText: "0_" + String(idx).padStart(4, "0"),
              range
            });
          });
        } else if (info.kind === "binding") {
          const host = global.ZanIntelliSense?.findHtmlViewHost?.(path);
          const fields = (host?.cls?.members || []).filter(m => (m.kind === "field" || m.kind === "property") && !m.htmlControl);
          fields.forEach((f, idx) => {
            const isSig = /^Signal\b/.test(String(f.type || ""));
            suggestions.push({
              label: f.name,
              kind: isSig ? monaco.languages.CompletionItemKind.Property : monaco.languages.CompletionItemKind.Field,
              detail: `${f.type || "var"} (${host.className})`,
              documentation: f.doc || `${host.zanPath} · 第 ${f.line || 1} 行`,
              insertText: f.name,
              filterText: pinyinFilter(f.name),
              sortText: (isSig ? "0_" : "1_") + String(idx).padStart(4, "0"),
              range
            });
          });
        } else if (info.kind === "class") {
          const linked = global.ZanIntelliSense?.getHtmlLinkedCssPaths?.(path, model.getValue()) || [];
          const classes = global.ZanIntelliSense?.getCssClasses?.(linked) || [];
          classes.forEach((c, idx) => {
            const fileName = c.path.split("/").pop();
            suggestions.push({
              label: c.name,
              kind: monaco.languages.CompletionItemKind.Color,
              detail: `.${c.name} (${fileName}:${c.line})`,
              insertText: c.name,
              filterText: pinyinFilter(c.name),
              sortText: "0_" + String(idx).padStart(4, "0"),
              range
            });
          });
        } else if (info.kind === "attrName") {
          ZAN_HTML_ATTRS.forEach((a, idx) => {
            suggestions.push({
              label: a.label,
              kind: monaco.languages.CompletionItemKind.Event,
              detail: a.detail,
              documentation: a.doc,
              insertText: a.insertText,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              sortText: "0_" + String(idx).padStart(3, "0"),
              range
            });
          });
        }

        return { suggestions };
      }
    });

    // 2. HTML Definition Provider (@click -> .zan method, {{Signal}} -> .zan field, class -> .css, <link> -> .css)
    monaco.languages.registerDefinitionProvider("html", {
      async provideDefinition(model, position, token) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return null;
        const info = analyzeHtmlCursor(model.getLineContent(position.lineNumber), position.column);
        if (!info || !info.value) return null;

        if (info.kind === "event" || info.kind === "binding") {
          const host = global.ZanIntelliSense?.findHtmlViewHost?.(path);
          if (!host?.cls || !host.zanPath) return null;
          const targetName = info.value.split(".")[0];
          const member = host.cls.members.find(m =>
            m.name === targetName && (info.kind === "event" ? m.kind === "method" : (m.kind === "field" || m.kind === "property"))
          );
          if (!member) return null;
          await ensureModelsForPaths([host.zanPath], token);
          if (token.isCancellationRequested) return null;
          const ln = member.line || 1;
          const col = member.column || 1;
          return [{
            uri: uriForRel(host.zanPath),
            range: new monaco.Range(ln, col, ln, col + targetName.length)
          }];
        }

        if (info.kind === "class") {
          const linked = global.ZanIntelliSense?.getHtmlLinkedCssPaths?.(path, model.getValue()) || [];
          const classes = (global.ZanIntelliSense?.getCssClasses?.(linked) || []).filter(c => c.name === info.value);
          if (!classes.length) return null;
          await ensureModelsForPaths(classes.map(c => c.path), token);
          if (token.isCancellationRequested) return null;
          return classes.map(c => ({
            uri: uriForRel(c.path),
            range: new monaco.Range(c.line, c.column, c.line, c.column + c.name.length + 1)
          }));
        }

        if (info.kind === "linkHref" && /\.css$/i.test(info.value)) {
          const resolved = global.ZanIntelliSense?.resolveRelativePath?.(path, info.value);
          if (!resolved || outsideProject(resolved)) return null;
          await ensureModelsForPaths([resolved], token);
          if (token.isCancellationRequested) return null;
          return [{ uri: uriForRel(resolved), range: new monaco.Range(1, 1, 1, 1) }];
        }

        return null;
      }
    });

    // 3. HTML Hover Provider
    monaco.languages.registerHoverProvider("html", {
      provideHover(model, position) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return null;
        const info = analyzeHtmlCursor(model.getLineContent(position.lineNumber), position.column);
        if (!info || !info.value) return null;
        const range = new monaco.Range(position.lineNumber, info.startColumn, position.lineNumber, info.endColumn);

        if (info.kind === "event" || info.kind === "binding") {
          const host = global.ZanIntelliSense?.findHtmlViewHost?.(path);
          if (!host?.cls) return null;
          const targetName = info.value.split(".")[0];
          const member = host.cls.members.find(m =>
            m.name === targetName && (info.kind === "event" ? m.kind === "method" : (m.kind === "field" || m.kind === "property"))
          );
          if (!member) {
            if (info.kind === "event") {
              return {
                range,
                contents: [{ value: `**未找到事件方法** \`${targetName}\`（宿主类 \`${host.className}\`）\n\n按 \`Ctrl+.\` 可在 \`${host.zanPath}\` 中一键生成该方法` }]
              };
            }
            return null;
          }
          const sig = info.kind === "event"
            ? `${member.ret || "void"} ${host.className}.${member.name}${member.sig || "()"}`
            : `${member.type || "var"} ${host.className}.${member.name}`;
          return {
            range,
            contents: [
              { value: "```zan\n" + sig + "\n```" },
              { value: `宿主文件：\`${host.zanPath}\` 第 ${member.line || 1} 行 · F12 跳转` }
            ]
          };
        }

        if (info.kind === "class") {
          const linked = global.ZanIntelliSense?.getHtmlLinkedCssPaths?.(path, model.getValue()) || [];
          const hit = (global.ZanIntelliSense?.getCssClasses?.(linked) || []).find(c => c.name === info.value);
          if (!hit) return null;
          return {
            range,
            contents: [{ value: `**CSS 样式类** \`.${hit.name}\`\n\n定义于 \`${hit.path}\` 第 ${hit.line} 行 · F12 跳转` }]
          };
        }
        return null;
      }
    });

    // 4. HTML QuickFix CodeAction Provider (generate missing @click handler in host .zan)
    monaco.languages.registerCodeActionProvider("html", {
      provideCodeActions(model, range) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return { actions: [], dispose() {} };
        const info = analyzeHtmlCursor(model.getLineContent(range.startLineNumber), range.startColumn);
        if (!info || info.kind !== "event" || !info.value || !/^[A-Za-z_\u4e00-\u9fff][A-Za-z0-9_\u4e00-\u9fff]*$/.test(info.value)) {
          return { actions: [], dispose() {} };
        }
        const host = global.ZanIntelliSense?.findHtmlViewHost?.(path);
        if (!host?.zanPath || !host.cls) return { actions: [], dispose() {} };
        if (host.cls.members.some(m => m.kind === "method" && m.name === info.value)) {
          return { actions: [], dispose() {} };
        }
        const fileName = host.zanPath.split("/").pop();
        return {
          actions: [{
            title: `在 ${fileName} 中生成事件方法 ${info.value}()`,
            kind: "quickfix",
            isPreferred: true,
            command: {
              id: "zan.generateHtmlEventHandler",
              title: `生成事件方法 ${info.value}()`,
              arguments: [{ zanPath: host.zanPath, className: host.className, methodName: info.value }]
            }
          }],
          dispose() {}
        };
      }
    });

    // 5. CSS Completion & Definition Provider (#id -> companion HTML controls)
    monaco.languages.registerCompletionItemProvider("css", {
      triggerCharacters: ["#"],
      provideCompletionItems(model, position) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return { suggestions: [] };
        const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        const m = /#([A-Za-z0-9_\-\u4e00-\u9fff]*)$/.exec(before);
        if (!m) return { suggestions: [] };
        const htmlPaths = global.ZanIntelliSense?.findHtmlForCss?.(path) || [];
        if (!htmlPaths.length) return { suggestions: [] };
        const range = new monaco.Range(position.lineNumber, position.column - m[1].length, position.lineNumber, position.column);
        const suggestions = [];
        const seen = new Set();
        for (const hp of htmlPaths) {
          for (const c of global.ZanIntelliSense?.getHtmlControls?.(hp) || []) {
            if (seen.has(c.id)) continue;
            seen.add(c.id);
            suggestions.push({
              label: c.id,
              kind: monaco.languages.CompletionItemKind.Reference,
              detail: `<${c.tag} id="${c.id}"> (${hp.split("/").pop()}:${c.line})`,
              insertText: c.id,
              filterText: pinyinFilter(c.id),
              range
            });
          }
        }
        return { suggestions };
      }
    });

    monaco.languages.registerDefinitionProvider("css", {
      async provideDefinition(model, position, token) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return null;
        const line = model.getLineContent(position.lineNumber);
        const before = line.slice(0, position.column - 1);
        const after = line.slice(position.column - 1);
        const left = /#([A-Za-z0-9_\-\u4e00-\u9fff]*)$/.exec(before);
        if (!left) return null;
        const right = /^([A-Za-z0-9_\-\u4e00-\u9fff]*)/.exec(after)?.[1] || "";
        const id = left[1] + right;
        if (!id) return null;
        const htmlPaths = global.ZanIntelliSense?.findHtmlForCss?.(path) || [];
        const hits = [];
        for (const hp of htmlPaths) {
          for (const c of global.ZanIntelliSense?.getHtmlControls?.(hp) || []) {
            if (c.id === id) hits.push(c);
          }
        }
        if (!hits.length) return null;
        await ensureModelsForPaths(hits.map(h => h.path), token);
        if (token.isCancellationRequested) return null;
        return hits.map(h => ({
          uri: uriForRel(h.path),
          range: new monaco.Range(h.line, h.column, h.line, h.column + h.id.length)
        }));
      }
    });

    // 6. Zan -> HTML / CSS Definition & Completion ([HtmlView("...")], AddClass("..."))
    monaco.languages.registerDefinitionProvider("zan", {
      async provideDefinition(model, position, token) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return null;
        const info = analyzeZanStringCursor(model.getLineContent(position.lineNumber), position.column);
        if (!info || !info.value) return null;

        if (info.kind === "htmlViewPath") {
          const resolved = global.ZanIntelliSense?.resolveRelativePath?.(path, info.value);
          if (!resolved || outsideProject(resolved)) return null;
          await ensureModelsForPaths([resolved], token);
          if (token.isCancellationRequested) return null;
          return [{ uri: uriForRel(resolved), range: new monaco.Range(1, 1, 1, 1) }];
        }

        if (info.kind === "cssClass") {
          const classes = (global.ZanIntelliSense?.getCssClasses?.([]) || []).filter(c => c.name === info.value);
          if (!classes.length) return null;
          await ensureModelsForPaths(classes.map(c => c.path), token);
          if (token.isCancellationRequested) return null;
          return classes.map(c => ({
            uri: uriForRel(c.path),
            range: new monaco.Range(c.line, c.column, c.line, c.column + c.name.length + 1)
          }));
        }
        return null;
      }
    });

    monaco.languages.registerCompletionItemProvider("zan", {
      triggerCharacters: ['"', "'", " "],
      provideCompletionItems(model, position) {
        const path = tabPathForModel(model);
        if (!path || outsideProject(path)) return { suggestions: [] };
        const info = analyzeZanStringCursor(model.getLineContent(position.lineNumber), position.column);
        if (!info || info.kind !== "cssClass") return { suggestions: [] };
        const range = new monaco.Range(position.lineNumber, info.startColumn, position.lineNumber, info.endColumn);
        const classes = global.ZanIntelliSense?.getCssClasses?.([]) || [];
        return {
          suggestions: classes.map((c, idx) => ({
            label: c.name,
            kind: monaco.languages.CompletionItemKind.Color,
            detail: `.${c.name} (${c.path.split("/").pop()}:${c.line})`,
            insertText: c.name,
            filterText: pinyinFilter(c.name),
            sortText: "0_" + String(idx).padStart(4, "0"),
            range
          }))
        };
      }
    });
  }

  global.ZanEditorHtmlCss = {
    registerProviders,
    analyzeHtmlCursor,
    analyzeZanStringCursor,
    findClassInsertOffset
  };
})(window);
