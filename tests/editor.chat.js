// Real archived JSONL in an isolated desktop workspace. No model requests.
(async()=>{
  const invoke=zan.invoke.bind(zan),root=(await invoke('wb_workspace_info')).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const result={native:!!window.chrome?.webview,open:[],gap:[],rows:[],poll:[],bytes:[],received:[]};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=()=>performance.now(),$=id=>document.getElementById(id);
  const until=async test=>{for(let i=0;i<500;i++){if(test())return;await wait(10)}throw Error('timeout '+test)};
  const list=$('contextMessagesList'),input=$('taskMessageInput');
  let calls=0,reply,elapsed,timer,failPage=false,delayPage=false,release;
  try{
    await until(()=>window.ZanEditor?.getActivePath()==='src/App.zan' && document.querySelector('.session-card.active'));
    $('btnModeWorkbench').click();$('tabNavSessions').click();await wait(300);
    zan.invoke=async(method,args)=>{
      if(method==='getDashboardState' && args.mode==='older' && failPage){
        failPage=false;return {error:'fixture read failed'};
      }
      const start=now(),r=await invoke(method,args);
      if(method==='getDashboardState' && args.mode==='older' && delayPage){
        delayPage=false;await new Promise(resolve=>release=resolve);
      }
      if(method==='getDashboardState'){calls++;reply=r;elapsed=now()-start}
      return r;
    };
    const select=n=>document.querySelector(`.session-card[data-session-id="sess_${n}_58"]`).click();
    const size=()=>new TextEncoder().encode(JSON.stringify(reply.context)).length;
    const refresh=async()=>{
      const prev=calls;$('btnRefresh').click();await until(()=>calls>prev);
    };
    for(let round=0;round<3;round++){
      if(round){select(1);await until(()=>reply?.activeSessionId==='sess_1_58' && !list.textContent.includes('记录 160 结束'));await wait(120)}
      input.value='未发送草稿';input.focus();input.setSelectionRange(1,3);
      let gap=0,last=now();timer=setInterval(()=>{const t=now();gap=Math.max(gap,t-last);last=t},16);
      const start=now();select(2);
      await until(()=>reply?.activeSessionId==='sess_2_58' && list.lastElementChild?.textContent.includes('记录 160 结束'));
      void list.scrollHeight;result.open.push(Math.round(now()-start));await wait(130);
      clearInterval(timer);result.gap.push(Math.round(gap));
      result.rows.push(list.querySelectorAll('.turn-message').length);
      if(input.value!=='未发送草稿'||document.activeElement!==input||input.selectionStart!==1||input.selectionEnd!==3)throw Error('draft or selection lost');
      await refresh();result.poll.push(Math.round(elapsed));result.bytes.push(size());result.received.push(reply.context.entries.length);
      await wait(100);
    }
    const check=(ok,message)=>{if(!ok)throw Error(message)};
    check(result.rows.every(n=>n===16) && result.received.every(n=>n===0),'unbounded history');
    // The palette should not disturb scrollback, repeat catalog reads, or replace the draft.
    const tracked=zan.invoke;
    let catalogs=0,releaseMenu;
    zan.invoke=async(method,args)=>{
      if(method==='dispatchAction' && typeof args==='string' && args.startsWith('local_agent:') && args.includes('"catalog"')){
        catalogs++;
        if(catalogs===1)await new Promise(ok=>releaseMenu=ok);
      }
      return tracked(method,args);
    };
    const chooseSkill=()=>{
      $('composerGroups').querySelector('[data-group="技能"]').click();
      $('composerSearch').value='性能';$('composerSearch').dispatchEvent(new Event('input'));
    };
    $('btnComposerMenu').click();chooseSkill();await until(()=>releaseMenu);
    $('composerSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));releaseMenu();await refresh();
    check($('slashPopup').hidden && !$('slashList').children.length,'stale menu reopened');
    result.menu=[];
    for(let round=0;round<3;round++){
      const begin=now();$('btnComposerMenu').click();chooseSkill();
      await until(()=>$('slashList').textContent.includes('performance-engineering'));
      result.menu.push(Math.round(now()-begin));
      await refresh();await refresh();
      check(document.activeElement===$('composerSearch') && $('composerSearch').value==='性能','lost palette focus');
      $('composerSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      check(input.value==='未发送草稿' && input.selectionStart===1 && input.selectionEnd===3 && document.activeElement===input,'menu changed draft');
    }
    check(catalogs===4,'catalog reread during filtering or refresh');result.catalogs=catalogs;zan.invoke=tracked;
    const page=mode=>list.querySelector(`[data-page="${mode}"]`);
    const rows=()=>Array.from(list.querySelectorAll('.turn-message:not(.streaming)'));
    const numbers=()=>rows().map(n=>Number(n.textContent.match(/记录 (\d+) 结束/)?.[1] || 0));
    const follow=$('chatLatest'),scope=reply.activeProjectId+'|'+reply.activeSessionId;
    const stream=(chunk,where=scope)=>window.__zan_event_dispatch('llm_stream',{chunk,scope:where});
    const turn=rows().at(-1);
    check(turn.querySelectorAll('.code-content').length===6 && turn.querySelector('.code-content').textContent.includes('units * 12'),'formatted code blocks');
    await refresh();check(rows().at(-1)===turn,'idle refresh replaced message');
    stream('第一段');await until(()=>$('liveContentStream'));
    list.scrollTop=0;await until(()=>!follow.hidden);
    stream('第二段');stream('串入的回复','other|session');await wait(60);
    check(list.scrollTop===0 && document.activeElement===input,'stream interrupted reading');
    follow.click();await until(()=>follow.hidden);
    check($('liveContentStream').textContent==='第一段第二段','stream order or scope');
    const cursor={historyPage:1,project:reply.activeProjectId,session:reply.activeSessionId,mode:'older',boundary:16,historyVersion:reply.context.historyVersion};
    for(const overrides of [{session:'different'},{project:'other'},{historyVersion:'expired'},{boundary:99999}]){
      const ctx=(await invoke('getDashboardState',{...cursor,...overrides})).context;
      check(ctx.mode==='latest' && ctx.offset===ctx.total-16,'invalid cursor');
    }
    const clickPage=async mode=>{
      const button=page(mode);check(button,'missing '+mode);
      list.scrollTop=mode==='older'?0:list.scrollHeight;await wait(35);
      const anchor=mode==='older'?rows()[0]:rows().at(-1);
      const old=anchor.getBoundingClientRect().top;
      button.click();await until(()=>!button.hasAttribute('aria-busy'));
      check(anchor.isConnected && Math.abs(anchor.getBoundingClientRect().top-old)<2,'lost anchor '+mode);
      const nums=numbers();
      check(nums.length<=48 && nums.every((n,i)=>!i || n===nums[i-1]+1),'missing or duplicate turn '+nums);
      result.peakRows=Math.max(result.peakRows || 0,nums.length);
    };
    failPage=true;await clickPage('older');
    check(rows().length===16 && rows().at(-1)===turn,'failed page removed messages');
    for(let i=0;page('older') && i<12;i++)await clickPage('older');
    check(!page('older') && numbers()[0]===0 && numbers()[1]===1,'oldest record not reachable');
    const before=list.scrollTop;
    await refresh();check(list.scrollTop===before && reply.context.entries.length===0,'idle history refresh');
    for(let i=0;page('newer') && i<12;i++)await clickPage('newer');
    check(!page('newer') && numbers().at(-1)===160,'newest record not reachable');
    await clickPage('older');follow.click();await until(()=>follow.hidden);
    check(numbers().at(-1)===160 && list.scrollHeight-list.scrollTop-list.clientHeight<3,'return to latest');
    delayPage=true;page('older').click();await until(()=>release);
    select(1);await wait(60);release();
    await until(()=>reply?.activeSessionId==='sess_1_58' && !list.textContent.includes('记录 160 结束'));
    check(!list.textContent.includes('记录 ') && !$('liveStreamingBubble'),'leak on switch');
    check(input.value==='未发送草稿' && document.activeElement===input,'draft changed');
    select(2);select(1);
    await wait(250);
    check(reply.activeSessionId==='sess_1_58' && !list.textContent.includes('记录 '),'rapid switch');
    const short=(await invoke('getDashboardState',{}));
    check(short.activeSessionId==='sess_1_58','backend switch');
    select(2);await until(()=>reply?.activeSessionId==='sess_2_58' && numbers().at(-1)===160);
    list.scrollTop=80;await until(()=>!follow.hidden);
    const top=list.scrollTop,previous=rows()[0];
    const sent=await invoke('dispatchAction','send_task_message:'+JSON.stringify({projectId:reply.activeProjectId,sessionId:reply.activeSessionId,message:'/api StringBuilder'}));
    check(sent.ok,'local command');await refresh();
    check(reply.context.mode==='hold' && !reply.context.entries.length && reply.context.total>161,'hold received old messages');
    check(rows()[0]===previous && list.scrollTop===top && !follow.hidden,'new response interrupted reading');
    follow.click();await until(()=>list.textContent.includes('/api StringBuilder') && follow.hidden);
    check(input.value==='未发送草稿' && input.selectionStart===1 && input.selectionEnd===3,'scrollback changed draft');
    result.interactions=true;
  }catch(e){result.error=String(e)+' '+e.stack}
  finally{clearInterval(timer);result.done=true;await invoke('wb_write_file',{path:'timing.json',content:JSON.stringify(result)})}
})();
