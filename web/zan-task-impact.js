// The task owns a snapshot. Only committed files can be opened from it.
(function(global) {
  'use strict';
  function create(brief,open) {
    const summary=brief.querySelector('summary'), body=brief.querySelector('div');
    const title=summary.textContent;
    let scope='', previous='';
    function node(tag,text) {
      const el=document.createElement(tag);
      el.textContent=text;
      return el;
    }
    function file(path,committed) {
      if (!committed) return node('span',path);
      const button=node('button',path), owner=scope;
      button.type='button';
      button.title='在编辑器中打开当前文件';
      button.onclick=()=>{if (owner===scope && button.isConnected) open(path);};
      return button;
    }
    return function render(task,session,project) {
      const selected=task && session?.taskId>0 && task.numericId===session.taskId;
      const key=selected?JSON.stringify([project,session.id,task.numericId]):'';
      const changed=scope!==key;
      if (changed) {scope=key;brief.open=false;body.scrollTop=0;}
      const files=selected && task.writeFiles?task.writeFiles.split(','):[];
      const rows=selected && Array.isArray(task.impactRows) && task.impactRows.length===files.length &&
        task.impactRows.every((row,i)=>row.path===files[i])?task.impactRows:[];
      const text=selected?task.requirements||'':'';
      const state=selected?task.state:'';
      const signature=JSON.stringify([state,files,rows,text]);
      if (!changed && signature===previous) return;
      previous=signature;
      const committed=state==='COMPLETED';
      const phase=committed?'已写入':state==='RUNNING'?'草稿已改':'上次草稿，未写入';
      const total=rows.filter(r=>r.changed).length;
      summary.textContent=title+(rows.length?` · ${phase} ${total}/${rows.length}`:'');
      brief.hidden=!files.length && !text;
      const content=document.createDocumentFragment();
      if (rows.length) {
        const list=node('ul',''); list.className='task-impact';
        for (const row of rows) {
          const line=node('li','');
          const status=node('span',row.changed?(committed?'已写入':'已改'):'待改');
          if (!row.changed) status.className='pending';
          const check=node('span','');
          if (row.changed) {
            if (row.test===row.path) check.textContent='测试运行通过';
            else if (row.readBy) check.append('运行时读取于 ',file(row.readBy,committed));
            else if (row.test) check.append('直接链接于 ',file(row.test,committed));
            else check.textContent='未确认直接测试关联';
            if(row.field && row.fieldHint) check.append(node('br',''),node('small',`${row.field} 线索 · ${row.fieldHint}`));
          }
          line.append(node('span',row.group),file(row.path,committed),status,check);
          list.append(line);
        }
        content.append(list,node('p','仅列出本轮完整测试中通过的入口、直接编译链接和运行时读取。行为覆盖需另行核对。'));
      } else if (files.length) content.append(`【托管必改文件】\n${files.join('\n')}\n`);
      content.append(text);
      body.replaceChildren(content);
    };
  }
  global.ZanTaskImpact={create};
})(window);
