/**
 * ZanAppRenderers — Markdown, thought/content, multi-file diff, tool cards, ANSI & kernel logs.
 * Extracted from web/app.js (T-24 Phase 3).
 */
(function (global) {
  "use strict";

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function init(ctx) {
    const { fetchDiff, kernelLogsList, unifiedDiffCode } = ctx;

  window.copyCodeSnippet = function(btn) {
    const card = btn.closest(".code-block-card");
    if (!card) return;
    const codeEl = card.querySelector(".code-content");
    if (!codeEl) return;
    const text = codeEl.textContent;
    navigator.clipboard.writeText(text).then(() => {
      const orig = btn.textContent;
      btn.textContent = "已复制";
      btn.style.color = "var(--green)";
      setTimeout(() => {
        btn.textContent = orig;
        btn.style.color = "";
      }, 1500);
    }).catch(err => {
      console.error("Clipboard copy failed:", err);
    });
  };

  // Lightweight robust Markdown parser for developer harness
  function formatMarkdown(text) {
    if (!text) return "";

    // 1. Protect code blocks
    const codeBlocks = [];
    // HTML parsing already replaces NUL. Reserve it for internal markers only.
    let processed = text.replace(/\0/g,'\uFFFD').replace(/```([a-zA-Z0-9_\-\+]*)\r?\n([\s\S]*?)```/g, (match, lang, code) => {
      const id = `\0${codeBlocks.length}\0`;
      codeBlocks.push({ lang: lang ? lang.trim() : "code", code: code.replace(/\r\n/g, "\n") });
      return id;
    });

    // 2. Escape HTML
    processed = escapeHtml(processed);

    // 3. Headings
    processed = processed.replace(/^#### (.*?)$/gm, '<h4 class="md-h4">$1</h4>');
    processed = processed.replace(/^### (.*?)$/gm, '<h3 class="md-h3">$1</h3>');
    processed = processed.replace(/^## (.*?)$/gm, '<h2 class="md-h2">$1</h2>');
    processed = processed.replace(/^# (.*?)$/gm, '<h1 class="md-h1">$1</h1>');

    // 4. Blockquotes
    processed = processed.replace(/^> (.*?)$/gm, '<blockquote class="md-quote">$1</blockquote>');

    // 5. Horizontal rule
    processed = processed.replace(/^(?:---|\*\*\*|___)$/gm, '<hr class="md-hr" />');

    // 6. Bold, Italic, Strikethrough
    processed = processed.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    processed = processed.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    processed = processed.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 7. Inline code: `code`
    processed = processed.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');

    // 8. Lists
    processed = processed.replace(/^[\*\-] (.*?)$/gm, '<li class="md-li">$1</li>');
    processed = processed.replace(/^\d+\. (.*?)$/gm, '<li class="md-li md-oli">$1</li>');
    processed = processed.replace(/(<li class="md-li">[\s\S]*?<\/li>)/g, '<ul class="md-ul">$1</ul>');
    processed = processed.replace(/<\/ul>\s*<ul class="md-ul">/g, '');

    // 9. Paragraphs
    const paragraphs = processed.split(/\n\n+/);
    processed = paragraphs.map(p => {
      p = p.trim();
      if (!p) return "";
      if (p.startsWith("<h") || p.startsWith("<ul") || p.startsWith("<blockquote") || p.startsWith("<hr") || p.startsWith("\0")) {
        return p;
      }
      return `<p class="md-p">${p.replace(/\n/g, "<br/>")}</p>`;
    }).join("\n");

    // Restore blocks in a single pass, without interpreting code as replacement patterns.
    return processed.replace(/\0(\d+)\0/g,(marker,index)=>{
      const item=codeBlocks[index];
      if(!item)return marker;
      const escapedCode = escapeHtml(item.code.trimEnd());
      const lang = item.lang || "plaintext";
      const blockHtml = `
        <div class="code-block-card">
          <div class="code-block-header">
            <span class="code-lang-tag">${escapeHtml(lang)}</span>
            <button class="code-copy-btn" onclick="copyCodeSnippet(this)">复制</button>
          </div>
          <pre class="code-pre"><code class="code-content language-${escapeHtml(lang)}">${escapedCode}</code></pre>
        </div>`;
      return blockHtml;
    });
  }

  // Parse <think>...</think> or <reasoning>...</reasoning>
  function parseThoughtAndContent(rawText) {
    if (!rawText) return { thought: "", content: "" };
    const thinkRegex = /<(?:think|thought|reasoning)>([\s\S]*?)<\/(?:think|thought|reasoning)>/i;
    const match = rawText.match(thinkRegex);
    if (match) {
      return {
        thought: match[1].trim(),
        content: rawText.replace(thinkRegex, "").trim()
      };
    }
    return { thought: "", content: rawText };
  }

  // Format unified diff lines
  function formatDiffLines(text) {
    if (!text) return "";
    const lines = text.split("\n");
    return lines.map(line => {
      if (line.startsWith("+")) {
        return `<span class="diff-line-add">${line}</span>`;
      } else if (line.startsWith("-")) {
        return `<span class="diff-line-del">${line}</span>`;
      } else if (line.startsWith("@")) {
        return `<span class="diff-line-info">${line}</span>`;
      }
      return `<span>${line}</span>`;
    }).join("\n");
  }

  // 将单步修改中的 Unified Diff 解析为多文件结构列表
  function parseMultiFileDiff(rawText, defaultTarget) {
    if (!rawText) return [];
    const text = String(rawText);
    const lines = text.split("\n");
    const files = [];
    let curFile = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let matchFile = null;
      if (line.startsWith("--- a/")) {
        matchFile = line.substring(6).trim();
      } else if (line.startsWith("diff --git a/")) {
        const parts = line.split(" ");
        if (parts.length >= 3) {
          matchFile = parts[2].replace(/^a\//, "").trim();
        }
      }

      if (matchFile) {
        if (curFile) {
          files.push(curFile);
        }
        curFile = {
          path: matchFile,
          lines: [line],
          add: 0,
          del: 0
        };
        continue;
      }

      if (curFile) {
        curFile.lines.push(line);
        if (line.startsWith("+") && !line.startsWith("+++")) {
          curFile.add++;
        } else if (line.startsWith("-") && !line.startsWith("---")) {
          curFile.del++;
        }
      }
    }

    if (curFile) {
      files.push(curFile);
    }

    // 如果未匹配到 --- a/ 等标准文件头，但本身包含增删内容，作为单一文件兜底
    if (files.length === 0 && text.trim().length > 0) {
      let add = 0;
      let del = 0;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.startsWith("+") && !l.startsWith("+++")) add++;
        else if (l.startsWith("-") && !l.startsWith("---")) del++;
      }
      files.push({
        path: defaultTarget || "代码文件",
        lines: lines,
        add: add,
        del: del
      });
    }

    return files.map(f => ({
      path: f.path,
      add: f.add,
      del: f.del,
      diff: f.lines.join("\n")
    }));
  }

  function getFileIconByPath(path) {
    if (!path) return "file";
    const p = path.toLowerCase();
    if (p.endsWith(".zan")) return "file-code";
    if (p.endsWith(".html") || p.endsWith(".htm")) return "globe";
    if (p.endsWith(".css")) return "symbol-color";
    if (p.endsWith(".js") || p.endsWith(".ts")) return "file-code";
    if (p.endsWith(".json")) return "json";
    if (/\.(md|markdown|txt)$/i.test(p)) return "note";
    return "file";
  }

  // 渲染汇总的修改文件卡片：所有修改文件收集，支持点击展开查看该步修改
  function renderStepModifiedFilesHtml(files) {
    if (!files || files.length === 0) return "";
    let totalAdd = 0;
    let totalDel = 0;
    files.forEach(f => {
      totalAdd += f.add || 0;
      totalDel += f.del || 0;
    });

    const fileItemsHtml = files.map((file, idx) => {
      const icon = getFileIconByPath(file.path);
      const isAutoOpen = files.length === 1 || idx === 0;
      return `
        <details class="step-file-item" ${isAutoOpen ? "open" : ""}>
          <summary class="step-file-header">
            <div class="step-file-title">
              <span class="step-file-type-icon" data-wb-icon="${icon}" aria-hidden="true"></span>
              <span class="step-file-path" title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</span>
            </div>
            <div class="step-file-meta">
              <span class="diff-stat-micro-add">+${file.add}</span>
              <span class="diff-stat-micro-del">-${file.del}</span>
              <button class="btn-step-focus-diff" type="button" data-focus-path="${escapeHtml(file.path)}" onclick="event.stopPropagation(); window.focusDiffInspector(this.dataset.focusPath);" title="在右侧全局面板中审查此文件">审查</button>
              <span class="step-file-toggle-arrow">▾</span>
            </div>
          </summary>
          <div class="step-file-diff-panel">
            <pre class="tool-diff-block">${formatDiffLines(escapeHtml(file.diff))}</pre>
          </div>
        </details>
      `;
    }).join("");

    return `
      <div class="step-modified-files-box">
        <div class="step-files-summary-bar">
          <div class="step-files-count-badge">
            <span class="step-files-icon" data-wb-icon="folder-opened" aria-hidden="true"></span>
            <span>本次步骤修改 <strong>${files.length}</strong> 个文件</span>
          </div>
          <div class="step-files-overall-stat">
            <span class="diff-stat-micro-add">+${totalAdd}</span>
            <span class="diff-stat-micro-del">-${totalDel}</span>
          </div>
        </div>
        <div class="step-files-accordion-list">
          ${fileItemsHtml}
        </div>
      </div>
    `;
  }

  // Render Structured Tool Card (ChunkPatch, SafeExec, MemRead, GateProbe)
  function renderToolCard(e) {
    const timeStr = e.timestamp || (e.timestampMs ? new Date(e.timestampMs).toLocaleTimeString() : "");
    const msg = e.content || "";
    const toolSnippet = e.toolName || "";

    let toolBadgeClass = "tool-badge-chunk_patch";
    let toolBadgeLabel = "代码修改";
    let targetText = "自动修改代码";
    let statusPill = '<span class="tool-status-tag tool-status-success">✓ 成功</span>';
    let bodyHtml = "";

    // 判断是否包含结构化 JSON
    if (msg.startsWith("{") && msg.includes("\"tool\"")) {
      try {
        const obj = JSON.parse(msg);
        const t = obj.tool || "tool";
        if (t === "safe_exec" || t === "terminal") {
          toolBadgeClass = "tool-badge-safe_exec";
          toolBadgeLabel = "命令执行";
          targetText = obj.command || "终端命令";
          const isOk = obj.exitCode === 0;
          statusPill = `<span class="tool-status-tag ${isOk ? 'tool-status-success' : 'tool-status-fail'}">${isOk ? '✓ 成功' : '✗ 失败 (' + obj.exitCode + ')'}</span>`;
          bodyHtml = `
            <div class="tool-terminal-console">
              <div class="term-cmd-line">$ ${escapeHtml(obj.command || "")}</div>
              <pre style="margin: 0; color: var(--text-secondary);">${escapeHtml(obj.output || "(无标准输出)")}</pre>
            </div>`;
        } else if (t === "mem_read") {
          toolBadgeClass = "tool-badge-mem_read";
          toolBadgeLabel = "读取文件";
          targetText = obj.target || "文件内容";
          bodyHtml = `
            <div class="tool-terminal-console">
              <pre style="margin: 0; color: var(--text-primary);">${escapeHtml(obj.content || "")}</pre>
            </div>`;
        } else if (t === "gate_probe") {
          toolBadgeClass = "tool-badge-gate_probe";
          toolBadgeLabel = "自动化验证";
          targetText = obj.command || "自动测试";
          const isOk = obj.status === "passed" || obj.exitCode === 0;
          statusPill = `<span class="tool-status-tag ${isOk ? 'tool-status-success' : 'tool-status-fail'}">${isOk ? '✓ 通过' : '✗ 未通过 (' + obj.exitCode + ')'}</span>`;
          bodyHtml = `
            <div class="tool-terminal-console">
              <div class="term-cmd-line">[TEST] ${escapeHtml(obj.command || "")}</div>
              <pre style="margin: 0; color: ${isOk ? 'var(--green)' : 'var(--red)'};">${escapeHtml(obj.summary || "")}</pre>
            </div>`;
        } else if (t === "ask_user_confirm") {
          toolBadgeClass = "tool-badge-gate_probe";
          toolBadgeLabel = "人工授权确认";
          targetText = obj.action || "高危操作待确认";
          const isPending = !obj.status || obj.status === "pending";
          const isApproved = obj.approved === true;
          statusPill = `<span class="tool-status-tag ${isPending ? 'tool-status-warn' : (isApproved ? 'tool-status-success' : 'tool-status-fail')}">
            ${isPending ? '等待授权' : (isApproved ? '✓ 已批准' : '✗ 已拒绝')}
          </span>`;
          bodyHtml = `
            <div class="confirm-card-panel" style="padding: 12px; background: rgba(210,153,34,0.1); border: 1px solid rgba(210,153,34,0.35); border-radius: 6px;">
              <div style="font-size: 13px; font-weight: 600; color: var(--orange); margin-bottom: 6px;">
                智能体正在申请执行高危动作权限：
              </div>
              <div style="font-size: 12px; color: var(--text-primary); margin-bottom: 8px; font-family: var(--font-mono); background: var(--bg-panel-tint); padding: 8px; border-radius: 4px;">
                ${escapeHtml(obj.action || "")}
                ${obj.detail ? `<div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">详情: ${escapeHtml(obj.detail)}</div>` : ''}
              </div>
              ${isPending ? `
                <div style="display: flex; gap: 10px; align-items: center; margin-top: 10px;">
                  <button class="btn btn-xs btn-primary font-mono" style="padding: 4px 12px; background: #238636; border-color: #2ea043; cursor: pointer;" data-confirm-id="${escapeHtml(obj.confirmId || "")}" onclick="window.resolveUserConfirm(this.dataset.confirmId, true)">
                    ✓ 批准执行
                  </button>
                  <button class="btn btn-xs btn-danger font-mono" style="padding: 4px 12px; background: #da3633; border-color: var(--red); cursor: pointer;" data-confirm-id="${escapeHtml(obj.confirmId || "")}" onclick="window.resolveUserConfirm(this.dataset.confirmId, false)">
                    ✗ 拒绝并纠偏
                  </button>
                </div>
              ` : `
                <div style="font-size: 12px; font-weight: 500; color: ${isApproved ? 'var(--green)' : 'var(--red)'};">
                  ${isApproved ? '✓ 该动作已获得人类审批通过，系统已继续执行。' : '✗ 该动作已被人类拒绝，智能体已收到纠偏指令。'}
                </div>
              `}
            </div>`;
        } else {
          toolBadgeClass = "tool-badge-chunk_patch";
          toolBadgeLabel = "代码修改";
          targetText = obj.target || "代码文件";
          const parsedFiles = parseMultiFileDiff(obj.diff || msg, targetText);
          if (parsedFiles.length > 0) {
            targetText = parsedFiles.length === 1 ? parsedFiles[0].path : `${parsedFiles.length} 个修改文件`;
            bodyHtml = renderStepModifiedFilesHtml(parsedFiles);
          } else {
            bodyHtml = `<pre class="tool-diff-block">${formatDiffLines(escapeHtml(obj.diff || msg))}</pre>`;
          }
        }
      } catch (err) {
        // Fallback
      }
    }

    if (!bodyHtml) {
      if (msg.includes("SafeExec") || msg.includes("RunGateProbe") || toolSnippet.includes("SafeExec")) {
        toolBadgeClass = "tool-badge-safe_exec";
        toolBadgeLabel = "执行命令";
        targetText = "命令行执行";
        bodyHtml = `<div class="tool-terminal-console"><pre style="margin: 0;">${escapeHtml(toolSnippet || msg)}</pre></div>`;
      } else {
        toolBadgeClass = "tool-badge-chunk_patch";
        toolBadgeLabel = "代码修改";
        targetText = msg.length > 50 ? msg.substring(0, 50) + "..." : msg;
        const parsedFiles = parseMultiFileDiff(toolSnippet || msg, targetText);
        if (parsedFiles.length > 0) {
          targetText = parsedFiles.length === 1 ? parsedFiles[0].path : `${parsedFiles.length} 个修改文件`;
          bodyHtml = renderStepModifiedFilesHtml(parsedFiles);
        } else {
          bodyHtml = `<pre class="tool-diff-block">${formatDiffLines(escapeHtml(toolSnippet || msg))}</pre>`;
        }
      }
    }

    return `
      <div class="turn-author">
        <strong>智能体动作</strong>
        <span>${timeStr}</span>
      </div>
      <div class="agent-container">
        <details class="tool-exec-card" open>
          <summary class="tool-exec-header" style="cursor: pointer; user-select: none;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
              <span class="tool-badge ${toolBadgeClass}">${toolBadgeLabel}</span>
              <span class="tool-target-text" title="${escapeHtml(targetText)}">${escapeHtml(targetText)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
              ${statusPill}
              <span style="font-size: 10px; color: var(--text-muted); opacity: 0.8;">▾</span>
            </div>
          </summary>
          <div class="tool-body-wrap" style="margin-top: 6px;">
            ${bodyHtml}
          </div>
        </details>
      </div>
    `;
  }


  let diffViewMode = "sideBySide";
  let currentRawDiff = "";
  let currentTargetFile = "";

  const btnDiffSideBySide = document.getElementById("btnDiffSideBySide");
  const btnDiffUnified = document.getElementById("btnDiffUnified");
  const diffTableWrapper = document.getElementById("diffTableWrapper");
  const diffStatAdd = document.getElementById("diffStatAdd");
  const diffStatDel = document.getElementById("diffStatDel");
  const diffCurrentFile = document.getElementById("diffCurrentFile");

  if (btnDiffSideBySide && btnDiffUnified) {
    btnDiffSideBySide.addEventListener("click", () => {
      diffViewMode = "sideBySide";
      btnDiffSideBySide.classList.add("active");
      btnDiffUnified.classList.remove("active");
      renderDiffInternal(currentRawDiff, currentTargetFile);
    });
    btnDiffUnified.addEventListener("click", () => {
      diffViewMode = "unified";
      btnDiffUnified.classList.add("active");
      btnDiffSideBySide.classList.remove("active");
      renderDiffInternal(currentRawDiff, currentTargetFile);
    });
  }

  function renderDiff(diffText, targetFile = "") {
    currentRawDiff = diffText || "";
    currentTargetFile = targetFile || "";
    renderDiffInternal(currentRawDiff, currentTargetFile);
  }

  function renderDiffInternal(diffText, targetFile = "") {
    if (!diffTableWrapper) return;

    if (!diffText || diffText.trim().length === 0) {
      if (unifiedDiffCode) unifiedDiffCode.style.display = "none";
      diffTableWrapper.style.display = "block";
      diffTableWrapper.innerHTML = '<div class="diff-empty-hint">暂无内存脏页变更 (Clean Workspace)</div>';
      if (diffStatAdd) diffStatAdd.textContent = "+0";
      if (diffStatDel) diffStatDel.textContent = "-0";
      if (diffCurrentFile) diffCurrentFile.textContent = targetFile || "全量工作区变更";
      return;
    }

    const lines = diffText.split("\n");
    let addCount = 0;
    let delCount = 0;

    // 解析当前对比的文件名 (从 targetFile, --- a/... 或 +++ b/... 提取)
    let detectedFile = targetFile || "全量工作区变更";
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith("+++ b/")) {
        detectedFile = l.substring(6).trim();
        break;
      } else if (l.startsWith("+++ ")) {
        detectedFile = l.substring(4).trim();
        break;
      }
    }
    if (diffCurrentFile) {
      if (currentTargetFile) {
        diffCurrentFile.innerHTML = `<span>[单文件] ${escapeHtml(detectedFile)}</span> <button class="btn btn-xs btn-ghost" style="margin-left: 8px; color: var(--accent); padding: 0 4px;">查看全部</button>`;
        diffCurrentFile.querySelector("button").onclick = () => fetchDiff();
      } else {
        diffCurrentFile.textContent = detectedFile;
      }
    }

    // 统计增删行
    lines.forEach(l => {
      if (l.startsWith("+") && !l.startsWith("+++")) addCount++;
      else if (l.startsWith("-") && !l.startsWith("---")) delCount++;
    });
    if (diffStatAdd) diffStatAdd.textContent = "+" + addCount;
    if (diffStatDel) diffStatDel.textContent = "-" + delCount;

    if (diffViewMode === "unified") {
      // 统一内联模式
      if (diffTableWrapper) diffTableWrapper.style.display = "none";
      if (unifiedDiffCode) {
        unifiedDiffCode.style.display = "block";
        unifiedDiffCode.innerHTML = formatDiffLines(escapeHtml(diffText));
      }
      return;
    }

    // 并排双栏模式 (Side-by-Side)
    if (unifiedDiffCode) unifiedDiffCode.style.display = "none";
    diffTableWrapper.style.display = "block";

    let oldLineNum = 1;
    let newLineNum = 1;
    const rows = [];
    let pendingDels = [];
    let pendingAdds = [];

    function flushPendingPairs() {
      const maxLen = Math.max(pendingDels.length, pendingAdds.length);
      for (let k = 0; k < maxLen; k++) {
        const delItem = pendingDels[k];
        const addItem = pendingAdds[k];
        rows.push({
          oldNum: delItem ? delItem.num : "",
          oldSign: delItem ? "-" : "",
          oldText: delItem ? delItem.text : "",
          oldType: delItem ? "del" : "empty",
          newNum: addItem ? addItem.num : "",
          newSign: addItem ? "+" : "",
          newText: addItem ? addItem.text : "",
          newType: addItem ? "add" : "empty"
        });
      }
      pendingDels = [];
      pendingAdds = [];
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith("@@")) {
        flushPendingPairs();
        // 解析 @@ -oldStart,oldLen +newStart,newLen @@
        const m = line.match(/@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
        if (m) {
          oldLineNum = parseInt(m[1], 10);
          newLineNum = parseInt(m[2], 10);
        }
        rows.push({ isHunk: true, text: line });
      } else if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff --git")) {
        // 元数据头
        continue;
      } else if (line.startsWith("-")) {
        pendingDels.push({ num: oldLineNum++, text: line.substring(1) });
      } else if (line.startsWith("+")) {
        pendingAdds.push({ num: newLineNum++, text: line.substring(1) });
      } else {
        // 普通相同行
        flushPendingPairs();
        const content = line.startsWith(" ") ? line.substring(1) : line;
        rows.push({
          oldNum: oldLineNum++,
          oldSign: " ",
          oldText: content,
          oldType: "normal",
          newNum: newLineNum++,
          newSign: " ",
          newText: content,
          newType: "normal"
        });
      }
    }
    flushPendingPairs();

    let tableHtml = '<table class="diff-table-side"><colgroup><col class="diff-col-side"><col class="diff-col-side"></colgroup><tbody>';

    rows.forEach(r => {
      if (r.isHunk) {
        tableHtml += `<tr><td colspan="2" style="background: rgba(88, 166, 255, 0.12); color: var(--accent); font-weight: 600; padding: 3px 8px; font-size: 10px;">${escapeHtml(r.text)}</td></tr>`;
        return;
      }

      const oldGutterCls = r.oldType === "del" ? "diff-gutter diff-gutter-del" : "diff-gutter";
      const oldLineCls = r.oldType === "del" ? "diff-line-del" : (r.oldType === "empty" ? "diff-line-empty" : "");
      const oldSignCls = r.oldType === "del" ? "diff-sign diff-sign-del" : "diff-sign";

      const newGutterCls = r.newType === "add" ? "diff-gutter diff-gutter-add" : "diff-gutter";
      const newLineCls = r.newType === "add" ? "diff-line-add" : (r.newType === "empty" ? "diff-line-empty" : "");
      const newSignCls = r.newType === "add" ? "diff-sign diff-sign-add" : "diff-sign";

      tableHtml += `<tr data-new-line="${r.newNum}">` +
        `<td class="${oldLineCls}"><span class="${oldGutterCls}">${r.oldNum}</span> <span class="${oldSignCls}">${r.oldSign}</span> ${escapeHtml(r.oldText)}</td>` +
        `<td class="${newLineCls}"><span class="${newGutterCls}">${r.newNum}</span> <span class="${newSignCls}">${r.newSign}</span> ${escapeHtml(r.newText)}</td>` +
        `</tr>`;
    });

    tableHtml += '</tbody></table>';
    diffTableWrapper.innerHTML = tableHtml;
  }

  function formatDiffLines(text) {
    const lines = text.split("\n");
    return lines.map(line => {
      if (line.startsWith("+")) {
        return `<span style="color: var(--green); background: rgba(63, 185, 80, 0.1); display: inline-block; width: 100%;">${line}</span>`;
      } else if (line.startsWith("-")) {
        return `<span style="color: var(--red); background: rgba(248, 81, 73, 0.1); display: inline-block; width: 100%;">${line}</span>`;
      } else if (line.startsWith("@")) {
        return `<span style="color: var(--accent); font-weight: bold;">${line}</span>`;
      }
      return line;
    }).join("\n");
  }

  function parseAnsiColor(text) {
    if (!text) return "";
    return escapeHtml(text)
      .replace(/\x1b\[31m/g, '<span style="color: var(--red); font-weight: bold;">')
      .replace(/\x1b\[32m/g, '<span style="color: var(--green); font-weight: bold;">')
      .replace(/\x1b\[33m/g, '<span style="color: var(--amber); font-weight: bold;">')
      .replace(/\x1b\[34m/g, '<span style="color: var(--accent); font-weight: bold;">')
      .replace(/\x1b\[35m/g, '<span style="color: var(--purple); font-weight: bold;">')
      .replace(/\x1b\[36m/g, '<span style="color: var(--cyan); font-weight: bold;">')
      .replace(/\x1b\[1m/g, '<span style="font-weight: bold;">')
      .replace(/\x1b\[0m/g, '</span>');
  }

  let renderedLogs = [];
  function renderKernelLogs(logs) {
    let keep = 0;
    while (keep < logs.length && keep < renderedLogs.length && logs[keep] === renderedLogs[keep]) keep++;
    if (keep === logs.length && keep === renderedLogs.length && kernelLogsList.childElementCount === keep) return;
    if (kernelLogsList.childElementCount !== renderedLogs.length) keep = 0;
    const follow = !kernelLogsList.childElementCount || kernelLogsList.scrollHeight - kernelLogsList.scrollTop - kernelLogsList.clientHeight < 24;
    while (kernelLogsList.childElementCount > keep) kernelLogsList.lastElementChild.remove();
    const fragment = document.createDocumentFragment();
    for (let i = keep; i < logs.length; i++) {
      const line = document.createElement("div");
      line.innerHTML = parseAnsiColor(logs[i]);
      fragment.appendChild(line);
    }
    kernelLogsList.appendChild(fragment);
    renderedLogs = logs.slice();
    if (follow) kernelLogsList.scrollTop = kernelLogsList.scrollHeight;
  }


    return {
      escapeHtml,
      formatMarkdown,
      parseThoughtAndContent,
      renderToolCard,
      renderDiff,
      renderDiffInternal,
      renderKernelLogs,
      getCurrentTargetFile: () => currentTargetFile,
      getDiffViewMode: () => diffViewMode,
      btnDiffSideBySide,
      diffTableWrapper
    };
  }

  global.ZanAppRenderers = { escapeHtml, init };
})(typeof window !== "undefined" ? window : globalThis);
