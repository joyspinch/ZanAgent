/**
 * ZanAppMentions — Composer Attachments, Drag-and-Drop, and @ Mention Autocomplete Controller.
 * Extracted from web/app.js.
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      stagedAttachments,
      getAttachmentReader,
      setAttachmentReader,
      getHistoryScope,
      getProjectsMod,
      getCachedTasks,
      btnAttachFile,
      taskFileInput,
      attachmentPreviewBar,
      attachmentChipList,
      btnClearAttachment,
      chatDropZone,
      mentionPopup,
      mentionList,
      taskMessageInput,
      escapeHtml,
      mountProjectDirectly
    } = ctx;

    // --- Attachments & Drag-and-Drop ---
    if (btnAttachFile) {
      btnAttachFile.addEventListener("click", () => {
        taskFileInput.click();
      });
    }

    function attachmentChip(att) {
      const chip = document.createElement('div');
      const label = document.createElement('span');
      const remove = document.createElement('button');
      chip.className = 'composer-chip';
      label.textContent = (att.type === 'image' ? '[图片] ' : '[文件] ') + att.name;
      remove.className = 'chip-close';
      remove.title = '移除';
      remove.textContent = '×';
      remove.onclick = () => {
        const i = stagedAttachments.indexOf(att);
        if (i === 0) getAttachmentReader()?.abort();
        if (i >= 0) stagedAttachments.splice(i, 1);
        chip.remove();
        if (!stagedAttachments.length) attachmentPreviewBar.style.display = 'none';
      };
      chip.append(label, remove);
      return chip;
    }

    function processFiles(files, name) {
      const chips = document.createDocumentFragment();
      const scope = getHistoryScope();
      for (const file of files) {
        const att = { scope, name: name || file.name, type: file.type.startsWith('image/') ? 'image' : 'file', file };
        stagedAttachments.push(att);
        chips.append(attachmentChip(att));
      }
      attachmentChipList.append(chips);
      attachmentPreviewBar.style.display = stagedAttachments.length ? 'flex' : 'none';
    }

    function readAttachment(att) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        setAttachmentReader(reader);
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => resolve(null);
        reader.onload = () => resolve(reader.result);
        if (att.type === 'image') reader.readAsDataURL(att.file);
        else reader.readAsText(att.file);
      });
    }

    function clearAttachments() {
      getAttachmentReader()?.abort();
      stagedAttachments.length = 0;
      attachmentChipList.replaceChildren();
      attachmentPreviewBar.style.display = 'none';
    }

    if (taskFileInput) {
      taskFileInput.addEventListener("change", function () {
        processFiles(this.files);
        this.value = "";
      });
    }

    if (chatDropZone) {
      chatDropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "copy";
        }
        chatDropZone.style.background = "rgba(88, 166, 255, 0.04)";
      });

      chatDropZone.addEventListener("dragleave", () => {
        chatDropZone.style.background = "";
      });

      chatDropZone.addEventListener("drop", async (e) => {
        e.preventDefault();
        chatDropZone.style.background = "";

        let isFolder = false;
        let folderName = "";
        let folderPath = "";

        if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
          const item = e.dataTransfer.items[0];
          if (typeof item.webkitGetAsEntry === "function") {
            const entry = item.webkitGetAsEntry();
            if (entry && entry.isDirectory) {
              isFolder = true;
              folderName = entry.name;
            }
          }
        }

        if (!isFolder && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          const f = e.dataTransfer.files[0];
          folderPath = f.path || "";
          folderName = f.name || "";
          if (!f.type && (f.size === 0 || f.size % 4096 === 0) && !f.name.includes(".")) {
            isFolder = true;
          }
        }

        if (isFolder) {
          await mountProjectDirectly(folderPath || folderName, folderName);
          return;
        }

        if (e.dataTransfer && e.dataTransfer.files) {
          processFiles(e.dataTransfer.files);
        }
      });
    }

    btnClearAttachment?.addEventListener('click', clearAttachments);

    // --- Mention Context Controller (@ 智能联想) ---
    let mentionQuery = "";
    let mentionActiveIndex = 0;
    let mentionFilteredItems = [];
    let mentionCursorStart = -1;

    function hideMentionPopup() {
      if (mentionPopup) mentionPopup.style.display = "none";
      mentionFilteredItems = [];
      mentionActiveIndex = 0;
      mentionCursorStart = -1;
    }

    function applyMentionSelection(item) {
      if (!taskMessageInput || mentionCursorStart < 0) return;
      const text = taskMessageInput.value;
      const before = text.substring(0, mentionCursorStart);
      const after = text.substring(taskMessageInput.selectionStart);
      taskMessageInput.value = before + item.insertText + after;
      const nextCursor = before.length + item.insertText.length;
      taskMessageInput.setSelectionRange(nextCursor, nextCursor);
      taskMessageInput.focus();
      hideMentionPopup();
    }

    function renderMentionList() {
      if (!mentionList) return;
      mentionList.innerHTML = "";
      mentionFilteredItems.forEach((item, idx) => {
        const li = document.createElement("li");
        li.className = "mention-item" + (idx === mentionActiveIndex ? " selected" : "");
        const isFile = item.type === "file";
        const badgeClass = isFile ? "badge-file" : "badge-task";
        const badgeText = isFile ? "FILE" : "TASK";

        li.innerHTML = `
        <span class="mention-item-badge ${badgeClass}">${badgeText}</span>
        <div style="flex: 1; overflow: hidden; display: flex; flex-direction: column;">
          <span class="mention-item-title">${escapeHtml(item.label)}</span>
          <span class="mention-item-sub" style="font-size: 9px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(item.sub)}</span>
        </div>
      `;

        li.addEventListener("mousedown", (e) => {
          e.preventDefault();
          applyMentionSelection(item);
        });

        mentionList.appendChild(li);
      });
    }

    function showMentionPopup(query, cursorStart) {
      if (!mentionPopup || !mentionList) return;
      mentionQuery = query.toLowerCase();
      mentionCursorStart = cursorStart;

      const candidates = [];
      const projectsMod = getProjectsMod();
      if (projectsMod && projectsMod.getCurrentTreeRoot()) {
        projectsMod.getCachedProjectFilesList().forEach(f => {
          const p = f.path || "";
          candidates.push({
            type: "file",
            title: p,
            label: p.split("/").pop(),
            sub: p,
            insertText: "@" + p + " "
          });
        });
      }

      const cachedTasks = getCachedTasks();
      if (Array.isArray(cachedTasks)) {
        cachedTasks.forEach(t => {
          candidates.push({
            type: "task",
            title: `#T-${t.id} ${t.title}`,
            label: `#T-${t.id} ${t.title}`,
            sub: `[${t.priority}] 状态: ${t.state}`,
            insertText: `[任务 #T-${t.id}: ${t.title}] `
          });
        });
      }

      mentionFilteredItems = candidates.filter(c => {
        if (!mentionQuery) return true;
        return c.title.toLowerCase().includes(mentionQuery) || c.sub.toLowerCase().includes(mentionQuery);
      }).slice(0, 8);

      if (mentionFilteredItems.length === 0) {
        hideMentionPopup();
        return;
      }

      mentionActiveIndex = 0;
      renderMentionList();
      mentionPopup.style.display = "flex";
    }

    function handleMentionKeydown(e) {
      if (!mentionPopup || mentionPopup.style.display === "none" || mentionFilteredItems.length === 0) {
        return false;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        mentionActiveIndex = (mentionActiveIndex + 1) % mentionFilteredItems.length;
        renderMentionList();
        return true;
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionActiveIndex = (mentionActiveIndex - 1 + mentionFilteredItems.length) % mentionFilteredItems.length;
        renderMentionList();
        return true;
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMentionSelection(mentionFilteredItems[mentionActiveIndex]);
        return true;
      } else if (e.key === "Escape") {
        e.preventDefault();
        hideMentionPopup();
        return true;
      }
      return false;
    }

    document.addEventListener("click", (e) => {
      if (mentionPopup && !mentionPopup.contains(e.target) && e.target !== taskMessageInput) {
        hideMentionPopup();
      }
    });

    return {
      processFiles,
      readAttachment,
      attachmentChip,
      clearAttachments,
      hideMentionPopup,
      showMentionPopup,
      renderMentionList,
      applyMentionSelection,
      handleMentionKeydown
    };
  }

  global.ZanAppMentions = { init };
})(typeof window !== "undefined" ? window : globalThis);
