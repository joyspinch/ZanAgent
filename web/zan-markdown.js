// markdown-it 15.1.0 (MIT, assets/markdown-it/LICENSE.txt). Raw HTML is text.
// Never let a document navigate the workbench or issue image requests.
(function(global) {
  'use strict';
  const tooComplex='文档结构过大，请查看源码';
  const isMarkdown=path=>/\.(md|markdown)$/i.test(path);
  const slug=text=>text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu,'').replace(/\s+/g,'-');
  function localTarget(from,href) {
    let path,anchor;
    try {
      const hash=href.indexOf('#');
      path=decodeURIComponent(hash<0?href:href.slice(0,hash));
      anchor=hash<0?'':decodeURIComponent(href.slice(hash+1));
    } catch {return null;}
    if (/^[\/]|[:\\?#\x00-\x1f]/.test(path)) return null;
    const parts=from.split('/');
    if (path) {
      parts.pop();
      for (const part of path.split('/')) {
        if (part==='..') { if (!parts.length) return null; parts.pop(); }
        else if (part && part!=='.') parts.push(part);
      }
    }
    return {path:parts.join('/'),anchor};
  }
  let parser;
  function tableParts(group,html) {
    const first=group.findIndex(t=>t.type==='tbody_open');
    if(first<0)return html(group);
    const widths=[],rows=[];
    let from=first+1,col=0,count=0;
    for(let j=1;j<group.length;j++) {
      const token=group[j];
      if(token.type==='tr_open')col=0;
      if(token.type==='inline') {
        // Use a bounded text-width estimate to keep all row groups aligned
        // without forcing layout of the entire table to size the first row.
        let width=0;
        for(const char of token.content) {
          width+=char.codePointAt(0)>255?2:1;
          if(width>=24)break;
        }
        widths[col]=Math.max(widths[col]||6,width);
        col++;
      }
      if(j<from || token.type!=='tr_close')continue;
      count++;
      if((j-from<500 || count%2) && group[j+1].type!=='tbody_close')continue;
      rows.push(html(group.slice(from,j+1)));
      from=j+1;count=0;
    }
    return {header:html([...group.slice(0,first),group.at(-1)]),widths,rows};
  }
  function listParts(group,html) {
    const token=group[0],parts=[];
    let from=1,number=Number(token.attrGet('start')||1),size=0;
    for(let j=from;j<group.length-1;j++) {
      if(group[j].type!=='list_item_close' || group[j].level!==1)continue;
      size++;
      if(j-from<400 && j+2<group.length)continue;
      if(token.tag==='ol')token.attrSet('start',String(number));
      token.attrSet('data-line',group[from].attrGet('data-line'));
      parts.push(html([token,...group.slice(from,j+1),group.at(-1)]));
      from=j+1;number+=size;size=0;
    }
    return parts;
  }
  function sections(text,largeBlocks=false) {
    if (!parser) {
      parser=global.markdownit({html:false,linkify:false});
      parser.renderer.rules.image=(tokens,i)=>`<span class="md-image">[图片 · ${parser.utils.escapeHtml(tokens[i].content || '未加载')}]</span>`;
      parser.renderer.rules.link_open=(tokens,i)=>{
        const href=tokens[i].attrGet('href') || '';
        const escaped=parser.utils.escapeHtml(href);
        if (/^https?:\/\//i.test(href)) return `<a href="${escaped}" title="${escaped}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">`;
        return `<a role="link" tabindex="0" data-local="${escaped}" title="${escaped}">`;
      };
    }
    const tokens=parser.parse(text,{});
    if (tokens.length>24000 || tokens.reduce((n,t)=>n+(t.children?.length || 0),0)>50000) throw Error(tooComplex);
    for (const [i,token] of tokens.entries()) {
      if (token.map && token.nesting===1) token.attrSet('data-line',String(token.map[0]+1));
      if (token.type==='inline' && tokens[i-2]?.type==='list_item_open') {
        const first=token.children[0];
        if (first?.type==='text' && /^\[[ xX]\]\s/.test(first.content)) {
          tokens[i-2].attrSet('data-task',first.content[1]===' '?'open':'done');
          first.content=first.content.slice(4);
        }
      }
    }
    // Resolve references once. When an individual block dominates the page,
    // only break at complete top-level list items or body rows.
    const parts=[];
    const html=group=>parser.renderer.render(group,parser.options,{});
    let start=0,weight=0;
    for (let i=0;i<tokens.length;i++) {
      const token=tokens[i];
      if(largeBlocks && token.level===0 && ['ordered_list_open','bullet_list_open','table_open'].includes(token.type)) {
        let end=i+1;
        while(end<tokens.length && tokens[end].level!==0)end++;
        if(end-i>1000) {
          if(start<i)parts.push(html(tokens.slice(start,i)));
          const group=tokens.slice(i,end+1);
          if(token.tag==='table')parts.push(tableParts(group,html));
          else parts.push(...listParts(group,html));
          i=end;start=end+1;weight=0;continue;
        }
      }
      weight+=1+(token.children?.length||0);
      if (i+1<tokens.length && (weight<320 || token.level!==0 || token.nesting===1)) continue;
      parts.push(html(tokens.slice(start,i+1)));
      start=i+1;weight=0;
    }
    return parts;
  }
  function background() {
    let worker,cancel;
    function stop() {
      worker?.terminate();worker=null;
      cancel?.();
    }
    function run(data) {
      worker??=new Worker('zan-markdown-worker.js');
      const current=worker;
      return new Promise((resolve,reject)=>{
        const finish=(value,error)=>{
          clearTimeout(timer);
          current.onmessage=current.onerror=current.onmessageerror=null;
          cancel=null;
          if(error)reject(Error(error));else resolve(value);
        };
        const timer=setTimeout(()=>finish(null,'解析超时'),15000);
        cancel=()=>finish(null,'已取消');
        current.onmessage=e=>finish(e.data.value,e.data.error);
        current.onerror=current.onmessageerror=()=>finish(null,'无法加载文档解析器');
        try {current.postMessage(data);} catch {finish(null,'无法提交文档');}
      });
    }
    return {run,stop};
  }
  function create({el,editor,openFile,rpcInvoke,root,files,saveActiveFile,closeTab}) {
    const bar=el('mdBar'), panes=el('editorPanes'), preview=el('mdPreview'), body=el('mdBody');
    const outline=el('mdOutline'), status=el('mdStatus'), buttons=[...bar.querySelectorAll('button')];
    let active=null, mode='', timer, ticket=0, rendered, requested, heads=[], job, ready;
    const notify=message=>global.showToast?.(message,'warning');
    function focus() {
      if (mode==='preview'||mode==='note') preview.focus({preventScroll:true});
      else editor()?.focus();
    }
    function showStatus() {
      const label=mode==='note'?'磁盘节选':active.diskChanged?'磁盘有更改':active.dirty?'未保存':'当前文档';
      status.textContent=label+(preview.hasAttribute('aria-busy')?' · 正在排版…':'');
      status.title=mode==='note'?'按开发任务的规则读取已保存内容，仅供核对，无法还原历史请求。':'文档预览仅在本地显示，未发送给 AI。';
    }
    function cancel() {
      clearTimeout(timer); ticket++;
      job?.stop();job=null;
      preview.removeAttribute('aria-busy');
    }
    function resetOutline() {
      heads=[]; outline.replaceChildren(); outline.hidden=true;
    }
    // Offscreen sections have estimated heights. Remember the visible block,
    // not just a pixel offset that will change when the width changes.
    function rememberPosition() {
      active.mdScroll=preview.scrollTop;
      active.mdAnchor=null;
      if(!active.mdScroll || !body.firstElementChild?.classList.contains('md-section'))return;
      const top=preview.getBoundingClientRect().top;
      for(const part of body.children) {
        if(part.getBoundingClientRect().bottom<=top)continue;
        for(const block of part.children) {
          if(!block.dataset.line)continue;
          const rect=block.getBoundingClientRect();
          if(rect.bottom>top) {
            active.mdAnchor={line:block.dataset.line,offset:rect.top-top};
            return;
          }
        }
        return;
      }
    }
    function restorePosition() {
      if(mode==='note'){preview.scrollTop=0;return;}
      const anchor=active.mdAnchor;
      const block=anchor && body.querySelector(`[data-line="${anchor.line}"]`);
      if(!block){preview.scrollTop=active.mdScroll||0;return;}
      block.scrollIntoView({block:'start'});
      preview.scrollTop+=block.getBoundingClientRect().top-preview.getBoundingClientRect().top-anchor.offset;
    }
    async function show(text,id,workspace) {
      const valid=()=>id===ticket && root()===workspace;
      preview.setAttribute('aria-busy','true');
      showStatus();
      const parser=job=background();
      try {
        if(mode==='note') {
          resetOutline();
          body.textContent='正在读取项目约定…';
          const result=await rpcInvoke('wb_project_note',{expectedRoot:workspace});
          if(!valid())return;
          if(!result?.ok)throw Error('无法读取项目约定，请检查当前工程。');
          text=result.content || '没有可用节选。请检查文件是否为空、超过 128 KiB、经过链接或元数据未闭合。';
        }
        if (text.length>512*1024) throw Error('文档过大，已暂停预览。可切换到源码查看全文。');
        const parts=await parser.run({preview:text});
        if(!valid())return;
        parser.stop();
        const content=document.createDocumentFragment(),options=document.createDocumentFragment();
        const used=new Set(),suffix=new Map(),titles=[];
        let start=performance.now();
        const pause=()=>global.scheduler?.yield?global.scheduler.yield():new Promise(resolve=>setTimeout(resolve,0));
        for(const html of parts) {
          const part=document.createElement('div');
          if(typeof html==='string')part.innerHTML=html;
          else {
            part.innerHTML=html.header;
            const table=part.firstElementChild;
            table.className='md-long-table';
            table.style.setProperty('--md-columns',html.widths.map(n=>`minmax(0,${n}fr)`).join(' '));
            table.style.setProperty('--md-width',html.widths.reduce((n,w)=>n+w,0)*13+'px');
            for(const rows of html.rows) {
              const group=document.createElement('tbody');
              group.innerHTML=rows;
              group.style.containIntrinsicBlockSize=`auto ${group.childElementCount*39}px`;
              table.append(group);
              if(performance.now()-start>=5) {
                await pause();
                if(!valid())return;
                start=performance.now();
              }
            }
          }
          for (const heading of part.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
            const base=slug(heading.textContent); let key=base, n=suffix.get(base) || 0;
            while (used.has(key)) key=base+'-'+(++n);
            suffix.set(base,n); used.add(key); heading.dataset.anchor=key;
            titles.push(heading);
            options.append(new Option('　'.repeat(+heading.tagName[1]-1)+heading.textContent.slice(0,100),String(titles.length-1)));
          }
          for (const li of part.querySelectorAll('li[data-task]')) {
            const box=document.createElement('input'); box.type='checkbox'; box.disabled=true; box.checked=li.dataset.task==='done';
            (li.firstElementChild?.tagName==='P'?li.firstElementChild:li).prepend(box);
          }
          for (const pre of part.querySelectorAll('pre')) {
            const code=pre.querySelector('code'); if (!code) continue;
            const head=document.createElement('div'), copy=document.createElement('button');
            head.className='md-code'; head.textContent=code.className.replace(/^language-/,'') || '代码';
            copy.type='button';copy.textContent='复制';
            head.append(copy); pre.before(head);
          }
          if(parts.length>4) {
            part.className='md-section';content.append(part);
          } else content.append(...part.childNodes);
          if(performance.now()-start>=5) {
            await pause();
            if(!valid())return;
            start=performance.now();
          }
        }
        if (!content.childNodes.length) content.append('空文档');
        if (mode==='note') {
          const banner=document.createElement('aside');
          banner.textContent='按开发任务规则从磁盘读取，未保存的编辑不在其中。此处仅预览项目约定，无法还原历史请求。';
          content.prepend(banner);
        }
        if(mode!=='note' && rendered!==undefined)rememberPosition();
        body.replaceChildren(content);
        heads=titles;outline.replaceChildren(options);outline.hidden=heads.length<2;
        rendered=requested;
        restorePosition();
        return true;
      } catch(error) {
        if(!valid())return;
        resetOutline();rendered=undefined;
        body.textContent=error.message || '预览失败，请查看源码';
        if((text?.length||0)<=512*1024 && error.message!==tooComplex) {
          const retry=document.createElement('button');
          retry.type='button';retry.textContent='重试预览';
          retry.onclick=()=>{if(valid())request(true);};
          body.append(' ',retry);
        }
      } finally {
        parser.stop();
        if(valid()) {
          job=null;preview.removeAttribute('aria-busy');showStatus();
        }
      }
    }
    function request(immediate) {
      cancel();
      requested=mode==='note'?active.savedContent:active.content;
      const id=ticket,workspace=root();
      const begin=()=>{ready=show(requested,id,workspace);};
      if(immediate || mode==='note')begin();
      else if(rendered!==requested)timer=setTimeout(begin,170);
      else ready=Promise.resolve(true);
    }
    function changed(tab) {
      if (!active || tab!==active) return;
      if (mode!=='source' && requested!==(mode==='note'?tab.savedContent:tab.content))request(false);
      showStatus();
    }
    function activate(tab) {
      const next=tab && isMarkdown(tab.path)?tab:null;
      const note=next?.path==='AGENTS.md';
      const view=next?(next.mdView==='note' && !note?'preview':next.mdView || (next.content.length<=512*1024 && next.content.trim()?'preview':'source')):'';
      if (active===next && mode===view && (!next || buttons[3].hidden===!note)) {changed(next);return;}
      if (active && rendered!==undefined && !preview.hidden && mode!=='note') rememberPosition();
      if(active===next && (view==='preview'||view==='split') && (mode==='preview'||mode==='split')) {
        mode=view;panes.dataset.view=mode;
        for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.view===mode));
        changed(next);
        if(rendered!==undefined)restorePosition();
        return;
      }
      cancel();rendered=requested=ready=undefined;
      body.replaceChildren();resetOutline();active=next;mode=view;
      bar.hidden=!active; panes.dataset.view=mode;
      preview.hidden=!mode || mode==='source';
      if (!active) return;
      active.mdView=mode;
      buttons[3].hidden=!note;
      for (const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.view===mode));
      showStatus();
      if (!preview.hidden) request(true);
    }
    function setMode(value) {
      if (!active) return;
      active.mdView=value; activate(active); editor()?.layout(); focus();
    }
    function toggle() {
      if (!active) return notify('请先打开 Markdown 文件');
      setMode(mode==='preview' || mode==='note'?'source':'preview');
    }
    function revealSource() {if (active && mode!=='source' && mode!=='split') setMode('source');}
    function go(heading) {
      if (!heading) return notify('未找到文档标题');
      if (mode==='split' && rendered!==active.content) return;
      heading.scrollIntoView({block:'start'});
      outline.value=String(heads.indexOf(heading));
      if (mode==='split') {
        const line=Number(heading.dataset.line);
        editor().setPosition({lineNumber:line,column:1}); editor().revealLineInCenter(line);
      }
    }
    async function follow(link) {
      if(mode!=='note' && rendered!==active.content)return;
      const tab=active, workspace=root(), target=localTarget(tab.path,link.dataset.local);
      if (!target) return notify('仅支持当前工程内的相对路径');
      if (target.path!==tab.path) {
        const origin=ticket;
        const file=files().find(f=>f.path===target.path);
        if (!file) return notify('工程文件列表中未找到该文档或源码');
        if (!await openFile(file.path,undefined,undefined,false,()=>origin===ticket && active===tab && root()===workspace)) {
          if(origin===ticket)notify('文件已变化，请重新打开');
          return;
        }
      }
      if (!active || root()!==workspace) return;
      if (target.anchor && (mode==='source' || (active!==tab && mode==='note'))) setMode('preview');
      const id=ticket;
      if(!await ready || id!==ticket || root()!==workspace)return;
      if (target.anchor) {
        go(heads.find(h=>h.dataset.anchor===slug(target.anchor)));
      } else preview.scrollTop=0;
    }
    function bind() {
      for (const b of buttons) b.onclick=()=>setMode(b.dataset.view);
      outline.onchange=()=>go(heads[Number(outline.value)]);
      preview.onclick=async e=>{
        const link=e.target.closest('a[data-local]');if(link)return follow(link);
        const copy=e.target.closest('.md-code button');
        if(!copy)return;
        const code=copy.parentElement.nextElementSibling.querySelector('code');
        try {await navigator.clipboard.writeText(code.textContent); copy.textContent='已复制';}
        catch {notify('无法访问剪贴板，请选中代码复制');}
      };
      preview.ondblclick=e=>{
        if (mode==='note' || e.target.closest('a,button,pre,code')) return;
        const line=Number(e.target.closest('[data-line]')?.dataset.line);
        if (!line || rendered!==active.content) return;
        revealSource(); editor().focus(); editor().setPosition({lineNumber:line,column:1});editor().revealLineInCenter(line);
      };
      el('editorSurfaceWrap').addEventListener('keydown',e=>{
        if (!active || e.isComposing || e.altKey) return;
        if (e.key==='Enter' && e.target.matches('a[data-local]')) {e.preventDefault(); e.target.click();return;}
        if (!e.ctrlKey && !e.metaKey) return;
        const key=e.key.toLowerCase();
        if (key==='v' && e.shiftKey) toggle();
        else if (preview.contains(e.target) && key==='f' && !e.shiftKey) {revealSource();editor().focus();editor().getAction('actions.find').run();}
        else if (preview.contains(e.target) && key==='s' && !e.shiftKey) saveActiveFile();
        else if (preview.contains(e.target) && key==='w' && !e.shiftKey) closeTab(active.path);
        else return;
        e.preventDefault();e.stopPropagation();
      },true);
    }
    return {activate,changed,bind,focus,revealSource,toggle};
  }
  global.ZanMarkdown={create,background,sections,render:text=>sections(text).join(''),localTarget};
})(typeof window==='undefined'?globalThis:window);
