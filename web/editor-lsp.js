/**
 * editor-lsp.js
 * zan-lsp 文档同步、诊断接收、重命名预览与重构提取模块（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, el, tools, rpcInvoke, normPath, pathKey, relPathFromAny, fullPathForRel, outsideProject, requireProject, getActiveTab, getOrCreateModel, closeTab, renderTabs, persistWorkspaceState, syncNavigation, tabFromRead, validFileRead, lspPosFromMonaco, toMonacoRange, applyDiagnosticsToModel, renderLspStatus, renderProblemsPanel, renderSymbolsPanel, updateStatusBar, updateAiContextBadges, flushPendingIndexEdits, getProjectDirs, getPackageWatcher, getClassMode, getProjectResult, getSwitchingWorkspace } = ctx;

    // --- LSP Sync & Intelligence ---
    // A caller's model version does not change when another tab edits its return type.
    const completionEdits = new Set();
    let completionRevision = 0;

    // The host owns the target layout. A workspace without a usable src/ has
    // just one foreground slot, even when the preferred file is under src/.
    function standaloneTarget(path) {
      const st=state.lspStatus;
      return st.targetIsolation===true && (!st.mainTarget || !pathKey(path).startsWith(st.mainTarget));
    }

    function sameTarget(path,other) {
      return !state.lspStatus.targetIsolation || pathKey(path)===pathKey(other) ||
        (!standaloneTarget(path) && !standaloneTarget(other));
    }

    function readableLocation(origin,path) {
      return !!path && (!origin || sameTarget(origin,path) || /\.html?$/i.test(path) ||
        !!global.ZanIntelliSense.sdkFile(fullPathForRel(path)));
    }

    // Without a main src/ the server sees one file, but the project index
    // still binds ordinary types across files. Only use this for edges already
    // resolved by ZanRelations, which checks partial membership at binding time.
    // RPC locations, name-only fallbacks and edits must keep their own fences.
    function localNavigation(origin,path) {
      return state.lspStatus.mainTarget==='' && !!getProjectDirs() &&
        !outsideProject(origin) && !outsideProject(path) &&
        global.ZanRelations.sourceOf(origin)!==undefined && global.ZanRelations.sourceOf(path)!==undefined;
    }

    // A library edge is safe to show across standalone files only when the
    // relation graph resolved that exact site to the selected library symbol.
    // This keeps sibling projects and name-only RPC locations outside the view.
    function libraryNavigation(origin,path,data) {
      if (!data?.library || !localNavigation(origin,path)) return false;
      return [...(data.incoming || []), ...(data.memberRefs || []),
        ...(data.callbackRefs || [])].some(edge =>
          pathKey(edge.site?.path) === pathKey(path));
    }

    function canSync(tab) {
      return state.lspStatus.warmed && !outsideProject(tab.path) &&
        (!standaloneTarget(tab.path) || getActiveTab()===tab);
    }

    // Polls and native pushes can cross a restart, or arrive in reverse order.
    // The counter survives closing the last standalone tab and reloading the page.
    function acceptLspStatus(st) {
      const old=state.lspStatus;
      if (!st || typeof st.warmed!=='boolean' || (state.workspaceRoot && st.workspaceRoot &&
          pathKey(st.workspaceRoot)!==pathKey(state.workspaceRoot))) return false;
      if (old.targetIsolation && !st.targetIsolation) return false;
      if (st.targetIsolation) {
        if (!st.workspaceRoot || !Number.isInteger(st.lspSession) || st.lspSession<=0 ||
            !Number.isInteger(st.targetSeq) || st.targetSeq<0 || !['src/',''].includes(st.mainTarget) ||
            st.lspSession<old.lspSession) return false;
        if (st.lspSession===old.lspSession) {
          if (old.warmed && st.warming) return false;
          st={...st,targetSeq:Math.max(st.targetSeq,old.targetSeq)};
        }
      }
      const restart=st.lspSession!==old.lspSession || st.mainTarget!==old.mainTarget;
      state.lspStatus={...st};
      renderLspStatus();
      if (restart || old.warmed!==st.warmed) {
        for (const tab of state.tabs) {
          if (!/\.zan$/i.test(tab.path)) continue;
          resetDocument(tab);
          if (canSync(tab)) syncLspOpen(tab,true);
        }
      } else if (st.targetSeq>old.targetSeq) {
        const tab=getActiveTab();
        if (tab?.sync?.target?.targetSeq && tab.sync.target.targetSeq<st.targetSeq) resetDocument(tab);
      }
      return true;
    }

    // Retiring a transport must not discard the pending local index update,
    // Monaco model, undo stack or unsaved text.
    function resetDocument(tab,expired=false) {
      completionRevision++;
      tab.sync?.close();
      invalidateDiagnostics(tab);
      tab.diagPending = false;
      // Retain a rejected lease as a fence until explicit reactivation.
      if (!expired) tab.sync = null;
      tab.completion = null;
      tab.symbols=tab.symbolText=null;
    }

    function releaseDocument(tab) {
      const sync=tab.sync;
      if (sync?.target) {
        sync.close(true);
      } else if (!state.lspStatus.targetIsolation && (sync || !outsideProject(tab.path)) && /\.zan$/i.test(tab.path)) {
        rpcInvoke('wb_lsp_close',{path:tab.path});
      }
      resetDocument(tab);
    }

    function detachDocument(tab,notify=false) {
      completionEdits.delete(tab);
      clearTimeout(tab.changeTimer);
      tab.changeTimer=null;
      if (notify) releaseDocument(tab);
      else resetDocument(tab);
    }

    function shouldSyncBeforeSave(tab) {
      // A cold standalone service may take several retries. Save the pinned
      // disk snapshot without waiting for a language-service slot.
      return state.lspStatus.warmed && /\.zan$/i.test(tab.path) &&
        (!state.lspStatus.targetIsolation || (tab.sync?.openVersion && !tab.sync.closed));
    }

    function saveDocumentVersion(tab,content,missing) {
      const sync=tab.sync, st=state.lspStatus;
      const baseVersion=sync && !sync.closed && sync.text===content ? sync.version : missing;
      if (!st.targetIsolation || !/\.zan$/i.test(tab.path)) return {baseVersion};
      // An evicted document may still be saved. No matching version means the
      // host writes disk only, without opening or updating a language server.
      return {baseVersion,lspSession:st.lspSession,targetSeq:sync?.target?.targetSeq ?? 0,
        ...(baseVersion>0 && {openVersion:sync.openVersion})};
    }

    function indexTab(tab, content = tab.content) {
      if (outsideProject(tab.path)) return;
      if (/\.(zan|html?)$/i.test(tab.path)) global.ZanIntelliSense?.indexWorkspaceFile(tab.path, content);
      if (!state.indexing) getPackageWatcher()?.changed();
      if (tab === getActiveTab() && content === tab.content) syncNavigation();
    }

    function documentSync(tab,activate=false) {
      if (!state.tabs.includes(tab) || !canSync(tab)) return null;
      if (tab.sync && !tab.sync.closed) return tab.sync;
      const st=state.lspStatus, single=standaloneTarget(tab.path);
      if ((single || tab.sync?.closed) && !activate) return null;
      const target=st.targetIsolation ? {expectedRoot:state.workspaceRoot,lspSession:st.lspSession,
        targetSeq:single ? ++st.targetSeq : 0} : null;
      const sync=tab.sync=new global.ZanDocumentSync(tab.path,rpcInvoke,target);
      sync.onExpired=()=>{ if (tab.sync===sync) resetDocument(tab,true); };
      if (target && !single && tab.dirty) completionEdits.add(tab);
      return sync;
    }

    async function ensureDocument(tab) {
      const sync = documentSync(tab);
      const ready = !!sync && await sync.ensure(tab.content, state.lspStatus.incrementalSync) &&
        tab.sync === sync && tab.content === sync.text;
      if (ready && completionEdits.has(tab) && global.ZanRelations.sourceOf(tab.path) === tab.content) {
        completionEdits.delete(tab);
      }
      return ready;
    }

    // Readers share pending didChange writes with the normal debounce. A
    // timeout abandons only this reader, never a write or its diagnostics.
    async function queryWithDependencies(method, tab, params, current) {
      let timer, expired = false;
      const sync=tab.sync;
      const reader = { get isCancellationRequested() {
        return expired || !current() || (sync && sync!==tab.sync);
      } };
      async function read() {
        for (const other of completionEdits) {
          if (other===tab || !sameTarget(tab.path,other.path)) continue;
          if (reader.isCancellationRequested || !await ensureDocument(other)) return null;
        }
        return queryDocument(method, params, reader);
      }
      try {
        return await Promise.race([read(), new Promise(resolve => {
          timer = setTimeout(() => resolve(null), 1500);
        })]);
      } finally {
        expired = true;
        clearTimeout(timer);
      }
    }

    function querySymbol(method,params,token) {
      const tab=state.tabs.find(t=>t.path===params.path);
      if (!tab || !state.lspStatus.targetIsolation) return queryDocument(method,params,token);
      const revision=completionRevision, model=state.modelsByKey[pathKey(tab.path)], version=model?.getVersionId();
      return queryWithDependencies(method,tab,params,()=>!token?.isCancellationRequested &&
        state.tabs.includes(tab) && revision===completionRevision &&
        state.modelsByKey[pathKey(tab.path)]===model && model?.getVersionId()===version);
    }

    // The text alone cannot distinguish an edit followed by undo. Guard the
    // model generation as well as the native document version and tab lifetime.
    async function queryDocument(method, params, token) {
      const tab = state.tabs.find(t => t.path === params.path);
      if (!tab || token?.isCancellationRequested) return null;
      const sync = documentSync(tab);
      if (!sync) return null;
      const content = tab.content, model = state.modelsByKey[pathKey(tab.path)], version = model?.getVersionId();
      const current = () => tab.sync === sync && !sync.closed && canSync(tab) &&
        tab.content === content && !token?.isCancellationRequested &&
        state.modelsByKey[pathKey(tab.path)]===model && (!model || (!model.isDisposed() && model.getVersionId() === version));
      const revision = sync.revision;
      const result = await sync.query(method, params, content, state.lspStatus.incrementalSync, current);
      if (current() && sync.revision !== revision && tab.diagPending && tab.diagRequest?.version !== sync.version && !tab.changeTimer) {
        fetchAndApplyDiags(tab);
      }
      return current() ? result : null;
    }

    async function syncLspOpen(tab,activate=false) {
      if (!tab || !tab.path.toLowerCase().endsWith(".zan") || !canSync(tab)) return;
      const previous=tab.sync;
      const sync=documentSync(tab,activate);
      if (!sync) return;
      if (sync!==previous) invalidateDiagnostics(tab);
      const content = tab.content;
      if (await ensureDocument(tab)) {
        refreshSymbols(tab);
        fetchAndApplyDiags(tab);
      } else if (tab.sync===sync && tab.content === content) diagnosticsUnavailable(tab);
    }

    function diagnosticsUnavailable(tab) {
      if (!state.tabs.includes(tab) || !tab.diagPending) return;
      tab.diagUnavailable = true;
      tab.diagPending = false;
      renderProblemsPanel();
      updateStatusBar();
    }

    async function refreshSymbols(tab) {
      if (!tab || !tab.path.toLowerCase().endsWith(".zan")) return;
      const res = await queryDocument("wb_lsp_symbols", { path: tab.path });
      if (res && res.ok && Array.isArray(res.symbols)) {
        if (pathKey(state.activePath) === pathKey(tab.path)) {
          tab.symbols = res.symbols;
          tab.symbolText = tab.content;
          if (!getClassMode()) renderSymbolsPanel();
        }
      }
    }

    function invalidateDiagnostics(tab) {
      clearTimeout(tab.diagTimer);
      tab.diagRequest = null;
      tab.diagSequence = 0;
      tab.diagUnavailable = false;
      if (!/\.zan$/i.test(tab.path)) return;
      const key = pathKey(tab.path), hadResults = !!state.diagnosticsByPath[key];
      const pending = canSync(tab) && !tab.sync?.closed;
      const hadNotes=!!tab.localNotes;
      if (hadResults || hadNotes) {
        tab.localNotes=null;
        delete state.diagnosticsByPath[key];
        applyDiagnosticsToModel(tab.path);
        updateAiContextBadges();
      }
      if (hadResults || hadNotes || tab.diagPending !== pending || getProjectResult()?.groups.has(key)) {
        tab.diagPending = pending;
        renderProblemsPanel();
      }
    }

    function receiveDiagnostics(tab, packet) {
      if (!tab || !state.tabs.includes(tab) || !canSync(tab) || !tab.sync?.matches(packet) ||
          !global.ZanDiagnostics.accepts(tab.sync, tab.content, packet, tab.diagSequence)) return false;
      clearTimeout(tab.diagTimer);
      tab.diagRequest = null;
      tab.diagPending = false;
      tab.diagUnavailable = false;
      tab.diagSequence = packet.sequence || 0;
      if (packet.diagnostics.some(d => d?.code === 'S0114') && global.ZanRelations.sourceOf(tab.path) !== tab.content) indexTab(tab);
      state.diagnosticsByPath[pathKey(tab.path)] = global.ZanDiagnostics.normalize(tab.content, packet.diagnostics, tab.path);
      applyDiagnosticsToModel(tab.path);
      renderTabs();
      renderProblemsPanel();
      updateStatusBar();
      updateAiContextBadges();
      return true;
    }

    async function fetchAndApplyDiags(tab) {
      const sync = tab.sync, version = sync?.version;
      if (!sync || sync.closed || !version || sync.text !== tab.content) return;
      const request = {version};
      tab.diagRequest = request;
      clearTimeout(tab.diagTimer);
      // The native push can arrive before didChange is acknowledged. The HTTP
      // bridge also needs a bounded retry while zan-lsp is computing the result.
      const waits = [100, 200, 400, 800, 1500, 3000, 5000];
      async function read(attempt) {
        if (tab.diagRequest !== request) return;
        const packet = await rpcInvoke('wb_lsp_diagnostics', { path: tab.path, ...sync.target,documentVersion:version });
        if (tab.diagRequest !== request || sync !== tab.sync || version !== sync.version || tab.content !== sync.text) return;
        if (sync.expired(packet)) return diagnosticsUnavailable(tab);
        if (packet?.ok && receiveDiagnostics(tab, packet)) return;
        if (packet?.pending && attempt < waits.length) {
          tab.diagTimer = setTimeout(() => read(attempt + 1), waits[attempt]);
        } else diagnosticsUnavailable(tab);
      }
      await read(0);
    }


    function refreshCompletion(tab, request) {
      const editor = state.editor;
      if (tab.completion !== request || request.token.isCancellationRequested || getSwitchingWorkspace() ||
          editor?.getModel() !== request.model || request.model.isDisposed() ||
          request.model.getVersionId() !== request.version || !editor.getPosition()?.equals(request.position) ||
          !editor.hasTextFocus()) return;
      const widget = el("monacoEditorContainer")?.querySelector(".suggest-widget");
      if (widget?.offsetHeight && getComputedStyle(widget).visibility !== "hidden") {
        // The public action is disabled while the suggest widget is already open.
        editor.getContribution("editor.contrib.suggestController")?.triggerSuggest?.(undefined, true);
      }
    }

    function scheduleLspChange(tab) {
      clearTimeout(tab.changeTimer);
      tab.completion = null;
      if (outsideProject(tab.path)) return;
      if (/\.zan$/i.test(tab.path)) {
        if (tab.sync?.target?.targetSeq && !tab.sync.openVersion && !tab.sync.closed) tab.sync.latest=tab.content;
        completionEdits.add(tab);
        const revision = ++completionRevision;
        if (pathKey(tab.path) !== pathKey(state.activePath)) {
          const caller = getActiveTab(), request = caller?.completion;
          if (request) queueMicrotask(() => {
            if (revision === completionRevision) refreshCompletion(caller, request);
          });
        }
      }
      tab.changeTimer = setTimeout(async () => {
        tab.changeTimer = null;
        if (!state.tabs.includes(tab)) return;
        indexTab(tab);
        if (!/\.zan$/i.test(tab.path)) return;
        if (standaloneTarget(tab.path) && getActiveTab()!==tab) {
          completionEdits.delete(tab);
          return;
        }
        const content = tab.content;
        const sync=documentSync(tab);
        if (!await ensureDocument(tab)) {
          if (tab.sync===sync && tab.content === content) diagnosticsUnavailable(tab);
          return;
        }
        if (tab === getActiveTab()) refreshSymbols(tab);
        fetchAndApplyDiags(tab);
      }, 280);
    }

    function appendDiffLine(parent, content, sign) {
      const row = document.createElement('div');
      row.className = sign === '+' ? 'extract-add' : 'extract-remove';
      row.dataset.sign = sign;
      row.textContent = content;
      parent.append(row);
    }

    function renderRenamePreview(preview, files) {
      preview.replaceChildren();
      for (const file of files) {
        const details = document.createElement('details');
        details.className = 'rename-file';
        details.open = true;
        const header = document.createElement('summary');
        header.textContent = `${file.path}  ·  ${file.edits.length} 处`;
        const hunk = document.createElement('section');
        hunk.className = 'extract-hunk';
        for (const row of file.rows) {
          const line = String(row.line).padStart(3) + '  ';
          appendDiffLine(hunk, line + row.before, '−');
          appendDiffLine(hunk, line + row.after, '+');
        }
        details.append(header, hunk);
        preview.append(details);
      }
      preview.scrollTop = preview.scrollLeft = 0;
    }

    async function readRenameFile(path, expected) {
      const disk = await rpcInvoke('wb_read_file', { path, withDigest:true, expectedRoot:state.workspaceRoot });
      if (!validFileRead(disk,path)) {
        throw new Error(`无法读取 ${path}，本次修改已停止`);
      }
      if (expected !== undefined && disk.content !== expected) throw new Error(`${path} 已在磁盘上变化，请刷新后重试`);
      return disk;
    }

    // Preflight every document before creating tabs or changing a single model.
    async function planRename(params, oldName, newName, valid) {
      flushPendingIndexEdits();
      for (const tab of state.tabs.slice()) {
        if (!valid()) return;
        if (/\.zan$/i.test(tab.path) && !outsideProject(tab.path) && sameTarget(params.path,tab.path) &&
            !await ensureDocument(tab)) throw new Error(`无法同步 ${tab.path}`);
      }
      if (!valid()) return;
      const ready = await queryDocument('wb_lsp_prepare_rename', params);
      if (!valid()) return;
      if (!ready?.ok || !ready.result) throw new Error(ready?.error || '语言服务无法确认此符号，未执行重命名');
      const { start, end } = ready.result.range || ready.result;
      if (start?.line !== params.line || start.character !== params.character || end?.line !== start.line ||
          end.character !== start.character + oldName.length || (ready.result.placeholder && ready.result.placeholder !== oldName)) {
        throw new Error('语言服务返回的位置与选中的符号不一致');
      }
      const result = await queryDocument('wb_lsp_rename', { ...params, newName });
      if (!valid()) return;
      if (!result?.ok || !Array.isArray(result.files) || !result.files.length) throw new Error(result?.error || '没有可重命名的符号');
      const files = [], seen = new Set();
      for (const entry of result.files) {
        const path = relPathFromAny(entry.path || entry.fullPath), key = pathKey(path);
        if (!sameTarget(params.path,path)) throw new Error('重命名结果涉及其他编译目标，已停止修改');
        if (outsideProject(path) || !/\.zan$/i.test(path) || path.includes(':') || path.split('/').some(s => !s || s === '..' || s === '.') ||
            seen.has(key) || (entry.fullPath && pathKey(relPathFromAny(entry.fullPath)) !== key)) {
          throw new Error('重命名结果含有重复或工程外的文件');
        }
        seen.add(key);
        const tab = state.tabs.find(t => pathKey(t.path) === key);
        const disk = await readRenameFile(path, tab?.savedContent ?? global.ZanRelations.sourceOf(path));
        if (!valid()) return;
        const changes = global.ZanRefactor.renameChanges(tab?.content ?? disk.content, entry.edits, oldName, newName);
        if (!changes) throw new Error(`${path} 的符号位置不匹配，请刷新工程后重试`);
        files.push({ path, disk, tab, ...changes });
      }
      tools.checkRenameCoverage(files, {path: params.path, line: params.line + 1, column: params.character + 1}, oldName, newName);
      return files;
    }

    async function prepareWorkspaceEdits(plans,valid){
      const files=[];
      for(const plan of plans){
        const {path,source}=plan;
        if(outsideProject(path) || !/\.zan$/i.test(path) || path.includes(':') || normPath(path).split('/').some(s=>!s || s==='..' || s==='.')) throw Error('仅可修改工程内的 Zan 文件');
        const tab=state.tabs.find(t=>pathKey(t.path)===pathKey(path));
        if((tab?.content ?? global.ZanRelations.sourceOf(path))!==source) throw Error(`${path} 已变化，请重新预览`);
        const disk=await readRenameFile(path,tab?.savedContent ?? source);
        if(!valid()) return null;
        files.push({...plan,disk,tab});
      }
      return files;
    }

    function commitRename(files) {
      if (getSwitchingWorkspace()) throw Error('正在切换工程，已停止修改');
      if (files.some(file=>outsideProject(file.path))) throw Error('工程范围已变化，请重新预览');
      // The bundled standalone Monaco uses one undo stack per resource. Its
      // UndoRedoGroup joins the versioned edits across these stacks.
      const Group = global.require('vs/platform/undoRedo/common/undoRedo').UndoRedoGroup;
      const group = new Group();
      const added = [], applied = [];
      try {
        for (const file of files) {
          if (!file.tab) {
            file.tab = tabFromRead(file.path, file.disk);
            state.tabs.push(file.tab);
            added.push(file.tab);
          }
          file.model = getOrCreateModel(file.tab);
          if (!file.model || file.model.getValue() !== file.tab.content) throw new Error(`${file.path} 内容已变化`);
          file.operations = file.edits.map(edit => ({ range: toMonacoRange(edit.range), text: edit.newText }));
        }
        for (const {model, operations} of files) {
          model.pushStackElement();
          model.pushEditOperations(null, operations, () => null, group);
          model.pushStackElement();
          applied.push(model);
        }
      } catch (error) {
        if (applied.length) applied.at(-1).undo();
        for (const tab of added) if (!tab.dirty) closeTab(tab.path, true);
        throw error;
      }
      for (const {tab} of files) indexTab(tab);
      persistWorkspaceState();
    }

    function previewRename() {
      const editor = state.editor, model = editor.getModel(), tab = getActiveTab();
      const dialog = el('extractDialog'), form = el('extractForm'), input = el('extractName');
      const preview = el('extractPreview'), apply = el('extractApply'), message = el('extractMessage');
      if (!model || !tab || dialog.open || !requireProject(tab.path)) return;
      // A native close event is queued. Finish the previous session before
      // installing new handlers if the dialog is reopened in the same frame.
      dialog.onclose?.();
      if (state.indexing) return global.showToast?.('请等待工程索引完成后再重命名');
      flushPendingIndexEdits();
      const offline=!state.lspStatus.warmed;
      const at = editor.getPosition(), word = model.getWordAtPosition(at);
      if (!word || !/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(word.word)) return global.showToast?.('请将光标放在要重命名的符号上');
      const params = lspPosFromMonaco(model, {lineNumber: at.lineNumber, column: word.startColumn});
      if (!params) return;
      const root = state.workspaceRoot, indexRevision = global.ZanRelations.revision;
      const session=state.lspStatus.lspSession, sync=tab.sync;
      const opened = state.tabs.map(t => ({tab:t, path:t.path, content:t.content, saved:t.savedContent,
        version:state.modelsByKey[pathKey(t.path)]?.getVersionId()}));
      const current = () => root === state.workspaceRoot && !outsideProject(tab.path) && indexRevision === global.ZanRelations.revision &&
        state.lspStatus.lspSession===session && (!sync || (tab.sync===sync && !sync.closed)) &&
        getActiveTab() === tab && editor.getModel() === model &&
        opened.length === state.tabs.length && opened.every(o => state.tabs.includes(o.tab) && o.tab.path === o.path &&
          o.tab.content === o.content && o.tab.savedContent === o.saved &&
          state.modelsByKey[pathKey(o.path)]?.getVersionId()===o.version) && !state.indexing;
      el('extractTitle').textContent = (offline?'本地索引 · ':'')+`重命名 ${word.word}`;
      el('extractLabel').textContent = '新名称';
      el('extractFile').textContent = el('extractFile').title = tab.path;
      input.value = word.word;
      preview.style.tabSize = model.getOptions().tabSize;
      let revision = 0, files = null;
      function status(text, error = false, disabled = false) {
        message.textContent = text;
        message.classList.toggle('error', error);
        input.setAttribute('aria-invalid', String(error));
        apply.disabled = disabled;
      }
      function reset() {
        revision++;
        files = null;
        preview.replaceChildren();
        apply.textContent = '预览修改';
        if (input.value === word.word) status('输入新名称，按 Enter 查看影响范围', false, true);
        else if (!global.ZanRefactor.validName(input.value)) status('请输入有效的标识符，不能使用关键字', true, true);
        else status('Enter 预览 · Esc 取消');
      }
      input.oninput = reset;
      el('extractCancel').onclick = () => dialog.close();
      dialog.onkeydown = e => e.stopPropagation();
      dialog.onclose = () => {
        if (dialog.open) return;
        revision++;
        input.oninput = form.onsubmit = dialog.onclose = null;
        apply.textContent = '应用重构';
        preview.replaceChildren();
        editor.focus();
      };
      form.onsubmit = async event => {
        event.preventDefault();
        if (apply.disabled) return;
        const id = ++revision, name = input.value;
        const valid = () => {
          if (revision !== id || !dialog.open || input.value !== name) return false;
          if (!current()) throw new Error('工程或代码已变化，请取消后重新按 F2');
          return true;
        };
        try {
          if (!valid()) return;
          if (!files) {
            const tie=global.ZanRelations.ambiguityAt({path:params.path,line:params.line+1,column:params.character+1});
            if (tie) throw Error(`${tie.reason}，请取消后按 Shift+F12 核对候选声明`);
            status('正在查找引用…', false, true);
            const plan = offline ? await prepareWorkspaceEdits(tools.localRename({path:params.path,
              line:params.line+1,column:params.character+1},word.word,name),valid) : await planRename(params, word.word, name, valid);
            if (!valid()) return;
            if (plan.some(file=>!sameTarget(params.path,file.path))) throw Error('重命名涉及其他编译目标，已停止修改');
            files = plan;
            renderRenamePreview(preview, files);
            apply.textContent = '应用重命名';
            status(`${files.length} 个文件 · ${files.reduce((n, f) => n + f.edits.length, 0)} 处修改 · 应用后不自动保存`);
            input.focus();
            return;
          }
          status('正在核对文件…', false, true);
          for (const file of files) {
            file.disk = await readRenameFile(file.path, file.disk.content);
            if (!valid()) return;
          }
          if(offline) {
            const now=tools.localRename({path:params.path,line:params.line+1,column:params.character+1},word.word,name);
            if(now.length!==files.length || now.some((f,i)=>f.path!==files[i].path || f.source!==files[i].source ||
                JSON.stringify(f.edits)!==JSON.stringify(files[i].edits))) throw Error('引用已变化，请重新预览');
          }
          commitRename(files);
          editor.setPosition({lineNumber:at.lineNumber, column:word.startColumn});
          dialog.close();
          global.showToast?.(`已修改 ${files.length} 个文件 · Ctrl+Z 撤销 · Ctrl+Shift+S 全部保存`);
        } catch (error) {
          if (revision !== id || !dialog.open) return;
          reset();
          status(error.message || '重命名失败', true, !current());
          input.focus();
        }
      };
      reset();
      dialog.showModal();
      input.focus();
      input.select();
    }


    function selectionPlans(model, tab, selection) {
      const opts = model.getOptions();
      return global.ZanRefactor.analyze(tab.path, model.getValue(), selection,
        opts.insertSpaces ? ' '.repeat(opts.tabSize) : '\t');
    }

    function previewExtraction(kind, request) {
      const editor = state.editor, model = editor.getModel(), tab = getActiveTab();
      const dialog = el('extractDialog'), form = el('extractForm'), input = el('extractName');
      const preview = el('extractPreview'), apply = el('extractApply'), message = el('extractMessage');
      if (!model || !tab || dialog.open || !requireProject(tab.path)) return;
      // A native close event is queued. Finish the previous session before
      // installing new handlers if the dialog is reopened in the same frame.
      dialog.onclose?.();
      if (state.indexing) return global.showToast?.('请等待工程索引完成后再提取代码');
      const version = model.getVersionId(), source = model.getValue(), root = state.workspaceRoot;
      const range = editor.getSelection();
      if (request && (request.modelId !== model.id || request.version !== version)) {
        global.showToast?.('选区已变化，请重新选择代码');
        return;
      }
      const selection = request?.selection || { start: model.getOffsetAt(range.getStartPosition()), end: model.getOffsetAt(range.getEndPosition()) };
      flushPendingIndexEdits();
      const plan = selectionPlans(model, tab, selection).find(p => p.kind === kind);
      if (!plan) {
        global.showToast?.(kind === 'local' ? '请选中赋值、返回或 if 条件中的完整表达式' : '请选中完整表达式或连续语句，最多保留一个输出变量');
        return;
      }
      el('extractTitle').textContent = plan.title;
      el('extractLabel').textContent = kind === 'local' ? '变量名' : '方法名';
      el('extractFile').textContent = tab.path;
      el('extractFile').title = tab.path;
      input.value = plan.name;
      preview.style.tabSize = model.getOptions().tabSize;
      const valid = () => state.workspaceRoot === root && !outsideProject(tab.path) && getActiveTab() === tab && editor.getModel() === model &&
        !model.isDisposed() && model.getVersionId() === version;
      function update() {
        const { edits, error } = valid() ? plan.build(input.value) : { error: '代码已变化，请取消后重新选择' };
        input.setAttribute('aria-invalid', String(!!error));
        message.textContent = error || `${edits.length} 处修改 · Enter 应用 · Esc 取消`;
        message.classList.toggle('error', !!error);
        apply.disabled = !!error;
        if (error) {
          preview.replaceChildren();
          return null;
        }
        const hunks = edits.map(edit => {
          const hunk = document.createElement('section');
          hunk.className = 'extract-hunk';
          const location = document.createElement('div');
          location.className = 'extract-location';
          const line = model.getPositionAt(edit.start).lineNumber;
          location.textContent = edit.start === edit.end ? `第 ${line} 行后新增方法` : `第 ${line} 行 · 替换选区所在代码`;
          hunk.append(location);
          function lines(text, sign) {
            for (const content of text.split(/\r?\n/)) appendDiffLine(hunk, content, sign);
          }
          if (edit.start !== edit.end) lines(source.slice(edit.start, edit.end), '−');
          lines(edit.text.replace(/^[\r\n]+/, ''), '+');
          return hunk;
        });
        preview.replaceChildren(...hunks);
        return edits;
      }
      const changed = model.onDidChangeContent(update), switched = editor.onDidChangeModel(update);
      input.oninput = update;
      el('extractCancel').onclick = () => dialog.close();
      dialog.onkeydown = e => e.stopPropagation();
      dialog.onclose = () => {
        if (dialog.open) return;
        changed.dispose();
        switched.dispose();
        input.oninput = form.onsubmit = dialog.onclose = null;
        preview.replaceChildren();
        editor.focus();
      };
      form.onsubmit = event => {
        event.preventDefault();
        const edits = update();
        if (!edits) return;
        const changes = edits.map(edit => ({ range: state.monaco.Range.fromPositions(model.getPositionAt(edit.start), model.getPositionAt(edit.end)), text: edit.text }));
        changed.dispose();
        editor.pushUndoStop();
        if (!editor.executeEdits('zan.extract', changes)) return;
        editor.pushUndoStop();
        indexTab(tab);
        const offset = edits[0].start + edits[0].nameOffset;
        editor.setPosition(model.getPositionAt(offset));
        editor.revealPositionInCenterIfOutsideViewport(editor.getPosition());
        dialog.close();
      };
      update();
      dialog.showModal();
      input.focus();
      input.select();
    }

    function getCompletionRevision() { return completionRevision; }
    return { completionEdits, getCompletionRevision, standaloneTarget, sameTarget, readableLocation, localNavigation, libraryNavigation, canSync, acceptLspStatus, releaseDocument, detachDocument, shouldSyncBeforeSave, saveDocumentVersion, indexTab, ensureDocument, queryWithDependencies, querySymbol, queryDocument, syncLspOpen, refreshSymbols, invalidateDiagnostics, receiveDiagnostics, refreshCompletion, scheduleLspChange, renderRenamePreview, prepareWorkspaceEdits, planRename, commitRename, previewRename, selectionPlans, previewExtraction };
  }

  global.ZanEditorLsp = { init };
})(window);
