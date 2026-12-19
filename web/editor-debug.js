/**
 * editor-debug.js
 * 底部抽屉、DAP 调试面板、监视表达式、断点建议与运行控制模块（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, el, escapeHtml, rpcInvoke, pathKey, outsideProject, openFile, hasPendingEdits, prepareBuild, persistWorkspaceState, presentationChanged, editedDuringDebug, deferredBreakpoints, breakpointInfo, breakpointSpecs, getModelTextForPath, updateBreakpoints, updateEditorDecorations, renderBreakpoints, renderProblemsPanel, renderSymbolsPanel, renderRelations, refreshReferences, renderPublishStudioStatus, startExecPoll, getChanges, getReferenceQuery, getCompileEdits, clearCompileEdits, getWorkspaceRevision } = ctx;

    function switchBottomTab(tabName) {
      state.bottomTab = tabName;
      el('editorDrawerBody').classList.toggle('show-debug',tabName==='debug');
      if (tabName === 'problems') renderProblemsPanel();
      if (state.bottomCollapsed) {
        state.bottomCollapsed = false;
        const body = el("editorDrawerBody");
        if (body) body.style.display = "flex";
        const btn = el("btnToggleEditorDrawer");
        if (btn) btn.textContent = "▾ 收起";
      }
      document.querySelectorAll(".editor-drawer-tab").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.dtab === tabName);
      });
      const pProb = el("editorProblemsList");
      const pSym = el("editorSymbolsPanel");
      const pRel = el("editorRelations");
      if (pRel) pRel.style.display = tabName === "relations" ? "block" : "none";
      if (tabName === "relations") renderRelations();
      const checklist = tabName==='changes';
      el('editorDrawerBody').classList.toggle('show-changes',checklist);
      el('changePanel').style.display=checklist?'flex':'none';
      if (checklist) getChanges().render();
      const references = tabName === 'references';
      el('editorDrawerBody').classList.toggle('show-references',references);
      el('editorReferencePanel').style.display = references ? 'flex' : 'none';
      if (references && getReferenceQuery()?.stale) refreshReferences();
      const pSearch = el("editorSearchPanel");
      el('editorBreakpointPanel').style.display = tabName==='breakpoints' ? 'block' : 'none';
      if (tabName==='breakpoints') renderBreakpoints();
      const pDbg = el("editorDebugPanel");
      const pOut = el("editorRunOutput");
      if (pProb) pProb.style.display = tabName === "problems" ? "block" : "none";
      if (pSym) pSym.style.display = tabName === "symbols" ? "flex" : "none";
      el('editorDrawerBody').classList.toggle('show-symbols',tabName === 'symbols');
      if (tabName === 'symbols') renderSymbolsPanel();
      if (pSearch) pSearch.style.display = tabName === "search" ? "flex" : "none";
      if (pDbg) pDbg.style.display = tabName === "debug" ? "grid" : "none";
      if (pOut) pOut.style.display = tabName === "output" ? "block" : "none";
    }

    let debugContext = '', watchEpoch = 0, evalEpoch = 0;
    function acceptDebugStatus(st) {
      if (!st || typeof st.running!=='boolean' || (st.revision ?? 0)<(state.dapStatus.revision ?? 0)) return false;
      if (st.workspaceRoot && state.workspaceRoot && pathKey(st.workspaceRoot)!==pathKey(state.workspaceRoot)) return false;
      const before = state.dapStatus;
      if (st.revision!=null && st.revision===before.revision && st.running===before.running && st.paused===before.paused) return true;
      if (st.buildId && st.buildId !== before.buildId) {
        resetDebugInspection();
        editedDuringDebug.clear();
        for (const key of getCompileEdits() || []) editedDuringDebug.add(key);
        for (const tab of state.tabs) if (tab.dirty && /\.zan$/i.test(tab.path)) editedDuringDebug.add(pathKey(tab.path));
        deferredBreakpoints.clear();
        state.debugLine=0;
        state.debugPath='';
      }
      if (!st.compiling) clearCompileEdits();
      state.dapStatus = st;
      renderDebugPanel();
      return true;
    }

    // Automatic re-evaluation is limited to identifiers, fields, subscripts and simple operators.
    function validWatch(expr) { return global.ZanDebug.validWatch(expr); }

    function addWatch(expr) {
      if (!validWatch(expr)) { global.showToast?.('监视支持变量、字段、下标与简单运算，请避免调用和赋值'); return; }
      if (!state.watches.includes(expr)) state.watches.push(expr);
      persistWorkspaceState();
      switchBottomTab('debug');
      renderWatches();
    }

    let debugInspector=null, debugMetadata=null, previousValues=new Map(), currentValues=new Map();
    const expandedVariables=new Set();
    let inspectionFrame='';
    function resetDebugInspection() {
      debugMetadata=null;
      debugInspector=null;
      presentationChanged();
      inspectionFrame=debugContext='';
      expandedVariables.clear();
      currentValues.clear(); previousValues.clear();
      ++watchEpoch; ++evalEpoch;
    }

    function startIntEdit(row,node,inspector) {
      if (debugInspector!==inspector || row.querySelector('input')) return;
      const value=row.querySelector('.debug-var-val');
      const input=document.createElement('input');
      input.className='debug-edit-int font-mono';
      input.setAttribute('aria-label','修改 '+node.name);
      input.value=node.value;
      input.maxLength=12;
      const cancel=()=>{input.onblur=null;input.replaceWith(value)};
      input.onblur=()=>{if (!input.disabled) cancel()};
      input.onkeydown=async e=>{
        e.stopPropagation();
        if (e.key==='Escape') {cancel();return}
        if (e.key!=='Enter' || input.disabled) return;
        e.preventDefault();
        const text=input.value.trim(), n=Number(text);
        if (!/^-?\d+$/.test(text) || !Number.isInteger(n) || n< -2147483648 || n>2147483647) {
          input.select();global.showToast?.('请输入 -2147483648 到 2147483647 之间的整数');return;
        }
        if (String(n)===node.value) {cancel();return}
        input.disabled=true;
        const res=await rpcInvoke('wb_dap_set_int',{...inspector.context,name:node.name,value:String(n),previous:node.value});
        if (debugInspector!==inspector) return;
        if (!acceptDebugStatus(res)) {cancel();global.showToast?.(res?.error || '调试器未确认修改')}
      };
      value.replaceWith(input);input.focus();input.select();
    }

    function variableRow(node,box,inspector,rootWatch='',depth=0,branch='') {
      const row=document.createElement('div');
      row.className='debug-var-item font-mono'+(rootWatch?' debug-watch':'');
      const name=rootWatch || node.name;
      row.dataset.name=name;
      row.style.paddingLeft=(4+depth*14)+'px';
      const id=JSON.stringify([box.id,branch,name]);
      const label=document.createElement('span'),value=document.createElement('span');
      label.className='debug-var-name';label.textContent=name;
      value.className='debug-var-val';value.textContent=node.value ?? '';
      row.title=node.error || [node.path || name,node.type,node.value,node.address].filter(Boolean).join(' · ');
      if (node.error) value.classList.add('unavailable');
      else if (inspector) {
        const raw=node.address || node.value;
        if (previousValues.has(id) && previousValues.get(id)!==raw) {
          value.classList.add('changed');
          value.title=`上次为 ${previousValues.get(id)}，当前为 ${raw}`;
        }
        currentValues.set(id,raw);
      }
      const button=(text,title,fn)=>{
        const btn=document.createElement('button');
        btn.textContent=text;btn.title=title;btn.setAttribute('aria-label',title);btn.onclick=fn;
        row.append(btn);return btn;
      };
      const wrapper=document.createElement('div');
      wrapper.append(row);
      if (node.expandable && inspector && depth<12) {
        const children=document.createElement('div');
        wrapper.append(children);
        let generation=0;
        const load=async (start=0)=>{
          const seq=++generation;
          const message=document.createElement('div');
          message.className='debug-tree-message';message.textContent='正在读取…';children.append(message);
          const result=await inspector.expand(node,start);
          if (debugInspector!==inspector || !wrapper.isConnected || seq!==generation) return;
          if (!result.ok || !result.items.length) {
            message.textContent=result.error || (node.element?'空数组':'没有可用的子变量');return;
          }
          message.remove();
          if (node.element) value.textContent=`${node.element}[${result.count}]`;
          for (const item of result.items) children.append(variableRow(item,box,inspector,'',depth+1,branch+'/'+name));
          const next=start+result.items.length;
          if (next<result.count) {
            const more=document.createElement('button');more.className='debug-tree-more';
            more.textContent=`继续加载　${next} / ${result.count}`;
            more.onclick=()=>{more.remove();load(next)};
            children.append(more);
          }
        };
        const toggle=button('▸','展开 '+name,()=>{
          if (debugInspector!==inspector) return;
          const open=toggle.getAttribute('aria-expanded')!=='true';
          toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'▾':'▸';
          toggle.title=(open?'折叠 ':'展开 ')+name;toggle.setAttribute('aria-label',toggle.title);
          if (open) {expandedVariables.add(id);load()}
          else {++generation;expandedVariables.delete(id);children.replaceChildren()}
        });
        toggle.className='debug-tree-toggle';toggle.setAttribute('aria-expanded','false');
        label.ondblclick=()=>toggle.click();
        if (expandedVariables.has(id)) queueMicrotask(()=>{if (wrapper.isConnected) toggle.click()});
      } else label.classList.add('leaf');
      row.append(label,value);
      if (node.type) {
        const type=document.createElement('span');type.textContent=node.type;type.className='debug-var-type';row.append(type);
      }
      if (rootWatch) {
        button('×','移除监视',()=>{
          state.watches=state.watches.filter(e=>e!==rootWatch);
          persistWorkspaceState();renderWatches();
        });
      } else if (node.path && !node.error && validWatch(node.path)) {
        button('＋','添加到监视',()=>addWatch(node.path)).dataset.watch=node.path;
      }
      if (node.editable && !rootWatch) {
        value.tabIndex=0;value.classList.add('editable');
        value.title=[value.title,'双击或按 F2 修改，回车确认，Esc 取消'].filter(Boolean).join(' · ');
        value.ondblclick=()=>startIntEdit(row,node,inspector);
        value.onkeydown=e=>{if (e.key==='F2' || e.key==='Enter') {e.preventDefault();startIntEdit(row,node,inspector)}};
      }
      return wrapper;
    }

    async function renderWatches() {
      const box=el('debugWatchList'), epoch=++watchEpoch, inspector=debugInspector;
      if (!box) return;
      const rows=state.watches.map(expr=>variableRow({value:debugContext?'读取中…':'等待暂停'},box,null,expr));
      box.replaceChildren(...rows);
      if (!inspector) return;
      for (const [i,expr] of state.watches.entries()) {
        const r=await inspector.evaluate(expr);
        if (epoch!==watchEpoch || debugInspector!==inspector) return;
        rows[i].replaceWith(variableRow(r.ok?r:{value:'无法求值',error:r.error || '当前栈帧不可用'},box,inspector,expr));
      }
    }

    async function refreshDebugVariables(st,frame,context) {
      const box=el('debugLocalsList');
      const version=++evalEpoch;
      debugInspector=null;
      presentationChanged();
      el('debugEvalResult').textContent='';
      el('btnDebugEval').disabled=true;
      renderWatches();
      box.innerHTML='<div class="drawer-empty">'+(frame?'正在读取…':'暂无局部变量')+'</div>';
      if (!frame) return;
      const sameFrame=JSON.stringify([st.threadId,st.frames.slice(st.frames.indexOf(frame)).map(f=>[f.name,f.path])]);
      previousValues=inspectionFrame===sameFrame ? currentValues : new Map();
      inspectionFrame=sameFrame;currentValues=new Map();
      const api=await (debugMetadata ||= rpcInvoke('wb_dap_types',{}));
      if (context!==debugContext || version!==evalEpoch) return;
      if (frame.path && /\.zan$/i.test(frame.path) && !/^(?:[A-Za-z]:|\/)/.test(frame.path) && !outsideProject(frame.path) && !editedDuringDebug.size) {
        const indexed=global.ZanRelations.sourceOf(frame.path);
        let source=getModelTextForPath(frame.path) || indexed;
        if (source==null) {
          const rd=await rpcInvoke('wb_read_file',{path:frame.path});
          if (context!==debugContext || version!==evalEpoch) return;
          if (rd?.ok) source=getModelTextForPath(frame.path) || rd.content;
        }
        if (source && source!==indexed && !outsideProject(frame.path)) global.ZanIntelliSense.indexWorkspaceFile(frame.path,source);
      }
      let inspector;
      inspector=global.ZanDebug.create(st,api,rpcInvoke,()=>debugInspector===inspector,editedDuringDebug);
      debugInspector=inspector;
      updatePauseAction();
      presentationChanged();
      el('btnDebugEval').disabled=false;
      if (!inspector.locals.length) box.firstChild.textContent=st.localsError || '暂无局部变量';
      else box.replaceChildren(...inspector.locals.map(node=>variableRow(node,box,inspector)));
      renderWatches();
    }

    function debugFrameLabel(frame) {
      const name = frame.name || '未知函数';
      if (!/^zan_fn_\d+_/.test(name) || !frame.path || editedDuringDebug.has(pathKey(frame.path))) return name;
      const file = global.ZanRelations.outline(frame.path);
      const matches = file?.types.flatMap(({type})=>type.methods.filter(m=>
        name.endsWith('_'+type.name+'_'+m.name) && m.line<=frame.line && frame.line<=type.close?.line));
      return matches?.length===1 ? matches[0].owner+'.'+matches[0].name : name;
    }

    let pauseReview = null, previewVersion = 0;
    function pauseCurrent(snapshot) {
      const st=state.dapStatus;
      return !!snapshot && st.running && st.paused && !st.compiling && !editedDuringDebug.size &&
        ['workspaceRoot','buildId','stopId','frameId','frameVersion'].every(k=>st[k]===snapshot[k]);
    }
    const suggestionUpdates=new WeakMap();
    function refreshBreakpointSuggestions() {
      document.querySelectorAll('.pause-suggestion').forEach(card=>suggestionUpdates.get(card)?.());
    }
    function breakpointSuggestion(origin,answer) {
      if (!origin || !pauseCurrent(origin)) return null;
      const path=origin.path, key=pathKey(path);
      const frame=state.dapStatus.frames?.find(f=>f.id===origin.frameId);
      if (!frame || frame.path!==path || frame.line!==origin.line) return null;
      const source=getModelTextForPath(path) || global.ZanRelations.sourceOf(path);
      const candidate=global.ZanDebug.suggestedBreakpoint(answer,origin,source);
      if (!candidate) return null;
      const {line,column,code}=candidate;
      const card=document.createElement('div'), jump=document.createElement('button'),
        snippet=document.createElement('code'), apply=document.createElement('button'), status=document.createElement('span');
      card.className='pause-suggestion';
      jump.className='btn btn-xs btn-ghost pause-jump';
      jump.textContent=`${path}:${line}`;
      jump.title='在编辑器中查看建议行';
      snippet.textContent=code;
      apply.className='btn btn-xs btn-outline pause-apply';
      apply.textContent='添加普通断点';
      status.setAttribute('role','status');
      card.append(jump,snippet,apply,status);
      let busy=false, failure='';
      const current=()=>pauseCurrent(origin) && card.isConnected;
      const alreadySet=()=>state.breakpointsByPath[key]?.has(line);
      function refresh() {
        const valid=current(), exists=alreadySet();
        jump.disabled=!valid || busy;
        apply.disabled=!valid || busy || exists || !!failure;
        status.textContent=!valid?'现场已变化，建议已过期':busy?'正在核对…':failure || (exists ?
          `已有断点 · ${breakpointInfo(path,line).text || '保留原设置'}`:'仅在点击后添加，不会继续执行');
      }
      async function choose(add) {
        if (busy || !current() || (add && alreadySet())) return refresh();
        busy=true; refresh();
        try {
          const rd=await rpcInvoke('wb_read_file',{path});
          if (!current()) return;
          const disk=rd?.ok && rd.content?.replace(/\r\n/g,'\n');
          if (!disk || disk!==source.replace(/\r\n/g,'\n') || (getModelTextForPath(path) || global.ZanRelations.sourceOf(path))!==source) {
            failure='源码已变化或无法读取，请重新调试';return;
          }
          if (!add) return await openFile(path,line,column,false,current);
          if (alreadySet()) return;
          const before=state.breakpointsByPath[key];
          const result=await rpcInvoke('wb_dap_breakpoints',{path,line,pauseRef:origin,lines:breakpointSpecs(path,before || [])});
          if (result?.ok && state.dapStatus.workspaceRoot===origin.workspaceRoot && state.dapStatus.buildId===origin.buildId &&
              state.breakpointsByPath[key]===before && !editedDuringDebug.has(key)) {
            updateBreakpoints(path,new Set(before).add(line),true);
          } else failure=result?.error || '未能同步，请核对断点列表';
          acceptDebugStatus(await rpcInvoke('wb_dap_status',{}));
        } finally { busy=false;refresh(); }
      }
      jump.onclick=()=>choose(false);
      apply.onclick=()=>choose(true);
      suggestionUpdates.set(card,refresh);
      queueMicrotask(refresh);
      return card;
    }
    function updatePauseAction() {
      const button=el('btnDbgAnalyze'), st=state.dapStatus;
      button.disabled=!debugInspector || !pauseCurrent(st);
      button.title=editedDuringDebug.size?'源码已改动，请重新调试后再分析':'先在本地选择要交给 Agent 的信息';
      if (pauseReview && !pauseCurrent(pauseReview)) {
        el('pauseAttach').disabled=true;
        el('pauseText').textContent='暂停现场已变化，请关闭后重新选择。';
      }
      refreshBreakpointSuggestions();
      global.refreshPauseAttachment?.();
    }
    function previewPause() {
      const st=state.dapStatus;
      if (!debugInspector || !pauseCurrent(st)) return;
      const dialog=el('pausePreview'), choices=el('pauseLocals'), source=el('pauseSource'), attach=el('pauseAttach'), text=el('pauseText');
      const base={workspaceRoot:st.workspaceRoot,buildId:st.buildId,stopId:st.stopId,frameId:st.frameId,frameVersion:st.frameVersion};
      const available=debugInspector.locals.filter(v=>v.editable);
      source.checked=false;
      choices.replaceChildren(...available.map(({name,value})=>{
        const label=document.createElement('label'), input=document.createElement('input');
        input.type='checkbox';input.autocomplete='off';label.append(input,`${name} = ${value}`);return label;
      }));
      if (!available.length) choices.textContent='当前帧没有可确认作用域的局部整数。';
      async function update() {
        const version=++previewVersion;
        attach.disabled=true;
        if (!pauseCurrent(base)) return;
        const boxes=[...choices.querySelectorAll('input')];
        const locals=available.filter((v,i)=>boxes[i].checked).map(({name,value})=>({name,value}));
        boxes.forEach(box=>box.disabled=!box.checked && locals.length>=12);
        const request={...base,locals,includeSource:source.checked};
        pauseReview=request;
        text.textContent='正在读取本地快照…';
        const result=await rpcInvoke('wb_dap_preview',request);
        if (version!==previewVersion || !pauseCurrent(request) || !dialog.open) return;
        text.textContent=result?.text || '无法确认当前帧或源码，请取消附带源码或选择项目内的栈帧。';
        if (!result?.text) return;
        request.preview=result.text;
        attach.disabled=false;
      }
      dialog.onchange=update;
      dialog.onclose=()=>{
        previewVersion++;pauseReview=null;choices.replaceChildren();text.textContent='';
        dialog.onchange=null;attach.onclick=null;
      };
      attach.onclick=()=>{
        if (!pauseReview?.preview || !pauseCurrent(pauseReview)) return;
        const snapshot=pauseReview;
        dialog.close();global.stagePauseAttachment(snapshot);
      };
      el('pauseClose').onclick=()=>dialog.close();
      dialog.showModal();update();
    }

    function renderDebugPanel() {
      const bar = el("editorDebugBar");
      const statusText = el("debugStatusText");
      const framesBox = el("debugFramesList");
      const st = state.dapStatus || {};
      const active = !!(st.compiling || st.running || st.finishing);
      const frame = st.paused && st.frames?.find(f=>f.id===st.frameId);
      const context = frame ? `${st.stopId}/${frame.id}/${st.frameVersion}` : '';
      if (context!==debugContext) {
        debugContext = context;
        refreshDebugVariables(st,frame,context);
      }
      for (const id of ['btnDbgContinue','btnDbgStepIn','btnDbgStepOut','btnDbgNext','btnDbgRestart']) el(id).disabled=!st.paused || st.compiling;
      updatePauseAction();
      el('btnDbgContinue').title=editedDuringDebug.size?'继续执行修改前的版本 (F5)':'继续执行 (F5)';
      el('btnDbgStop').disabled=!!st.finishing;
      el('btnDbgPause').disabled=!st.running || st.paused;
      if (state.bottomTab==='breakpoints' && !el('editorBreakpointPanel').querySelector('form')) renderBreakpoints();
      updateEditorDecorations();

      if (bar) bar.style.display = active || st.lastError ? "flex" : "none";
      el("btnDebugProject").disabled=active || !!state.solutionBusy;
      if (statusText) {
        if (st.finishing) statusText.textContent = "正在释放调试文件…";
        else if (st.rebuilding) statusText.textContent = "正在编译，成功后从入口重新运行…";
        else if (st.compiling) statusText.textContent = "正在编译调试目标 (-g)...";
        else if (st.paused && st.lastError) statusText.textContent = st.lastError;
        else if (st.paused) statusText.textContent = `已暂停 (${st.stopReason || "stopped"})` +
          (frame && st.frames[0]!==frame ? ' · 正在查看调用者' : '') + (editedDuringDebug.size ? ' · 当前仍为旧版本' : '');
        else if (st.running) statusText.textContent = "调试运行中...";
        else statusText.textContent = st.lastError ? `错误：${st.lastError}` : "调试未启动";
      }

      const frames = st.paused && Array.isArray(st.frames) ? st.frames : [];

      if (!frame) {
        if (state.debugLine !== 0) {
          state.debugLine = 0;
          state.debugPath = "";
          updateEditorDecorations();
        }
      } else if (frames.length > 0) {
        const top = frame;
        const fPath = top.path || top.fullPath || "";
        const fLine = top.line || 0;
        if (fPath && !editedDuringDebug.has(pathKey(fPath)) && !/^(?:[A-Za-z]:|\/)/.test(fPath) && (pathKey(state.debugPath) !== pathKey(fPath) || state.debugLine !== fLine)) {
          state.debugPath = fPath;
          state.debugLine = fLine;
          openFile(fPath, fLine, top.column || 1);
        } else {
          updateEditorDecorations();
        }
      }

      if (framesBox) {
        if (frames.length === 0) {
          framesBox.innerHTML = '<div class="drawer-empty">未命中断点</div>';
        } else {
          framesBox.innerHTML = frames.map((f, idx) => `
            <button class="debug-frame-item${f.id === st.frameId ? " active" : ""}" title="${escapeHtml(f.name)}" data-id="${f.id}" data-path="${escapeHtml(f.path || f.fullPath || "")}" data-line="${f.line || 1}" data-col="${f.column || 1}">
              <span class="font-mono">${idx===0?'▶ ':'　'}${escapeHtml(debugFrameLabel(f))}</span>
              <span class="problem-loc font-mono">${escapeHtml((f.path || "").split("/").pop())}:${f.line || 1}</span>
            </button>
          `).join("");
        }
      }

    }

    let startingExecution = false;
    const runBusy = () => !!(state.runStatus.building || state.runStatus.running || state.runStatus.publishing || state.runStatus.stopping);
    function acceptRunStatus(next) {
      if (!next || next.error || (next.root && pathKey(next.root)!==pathKey(state.workspaceRoot))) return false;
      if (next.revision != null && next.revision < state.runStatus.revision) return false;
      state.runStatus = next;
      renderRunControls();
      return true;
    }

    async function stopExecution() {
      const rs = state.runStatus;
      if (!runBusy() || rs.stopping) return;
      const root = state.workspaceRoot;
      const next = await rpcInvoke("wb_run_stop", {session:rs.session, expectedRoot:root});
      if (root!==state.workspaceRoot) return;
      if (!acceptRunStatus(next)) {
        if (next?.error) global.showToast?.(next.error,'warning');
        acceptRunStatus(await rpcInvoke("wb_run_status", {}));
      }
      startExecPoll();
    }

    async function startExecution(mode, entry) {
      if (startingExecution || runBusy() || state.solutionBusy) return {ok:false,error:"当前任务尚未结束"};
      const revision = getWorkspaceRevision(), root = state.workspaceRoot;
      startingExecution = true;
      renderRunControls();
      try {
        if (!await prepareBuild() || revision!==getWorkspaceRevision() || root!==state.workspaceRoot || hasPendingEdits()) {
          return {ok:false,error:"工程已切换或有未保存的修改"};
        }
        switchBottomTab("output");
        const box = el("editorRunOutput");
        if (box) box.innerHTML = "";
        const res = await rpcInvoke(mode==="check" ? "wb_build_check_start" : "wb_run_start", {entry,expectedRoot:root});
        if (revision!==getWorkspaceRevision()) return {ok:false,error:"工程已切换"};
        if (!res || res.error) {
          global.showToast?.(res?.error || "未能启动任务","warning");
          acceptRunStatus(await rpcInvoke("wb_run_status", {}));
        } else {
          if (mode==="check") global.ZanLocalAgent?.capture({op:'check'});
          acceptRunStatus(res);
        }
        startExecPoll();
        return res;
      } finally {
        startingExecution = false;
        renderRunControls();
      }
    }

    function renderRunControls(updateStudio=true) {
      const btnRun = el("btnRunProject");
      const btnPub = el("btnPublishProject");
      const btnChk = el("btnBuildCheck");
      const rs = state.runStatus || {};
      if (btnRun) {
        const busy = state.solutionBusy || runBusy();
        btnRun.disabled = startingExecution || !!rs.stopping;
        btnRun.title = state.solutionBusy ? '全部停止 (Shift+F5)' : busy ? '停止当前任务 (Shift+F5)' : '构建并运行当前 Zan 工程';
        btnRun.firstElementChild.dataset.wbIcon = busy ? "debug-stop" : "play";
        btnRun.lastChild.nodeValue = rs.stopping ? " 正在停止…" : busy ? " 停止" : startingExecution ? " 准备中…" : " 运行";
        btnRun.classList.toggle("btn-danger", busy);
        btnRun.classList.toggle("btn-primary", !busy);
      }
      if (btnPub) {
        btnPub.disabled = !!state.solutionBusy || startingExecution || (runBusy() && !rs.publishing);
        const pubBusy = !!rs.publishing;
        btnPub.firstElementChild.dataset.wbIcon = pubBusy ? "loading" : "package";
        btnPub.lastChild.nodeValue = pubBusy ? " 发布中..." : " 发布";
      }
      if (btnChk) {
        const chkBusy = !!rs.checking || (!!rs.building && rs.mode === "check");
        btnChk.firstElementChild.dataset.wbIcon = chkBusy ? "loading" : "tools";
        btnChk.lastChild.nodeValue = chkBusy ? " 检查中..." : " 检查";
        btnChk.disabled = startingExecution || runBusy() || !!state.solutionBusy;
      }
      if (updateStudio) renderPublishStudioStatus();
    }

    function clearDebugContext() { debugContext = ""; }
    function getDebugInspector() { return debugInspector; }
    function nextEvalEpoch() { return ++evalEpoch; }
    function getEvalEpoch() { return evalEpoch; }
    function getStartingExecution() { return startingExecution; }
    function setStartingExecution(v) { startingExecution = v; }
    return { switchBottomTab, resetDebugInspection, acceptDebugStatus, acceptRunStatus, validWatch, renderWatches, addWatch, pauseCurrent, breakpointSuggestion, refreshBreakpointSuggestions, previewPause, renderDebugPanel, runBusy, startExecution, stopExecution, renderRunControls, clearDebugContext, getDebugInspector, nextEvalEpoch, getEvalEpoch, getStartingExecution, setStartingExecution };
  }

  global.ZanEditorDebug = { init };
})(window);
