// Only the host supplies callbacks. SDK and workspace entries are data.
(function(global){
  'use strict';
  const skillLabels={
    'app-migration':'应用迁移','data-modeling':'数据建模','game-dev':'游戏开发','gui-design':'桌面界面设计',
    'interaction-design':'交互设计','performance-engineering':'性能优化','product-quality':'产品质量',
    'quality-assurance':'测试与验收','server-db-design':'服务端数据库设计','server-dev-standards':'服务端开发规范',
    'web-design':'网页设计','zan-compiler-internals':'Zan 编译器原理','zan-debugging':'Zan 调试',
    'zan-dev-standards':'Zan 开发规范','zan-development':'Zan 开发','zan-mcp':'Zan MCP 使用指南',
    'zan-modeling':'Zan 建模','zan-workflow':'Zan 开发流程'
  };
  const commands=[
    ['/spec','按需求更新任务清单和 TASKS.md'],['/plan','规划任务和依赖，更新 TASKS.md'],
    ['/code','按要求编写代码'],['/test','暂存全部草稿测试，不提交、不改变任务状态'],['/review','审查待保存的修改'],
    ['/api','查找 SDK 符号签名'],['/lsp','查询符号说明'],['/check','暂存草稿检查语法和类型，不提交'],
    ['/build','构建工程'],['/pkg list','查看依赖包'],['/image','根据描述生成图片'],
    ['/commit','确认后保存全部 Agent 草稿，含删除项'],['/fork','分叉当前会话'],
    ['/debug','查看调试堆栈'],['/leaks','检查内存泄漏'],['/ir','导出中间表示'],['/ast','查看源码语法树']
  ];
  function attach({input,hideMention,catalog,tools,preview,skillPreview}){
    const el=id=>document.getElementById(id);
    const popup=el('slashPopup'), list=el('slashList'), trigger=el('btnComposerMenu');
    const search=el('composerSearch'), groups=el('composerGroups'), hint=el('composerHint');
    const dialog=el('skillPreview'), excerpt=el('skillPreviewText');
    let previewTicket=0;
    function dismissPreview(){
      previewTicket++;
      if(dialog.open)dialog.close();
      excerpt.textContent='';
      el('skillPreviewHeading').textContent='';
    }
    el('skillPreviewClose').onclick=dismissPreview;
    dialog.oncancel=()=>dismissPreview();
    dialog.onkeydown=e=>e.stopPropagation();
    el('skillChoiceText').onclick=async()=>{
      if(!skill)return;
      const ticket=++previewTicket;
      el('skillPreviewHeading').textContent='本次技能 · '+skill.id;
      excerpt.textContent='正在读取…';
      dialog.showModal();
      const result=await skillPreview(skill.id);
      if(ticket!==previewTicket || !dialog.open)return;
      excerpt.textContent=result?.excerpt || result?.error || '预览失败，请关闭后重试';
    };
    const actions=tools.map(([label,detail,run])=>({group:'工具',label,detail,run}));
    const slash=commands.map(([label,detail])=>({group:'指令',label,detail}));
    let generation=0, inline=false, query='', group='', active=0, rows=[], extras=[], status='', skill=null;
    const owner=()=>inline?input:search;
    function close(){
      if(popup.hidden)return;
      generation++;
      owner().removeAttribute('aria-activedescendant');
      owner().removeAttribute('aria-controls');
      popup.hidden=true;
      trigger.setAttribute('aria-expanded','false');
      rows=[];extras=[];list.replaceChildren();search.value='';
    }
    function clearSkill(){
      dismissPreview();
      skill=null;el('skillChoice').hidden=true;el('skillChoiceText').textContent='';
      el('skillChoice').removeAttribute('title');
    }
    function choose(row){
      if(!row || popup.hidden)return;
      // Replace only the slash token. Never discard text following the caret.
      const current=input.value.match(/^\/[\w-]*(?: |$)/)?.[0]||'';
      const replaceable=current==='/' || slash.some(c=>c.label.split(' ')[0]===current.trim());
      const token=inline?query.length+1:replaceable?current.length:0;
      const command=row.group==='指令';
      const prefix=command?row.label+' ':'';
      close();
      input.focus({preventScroll:true});
      if(command || inline){
        input.setRangeText(prefix,0,token,'end');
        input.style.height='auto';
        input.style.height=Math.min(input.scrollHeight,140)+'px';
      }
      if(row.group==='技能'){
        skill=row;
        el('skillChoiceText').textContent=`仅本次 · ${row.label} · 预览节选`;
        el('skillChoice').title=row.id+' · 普通问题或 /code，保留自动匹配';
        el('skillChoice').hidden=false;
      } else if(row.group==='工作流')preview(row.label);
      else if(row.group==='工具')row.run();
    }
    function highlight(next){
      list.children[active]?.setAttribute('aria-selected','false');
      active=next;
      const item=list.children[active];
      if(!item){owner().removeAttribute('aria-activedescendant');return}
      item.setAttribute('aria-selected','true');
      owner().setAttribute('aria-activedescendant',item.id);
      item.scrollIntoView({block:'nearest'});
    }
    function render(keep=false){
      const previous=keep?rows[active]:null;
      const terms=query.trim().toLowerCase().replace(/^\//,'').split(/\s+/);
      const items=inline?[...slash,...actions,...extras]:[...actions,...extras,...slash];
      rows=items.filter(row=>{
        if(group && row.group!==group)return false;
        const text=[row.group,row.label,row.detail].join(' ').toLowerCase();
        return terms.every(term=>text.includes(term));
      });
      for(const b of groups.children)b.setAttribute('aria-pressed',String(group===b.dataset.group));
      const nodes=rows.map((row,i)=>{
        const li=document.createElement('li');
        li.id='composerOption'+i;li.setAttribute('role','option');li.dataset.index=i;
        li.setAttribute('aria-selected','false');
        for(const text of [row.group,row.label,row.detail]){
          const span=document.createElement('span');span.textContent=text;li.append(span);
        }
        li.title=row.label+' · '+row.detail;
        return li;
      });
      list.replaceChildren(...nodes);
      highlight(Math.max(0,rows.indexOf(previous)));
      hint.textContent=status || (!rows.length?'没有匹配项，换个关键词或按 Esc 退出':
        ({技能:'仅本次提问附带 SDK 节选，保留自动匹配',工作流:'先预览步骤，不会自动回放',指令:'只插入指令，发送后执行'}[group]||'↑↓ 选择　Enter 确认　Esc 关闭'));
    }
    async function load(ticket){
      let result;
      try{result=await catalog()}catch{}
      if(ticket!==generation)return;
      if(!result?.ok || !Array.isArray(result.skills) || !Array.isArray(result.workflows)){
        status='目录读取失败，重新打开可重试';render(true);return;
      }
      const skills=result.skills.filter(id=>/^[a-z0-9_-]{1,64}$/.test(id)).sort().map(id=>({
        group:'技能',label:Object.hasOwn(skillLabels,id)?skillLabels[id]:id,detail:'SDK · '+id,id
      }));
      extras=[...skills,...result.workflows.map(label=>({group:'工作流',label,detail:'工程 · 预览步骤'}))];
      status=result.libraryError?'工作流库读取失败，请检查 workflows.json':'';
      render(true);
    }
    function open(asSlash,text=''){
      hideMention();
      if(!popup.hidden)close();
      inline=asSlash;query=text;group='';status='正在读取技能与工作流…';
      popup.hidden=false;
      trigger.setAttribute('aria-expanded','true');
      search.hidden=inline;
      owner().setAttribute('aria-controls','slashList');
      if(!inline)search.focus({preventScroll:true});
      render();load(++generation);
    }
    function match(before){
      // Existing native commands and aliases outside the palette retain their Enter behavior.
      if(/^\/(reset|rollback|audit|heal|fix|scaffold|dap|leak|img)$/.test(before)){close();return false}
      if(!/^\/[\w\u3400-\u9fff-]{0,64}$/.test(before)){close();return false}
      if(popup.hidden || !inline)open(true,before.slice(1));
      else {query=before.slice(1);render()}
      return true;
    }
    function keydown(e){
      if(e.isComposing || e.keyCode===229)return false;
      if((e.ctrlKey||e.metaKey) && e.key==='/'){
        e.preventDefault();e.stopPropagation();open(false);return true;
      }
      if(popup.hidden)return false;
      if(!['ArrowDown','ArrowUp','Enter','Escape','Tab'].includes(e.key))return false;
      if(e.key==='Tab' && !inline)return false;
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape'){close();input.focus({preventScroll:true})}
      else if(e.key==='Enter'||e.key==='Tab')choose(rows[active]);
      else if(rows.length)highlight((active+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length);
      return true;
    }
    trigger.onclick=()=>{if(popup.hidden)open(false);else {close();input.focus()}};
    el('removeSkill').onclick=()=>{clearSkill();input.focus()};
    search.oninput=()=>{query=search.value;render()};
    search.onkeydown=keydown;
    groups.onkeydown=e=>{if(e.key==='Escape')keydown(e)};
    groups.onclick=e=>{
      const button=e.target.closest('button');if(!button)return;
      group=button.dataset.group;owner().focus({preventScroll:true});render();
    };
    list.onmousedown=e=>e.preventDefault();
    list.onclick=e=>{
      const item=e.target.closest('[data-index]');
      if(item)choose(rows[Number(item.dataset.index)]);
    };
    document.addEventListener('pointerdown',e=>{
      if(!popup.hidden && !popup.contains(e.target) && !trigger.contains(e.target))close();
    },true);
    document.addEventListener('focusin',e=>{
      if(!popup.hidden && !popup.contains(e.target) && e.target!==owner() && e.target!==trigger)close();
    });
    input.addEventListener('selectionchange',()=>{
      if(!popup.hidden && inline && (input.selectionStart!==query.length+1 || input.selectionEnd!==input.selectionStart))close();
    });
    return {match,keydown,close,clearSkill,selected:()=>skill,reset(){close();clearSkill()}};
  }
  global.ZanComposerMenu={attach};
})(window);
