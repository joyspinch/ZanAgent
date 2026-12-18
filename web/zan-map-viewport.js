// Large project maps keep the full model. Only the viewport has a pixel buffer.
(function(global){
  'use strict';
  function create(draw,viewport,chart) {
    const {matrix,pos,maximum,cell,margin,links,root}=chart;
    let p=chart.palette;
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    if(!ctx)return null;
    const nodes=Array.from(pos.keys());
    const strokes=[],calls=matrix || !!links;
    let paths=new Map();
    const overview=()=>matrix?scale*cell<5:!!links && scale<.24;
    let frame=0,scale=1,selected,edge;
    canvas.tabIndex=0;
    canvas.setAttribute('role','group');
    canvas.setAttribute('aria-keyshortcuts','ArrowDown ArrowUp Enter F12'+(calls?' ArrowLeft ArrowRight':''));
    draw.replaceChildren(canvas);
    function geometry(){
      const v=viewport.getBoundingClientRect(),d=draw.getBoundingClientRect();
      const x=Math.max(0,v.left-d.left),y=Math.max(0,v.top-d.top);
      const w=Math.min(viewport.clientWidth,d.width-x),h=Math.min(viewport.clientHeight,d.height-y);
      return {x,y,w,h,left:d.left+x,top:d.top+y,bar:matrix && scale>=.42?Math.min(margin*scale,w*.32,h*.32):0};
    }
    function box(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
    function text(value,x,y,size,color,width,align='center'){
      ctx.font=`${size}px Consolas, Microsoft YaHei UI, monospace`;
      ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(value,x,y,width);
    }
    function outline(x,y,w,h){ctx.strokeStyle=p.links[1];ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,w-2,h-2)}
    function paintMatrix({x,y,w,h,bar}){
      const step=cell*scale,origin=margin*scale;
      const lower=(v)=>Math.max(0,Math.floor((v+bar-origin)/step));
      const upper=(v)=>Math.min(nodes.length,Math.ceil((v-origin)/step));
      const first=lower(y),last=upper(y+h),left=lower(x),right=upper(x+w);
      const row=edge?.a || selected,col=edge?.b || selected;
      box(bar,bar,w,h,p.grid);
      if(step>=10){
        for(let i=first;i<last;i++)box(bar,origin+i*step-y,w,1,p.canvas);
        for(let i=left;i<right;i++)box(origin+i*step-x,bar,1,h,p.canvas);
      }
      ctx.globalAlpha=.24;
      if(pos.has(row))box(bar,pos.get(row).y*scale-y,w,Math.max(1,step),p.links[2]);
      if(pos.has(col))box(pos.get(col).x*scale-x,bar,Math.max(1,step),h,p.links[1]);
      ctx.globalAlpha=1;
      const size=Math.max(1,step*.9);
      for(let i=first;i<last;i++){
        const cy=origin+i*step-y;
        for(const [n,link] of nodes[i].to){
          const target=pos.get(n);if(!target)continue;
          const cx=target.x*scale-x;if(cx+step<=bar || cx>=w)continue;
          const count=link.sites.length;
          box(cx+scale,cy+scale,size,size,chart.cellColor(count));
          if(step>=12)text(count,cx+step/2,cy+step/2,Math.min(22,Math.max(10,step*.45)),'white',size-1);
          if(edge===link && step>=5)outline(cx,cy,step,step);
        }
      }
      if(!bar)return;
      const font=Math.min(16,Math.max(10,scale*13));
      const label=n=>n.symbol?n.label:n.label.replace(/\.zan$/i,'');
      for(let i=first;i<last;i++){
        const cy=origin+i*step-y,n=nodes[i];
        box(0,cy,bar,step,i%2?p.row:p.alternate);
        text(label(n),bar-6,cy+step/2,font,p.label,bar-12,'right');
        if(row===n)outline(0,cy,bar,step);
      }
      for(let i=left;i<right;i++){
        const cx=origin+i*step-x,n=nodes[i];
        box(cx,0,step,bar,i%2?p.row:p.alternate);
        ctx.save();ctx.translate(cx+step/2,bar-6);ctx.rotate(-Math.PI/2);
        text(label(n),0,0,font,p.label,bar-12,'left');ctx.restore();
        if(col===n)outline(cx,0,step,bar);
      }
      box(0,0,bar,bar,p.canvas);
      text('列 ↓ 被调用者',bar/2,bar*.36,font,p.links[1],bar-10);
      text('行 → 调用者',bar/2,bar*.64,font,p.links[2],bar-10);
    }
    function paintHeat({x,y,w,h}){
      for(const [n,r] of pos){
        const u=r.x*scale-x,v=r.y*scale-y,bw=Math.max(1,(r.w-3)*scale),bh=Math.max(1,(r.h-3)*scale);
        if(u+bw<0||v+bh<0||u>=w||v>=h)continue;
        const count=n.incoming.length;
        box(u,v,bw,bh,p.heat[count?1+Math.round(4*count/maximum):0]);
        if(bw>19 && bh>14)text(bw>54?count+' 处':count,u+bw/2,v+bh*(bh>32?.32:.5),Math.min(20,bh*.55),p.heatTitle,bw-6);
        if(bw>45 && bh>32)text(n.label,u+bw/2,v+bh*.7,13,p.title,bw-8);
        if(n===selected)outline(u,v,bw,bh);
      }
    }
    // A mutual spoke's quadratic control point is 22 units off its chord.
    // Reject distant spokes before asking the browser to flatten their curves.
    function nearSpoke(link,x,y,radius){
      const a=pos.get(link.a),b=pos.get(link.b),dx=b.x-a.x,dy=b.y-a.y;
      const t=Math.max(0,Math.min(1,((x-a.x-109)*dx+(y-a.y-29)*dy)/(dx*dx+dy*dy)));
      return (x-a.x-109-t*dx)**2+(y-a.y-29-t*dy)**2<=(radius+11)**2;
    }
    function paintConnections({x,y,w,h}){
      const {sx,sy}=chart,small=overview(),shown=new Set(),plain=[],accent=[],current=new Map();
      for(const [n,r] of pos){
        if((r.x+218)*sx>=x-40 && (r.y+58)*sy>=y-40 && r.x*sx<x+w+40 && r.y*sy<y+h+40)shown.add(n);
      }
      strokes.length=0;
      const center=root || selected,radius=Math.hypot(w,h)/2/scale+10;
      for(const link of links){
        const {a,b}=link;
        const tone=edge?(link===edge?2:0):b===center?1:a===center?2:0;
        // At overview scale show the selected neighborhood, keeping the rest of the cards legible.
        if(small && (!tone || (root && !edge && selected!==root && a!==selected && b!==selected)))continue;
        if(!small && !shown.has(a) && !shown.has(b) && link!==edge){
          if(root?!nearSpoke(link,(x+w/2)/scale,(y+h/2)/scale,radius):!tone)continue;
        }
        (tone?accent:plain).push({link,tone});
      }
      ctx.save();ctx.translate(-x,-y);ctx.scale(sx,sy);
      for(const batch of [plain,accent]){
        ctx.globalAlpha=batch===plain ? .46 : small && batch.length>100 ? .12 : 1;
        for(const item of batch){
          const {link,tone}=item;
          ctx.strokeStyle=p.links[tone];ctx.lineWidth=small ? .8/Math.max(sx,sy) : link.sites.length>1?2.4:1.5;
          if(small && root && scale*11<.5){
            const a=pos.get(link.a),b=pos.get(link.b);
            ctx.beginPath();ctx.moveTo(a.x+109,a.y+29);ctx.lineTo(b.x+109,b.y+29);ctx.stroke();
            continue;
          }
          let curve=paths.get(link);
          if(!curve){
            curve=chart.route(link);curve.path=new Path2D(curve.d);
          }
          current.set(link,curve);
          ctx.stroke(curve.path);
          if(small)continue;
          strokes.push({link,tone,path:curve.path});
          const u=curve.x*sx-x,v=curve.y*sy-y;
          if(u<-40 || u>w+40 || v<-40 || v>h+40)continue;
          ctx.save();ctx.translate(curve.x,curve.y);ctx.rotate(curve.angle);
          ctx.fillStyle=p.links[tone];ctx.beginPath();ctx.moveTo(1,0);ctx.lineTo(-7,-4);ctx.lineTo(-7,4);ctx.fill();ctx.restore();
        }
      }
      paths=current;
      ctx.restore();
      for(const n of shown){
        const r=pos.get(n),u=r.x*sx-x,v=r.y*sy-y,bw=Math.max(1,218*sx),bh=Math.max(1,58*sy);
        const tone=n===selected?1:n===edge?.a?2:0;
        if(small){
          box(u,v,bw,bh,tone?p.links[tone]:p.border);
          continue;
        }
        box(u,v,bw,bh,p.card);
        ctx.strokeStyle=tone?p.links[tone]:p.border;ctx.lineWidth=tone?2.5:1;
        ctx.strokeRect(u,v,bw,bh);
        box(u+sx,v+10*sy,3*sx,38*sy,n.incoming.length?'#57b9ed':'#6cbf9b');
        const detail=scale>=.64;
        text(chart.label(n),u+13*sx,v+(detail?19:29)*sy,Math.max(10,13*scale),p.title,192*sx,'left');
        if(detail)text(chart.countsLabel(n),u+13*sx,v+40*sy,Math.max(9,11*scale),p.detail,192*sx,'left');
      }
      if(small && shown.has(selected)){
        const r=pos.get(selected);
        outline(r.x*sx-x-2,r.y*sy-y-2,218*sx+4,58*sy+4);
      }
    }
    function hitConnection(x,y){
      // Use model coordinates even on high DPI screens. Never guess between overlapping strokes.
      ctx.save();ctx.resetTransform();ctx.lineWidth=Math.max(3,8/scale);
      let match,ambiguous=false;
      for(let i=strokes.length-1;i>=0;i--){
        const s=strokes[i];
        if(match?.tone && !s.tone)break;
        if(root && !nearSpoke(s.link,x,y,ctx.lineWidth/2))continue;
        if(!ctx.isPointInStroke(s.path,x,y))continue;
        if(match){ambiguous=true;break}
        match=s;
      }
      ctx.restore();
      return ambiguous?null:match?.link;
    }
    function paint(){
      frame=0;
      const g=geometry();if(g.w<=0 || g.h<=0)return;
      const ratio=Math.min(2,global.devicePixelRatio||1);
      const width=Math.ceil(g.w*ratio),height=Math.ceil(g.h*ratio);
      if(canvas.width!==width)canvas.width=width;
      if(canvas.height!==height)canvas.height=height;
      Object.assign(canvas.style,{left:g.x+'px',top:g.y+'px',width:g.w+'px',height:g.h+'px'});
      ctx.setTransform(ratio,0,0,ratio,0,0);box(0,0,g.w,g.h,p.canvas);
      if(matrix)paintMatrix(g);else if(links)paintConnections(g);else paintHeat(g);
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(paint)}
    function hit(e){
      const g=geometry(),dx=e.clientX-g.left,dy=e.clientY-g.top,x=(dx+g.x)/chart.sx,y=(dy+g.y)/chart.sy;
      if(dx<0 || dx>=g.w || dy<0 || dy>=g.h)return null;
      if(matrix){
        const a=dy>=g.bar && nodes[Math.floor((y-margin)/cell)],b=dx>=g.bar && nodes[Math.floor((x-margin)/cell)];
        if(dx<g.bar || dy<g.bar)return a || b || null;
        if(!a || !b)return null;
        return a.to.get(b) || (a===b?a:null);
      }
      for(const [n,r] of pos)if(x>=r.x && x<r.x+(r.w||218) && y>=r.y && y<r.y+(r.h||58))return n;
      if(links)return hitConnection(x,y);
      return null;
    }
    function mark(n,link){
      selected=n;edge=link;
      const name=link?`${link.a.label} → ${link.b.label} · ${link.sites.length} 处`:n?.label||'';
      const title=matrix?'调用矩阵':root?'环形聚焦':links?'分层调用图':'代码热点';
      canvas.setAttribute('aria-label',`${title} · ${name}。上下选择节点，${calls?'左右查看传出调用，':''}回车定位，F12 跳到源码`);
      schedule();
    }
    function move(key){
      if(!selected)return;
      if(key==='ArrowDown'||key==='ArrowUp')return nodes[(nodes.indexOf(selected)+(key==='ArrowDown'?1:-1)+nodes.length)%nodes.length];
      if(calls && (key==='ArrowLeft'||key==='ArrowRight')){
        const outgoing=[...(edge?.a||selected).to.values()].filter(l=>pos.has(l.b) && (!root || l.a===root || l.b===root));
        if(!outgoing.length)return;
        const step=key==='ArrowLeft'?-1:1;
        const index=edge?outgoing.indexOf(edge):(step<0?0:-1);
        return outgoing[(index+step+outgoing.length)%outgoing.length];
      }
    }
    viewport.addEventListener('scroll',schedule);
    return {canvas,mark,move,hit,schedule,overview,zoom(value){scale=value;schedule()},
      recolor(palette){p=chart.palette=palette;schedule()},
      destroy(){viewport.removeEventListener('scroll',schedule);cancelAnimationFrame(frame);canvas.remove()}};
  }
  global.ZanMapViewport={create};
})(window);
