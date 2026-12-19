// WebView2 fixture for -PreviewColdStart. Use the same designer RPC and Retry
// program as -ExitGuard. Retry sleeps without creating a GUI of its own.
(async()=>{
  const rpc=(method,args={})=>zan.invoke(method,args);
  const root=(await rpc('wb_workspace_info')).rootPath;
  if(!/\/zan-project-check-[a-f\d]{32}$/i.test(root.replaceAll('\\','/')))return;
  const pause=()=>new Promise(resolve=>setTimeout(resolve,40));
  const now=()=>performance.now();
  const check=(ok,reason)=>{if(!ok)throw Error(reason)};
  let stage='ready', last='idle', exitCode=0;
  const report=async(name,data={})=>{
    const response=await rpc('wb_write_file',{expectedRoot:root,path:`preview-${name}.txt`,content:JSON.stringify(data)});
    check(response?.ok,'report');
  };
  async function confirmed(name){
    const deadline=now()+10000;
    do {
      const reply=await rpc('wb_read_file',{expectedRoot:root,path:`preview-ack-${name}.txt`});
      if(reply.ok && reply.content===name)return;
      await pause();
    } while(now()<deadline);
    throw Error('host-confirmation');
  }
  const status=async ticket=>{
    const state=await rpc('wb_designer_preview_status');
    check(state?.ticket===ticket && state.root===root,'foreign-status');
    last=state.phase;
    exitCode=state.exitCode;
    check(state.ok && !['error','exited'].includes(last),'preview-ended');
    return state;
  };
  async function waitFor(ticket,target,deadline){
    while(now()<deadline){
      const state=await status(ticket);
      check(now()<=deadline,'deadline');
      if(state.phase===target && (target==='cancelled'?state.pid===0:state.pid>0))return state;
      check(target==='cancelled'?state.phase==='stopping':state.phase==='building','unexpected-transition');
      await pause();
    }
    throw Error('deadline');
  }
  const stop=ticket=>rpc('wb_designer_preview_stop',{ticket,expectedRoot:root});
  try {
    const readyBy=now()+15000;
    while(window.ZanEditor?.getActivePath()!=='src/App.zan'){
      check(now()<readyBy,'editor-startup');
      await pause();
    }
    document.getElementById('btnModeDesigner').click();
    ZanDesigner.loadTemplate('blank');
    const input={...ZanDesigner.getGeneratedCode(),expectedRoot:root,className:'Retry',
      zan:'using System.Threading; class Retry { static void Main() { Thread.Sleep(60000); } }'};
    check(input.html && (await rpc('wb_designer_preview_status')).phase==='idle','initial-state');
    await report(stage);
    await confirmed(stage);
    const tickets=new Set();
    let previous, cancelMs;
    for(const run of ['cold','warm','cancel','retry']){
      stage=run+'-building';
      const started=now(), deadline=started+(run==='cold'?60000:10000);
      const launch=await rpc('wb_designer_preview',input);
      check(launch?.ok && launch.started && launch.className==='Retry' && launch.ticket &&
        !tickets.has(launch.ticket),'launch');
      const ticket=launch.ticket;
      tickets.add(ticket);
      const build=await waitFor(ticket,'building',deadline);
      await report(stage,{pid:build.pid,ms:Math.round(now()-started),cancelMs});
      if(run==='cancel'){
        await confirmed(stage);
        const live=await status(ticket);
        check(live.phase==='building' && live.pid===build.pid,'missed-build-cancellation');
      } else {
        if(run==='retry')check((await stop(previous)).ok===false,'stale-stop');
        // Measure to first running status, without waiting for host PID checks.
        const running=await waitFor(ticket,'running',deadline);
        const ms=Math.round(now()-started);
        await confirmed(stage);
        stage=run+'-running';
        await report(stage,{pid:running.pid,ms});
        await confirmed(stage);
        const live=await status(ticket);
        check(live.phase==='running' && live.pid===running.pid,'runtime-lost');
      }
      stage=run+'-cancelled';
      const stopping=now();
      check((await stop(ticket)).ok,'stop');
      await waitFor(ticket,'cancelled',stopping+10000);
      const ms=Math.round(now()-stopping);
      previous=ticket;
      if(run==='cancel'){
        // No host handshake, artificial delay or file write before the retry.
        cancelMs=ms;
        continue;
      }
      await report(stage,{ms});
      await confirmed(stage);
    }
    document.getElementById('btnModeEditor').click();
    document.getElementById('btnClose').click();
  } catch(error) {
    const reason=/^[a-z-]+$/.test(error.message)?error.message:'bridge-error';
    await report('failure',{stage,reason,last,exitCode});
  }
})();
