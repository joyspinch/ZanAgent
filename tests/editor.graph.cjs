// Deterministic indexed project. Measure map interaction separately from source indexing.
const {chromium}=require('playwright-core');
const {loadEditor}=require('./editor.browser.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:Number(process.env.MAP_DPR||1)}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await loadEditor(page,()=>{
      localStorage.setItem('zan.projectDiagnostics','off');
      window.zan={on(){},async invoke(method,params){
        if(method==='wb_lsp_start')return {workspaceRoot:'D:/Shop',warmed:false};
        if(method==='wb_list_files')return {ok:true,files:[{path:'src/App.zan',isZan:true}]};
        if(method==='wb_read_file')return {ok:true,path:params.path,content:'class App {}',mtime:1};
        if(method==='wb_stat_file')return {ok:true,exists:true,mtime:1};
        return {ok:true};
      }};
    });
    await page.evaluate(()=>{
      const methods=Array.from({length:1200},(_,i)=>{
        const owner=`Unit${String(i).padStart(4,'0')}`;
        return {symbol:{owner,kind:'method',name:'Run',signature:'()',path:`src/${owner}.zan`,line:1,column:6},outgoing:[]};
      });
      for(const [i,{symbol:caller,outgoing}] of methods.entries())for(const offset of [1,1,2,7,117,567,899]){
        const callee=methods[(i+offset)%methods.length].symbol;
        outgoing.push({caller,callee,site:{path:caller.path,line:outgoing.length+2,column:1,offset:0}});
      }
      const snapshot={paths:methods.map(m=>m.symbol.path),methods,candidates:8400};
      window.mapFixture=kind=>{
        for(const m of methods)m.outgoing=[];
        snapshot.candidates=0;
        function link(i,j){
          const {symbol:caller,outgoing}=methods[i],callee=methods[j].symbol;
          outgoing.push({caller,callee,site:{path:caller.path,line:outgoing.length+2,column:1,offset:0}});
          snapshot.candidates++;
        }
        if(kind==='layers'){
          for(let i=0;i<1170;i++){
            const next=i-i%30+30;
            for(const k of [0,0,1,2,4,8])link(i,next+(i+k)%30);
            if(i<1140)link(i,i+60);
          }
        }else if(kind==='radial'){
          for(let i=1;i<1200;i++){link(0,i);link(i,0)}
          link(0,0);link(0,1);link(1,2);
        }else if(kind==='cycle'){
          for(let i=0;i<1200;i++)link(i,(i+1)%1200);
        }
      };
      window.ZanRelations={...ZanRelations,projectCalls:()=>snapshot,sourceOf:()=> 'Run();'};
      window.openMap=()=>ZanProjectMap.open({root:'Shop',indexing:()=>false,refresh:async()=>{},jump:async site=>{window.jumped=site;return true}});
      window.mapEl=name=>document.getElementById('map'+name);
      window.filterMap=value=>{const q=mapEl('Query');q.value=value;q.dispatchEvent(new Event('input'))};
    });
    await page.waitForTimeout(350);
    for(let round=0;round<4;round++) {
      const result=await page.evaluate(async()=>{
        const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
        const draw=mapEl('Drawing'),query=mapEl('Query');
        const start=performance.now();let last=start,max=0;
        const timer=setInterval(()=>{const now=performance.now();max=Math.max(max,now-last);last=now;},8);
        const settle=async()=>{
          while(draw.hasAttribute('aria-busy') && performance.now()-start<15000)await delay(8);
          if(draw.hasAttribute('aria-busy'))throw Error('map timed out');
          void draw.getBoundingClientRect();
        };
        openMap();await settle();const openMs=Math.round(performance.now()-start);
        await delay(50);
        const elements=draw.querySelectorAll('*').length,summary=mapEl('Summary').textContent;
        mapEl('Heat').click();await settle();await delay(50);
        mapEl('Calls').click();await settle();await delay(50);
        query.focus();
        const begin=performance.now();
        for(const s of ['U','Un','Uni','Unit','Unit1','Unit11','Unit119','Unit1199']){filterMap(s);await delay(12)}
        await settle();const filterMs=Math.round(performance.now()-begin);
        await delay(80);clearInterval(timer);
        const focus=document.activeElement===query,scope=mapEl('Scope').dataset.summary,title=mapEl('Info').querySelector('h2')?.textContent;
        mapEl('Home').click();await settle();mapEl('Close').click();await delay(100);
        return {openMs,filterMs,maxTickMs:Math.round(max),elements,summary,focus,scope,title};
      });
      console.log(round?'warm':'cold',JSON.stringify(result));
      assert.match(result.summary,/1200 个文件.*1200 个方法.*8400 处跨文件调用/);
      assert.equal(result.focus,true);assert.equal(result.title,'Unit1199.zan');assert.match(result.scope,/匹配 1 项.*显示 13 \/ 1200/);
      assert.equal(result.elements,1);
    }
    page.setDefaultTimeout(8000);
    const canvas=page.locator('#mapDrawing canvas'),heading=page.locator('#mapInfo h2');
    const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const exportMap=async(count=1200)=>{
      const downloading=page.waitForEvent('download');
      await page.click('#mapExport');
      const file=await downloading;
      const svg=fs.readFileSync(await file.path(),'utf8');
      assert.equal((svg.match(/data-node=/g)||[]).length,count);
      assert.doesNotMatch(svg,/NaN|Infinity/);
      return svg;
    };
    await page.evaluate(()=>{openMap();mapEl('Home').click()});
    await canvas.waitFor();await settle();
    const startBox=await canvas.boundingBox(),initial=await heading.innerText();
    await page.mouse.click(startBox.x+startBox.width/2,startBox.y+startBox.height/2);
    await settle();
    assert.equal(await page.innerText('#mapFit'),'100%');
    assert.equal(await heading.innerText(),initial,'overview click picked a subpixel cell');
    assert.ok(await page.evaluate(()=>mapEl('Viewport').scrollTop>17000));
    await page.click('#mapFit');await settle();
    await page.evaluate(()=>{mapEl('Query').focus();filterMap('Unit')});
    await page.keyboard.press('Enter');await settle();
    assert.ok(await canvas.evaluate(c=>document.activeElement===c));
    assert.equal(await page.innerText('#mapFit'),'100%');
    await page.evaluate(()=>mapEl('Viewport').scrollTo(18000,18000));await settle();
    const center=await page.evaluate(()=>{
      const d=mapEl('Drawing').getBoundingClientRect();
      return {x:d.left+222+30*601+15,y:d.top+222+30*600+15};
    });
    const rect=await canvas.boundingBox();
    assert.ok(rect.width<=1440 && rect.height<=900,'oversized canvas');
    await page.mouse.move(center.x,center.y);
    assert.match(await page.innerText('#mapScope'),/Unit0600.zan → Unit0601.zan · 2 处/);
    await page.mouse.click(center.x,center.y);
    assert.equal(await page.locator('#mapInfo .map-site').count(),2);
    await page.mouse.click(rect.x+20,center.y);
    assert.equal(await heading.innerText(),'Unit0600.zan');
    await page.mouse.click(center.x,rect.y+20);
    assert.equal(await heading.innerText(),'Unit0601.zan');
    await page.mouse.move(center.x,center.y);await page.mouse.down();
    await page.mouse.move(center.x-60,center.y-60,{steps:4});await page.mouse.up();await settle();
    assert.equal(await heading.innerText(),'Unit0601.zan','drag selected a different node');
    await page.mouse.click(center.x,center.y);
    assert.equal(await heading.innerText(),'Unit0602.zan → Unit0603.zan');
    await page.locator('#mapInfo .map-site .map-location').last().click();
    await page.waitForFunction(()=>!document.querySelector('#projectMap').open);
    assert.deepEqual(await page.evaluate(()=>[jumped.path,jumped.line,jumped.column]),['src/Unit0602.zan',3,1]);
    await page.evaluate(()=>openMap());await canvas.waitFor();
    await canvas.focus();await page.keyboard.press('ArrowRight');await settle();
    assert.equal(await heading.innerText(),'Unit0603.zan → Unit0604.zan');
    await page.keyboard.press('ArrowRight');
    assert.equal(await heading.innerText(),'Unit0603.zan → Unit0605.zan');
    const svg=await exportMap();
    assert.equal((svg.match(/data-a=/g)||[]).length,7200);
    assert.equal([...svg.matchAll(/→ [^<>]+ · (\d+) 处<\/title>/g)].reduce((n,m)=>n+Number(m[1]),0),8400);
    await page.click('#mapHeat');await settle();
    const heat=await exportMap();assert.match(heat,/代码热点/);
    await page.fill('#mapQuery','Unit1');
    await page.waitForFunction(()=>mapEl('Scope').dataset.summary.includes('显示 200 / 1200'));
    const partial=await exportMap(200);
    assert.match(partial,/200 \/ 1200 个节点/);
    assert.doesNotMatch(partial,/Unit0000/);
    await page.fill('#mapQuery','');
    await page.waitForFunction(()=>mapEl('Scope').dataset.summary.includes('显示 1200 / 1200'));
    await settle();
    const box=await canvas.boundingBox();
    await page.mouse.move(box.x+box.width*.31,box.y+box.height*.41);
    const target=(await page.innerText('#mapScope')).split(' · ')[0];assert.match(target,/^Unit\d+\.zan$/);
    await page.mouse.click(box.x+box.width*.31,box.y+box.height*.41);
    assert.equal(await heading.innerText(),target);
    await page.evaluate(()=>{
      const Original=window.Worker;
      window.Worker=class extends Original {
        constructor(url,...args){
          if(url==='zan-map-export.js'){window.Worker=Original;throw Error('test export retry')}
          super(url,...args);
        }
      };
      mapEl('Export').click();
    });
    assert.match(await page.innerText('#mapScope'),/导出失败/);
    await exportMap();
    let late=0;
    page.on('download',()=>late++);
    await page.evaluate(()=>{mapEl('Export').click();filterMap('nothing');mapEl('Close').click()});
    await page.waitForTimeout(200);
    assert.equal(late,0);assert.equal(await canvas.count(),0);
    assert.equal(await page.locator('#mapDrawing').getAttribute('aria-busy'),null);
    await page.evaluate(()=>{openMap();mapEl('Calls').click();mapEl('Home').click()});
    await canvas.waitFor();await canvas.focus();await page.keyboard.press('F12');
    await page.waitForFunction(()=>!document.querySelector('#projectMap').open);
    assert.equal(await page.evaluate(()=>jumped.line),1);
    console.log('PASS scroll, frozen axes, dragging, repeated calls, source, keyboard, heat, full export, retry, cancellation');
    for(const mode of ['layers','radial']){
      await page.evaluate(mode=>{ZanProjectMap.reset();mapFixture(mode);openMap()},mode);
      await settle();
      for(let round=0;round<4;round++){
        const result=await page.evaluate(async mode=>{
          const v=mapEl('Viewport'),d=mapEl('Drawing'),layout=mapEl('Layout');
          const change=value=>{layout.value=value;layout.dispatchEvent(new Event('change'))};
          const frames=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const start=performance.now();let last=start,max=0;
          const timer=setInterval(()=>{const now=performance.now();max=Math.max(max,now-last);last=now},8);
          change(mode);await frames();
          const switchMs=Math.round(performance.now()-start),elements=d.querySelectorAll('*').length;
          const begin=performance.now();
          mapEl('Query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));await frames();
          const locateMs=Math.round(performance.now()-begin);
          for(let i=1;i<=4;i++){v.scrollBy(50,35);await frames()}
          const title=mapEl('Info').querySelector('h2')?.textContent;
          change('matrix');await frames();await new Promise(ok=>setTimeout(ok,30));clearInterval(timer);
          return {switchMs,locateMs,maxTickMs:Math.round(max),elements,title};
        },mode);
        console.log(mode,round?'warm':'cold',JSON.stringify(result));
        assert.match(result.title,/Unit\d+\.zan/);
        assert.equal(result.elements,1);assert.ok(result.maxTickMs>0 && result.maxTickMs<200);
      }
      await page.selectOption('#mapLayout',mode);await settle();
      const radial=mode==='radial',caller=radial?0:60,callee=radial?1:90;
      const name=i=>`Unit${String(i).padStart(4,'0')}.zan`;
      assert.equal(await heading.innerText(),name(caller));
      const overview=await canvas.boundingBox();
      await page.mouse.dblclick(overview.x+overview.width/2,overview.y+overview.height/2);await settle();
      assert.equal(await heading.innerText(),name(caller));
      assert.equal(await page.innerText('#mapFit'),'100%');
      await canvas.focus();await page.keyboard.press('ArrowRight');await settle();
      const pair=`${name(caller)} → ${name(callee)}`;
      assert.equal(await heading.innerText(),pair);
      assert.equal(await page.locator('#mapInfo .map-site').count(),2);
      const target=await page.evaluate(()=>{
        const v=mapEl('Viewport'),c=mapEl('Drawing').firstElementChild;
        const ctx=c.getContext('2d');
        const colors=new Set(new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer));
        return [v.scrollLeft,v.scrollTop,colors.size];
      });
      assert.ok(target[2]>30,'no labels or cards drawn');
      await page.evaluate(()=>{document.documentElement.dataset.theme='light';window.dispatchEvent(new Event('zan-theme-change'))});
      await settle();
      assert.equal(await heading.innerText(),pair);
      assert.ok(await canvas.evaluate(c=>document.activeElement===c));
      assert.deepEqual(await page.evaluate(()=>[mapEl('Viewport').scrollLeft,mapEl('Viewport').scrollTop]),target.slice(0,2));
      const full=await exportMap();
      assert.match(full,radial?/环形聚焦/:/分层调用图/);
      assert.match(full,/#f6f8fc/);
      assert.equal((full.match(/data-a=/g)||[]).length,radial?2398:6990);
      assert.doesNotMatch(full,/data-a="(\d+)" data-b="\1"/);
      if(radial){
        assert.doesNotMatch(full,/data-a="1" data-b="2"/);
        assert.match(full,/内部 1/);
      }
      const pointOnLine=async(a,b)=>{
        const path=full.match(new RegExp(`data-a="${a}" data-b="${b}" d="([^"]+)"`))[1];
        const pt=await page.evaluate(d=>{
          const path=document.createElementNS('http://www.w3.org/2000/svg','path');
          path.setAttribute('d',d);
          const length=path.getTotalLength(),{x,y}=path.getPointAtLength(length/2);
          const ctx=document.createElement('canvas').getContext('2d'),stroke=new Path2D(d);
          ctx.lineWidth=8;
          for(let i=1;i<100;i++){
            const point=path.getPointAtLength(length*i/100);
            if(!ctx.isPointInStroke(stroke,point.x,point.y))throw Error(`Canvas missed SVG curve at ${i}%`);
          }
          const draw=mapEl('Drawing'),v=mapEl('Viewport');
          v.scrollTo(draw.offsetLeft+x-v.clientWidth/2,draw.offsetTop+y-v.clientHeight/2);
          const r=draw.getBoundingClientRect();return {x:r.left+x,y:r.top+y};
        },path);
        await settle();await page.mouse.move(pt.x,pt.y);
        assert.equal(await page.innerText('#mapScope'),`${name(a)} → ${name(b)} · ${a===caller?2:1} 处`);
        await page.mouse.click(pt.x,pt.y);
        assert.equal(await heading.innerText(),`${name(a)} → ${name(b)}`);
      };
      await page.getByText('返回节点详情',{exact:true}).click();
      if(radial)await pointOnLine(callee,caller);
      await pointOnLine(caller,callee);
      await page.locator('#mapInfo .map-site .map-location').last().click();
      await page.waitForFunction(()=>!document.querySelector('#projectMap').open);
      assert.deepEqual(await page.evaluate(()=>[jumped.path,jumped.line,jumped.column]),['src/'+name(caller),radial?1202:3,1]);
      await page.evaluate(()=>{document.documentElement.dataset.theme='dark';window.dispatchEvent(new Event('zan-theme-change'))});
    }
    for(const kind of ['cycle','isolated']){
      await page.evaluate(kind=>{ZanProjectMap.reset();mapFixture(kind);openMap()},kind);
      await page.selectOption('#mapLayout','layers');await settle();
      const box=await canvas.boundingBox();
      assert.ok(box.width>=95);
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await settle();
      assert.equal(await page.innerText('#mapFit'),'100%');
      assert.ok(await page.evaluate(()=>mapEl('Viewport').scrollTop>9000));
      const svg=await exportMap();
      assert.equal((svg.match(/data-a=/g)||[]).length,kind==='cycle'?1200:0);
      await page.click('#mapClose');await settle();
    }
    console.log('PASS layered and radial navigation, theme, reciprocal curves, source locations, full exports, cycle and isolated nodes');
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
