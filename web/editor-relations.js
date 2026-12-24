/**
 * editor-relations.js
 * 引用面板、全局搜索、代码关系/影响分析与架构图预览模块（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, el, escapeHtml, tools, rpcInvoke, pathKey, relPathFromAny, outsideProject, outsideModel, findTabByModel, modelUriForTab, ensureModelsForPaths, lspPosFromMonaco, currentLocation, openFile, showSdkFile, indexTab, querySymbol, readableLocation, sameTarget, localNavigation, libraryNavigation, presentationChanged, scheduleModelTrim, switchBottomTab, applyDiagnosticsToModel, renderProblemsPanel, renderSymbolsPanel, updateStatusBar, refreshWorkspaceSymbolIndex, getChanges, getProjectDirs, getWorkspaceRevision } = ctx;

    function triggerDefinition() {
      if (state.editor) {
        state.editor.focus();
        state.editor.trigger("zan", "editor.action.revealDefinition", {});
      }
    }

    function renderSearchHits(items, emptyText) {
      const box = el("editorSearchResults");
      const countEl = el("editorSearchCount");
      const list = Array.isArray(items) ? items : [];
      if (countEl) countEl.textContent = String(list.length);
      if (!box) return;
      if (list.length === 0) {
        box.innerHTML = `<div class="drawer-empty">${escapeHtml(emptyText || "未命中任何结果")}</div>`;
        return;
      }
      box.innerHTML = list.map(it => {
        const p = it.path || it.fullPath || "";
        const ln = it.line || 1;
        const col = it.column || 1;
        const txt = it.text || "";
        return `<div class="search-hit-item" data-path="${escapeHtml(p)}" data-line="${ln}" data-col="${col}">` +
          `<span class="search-hit-loc font-mono">${escapeHtml(p)}:${ln}:${col}</span>` +
          `<span class="search-hit-snippet font-mono">${escapeHtml(txt)}</span>` +
          `</div>`;
      }).join("");
    }

    function peekSymbol(references) {
      state.editor.focus();
      state.editor.trigger('zan', references ? 'editor.action.referenceSearch.trigger' : 'editor.action.peekDefinition', {});
    }

    // Read open buffers first, including edits still waiting for the index.
    // Keep only a per-request cache so a later F12 cannot reuse old positions.
    // A stale server location for a moved file must not become a definition or reference.
    const removedSourcePaths = new Set();
    function rememberRemovedSource(key) {
      if (!/\.(zan|html?)$/.test(key)) return;
      removedSourcePaths.add(key);
      if (removedSourcePaths.size > 2048) removedSourcePaths.delete(removedSourcePaths.values().next().value);
    }
    function matchesSymbolSource(path,start,name,sources,requireLoaded=false){
      if(!path || outsideProject(path) || !start || !Number.isInteger(start.line) || !Number.isInteger(start.character) || start.line<0 || start.character<0) return false;
      const key=pathKey(path);
      if(!sources.has(key)) {
        const model=state.modelsByKey[key];
        if(model && !model.isDisposed()) sources.set(key,global.ZanIntelliSense.syntaxForModel(model).tokens);
        else {
          const source=global.ZanRelations.sourceOf(path) ??
            (requireLoaded ? state.monaco.editor.getModel(modelUriForTab({path}))?.getValue() : null);
          sources.set(key,source==null ? null : global.ZanRelations.tokenize(path,source));
        }
      }
      const tokens=sources.get(key);
      if (tokens) removedSourcePaths.delete(key);
      return tokens ? tools.nameAt(tokens,start,name) : !requireLoaded && !removedSourcePaths.has(key);
    }

    function ambiguityAtPosition(model,position) {
      const tab=findTabByModel(model);
      return tab && global.ZanRelations.ambiguityAt({path:tab.path,line:position.lineNumber,column:position.column});
    }

    function siteRange(site) {
      return new state.monaco.Range(site.line,site.column,site.line,site.column+site.name.length);
    }

    const accessLabel = {read:'读取',write:'写入',readWrite:'读写'};
    function libraryAtPosition(model,position) {
      const tab=findTabByModel(model);
      return tab && global.ZanRelations.libraryAt({path:tab.path,line:position.lineNumber,column:position.column});
    }
    async function referenceHits(model, position, includeDeclaration, token, unverified) {
      const p = lspPosFromMonaco(model,position);
      if (!p || !global.ZanIntelliSense.isCodeWord(model,position)) return [];
      const local = global.ZanIntelliSense.localAt(model,position);
      if (local) {
        const {binding,method} = local;
        const sites = includeDeclaration ? [binding.declaration,...binding.uses] : binding.uses;
        return sites.map(site=>({path:p.path,range:siteRange(site),access:site.access,
          text:`${accessLabel[site.access] || '声明'} · ${method.owner}.${method.name}`}));
      }
      if (ambiguityAtPosition(model,position)) return [];
      const version = model.getVersionId(),revision=global.ZanRelations.revision;
      const res = state.lspStatus.warmed && await querySymbol('wb_lsp_references',{...p,includeDeclaration},token);
      if (model.isDisposed() || model.getVersionId() !== version || token?.isCancellationRequested ||
          revision!==global.ZanRelations.revision) return [];
      const data = relationAtPosition(model,position) || libraryAtPosition(model,position);
      const remote = [], sources = new Map();
      const name = model.getWordAtPosition(position).word;
      if (res?.ok && Array.isArray(res.locations)) for (const loc of res.locations) {
        if (!loc?.range?.start || !(loc.path || loc.fullPath)) continue;
        const path = relPathFromAny(loc.fullPath || loc.path), start=loc.range.start;
        if (!readableLocation(p.path,path) || !matchesSymbolSource(path,start,name,sources)) continue;
        const point={path,line:start.line+1,column:start.character+1,name};
        const rel=global.ZanRelations, target=data && rel.at(point)?.symbol;
        if (rel.localAtPoint(point) || rel.ambiguityAt(point)) continue;
        if (data?.library) {
          if (target || rel.sourceOf(path)===undefined) continue;
          const other=rel.libraryAt(point);
          if ((other || data.symbol.builtin) && other!==data) continue;
        } else if (data && target!==data.symbol) {
          if (!target && !rel.libraryAt(point)) {
            unverified?.set(`${pathKey(path)}:${point.line}:${point.column}`,
              {path,range:siteRange(point),text:'待核对 · 仅语言服务返回',usage:'ambiguous'});
          }
          continue;
        }
        if (!includeDeclaration && data && pathKey(path) === pathKey(data.symbol.path) &&
            point.line === data.symbol.line && point.column === data.symbol.column) continue;
        remote.push({path,range:siteRange(point),text:'LSP 引用位置'});
      }
      const hit = (site,text,usage)=>({path:site.path,text,range:siteRange(site),access:site.access,usage});
      const hits = !data ? [] : data.typeSites ? data.typeSites.map(site=>hit(site,`本地类型引用 · ${site.owner || site.caller.owner}`)) :
        data.incoming.map(({site,caller})=>hit(site,`本地调用 · ${relationLabel(caller)}`,'direct'));
      for (const {site,caller} of data?.memberRefs || []) hits.push(hit(site,`${accessLabel[site.access]} · ${relationLabel(caller)}`));
      for (const ref of data?.callbackRefs || []) {
        const usage=data.symbol.kind==='method' ? (ref.lambda ? 'lambda' : 'callback') : undefined;
        hits.push(hit(ref.site,`本地事件与委托 · ${ref.kind}`,usage));
      }
      if (includeDeclaration && data) hits.unshift(hit(data.symbol,'本地声明'));
      const localHits=hits.filter(h=>readableLocation(p.path,h.path) ||
        (!data.library && localNavigation(p.path,h.path)) ||
        libraryNavigation(p.path,h.path,data));
      const unique = new Map();
      for (const h of [...localHits,...remote]) {
        const key = `${pathKey(h.path)}:${h.range.startLineNumber}:${h.range.startColumn}`;
        unverified?.delete(key);
        const previous = unique.get(key);
        if (!previous) unique.set(key,h);
        else if (h.text === 'LSP 引用位置' && previous.text.startsWith('本地')) {
          previous.text = previous.text.replace('本地','LSP ');
        }
      }
      return [...unique.values()];
    }

    // Pin the source word in its Monaco model so edits above it do not retarget the query.
    let referenceView, referenceMark, referenceQuery = null, referenceNavigation = 0;

    function clearReferences() {
      const q = referenceQuery;
      if (q && !q.model.isDisposed()) q.model.deltaDecorations([q.anchor],[]);
      referenceQuery = null;
      scheduleModelTrim();
      referenceMark?.clear();
      referenceNavigation++;
    }

    async function triggerReferences(position = state.editor?.getPosition()) {
      const model = state.editor?.getModel();
      if (model?.getLanguageId() !== 'zan' || !position) return;
      clearReferences();
      switchBottomTab('references');
      if (outsideModel(model)) {
        referenceView.start();
        referenceView.show([],null,getProjectDirs() ? '请先切换到该文件所属的子项目，再查找引用' : '请先刷新工程文件树，再查找引用');
        return;
      }
      if (!global.ZanIntelliSense.isCodeWord(model,position)) {
        referenceView.start();
        referenceView.show([],null,'未找到引用，请将光标移到代码中的符号上');
        return;
      }
      const {word,startColumn,endColumn} = model.getWordAtPosition(position);
      const local = global.ZanIntelliSense.localAt(model,position);
      const symbol = !local && relationAtPosition(model,position)?.symbol;
      const line = position.lineNumber;
      const [anchor] = model.deltaDecorations([],[{
        range: local ? siteRange(local.binding.declaration) : new state.monaco.Range(line,startColumn,line,endColumn),
        options:{stickiness:state.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges}
      }]);
      referenceQuery = {model,anchor,word,request:0};
      referenceView.start(symbol ? relationLabel(symbol) : local ? `${local.method.owner}.${local.method.name} · ${word}` : word);
      await refreshReferences();
    }

    function refreshReferences() {
      const q=referenceQuery;
      if (!q) return;
      q.pending=loadReferences(q);
      return q.pending;
    }

    async function loadReferences(q) {
      flushPendingIndexEdits();
      const {model,anchor,word} = q, request = ++q.request;
      q.stale = false;
      q.warmed = !!state.lspStatus.warmed;
      const range = model.isDisposed() ? null : model.getDecorationRange(anchor);
      const position = range?.getStartPosition();
      if (!position || model.getValueInRange(range)!==word || model.getWordAtPosition(position)?.word!==word ||
          !global.ZanIntelliSense.isCodeWord(model,position)) {
        q.loading = false;
        referenceView.show([],null,'原符号已变更或文件已关闭，请重新查找引用');
        return;
      }
      const version = model.getVersionId();
      q.loading = true;
      const unverified=new Map();
      const hits = await referenceHits(model,position,false,undefined,unverified);
      if (referenceQuery!==q || request!==q.request) return;
      q.loading = false;
      if (q.stale) return;
      if (model.isDisposed() || model.getVersionId()!==version) {
        referenceView.show([],null,'源码已变化，请重新查找引用');
        return;
      }
      const local = global.ZanIntelliSense.localAt(model,position);
      const tie=!local && ambiguityAtPosition(model,position);
      if (tie) {
        const candidates=global.ZanReferences.rowsFor(tie.candidates.map(s=>({
          path:s.path,range:siteRange(s),usage:'ambiguous',text:`候选声明 · ${relationLabel(s)}`
        })),path=>global.ZanRelations.sourceOf(path));
        referenceView.show([],null,'',`${word} · 重载歧义`,candidates,'个候选声明');
        return;
      }
      const data = !local && (relationAtPosition(model,position) || libraryAtPosition(model,position));
      const definition = local ? {...local.binding.declaration,path:findTabByModel(model).path} : data?.symbol;
      const label = local ? `${local.method.owner}.${local.method.name} · ${word}` :
        data?.library ? `${data.library} · ${relationLabel(definition)} · 工程调用` : definition ? relationLabel(definition) : word;
      const rows = global.ZanReferences.rowsFor(hits,path=>global.ZanRelations.sourceOf(path));
      const pending = global.ZanReferences.rowsFor((data?.ambiguous || []).map(({site,reason})=>({
        path:site.path,range:siteRange(site),usage:'ambiguous',text:`待核对 · ${reason} · ${relationLabel(site.caller)}`
      })).concat([...unverified.values()]),path=>global.ZanRelations.sourceOf(path));
      referenceView.show(rows,definition,!rows.length && !definition && !state.lspStatus.warmed ?
        '未找到引用。本地索引支持方法调用、类型使用、字段、属性、参数和局部变量。' : '',label,pending,
        unverified.size ? '处位置待核对' : '处重载待核对');
    }

    async function jumpToReference(point) {
      const q = referenceQuery, sequence = ++referenceNavigation;
      if (!q || outsideProject(point.path)) return;
      flushPendingIndexEdits();
      // A refresh keeps the previous rows visible. Honor a click only if the same
      // site is still present after the latest request, and a newer click did not win.
      while (q.stale || q.loading) {
        if (q.stale) refreshReferences();
        const request=q.pending;
        await request;
        if (sequence!==referenceNavigation || referenceQuery!==q) return;
        if (request===q.pending && q.loading) return;
      }
      if (!referenceView.containsSite(point)) {
        global.showToast?.('引用位置已变化，请从新结果中选择');return;
      }
      if (point.sdk) {
        const file=global.ZanIntelliSense.sdkFile(point.path);
        if (!file || q.stale || q.loading) return refreshReferences();
        await ensureModelsForPaths([point.path]);
        if (sequence===referenceNavigation && q===referenceQuery && !q.stale && file===global.ZanIntelliSense.sdkFile(point.path)) {
          showSdkFile(file,point.line,point.column);
        }
        return;
      }
      const expected = point.name || q.word;
      const valid = tab => {
        if (sequence!==referenceNavigation || q!==referenceQuery) return false;
        const model = state.modelsByKey[pathKey(tab.path)];
        const line = model ? (point.line<=model.getLineCount() ? model.getLineContent(point.line) : '') : tab.content.split(/\r?\n/)[point.line-1];
        if (!q.stale && !q.loading && line?.slice(point.column-1,point.column-1+expected.length)===expected) return true;
        if (!q.loading) refreshReferences();
        global.showToast?.('正在更新引用位置，请再次选择');
        return false;
      };
      if (await openFile(point.path,point.line,point.column,false,valid) && sequence===referenceNavigation) {
        referenceMark.set([{range:siteRange({...point,name:expected}),options:{className:'reference-location'}}]);
      }
    }

    let searchRequest = 0;
    async function runProjectSearch(query) {
      const inp = el("editorProjectSearchInput");
      const q = typeof query === "string" ? query : (inp ? inp.value.trim() : "");
      if (inp && typeof query === "string") inp.value = q;
      switchBottomTab("search");
      if (!q) {
        if (inp) inp.focus();
        return;
      }
      const box = el("editorSearchResults");
      if (box) box.innerHTML = '<div class="drawer-empty">正在全局检索工作区...</div>';
      const request = ++searchRequest, revision=getWorkspaceRevision();
      const res = await rpcInvoke("wb_search_text", { query: q, maxHits: 200, interactive:true, expectedRoot:state.workspaceRoot });
      if (request !== searchRequest || revision!==getWorkspaceRevision()) return;
      if (!res || !res.ok) {
        renderSearchHits([], res?.error || "全局搜索失败，请稍后重试");
        return;
      }
      renderSearchHits(res.hits || [], `未在工作区中找到 "${q}"`);
      global.ZanLocalAgent?.capture({op:'search',query:q,minHits:0});
      return (res.hits||[]).length;
    }

    function openProjectSearch() {
      switchBottomTab("search");
      const inp = el("editorProjectSearchInput");
      if (inp) {
        if (state.editor && state.editor.getModel()) {
          const sel = state.editor.getSelection();
          if (sel && !sel.isEmpty()) {
            const txt = state.editor.getModel().getValueInRange(sel);
            if (txt && txt.length < 80 && !txt.includes("\n")) inp.value = txt;
          }
        }
        inp.focus();
        inp.select();
      }
    }

    let outputScrollFrame = 0;
    function appendRunOutput(line) {
      const box = el("editorRunOutput");
      if (box) {
        const div = document.createElement("div");
        div.className = "run-output-line font-mono";
        div.textContent = line;
        box.appendChild(div);
        if (box.childElementCount>1500) {
          for (let i=0;i<250;i++) box.firstElementChild.remove();
        }
      }
      const pubModal = el("modalPublishStudio");
      const pubLog = el("pubStudioLog");
      if (pubLog && pubModal && pubModal.style.display !== "none") {
        pubLog.append(line.endsWith("\n") ? line : (line + "\n"));
        if (pubLog.childNodes.length>500) {
          for (let i=0;i<100;i++) pubLog.firstChild.remove();
        }
      }
      global.ZanPackagePanel?.outputDiagnostics?.(line,box?.lastElementChild,
        pubModal?.style.display !== 'none' ? pubLog : null);
      if (!outputScrollFrame) outputScrollFrame = requestAnimationFrame(() => {
        outputScrollFrame = 0;
        if (box) box.scrollTop = box.scrollHeight;
        if (pubLog && pubModal?.style.display !== 'none') pubLog.scrollTop = pubLog.scrollHeight;
      });
    }

    // Pin a declaration while visiting its callers. Re-resolve it after edits shift line numbers.
    let relationRoot = null, relationTimer = null, impactMode = false, impactLimit = 80;
    const relationTrail = [], lensListeners = new Set();
    const relationLabel = s => s.builtin && s.ctor ? `new ${s.owner}${s.signature}` : s.owner ? `${s.owner}.${s.name}${s.signature || ''}` : s.name;

    function flushPendingIndexEdits() {
      for (const tab of state.tabs) if (tab.changeTimer) indexTab(tab);
    }

    function relationChanged() {
      if (referenceQuery) referenceQuery.stale = true;
      clearTimeout(relationTimer);
      relationTimer = setTimeout(() => {
        lensListeners.forEach(refresh => refresh());
        if (!state.indexing) {
          presentationChanged();
          let changed=false;
          for(const tab of state.tabs){
            if(!/\.zan$/i.test(tab.path) || outsideProject(tab.path)) continue;
            const items=state.lspStatus.warmed ? [] : global.ZanDiagnostics.localSuggestions(tab.path,tab.content);
            if(items.length || tab.localNotes){
              tab.localNotes=items.length ? {source:tab.content,items} : null;
              applyDiagnosticsToModel(tab.path);changed=true;
            }
          }
          if(changed){renderProblemsPanel();updateStatusBar();}
        }
        getChanges()?.notify();
        if (state.bottomTab === 'relations') renderRelations();
        if (referenceQuery?.stale && !state.indexing && !state.bottomCollapsed && state.bottomTab==='references') refreshReferences();
        if (state.bottomTab === 'symbols') renderSymbolsPanel();
      }, 120);
    }

    function architectureData(query) {
      if (!state.workspaceRoot || !global.ZanArchitecture) return {};
      flushPendingIndexEdits();
      const architecture=global.ZanArchitecture.summarize({query,point:currentLocation(),indexing:state.indexing,
        dirty:state.tabs.filter(t=>t.dirty).map(t=>t.path)});
      return architecture ? {architecture,architectureRoot:state.workspaceRoot} : {};
    }

    function localQueryIndex() {
      if (state.indexing) return {error:'工程正在索引，请稍后重试'};
      return global.ZanArchitecture.queryIndex(state.tabs.filter(t=>t.dirty).map(t=>t.path));
    }

    function architectureAttachment(channel,query) {
      if (!el(channel+'Architecture')?.checked) return {};
      const data=architectureData(query);
      if (!data.architecture) global.showToast?.('暂时没有可附带的 Zan 架构索引');
      else if (el(channel+'GraphLookup')?.checked) {
        el(channel+'GraphLookup').checked=false;
        const index=localQueryIndex();
        if (index.error) global.showToast?.(index.error+'，本次仅附带摘要');
        else Object.assign(data,index);
      }
      return data;
    }

    // The offline inspector exercises exactly the same native query path as AI.
    // The table is built lazily and remains bound to this preview and workspace.
    function setupGraphInspector(data,node) {
      const panel=el('graphInspector'), start=el('graphSymbol'), target=el('graphTarget'), kind=el('graphKind');
      const result=el('graphResult'), next=el('graphNext'), choices=el('graphMethodOptions');
      const root=data.architectureRoot;
      const key=row=>row.symbol+' · '+row.file;
      let index, ticket=0, stale=false;
      panel.open=false;panel.hidden=!data.architecture;
      const slot=data.architecture?.match(/【委托字段】(.+) @ (.+):\d+:\d+/)?.slice(1).join(' · ');
      const member=data.architecture?.match(/【字段或属性】(.+) @ (.+):\d+:\d+/)?.slice(1).join(' · ');
      const accessQuery=()=>['accesses','reads','writes','impact'].includes(kind.value);
      kind.value=member?'accesses':slot?'callbacks':'callers';target.value='';
      start.value=node?.symbol ? node.label+' · '+node.path : data.architecture?.match(/【焦点】(.+) 定义于 (.+):\d+:\d+/)?.slice(1).join(' · ') || '';
      if (member) start.value=(data.architecture.match(/【字段或属性】/g).length===1 ? member : member.split(' · ')[0]);
      else if (slot) start.value=(data.architecture.match(/【委托字段】/g).length===1 ? slot : slot.split(' · ')[0]);
      function reset() {
        start.placeholder=accessQuery() || kind.value==='definition' ? '类名.成员名或方法签名' : kind.value==='callbacks'?'类名.字段名或方法签名':'方法名或签名';
        ticket++;next.hidden=true;target.hidden=kind.value!=='path';result.textContent='';
      }
      reset();
      function populate(input) {
        if (!index?.architectureIndex) return;
        const q=input.value.toLowerCase();
        choices.replaceChildren();
        for (const row of index.architectureIndex) {
          if (row.slot && !['callbacks','definition'].includes(kind.value)) continue;
          if (row.member && !accessQuery() && kind.value!=='definition') continue;
          const label=key(row);
          if (!label.toLowerCase().includes(q)) continue;
          const option=document.createElement('option');option.value=label;choices.append(option);
          if (choices.children.length>=60) break;
        }
      }
      function read(input) {
        const text=input.value.trim(), row=index.architectureIndex.find(r=>key(r)===text);
        return row || {symbol:text,file:''};
      }
      // A newly published SDK can resolve a previously unknown delegate argument.
      const {external,builtinCount,libraryCallbacks}=global.ZanRelations.projectCalls();
      const libraryCount=external.length-builtinCount;
      const changes=global.ZanRelations.onChange(reason=>{
        if (reason==='libraries' && !libraryCallbacks.size && !global.ZanRelations.projectCalls().libraryCallbacks.size) return;
        stale=true;ticket++;next.hidden=true;
        result.textContent='索引已变化，请重新打开架构摘要。';
      });
      function renderLocations(text,id) {
        result.replaceChildren();
        let cursor=0;
        for (const match of text.matchAll(/( @ |，调用于 |，直接递归于 |，访问于 )([^\n]+?\.zan):(\d+):(\d+)/gi)) {
          const [,prefix,path,line,column]=match, source=global.ZanRelations.sourceOf(path);
          if (source===undefined) continue;
          result.append(text.slice(cursor,match.index)+prefix);
          const button=document.createElement('button');
          button.textContent=match[0].slice(prefix.length);button.title='跳到源代码';
          button.onclick=async()=>{
            const valid=()=>id===ticket && root===state.workspaceRoot && panel.open && el('architecturePreview').open;
            if (!valid()) return;
            const ok=await openFile(path,+line,+column,false,tab=>valid() && tab.content===source);
            if (!valid()) return;
            if (!ok) {result.textContent='源文件已变化，请刷新图谱。';return}
            el('architecturePreview').close();
            if (el('projectMap').open) el('projectMap').close();
            state.editor?.layout();state.editor?.focus();
          };
          result.append(button);cursor=match.index+match[0].length;
        }
        result.append(text.slice(cursor));
      }
      async function find(offset=0) {
        if (stale || !index || index.error) {
          result.textContent=index?.error || '索引已变化，请重新打开架构摘要。';return;
        }
        const a=read(start),b=read(target);
        const query={kind:kind.value,symbol:a.symbol,file:a.file,offset};
        if (kind.value==='path') Object.assign(query,{target:b.symbol,targetFile:b.file});
        const id=++ticket;
        next.hidden=true;result.textContent='正在查询…';
        const res=await rpcInvoke('wb_architecture_query',{...data,...index,query:JSON.stringify(query)});
        if (id!==ticket || root!==state.workspaceRoot || !panel.open) return;
        renderLocations(res?.text || '查询不可用，请重新打开摘要。',id);
        result.scrollTop=0;
        const more=result.textContent.match(/下一页 offset=(\d+)$/);
        if (more && +more[1]>offset) {next.hidden=false;next.onclick=()=>find(+more[1])}
      }
      panel.ontoggle=()=>{
        if (!panel.open || index) return;
        index=localQueryIndex();
        if (index.error) {result.textContent=index.error;return}
        index.architectureUnresolved+=index.architectureExternal+index.architectureBuiltins-libraryCount-builtinCount;
        index.architectureBuiltins=builtinCount;
        index.architectureExternal=libraryCount;
        populate(start);
      };
      kind.onchange=()=>{reset();populate(start)};
      for (const input of [start,target]) {
        input.oninput=()=>{reset();populate(input)};
        input.onfocus=()=>populate(input);
        input.onkeydown=e=>{if(e.key==='Enter') {e.preventDefault();find()}};
      }
      el('graphFind').onclick=()=>find();
      return ()=>{
        changes.dispose();ticket++;panel.open=false;panel.ontoggle=kind.onchange=next.onclick=el('graphFind').onclick=null;
        for (const input of [start,target]) {input.value='';input.oninput=input.onfocus=input.onkeydown=null}
        result.textContent='';choices.replaceChildren();index=null;
      };
    }

    let clearGraphInspector;
    function previewArchitecture(channel,node) {
      const dialog=el('architecturePreview'), hint=el('architectureHint');
      const draft=el(channel==='assist'?'aiAssistPrompt':'taskMessageInput');
      const question=node ? `请分析 ${node.path}${node.symbol?' 中的 '+node.label:''} 的职责、上下游调用和修改影响，列出关键源码位置及待核实项。` : '';
      const query=question || draft.value.trim();
      const {architecture,architectureRoot}=architectureData(query);
      clearGraphInspector?.();
      clearGraphInspector=setupGraphInspector({architecture,architectureRoot},node);
      const body=el('architectureText');
      body.replaceChildren();
      const text=architecture || '暂时没有已索引的 Zan 文件，请等待工程索引完成或刷新项目图谱。';
      for (const part of text.split(/(【[^】\n]+】)/)) {
        if (part.startsWith('【')) {
          const heading=document.createElement('strong');
          heading.textContent=part;body.append(heading);
        } else body.append(part);
      }
      el('architectureSize').textContent=architecture ? `${architecture.length} / 4600 字符` : '';
      hint.textContent=node?'仅预填问题，确认发送后才会提交。':'本地预览，勾选后发送时按问题和最新索引重新生成。';
      const copy=el('architectureCopy'),use=el('architectureUse');
      copy.disabled=use.disabled=!architecture;
      copy.onclick=async()=>{
        try {await navigator.clipboard.writeText(architecture);hint.textContent='已复制架构摘要'}
        catch {global.getSelection().selectAllChildren(el('architectureText'));hint.textContent='已选中摘要，请按 Ctrl+C 复制'}
      };
      use.textContent=node?'带到 AI 助手':'勾选并返回';
      use.onclick=()=>{
        if (architectureRoot!==state.workspaceRoot) return dialog.close();
        el(channel+'Architecture').checked=true;
        el(channel+'GraphLookup').disabled=false;
        dialog.close();
        if (node) {
          el('projectMap').close();
          const prior=draft.value.trim();
          global.openAiWithPrompt(prior && !prior.includes(question)?prior+'\n'+question:prior || question);
        } else draft.focus();
      };
      dialog.showModal();
      el('architectureText').scrollTop=0;
    }

    function openProjectMap(point) {
      flushPendingIndexEdits();
      global.ZanProjectMap.open({
        root:state.workspaceRoot, indexing:()=>state.indexing, refresh:refreshWorkspaceSymbolIndex,
        symbol:point && global.ZanRelations.at(point)?.symbol,
        preview:node=>previewArchitecture('task',node),
        async library(site,current) {
          const file=global.ZanIntelliSense.sdkFile(site.path);
          if (!file || !current()) return;
          await ensureModelsForPaths([file.path]);
          if (current() && file===global.ZanIntelliSense.sdkFile(site.path)) showSdkFile(file,site.line,site.column);
        },
        async jump(site,source,current) {
          const ok=await openFile(site.path,site.line,site.column,false,tab=>current() && tab.content===source);
          if (ok) {
            global.switchMainMode?.('editor');
            if (site.name) referenceMark.set([{range:siteRange(site),options:{className:'reference-location'}}]);
          }
          return ok;
        }
      });
    }

    function collectImpact(point) {
      flushPendingIndexEdits();
      if (state.indexing) return global.showToast?.('正在索引，请稍后收集影响范围','warning');
      const data=global.ZanRelations.at(point || currentLocation());
      if (!data || (point && data.symbol!==point)) return global.showToast?.('请将光标移到当前工程的符号上，或刷新代码关系','warning');
      const symbol=data.symbol, label=relationLabel(symbol);
      // Avoid retaining copies of the entire call graph when only a bounded list is needed.
      function* locations() {
        yield {path:symbol.path,line:symbol.line,column:symbol.column,name:symbol.name,label:'定义 '+label};
        for (const site of data.typeSites || []) yield {...site,label:'使用 '+label};
        for (const {site} of data.memberRefs || data.incoming || []) {
          yield {...site,label:(accessLabel[site.access] || '调用')+' '+label};
        }
        for (const {site} of data.callbackRefs || []) yield {...site,label:'委托 '+label};
        for (const item of global.ZanRelations.impact(symbol)) {
          if (item.depth===1 && data.dependents) yield {...item.site,label:'使用 '+label};
          if (item.depth>1) yield {...item.site,label:`上游 ${item.depth} 层 · ${relationLabel(item.symbol)}`};
        }
      }
      getChanges().add(locations());
    }

    function collectReferences() {
      flushPendingIndexEdits();
      const q=referenceQuery;
      if (!q) return global.showToast?.('请先查找引用','warning');
      if (q.loading || q.stale || state.indexing) {
        if (q.stale && !q.loading) refreshReferences();
        return global.showToast?.('引用正在更新，请核对结果后重新加入','warning');
      }
      const {definition,visible,label}=referenceView.snapshot();
      const points=[];
      if (definition && !definition.sdk && !definition.builtin) points.push({...definition,label:'定义 '+label});
      for (const {path,line,column,access} of visible) points.push({path,line,column,name:q.word,label:(accessLabel[access] || '引用')+' '+label});
      if (points.length) getChanges().add(points);
      else global.showToast?.('当前没有可加入的工程位置','warning');
    }

    function showRelations(point = currentLocation(), impact = false) {
      impactMode = impact;
      impactLimit = 80;
      flushPendingIndexEdits();
      relationRoot = global.ZanRelations.at(point)?.symbol || point;
      if (global.ZanRelations.at(relationRoot)?.delegate) impactMode=false;
      relationTrail.length = 0;
      switchBottomTab('relations');
      el('editorRelations').scrollTop = 0;
    }

    function renderRelations() {
      const panel = el('editorRelations');
      if (!panel) return;
      let data = global.ZanRelations.at(relationRoot);
      if (relationRoot?.kind && data?.symbol !== relationRoot) {
        const matches = global.ZanRelations.list(relationRoot.path).filter(r =>
          r.symbol.kind === relationRoot.kind && relationLabel(r.symbol) === relationLabel(relationRoot));
        data = matches.length === 1 ? matches[0] : null;
      }
      if (data) relationRoot = data.symbol;
      const actions = [];
      function button(css, label, title, action) {
        const index = actions.push(action) - 1;
        return `<button class="${css}" title="${escapeHtml(title)}" data-rel="${index}">${escapeHtml(label)}</button>`;
      }
      const location = s => `${s.path}:${s.line}:${s.column}`;
      const jump = (s, text, css) => button(css, text, `跳转至 ${location(s)}`, () => openFile(s.path, s.line, s.column));
      let html = '<div class="rel-heading">';
      if (relationTrail.length && !impactMode) html += button('rel-back', '← 上一层', '返回上一层代码关系', () => {
        relationRoot = relationTrail.pop(); renderRelations();
      });
      if (data) html += jump(data.symbol, relationLabel(data.symbol), 'rel-root');
      html += `<span>${state.indexing ? '正在索引…' : '本地静态分析'}</span>`;
      if (data && !data.delegate) html += button('rel-impact', impactMode ? '返回关系' : '影响范围',
        impactMode ? '查看直接关系' : '查看直接和间接影响 (Alt+Shift+I)', () => {
          impactMode = !impactMode;
          impactLimit = 80;
          panel.scrollTop = 0;
          renderRelations();
        });
      if (data) html += button('rel-collect','加入清单','收集定义、直接使用及上游调用',()=>collectImpact(data.symbol));
      html += button('rel-map','项目图谱','在项目中查看调用结构和热点',()=>openProjectMap(data?.symbol));
      html += button('rel-current', '查看光标处', '在当前视图中分析光标处的符号', () => showRelations(currentLocation(), impactMode));
      html += '</div>';
      function group(id, title, rows) {
        if (!rows.length) return '';
        let content = `<section data-relation="${id}"><h4>${title} · ${rows.length}</h4>`;
        for (const { symbol, point = symbol, site, label, handler } of rows) {
          content += '<div class="rel-row">' + jump(point, label || relationLabel(symbol), 'rel-name');
          content += jump(site || point, (site ? (id === 'callbacks' ? '位置 ' : id === 'dependencies' || id === 'accesses' ? '使用处 ' : '调用处 ') : '') + location(site || point), 'rel-location');
          if (handler && handler!==data.symbol) content += jump(handler,'关联方法 '+relationLabel(handler),'rel-location');
          if (symbol !== data.symbol) content += button('rel-expand', '下一层 ›', '查看 ' + relationLabel(symbol) + ' 的代码关系', () => {
            relationTrail.push(data.symbol);
            if (relationTrail.length > 100) relationTrail.shift();
            relationRoot = symbol;
            panel.scrollTop = 0;
            renderRelations();
          });
          content += '</div>';
        }
        return content + '</section>';
      }
      if (data && impactMode) {
        const items = global.ZanRelations.impact(data.symbol);
        const direct = items.filter(r => r.depth === 1).length;
        const files = new Set(items.map(r => pathKey(r.symbol.path))).size;
        const method = data.symbol.kind === 'method';
        html += `<section class="rel-impact-list"><h4>可能受影响的${data.memberRefs ? '方法' : method ? '调用者' : '类型'} · ${files} 个文件 · 直接 ${direct} · 间接 ${items.length-direct}</h4>`;
        if (!items.length) html += '<div class="drawer-empty">当前索引中没有找到上游依赖</div>';
        for (const item of items.slice(0, impactLimit)) {
          const {symbol,site,depth} = item;
          html += `<div class="rel-row"><span class="impact-depth">${depth === 1 ? '直接' : depth+' 层'}</span>`;
          html += jump(symbol, relationLabel(symbol), 'rel-name');
          html += jump(site, (method ? '调用处 ' : '使用处 ') + location(site), 'rel-location');
          if (depth > 1) html += button('rel-expand', '查看路径', '展开一条最短路径', event => {
            const btn = event.target.closest('button');
            const row = btn.closest('.rel-row');
            const open = row.nextElementSibling?.classList.contains('impact-path');
            btn.textContent = open ? '查看路径' : '收起路径';
            btn.setAttribute('aria-expanded', String(!open));
            if (open) return row.nextElementSibling.remove();
            const chain = document.createElement('div');
            chain.className = 'impact-path';
            for (let step = item; step; step = step.via) {
              const point = step.site || step.symbol;
              const link = document.createElement('button');
              link.textContent = relationLabel(step.symbol);
              link.title = (step.site ? '跳转到使用处 ' : '跳转到声明 ') + location(point);
              link.onclick = () => openFile(point.path, point.line, point.column);
              if (chain.childNodes.length) chain.append(' → ');
              chain.append(link);
            }
            row.after(chain);
          });
          html += '</div>';
        }
        if (items.length > impactLimit) html += button('impact-more', `再显示 ${Math.min(80,items.length-impactLimit)} 项`,
          '显示更多结果', () => { impactLimit += 80; renderRelations(); });
        html += '<div class="impact-note">仅统计已解析的静态关系，按最短路径去重。接口调用记在接口声明上。</div></section>';
      } else if (data) {
        const callbacks = data.callbacks.map(c=>{
          if (c.api || c.lambda) {
            const symbol=c.handler===data.symbol ? c.method : c.handler;
            return {symbol,site:c.site,label:`${c.kind} · ${relationLabel(symbol)}`};
          }
          const symbol=data.delegate ? c.method : c.field;
          const context=c.handler===data.symbol && c.method!==data.symbol ? ' · '+relationLabel(c.method) : '';
          return {symbol,site:c.site,handler:c.handler,label:`${c.kind} · ${relationLabel(symbol)}${context}`};
        });
        const memberRows=(data.memberRefs || []).map(({site,caller})=>({symbol:caller,point:site,
          label:`${accessLabel[site.access]} · ${relationLabel(caller)}`}));
        const accesses=(data.accesses || []).map(({site,callee})=>({symbol:callee,site,
          label:`${accessLabel[site.access]} · ${relationLabel(callee)}`}));
        const groups = group('memberRefs','哪些方法访问了它',memberRows) + group('callbacks','事件与委托（含回调实参，字段按声明汇总）',callbacks) +
          group('implementations', '实现与派生类型', data.implementations.map(symbol => ({ symbol }))) +
          group('bases', '基类与接口声明', data.bases.map(symbol => ({ symbol }))) +
          group('dependents', '哪些类型依赖它', (data.dependents || []).map(e => ({ symbol:e.caller, point:e.site }))) +
          group('dependencies', '它依赖的类型', (data.dependencies || []).map(e => ({ symbol:e.callee, site:e.site }))) +
          group('incoming', '谁调用了它', data.incoming.map(e => ({ symbol: e.caller, point: e.site }))) +
          group('outgoing', '它调用了谁', data.outgoing.map(e => ({ symbol: e.callee, site: e.site }))) +
          group('accesses','它访问的字段和属性',accesses);
        html += groups || '<div class="drawer-empty">工作区内暂未解析出该符号的调用或继承关系</div>';
      } else {
        html += '<div class="drawer-empty">请将光标放在类型、方法、字段、属性、事件或可解析的调用处，按 Alt+Shift+H 查看关系</div>';
      }
      panel.innerHTML = html;
      panel.onclick = event => {
        const btn = event.target.closest('[data-rel]');
        if (btn) actions[Number(btn.dataset.rel)](event);
      };
    }

    function relationAtPosition(model, position) {
      const tab = findTabByModel(model);
      if (!tab || outsideProject(tab.path)) return null;
      flushPendingIndexEdits();
      const data=global.ZanRelations.at({ path: tab.path, line: position.lineNumber, column: position.column });
      return data && (sameTarget(tab.path,data.symbol.path) || localNavigation(tab.path,data.symbol.path)) ? data : null;
    }

    function registerRelations(monaco) {
      const relations = global.ZanRelations;
      relations.onChange(relationChanged);
      const range = s => new monaco.Range(s.line, s.column, s.line, s.column + s.name.length);
      monaco.editor.registerCommand('zan.showRelations', (_accessor, point) => showRelations(point));
      monaco.editor.registerCommand('zan.showReferences', (_accessor, symbol) => {
        if (pathKey(state.activePath)!==pathKey(symbol.path)) return;
        flushPendingIndexEdits();
        const matches = relations.list(symbol.path).filter(entry => entry.symbol.kind===symbol.kind &&
          relationLabel(entry.symbol)===relationLabel(symbol));
        const current = matches.length===1 ? matches[0].symbol : matches.find(entry=>entry.symbol===symbol)?.symbol;
        if (current) {
          triggerReferences({lineNumber:current.line,column:current.column});
        } else global.showToast?.('声明已变化，请在更新后的引用计数上重试');
      });
      monaco.languages.registerCodeLensProvider('zan', {
        onDidChange(listener) {
          lensListeners.add(listener);
          return { dispose: () => lensListeners.delete(listener) };
        },
        provideCodeLenses(model) {
          const tab = findTabByModel(model);
          const lenses = [];
          const entries = tab && !state.indexing && !outsideProject(tab.path) ? relations.list(tab.path) : [];
          const lines = new Set(), shared = new Set();
          for (const {symbol} of entries) {
            if (lines.has(symbol.line)) shared.add(symbol.line);
            lines.add(symbol.line);
          }
          for (const {symbol, incoming, implementations, bases, dependents, typeSites, memberRefs, callbackRefs, callbacks, ambiguous} of entries) {
            if (model.getLineCount() < symbol.line || model.getValueInRange(range(symbol)) !== symbol.name) continue;
            const count = typeSites?.length ?? memberRefs?.length ?? (incoming.length + callbackRefs.length);
            const prefix = shared.has(symbol.line) ? `${symbol.name}${symbol.signature || ''} · ` : '';
            const pending=ambiguous?.length || 0;
            const title=pending ? `${count ? count+' 处引用 · ' : ''}${pending} 处重载待核对` : `${count} 处引用`;
            lenses.push({range:range(symbol),command:{
              id:'zan.showReferences',title:prefix+title,arguments:[symbol],
              tooltip:`${relationLabel(symbol)} · 本地静态引用，不含声明。${pending?'重载未确定的位置不计入引用。':''}点击查看引用位置 (Shift+F12)`
            }});
            const counts = [];
            if (memberRefs?.length) {
              const reads=memberRefs.filter(e=>e.site.access!=='write').length;
              const writes=memberRefs.filter(e=>e.site.access!=='read').length;
              counts.push(`${reads} 读 · ${writes} 写`);
            }
            if (callbacks.length) counts.push(`事件与委托 ${callbacks.length} 处`);
            if (dependents?.length) counts.push(`${dependents.length} 个类型依赖`);
            if (incoming.length) counts.push('调用层次');
            if (implementations.length) counts.push(`${implementations.length} 个实现`);
            if (bases.length) counts.push(symbol.owner ? `重写或实现 ${bases.length} 项` : `${bases.length} 个基类或接口`);
            if (counts.length) lenses.push({ range: range(symbol), command: {
              id: 'zan.showRelations', title: counts.join(' · '), tooltip: memberRefs ? '点击查看字段或属性的读写位置与所属方法' : '本地已解析的静态关系，点击查看调用层次与实现',
              arguments: [{ path: symbol.path, line: symbol.line, column: symbol.column }]
            } });
          }
          return { lenses, dispose() {} };
        }
      });
      monaco.languages.registerImplementationProvider('zan', {
        async provideImplementation(model, position, token) {
          const tab = findTabByModel(model);
          if (!tab) return [];
          const data = relationAtPosition(model, position);
          if (!data?.implementations.length) return [];
          const matches = data.implementations;
          const missing=await ensureModelsForPaths(matches.map(s => s.path), token);
          if (token.isCancellationRequested || !state.tabs.includes(tab) || outsideProject(tab.path)) return [];
          return matches.filter(s=>!missing.has(pathKey(s.path)) && !outsideProject(s.path))
            .map(s => ({ uri: modelUriForTab(s), range: range(s) }));
        }
      });
    }

    function getReferenceQuery() { return referenceQuery; }
    function setReferenceQuery(q) { referenceQuery = q; }
    function getReferenceView() { return referenceView; }
    function setReferenceView(v) { referenceView = v; }
    function getReferenceMark() { return referenceMark; }
    function setReferenceMark(v) { referenceMark = v; }
    function getRelationRoot() { return relationRoot; }
    function setRelationRoot(v) { relationRoot = v; }
    function bumpSearchRequest() { return ++searchRequest; }
    function resetGraphInspector() { clearGraphInspector?.(); clearGraphInspector = null; }
    return { triggerDefinition, renderSearchHits, siteRange, collectReferences, clearReferences, triggerReferences, refreshReferences, jumpToReference, openProjectSearch, runProjectSearch, appendRunOutput, rememberRemovedSource, removedSourcePaths, flushPendingIndexEdits, relationChanged, relationTrail, relationLabel, matchesSymbolSource, relationAtPosition, libraryAtPosition, ambiguityAtPosition, collectImpact, showRelations, renderRelations, architectureAttachment, previewArchitecture, openProjectMap, referenceHits, peekSymbol, registerRelations, getReferenceQuery, setReferenceQuery, getReferenceView, setReferenceView, getReferenceMark, setReferenceMark, getRelationRoot, setRelationRoot, bumpSearchRequest, resetGraphInspector };
  }

  global.ZanEditorRelations = { init };
})(window);
