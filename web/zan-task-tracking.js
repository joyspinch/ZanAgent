// Use exact task numbers and declared project paths. Text matches are leads, never proof of drift.
(function(global) {
  'use strict';
  function trackedFiles(task) {
    return [...new Set([...(task.writeFiles||'').split(','),...(task.evidenceFiles||[])].filter(Boolean))];
  }
  function matchDocuments(tasks) {
    const ids=new Set(tasks.map(t=>t.numericId)), paths=new Map();
    for (const t of tasks) for (const path of trackedFiles(t)) {
      if (path && !paths.has(path)) paths.set(path, t.id);
    }
    return function find(text) {
      const lines=text.split('\n');
      for(let i=0;i<lines.length;i++) {
        const line=lines[i];
        for(const hit of line.matchAll(/(?<![\w-])T-(\d+)(?![\w-])/gi)) {
          if(ids.has(Number(hit[1]))) return {line:i+1,column:hit.index+1,label:hit[0]};
        }
        // Match a quoted path as one token so a shorter filename cannot win at a space.
        for(const hit of line.matchAll(/([`"'])((?:src|tests|web)\/[^`"':\r\n]+)(?::\d+(?::\d+)?)?\1|(?<![\w./-])(?:src|tests|web)\/[^\s`"'<>()[\],，。；：:]+/gu)) {
          const path=hit[2]||hit[0].replace(/[.;]+$/,'');
          if(paths.has(path)) return {line:i+1,column:hit.index+(hit[1]?2:1),label:path};
        }
      }
      return null;
    };
  }
  // Only explicitly linked, closed top-level fences are eligible for a proposed edit.
  let parser;
  function taskBlock(task,eol='\n') {
    const body=[task.title,task.requirements].filter(Boolean).join('\n').replace(/\r?\n/g,eol);
    let fence='```';
    for(const run of body.matchAll(/`{3,}/g))if(run[0].length>=fence.length)fence=run[0]+'`';
    return [fence+'zan-task '+task.id,body,fence].join(eol);
  }
  function linkedBlocks(source,targets) {
    if(!source.includes('zan-task ') || source.length>131072)return [];
    if(!parser) {
      parser=global.markdownit({html:false,linkify:false});
      // Fence level, boundaries and info are fixed before inline formatting.
      parser.core.ruler.enableOnly(['normalize','block']);
    }
    const tokens=parser.parse(source,{}),lines=source.split('\n'),eol=source.includes('\r\n')?'\r\n':'\n';
    const found=new Map();
    for(const token of tokens) {
      if(token.type!=='fence'||token.level!==0||!token.info.startsWith('zan-task '))continue;
      const id=token.info.slice(9),task=targets.find(t=>t.id===id);
      if(!task)continue;
      const [start,end]=token.map;
      if(found.has(id)||lines[start].replace(/\r$/,'')!==token.markup+token.info||lines[end-1].replace(/\r$/,'')!==token.markup) {
        found.set(id,null);continue;
      }
      const find=lines.slice(start,end).join('\n').replace(/\r$/,'');
      const text=taskBlock(task,eol);
      found.set(id,{task,find,text,line:start+1});
    }
    return [...found.values()].filter(Boolean);
  }
  function create(rpc,refresh) {
    const el=id=>document.getElementById(id);
    const panel=el('taskTracking'), summary=panel.querySelector('summary'), sync=el('btnSyncTasksMd');
    const notice=el('taskSyncNotice'), preview=el('taskSyncPreview'), reviews=el('taskReviewList'), docs=el('taskDocuments');
    let evidenceKey='',project='',root='',workspace='',tasks=[],selected=0,signature='',pending=null,scan=0,busy=false;
    function node(tag,text='') {const n=document.createElement(tag);n.textContent=text;return n;}
    function button(label,action) {
      const btn=node('button',label);btn.type='button';btn.className='btn btn-xs btn-outline';
      const owner=project,base=root;
      btn.onclick=()=>{if(btn.isConnected && project===owner && root===base)action();};
      return btn;
    }
    let run=null,runKey='',sending=false,stopping=false;
    const warn=msg=>global.showToast?.(msg,'warning');
    function open(path,line=1,column=1) {
      if (workspace!==global.ZanEditor?.workspaceRoot())return warn('请等待编辑器切换到当前工程');
      if (global.ZanEditor?.isFileUnsettled(path)) warn('编辑器中有未保存或冲突的内容，请核对当前位置');
      global.ZanEditor?.openFile(path,line,column);
    }
    const acceptance=el('taskAcceptance'),caption=acceptance.querySelector('summary'),body=acceptance.querySelector('div');
    let focusTask=null,checkKey='',checkSeq=0;
    const checkTitle=()=>`逐条核对需求 · ${focusTask?.id||''}`;
    const dirty=task=>trackedFiles(task).some(path=>global.ZanEditor?.isFileUnsettled(path));
    // Keep the matrix lazy. Project paths originate from the selected task's
    // recorded inputs. Jump to a unique read or to its explicit declaration.
    function renderConnections(content,files,connections,accepted,incomplete) {
      if(!files.length)return;
      const group=node('details'),byPath=new Map();group.className='task-connections';
      for(const file of files)byPath.set(file.path,{...file,links:[],entry:false});
      for(const {test,inputs} of connections) {
        const entry=byPath.get(test);
        if(!entry||entry.missing)continue;
        entry.entry=true;
        for(const input of inputs)byPath.get(input.path)?.links.push({...input,test});
      }
      const gap=f=>f.missing||(!f.entry&&!f.links.length);
      const rows=[...byPath.values()].sort((a,b)=>Number(gap(b))-Number(gap(a))||a.group.localeCompare(b.group));
      const count=rows.filter(gap).length;
      group.append(node('summary',`跨层核对 · ${rows.length} 个文件`+(incomplete?' · 未查完':count?` · ${count} 个缺少直接关联`:'')));
      group.ontoggle=()=>{
        if(!group.open||group.childElementCount>1||!group.isConnected)return;
        group.append(node('p',accepted?'按路径分类，点击测试位置查看声明或读取代码。编译或读取仍需核对业务断言。':'仅列出已记录的文件和当前声明，需重新核对执行结果。'));
        for(const f of rows) {
          const row=node('div',f.group+' · ');
          row.append(f.missing?node('span',f.path+' · 缺失或无法读取'):button(f.path,()=>open(f.path)));
          if(!f.missing&&gap(f))row.append(node('span',incomplete?'待核对':'未确认直接测试关联'));
          if(f.entry)row.append(node('small',accepted?'入口运行通过':'测试入口'));
          const add=link=>{
            const label=link.read?(accepted?'运行时读取':'声明读取'):(accepted?'编译链接':'声明源码');
            const line=link.readLine||link.line;
            const target=button(`${label} · ${link.test}:${line}`,()=>open(link.test,line));
            target.title=link.readLine?`跳转到读取代码，资源声明在第 ${link.line} 行`:`跳转到 ${link.test} 中的 ${link.read?'zan-test-input':'zan-test-source'} 声明`;
            row.append(target);
          };
          f.links.slice(0,3).forEach(add);
          if(f.links.length>3) {
            const more=button(`另 ${f.links.length-3} 个测试`,()=>{const prev=more.previousElementSibling;more.remove();f.links.slice(3).forEach(add);prev.nextElementSibling.focus();});
            row.append(more);
          }
          group.append(row);
        }
      };
      content.append(group);
    }
    function renderCriteria(task,criteria,claims,skipped,total,warnings,locations,files,connections) {
      const groups=criteria.map(()=>[]),stale=[],counts=new Map();
      for(const text of criteria)counts.set(text,(counts.get(text)||0)+1);
      for(const ref of claims) {
        if(ref.index<0)stale.push(ref);
        else groups[ref.index]?.push(ref);
      }
      const linked=groups.filter(group=>group.length).length;
      caption.textContent=`${checkTitle()} · ${linked}/${criteria.length} 有标记`+
        (stale.length?` · ${stale.length} 处不匹配`:'')+(warnings.length?` · ${new Set(warnings.map(w=>w.path)).size} 份测试需核对`:'')+(skipped.length?' · 未查完':'');
      const checked=claims.filter(ref=>ref.check&&ref.index>=0);
      const accepted=!task.review&&!dirty(task)&&['suite','targeted'].includes(task.evidenceKind);
      const verified=ref=>accepted&&ref.reached===true;
      const refs=ref=>{
        const bound=ref.check&&ref.conditionLine>0&&ref.index>=0;
        const line=bound?ref.conditionLine:ref.line;
        const link=button(`${ref.check?ref.check+' · ':''}${ref.path}:${line}`,()=>open(ref.path,line));
        if(bound)link.title=`${verified(ref)?'上次验收已执行':'尚未确认执行'} · 跳转到 ${ref.check} 的断言，标记在第 ${ref.line} 行`;
        return link;
      };
      const content=document.createDocumentFragment();
      const status=task.review?'任务待复核':({suite:'上次完整测试通过',targeted:'上次关联复测通过',manual:'人工保留'})[task.evidenceKind]||'未记录测试通过';
      content.append(node('p',`${status}。标记只说明关联，请核对测试断言。`));
      if(checked.length) {
        const reached=checked.filter(verified).length;
        content.append(node('p',reached?`上次验收已执行 ${reached}/${checked.length} 条标记断言。`:`${checked.length} 条标记断言尚未确认执行。`));
      }
      if(!total)content.append(node('p','暂无可核对的测试入口。完整验收后可查看关联。'));
      if(skipped.length)content.append(node('p',`${skipped.length} 份测试已变化或无法读取，请同步后重试。`));
      if(dirty(task))content.append(node('p','关联文件有未保存内容或冲突，以下仅供核对磁盘版本。'));
      for(const warning of warnings) {
        const issue=node('div');issue.className='task-review';
        issue.append(node('span',warning.message),refs(warning));content.append(issue);
      }
      for(const ref of stale) {
        const issue=node('div');issue.className='task-review';
        issue.append(node('span',`${ref.index===-2?'需求重名':'原需求不匹配'} · ${ref.text||'缺少原文'}`),refs(ref));content.append(issue);
      }
      renderConnections(content,files,connections,accepted,!!(skipped.length||task.evidenceLimited||connections.length<total));
      if(locations.length) {
        const group=node('details');
        group.append(node('summary',`查看断言位置 · ${locations.length} 份测试`));
        group.ontoggle=()=>{
          if(!group.open||group.childElementCount>1||!group.isConnected)return;
          group.append(node('p','以下按文件列出静态识别的位置。一个文件可能包含其他需求的断言。'));
          for(const file of locations) {
            const row=node('div',file.path);
            for(const line of file.lines) {
              const link=button(`第 ${line} 行`,()=>open(file.path,line));
              link.title=`${file.path}:${line}`;row.append(link);
            }
            if(!file.lines.length)row.append(node('span',' · 未识别，请人工核对'));
            if(file.more)row.append(node('span','仅列前 16 处'));
            group.append(row);
          }
        };
        content.append(group);
      }
      const mode=node('select'),label=node('label','复制格式 '),hint=node('p');
      const used=new Set(claims.map(ref=>ref.check).filter(Boolean));
      const identifier=(name,text)=>{const opt=node('option',text);opt.value=name;mode.append(opt);};
      identifier('','文件头标记');identifier('+','新断言标记');
      for(const name of new Set(stale.map(ref=>ref.check).filter(Boolean)))identifier(name,`更新断言 · ${name}`);
      const copies=[];
      mode.onchange=()=>{
        hint.hidden=!mode.value;
        hint.textContent=mode.value==='+'?'放在独立断言的上一行。同一文件内请使用不同的短名。':'请核对原需求，只替换对应的标记行并保留短名。';
        for(const update of copies)update();
      };
      mode.onchange();label.append(mode);content.append(label,hint);
      const list=node('ol');
      function rowFor(text,index) {
        const row=node('li'),links=groups[index],duplicate=counts.get(text)>1;
        row.append(node('div',text));
        if(duplicate)row.append(node('span','需求重名，请在清单中区分'));
        else {
          for(const ref of links)row.append(refs(ref));
          if(!links.length)row.append(node('span',skipped.length?'待核对':'未标注'));
          let name=`check${index+1}`;
          for(let i=2;used.has(name);i++)name=`check${index+1}_${i}`;
          const copy=button('复制测试标记',async()=>{
            const marker=copy.title,format=mode.value;
            try {
              await navigator.clipboard.writeText(marker);
              if(row.isConnected)global.showToast?.(format?(format==='+'?'粘贴到对应断言的正上方':'请替换对应的旧标记并核对断言'):'粘贴到测试文件头部，放在第一行代码之前');
            } catch {
              if(!row.isConnected||copy.title!==marker)return;
              const field=row.querySelector('textarea')||node('textarea');
              field.value=marker;field.readOnly=true;row.append(field);field.select();
            }
          });
          function update() {
            copy.textContent=mode.value?'复制断言标记':'复制测试标记';
            copy.title=mode.value?`// zan-check: ${task.id} ${mode.value==='+'?name:mode.value} ${text}`:`// zan-accept: ${task.id} ${text}`;
            row.querySelector('textarea')?.remove();
          }
          copies.push(update);update();row.append(copy);
        }
        return row;
      }
      let cursor=0;
      function appendPage() {
        const end=Math.min(cursor+32,criteria.length);
        for(;cursor<end;cursor++)list.append(rowFor(criteria[cursor],cursor));
        more.hidden=cursor===criteria.length;
        more.textContent=`继续查看需求（${cursor}/${criteria.length}）`;
      }
      const more=button('继续查看需求',()=>{
        const first=cursor;appendPage();
        const target=list.children[first];target.tabIndex=-1;target.focus();
      });
      appendPage();
      content.append(list);if(!more.hidden)content.append(more);
      content.append(button('刷新测试标记',inspectCriteria));body.replaceChildren(content);
    }
    async function inspectCriteria() {
      const seq=++checkSeq,task=focusTask,editor=global.ZanEditor;
      if(!task||!panel.open||!acceptance.open)return;
      const label=checkTitle();caption.textContent=label;
      if(notice.textContent||editor?.isFileUnsettled('TASKS.md')||workspace!==editor?.workspaceRoot()) {
        body.replaceChildren(node('p','请先保存并同步当前工程的 TASKS.md。'),button('重试',inspectCriteria));return;
      }
      const valid=()=>seq===checkSeq&&panel.open&&acceptance.open&&workspace===editor?.workspaceRoot();
      const status=node('p','正在核对任务记录…');status.setAttribute('role','status');body.replaceChildren(status);
      const claims=[],skipped=[],warnings=[],locations=[],connections=[];
      let offset=0,criteria,total,files=[];
      try {
        do {
          const req={project,root,id:task.numericId,version:task.reviewVersion,revision:String(task.updatedAtMs),offset};
          const res=await rpc('dispatchAction','inspect_task_acceptance:'+JSON.stringify(req));
          if(!valid())return;
          if(!res?.ok)throw Error(res?.error||'读取失败');
          if(!offset){criteria=res.criteria;total=res.total;files=res.files||[];}
          if(total!==res.total||!Array.isArray(criteria)||!Number.isInteger(res.next)||
             (res.next!==-1&&(res.next<=offset||res.next>=total)))throw Error('任务记录已变化');
          connections.push(...(res.connections||[]));
          locations.push(...(res.locations||[]));
          warnings.push(...(res.warnings||[]));
          claims.push(...res.claims);skipped.push(...res.skipped);offset=res.next;
          if(offset!==-1)status.textContent=`正在核对 ${offset}/${total} 份测试`;
        } while(offset!==-1);
        renderCriteria(task,criteria,claims,skipped,total,warnings,locations,files,connections);
      } catch(error) {
        if(valid())body.replaceChildren(node('p',error.message||'核对失败'),button('重试',inspectCriteria));
      }
    }
    function trackCriteria(active,switched) {
      const task=active?.numericId===selected&&selected>0?active:null;
      const key=task?JSON.stringify([task.numericId,task.updatedAtMs,task.reviewVersion,task.requirements,task.title,task.state,
        task.evidenceKind,notice.textContent,workspace,!!global.ZanEditor?.isFileUnsettled('TASKS.md'),dirty(task)]):'';
      if(!switched&&key===checkKey)return;
      if(switched||!task)acceptance.open=false;
      checkKey=key;focusTask=task;checkSeq++;acceptance.hidden=!task;body.replaceChildren();
      caption.textContent=checkTitle();
      if(task&&panel.open&&acceptance.open)inspectCriteria();
    }
    acceptance.ontoggle=inspectCriteria;
    function affected() {
      const ids=new Set(pending?.rows.map(r=>r.id));
      const targets=tasks.filter(t=>ids.has(t.numericId)||t.review);
      return targets.length?targets:tasks.filter(t=>t.numericId===selected);
    }
    async function propose(path,digest,block,valid) {
      const editor=global.ZanEditor,base=editor?.workspaceRoot();
      const current=()=>valid() && !pending && !notice.textContent && !editor.isFileUnsettled(path) && !editor.isFileUnsettled('TASKS.md');
      if(!current())return warn('请先保存并同步，再刷新关联文档');
      const disk=await rpc('wb_index_sources',{rootPath:base,documents:true,files:[{path,digest}]});
      if(!current() || !disk?.ok || disk.items?.[0]?.digest!==digest)return warn('文档已变化，请刷新关联文档');
      try {
        const result=await editor.workflowEdit({op:'replace',path,find:block.find,text:block.text},current,true);
        global.showToast?.(result,'success');
      } catch(e) {warn(e.message);}
    }
    let scanJob;
    function stopScan() {
      scan++;
      scanJob?.stop();scanJob=null;
      docs.replaceChildren();
    }
    async function documents() {
      stopScan();
      const ticket=scan, editor=global.ZanEditor, base=editor?.workspaceRoot(), targets=affected();
      const valid=()=>ticket===scan && panel.open && base===editor?.workspaceRoot();
      if (!targets.length || !base || base!==workspace) return;
      const status=node('p','正在查找关联文档…');
      const active=targets.find(t=>t.numericId===selected);
      if (active&&!pending&&!notice.textContent) {
        const copy=button(`复制 ${active.id} 需求段`,async()=>{
          const block=taskBlock(active);
          try {
            await navigator.clipboard.writeText(block);
            global.showToast?.('粘贴到 Markdown 独立段落，保存后可在这里核对更新');
          } catch {
            if(!valid() || !copy.isConnected)return;
            const field=node('textarea');field.value=block;field.readOnly=true;docs.prepend(field);field.select();
          }
        });
        copy.title='粘贴到 Markdown 后可单独核对和更新这一段';docs.append(copy);
      }
      docs.append(status);
      const inputs=targets.map(({numericId,id,writeFiles,evidenceFiles,title,requirements})=>({numericId,id,writeFiles,evidenceFiles,title,requirements}));
      const parser=scanJob=global.ZanMarkdown.background();
      try {
        const list=await rpc('wb_list_files',{});
        if (!valid()) return;
        if(!list?.ok || base!==list.rootPath){status.textContent='无法读取当前工程，请刷新';return;}
        const all=list.files.filter(f=>/\.(?:md|markdown)$/i.test(f.path) && !/^tasks\.md$/i.test(f.path));
        const files=all.slice(0,512);
        let count=0,aligned=0,outdated=0,skipped=all.length-files.length,bytes=0,i=0;
        while (i<files.length && bytes<4194304 && count<60) {
          const batch=files.slice(i,i+24).map(({path})=>({path}));
          const result=await rpc('wb_index_sources',{rootPath:base,documents:true,files:batch});
          if(!valid())return;
          if(!result?.ok || !result.items?.length)break;
          const sources=result.items.map(file=>file.ok && typeof file.content==='string' && !editor.isFileUnsettled(file.path)?file.content:null);
          const hits=await parser.run({sources,targets:i===0?inputs:undefined,review:!pending&&!notice.textContent});
          if(!valid())return;
          for(const [index,file] of result.items.entries()) {
            const path=file.path;
            if(path!==files[i]?.path){status.textContent='工程清单已变化，请刷新';return;}
            i++;
            if(sources[index]===null || editor.isFileUnsettled(path)){skipped++;continue;}
            bytes+=file.content.length;
            if(!hits[index])continue;
            const {hit,blocks}=hits[index];
            count++;
            const link=button(`${path}:${hit.line} · ${hit.label}`,()=>open(path,hit.line,hit.column));
            link.classList.add('task-doc-link');docs.append(link);
            if(!pending && !notice.textContent) {
              const digest=file.digest;
              for(const block of blocks) {
                if(block.aligned)aligned++;else outdated++;
                if(block.aligned)docs.append(node('p',`${block.id} 需求段一致`));
                else if(block.manual)docs.append(node('p',`${block.id} 需求段不同，内容较长，请手动核对`));
                else docs.append(button(`预览更新 ${block.id} 需求段`,()=>propose(path,digest,block,valid)));
              }
            }
            if(count>=60)break;
          }
          status.textContent=`已检查 ${i}/${all.length} 份文档`;
          await new Promise(resolve=>setTimeout(resolve,0));
          if(!valid())return;
        }
        skipped+=files.length-i;
        status.textContent=`${targets.length===1?targets[0].id:'关联任务'} · ${count} 份文档提及任务编号或关联路径。仅供核对`+
          (aligned+outdated?` · 需求段 ${aligned} 份一致，${outdated} 份待更新`:'')+
          (skipped?`，${skipped} 份未检查（未保存、读取失败或超出扫描范围）`:'');
      } catch {
        if(valid()) {
          status.textContent='关联文档检查中断，结果不完整。';
          docs.replaceChildren(status,button('重新检查',documents));
        }
      } finally {
        parser.stop();
        if(scanJob===parser)scanJob=null;
      }
    }
    function renderEvidence(active) {
      const box=el('taskEvidence'), totals=new Map();
      if(notice.textContent) {
        if(evidenceKey){evidenceKey='';box.replaceChildren();}
        return;
      }
      for(const t of tasks) if(t.state==='COMPLETED'&&!t.review) {
        const label=({suite:'测试通过',build:'仅构建',gate:'手动门禁',targeted:'关联复测通过',manual:'人工保留'})[t.evidenceKind]||'历史未核验';
        totals.set(label,(totals.get(label)||0)+1);
      }
      const summary=[...totals].map(([label,n])=>`${label} ${n}`).join(' · ');
      const current=active?.numericId===selected&&active.state==='COMPLETED'&&!active.review?active:null;
      const key=JSON.stringify([project,root,summary,current?.id,current?.evidenceKind,current?.evidenceFiles,current?.evidenceLimited]);
      if(key===evidenceKey)return;
      evidenceKey=key;box.replaceChildren();
      if(summary)box.append(node('p',summary));
      if(!current)return;
      const paths=current.evidenceFiles||[];
      const detail=({suite:'测试通过，直接链接不保证行为覆盖',build:'仅构建通过，未验证行为',gate:'手动门禁通过，未确认测试覆盖',targeted:'关联测试通过，已人工确认需求',manual:'人工保留，未重新验收'})[current.evidenceKind]||'历史未核验';
      box.append(node('p',`${current.id} · ${detail}`));
      if(paths.length) {
        const group=node('details');
        group.append(node('summary',`跟踪 ${paths.length} 个文件的磁盘版本`));
        for(const path of paths)group.append(button(path,()=>open(path)));
        box.append(group);
      }
      if(current.evidenceLimited||!paths.length)box.append(node('p',paths.length?'部分文件超出跟踪范围':'没有可核对的文件版本'));
    }
    async function recheck(task,stop=false) {
      if(stop?stopping:sending||busy)return;
      const owner=project,base=root;
      if(!stop) {
        if(workspace!==global.ZanEditor?.workspaceRoot())return warn('请等待编辑器切换到当前工程');
        if(notice.textContent||global.ZanEditor.isFileUnsettled('TASKS.md'))return warn('请先保存并同步 TASKS.md');
        if(trackedFiles(task).some(path=>global.ZanEditor.isFileUnsettled(path)))return warn('请先保存或处理关联文件的外部修改');
      }
      const options=stop?{mode:'stop',id:run.id,ticket:run.ticket}:
        {mode:'start',id:task.numericId,version:task.reviewVersion,entries:task.testEntries.join('\n')};
      if(stop)stopping=true;else sending=true;
      try {
        const res=await rpc('dispatchAction','recheck_task:'+JSON.stringify({project,root,...options}));
        if(project!==owner||root!==base)return;
        if(!res?.ok)warn(res?.error||'复测请求未完成');
        await refresh('poll');
      } catch {if(project===owner&&root===base)warn('无法获取复测进度，请刷新');}
      finally {if(stop)stopping=false;else sending=false;}
    }
    function waitingFor(task,byId,affected) {
      const wait=new Set();
      for(const raw of (task?.dependencies||'').split(',')) {
        if(!raw.trim())continue;
        const id=Number(raw.trim().replace(/^T-/i,'')),parent=byId.get(id);
        if(!parent||parent.state!=='COMPLETED'||parent.review||affected?.has(id))wait.add(parent?.id||raw.trim());
      }
      return [...wait].join('、');
    }
    function regressionDetails(entry,plan) {
      if(plan.skipped) {
        entry.append(node('p',`超出预览上限，未分析标记。已记录 ${plan.count} 个可复测入口。`));return;
      }
      const summary=[`回归检查 · ${plan.count} 个入口`];
      if(plan.priority)summary.push(`${plan.priority} 个优先`);
      if(plan.missing)summary.push(`${plan.missing} 条无匹配`);
      const group=node('details');group.className='task-regression';
      group.append(node('summary',summary.join(' · ')));
      if(!plan.count)entry.append(node('p',plan.limited?'验收记录超限，请完整验收。':'没有可复测的入口，请安排完整验收。'));
      group.ontoggle=()=>{
        if(!group.open||group.childElementCount>1||!group.isConnected)return;
        if(plan.added!=null)group.append(node('p',`按需求原文比对，新增 ${plan.added} 条，移除 ${plan.removed} 条。`));
        if(plan.ambiguous)group.append(node('p',`${plan.ambiguous} 条需求重名，请先区分。`));
        if(plan.missing) {
          const gaps=node('ul');
          for(const text of plan.gaps)gaps.append(node('li',text));
          group.append(node('p','未匹配到历史标记'+(plan.missing>plan.gaps.length?'（仅列前 6 条）':'')),gaps);
        }
        for(const test of [...plan.tests].sort((a,b)=>Number(!a.stale)-Number(!b.stale))) {
          const item=node('div');
          const label=test.stale?`优先核对 · ${test.stale} 个旧标记不匹配`+(test.example?`，如「${test.example}」`:''):
            test.marked?'历史标记仍匹配':'没有历史标记';
          item.append(button(test.path,()=>open(test.path)),node('span',label));group.append(item);
        }
      };
      entry.append(group);
    }
    function renderPreview(byId) {
      const affected=new Set(pending.rows.filter(r=>r.regression).map(r=>r.id));
      const plans=pending.rows.map(r=>r.regression).filter(Boolean);
      preview.append(node('strong',`将同步 ${pending.rows.length} 项`),node('p','从文档读取标题和需求，以本地进度更新标记。'));
      if(plans.length) {
        const total=plans.reduce((sum,p)=>sum+p.count,0),unknown=plans.filter(p=>p.skipped).length;
        preview.append(node('p',`${plans.length} 项待复核 · 按任务计 ${total} 个测试入口`+(unknown?` · ${unknown} 项未分析标记`:'')+
          '。历史标记仅供定位。应用后需手动启动复测，托管不会自动重跑。'));
      }
      let cursor=0;
      const more=button('继续查看',()=>appendPage(true));
      function appendPage(focus=false) {
        const end=Math.min(cursor+32,pending.rows.length);
        let first;
        for(;cursor<end;cursor++) {
          const row=pending.rows[cursor],entry=node('div'),task=byId.get(row.id);
          const label=`${task?.id||row.id} · ${row.reason}`;
          entry.append(row.line?button(label,()=>open('TASKS.md',row.line)):node('span',label));
          if(row.before!=null)entry.append(node('pre',`原需求\n${row.before}\n\n新需求\n${row.after}`));
          if(row.regression) {
            const wait=waitingFor(task,byId,affected);
            if(wait)entry.append(node('p',`先完成并复核 ${wait}`));
            regressionDetails(entry,row.regression);
          }
          preview.insertBefore(entry,more);first??=entry;
        }
        more.hidden=cursor===pending.rows.length;
        more.textContent=`继续查看（${cursor}/${pending.rows.length}）`;
        if(focus&&first){first.tabIndex=-1;first.focus();}
      }
      preview.append(more);appendPage();
      if(run?.state!=='running')preview.append(button('应用并保留进度',()=>request('apply',{token:pending.token})),button('取消',()=>{pending=null;renderRows();documents();}));
    }
    let renderedPreview=null;
    function renderRows() {
      if(pending&&renderedPreview===pending)return;
      renderedPreview=pending;
      preview.replaceChildren();reviews.replaceChildren();
      const byId=new Map(tasks.map(task=>[task.numericId,task]));
      const running=run?.state==='running';
      if(running) {
        const progress=node('div');progress.setAttribute('role','status');
        progress.append(node('span',`任务 #${run.id} · ${run.message}`),button('停止复测',()=>recheck(null,true)));
        reviews.append(progress);
      }
      if(pending) {
        renderPreview(byId);
        return;
      }
      const queue=tasks.filter(t=>t.review);
      const activeIndex=queue.findIndex(t=>t.numericId===run?.id);
      if(activeIndex>=24)queue.unshift(...queue.splice(activeIndex,1));
      let cursor=0;
      const more=button('继续查看待复核任务',()=>appendPage(true));
      function appendPage(focus=false) {
        const end=Math.min(cursor+24,queue.length);
        const first=cursor;
        for(;cursor<end;cursor++)reviews.insertBefore(reviewEntry(queue[cursor]),more);
        more.hidden=cursor===queue.length;
        more.textContent=`继续查看待复核任务（${cursor}/${queue.length}）`;
        if(focus)reviews.children[first+(running?1:0)]?.querySelector('button')?.focus();
      }
      function reviewEntry(task) {
        const entry=node('div'),options={id:task.numericId,version:task.reviewVersion};
        entry.append(button(`${task.id} ${task.title}`,()=>global.selectDagTask(task.numericId)),node('p',task.review));
        const wait=waitingFor(task,byId);
        if(wait)entry.append(node('p',`先完成并复核 ${wait}`));
        const testPaths=task.testEntries||[];
        if(task.state==='COMPLETED'&&!testPaths.length)entry.append(node('p',task.evidenceLimited?'验收记录超限，请完整验收。':'没有可复测的入口，请安排完整验收。'));
        const paths=trackedFiles(task);
        const files=paths.length>8?node('details'):entry;
        if(files!==entry) {
          files.append(node('summary',`关联文件 ${paths.length} · 测试入口 ${testPaths.length}`));entry.append(files);
          files.ontoggle=()=>{if(files.open&&files.childElementCount===1)showPaths();};
        } else showPaths();
        function showPaths() {for(const path of paths) {
          const link=button(path,()=>open(path));
          if(testPaths.includes(path)) {link.title='本次将运行的测试入口';link.classList.add('task-test-file');}
          files.append(link);
        }}
        if(notice.textContent)return entry;
        const result=!running&&run?.id===task.numericId&&run.version===task.reviewVersion?run:null;
        if(result) {
          const status=node('p',result.message);status.setAttribute('role','status');entry.append(status);
          if(result.failure) {
            entry.append(button('打开失败测试 · '+result.failure,()=>open(result.failure,result.failureLine||1)));
            if(result.output)entry.append(node('pre',result.output));
          }
        }
        const actions=node('div');
        if(!running) {
          if(task.state==='COMPLETED'&&testPaths.length) {
            const again=button(`运行关联测试 (${testPaths.length})`,()=>recheck(task));
            again.disabled=!!wait;
            again.title=wait?`先完成并复核 ${wait}`:'仅运行以下磁盘测试，旧标记不匹配的入口优先，不调用模型\n'+testPaths.join('\n');actions.append(again);
          }
          if(!wait||task.state!=='COMPLETED') {
            if(result?.state==='passed')actions.append(button('已核对需求，确认复测结果',()=>request('confirm',{...options,testedRun:result.ticket})));
            else if(result?.state==='failed'&&result.wordingReview)actions.append(button('核对断言后人工保留',()=>{
              if(global.confirm('请先核对新需求、实际输入和预期结果。确认后记为人工保留，不计为复测通过。'))request('confirm',options);
            }));
            else if(result?.state!=='failed')actions.append(button(task.state==='COMPLETED'?'仍有效，保留完成':'已核对，保留状态',()=>request('confirm',options)));
          }
          if(['COMPLETED','FAILED'].includes(task.state))actions.append(button('重新排队',()=>request('retry',options)));
        }
        entry.append(actions);return entry;
      }
      if(queue.length){reviews.append(more);appendPage();}
    }
    async function request(mode='preview',options={}) {
      if(busy)return;
      if(run?.state==='running')return warn('请先停止或等待任务复测结束');
      if(global.ZanEditor?.isFileUnsettled('TASKS.md'))return warn('请先保存或处理 TASKS.md 的外部修改');
      if(mode==='confirm') {
        const task=tasks.find(t=>t.numericId===options.id);
        if(task&&trackedFiles(task).some(path=>global.ZanEditor?.isFileUnsettled(path)))return warn('请先保存或处理关联文件的外部修改');
      }
      const owner=project,base=root;
      busy=true;sync.disabled=true;sync.textContent='核对中';
      try {
        const res=await rpc('dispatchAction','sync_tasks_md:'+JSON.stringify({project,root,mode,...options}));
        if(owner!==project||base!==root)return;
        pending=res?.ok && res.rows?res:null;
        if(!res?.ok)warn(res?.error||'同步失败，请重试');
        else if (res.msg)global.showToast?.(res.msg,'success');
        if(pending||!res?.ok)panel.open=true;
        renderRows();
        if (pending) {panel.scrollTop=0;documents();}
        else if(!res?.ok){stopScan();}
        if (res?.ok&&!pending)global.ZanEditor?.refreshTaskDocument?.();
        await refresh();
      } finally {busy=false;sync.disabled=false;sync.textContent='同步';}
    }
    sync.onclick=()=>request();
    el('openTasksDocument').onclick=()=>open('TASKS.md');
    el('findTaskDocuments').onclick=documents;
    panel.ontoggle=()=>{
      if(panel.open){if(!docs.childElementCount)documents();if(acceptance.open)inspectCriteria();}
      else {stopScan();checkSeq++;body.replaceChildren();}
    };
    return function render(data) {
      const switched=project!==data.activeProjectId||root!==data.activeProjectRoot;
      if(switched){panel.open=false;pending=null;stopScan();signature='';}
      project=data.activeProjectId;root=data.activeProjectRoot;workspace=data.taskWorkspace;tasks=data.tasks||[];
      const id=data.activeSession?.taskId||0,changed=selected!==id;selected=id;
      if(data.activeTask?.numericId===selected&&data.activeTask.evidenceFiles) {
        tasks=tasks.map(t=>t.numericId===selected?{...t,evidenceFiles:data.activeTask.evidenceFiles}:t);
      }
      const statusChanged=notice.textContent!==(data.taskSyncNotice||'');
      if(statusChanged)notice.textContent=data.taskSyncNotice||'';
      renderEvidence(data.activeTask);
      const counts=['进度与文档'];
      if(data.taskSyncNotice)counts.push('待同步');
      else counts.push(`${tasks.filter(t=>!t.review&&t.state==='COMPLETED').length}/${tasks.length} 完成`);
      for(const [label,test] of [['执行中',t=>t.state==='RUNNING'],['待复核',t=>t.review],['失败',t=>!t.review&&t.state==='FAILED'],['阻塞',t=>!t.review&&t.state==='BLOCKED']]){
        const n=tasks.filter(test).length;if(n)counts.push(`${n} ${label}`);
      }
      trackCriteria(data.activeTask,switched);
      if(data.taskRecheck?.state==='running')counts.push('复测中');
      const text=counts.join(' · ');
      if(summary.textContent!==text)summary.textContent=text;
      panel.classList.toggle('attention',!!data.taskSyncNotice||tasks.some(t=>t.review));
      run=data.taskRecheck||null;
      const running=run?.state==='running';
      const key=JSON.stringify(running?[run.state,run.ticket]:run),newRun=key!==runKey;runKey=key;
      const next=JSON.stringify(tasks.map(t=>[t.numericId,t.reviewVersion,t.review,t.writeFiles,t.title,t.requirements,t.evidenceKind,t.evidenceLimited,t.evidenceFiles,t.testEntries,t.dependencies,(t.state==='COMPLETED'||t.review)?t.state:'']));
      if(next!==signature){signature=next;renderRows();if(panel.open)documents();}
      else {
        if(newRun||(statusChanged&&!running))renderRows();
        else if(running) {
          const progress=reviews.querySelector('[role="status"] span'),text=`任务 #${run.id} · ${run.message}`;
          if(progress&&progress.textContent!==text)progress.textContent=text;
        }
        if((changed||statusChanged)&&!pending&&panel.open)documents();
      }
    };
  }
  global.ZanTaskTracking={create,matchDocuments,taskBlock,linkedBlocks};
})(typeof window==='undefined'?globalThis:window);
