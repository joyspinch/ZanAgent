// Keep a contiguous range of turns. The live reply is separate from persisted turns.
(function(global){
  function create(list,latest,build,request){
    const limit=48;
    const older=button('older','查看更早的消息'),newer=button('newer','查看后续消息');
    let version='',start=0,end=0,total=0,following=true,loading=false;
    let rows=[],live=null,thinking='',content='',frame=0;
    function button(mode,label){
      const el=document.createElement('button');
      el.type='button';el.className='btn btn-xs btn-ghost transcript-page';
      el.dataset.page=mode;el.textContent=label;el.onclick=()=>load(mode);
      return el;
    }
    function updateControls(){
      if(start>0){if(!older.isConnected)list.prepend(older)}else older.remove();
      if(end<total){
        if(!newer.isConnected)list.append(newer);
        newer.textContent=`查看后续消息（还有 ${total-end} 条）`;
      }else newer.remove();
      latest.hidden=following && end===total;
      const label=end<total?`↓ 回到最新（还有 ${total-end} 条）`:'↓ 回到最新';
      if(latest.textContent!==label)latest.textContent=label;
    }
    function atBottom(){return list.scrollHeight-list.clientHeight-list.scrollTop<=24}
    function bottom(){
      following=true;
      if(list.clientHeight)list.scrollTop=list.scrollHeight;
      latest.hidden=true;
    }
    function load(mode){
      if(loading)return;
      if(mode==='latest' && end===total){
        if(document.activeElement===latest)list.focus({preventScroll:true});
        bottom();flush();return;
      }
      loading=true;
      for(const control of [older,newer,latest])control.setAttribute('aria-busy','true');
      request(mode).finally(()=>{
        loading=false;
        for(const control of [older,newer,latest])control.removeAttribute('aria-busy');
      });
    }
    latest.onclick=()=>load('latest');
    list.addEventListener('scroll',()=>{
      if(!list.clientHeight)return;
      const follow=end===total && atBottom();
      if(follow===following)return;
      following=follow;updateControls();
      if(follow)flush();
    },{passive:true});
    // Re-entering the workbench and late image decodes must respect scrollback.
    new ResizeObserver(()=>{if(following)bottom()}).observe(list);
    list.addEventListener('load',event=>{if(following && event.target.tagName==='IMG')bottom()},true);
    function cursor(mode){
      return {historyPage:1,historyVersion:version,mode:mode || (following?'poll':'hold'),boundary:mode==='older'?start:end};
    }
    function clearLive(){
      cancelAnimationFrame(frame);frame=0;thinking=content='';
      live?.remove();live=null;
    }
    function reset(){
      clearLive();version='';start=end=total=0;rows=[];following=true;
      list.replaceChildren();latest.hidden=true;
    }
    function render(ctx){
      if(!ctx){reset();return;}
      const {entries,mode,offset,historyVersion}=ctx;
      const replace=mode==='latest' || !mode;
      const prepend=mode==='older';
      if(!replace && (historyVersion!==version || (prepend?offset+entries.length!==start:offset!==end)))return;
      total=ctx.total ?? entries.length;
      if(!replace && !entries.length){
        if(end<total)following=false;
        updateControls();return;
      }
      // A scroll can overtake a background fetch. Keep the reader's position.
      if(mode==='poll' && !following){updateControls();return;}
      const anchor=prepend?rows[0]:mode==='newer'?rows.at(-1):null;
      const anchorTop=anchor?.getBoundingClientRect().top;
      const focused=document.activeElement;
      const nodes=entries.map(build);
      if(replace){
        list.replaceChildren(...nodes);rows=nodes;start=offset || 0;version=historyVersion || '';
        following=true;
      }else if(prepend){
        start=offset;rows.unshift(...nodes);
        older.after(...nodes);
        while(rows.length>limit)rows.pop().remove();
        following=false;
      }else{
        if(newer.isConnected)newer.before(...nodes);
        else if(live?.isConnected)live.before(...nodes);
        else list.append(...nodes);
        rows.push(...nodes);
        while(rows.length>limit){rows.shift().remove();start++;}
      }
      end=start+rows.length;
      if(end<total)live?.remove();
      else if(live && !live.isConnected)list.append(live);
      updateControls();
      if(anchor?.isConnected)list.scrollTop+=anchor.getBoundingClientRect().top-anchorTop;
      if((focused===older || focused===newer || focused===latest) && (!focused.isConnected || focused.hidden)){
        list.focus({preventScroll:true});
      }
      if(following){flush();bottom();}
    }
    function flush(){
      if(!following || (!thinking && !content))return;
      if(!live){
        live=document.createElement('div');live.id='liveStreamingBubble';
        live.className='turn-message turn-agent streaming';
        live.innerHTML=`<div class="turn-author"><strong>Zan Agent</strong>
          <span class="streaming-indicator"><span class="pulse-dot"></span> 正在生成…</span></div>
          <div class="turn-body"><div class="think-stream-box" id="liveThinkStream" hidden></div>
          <div class="content-stream-box" id="liveContentStream"></div></div>`;
        list.append(live);
      }
      const think=live.querySelector('#liveThinkStream');
      if(thinking){
        const track=think.hidden || think.scrollHeight-think.clientHeight-think.scrollTop<=16;
        think.hidden=false;append(think,thinking);
        if(track)think.scrollTop=think.scrollHeight;
      }
      if(content)append(live.querySelector('#liveContentStream'),content);
      thinking=content='';bottom();
    }
    function append(el,text){
      if(el.lastChild && el.lastChild.length<4096)el.lastChild.appendData(text);
      else el.append(document.createTextNode(text));
    }
    function chunk(data){
      if(data.isThinking)thinking+=data.chunk;else content+=data.chunk;
      if(following && !frame)frame=requestAnimationFrame(()=>{frame=0;flush()});
    }
    return {cursor,render,reset,chunk,clearLive};
  }
  global.ZanTranscript={create};
})(window);
