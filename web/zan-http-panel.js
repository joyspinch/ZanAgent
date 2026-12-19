(function(global) {
  const el=id=>document.getElementById(id), dialog=el('httpPanel'), list=el('httpList'), detail=el('httpDetail');
  const {labels,sites,dependencies,location,version,eligible,evidence,fileKey,linkLabel}=global.ZanHttpReview;
  const review=global.ZanHttpReview.create(), track=el('httpTrack');
  let active='', level, change, generation=0, cache=new Map(), routes=[], selected='', partial=false;
  const supported=p=>['zan.proj','package.json'].includes(p.manifest);
  function node(tag,text,cls) {
    const n=document.createElement(tag);
    if (text!=null) n.textContent=text;
    if (cls) n.className=cls;
    return n;
  }
  function setWorkspace(root,next,switchProject) {
    change=switchProject;
    if (root!==active || level?.root!==next?.root || JSON.stringify(level?.projects)!==JSON.stringify(next?.projects)) {
      generation++;
      stopParser();
      if (dialog.open) dialog.close();
      if (level?.root!==next?.root) { cache.clear(); review.clear(); selected=''; routes=[]; }
      active=root;
      level=next;
      const hidden=!level?.projects.some(supported);
      el('btnHttpRefs').hidden=el('mapHttpRefs').hidden=hidden;
    }
  }
  const rpc=(path,directory,extra)=>global.zan.invoke('wb_solution_sources',{root:level.root,expectedRoot:active,path,directory,reviewLinks:true,...extra});
  const current=id=>id===generation && dialog.open && active===global.ZanEditor.workspaceRoot();
  const hint=text=>{el('httpHint').textContent=text};
  const analysisHint=()=>hint(partial?'结果不完整，未匹配项需手动核对。':'按方法和字面量路径匹配，未核实主机、代理或运行时路由。');
  function actions(route) {
    const tracked=route && review.status(route,partial);
    track.disabled=!route;
    track.textContent=tracked?'取消跟踪':'跟踪接口';
    track.setAttribute('aria-pressed',String(!!tracked));
    el('httpAi').disabled=!route || route.state==='lost';
  }
  async function fingerprint(source) {
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  }
  // `only` bypasses the directory stamp cache, even for same-size, same-time edits.
  async function readSource(site) {
    const slash=site.path.lastIndexOf('/'), only=site.path.slice(slash+1);
    const data=await rpc(site.project,site.path.slice(0,Math.max(0,slash)),{only});
    if (!data?.ok || data.retry || data.skipped || !Array.isArray(data.files)) throw Error('read');
    if (!data.files.length) return null;
    const file=data.files[0];
    if (file.name!==only || typeof file.source!=='string') throw Error('source');
    return file.source;
  }
  // One outstanding batch at a time. Never fall back to parsing on the UI thread.
  let parser=null, cancelParse=null,renderId=0,filterVersion=0,fieldQuery='';
  function stopParser() {
    parser?.terminate(); parser=null;
    cancelParse?.(); cancelParse=null;
  }
  function parseBatch(data,output) {
    parser ??= new Worker('zan-http-worker.js');
    return new Promise(resolve=>{
      const worker=parser;
      const finish=value=>{
        clearTimeout(timer);
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        cancelParse=null;
        resolve(value);
      };
      const timer=setTimeout(stopParser,15000);
      cancelParse=()=>finish(null);
      worker.onmessage=e=>{
        if(worker!==parser)return;
        if(e.data?.chunk)output.push(...e.data.chunk);
        else finish(e.data);
      };
      worker.onerror=worker.onmessageerror=()=>{if(worker===parser)stopParser();};
      try { worker.postMessage(data); } catch { stopParser(); }
    });
  }
  async function scan(point,full=false) {
    checking=null;
    stopParser();
    const ticket=++generation;renderId++;
    list.replaceChildren(); detail.replaceChildren(); routes=[]; partial=false;
    actions(null);
    el('httpStats').textContent='索引中…';
    hint('仅读取本地源文件，关闭窗口可取消');
    const initialFilter=filterVersion;
    try {
      const index=await collect(()=>current(ticket),point,full,!full && review.hasCompleted());
      if (!current(ticket) || !index) return;
      publish(index);
      if (index.focus&&initialFilter===filterVersion) {
        selected=index.focus.key;
        fieldQuery='';
        el('httpQuery').value=index.focus.query;
      }
      analysisHint();
      await render();
    } catch {
      if(current(ticket)) {
        el('httpStats').textContent='分析未完成';
        hint('后台分析中断，请刷新重试。原有核对记录已保留。');
      }
    } finally { if (generation===ticket) stopParser(); }
  }
  function publish(index) {
    cache=index.cache;
    routes=review.reconcile(index.found);
    partial=index.partial;
    el('httpStats').textContent=index.stats;
  }
  // Global search opens frontend/src/page.js under the solution root. In
  // frontend itself the same tab is src/page.js. Never match a sibling by suffix.
  const pathKey=path=>path.replaceAll('\\','/').toLowerCase();
  function editorPath(project,path) {
    if (active===level.root) return project+'/'+path;
    return active===level.root+'/'+project ? path : null;
  }
  function editorBuffers() {
    const edits=new Map();
    for (const [path,text] of global.ZanEditor.httpBuffers()) edits.set(pathKey(path),text);
    return edits;
  }
  function sourcePoint(point) {
    if (!point?.path) return;
    const key=pathKey(point.path);
    for (const p of level.projects) {
      if (!supported(p)) continue;
      const prefix=editorPath(p.path,'');
      if (prefix!==null && key.startsWith(pathKey(prefix)))
        return {...point,project:p.path,path:point.path.slice(prefix.length)};
    }
  }
  function unsettled(site) {
    const path=editorPath(site.project,site.path);
    return site.dirty || (path!==null && global.ZanEditor.isFileUnsettled(path));
  }
  // A previously unrelated open file may become a caller and be saved again
  // between two pages. Its dirty flag alone cannot detect that race.
  function bufferVersions(paths) {
    const prefix=(active+'/').toLowerCase(), versions=new Map();
    for (const model of global.monaco?.editor.getModels?.() || []) {
      const path=model.uri.fsPath.replaceAll('\\','/').replace(/^\/(?=[a-z]:\/)/i,'').toLowerCase();
      if (model.uri.scheme==='file' && path.startsWith(prefix) && /\.(zan|sql|[jt]sx?|vue|md|markdown)$/.test(path) &&
          (!paths || paths.has(path.slice(prefix.length))))
        versions.set(model,model.getVersionId());
    }
    return versions;
  }
  function sameBuffers(before,after) {
    if (before.size!==after.size) return false;
    for (const [key,value] of before) if (after.get(key)!==value) return false;
    return true;
  }
  function watchFiles(files) {
    const paths=new Set();
    for (const s of files) {
      const path=editorPath(s.project,s.path);
      if (path!==null) paths.add(pathKey(path));
    }
    if (!paths.size) return ()=>false;
    const versions=bufferVersions(paths);
    return ()=>!sameBuffers(versions,bufferVersions(paths));
  }
  // Walk the current directory pages, never the old cache keys. Missing entries
  // disappear from the new index, including whole subtrees. Publish only when live.
  async function collect(live,point,full,verify=false) {
    const next=new Map(),incomplete=new Set();
    const edits=editorBuffers(), versions=bufferVersions();
    const trackedUrls=review.paths(), trackedFiles=review.files();
    const queue=level.projects.filter(supported).map(p=>[p.path,'']);
    const byteLimit=32*1024*1024;
    let files=0, skipped=0, reused=0, bytes=0, pages=0, limited=false;
    work: for(let d=0;d<queue.length;d++) {
      const [project,directory]=queue[d];
      const key=project+'\n'+directory;
      if (next.has(key)) throw Error('duplicate directory');
      const prev=full?null:cache.get(key);
      const entries=new Map(), known=Object.create(null);
      for (const [name,entry] of prev || []) {
        const file=project+'\n'+(directory?directory+'/':'')+name;
        const local=editorPath(project,directory?directory+'/'+name:name);
        if (local!==null && edits.has(pathKey(local))) continue;
        if (verify) {
          if (entry.digest) known[name]=entry.digest;
        } else if (entry.stamp && !trackedFiles.has(file) && !entry.sites.some(s=>trackedUrls.has(s.url)))
          known[name]=entry.stamp;
      }
      next.set(key,entries);
      let offset=0, directoryVersion;
      do {
        if (!live()) return;
        if (++pages>512 || bytes>=byteLimit || files>=4096) { limited=true; break work; }
        let data;
        try {
          data=await rpc(project,directory,verify?
            {offset,verifyContent:true,knownDigests:known,directoryVersion}:{offset,known});
        } catch {}
        if (!live()) return;
        if (!data?.ok || data.retry || !Array.isArray(data.files) || !Array.isArray(data.directories) ||
            !Number.isInteger(data.next) || (data.next!==-1&&data.next<=offset) ||
            !Number.isInteger(data.bytes) || data.bytes<0 || !Number.isInteger(data.skipped)) {
          if (verify) throw Error('directory');
          incomplete.add(project); skipped++; break;
        }
        if (verify) {
          if (data.skipped || !Number.isSafeInteger(data.checkedBytes) || data.checkedBytes<data.bytes ||
              typeof data.directoryVersion!=='string' || !data.directoryVersion ||
              (offset && directoryVersion!==data.directoryVersion)) throw Error('incomplete directory');
          directoryVersion=data.directoryVersion;
        }
        if (data.skipped) incomplete.add(project);
        skipped+=data.skipped;
        bytes+=verify?data.checkedBytes:data.bytes;
        if (bytes>byteLimit) { limited=true; break work; }
        for(const name of data.directories) queue.push([project,directory?directory+'/'+name:name]);
        for(let at=0;at<data.files.length;at+=32) {
          const batch=[];
          for(const file of data.files.slice(at,at+32)) {
            if(files+batch.length>=4096){limited=true;break;}
            const path=directory?directory+'/'+file.name:file.name;
            const local=editorPath(project,path);
            const buffer=local===null?undefined:edits.get(pathKey(local));
            const cached=prev?.get(file.name);
            if (verify && !/^[0-9a-f]{64}$/.test(file.digest)) throw Error('missing digest');
            if(file.unchanged) {
              const token=verify?file.digest:file.stamp;
              if(!cached || !token || known[file.name]!==token || buffer!==undefined) throw Error('invalid cache hit');
              batch.push({name:file.name,cached});reused++;
            } else batch.push({...file,path,source:buffer??file.source,dirty:buffer!==undefined});
          }
          const result=await parseBatch({project,files:batch});
          if(!live())return;
          if(!result)throw Error('parse');
          skipped+=result.skipped;
          for(const [name,entry] of result.entries) {
            if(entries.has(name))throw Error('duplicate file');
            entries.set(name,entry??prev.get(name));
          }
          files+=result.entries.length;
          if(!verify)el('httpStats').textContent=`已分析 ${files} 个文件`;
          if(result.limited||limited){limited=true;break work;}
        }
        offset=data.next;
      } while (offset>=0);
    }
    if (!live()) return;
    if (verify && (limited||skipped)) throw Error('incomplete index');
    const found=[];
    const result=await parseBatch({incomplete,partial:limited,skipped,point:sourcePoint(point)},found);
    if(!live())return;
    if(!result?.done)throw Error('group');
    if (!sameBuffers(edits,editorBuffers()) || !sameBuffers(versions,bufferVersions()))
      throw Error('buffers changed');
    const stats=`${found.length} 组 · ${files} 个文件 · 复用 ${reused}`+(skipped?` · 跳过 ${skipped} 项`:'')+(limited?' · 达到分析上限':'');
    return {cache:next,found,stats,partial:limited||skipped>0,focus:result.focus};
  }
  let navigating=false;
  async function visit(site,route,field,model,comparison) {
    if (navigating) return;
    navigating=true;
    try { await navigate(site,route,field,model,comparison); }
    finally { navigating=false; }
  }
  async function navigate(site,route,field,model,comparison) {
    const id=generation, view=renderId, key=selected;
    const live=()=>current(id) && view===renderId && selected===key;
    const local=editorPath(site.project,site.path);
    const inBuffer=site.dirty && local!==null;
    const goal=inBuffer?active:level.root+'/'+site.project;
    const stale=()=>{
      if (selected===route.key && review.status(route,partial)) invalidateReview(route);
      hint('位置已变化，请刷新后重新选择。');
    };
    let source;
    // A database link also depends on the declaring model and the response expression.
    const linked=['model','database'].includes(site.role);
    {
      const checks=[site];
      if(site.anchor) {
        checks.push(site.anchor);
        if(route.servers.length===1)checks.push(route.servers[0]);
        if(site.anchor.role==='database')checks.push(...route.fields.rows.filter(r=>r.model?.database.includes(site.anchor)).map(r=>r.model));
      }
      if (comparison) {
        // A jump depends on the selected reader and its possible writer, not on
        // every client that happens to read the same key.
        checks.push(site.role==='server'?comparison.reads[0].site:comparison.candidate.write.site);
        if (comparison.candidate.model) checks.push(comparison.candidate.model);
      }
      if (linked) checks.push(route.servers[0]);
      if (site.role==='database') {
        checks.push(model,...model.database.filter(s=>s.label==='结果赋值' || s.slot));
      }
      const checked=new Set();
      const changed=watchFiles(checks), edits=editorBuffers();
      const valid=s=>{
        const path=editorPath(s.project,s.path);
        if (path===null) return !s.dirty;
        return s.dirty ? edits.has(pathKey(path)) : !global.ZanEditor.isFileUnsettled(path);
      };
      if (!checks.every(valid)) return stale();
      for (const s of checks) {
        const file=fileKey(s);
        if (checked.has(file)) continue;
        checked.add(file);
        let disk;
        try { disk=await readSource(s); } catch {
          if (live()) hint('暂时无法核验位置，请稍后重试。');
          return;
        }
        if (!live()) return;
        const text=s.dirty?edits.get(pathKey(editorPath(s.project,s.path))):disk;
        const ok=typeof text==='string' && await fingerprint(text)===s.digest;
        if (!live()) return;
        if (!ok) return stale();
        if (s===site) source=text;
      }
      if (changed() || !checks.every(valid) || !sameBuffers(edits,editorBuffers())) return stale();
    }
    if (goal!==active) {
      if (!await change('wb_set_project',{path:goal,expectedRoot:active})) {
        if (current(id)) hint('未切换项目，已保留当前位置。运行或调试时请先停止。');
        return;
      }
    }
    if (global.ZanEditor.workspaceRoot()!==goal) return;
    if (current(id)) dialog.close();
    else if (dialog.open) return;
    const target=field || site;
    // Reuse the dirty solution tab without triggering save-all or opening its disk twin.
    if (!await global.ZanEditor.openFile(inBuffer?local:site.path,target.line,target.column,false,tab=>
        global.ZanEditor.workspaceRoot()===goal && source===tab.content))
      global.showToast?.('目标文件已变化或无法打开，请刷新接口列表。','warning');
  }
  let checking=null;
  function cancelCheck() {
    if (!checking) return;
    stopParser();
    for (const box of checking.marks.values()) box.checked=box.indeterminate=false;
    analysisHint();
    checking=null;
  }
  function startCheck(route,kind) {
    const files=[...new Map(evidence(route).map(s=>[fileKey(s),s])).values()];
    const id=generation, job={kind,files,remaining:new Set(),marks:new Map()};
    job.live=()=>checking===job && current(id) && selected===route.key;
    // A save or undo can leave no dirty tab by the time the last page arrives.
    const changed=watchFiles(files);
    job.edited=()=>changed() || files.some(unsettled);
    checking=job;
    return job;
  }
  function invalidateReview(route) {
    cancelCheck();
    review.invalidate(route.key);
    for (const box of detail.querySelectorAll('.http-site input')) box.checked=box.indeterminate=false;
    updateProgress(route);
  }
  function toggleReview(route,site,box) {
    if (!box.isConnected || !current(generation) || selected!==route.key) return;
    if (checking && checking.kind!=='mark') cancelCheck();
    if (!box.checked) {
      // Undo is local, including a second click while the first is in flight.
      checking?.marks.delete(site);
      if (!checking?.marks.size) cancelCheck();
      review.mark(route,site,false);
      updateProgress(route);
      return;
    }
    box.indeterminate=true;
    if (!checking) {
      analysisHint();
      const job=startCheck(route,'mark');
      queueMicrotask(()=>verifyMarks(route,job));
    }
    checking.marks.set(site,box);
    // Share queued reads. Only files already requested before this click need another read.
    for (const s of checking.files) checking.remaining.add(s);
    updateProgress(route);
  }
  async function verifyMarks(route,job) {
    const {live}=job;
    if (!live()) return;
    const changed=message=>{
      invalidateReview(route);
      hint(message);
    };
    const edited='接口相关文件有编辑或磁盘冲突，请先处理并刷新后重新核对。';
    try {
      if (job.edited()) return changed(edited);
      do {
        let stale=false;
        for (const s of job.remaining) {
          job.remaining.delete(s);
          const source=await readSource(s);
          if (!live()) return;
          const digest=source===null?null:await fingerprint(source);
          if (!live()) return;
          // A changed file may no longer be a caller or a linked document.
          if (digest!==s.digest) { stale=true; job.remaining.clear(); break; }
        }
        if (job.edited()) return changed(edited);
        const status=review.status(route,partial);
        if (!stale && status.done+job.marks.size<status.count) break;
        const index=await collect(live,null,false,true);
        if (!live()) return;
        stopParser();
        if (job.edited()) return changed(edited);
        // An undo and a fresh click during the walk require a new snapshot.
        if (!job.remaining.size && !acceptIndex(route,job,index)) return;
        if (stale) return changed('文件在核验时发生变化，请重新核对。');
      } while(job.remaining.size);
    } catch {
      if (!live()) return;
      if (job.edited()) return changed(edited);
      cancelCheck();
      updateProgress(route);
      return hint('暂时无法核验相关文件，本次勾选未生效，请稍后重试。');
    }
    checking=null;
    for (const [site,box] of job.marks) {
      review.mark(route,site,true);
      box.indeterminate=false;
    }
    analysisHint();
    updateProgress(route);
  }
  function section(title,items,route,reviewing=false) {
    detail.append(node('h4',`${title} · ${items.length}`));
    const fill=start=>{
      for(const s of items.slice(start,start+60)) {
        const b=node('button');
        b.append(node('strong',s.label+(s.dirty?' · 未保存':'')),node('small',location(s)));
        b.onclick=()=>visit(s,route);
        if (reviewing) {
          const row=node('div',null,'http-site'), label=node('label','已核对'), box=node('input');
          box.type='checkbox'; box.checked=review.checked(route,s); box.disabled=!!s.dirty || dependencies(route).some(m=>m.dirty);
          box.setAttribute('aria-label',`已核对 ${location(s)}`);
          label.title=box.disabled?'请先保存文件和关联实体、数据库引用，刷新后再核对':'手动确认已核对这处代码';
          box.onchange=()=>toggleReview(route,s,box);
          label.prepend(box); row.append(b,label); detail.append(row);
        } else detail.append(b);
      }
      if (start+60<items.length) {
        const more=node('button','显示更多位置');
        more.onclick=()=>{more.remove(); fill(start+60)};
        detail.append(more);
      }
    };
    fill(0);
  }
  function describe(route) {
    const state=review.status(route,partial);
    if (route.state==='lost') return labels.lost+' · 待核对';
    return `${labels[route.state]} · ${route.servers.length} 个定义 · ${route.clients.length} 处请求`+
      (route.fields?.risks?` · ${route.fields.risks} 个字段待核对`:'')+
      (route.links?.some(s=>s.mismatch)?' · 文档字段待核对':'')+
      (state?` · ${state.pending?'待核对':'已核对'} ${state.done}/${state.count}`:'');
  }
  function updateProgress(route) {
    const item=list.querySelector('[aria-pressed="true"] small');
    if (item) item.textContent=describe(route);
    const status=review.status(route,partial), progress=el('httpProgress');
    if (!progress || !status) return;
    if (checking) {
      progress.textContent=checking.kind==='mark'?
        `已核对 ${status.done}/${status.count} 处 · 正在核验相关文件，可再次点击取消勾选`:'正在核验接口影响范围，关闭可取消';
      return;
    }
    const pending=new Set(sites(route).filter(s=>!review.checked(route,s)).map(s=>s.project));
    progress.textContent=(status.unverified?`待核验 · 保留 ${status.done}/${status.count} 处记录`:`已核对 ${status.done}/${status.count} 处`)+
      (status.changed?' · 接口或相关文件已变化，请重新核对':'')+
      (pending.size?' · 待核对项目 '+[...pending].slice(0,4).join('、')+(pending.size>4?` 等 ${pending.size} 个`:''):
       status.pending?' · 仍需核实匹配情况':' · 仍需联调验证');
    // Keep the last checkbox focused when a row stops matching the pending filter.
    if (el('httpFilter').value==='pending' && !status.pending) progress.textContent+=' · 切换筛选后移出待核对';
  }
  function acceptIndex(route,job,index) {
    const next=index.found.find(r=>r.key===route.key);
    if (next && version(next)===version(route) && !partial) {
      cache=index.cache;
      review.setVerified(route.key,true);
      const stale=review.flagStale(index.found);
      if (stale.size) {
        for (const button of list.querySelectorAll('button[data-key]')) {
          if (stale.has(button.dataset.key)) {
            const old=routes.find(r=>r.key===button.dataset.key);
            if (old) button.querySelector('small').textContent=describe(old);
          }
        }
      }
      return true;
    }
    cancelCheck();
    publish(index);
    hint(job.kind==='task'?'接口或文件已变化，已更新列表。请重新核对并选择必改文件。':
      job.kind==='ai'?'接口或文件已变化，已保留 AI 草稿。请重新核对后再添加。':'接口或相关文件已变化，已更新列表，请重新核对。');
    render(true);
    return false;
  }
  async function revalidate(route,kind) {
    if (checking?.kind==='focus') cancelCheck();
    if (checking?.kind==='mark') {
      hint('正在核验勾选，请等待完成或再次点击取消勾选。');
      return null;
    }
    if (checking || !current(generation) || selected!==route.key || !routes.includes(route)) return null;
    const job=startCheck(route,kind);
    const rejectEdit=()=>{
      invalidateReview(route);
      hint('请先保存接口相关文件并处理磁盘冲突，再刷新面板。');
      return null;
    };
    if (job.edited()) return rejectEdit();
    review.setVerified(route.key,false);
    updateProgress(route);
    hint('正在核验接口影响范围，关闭可取消');
    try {
      const index=await collect(job.live,null,false,true);
      if (!job.live()) return null;
      stopParser();
      if (!acceptIndex(route,job,index)) return null;
      if (job.edited()) return rejectEdit();
      checking=null;
      updateProgress(route);
      analysisHint();
      return route;
    } catch {
      if (job.live()) {
        if (job.edited()) return rejectEdit();
        cancelCheck();
        updateProgress(route);
        hint('无法完整核验接口影响范围，已保留原记录，请稍后重试。');
      }
      return null;
    }
  }
  function offerTask(route) {
    const project=level.projects.find(p=>level.root+'/'+p.path===active)?.path;
    const paths=project?eligible(route,project,global.ZanChanges.writable):[];
    const group=node('details',null,'http-task');
    group.append(node('summary','交给 Agent · 选择本项目必改文件'));
    detail.append(group);
    if (!paths.length) {
      group.append(node('small','请先点击定义或请求切换到对应项目。必改文件仅支持本项目的 src、tests 和 web 目录。'));
      return;
    }
    const submit=node('button','打开任务向导'), chosen=new Set();
    submit.disabled=true;
    group.append(node('small',`活动项目 ${project}。其他项目只附位置供参考，提交前可编辑目标和范围。`));
    function fill(start) {
      for (const path of paths.slice(start,start+40)) {
        const label=node('label',path), box=node('input');
        box.type='checkbox'; box.value=path;
        box.onchange=()=>{
          if (checking?.kind==='task') {
            cancelCheck(); updateProgress(route); analysisHint();
          }
          if (box.checked && chosen.size>=32) { box.checked=false; hint('必改文件最多 32 个，请拆分任务。'); return; }
          if (box.checked) chosen.add(path); else chosen.delete(path);
          submit.disabled=!chosen.size;
        };
        label.prepend(box); group.insertBefore(label,submit);
      }
      if (start+40<paths.length) {
        const more=node('button','显示更多文件');
        more.onclick=()=>{more.remove();fill(start+40);}; group.insertBefore(more,submit);
      }
    }
    group.append(submit); fill(0);
    submit.onclick=async()=>{
      const writeFiles=[...chosen].join(',');
      if (!writeFiles || !group.isConnected || !current(generation) || selected!==route.key) return;
      if (new TextEncoder().encode(writeFiles).length>4096) return hint('文件路径超过 4096 字节，请拆分任务。');
      const next=await revalidate(route,'task');
      if (!next || !current(generation) || !group.isConnected || [...chosen].join(',')!==writeFiles) return;
      if (evidence(route).some(unsettled)) return hint('请先保存接口相关文件并处理磁盘冲突，再刷新面板。');
      const combined=[...chosen].some(p=>/^src\/.+\.zan$/.test(p)) && [...chosen].some(p=>/^tests\/.+\.zan$/.test(p));
      const features=review.summary(next,partial,project,fieldQuery);
      dialog.close();
      if (!global.openChangeTask({root:active,goal:'',features,writeFiles,combined,
        acceptance:'核对请求方法、路径、参数和返回字段的兼容性。'+
          (next.fields.rows.some(r=>r.candidate)?'逐字核对返回键与客户端读取键，分别测试正常值、零值和缺少字段，确认默认值不会掩盖读错键。':'')+
          (dependencies(next).some(s=>s.role==='database')?'核对实际查询列、实体赋值和迁移对新旧数据的影响。':'')+
          (dependencies(next).some(s=>s.slot)?'逐项检查 DbParams 参数顺序、写入列和读回列，用不同的值验证保存后重新读取。':'')+
          (next.links?.some(s=>s.role==='document')?'逐项核对关联文档里的方法、路径和字段，列出待同步位置。':'')+
          '运行本项目关联测试，列明其他项目待验证项和未验证的调用。'}))
        global.showToast?.('请先结束当前任务草稿，再重新选择接口。','warning');
    };
  }
  const databaseMatch=(use,query)=>[location(use),global.ZanHttpDatabase.describe(use)].some(value=>value.toLowerCase().includes(query));
  const fieldMatch=(row,query,raw)=>row.name.toLowerCase().includes(query) || row.candidate?.name.toLowerCase().includes(query) ||
    global.ZanHttpFields.matchName(row.name,raw) || (row.candidate && global.ZanHttpFields.matchName(row.candidate.name,raw)) || !!row.model &&
    ([row.model.label,row.model.mapping,row.model.table,location(row.model)].some(value=>value.toLowerCase().includes(query)) ||
      row.model.database.some(use=>databaseMatch(use,query)));
  function fieldSection(route) {
    const {rows,risks,limited}=route.fields;
    const box=node('details',null,'http-fields');
    const summary=node('summary',`响应字段 · ${rows.length} 项`+(risks?` · ${risks} 项待核对`:''));
    box.append(summary);
    const raw=el('httpQuery').value.trim(), query=raw.toLowerCase();
    const gaps=global.ZanHttpReview.fieldGaps(route,partial,fieldQuery);
    if (gaps.length) {
      const notices=node('div');
      box.append(notices);
      const show=start=>{
        for (const site of gaps.slice(start,start+8))
          notices.append(node('small',global.ZanHttpReview.gapText(site),'http-field-gap'));
        if (start+8<gaps.length) {
          const more=node('button',`更多消费者文件（${gaps.length-start-8}）`);
          more.onclick=()=>{more.remove();show(start+8);};
          notices.append(more);
        }
      };
      show(0);
    }
    const matches=r=>query && fieldMatch(r,query,raw);
    const ordered=rows.filter(matches).concat(rows.filter(r=>!matches(r)));
    if (el('httpFilter').value==='names') ordered.sort((a,b)=>Number(!!b.candidate)-Number(!!a.candidate));
    function locations(container,items,start=0,comparison=null) {
      for (const {site,field,type=field.type} of items.slice(start,start+8)) {
        const target=location({...site,line:field.line,column:field.column});
        const label=site.role==='server'?(comparison?'候选写入':'写入'):'读取';
        const b=node('button',`${label}${type?' · '+type:''}　${target}${field.defaulted?' · 有默认值':''}${site.dirty?' · 未保存':''}`);
        b.onclick=()=>visit(site,route,field,null,comparison);
        container.append(b);
      }
      if (start+8<items.length) {
        const more=node('button',`更多位置（${items.length-start-8}）`);
        more.onclick=()=>{more.remove();locations(container,items,start+8,comparison);};container.append(more);
      }
    }
    function fill(start) {
      for (const row of ordered.slice(start,start+20)) {
        const group=node('div',null,'http-field');
        const title=node('strong',row.name);
        title.append(node('small',row.reason));
        group.append(title);
        if (row.risk) group.classList.add('needs-review');
        const model=row.model;
        if (model) {
          const b=node('button',`实体定义 · ${model.label}${model.type?' · '+model.type:''}`+
            global.ZanHttpModels.annotation(model)+`　${location(model)}${model.dirty?' · 未保存':''}`);
          b.onclick=()=>visit(model,route);
          group.append(b);
          if (model.database.length) {
            const db=node('details',null,'http-database');
            db.append(node('summary',`数据库引用 · ${model.database.length}${model.dbLimited?'（部分）':''}`));
            db.append(node('small','同项目静态引用，未确认该接口运行时会执行。标为“实体”的操作未定位到具体列。'));
            const hit=u=>query && databaseMatch(u,query);
            const sorted=model.database.filter(hit).concat(model.database.filter(u=>!hit(u)));
            function show(at) {
              for (const use of sorted.slice(at,at+8)) {
                const button=node('button',`${global.ZanHttpDatabase.describe(use)}　${location(use)}${use.dirty?' · 未保存':''}`);
                button.onclick=()=>visit(use,route,null,model);
                db.append(button);
              }
              if (at+8<sorted.length) {
                const more=node('button','更多数据库位置');
                more.onclick=()=>{more.remove();show(at+8);};db.append(more);
              }
            }
            db.ontoggle=()=>{if (db.open && !db.querySelector('button')) show(0);};
            db.open=!!model.dbConflict || !!sorted.some(hit);
            group.append(db);
          }
        }
        if (row.defaulted && row.risk) group.append(node('small','读取有默认值，缺少字段时可能仍显示正常。请用非默认值复测。'));
        const output=row.write?row:row.candidate;
        locations(group,output?[{...output.write,type:output.type},...row.reads]:row.reads,0,row.candidate?row:null);
        box.append(group);
      }
      if (start+20<rows.length) {
        const more=node('button',`更多字段（${rows.length-start-20}）`);
        more.onclick=()=>{more.remove();fill(start+20);};box.append(more);
      }
    }
    box.append(node('small',(route.servers.length===1 && route.servers[0].response?
      '按成功响应的显式写入和直接读取比对。':'未识别唯一的静态返回结构，仅列出可定位的读取。')+
      '动态字段、转换和可空性需人工核对。'+(limited || partial?'仅显示部分结果。':'')));
    box.ontoggle=()=>{if (box.open && !box.querySelector('.http-field')) fill(0);};
    box.open=['fields','names'].includes(el('httpFilter').value) || !!rows.some(matches);
    detail.append(box);
  }
  const linkMatch=(link,query)=>(location(link)+' '+linkLabel(link)).toLowerCase().includes(query);
  function relatedSection(route) {
    const links=route.links||[],tests=new Set(),docs=new Set();
    for(const link of links)(link.role==='test'?tests:docs).add(fileKey(link));
    const group=node('details',null,'http-related'),query=el('httpQuery').value.trim().toLowerCase();
    const matches=s=>query&&linkMatch(s,query),items=links.filter(matches).concat(links.filter(s=>!matches(s)));
    const missing=links.filter(s=>s.mismatch).length;
    group.append(node('summary',`关联测试 ${tests.size} · 文档 ${docs.size}`+(missing?` · ${missing} 处字段待核对`:'')+(route.linksLimited||partial?' · 未查完':'')));
    group.ontoggle=()=>{
      if(!group.open||!group.isConnected||group.childElementCount>1)return;
      group.append(node('small','仅列同项目的 Zan 测试声明、测试请求及 Markdown 接口引用。需核对实际断言和文档上下文。'));
      if(!tests.size)group.append(node('small','未发现直接关联的 Zan 测试，请核对其他测试或补充验收。'));
      function show(start) {
        for(const link of items.slice(start,start+12)) {
          const b=node('button',`${linkLabel(link)}　${location(link)}${link.dirty?' · 未保存':''}`);
          b.onclick=()=>visit(link,route);group.append(b);
        }
        if(start+12<items.length){
          const more=node('button','更多关联位置');
          more.onclick=()=>{more.remove();show(start+12);};group.append(more);
        }
      }
      show(0);
    };
    group.open=['docs','tests'].includes(el('httpFilter').value)||!!links.some(matches);
    detail.append(group);
  }
  function choose(route) {
    cancelCheck();
    selected=route.key;
    for (const b of list.querySelectorAll('button[data-key]')) b.setAttribute('aria-pressed',String(b.dataset.key===selected));
    detail.replaceChildren(node('h3',route.key),node('small',labels[route.state]+(partial?' · 部分结果':'')));
    actions(route); detail.scrollTop=0;
    if (route.state==='lost') {
      detail.append(node('p','本次扫描未找到这个已跟踪接口。请检查改名、删除或扫描范围，确认后可取消跟踪。'));
      return;
    }
    const reviewing=!!review.status(route,partial);
    if (reviewing) {
      const progress=node('small'); progress.id='httpProgress'; progress.setAttribute('role','status');
      detail.append(progress); updateProgress(route);
    }
    if (route.fields.rows.length || route.clients.length && route.servers.length) fieldSection(route);
    relatedSection(route);
    offerTask(route);
    section('服务端',route.servers,route,reviewing);
    section('请求位置',route.clients,route,reviewing);
    for(const other of route.alternatives) section(`同路径 ${other.verb}，仅供核对`,other.servers,other);
  }
  async function render(restore=false) {
    cancelCheck();
    const seq=++renderId;
    const raw=el('httpQuery').value.trim(),query=raw.toLowerCase(),mode=el('httpFilter').value;
    const inFilter=r=>{
      switch(mode) {
        case 'docs':return r.links?.some(s=>s.mismatch);
        case 'tests':return r.links?.some(s=>s.role==='test');
        case 'names':return r.fields?.rows.some(row=>row.candidate);
        case 'fields':return r.fields?.risks;
        case 'tracked':return review.status(r,partial);
        case 'pending':return review.status(r,partial)?.pending;
        default:return !mode||mode===r.state;
      }
    };
    const matches=r=>inFilter(r)&&(!query || r.key.toLowerCase().includes(query) || r.fields?.rows.some(row=>fieldMatch(row,query,raw)) ||
      r.links?.some(s=>linkMatch(s,query)) || sites(r).some(s=>(location(s)+' '+s.label).toLowerCase().includes(query)));
    const found=[];
    let start=performance.now();
    for(const route of routes) {
      if(matches(route))found.push(route);
      if(performance.now()-start>=5) {
        await new Promise(resolve=>setTimeout(resolve,0));
        if(seq!==renderId||!dialog.open)return;
        start=performance.now();
      }
    }
    const focused=document.activeElement;
    const restoreDetail=restore && detail.contains(focused);
    const restoreList=restore && list.contains(focused);
    const previous=selected;
    list.replaceChildren(); detail.replaceChildren(); actions(null);
    el('httpFilter').querySelector('[value="tracked"]').textContent=`跟踪中 (${review.size()})`;
    if (!found.length) {
      list.append(node('p',routes.length?'没有符合筛选条件的接口':'未识别到静态 HTTP 接口'));
      if (restoreDetail || restoreList) el('httpQuery').focus();
      return;
    }
    const focus=found.find(r=>r.key===selected) || found[0];
    const fill=start=>{
      const end=start+100;
      for (const r of found.slice(start,end)) {
        const b=node('button'); b.dataset.key=r.key;
        b.append(node('strong',r.key),node('small',describe(r)));
        b.onclick=()=>{choose(r); checkCompleted();};
        list.append(b);
      }
      if (end<found.length) {
        const more=node('button',`显示更多（剩余 ${found.length-end}）`);
        more.onclick=()=>{more.remove();fill(end)};
        list.append(more);
      }
    };
    if (found.indexOf(focus)>=100) { found.splice(found.indexOf(focus),1); found.unshift(focus); }
    fill(0); choose(focus);
    const row=list.querySelector('[aria-pressed="true"]');
    row?.scrollIntoView({block:'nearest'});
    if (restoreDetail || restoreList) {
      const label=focused.getAttribute('aria-label');
      const box=label && [...detail.querySelectorAll('.http-site input')].find(b=>b.getAttribute('aria-label')===label && !b.disabled);
      const target=previous===selected && restoreDetail && (box || detail.querySelector('.http-task summary'));
      (target || row || el('httpQuery')).focus();
    }
  }
  function checkCompleted() {
    if (checking || navigating || !current(generation)) return;
    const route=routes.find(r=>r.key===selected);
    const status=route && review.status(route,partial);
    if (status?.count && status.count===status.done) revalidate(route,'focus');
  }
  function open(point) {
    if (navigating) return global.showToast?.('正在切换项目并定位接口，请稍候');
    if (!level?.projects.some(supported)) return global.showToast?.('请从包含 Zan 或 Web 子项目的总目录打开工作区');
    if (el('projectMap').open) el('projectMap').close();
    fieldQuery=el('httpQuery').value=el('httpFilter').value='';
    dialog.showModal(); el('httpQuery').focus();
    scan(point);
  }
  el('httpAi').onclick=async()=>{
    let route=routes.find(r=>r.key===selected);
    if (!route || active!==global.ZanEditor.workspaceRoot()) return;
    route=await revalidate(route,'ai');
    if (!route || !current(generation) || !routes.includes(route)) return;
    const previous=el('taskMessageInput').value, summary=review.summary(route,partial,'',fieldQuery);
    dialog.close();
    global.openAiWithPrompt(previous.includes(summary)?previous:[previous,summary].filter(Boolean).join('\n'));
  };
  track.onclick=()=>{
    const route=routes.find(r=>r.key===selected);
    if (!route || !current(generation)) return;
    const status=review.status(route,partial);
    if (status) {
      if (status.done && !global.confirm('取消跟踪并清除该接口的核对进度？')) return;
      review.untrack(route.key);
      if (route.state==='lost') routes=routes.filter(r=>r!==route);
    } else if (!review.track(route)) return hint('已跟踪 64 个接口，请先取消不再需要的跟踪。');
    render();
    if (!track.disabled) track.focus(); else el('httpFilter').focus();
  };
  dialog.onkeydown=e=>e.stopPropagation();
  el('btnHttpRefs').onclick=el('mapHttpRefs').onclick=()=>open();
  el('httpClose').onclick=()=>dialog.close();
  el('httpRefresh').onclick=()=>scan(null,true);
  global.addEventListener('focus',checkCompleted);
  el('httpFilter').onchange=el('httpQuery').oninput=event=>{
    // A reverse jump may populate the search box without an explicit field query.
    if (event.target===el('httpQuery')) fieldQuery=event.target.value.trim();
    filterVersion++;
    if(routes.length)render();
  };
  dialog.addEventListener('close',()=>{if(!dialog.open) { checking=null; generation++; renderId++; stopParser(); routes=[]; list.replaceChildren(); detail.replaceChildren(); }});
  global.ZanHttpPanel={setWorkspace,open};
})(window);
