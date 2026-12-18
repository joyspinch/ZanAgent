(function(global){
  'use strict';
  const tools=global.ZanWorkspace;
  global.document?.addEventListener('DOMContentLoaded',()=>{
    // Keep the original buttons so shortcuts, command bindings and runtime state follow them.
    const moreButton = document.getElementById('btnEditorMore');
    const morePanel = document.getElementById('editorMore');
    const editorTopbar = document.querySelector('.editor-topbar');
    if (moreButton && morePanel && editorTopbar) {
      const slots = [['btnToggleAiAssist',920],['btnProjectMap',760],['btnEditorReferences',680],['btnSwitchCompanion',580],['lspStatusBadge',500],['btnBuildCheck',350],['btnEditorSave',285]].map(([id,min]) => {
        const button = document.getElementById(id);
        const home = document.createComment(id);
        button.before(home);
        return {button,home,min};
      });
      function closeMore(restore) {
        morePanel.hidden = true;
        moreButton.setAttribute('aria-expanded','false');
        if (restore) moreButton.focus();
      }
      function toggleMore() {
        if (!morePanel.hidden) return closeMore(true);
        const rect = moreButton.getBoundingClientRect();
        morePanel.style.top = `${rect.bottom+4}px`;
        morePanel.style.right = `${Math.max(6,innerWidth-rect.right)}px`;
        morePanel.style.maxHeight = `${Math.max(80,innerHeight-rect.bottom-14)}px`;
        morePanel.hidden = false;
        moreButton.setAttribute('aria-expanded','true');
        [...morePanel.children].find(b=>!b.disabled && b.offsetWidth)?.focus();
      }
      moreButton.addEventListener('click',toggleMore);
      moreButton.addEventListener('keydown',e=>{
        if (e.key==='ArrowDown' && morePanel.hidden) { e.preventDefault(); toggleMore(); }
      });
      morePanel.addEventListener('keydown',e=>{
        if (e.key==='Escape') { e.stopPropagation(); closeMore(true); return; }
        if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
        e.preventDefault();
        const items=[...morePanel.children].filter(b=>!b.disabled && b.offsetWidth);
        const index=items.indexOf(document.activeElement);
        items[e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
      });
      morePanel.addEventListener('click',e=>{ if (e.target.closest('button')) closeMore(morePanel.contains(document.activeElement)); });
      const dismissMore = e=>{
        if (!morePanel.hidden && !morePanel.contains(e.target) && !moreButton.contains(e.target)) closeMore(false);
      };
      document.addEventListener('pointerdown',dismissMore);
      document.addEventListener('focusin',dismissMore);
      window.addEventListener('resize',()=>{
        if (!morePanel.hidden) closeMore(morePanel.contains(document.activeElement));
      });
      new ResizeObserver(([entry])=>{
        const width = entry.contentRect.width;
        if (!width) return;
        for (const {button,home,min} of slots) {
          if (width < min && !morePanel.contains(button)) {
            if (document.activeElement===button) moreButton.focus();
            morePanel.prepend(button);
          } else if (width >= min && morePanel.contains(button)) home.after(button);
        }
      }).observe(editorTopbar);
    }
  });
  const options=[
    ['代码提示'],['types','行内显示 var 的推断类型',true],['parameters','行内显示参数名',true],['colors','语义着色',true],
    ['lenses','声明上方显示引用和调用关系',true],['inlineDebug','暂停调试时显示局部变量的当前值',true],
    ['编辑行为'],['suggest','键入时自动补全',true],['accept','按 Enter 接受建议',true],['brackets','自动闭合括号和引号',true],
    ['spaces','使用空格缩进',true],['tabSize','缩进宽度',4,[2,4,8]],
    ['编辑区'],['size','字号',13,[11,12,13,14,15,16,18,20,22,24]],['wrap','自动换行',false],['minimap','代码缩略图',true],
    ['sticky','滚动时固定作用域标题',false],['whitespace','显示空格与制表符',false]
  ];
  const defaults=Object.fromEntries(options.filter(o=>o.length>1).map(([k,,v])=>[k,v]));
  const settings=tools.settings={...defaults},storage='zan.editing.v1';
  try {
    const saved=JSON.parse(localStorage.getItem(storage)||'{}');
    for(const [k,,d,values] of options) if(k in defaults && (values?values.includes(saved[k]):typeof saved[k]==='boolean')) settings[k]=saved[k];
  } catch {}
  tools.indent=()=>({tabSize:settings.tabSize,insertSpaces:settings.spaces});
  function setup({el,editor,commands,rpc,refresh,models,flush,indexing,root,read,apply,preview,location}){
    const dialog=el('ideHub'),query=el('commandQuery'),list=el('commandResults'),form=el('batchForm');
    const btn=el('batchSubmit'),status=el('batchStatus'),container=el('batchPreview');
    const active=()=>el('editorWorkbenchStage').getClientRects().length>0;
    const focusMode=()=>{
      const on=document.body.classList.toggle('zan-focus');
      el('ideLauncher').title=on?'专注模式 · 双击标签或 Shift+Alt+Enter 退出':'命令、工程替换与编辑设置 (Ctrl+Q)';
      editor.focus();
    };
    const actions=[['重构','新增方法参数并更新调用处','Ctrl+R Ctrl+O',()=>show('signature'),'signature'],['编辑','在工程中替换','Ctrl+Shift+H',()=>show('replace'),'replace'],
      ['设置','编辑器设置','Ctrl+,',()=>show('options'),'settings'],['视图','切换专注模式','Shift+Alt+Enter',focusMode,'focus'],...commands];
    let selected=0,matches=[],revision=0,plan=null,workspace,signature=false,origin,target;
    function applyOptions(save){
      const close=settings.brackets?'always':'never';
      editor.updateOptions({...tools.indent(),fontSize:settings.size,lineHeight:Math.ceil(settings.size*1.52),
        minimap:{enabled:settings.minimap},wordWrap:settings.wrap?'on':'off',stickyScroll:{enabled:settings.sticky},
        quickSuggestions:{other:settings.suggest,comments:false,strings:false},suggestOnTriggerCharacters:settings.suggest,
        autoClosingBrackets:close,autoClosingQuotes:close,renderWhitespace:settings.whitespace?'all':'selection',
        codeLens:settings.lenses,acceptSuggestionOnEnter:settings.accept?'on':'off',
        inlayHints:{enabled:(settings.types||settings.parameters||settings.inlineDebug)?'on':'off'},'semanticHighlighting.enabled':settings.colors});
      for(const model of models()) if(!model.isDisposed()) model.updateOptions(tools.indent());
      if(save){
        try {localStorage.setItem(storage,JSON.stringify(settings));el('optionsStatus').textContent='已应用并保存在本机';}
        catch {el('optionsStatus').textContent='已应用，无法保存到本机';}
        refresh();
      }
    }
    function renderOptions(){
      const box=el('ideOptions');box.replaceChildren();
      box.append(el('projectLocationOptions').content.cloneNode(true));
      const input=el('preferredProjects'), save=el('saveProjectsDir'), clear=el('clearProjectsDir');
      async function locationSettings(params){
        input.disabled=save.disabled=clear.disabled=true;
        const result=await rpc('wb_project_locations',params);
        if(!input.isConnected) return;
        input.disabled=save.disabled=clear.disabled=false;
        if(!result?.ok){el('optionsStatus').textContent=result?.error||'无法读取工程目录';return;}
        input.value=result.preferred;
        input.placeholder=result.parentDir||'请选择工程父目录';
        input.title=result.preferred?'固定使用此目录':'自动使用上次位置或文档下的 ZanProjects';
        if('preferred' in params) el('optionsStatus').textContent=result.preferred?'已保存默认工程目录':'已启用自动选择工程目录';
      }
      save.onclick=()=>locationSettings({preferred:input.value.trim()});
      clear.onclick=()=>locationSettings({preferred:''});
      locationSettings({});
      for(const [k,label,d,values] of options){
        if(!label){const h=document.createElement('h3');h.textContent=k;box.append(h);continue;}
        const row=document.createElement('label'),input=document.createElement(values?'select':'input');
        row.textContent=label;input.id='opt-'+k;
        if(values){for(const value of values) input.add(new Option(value,value));input.value=settings[k];}
        else {input.type='checkbox';input.checked=settings[k];}
        input.onchange=()=>{settings[k]=values?Number(input.value):input.checked;applyOptions(true);};
        row.append(input);box.append(row);
      }
    }
    el('resetOptions').onclick=()=>{Object.assign(settings,defaults);applyOptions(true);renderOptions();};
    function select(index){
      const count=matches.length;if(!count) return;
      selected=(index+count)%count;
      for(const [i,row] of [...list.children].entries()) row.setAttribute('aria-selected',String(i===selected));
      const row=list.children[selected];query.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});
    }
    function execute(index){
      if(!matches[index]) return;
      const run=matches[index][3];dialog.close();editor.focus();run();
    }
    function search(){
      const trim=s=>s.toLowerCase().replace(/\s/g,'');
      const q=trim(query.value);
      matches=actions.filter(([group,title,keys,,alias])=>trim(group+title+'|'+keys+'|'+(alias||'')).includes(q));
      if(q)matches.sort((a,b)=>Number(trim(b[2])===q)-Number(trim(a[2])===q));
      list.replaceChildren();query.removeAttribute('aria-activedescendant');
      for(const [i,[group,title,keys]] of matches.entries()){
        const row=document.createElement('div');row.id='cmd-'+i;row.setAttribute('role','option');
        for(const [tag,value] of [['small',group],['span',title],['kbd',keys]]){
          const node=document.createElement(tag);node.textContent=value;row.append(node);
        }
        row.onmousedown=e=>e.preventDefault();row.onclick=()=>execute(i);list.append(row);
      }
      el('commandCount').textContent=matches.length?matches.length+' 条命令':'没有匹配的命令';select(0);
    }
    query.oninput=search;
    query.onkeydown=e=>{
      if(e.isComposing)return;
      if(['ArrowDown','ArrowUp','Enter'].includes(e.key)) e.preventDefault();
      if(e.key==='Enter') execute(selected);
      if(e.key==='ArrowDown'||e.key==='ArrowUp') select(selected+(e.key==='ArrowDown'?1:-1));
    };
    function message(text,error=false){status.textContent=text;status.classList.toggle('error',error);}
    function reset(){
      revision++;plan=null;container.replaceChildren();btn.disabled=false;btn.textContent='预览修改';
      message(signature?'在方法末尾新增参数，同步更新已确认的所有调用。':'按字面文本查找，包含未保存内容。重命名符号请用 F2。');
    }
    const checked=()=>signature?plan:plan.filter((_,i)=>container.children[i].querySelector('input').checked);
    function count(){
      revision++;const files=checked();btn.disabled=!files.length;
      message(`${files.length} 个文件 · ${files.reduce((n,f)=>n+f.edits.length,0)} 处修改 · 应用到编辑器，可撤销`);
    }
    el('signatureType').onchange=()=>{el('signatureValue').value=({int:'1',bool:'true',string:'""'})[el('signatureType').value];reset();};
    form.oninput=e=>{if(!container.contains(e.target)) reset();};
    form.onsubmit=async e=>{
      e.preventDefault();if(btn.disabled)return;
      const request=++revision;
      const valid=()=>dialog.open && request===revision;
      try {
        if(indexing() || root()!==workspace) throw Error('工作区已变化或正在索引，请稍后重新打开');
        flush();
        const buildSignature=()=>{
          if(!target || global.ZanRelations.at(origin)?.symbol!==target) throw Error('目标方法已变化或无法确认，请重新定位后打开');
          return tools.appendParameter(origin,el('signatureName').value.trim(),el('signatureType').value,el('signatureValue').value.trim());
        };
        if(!plan){
          const results=signature?buildSignature():tools.replacements(global.ZanRelations.documents(),{
            query:el('batchQuery').value,replacement:el('batchText').value,filter:el('batchFilter').value,
            caseSensitive:el('batchCase').checked,wholeWord:el('batchWord').checked,codeOnly:el('batchCode').checked});
          if(!results.length){message('当前范围没有需要替换的匹配项');return;}
          plan=results;preview(container,plan);
          if(!signature) for(const [i,summary] of [...container.querySelectorAll('summary')].entries()){
            const include=document.createElement('input');include.type='checkbox';include.checked=true;include.onchange=count;
            include.setAttribute('aria-label','包含 '+plan[i].path);summary.prepend(include);
          }
          btn.textContent=signature?'应用全部':'应用所选';count();return;
        }
        btn.disabled=true;message('正在核对磁盘和编辑缓冲区…');
        const files=await read(checked(),valid);
        if(!valid()) return;
        flush();
        if(indexing()||workspace!==root()) throw Error('工程已变化，请重新预览');
        if(signature){
          const current=buildSignature();
          if(current.length!==plan.length || current.some((p,i)=>p.path!==plan[i].path || p.source!==plan[i].source ||
            JSON.stringify(p.edits)!==JSON.stringify(plan[i].edits))) throw Error('调用位置已变化，请重新预览');
        }
        apply(files);dialog.close();editor.focus();
        global.showToast?.(`已修改 ${files.length} 个文件 · Ctrl+Z 撤销 · Ctrl+Shift+S 全部保存`);
      } catch(error){if(valid()){reset();message(error.message,true);}}
    };
    function show(view,value){
      signature=view==='signature';
      reset();workspace=root();
      el('signatureFields').hidden=!signature;
      el('literalFields').hidden=form.querySelector('.batch-flags').hidden=signature;
      el('batchQuery').required=!signature;
      el('signatureName').required=signature;
      for(const node of dialog.querySelectorAll('[data-view]')) node.hidden=node.dataset.view!==(signature?'replace':view);
      for(const tab of dialog.querySelectorAll('[data-tool]')) tab.setAttribute('aria-pressed',String(tab.dataset.tool===view));
      if(!dialog.open) dialog.showModal();
      if(view==='commands'){query.value='';query.focus();search();}
      if(view==='options'){renderOptions();el('opt-types').focus();}
      if(signature){
        flush();origin=location();
        const method=target=origin && global.ZanRelations.at(origin)?.symbol;
        el('signatureTarget').textContent=method?.kind==='method'?method.owner+'.'+method.name+method.signature:'请先将光标放在方法声明或调用名称上';
        el('signatureName').focus();el('signatureName').select();
      }
      if(view==='replace'){
        const text=value ?? editor.getModel()?.getValueInRange(editor.getSelection());
        if(text && text.length<=256 && !/[\n\r]/.test(text)) el('batchQuery').value=text;
        el('batchQuery').focus();el('batchQuery').select();
      }
    }
    for(const tab of dialog.querySelectorAll('[data-tool]')) tab.onclick=()=>show(tab.dataset.tool);
    dialog.onkeydown=e=>e.stopPropagation();dialog.onclose=()=>{if(!dialog.open) reset();};
    el('hubExit').onclick=()=>dialog.close();el('ideLauncher').onclick=()=>show('commands');
    el('openBatch').onclick=()=>show('replace',el('editorProjectSearchInput').value);
    el('editorTabsBar').addEventListener('dblclick',e=>{if(e.target.closest('.editor-tab') && !e.target.closest('button'))focusMode();});
    for(const id of ['btnToggleLeftSidebar','btnToggleRightSidebar','btnModeWorkbench','btnModeDesigner','btnModeTopology'])
      el(id)?.addEventListener('click',()=>document.body.classList.remove('zan-focus'));
    document.addEventListener('keydown',e=>{
      if(e.isComposing || e.repeat || !active() || document.querySelector('dialog[open]') || el('quickOpenModal')?.getClientRects().length) return;
      let run;
      if((e.ctrlKey||e.metaKey) && !e.altKey){
        if(!e.shiftKey && e.code==='KeyQ') run=()=>show('commands');
        if(!e.shiftKey && e.code==='Comma') run=()=>show('options');
        if(e.shiftKey && e.code==='KeyH') run=()=>show('replace');
      } else if(e.altKey && e.shiftKey && e.code==='Enter') run=focusMode;
      if(run){e.preventDefault();e.stopImmediatePropagation();run();}
    },true);
    applyOptions(false);
    return {show,focusMode,reset:()=>{if(dialog.open) dialog.close();}};
  }
  tools.setup=setup;
})(window);
