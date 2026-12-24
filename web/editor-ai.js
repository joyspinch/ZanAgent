/**
 * editor-ai.js
 * AI 助手抽屉、知识检索、HTML/Designer 双向联动与工作流编辑模块（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, el, escapeHtml, rpcInvoke, normPath, pathKey, relPathFromAny, getActiveTab, getDiagsForPath, getCursorLineCol, getOrCreateModel, findTabByModel, openFile, formatActiveFile, markdown, statusPoll, isFileUnsettled, resolvingDisk, diskBlocked, showDiskWarning, validFileRead, validByteVersion, sameDisk, isSha, sameSha, utf8Digest, withModelHolds, getSwitchingWorkspace, getWorkspaceRevision } = ctx;

    function updateAiContextBadges() {
      const box = el("aiContextBadges");
      if (!box) return;
      const tab = getActiveTab();
      const diags = tab ? getDiagsForPath(tab.path) : [];
      const errCount = diags.filter(d => (d.severity || 1) === 1).length;
      const fileLabel = tab ? (tab.name || tab.path) : "未打开文件";
      box.innerHTML =
        `<span class="ai-ctx-pill">${escapeHtml(fileLabel)}</span>` +
        `<span class="ai-ctx-pill${errCount > 0 ? " has-err" : ""}">${errCount > 0 ? (errCount + " 个错误") : "0 错误"}</span>` +
        `<span class="ai-ctx-pill">symbols + gallery</span>`;
    }

    function toggleAiDrawer(forceShow) {
      const drawer = el("editorAiDrawer");
      const btn = el("btnToggleAiAssist");
      if (!drawer) return;
      const willShow = typeof forceShow === "boolean" ? forceShow : (drawer.style.display === "none" || !drawer.style.display);
      drawer.style.display = willShow ? "flex" : "none";
      if (btn) btn.classList.toggle("active", willShow);
      if (willShow) {
        updateAiContextBadges();
        const resBox = el("aiKnowledgeResults");
        if (resBox && resBox.children.length === 0) runKnowledgeSearch("");
      }
      if (state.editor) state.editor.layout();
    }

    function renderKnowledgeHits(symbols, gallery) {
      const box = el("aiKnowledgeResults");
      if (!box) return;
      const syms = Array.isArray(symbols) ? symbols : [];
      const gals = Array.isArray(gallery) ? gallery : [];
      if (syms.length === 0 && gals.length === 0) {
        box.innerHTML = '<div class="drawer-empty">未命中 symbols.json / gallery.json 条目</div>';
        return;
      }
      const html = [];
      syms.slice(0, 6).forEach(s => {
        const title = s.name || "";
        const loc = s.file ? `${s.file}:${s.line || 0}` : "";
        const sig = s.sig || s.doc || loc;
        html.push(
          `<div class="kb-hit-card" data-insert="${escapeHtml(title)}" title="${escapeHtml(loc)}">` +
          `  <div class="kb-hit-head"><span class="kb-hit-name font-mono">${escapeHtml(title)}</span><span class="kb-hit-kind">${escapeHtml(s.kind || "api")}</span></div>` +
          (sig ? `<div class="kb-hit-sig font-mono">${escapeHtml(sig)}</div>` : "") +
          `</div>`
        );
      });
      gals.slice(0, 4).forEach(g => {
        html.push(
          `<div class="kb-hit-card" data-insert="${escapeHtml(g.path || g.topic || "")}" title="${escapeHtml(g.files || "")}">` +
          `  <div class="kb-hit-head"><span class="kb-hit-name font-mono">${escapeHtml(g.topic || "")}</span><span class="kb-hit-kind">${escapeHtml(g.kind || "template")}</span></div>` +
          `  <div class="kb-hit-sig">${escapeHtml(g.summary || g.path || "")}</div>` +
          `</div>`
        );
      });
      box.innerHTML = html.join("");
    }

    async function runKnowledgeSearch(query) {
      const box = el("aiKnowledgeResults");
      if (box) box.innerHTML = '<div class="drawer-empty">正在检索知识库...</div>';
      const res = await rpcInvoke("wb_knowledge_search", { query: query || "", maxSymbols: 8, maxGallery: 4 });
      if (!res || !res.ok) {
        if (box) box.innerHTML = '<div class="drawer-empty">知识库暂不可用</div>';
        return;
      }
      renderKnowledgeHits(res.symbols, res.gallery);
    }


    const startAiPoll = statusPoll(350,async current => {
      const st = await rpcInvoke("wb_ai_assist_status", {});
      if (!current() || !st || typeof st.running !== 'boolean') return false;
      renderAiStatus(st);
      return st.running;
    });

    function isDesignerMarkupBlock(lang, code) {
      const l = String(lang || "").toLowerCase().trim();
      const c = String(code || "");
      if (l === "html" || l === "htm" || l === "xml" || l === "markup") return true;
      return /<(?:body|div|card|button|input|header|section|form|label)\b/i.test(c) || /\[\s*HtmlView\s*\(/.test(c);
    }

    function renderAiRichHtml(rawText) {
      const text = String(rawText || "");
      state.aiCodeBlocks = [];
      const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
      let lastIdx = 0;
      let html = "";
      let match;
      while ((match = fenceRe.exec(text)) !== null) {
        if (match.index > lastIdx) {
          const prose = text.slice(lastIdx, match.index).trim();
          if (prose) {
            html += `<div class="ai-prose-block">${escapeHtml(prose).replace(/`([^`\n]+)`/g, '<code class="ai-inline-code">$1</code>')}</div>`;
          }
        }
        const lang = (match[1] || "zan").trim();
        const code = match[2].replace(/\r\n/g, "\n").replace(/\n$/, "");
        const idx = state.aiCodeBlocks.length;
        state.aiCodeBlocks.push({ lang, code });
        const canDesign = isDesignerMarkupBlock(lang, code);
        html +=
          `<div class="ai-code-card" data-code-idx="${idx}">` +
          `  <div class="ai-code-hdr">` +
          `    <span class="ai-code-lang font-mono">${escapeHtml(lang || "code")}</span>` +
          `    <div class="ai-code-actions">` +
          `      <button type="button" class="ai-code-btn" data-ai-act="copy" data-code-idx="${idx}" title="复制代码">复制</button>` +
          `      <button type="button" class="ai-code-btn" data-ai-act="insert" data-code-idx="${idx}" title="插入到编辑器当前光标/替换选区">插入光标</button>` +
          `      <button type="button" class="ai-code-btn ai-code-btn-primary" data-ai-act="apply" data-code-idx="${idx}" title="应用到当前打开文件（支持 Cmd+Z 撤销）">应用到文件</button>` +
          (canDesign ? `<button type="button" class="ai-code-btn ai-code-btn-accent" data-ai-act="designer" data-code-idx="${idx}" title="导入到流式窗口设计器">导入设计器</button>` : "") +
          `    </div>` +
          `  </div>` +
          `  <pre class="ai-code-pre font-mono">${escapeHtml(code)}</pre>` +
          `</div>`;
        lastIdx = fenceRe.lastIndex;
      }
      if (lastIdx < text.length) {
        const tail = text.slice(lastIdx).trim();
        if (tail) {
          html += `<div class="ai-prose-block">${escapeHtml(tail).replace(/`([^`\n]+)`/g, '<code class="ai-inline-code">$1</code>')}</div>`;
        }
      }
      return html || `<div class="ai-assist-answer font-mono">${escapeHtml(text)}</div>`;
    }

    function handleAiCodeAction(act, idx) {
      const blk = Array.isArray(state.aiCodeBlocks) ? state.aiCodeBlocks[idx] : null;
      if (!blk) return;
      const code = blk.code || "";
      if (act === "copy") {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).catch(() => {});
        }
        if (typeof global.showToast === "function") global.showToast("✓ 已复制代码片段");
        return;
      }
      if (act === "designer") {
        const tab = getActiveTab();
        if (typeof global.switchMainMode === "function") global.switchMainMode("designer", { skipAutoBind: true });
        if (global.ZanDesigner && typeof global.ZanDesigner.importFromSource === "function") {
          const ok = global.ZanDesigner.importFromSource(code, tab ? tab.path : "");
          if (typeof global.showToast === "function") {
            global.showToast(ok ? "✓ 已将 AI 代码导入流式窗口设计器" : "已切换到窗口设计器（未识别到可解析控件）");
          }
        }
        return;
      }
      if (!state.editor || !state.editor.getModel()) {
        if (typeof global.showToast === "function") global.showToast("请先在编辑器中打开目标文件");
        return;
      }
      const model = state.editor.getModel();
      state.editor.focus();
      if (act === "insert") {
        const sel = state.editor.getSelection();
        const range = sel || model.getFullModelRange();
        state.editor.executeEdits("ai-assist-insert", [{ range, text: code, forceMoveMarkers: true }]);
        if (typeof global.showToast === "function") global.showToast("✓ 已插入到光标位置（可 Cmd+Z 撤销）");
      } else if (act === "apply") {
        const fullRange = model.getFullModelRange();
        state.editor.executeEdits("ai-assist-apply", [{ range: fullRange, text: code, forceMoveMarkers: true }]);
        if (typeof global.showToast === "function") global.showToast("✓ 已应用到当前文件（可 Cmd+Z 撤销）");
      }
    }

    function renderAiStatus(st) {
      const out = el("aiAssistOutput");
      if (!out || !st) return;
      if (st.grounded) renderKnowledgeHits(st.grounded.symbols, st.grounded.gallery);
      if (st.error) {
        out.innerHTML = `<div class="ai-assist-error">${escapeHtml(st.error)}</div>`;
        return;
      }
      const text = st.answer || (st.running ? "正在结合当前源码、LSP 诊断与知识库生成回答..." : "");
      state.aiStreamRaw = st.answer || "";
      if (st.running && !text.includes("```")) {
        out.innerHTML = `<div class="ai-assist-answer font-mono">${escapeHtml(text)}</div>`;
      } else {
        out.innerHTML = `<div class="ai-assist-rich">${renderAiRichHtml(text)}</div>`;
      }
      out.scrollTop = out.scrollHeight;
    }

    async function runAiAssist(action, promptText) {
      toggleAiDrawer(true);
      state.aiStreamRaw = "";
      state.aiCodeBlocks = [];
      const out = el("aiAssistOutput");
      if (out) out.innerHTML = '<div class="drawer-empty">正在注入源码、LSP 诊断与 symbols.json / gallery.json 上下文...</div>';
      const tab = getActiveTab();
      const pos = getCursorLineCol();
      let selection = "";
      if (state.editor && state.editor.getModel()) {
        const sel = state.editor.getSelection();
        if (sel && !sel.isEmpty()) selection = state.editor.getModel().getValueInRange(sel);
      }
      const res = await rpcInvoke("wb_ai_assist", {
        ...architectureAttachment('assist',promptText || ''),
        action: action || "ask",
        prompt: promptText || "",
        path: tab ? tab.path : "",
        content: tab ? tab.content : "",
        line: pos.line + 1,
        selection
      });
      if (!res) {
        if (out) out.innerHTML = '<div class="ai-assist-error">请求无响应</div>';
        return;
      }
      if (res.grounded) renderKnowledgeHits(res.grounded.symbols, res.grounded.gallery);
      if (!res.ok) {
        if (out) out.innerHTML = `<div class="ai-assist-error">${escapeHtml(res.error || "AI 辅助调用失败")}</div>`;
        return;
      }
      renderAiStatus({ running: !!res.running, answer: res.answer || "", error: res.error || "" });
      if (res.running) startAiPoll();
    }


    function handleFilePickedEvent(evt) {
      if (!evt || !evt.path) return;
      const map = {
        icon: "cfgIcon",
        android_keystore: "cfgAndroidKs",
        ios_profile: "cfgIosProfile",
        ohos_cert: "cfgOhosCert",
        ohos_profile: "cfgOhosProfile",
        windows_cert: "cfgWinCert"
      };
      const targetId = map[evt.purpose];
      if (targetId && el(targetId)) {
        let val = evt.path;
        const root = normPath(state.workspaceRoot || "").replace(/\/+$/, "");
        if (root && val.toLowerCase().startsWith(root.toLowerCase() + "/")) {
          val = val.slice(root.length + 1);
        }
        el(targetId).value = val;
      }
    }

    function htmlViewBinding(zanPath, zanCode) {
      const fp = String(zanPath || "").trim();
      const dir = fp.slice(0, Math.max(fp.lastIndexOf("/"), fp.lastIndexOf("\\")) + 1);
      const {text} = global.ZanRelations.tokenize(fp, String(zanCode || ""));
      for (let i=0; i<text.length; i++) {
        if (text[i]!=="[" || text[i+1]!=="HtmlView" || text[i+2]!=="(" ||
            text[i+4]!==")" || text[i+5]!=="]") continue;
        const literal = text[i+3].match(/^["']([^"']+)["']$/);
        if (!literal) continue;
        const relative = normPath(literal[1].trim());
        const path = /^(\/|[A-Za-z]:\/)/.test(relative) ? relative : dir + relative;
        let n = i+6;
        while (["public","internal","partial","sealed","abstract"].includes(text[n])) n++;
        return {path, className:text[n]==="class" ? text[n+1] : ""};
      }
      return {path:fp.replace(/\.zan$/i, ".html")};
    }

    function resolveHtmlViewCompanionPath(zanPath, zanCode) {
      return htmlViewBinding(zanPath, zanCode).path;
    }

    function detectDesignerTargetAtLine(code, filePath, lineNumber) {
      const src = String(code || "");
      const lines = src.split(/\r?\n/);
      const idx = Math.max(0, Math.min(lines.length - 1, (parseInt(lineNumber, 10) || 1) - 1));
      const lowerPath = String(filePath || "").toLowerCase();
      if (lowerPath.endsWith(".html") || lowerPath.endsWith(".htm")) {
        for (let i = idx; i >= Math.max(0, idx - 3); i--) {
          const ln = lines[i] || "";
          const idM = ln.match(/\bid\s*=\s*["']([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf_-]*)["']/i);
          if (idM) return idM[1];
          const evM = ln.match(/@(?:click|change)\s*=\s*["']([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf_]*)["']/i);
          if (evM) return evM[1];
        }
        return "";
      }
      if (lowerPath.endsWith(".zan")) {
        const keywords = new Set(["if", "for", "foreach", "while", "switch", "catch", "lock", "using", "return", "new", "typeof", "sizeof", "nameof"]);
        const methodRe = /^\s*(?:(?:public|private|protected|internal|static|async|virtual|override)\s+)*(?:void|[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf<>,\s\[\]?]*)\s+([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)\s*\(/;
        for (let i = idx; i >= 0; i--) {
          const raw = lines[i] || "";
          const trimmed = raw.trim();
          if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
          if (/^\s*(?:public|private|internal)?\s*(?:partial\s+)?class\s+/.test(raw)) break;
          const m = raw.match(methodRe);
          if (m && m[1] && !keywords.has(m[1])) return m[1];
        }
      }
      return "";
    }

    async function openActiveInDesigner(focusFromCursor, options = {}) {
      const silent = !!(options && options.silent);
      const autoBind = !!(options && options.autoBind);
      const notify = (msg) => { if (!silent) global.showToast?.(msg); };
      const active = getActiveTab();
      const root = state.workspaceRoot;
      const btnModeDesigner = document.getElementById("btnModeDesigner");
      if (!root || !global.ZanDesigner?.importFromSource || global.ZanDesigner.isSaving?.()) return false;
      if (autoBind && global.ZanDesigner.isDirty?.()) return false;

      const revision = getWorkspaceRevision();
      let htmlPath = "", zanPath = "", className = "", targetName = "", originalPath = "";
      if (active && /\.(html?|zan)$/i.test(active.path)) {
        originalPath = active.path;
        const activeModel = state.modelsByKey[pathKey(active.path)];
        const activeCode = (activeModel && !activeModel.isDisposed()) ? activeModel.getValue() : (active.content || "");
        const isZan = /\.zan$/i.test(active.path);
        if (autoBind && isZan && !/\[\s*HtmlView\s*\(/.test(activeCode)) {
          // 非 [HtmlView] 视图的 .zan 文件不触发自动导入
        } else {
          const cursorLine = (state.editor && state.editor.getPosition()) ? state.editor.getPosition().lineNumber : 1;
          targetName = focusFromCursor ? detectDesignerTargetAtLine(activeCode, active.path, cursorLine) : "";
          const view = isZan ? htmlViewBinding(active.path, activeCode) : { path: active.path };
          htmlPath = relPathFromAny(view.path);
          zanPath = isZan ? active.path : active.path.replace(/\.html?$/i, ".zan");
          className = view.className || "";
        }
      } else if (!autoBind) {
        if (!active) return false;
        notify("请打开 HTML 视图或对应的 Zan 文件");
        return false;
      }

      if (!htmlPath && autoBind && !global.ZanDesigner.hasBoundSource?.()) {
        const files = Array.isArray(state.quickOpenFiles) ? state.quickOpenFiles : [];
        const candidate = files.find(f => /\.html?$/i.test(f) && !/^(?:web|build|bin|publish|\.zan-packages|node_modules|tests?)\//i.test(normPath(f)));
        if (candidate) {
          htmlPath = relPathFromAny(candidate);
          zanPath = htmlPath.replace(/\.html?$/i, ".zan");
        }
      }
      if (!/\.html?$/i.test(htmlPath)) {
        notify("未找到 HTML 视图");
        return false;
      }
      if (autoBind) {
        const bound = global.ZanDesigner.getBoundHtmlPath?.() || "";
        if (bound && pathKey(bound) === pathKey(htmlPath)) return false;
      }
      const unsettled = () => isFileUnsettled(htmlPath) || isFileUnsettled(zanPath);
      if (unsettled()) {
        notify("请先保存 HTML/Zan 文件并处理磁盘冲突，再导入设计器");
        return false;
      }

      const [htmlDisk, zanDisk] = await Promise.all([
        rpcInvoke("wb_read_file", { path: htmlPath, withDigest: true, expectedRoot: root }),
        rpcInvoke("wb_read_file", { path: zanPath, withDigest: true, expectedRoot: root })
      ]);
      if (revision !== getWorkspaceRevision() || root !== state.workspaceRoot || global.ZanDesigner.isSaving?.()) return false;
      if (originalPath && (getActiveTab() !== active || originalPath !== active.path)) return false;
      if (autoBind && global.ZanDesigner.isDirty?.()) return false;
      if (diskBlocked(htmlDisk) || diskBlocked(zanDisk)) {
        if (!silent) showDiskWarning(diskBlocked(htmlDisk) ? htmlDisk : zanDisk);
        return false;
      }
      const missing = zanDisk?.ok === false && zanDisk.missing === true;
      if (!validFileRead(htmlDisk, htmlPath, true) || (!missing &&
          (!validFileRead(zanDisk, zanPath, true) || !!htmlDisk.rawDigest !== !!zanDisk.rawDigest))) {
        notify("读取设计器伴生文件失败，未更改当前画布");
        return false;
      }
      const stale = (path, disk) => state.tabs.some(tab => pathKey(tab.path) === pathKey(path) &&
        (!disk.ok || !sameDisk(tab, disk)));
      if (unsettled() || stale(htmlPath, htmlDisk) || stale(zanPath, zanDisk)) {
        notify("文件已变化，请核对编辑器和磁盘内容后重新导入");
        return false;
      }
      const ok = global.ZanDesigner.importFromSource(htmlDisk.content, htmlPath, {
        root, paths:{htmlPath, zanPath}, className,
        htmlDigest:htmlDisk.digest, zanDigest:missing ? "missing" : zanDisk.digest,
        ...(htmlDisk.rawDigest && {htmlRawDigest:htmlDisk.rawDigest, zanRawDigest:missing ? "missing" : zanDisk.rawDigest})
      });
      if (!ok) {
        notify("未找到可解析的 HTML 视图，已保留原画布");
        return false;
      }
      if (!autoBind) {
        if (typeof global.switchMainMode === "function") global.switchMainMode("designer", { skipAutoBind: true });
        else if (btnModeDesigner) btnModeDesigner.click();
      }
      if (ok && targetName && typeof global.ZanDesigner.focusNodeByEventOrId === "function") {
        const hit = global.ZanDesigner.focusNodeByEventOrId(targetName);
        if (hit && hit.ok) {
          notify("✓ 已在设计器中定位控件 #" + hit.id + " (" + targetName + ")");
          return true;
        }
      }
      const displayName = String(htmlPath || (active ? active.name : "")).split(/[\\/]/).pop();
      notify("已导入 " + displayName + " 到窗口设计器");
      return true;
    }

    async function switchCompanionViewFile() {
      const active = getActiveTab();
      if (!active || !active.path) return false;
      const activeModel = state.modelsByKey[pathKey(active.path)];
      const activeCode = (activeModel && !activeModel.isDisposed()) ? activeModel.getValue() : (active.content || "");
      let candidates = [];
      if (/\.zan$/i.test(active.path)) {
        candidates.push(resolveHtmlViewCompanionPath(active.path, activeCode));
      } else if (/\.html?$/i.test(active.path)) {
        const host = global.ZanIntelliSense?.findHtmlViewHost?.(active.path);
        if (host?.zanPath) candidates.push(host.zanPath);
        candidates.push(active.path.replace(/\.html?$/i, ".zan"));
      } else if (/\.css$/i.test(active.path)) {
        const htmls = global.ZanIntelliSense?.findHtmlForCss?.(active.path) || [];
        candidates.push(...htmls, active.path.replace(/\.css$/i, ".html"), active.path.replace(/\.css$/i, ".zan"));
      } else {
        if (typeof global.showToast === "function") global.showToast("当前文件不是 .zan / .html / .css 视图文件");
        return false;
      }
      const unique = [...new Set(candidates.filter(p => p && p !== active.path))];
      for (const targetPath of unique) {
        try {
          const check = await rpcInvoke("wb_read_file", { path: targetPath });
          if (diskBlocked(check)) { showDiskWarning(check); return false; }
          if (check && check.ok !== false) {
            await openFile(targetPath, 1, 1);
            return true;
          }
        } catch (_) {}
      }
      if (typeof global.showToast === "function") {
        global.showToast("未找到伴生文件: " + (unique[0] || ""));
      }
      return false;
    }

    async function openCompanionCssFile() {
      const active = getActiveTab();
      if (!active || !active.path) return false;
      const activeModel = state.modelsByKey[pathKey(active.path)];
      const activeCode = (activeModel && !activeModel.isDisposed()) ? activeModel.getValue() : (active.content || "");
      const candidates = [];
      if (/\.html?$/i.test(active.path)) {
        const linked = global.ZanIntelliSense?.getHtmlLinkedCssPaths?.(active.path, activeCode) || [];
        candidates.push(...linked, active.path.replace(/\.html?$/i, ".css"));
      } else if (/\.zan$/i.test(active.path)) {
        const htmlPath = resolveHtmlViewCompanionPath(active.path, activeCode);
        if (htmlPath) {
          const linked = global.ZanIntelliSense?.getHtmlLinkedCssPaths?.(htmlPath) || [];
          candidates.push(...linked, htmlPath.replace(/\.html?$/i, ".css"));
        }
        candidates.push(active.path.replace(/\.zan$/i, ".css"));
      } else {
        if (typeof global.showToast === "function") global.showToast("请在 .zan 或 .html 视图文件中使用");
        return false;
      }
      const unique = [...new Set(candidates.filter(Boolean))];
      for (const targetPath of unique) {
        try {
          const check = await rpcInvoke("wb_read_file", { path: targetPath });
          if (diskBlocked(check)) { showDiskWarning(check); return false; }
          if (check && check.ok !== false) {
            await openFile(targetPath, 1, 1);
            return true;
          }
        } catch (_) {}
      }
      if (typeof global.showToast === "function") {
        global.showToast("未找到伴生样式表 (.css)");
      }
      return false;
    }

    // A pending edit needs both its exact buffer and its original disk baseline.
    // After save (even with the tab closed) only the resulting digest is valid.
    async function verifyWorkflowEdits(edits,current) {
      // Pin every model before the first await. Undo in A while B is being read
      // invalidates the whole pass, even if redo restores the same text.
      const checks=Array.from(edits,({key,path,revision,root,base,rawBase,digest,rawDigest,step})=>{
        const find=()=>state.tabs.find(t=>pathKey(t.path)===key);
        const tab=find(), model=tab && revision===getWorkspaceRevision() && root===state.workspaceRoot ? getOrCreateModel(tab) : null;
        const version=model?.getVersionId();
        const dirty=!!tab?.dirty, expected=dirty?base:digest;
        const expectedRaw=dirty?rawBase:rawDigest;
        const matches=file=>sameSha(file.digest,expected) && (!expectedRaw || sameSha(file.rawDigest,expectedRaw));
        const changed=()=>Error('无法确认第 '+step+' 步的修改（'+path+'），请核对并恢复该步结果，或回到开头');
        function requireCurrent() {
          if (!current() || getSwitchingWorkspace() || resolvingDisk() || revision!==getWorkspaceRevision() ||
              root!==state.workspaceRoot || tab!==find() || (tab && (tab.saving || tab.saveUncertain ||
              tab.diskChanged || !matches(tab) || tab.dirty!==dirty || !model || model.isDisposed() ||
              model!==state.modelsByKey[key] || model.getVersionId()!==version))) throw changed();
        }
        async function verify() {
          requireCurrent();
          if (dirty) {
            if (await utf8Digest(model.getValue())!==digest) throw changed();
            requireCurrent();
          }
          const disk=await rpcInvoke('wb_read_file',{path,withDigest:true,expectedRoot:root});
          if (!validFileRead(disk,path,true) || !matches(disk)) throw changed();
          requireCurrent();
        }
        return {tab,verify,requireCurrent};
      });
      await withModelHolds(checks.map(c=>c.tab).filter(Boolean),async()=>{
        for (const check of checks) await check.verify();
        for (const check of checks) check.requireCurrent();
      });
    }

    async function workflowEdit(step, current, linkedDocument=false, remember=null) {
      const root=state.workspaceRoot, revision=getWorkspaceRevision();
      const active=()=>current() && !getSwitchingWorkspace() && root===state.workspaceRoot && revision===getWorkspaceRevision();
      if (!active() || !await openFile(step.path) || !active()) throw Error('无法打开目标文件');
      const tab=getActiveTab(), model=state.editor?.getModel();
      if (getSwitchingWorkspace() || !tab || !model || tab.readOnly || findTabByModel(model)!==tab ||
          (remember ? pathKey(tab.path)!==pathKey(step.path) : tab.path!==step.path)) throw Error('目标文件已改变或只读');
      const path=tab.path, version=model.getVersionId(), base=tab.digest, rawBase=tab.rawDigest, bom=tab.bom;
      if (remember && (!isSha(base) || !validByteVersion(tab) || !global.crypto?.subtle || tab.saving || tab.diskChanged || tab.saveUncertain || resolvingDisk()))
        throw Error('无法核对编辑版本，请先处理保存或冲突');
      async function recordResult() {
        const after=model.getVersionId(), text=model.getValue(), digest=await utf8Digest(text);
        const rawDigest=rawBase && (bom ? await utf8Digest('\uFEFF'+text) : digest);
        if (!active() || tab!==getActiveTab() || tab.path!==path || model!==state.editor.getModel() || after!==model.getVersionId() ||
            tab.saving || tab.diskChanged || tab.saveUncertain || tab.digest!==base || tab.rawDigest!==rawBase)
          throw Error('文件已变化，请重新确认');
        remember({key:pathKey(path),path,revision,root,base,rawBase,digest,rawDigest});
      }
      if (linkedDocument) {
        markdown.revealSource();
        const adjust=text=>text.replace(/\r?\n/g,model.getEOL());
        step={...step,find:adjust(step.find),text:adjust(step.text)};
      }
      const change=step.op==='replace' ? global.ZanWorkflow.uniqueChange(model.getValue(),step.find,step.text) : null;
      const start=change && model.getPositionAt(change.at), end=change && model.getPositionAt(change.end);
      const preview=change ? `第 ${start.lineNumber} 行，唯一匹配\n− ${step.find}\n+ ${step.text}` : '格式化整个文件';
      if (!global.confirm(`${tab.path}\n${preview}\n\n只修改编辑器内容，可用 Ctrl+Z 撤销。继续吗？`)) throw Error('已取消修改');
      if (!active() || tab!==getActiveTab() || model!==state.editor.getModel() || version!==model.getVersionId()) throw Error('文件已变化，请重新确认');
      if (!change) {
        if (!await formatActiveFile()) throw Error('当前文件不支持格式化');
        if (remember) await recordResult();
        return '已执行格式化';
      }
      const range=state.monaco.Range.fromPositions(start,end);
      state.editor.pushUndoStop();
      if (!state.editor.executeEdits('local-workflow',[{range,text:change.text}])) throw Error('编辑器拒绝替换');
      state.editor.pushUndoStop();
      state.editor.revealLineInCenter(start.lineNumber);
      if (remember) await recordResult();
      return `已替换第 ${start.lineNumber} 行，尚未保存`;
    }

    return { updateAiContextBadges, toggleAiDrawer, runKnowledgeSearch, handleAiCodeAction, renderAiStatus, runAiAssist, handleFilePickedEvent, resolveHtmlViewCompanionPath, detectDesignerTargetAtLine, openActiveInDesigner, switchCompanionViewFile, openCompanionCssFile, verifyWorkflowEdits, workflowEdit };
  }

  global.ZanEditorAi = { init };
})(window);
