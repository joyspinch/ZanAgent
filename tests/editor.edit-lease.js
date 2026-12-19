// Loaded only in the two temporary WebView2 profiles. Commands are one-shot.
(async () => {
  'use strict';
  const {root,role,port,nonce,protocol,input} = document.currentScript.dataset;
  const key = path => path.replaceAll('\\','/').toLowerCase();
  const expected = key(decodeURIComponent(root));
  if (!window.chrome?.webview?.postMessage || location.hostname !== '127.0.0.1' ||
      !/\/zan-project-check-[a-f0-9]{32}\/project$/.test(expected) ||
      !/^[AB]$/.test(role) || !/^\d+$/.test(port) || !/^[a-f0-9]{32}$/.test(nonce)) return;
  const address = `http://127.0.0.1:${port}/${nonce}/${role}`;
  async function send(data) {
    const response = await fetch(address,{method:'POST',body:JSON.stringify(data),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error();
    return response.text();
  }
  let stage = 'bridge';
  const check = value => { if (!value) throw Error(); };
  const file = 'src/Invoice.zan', receipts=[];
  let latestSeq=0, editStart=0, undo;
  let holdFirst=false, releaseFirst, refocus=0;
  let holdAck=false, deliverAck, returnToDraft, diagnostic;
  const countFocus=()=>{refocus++;};
  function observeRegistration() {
    const update=zan.updateEditorEdits, receive=window.__zan_editor_edits;
    if (protocol==='legacy15') {
      check(!update && !receive);
      return;
    }
    check(protocol==='required' && typeof update==='function' && typeof receive==='function');
    // The bridge strips seq but forwards the same conflicts array to the
    // matching Promise. A late/foreign reply cannot confirm a different call.
    const replies=new WeakMap();
    window.__zan_editor_edits=function(message) {
      if (Array.isArray(message?.conflicts) && Number.isSafeInteger(message.seq) && message.seq>0 &&
          Number.isSafeInteger(message.generation) && message.generation>0) {
        replies.set(message.conflicts,{seq:message.seq,generation:message.generation});
      }
      return receive.apply(this,arguments);
    };
    zan.updateEditorEdits=function(project,paths) {
      const entry={attempt:receipts.length+1,rootMatch:typeof project==='string' && key(project)===expected,
        snapshot:Array.isArray(paths) && paths.length===0?'empty':
          Array.isArray(paths) && paths.length===1 && paths[0]===file?'target':'other',status:'pending'};
      receipts.push(entry);
      // Pause before calling the actual bridge, outside its own acknowledgement timeout.
      const submit=()=>update.apply(this,arguments);
      const pending=holdFirst && entry.attempt===1
        ? new Promise(resolve=>{
            entry.status='held';
            releaseFirst=()=>{entry.status='pending';resolve(submit());};
          })
        : submit();
      pending.then(reply=>{
        const native=replies.get(reply?.conflicts);
        Object.assign(entry,native,{ok:reply?.ok===true,registered:reply?.registered===true,
          conflicts:Array.isArray(reply?.conflicts)?reply.conflicts.length:null,
          status:native?'reply':reply?.unsupported?'unsupported':'unconfirmed'});
        if (native) latestSeq=Math.max(latestSeq,native.seq);
      },()=>{entry.status='rejected';});
      // The host already registered the edit. Delay only delivery to editor.js
      // until it has queued the undo, without blocking the native bridge.
      if (holdAck) {
        holdAck=false;
        return pending.then(reply=>new Promise(resolve=>{deliverAck=()=>resolve(reply);}));
      }
      return pending;
    };
  }
  async function until(test) {
    for (let i=0;i<200;i++) {
      if (await test()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error();
  }
  async function confirmed(snapshot,start) {
    if (protocol==='legacy15') return;
    stage='register-'+snapshot;
    await until(()=>{
      const last=receipts.at(-1);
      return receipts.length>start && last.status==='reply' && last.seq===latestSeq &&
        last.rootMatch && last.snapshot===snapshot && last.ok && last.registered && last.conflicts===0;
    });
  }
  async function closeWindow() {
    const el=id=>document.getElementById(id);
    el('btnClose').click();
    if (window.ZanEditor?.hasDirtyFiles()) {
      await until(()=>el('tabCloseDialog').open);
      el('tabCloseDiscard').click();
    }
  }
  try {
    await until(()=>window.zan?.invoke);
    const info = await zan.invoke('wb_workspace_info',{});
    check(info?.ok && info.hasZanProj && key(info.rootPath)===expected);
    check(typeof (await zan.invoke('__get_window_state',{})).isMaximized==='boolean');
    stage = 'editor';
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && window.monaco?.editor);
    const el = id=>document.getElementById(id);
    const ed = monaco.editor.getEditors().find(e=>e.getModel()?.uri.path.endsWith('/src/App.zan'));
    check(ed && key(ZanEditor.workspaceRoot())===expected);
    // Drive the real composer. Observe the original bridge promise without
    // issuing a second request or supplying any of the ticket fields ourselves.
    async function checkDraft({sessionId,paths}) {
      stage='check-view';
      el('btnModeWorkbench').click();
      el('btnRefresh').click();
      const input=el('taskMessageInput'), button=el('btnSendTaskMsg'), toast=el('workbenchToast');
      await until(()=>!button.disabled && document.querySelector('.session-card.active')?.dataset.sessionId===sessionId &&
        [...el('dirtyFilesList').querySelectorAll('input')].map(box=>box.value).sort().join('|')===paths.join('|'));
      check(input.value==='' || input.value==='/check');
      if (!input.value) {
        input.value='/check';
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      input.focus();
      const invoke=zan.invoke, prefix='send_task_message:';
      let calls=0, request, reply, notice;
      const observer=new MutationObserver(()=>{
        if (!toast.hidden) notice={level:toast.dataset.level,text:toast.textContent};
      });
      observer.observe(toast,{childList:true});
      zan.invoke=function(method,params) {
        const pending=invoke.apply(this,arguments);
        if (method==='dispatchAction' && params.startsWith(prefix)) {
          calls++;
          request=JSON.parse(params.slice(prefix.length));
          pending.then(data=>{ reply=typeof data==='string'?JSON.parse(data):data; },()=>{});
        }
        return pending;
      };
      try {
        stage='check-send';
        button.click();
        await until(()=>notice && !button.disabled);
        stage='check-reply';
        check(calls===1 && request.message==='/check' && reply);
        const {ok,executed,committed,finalized,exitCode,status,error}=reply;
        const feedback=text=>text?.includes(file) && /未保存|正在编辑/.test(text);
        return {stage:'check',projectId:request.projectId,sessionId:request.sessionId,revision:request.revision,
          ok,executed,committed,finalized,exitCode,status,editing:!!feedback(error),level:notice.level,
          conflictShown:!!feedback(notice.text),successShown:notice.text.includes('检查通过，未提交'),
          retained:input.value==='/check',cleared:input.value==='',focus:document.activeElement===input};
      } finally { zan.invoke=invoke; observer.disconnect(); }
    }
    stage='registration-bridge';
    if (role==='A') observeRegistration();
    const recovery = (op,args={})=>zan.invoke('wb_editor_recovery',{op,expectedRoot:info.rootPath,...args});
    async function recoveryRow() {
      const list = await recovery('list');
      check(list.ok && list.damaged===0 && !list.disabled && Array.isArray(list.items) && list.items.length<=1);
      const [row]=list.items;
      check(!row || (row.path===file && row.version));
      return row;
    }
    let savedVersion,rawBase,backupId;
    async function copy(changing=false) {
      const row=await recoveryRow();
      if (!row) return null;
      // While a new backup is queued, do not GET the preceding version
      // between its listing and its replacement by the recovery writer.
      if (changing && row.version===savedVersion) return undefined;
      const doc = await recovery('get',{id:row.id,version:row.version});
      check(doc.ok && doc.path===file && doc.version===row.version);
      savedVersion=row.version;
      rawBase=doc.rawBase;
      backupId=row.id;
      return doc.content;
    }
    let original,typed,selection,version,model;
    const editorState=()=>({version:model.getVersionId(),selection:ed.getSelection().toString(),
      canUndo:model.canUndo(),canRedo:model.canRedo(),textFocus:ed.hasTextFocus(),
      documentFocus:document.hasFocus(),domFocus:ed.getDomNode().contains(document.activeElement),
      backup:ZanEditor.isFileDirty(file)?savedVersion:null});
    const app='src/App.zan';
    const title=path=>[...el('editorTabsBar').querySelectorAll('.editor-tab')].find(row=>row.dataset.path===path);
    const status=()=>{
      const node=el('editorStatusEdits');
      if (!node?.textContent) return '';
      check(node.getAttribute('role')==='status' && !node.hidden && node.getClientRects().length>0);
      return node.textContent;
    };
    function clickTab(path) {
      const row=title(path);
      row.focus({preventScroll:true});
      check(document.activeElement===row);
      row.click();
      check(ZanEditor.getActivePath()===path && ed.hasTextFocus() && ed.getDomNode().contains(document.activeElement));
    }
    async function cancelledIntent(command) {
      const manual=input==='manual', ime=command==='ime', type=ime?'compositionstart':'beforeinput';
      check(manual || input==='hidden');
      if (!ime) {
        el('btnModeEditor').click();
        check(await ZanEditor.openFile(file));
        model=ed.getModel();
        clickTab(file);
      }
      check(model===ed.getModel() && !ZanEditor.isFileDirty(file) && !await recoveryRow());
      const before=model.getVersionId(), start=receipts.length;
      const hint=document.createElement('div');
      let timer, trustedKey=false;
      const keydown=e=>{
        if (e.isTrusted && e.code==='KeyX' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey &&
            e.target===document.activeElement && ed.getDomNode().contains(e.target)) trustedKey=true;
      };
      // Installed after the product capture listener. Cancel before Monaco's
      // default edit. No simulated event is accepted in the manual control.
      let capture;
      try {
        const observed=new Promise((resolve,reject)=>{
          timer=setTimeout(()=>reject(Error()),manual?90000:2000);
          capture=e=>{
            if (!ed.getDomNode().contains(e.target)) return;
            const detail={trusted:e.isTrusted,documentFocus:document.hasFocus(),hidden:document.hidden,
              domFocus:e.target===document.activeElement && e.target.matches('textarea.inputarea'),
              textFocus:ed.hasTextFocus(),clean:model.getVersionId()===before && !ZanEditor.isFileDirty(file),
              reserved:receipts.length-start,priorCancel:e.defaultPrevented,keyboard:trustedKey,
              ordinary:!ime && e.inputType==='insertText' && !e.isComposing};
            e.preventDefault();
            e.stopImmediatePropagation();
            diagnostic={...detail,cancelled:e.defaultPrevented};
            try { diagnostic.pending=status()==='跨窗口编辑保护待确认';resolve(diagnostic); }
            catch (error) { reject(error); }
          };
          document.addEventListener('keydown',keydown,true);
          document.addEventListener(type,capture,true);
        });
        if (manual) {
          hint.style.cssText='position:fixed;top:54px;left:30%;z-index:100000;background:#222;color:white;padding:12px;pointer-events:none';
          hint.textContent=ime?'A 窗口测试：请切换到中文输入法，按一次拼音键开始组合，不要提交。':
            'A 窗口测试：请点击 Invoice.zan 正文，使用英文输入按一次 X。';
          document.body.append(hint);
        } else {
          const options={bubbles:true,cancelable:true,inputType:'insertText',data:'x'};
          document.activeElement.dispatchEvent(ime?new CompositionEvent(type,options):new InputEvent(type,options));
        }
        const r=await observed;
        check(!r.priorCancel && r.cancelled && r.clean && r.domFocus && r.textFocus &&
          r.documentFocus===manual && r.trusted===manual && r.reserved===(manual?1:0));
        check(r.pending===manual);
        if (manual) check(!r.hidden && (ime || (r.keyboard && r.ordinary)));
      } finally {
        clearTimeout(timer);
        hint.remove();
        document.removeEventListener('keydown',keydown,true);
        document.removeEventListener(type,capture,true);
      }
      // A cancelled IME can omit compositionend. Switching the actual tab
      // must release any outstanding intent even in that case.
      if (ime) clickTab(app);
      if (manual) await confirmed('empty',start);
      else await new Promise(resolve=>setTimeout(resolve,30));
      if (ime) clickTab(file);
      check(model===ed.getModel() && model.getVersionId()===before && !ZanEditor.isFileDirty(file) &&
        !status() && !await recoveryRow());
      return {stage:command,...diagnostic,added:receipts.length-start};
    }
    async function leaveDirtyTab() {
      check(input && !returnToDraft);
      await until(()=>title(file)?.querySelector('.editor-tab-dirty')?.title==='未保存修改');
      const invoke=zan.invoke, io=[], start=receipts.length, clicks=10, burst=8;
      diagnostic={io,clicks:0,burst:0};
      let release;
      const gate=new Promise(resolve=>{release=resolve;});
      zan.invoke=function(method,p) {
        const pending=invoke.apply(this,arguments);
        if (p?.path!==file || !['wb_stat_file','wb_read_file'].includes(method)) return pending;
        const entry={op:method==='wb_stat_file'?'stat':'read',bound:p.expectedRoot===info.rootPath};
        io.push(entry);
        return pending.then(async r=>{
          entry.ok=r?.ok===true && r.path===file && (entry.op==='stat'?r.exists:p.withDigest===true);
          entry.mtime=r?.mtime;
          entry.raw=r?.rawDigest;
          if (entry.op==='read' && entry===io[1]) await gate;
          return r;
        });
      };
      const intact=()=>model.getValue()===typed && model.getVersionId()===version && model.canUndo() &&
        ZanEditor.isFileDirty(file) && receipts.length===start;
      try {
        stage='reselect-dirty';
        for (let i=0;i<clicks;i++) {
          clickTab(file);
          await new Promise(resolve=>setTimeout(resolve,0));
          diagnostic.clicks++;
          check(intact() && ed.getSelection().toString()===selection && !io.length);
        }
        stage='dirty-typing';
        ed.setPosition(model.getPositionAt(typed.indexOf(';')));
        ed.pushUndoStop();
        for (let i=0;i<burst;i++) {
          ed.trigger('keyboard','type',{text:'3'});
          diagnostic.burst++;
        }
        ed.pushUndoStop();
        check(model.getValue()===typed.replace(';','3'.repeat(burst)+';'));
        ed.trigger('keyboard','undo');
        await until(()=>model.getValue()===typed && model.canRedo());
        version=model.getVersionId();
        ed.setSelection(new monaco.Selection(1,10,1,4));
        check(intact() && !io.length && ed.getSelection().toString()===selection);
        const extraIO=io.length;
        stage='hold-explicit-read';
        const checking=ZanEditor.checkExternalChanges([file]);
        await until(()=>io[1]?.raw);
        check(io.length===2 && io[0].op==='stat' && io[1].op==='read' && io[1].raw===rawBase);
        clickTab(app);
        check(intact() && ed.getModel()!==model);
        returnToDraft=async()=>{
          try {
            // The controller has changed only the inactive file. Deliver the
            // earlier native bytes, then require a fresh comparison on return.
            release();
            await checking;
            check(intact() && ZanEditor.getActivePath()===app && io.length===2);
            clickTab(file);
            await until(()=>title(file)?.querySelector('.editor-tab-dirty')?.title.includes('磁盘文件已变化'));
            check(intact() && ed.getModel()===model && ed.getSelection().toString()===selection);
            check(io.length===4 && io.every(e=>e.ok && e.bound && e.mtime && e.mtime===io[0].mtime));
            return {io:io.map(e=>e.op),hashes:io.filter(e=>e.op==='read').map(e=>e.raw),sameTime:true,changed:true};
          } finally { zan.invoke=invoke; }
        };
        return {stage:'away',dirty:true,background:true,held:true,raw:io[1].raw,burst,clicks,extraIO};
      } finally {
        if (!returnToDraft) {release();zan.invoke=invoke;}
      }
    }
    async function releaseRegistration() {
      check(releaseFirst && receipts.length===1 && receipts[0].status==='held');
      const invoke=zan.invoke, toast=el('workbenchToast');
      let readRaw,warning=false;
      const observer=new MutationObserver(()=>{
        if (!toast.hidden && toast.dataset.level==='warning' && toast.textContent.includes(file) &&
            /已变化|外部修改/.test(toast.textContent)) warning=true;
      });
      observer.observe(toast,{childList:true});
      zan.invoke=function(method,params) {
        const pending=invoke.apply(this,arguments);
        if (method==='wb_read_file' && params.path===file && params.expectedRoot===info.rootPath &&
            params.withDigest===true && receipts[0].registered) {
          pending.then(r=>{if (r?.ok && r.path===file) readRaw=r.rawDigest;},()=>{});
        }
        return pending;
      };
      try {
        releaseFirst();
        releaseFirst=null;
        holdFirst=false;
        await confirmed('target',editStart);
        stage='disk-notice';
        const deadline=performance.now()+5000;
        await until(()=>warning && readRaw || performance.now()>=deadline);
        return {warning,readRaw};
      } finally { zan.invoke=invoke; observer.disconnect(); }
    }
    async function cancelOverwrite() {
      // Use the Monaco Ctrl+S binding on the existing focused element. Only
      // the answer to the browser's synchronous confirmation is automated.
      const invoke=zan.invoke, confirm=window.confirm, saves=[];
      let prompts=0,finished;
      const onSave=e=>{if (e.detail.paths.includes(key(file))) finished=e.detail;};
      window.addEventListener('zan-editor-save-finished',onSave);
      window.confirm=message=>{
        prompts++;
        check(message.includes('Invoice.zan') && message.includes('覆盖'));
        return false;
      };
      zan.invoke=function(method,params) {
        const pending=invoke.apply(this,arguments);
        if (method==='wb_lsp_save' && params.path===file) {
          const save={force:params.force,base:params.expectedRaw};
          saves.push(save);
          pending.then(r=>Object.assign(save,{conflict:r?.ok===false && r.conflict,disk:r?.diskRawDigest}),()=>{});
        }
        return pending;
      };
      try {
        check(ed.getDomNode().contains(document.activeElement));
        for (const type of ['keydown','keyup']) document.activeElement.dispatchEvent(new KeyboardEvent(type,
          {key:'s',code:'KeyS',ctrlKey:true,keyCode:83,which:83,bubbles:true,cancelable:true}));
        await until(()=>finished);
        check(finished.ok===false);
        return {prompts,saves};
      } finally {
        window.removeEventListener('zan-editor-save-finished',onSave);
        window.confirm=confirm;
        zan.invoke=invoke;
      }
    }
    let report = {stage:'ready',native:true};
    for (;;) {
      const command = await send({...report,protocol,receipts});
      stage = command;
      check(key(ZanEditor.workspaceRoot())===expected);
      if (command==='close') return closeWindow();
      if (role==='B') {
        if (command==='workerNotice') {
          el('btnModeWorkbench').click();
          if (document.querySelector('.sidebar-right.collapsed')) el('btnToggleRightSidebar').click();
          document.querySelector('.inspector-tab[data-pane="console"]').click();
          el('btnRefresh').click();
          const rows=el('kernelLogsList').children;
          const terminal=()=>[...rows].find(row=>/\[WORKER_(BLOCKED|ACK)\]/.test(row.textContent));
          await until(()=>terminal()?.getBoundingClientRect().height>0);
          report={stage:command,line:terminal().innerText};
          continue;
        }
        report=await checkDraft(JSON.parse(command));
        continue;
      }
      check(role==='A');
      let race;
      if (command==='keys' || command==='ime') {
        report=await cancelledIntent(command);
        continue;
      } else if (command==='away') {
        report=await leaveDirtyTab();
        continue;
      } else if (command==='back') {
        race=await returnToDraft();
        returnToDraft=null;
      } else if (command==='edit' || command==='hold' || command==='guard') {
        holdFirst=command==='hold';
        const expression=holdFirst?'units + 7':'units + 1';
        stage = 'open';
        if (command==='guard') {
          // Use the existing clean A buffer. Opening again could read B's probe.
          check(input && ed.getModel()===model && model.getValue()===original);
          holdAck=true;
        } else {
          el('btnModeEditor').click();
          check(await ZanEditor.openFile(file));
        }
        check(ZanEditor.getActivePath()===file && !ZanEditor.isFileDirty(file));
        model = ed.getModel();
        original = model.getValue();
        check(original.includes(`return ${expression};`) && await copy()===null);
        stage = 'type';
        const prior = model.getVersionId();
        ed.focus();
        // Monaco groups spaces separately even between explicit undo stops.
        // Append one digit to the existing price expression.
        const offset=original.indexOf(expression)+expression.length;
        ed.setPosition(model.getPositionAt(offset));
        ed.pushUndoStop();
        editStart=receipts.length;
        if (holdFirst) {
          check(editStart===0);
          window.addEventListener('focus',countFocus);
          race={};
        }
        ed.trigger('keyboard','type',{text:'2'});
        ed.pushUndoStop();
        ed.setSelection(new monaco.Selection(1,10,1,4));
        typed = original.replace(expression,expression+'2');
        selection = ed.getSelection().toString();
        version = model.getVersionId();
        check(version>prior && model.getValue()===typed && !ed.getSelection().isEmpty());
        stage = 'recovery';
        await until(async()=>await copy()===typed);
        if (command==='guard') {
          await until(()=>deliverAck);
          check(status()==='跨窗口编辑保护待确认');
          race={pending:true};
        }
      } else if (command==='release') {
        race=await releaseRegistration();
      } else if (command==='cancel') {
        race=await cancelOverwrite();
        window.removeEventListener('focus',countFocus);
      } else if (command==='discard') {
        const start=receipts.length;
        ZanEditor.closeTab(file);
        await until(()=>el('tabCloseDialog').open);
        el('tabCloseDiscard').click();
        await confirmed('empty',start);
        await until(async()=>model.isDisposed() && !await recoveryRow());
        report={stage:command};
        continue;
      } else if (command==='partial' || command==='undo') {
        const partial=command==='partial';
        check(ed.getModel()===model && model.getValue()===typed);
        ed.focus();
        if (partial) {
          stage='second-key';
          const offset=typed.indexOf('return units + 12;')+'return units + 12'.length;
          ed.setPosition(model.getPositionAt(offset));
          ed.pushUndoStop();
          ed.trigger('keyboard','type',{text:'3'});
          ed.pushUndoStop();
          const twice=typed.replace('units + 12;','units + 123;');
          check(model.getValue()===twice && ZanEditor.isFileDirty(file));
          await until(async()=>await copy(true)===twice);
        }
        const undoStart=receipts.length;
        const state=()=>({documentFocus:document.hasFocus(),textFocus:ed.hasTextFocus(),
          domFocus:ed.getDomNode().contains(document.activeElement),element:document.activeElement?.tagName,
          canUndo:model.canUndo(),canRedo:model.canRedo(),version:model.getVersionId(),
          original:model.getValue()===original,typed:model.getValue()===typed,dirty:ZanEditor.isFileDirty(file)});
        undo={via:'trigger',before:state(),changes:0,undoEvents:0};
        const listener=model.onDidChangeContent(e=>{
          undo.changes++;
          if (e.isUndoing) undo.undoEvents++;
          undo.ranges=e.changes.map(c=>[c.rangeOffset,c.rangeLength,c.text.length]);
        });
        try {
          stage='undo-command';
          ed.trigger('keyboard','undo');
          undo.immediate=state();
          await until(async()=>{
            undo.current=state();
            const restored=partial ? undo.current.typed : undo.current.original;
            stage=!restored?'undo-model':undo.current.dirty!==partial?'undo-dirty':'undo-recovery';
            if (stage!=='undo-recovery') return false;
            // Final undo queues a drop. Only the absence of a valid row
            // confirms removal; a rejected GET is never treated as absence.
            if (partial) undo.recovery=await copy(true)===typed?'typed':'pending';
            else undo.recovery=await recoveryRow()?'pending':'absent';
            return undo.recovery!=='pending';
          });
          check(undo.before.canUndo && undo.undoEvents===1 && undo.changes===1 && undo.current.canRedo);
          check(undo.ranges.length===1 && undo.ranges[0][1]===1 && undo.ranges[0][2]===0);
          if (partial) {
            await confirmed('target',editStart);
            check(undo.current.canUndo && ed.getModel()===model && model.getValue()===typed &&
              ZanEditor.isFileDirty(file) && receipts.slice(editStart).every(r=>r.snapshot==='target'));
            selection=ed.getSelection().toString();
            version=model.getVersionId();
            report={stage:command,dirty:true,recovery:true,undo,editor:editorState()};
            continue;
          }
          if (deliverAck) {
            check(receipts.length===undoStart && status()==='正在释放编辑保护');
            undo.beforeAck=true;
            deliverAck();
            deliverAck=null;
          }
          await confirmed('empty',undoStart);
          check(ed.getModel()===model && model.getValue()===original && !ZanEditor.isFileDirty(file) &&
            !await recoveryRow());
        } finally { listener.dispose(); }
        report = {stage:command,dirty:false,recovery:false,undo,editor:editorState()};
        continue;
      } else if (command==='inspectClean') {
        check(ZanEditor.getActivePath()===file && ed.getModel()===model && model.getValue()===original &&
          !ZanEditor.isFileDirty(file) && !await recoveryRow());
        report={stage:command,dirty:false,recovery:false,editor:editorState()};
        continue;
      } else check(command==='inspect');
      if (!holdFirst) await confirmed('target',editStart);
      const backedUp=await copy()===typed;
      if (input && command==='hold') check(status()==='跨窗口编辑保护待确认');
      if (input && command==='release') check(!status());
      report = {stage:command,dirty:ZanEditor.isFileDirty(file),recovery:backedUp,
        ...(race && {...race,rawBase,backupId,refocus}),
        input:ZanEditor.getActivePath()===file && ed.getModel()===model && model.getValue()===typed,
        version:model.getVersionId()===version,selection:ed.getSelection().toString()===selection,
        focus:ed.getDomNode().contains(document.activeElement),editor:editorState()};
    }
  } catch {
    if (await send({failed:stage,protocol,receipts,undo,diagnostic})==='close') return closeWindow();
  }
})();
