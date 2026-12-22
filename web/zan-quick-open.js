// Ctrl+T and Ctrl+P share selection, paging and cancellable file reads.
(function(global){
  'use strict';
  const labels={class:'类',struct:'结构体',interface:'接口',enum:'枚举',delegate:'委托',constructor:'构造函数',method:'方法',property:'属性',field:'字段'};
  const pageSize=60;
  function fileMatches(files,query) {
    const match=/^(.*?):(\d+)(?::(\d+))?$/.exec(query);
    const q=(match?match[1]:query).replace(/\\/g,'/').toLowerCase();
    const pyQuery=!!q && /^[a-z0-9]+$/.test(q) && !!global.ZanPinyin?.initialsList;
    const results=[];
    for (const file of files) {
      const path=typeof file==='string'?file:file.path;
      if (!path) continue;
      const pathLower=path.toLowerCase(), name=path.split('/').pop(), lower=name.toLowerCase();
      let rank;
      if (pathLower.includes(q)) {
        rank=pathLower===q?-1:lower===q?0:lower.startsWith(q)?1:lower.includes(q)?2:3;
      } else if (pyQuery) {
        const namePy=global.ZanPinyin.initialsList(name);
        if (namePy.some(p=>p.startsWith(q))) rank=2.5;
        else if (namePy.some(p=>p.includes(q))) rank=3.5;
        else if (global.ZanPinyin.initialsList(path).some(p=>p.includes(q))) rank=4;
        else continue;
      } else continue;
      results.push({path,name,rank,line:match?Number(match[2]):undefined,column:match?Number(match[3]||1):undefined});
    }
    return results.sort((a,b)=>a.rank-b.rank || a.path.localeCompare(b.path));
  }
  function create({el,escapeHtml:esc,editor,files,loadFiles,indexing,flush,open}) {
    const modal=el('quickOpenModal'),input=el('quickOpenInput'),list=el('quickOpenList'),filters=el('quickOpenFilters');
    const preview=el('quickOpenPreview'),count=el('quickOpenCount'),prev=el('quickOpenPrev'),next=el('quickOpenNext');
    let visible=false,symbols=false,group='',results=[],index=0,session=0,request=0,chosen=false;
    const start=()=>Math.floor(index/pageSize)*pageSize;
    function updatePreview(item) {
      preview.hidden=true;preview.replaceChildren();
      if (!symbols || !item) return;
      const src=global.ZanRelations.sourceOf(item.path);
      if (!src || src.slice(item.offset,item.offset+item.name.length)!==item.name) return;
      const lineStart=item.offset-item.column+1;
      const first=lineStart>0 ? src.lastIndexOf('\n',lineStart-2)+1 : 0;
      let cursor=first,number=item.line-(lineStart>0?1:0),html='';
      for (;number<=item.line+2 && cursor<src.length;number++) {
        const end=src.indexOf('\n',cursor),text=src.slice(cursor,end<0?src.length:end).replace(/\r$/,'');
        const pos=item.column-1;
        const code=number===item.line ? esc(text.slice(0,pos))+'<mark>'+esc(item.name)+'</mark>'+esc(text.slice(pos+item.name.length)) : esc(text);
        html+=`<div><span>${number}</span>${code}</div>`;
        if (end<0) break;
        cursor=end+1;
      }
      preview.innerHTML=html;preview.hidden=false;
      const mark=preview.querySelector('mark');
      preview.scrollLeft=mark?Math.max(0,mark.offsetLeft-preview.clientWidth/2):0;
    }
    function select(n,redraw=false) {
      const old=start();index=n;
      const begin=start(),total=results.length,end=Math.min(total,begin+pageSize);
      if (redraw || old!==begin) {
        list.innerHTML=results.slice(begin,end).map((item,i)=>{
          const label=symbols?item.qualified+item.signature:item.name;
          const type=item.type?' → '+item.type:'';
          const location=item.path+(item.line!=null?`:${item.line}:${item.column}`:'');
          const badge=symbols?`<span class="quick-open-kind" data-group="${item.group}">${labels[item.kind]||'类型'}</span>`:'';
          return `<div class="quick-open-item" id="quickRow${i+begin}" role="option" aria-selected="false" aria-posinset="${i+begin+1}" aria-setsize="${total}" data-idx="${i+begin}" title="${esc(label+type+'  '+location)}">`+
            badge+`<span class="quick-open-name font-mono">${esc(label)}<small>${esc(type)}</small></span>`+
            `<span class="quick-open-path font-mono">${esc(location)}</span></div>`;
        }).join('') || `<div class="drawer-empty">${symbols && indexing()?'正在索引工作区…':symbols?'未找到匹配的符号':'未找到匹配的文件'}</div>`;
        prev.hidden=next.hidden=total<=pageSize;prev.disabled=!begin;next.disabled=end===total;
        list.scrollTop=0;
      }
      const prior=list.querySelector('.active');
      if (prior) {prior.classList.remove('active');prior.setAttribute('aria-selected','false');}
      const row=el('quickRow'+index);
      if (row) {
        row.classList.add('active');row.setAttribute('aria-selected','true');input.setAttribute('aria-activedescendant',row.id);
      } else input.removeAttribute('aria-activedescendant');
      count.textContent=total?`${index+1} / ${total}`:'0 项';
      updatePreview(results[index]);
      row?.scrollIntoView({block:'nearest'});
    }
    function refresh(reset=false) {
      if (!visible) return;
      const previous=!reset && chosen ? results[index] : null;
      const query=input.value.trim();
      el('quickOpenMode').textContent=symbols?(indexing()?'符号 · 索引中':'符号'):'文件';
      results=symbols?global.ZanIntelliSense.searchSymbols(query,Infinity,group):fileMatches(files(),query);
      const pos=previous ? results.findIndex(item=>item===previous || (item.path===previous.path && (!symbols ||
        (item.identity===previous.identity && item.offset===previous.offset)))) : -1;
      chosen=pos>=0;
      select(Math.max(0,pos),true);
    }
    function close(focus=true) {
      visible=false;session++;request++;modal.style.display='none';results=[];
      list.replaceChildren();preview.replaceChildren();input.removeAttribute('aria-activedescendant');
      if (focus) editor()?.focus();
    }
    function filter(value) {
      request++;group=value;
      for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed',String(button.dataset.group===group));
      refresh(true);input.focus();
    }
    async function show(asSymbols=false) {
      const ticket=++session;
      editor()?.trigger('zan','hideSuggestWidget',{});
      visible=true;symbols=asSymbols===true;modal.style.display='flex';filters.hidden=!symbols;
      input.value='';input.placeholder=symbols?'搜索名称或签名，如 Shop.Invoice.Price(int) 或拼音首字母':'输入文件名、路径或拼音首字母，可追加 :行:列';
      input.setAttribute('aria-label',input.placeholder);
      if (symbols) flush();
      filter('');
      if (!symbols) {
        await loadFiles(()=>ticket===session);
        if (ticket===session) refresh();
      }
    }
    async function accept(n) {
      const item=results[n];if (!item) return;
      const token=++request;
      chosen=true;
      if (n!==index) select(n);
      const ok=await open(item,symbols,()=>token===request);
      if (token!==request) return;
      if (ok) close(false);
      else {
        refresh();input.focus();
        count.textContent=symbols?'声明已变化或无法读取，请重新选择':'无法打开文件或行列超出范围';
      }
    }
    function move(delta) {
      if (!results.length) return;
      request++;chosen=true;
      const n=index+delta;
      select(Math.abs(delta)===1?(n+results.length)%results.length:Math.min(results.length-1,Math.max(0,n)));
      input.focus();
    }
    input.oninput=()=>{request++;refresh(true);};
    filters.onclick=e=>{const button=e.target.closest('button');if(button)filter(button.dataset.group);};
    prev.onclick=()=>move(-pageSize);next.onclick=()=>move(pageSize);
    list.onclick=e=>{const row=e.target.closest('.quick-open-item');if(row)accept(+row.dataset.idx);};
    modal.onclick=e=>{if(e.target===modal)close();};
    modal.onkeydown=e=>{
      if (e.isComposing) return;
      if (e.key==='Escape') close();
      else if (e.key==='Tab') {
        const focusable=[input,...modal.querySelectorAll('button:enabled')].filter(n=>n.getClientRects().length);
        const next=(focusable.indexOf(document.activeElement)+(e.shiftKey?-1:1)+focusable.length)%focusable.length;
        focusable[next].focus();
      } else if (e.key==='ArrowDown' || e.key==='ArrowUp') move(e.key==='ArrowDown'?1:-1);
      else if (e.key==='PageDown' || e.key==='PageUp') move(e.key==='PageDown'?pageSize:-pageSize);
      else if (e.key==='Enter' && e.target===input) accept(index);
      else return;
      e.preventDefault();e.stopPropagation();
    };
    return {show,reset:()=>{if(visible)close(false);},refreshSymbols:()=>{if(visible && symbols)refresh();}};
  }
  global.ZanQuickOpen={create,fileMatches};
})(window);
