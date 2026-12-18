// Local project map. All counts refer to resolved source locations, never runtime events.
(function(global) {
  'use strict';
  const methodName=s=>s.builtin && s.ctor ? `new ${s.owner}${s.signature}` : `${s.owner}.${s.name}${s.signature}`;
  const callKind=(builtins,total)=>!builtins?'库调用':builtins===total?'内建调用':'库与内建调用';
  const basename=p=>p.split(/[\\/]/).pop();
  const byHeat=(a,b)=>b.incoming.length-a.incoming.length || b.outgoing.length-a.outgoing.length || a.label.localeCompare(b.label) || a.path.localeCompare(b.path);
  function build(snapshot,level,cross=false) {
    const nodes=[], edges=[], files=new Map(), methods=new Map();
    function add(path,symbol) {
      const label=symbol?methodName(symbol):basename(path);
      const n={id:nodes.length,label,path,symbol,members:[],callbacks:[],external:[],local:[],incoming:[],outgoing:[],from:new Set(),to:new Map()};
      nodes.push(n);
      return n;
    }
    if (level==='file') for (const p of snapshot.paths) files.set(p,add(p));
    for (const {symbol,callbacks} of snapshot.methods) {
      const node=files.get(symbol.path) || add(symbol.path,symbol);
      node.members.push(symbol);
      const links=snapshot.libraryCallbacks?.get(symbol)?.callbacks || callbacks;
      if (links?.length) node.callbacks.push(...links);
      methods.set(symbol,node);
    }
    for (const slot of snapshot.slots || []) files.get(slot.symbol.path)?.callbacks.push(...slot.callbacks);
    for (const node of nodes) if (node.callbacks.length) node.callbacks=[...new Set(node.callbacks)].sort((a,b)=>
      a.site.path.localeCompare(b.site.path) || a.site.line-b.site.line || a.site.column-b.site.column);
    let count=0, internal=0, localCount=0;
    for (const {symbol,outgoing} of snapshot.methods) {
      const a=methods.get(symbol);
      for (const call of outgoing) {
        const b=methods.get(call.callee);
        if (!b) continue;
        if (cross && a.path===b.path) {internal++;continue}
        count++;
        // File-internal calls and direct recursion belong in the inspector, never a self-edge.
        if (a===b) {a.local.push(call);localCount++;continue}
        a.outgoing.push(call); b.incoming.push(call);
        if (!a.to.has(b)) {
          const edge={a,b,sites:[]};
          edges.push(edge);a.to.set(b,edge);b.from.add(a);
        }
        a.to.get(b).sites.push(call);
      }
    }
    const external=snapshot.external || [];
    for (const call of external) methods.get(call.caller)?.external.push(call);
    for (const n of nodes) n.search=[n.path,...n.members.map(methodName),...n.callbacks.map(c=>c.lambda ? c.lambda.name : (c.field || c.api).owner+'.'+(c.field || c.api).name)].join('\n').toLowerCase();
    for (const n of nodes) n.libraryNames=n.external.map(c=>externalLabel(c).toLowerCase());
    return {nodes,edges,methods,count,cross,internal,localCount,level,unmatched:snapshot.unmatched || [],fileCount:snapshot.paths.length,lambdaArgumentCount:snapshot.lambdaArgumentCount || 0,builtinCount:snapshot.builtinCount || 0,external:external.length,unresolved:snapshot.candidates-count-internal-external.length};
  }

  const externalLabel=c=>c.library+' · '+methodName(c.callee);
  function searchNodes(nodes,query) {
    const counts=new Map();
    let total=0,builtins=0,onlyLibrary=!!query;
    const matches=nodes.filter(n=>{
      const local=!query || n.search.includes(query);
      if (local) onlyLibrary=false;
      if (!query) return true;
      let count=0;
      n.libraryNames.forEach((name,i)=>{
        if (!name.includes(query)) return;
        count++;
        if (n.external[i].callee.builtin) builtins++;
      });
      if (count) {counts.set(n,count);total+=count}
      return local || count;
    });
    matches.sort(onlyLibrary ? (a,b)=>counts.get(b)-counts.get(a) || byHeat(a,b) : byHeat);
    return {matches,counts,total,builtins,onlyLibrary:onlyLibrary && total>0};
  }
  function libraryGroups(calls) {
    const groups=new Map();
    for (const call of calls) {
      const {callee:m}=call;
      const id=global.ZanRelations.libraryKey(m);
      if (!groups.has(id)) groups.set(id,{label:externalLabel(call),callee:m,sites:[]});
      groups.get(id).sites.push(call);
    }
    return [...groups.values()].sort((a,b)=>b.sites.length-a.sites.length || a.label.localeCompare(b.label));
  }

  // Iterative Kosaraju followed by longest path ranks on the acyclic component graph.
  // This keeps mutually recursive methods together and permits very long call chains.
  function layout(nodes) {
    const visible=new Set(nodes), seen=new Set(), order=[], group=new Map(), groups=[];
    for (const root of nodes) {
      if (seen.has(root)) continue;
      seen.add(root);
      const stack=[root.to.keys()], path=[root];
      while (stack.length) {
        const {value:n,done}=stack.at(-1).next();
        if (done) {order.push(path.pop());stack.pop();continue}
        if (!visible.has(n) || seen.has(n)) continue;
        seen.add(n);path.push(n);stack.push(n.to.keys());
      }
    }
    for (const root of order.reverse()) {
      if (group.has(root)) continue;
      const g={rank:0,nodes:[root]}; groups.push(g); group.set(root,g);
      for (const n of g.nodes) for (const prev of n.from) if (visible.has(prev) && !group.has(prev)) {
        group.set(prev,g);g.nodes.push(prev);
      }
    }
    const cols=[],pos=new Map(),isolated=[];
    for (const g of groups) for (const n of g.nodes) {
      let connected=false;
      for (const next of n.to.keys()) {
        const other=group.get(next);
        if (!other) continue;
        connected=true;
        if (other!==g) other.rank=Math.max(other.rank,g.rank+1);
      }
      if (!connected && !g.rank) isolated.push(n);
      else (cols[g.rank] ||= []).push(n);
    }
    const rows=cols.reduce((m,c)=>Math.max(m,c.length),1);
    const width=Math.max(cols.length,Math.min(5,Math.ceil(Math.sqrt(isolated.length/2))),1);
    const pitch=293,step=94;
    cols.forEach((col,x)=>{
      col.forEach((n,y)=>pos.set(n,{x:42+x*pitch,y:54+(y+(rows-col.length)/2)*step}));
    });
    const base=cols.length?rows*step+68:40;
    isolated.sort(byHeat).forEach((n,i)=>pos.set(n,{x:42+(i%width)*pitch,y:base+Math.floor(i/width)*step}));
    return {pos,w:width*pitch+10,h:base+Math.ceil(isolated.length/width)*step+15};
  }

  // Partition by summed weight on the longest side, reserving one unit for a zero-site method.
  function heatLayout(nodes,aspect=1.5) {
    const area=Math.max(720000,nodes.length*24000),w=Math.round(Math.sqrt(area*aspect)),h=Math.round(area/w);
    const sorted=nodes.slice().sort(byHeat), sums=[0],pos=new Map();
    for (const n of sorted) sums.push(sums.at(-1)+1+n.incoming.length);
    function split(i,j,x,y,w,h) {
      if (j-i===1) {pos.set(sorted[i],{x,y,w,h});return}
      let k=i+1;
      const total=sums[j]-sums[i];
      while (k+1<j && Math.abs(2*(sums[k+1]-sums[i])-total)<Math.abs(2*(sums[k]-sums[i])-total)) k++;
      const r=(sums[k]-sums[i])/total;
      if (w>=h) {split(i,k,x,y,w*r,h);split(k,j,x+w*r,y,w*(1-r),h)}
      else {split(i,k,x,y,w,h*r);split(k,j,x,y+h*r,w,h*(1-r))}
    }
    if (nodes.length) split(0,nodes.length,0,0,w,h);
    return {pos,w,h};
  }

  const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const clip=(text,len)=>text.length<=len?text:text.slice(0,Math.max(1,len-1))+'…';
  // Include resolved colors in standalone SVGs, independent of the host stylesheet.
  const dark = {
    canvas:'#0c1520', title:'#f1f6fc', label:'#d4e3f4', detail:'#afc5d7',
    card:'#142334', border:'#405c73', grid:'#152537', row:'#111e2c', alternate:'#0e1a28',
    links:['#6689a5','#63c8ff','#f2b05d'], nodeBorder:'#91b8d4',
    heat:['#223549','#195278','#116860','#785028','#963f2a','#a72f41'], heatTitle:'#fff', heatText:'#d8e6f4'
  };
  const light = {
    canvas:'#f6f8fc', title:'#15253b', label:'#223e5d', detail:'#445a72',
    card:'#ffffff', border:'#a3bbd2', grid:'#e4ecf5', row:'#eaf1f9', alternate:'#f1f5fb',
    links:['#7791ad','#0066c1','#b54d00'], nodeBorder:'#497291',
    heat:['#e0e8f3','#b8e1ff','#94dfd0','#ffdc97','#ffa783','#ff8995'], heatTitle:'#14243b', heatText:'#293952'
  };
  const themePalette=()=>document.documentElement.dataset.theme==='light'?light:dark;
  // Keep spokes straight and size the ellipse so adjacent labels never overlap.
  function radialLayout(nodes,root) {
    const peers=nodes.filter(n=>n!==root);
    const relation=n=>root.from.has(n)?root.to.has(n)?1:0:2;
    peers.sort((a,b)=>relation(a)-relation(b) || byHeat(a,b));
    const points=peers.map((n,i)=>{
      const angle=2*Math.PI*i/peers.length-Math.PI/2;
      return {n,x:1.75*Math.cos(angle),y:Math.sin(angle)};
    });
    let r=168;
    if (points.length>1) points.forEach((p,i)=>{
      const q=points[(i+1)%points.length];
      r=Math.max(r,Math.min(242/Math.abs(p.x-q.x),82/Math.abs(p.y-q.y)));
    });
    const center={x:Math.ceil(r*1.75)+20,y:Math.ceil(r)+24}, pos=new Map([[root,center]]);
    for (const {n,x,y} of points) pos.set(n,{x:center.x+x*r,y:center.y+y*r});
    return {pos,w:2*center.x+218,h:2*center.y+58};
  }
  // The canvas, hit tests and SVG share exactly the same curves and endpoints.
  function route({a,b},pos,root) {
    const p=pos.get(a),q=pos.get(b);
    if(!root){
      const x=p.x+218,y=p.y+29,u=q.x-3,v=q.y+29;
      if(p.x===q.x){
        const side=y<v?1:-1,s=side===1?x:p.x;
        return {d:`M${s} ${y}c${side*39} 0 ${side*39} ${v-y} ${side*3} ${v-y}`,x:s+side*3,y:v,angle:side===1?Math.PI:0};
      }
      const t=13+(a.id%5)*5;
      const d=q.x-p.x>294?
        `M${x} ${y}Q${x+25} ${y} ${x+25} ${y-25}V${t+10}q0 -10 10 -10H${u-35}q10 0 10 10V${v-25}Q${u-25} ${v} ${u} ${v}`:
        `M${x} ${y}C${x+44} ${y} ${u-44} ${v} ${u} ${v}`;
      return {d,x:u,y:v,angle:0};
    }
    const dx=q.x-p.x,dy=q.y-p.y,len=Math.hypot(dx,dy);
    const ux=dx/len,uy=dy/len;
    const cut=Math.min(109/Math.abs(ux),29/Math.abs(uy));
    const x=p.x+109,y=p.y+29,bend=b.to.has(a)?22:0;
    const cx=x+dx/2-uy*bend,cy=y+dy/2+ux*bend,u=x+dx-ux*(cut+3),v=y+dy-uy*(cut+3);
    const startX=x+ux*cut,startY=y+uy*cut;
    let d=`M${startX} ${startY}`;
    // Chromium can flatten a long, shallow quadratic to its chord in isPointInStroke.
    // Split it exactly at equal parameter intervals so opposite directions stay distinct.
    const parts=bend && len>4000?4:1;
    const at=(a,c,b,t,s)=>a*(1-t)*(1-s)+c*(t+s-2*t*s)+b*t*s;
    for(let i=1;i<=parts;i++){
      const t=i/parts,s=(i-1)/parts;
      d+=`Q${at(startX,cx,u,t,s)} ${at(startY,cy,v,t,s)} ${at(startX,cx,u,t,t)} ${at(startY,cy,v,t,t)}`;
    }
    return {d,x:u,y:v,angle:Math.atan2(v-cy,u-cx)};
  }
  const countsLabel=n=>`${n.incoming.length} 传入  ${n.outgoing.length} 传出${n.local.length?'  '+(n.symbol?'递归 ':'内部 ')+n.local.length:''}`;
  function connections(model,nodes,root,palette,positions){
    const {pos,w,h}=positions || (root?radialLayout(nodes,root):layout(nodes));
    const links=model.edges.filter(({a,b})=>(!root || a===root || b===root) && pos.has(a) && pos.has(b));
    return {pos,w,h,links,root,palette,route:link=>route(link,pos,root),countsLabel,label:n=>clip(n.label,24)};
  }
  // Sparse adjacency matrix. One SVG element per resolved pair, not per possible pair.
  const cellColor=k=>k===1?'#1d5d83':k<=3?'#156f73':k<=9?'#925421':'#ab3942';
  function matrixDrawing(model,nodes,palette,viewport=false) {
    const cell=30,margin=222,side=nodes.length*cell,w=margin+side+14,h=w;
    const pos=new Map(),labels=[],cells=[];
    const sorted=nodes.slice().sort((a,b)=>a.path.localeCompare(b.path)||a.symbol?.line-b.symbol?.line||a.label.localeCompare(b.label));
    if(viewport){
      sorted.forEach((n,i)=>pos.set(n,{x:margin+i*cell,y:margin+i*cell,w:cell,h:cell}));
      return {palette,w,h,pos,matrix:true,cellColor,cell,margin};
    }

    const ticks=`<pattern id="mapGrid" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse" x="${margin}" y="${margin}"><rect width="29" height="29" fill="${palette.grid}"/></pattern>`;
    for (const [i,n] of sorted.entries()) {
      const u=margin+i*cell;
      pos.set(n,{x:u,y:u,w:cell,h:cell});
      const label=esc(clip(n.symbol?n.label:n.label.replace(/\.zan$/i,''),26));
      const title=esc(`${n.label} · ${n.path} · ${n.incoming.length} 处调用`);
      const head=`<title>${title}</title><rect x="0" y="0" width="${margin-5}" height="29" fill="${i%2?palette.row:palette.alternate}"/><text x="${margin-12}" y="20" text-anchor="end" font-size="13" fill="${palette.label}">${label}</text>`;
      labels.push(`<g data-node="${n.id}" tabindex="0" role="button" aria-label="${title}" transform="translate(0 ${u})">${head}</g><g data-axis="${n.id}" transform="translate(${u} ${margin}) rotate(-90)"><title>${title}</title><rect x="4" width="${margin-4}" height="29" fill="${i%2?palette.row:palette.alternate}"/><text x="11" y="20" font-size="13" fill="${palette.label}">${label}</text></g>`);
    }
    for(const {a,b,sites} of model.edges) {
      if (!pos.has(a) || !pos.has(b)) continue;
      const x=pos.get(b).x,y=pos.get(a).y,k=sites.length;
      const fill=cellColor(k);
      const title=esc(`${a.label} → ${b.label} · ${k} 处`);
      cells.push(`<g data-a="${a.id}" data-b="${b.id}" transform="translate(${x} ${y})" role="button" tabindex="0" aria-label="${title}"><title>${title}</title><rect x="1" y="1" width="27" height="27" rx="4" fill="${fill}"/><text x="14.5" y="19" text-anchor="middle" font-size="${k>99?10:13}" fill="#fff">${k}</text></g>`);
    }
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Consolas, Microsoft YaHei UI, monospace"><defs>${ticks}</defs><rect width="100%" height="100%" fill="${palette.canvas}"/><rect x="${margin}" y="${margin}" width="${side}" height="${side}" fill="url(#mapGrid)"/><text x="18" y="75" font-size="19" font-weight="600" fill="${palette.title}">调用矩阵</text><text x="18" y="111" font-size="14" fill="${palette.links[1]}">列 ↓ 被调用者</text><text x="18" y="140" font-size="14" fill="${palette.links[2]}">行 → 调用者</text><text x="18" y="177" font-size="12" fill="${palette.detail}">数字为调用位置数</text><rect id="mapRowBand" x="${margin}" y="0" width="${side}" height="${cell}" fill="${palette.links[2]}" opacity="0"/><rect id="mapColBand" x="0" y="${margin}" width="${cell}" height="${side}" fill="${palette.links[1]}" opacity="0"/>${labels.join('')}${cells.join('')}</svg>`;
    return {palette,svg,w,h,pos,matrix:true};
  }
  // Fixed start and cooling schedule keep the network in place between selections.
  // Relax in label-sized coordinates, then snap to nearby free positions.
  function networkDrawing(model,nodes,palette) {
    const sorted=nodes.slice().sort((a,b)=>b.to.size+b.from.size-a.to.size-a.from.size||byHeat(a,b));
    const pts=sorted.map((n,i)=>({n,x:Math.sqrt(i)*Math.cos(i*2.4),y:Math.sqrt(i)*Math.sin(i*2.4)}));
    const map=new Map(pts.map(p=>[p.n,p]));
    const links=model.edges.filter(e=>map.has(e.a)&&map.has(e.b));
    for (let step=0;step<125;step++) {
      for (const p of pts) {p.dx=-p.x*.07;p.dy=-p.y*.07}
      for (let i=0;i<pts.length;i++) for (let j=0;j<i;j++) {
        const a=pts[i],b=pts[j],x=a.x-b.x,y=a.y-b.y,d=x*x+y*y+.01;
        const force=(d<1?1.7:.42)/(d*Math.sqrt(d));
        a.dx+=x*force;b.dx-=x*force;a.dy+=y*force;b.dy-=y*force;
      }
      for (const {a,b,sites} of links) {
        const p=map.get(a),q=map.get(b),x=q.x-p.x,y=q.y-p.y;
        const pull=(Math.hypot(x,y)-1.3)*(.09+.03*Math.log1p(sites.length));
        p.dx+=x*pull;q.dx-=x*pull;p.dy+=y*pull;q.dy-=y*pull;
      }
      for (const p of pts) {
        const rate=Math.min(.15,(.25-step*.0019)/(Math.hypot(p.dx,p.dy)+.001));
        p.x+=rate*p.dx;p.y+=rate*p.dy;
      }
    }
    const pos=new Map(),boxes=[],lines=[];
    let left=0,right=0,top=0,bottom=0;
    for (const p of pts) {
      const r=13+Math.min(15,Math.round(Math.sqrt(p.n.incoming.length)*1.15));
      let x=p.x*175,y=p.y*122;
      for(let i=1;[...pos.values()].some(q=>Math.abs(x-q.x)<172 && Math.abs(y-q.y)<100);i++) {
        x=p.x*175+22*Math.sqrt(i)*Math.cos(i*2.4);y=p.y*122+14*Math.sqrt(i)*Math.sin(i*2.4);
      }
      pos.set(p.n,{x,y,r,w:1,h:1});
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    const w=Math.ceil(right-left+200),h=Math.ceil(bottom-top+132),arrows=palette.links;
    const defs=arrows.map((c,i)=>`<marker id="mapArrow${i}" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path fill="${c}" d="M0 0L10 5L0 10Z"/></marker>`).join('');
    for (const [n,p] of pos) {
      p.x+=100-left;p.y+=55-top;
      const count=n.incoming.length;
      const title=esc(`${n.label} · ${n.path} · ${count} 处调用`);
      const label=esc(clip(n.symbol?n.label:n.label.replace(/\.zan$/i,''),21));
      const fill=count?(n.outgoing.length?'#194a70':'#14575b'):'#524373';
      boxes.push(`<g data-node="${n.id}" role="button" tabindex="0" aria-label="${title}" transform="translate(${p.x} ${p.y})"><title>${title}</title><circle r="${p.r}" fill="${fill}" stroke="${palette.nodeBorder}" stroke-width="1.5"/><text y="5" font-size="13" text-anchor="middle" fill="#fff">${count}</text><text y="${p.r+20}" font-size="13" font-weight="600" text-anchor="middle" stroke="${palette.canvas}" stroke-width="5" paint-order="stroke" fill="${palette.label}">${label}</text></g>`);
    }
    for (const {a,b,sites} of links) {
      const p=pos.get(a),q=pos.get(b),dx=q.x-p.x,dy=q.y-p.y,d=Math.hypot(dx,dy);
      const bend=b.to.has(a)?32:Math.min(42,d*.07);
      const x=(p.x+q.x)/2-dy*bend/d,y=(p.y+q.y)/2+dx*bend/d;
      const end=(v,gap)=>{const s=(v.r+gap)/Math.hypot(x-v.x,y-v.y);return `${v.x+(x-v.x)*s} ${v.y+(y-v.y)*s}`};
      lines.push(`<path data-a="${a.id}" data-b="${b.id}" d="M${end(p,1)}Q${x} ${y} ${end(q,4)}" stroke="${arrows[0]}" stroke-width="${sites.length>1?2:1.3}" opacity=".72" fill="none" marker-end="url(#mapArrow0)"><title>${esc(a.label)} → ${esc(b.label)} · ${sites.length} 处</title></path>`);
    }
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Consolas, Microsoft YaHei UI, monospace"><defs>${defs}</defs><rect width="100%" height="100%" fill="${palette.canvas}"/>${lines.join('')}${boxes.join('')}</svg>`;
    return {palette,pos,w,h,svg,arrows,network:true};
  }
  function autoLayout(nodes) {
    if (nodes.length>55) return 'matrix';
    const visible=new Set(nodes);
    let edges=0;
    for (const node of nodes) for (const b of node.to.keys()) if (visible.has(b)) edges++;
    if (edges>nodes.length*3.5) return 'matrix';
    return nodes.length>14 || edges>nodes.length*1.5?'network':'layers';
  }
  function drawing(model,nodes,heat,aspect,mode='auto',root,palette=dark,positions) {
    if (mode==='auto') mode=autoLayout(nodes);
    if (!heat && mode==='network' && nodes.length<=160) return networkDrawing(model,nodes,palette);
    if (!heat && (mode==='matrix' || mode==='network')) return matrixDrawing(model,nodes,palette);
    const radial=!heat && mode==='radial'?root:null;
    const chart=heat?heatLayout(nodes,aspect):connections(model,nodes,radial,palette,positions);
    const {pos,w,h}=chart;
    const max=model.maximum || model.nodes.reduce((m,n)=>Math.max(m,n.incoming.length),1);
    const paths=[],boxes=[];
    const arrows=palette.links;
    const defs=arrows.map((color,i)=>`<marker id="mapArrow${i}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8Z" fill="${color}"/></marker>`).join('');
    if (!heat) for (const link of chart.links) {
      const {a,b,sites}=link,{d}=chart.route(link);
      const tone=radial?(b===root?1:2):0;
      paths.push(`<path data-a="${a.id}" data-b="${b.id}" d="${d}" stroke="${arrows[tone]}" stroke-width="${sites.length>1?2.4:1.5}" fill="none" marker-end="url(#mapArrow${tone})"><title>${esc(a.label)} → ${esc(b.label)} · ${sites.length} 处</title></path>`);
    }
    for (const [n,p] of pos) {
      const count=n.incoming.length, level=count?1+Math.round(4*count/max):0;
      const bw=heat?p.w-3:218,bh=heat?p.h-3:58;
      const title=`${n.label} · ${n.path}${n.symbol?':'+n.symbol.line:''} · ${count} 处调用`;
      const text=(x,y,size,str,color=palette.title,weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${esc(str)}</text>`;
      let content='';
      if (heat) {
        const big=bw>155 && bh>97;
        const label=n.symbol?n.label:n.label.replace(/\.zan$/i,'');
        if (bw>30 && bh>21) content=text(9,big?36:19,big?27:14,bw>62?count+' 处':String(count),palette.heatTitle,650);
        if (bh>46 && bw>55) {
          const size=Math.max(10,Math.min(14,Math.floor((bw-18)/(.62*label.length))));
          content+=text(9,big?63:39,size,clip(label,Math.floor((bw-18)/(.63*size))),undefined,600);
        }
        if (big) content+=text(11,84,11,clip(n.symbol?basename(n.path):n.path.slice(0,-basename(n.path).length)||'/',Math.floor((bw-22)/7)),palette.heatText);
      } else {
        content=`<rect x="1" y="10" width="3" height="38" rx="1.5" fill="${count?'#57b9ed':'#6cbf9b'}"/>`+
          text(13,23,13,chart.label(n),palette.title,600)+text(13,44,11,countsLabel(n),palette.detail);
      }
      boxes.push(`<g data-node="${n.id}" role="button" tabindex="0" aria-label="${esc(title)}" transform="translate(${p.x} ${p.y})"><title>${esc(title)}</title><rect width="${Math.max(1,bw)}" height="${Math.max(1,bh)}" rx="${heat?3:6}" fill="${heat?palette.heat[level]:palette.card}" stroke="${heat?'none':palette.border}"/>${content}</g>`);
    }
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Consolas, Microsoft YaHei UI, monospace"><title>${heat?'代码热点':'调用结构'} · 静态调用位置</title><defs>${defs}</defs><rect width="100%" height="100%" fill="${palette.canvas}"/>${paths.join('')}${boxes.join('')}</svg>`;
    return {palette,svg,w,h,pos,arrows,root:radial || null};
  }

  function exportSvg(chart,model,visible,heat) {
    const title=`${heat?'代码热点':chart.matrix?'调用矩阵':chart.network?'二维网络':chart.root?'环形聚焦':'分层调用图'}  ·  ${model.cross || model.level==='file'?'跨文件调用':'方法调用'}  ·  ${visible.length} / ${model.nodes.length} 个节点`;
    const note=chart.network?'箭头从调用者指向被调用者，圆内数字为传入调用位置数。同一节点内的调用在详情中单列。':chart.matrix?'行调用列，数字表示调用位置数。同一节点内的调用在详情中单列。':chart.root?'蓝色为传入，橙色为传出。仅展示与中心节点直接相连的调用。':heat?'按传入调用位置数着色，面积按位置数加 1 分配。静态分析不代表执行次数或耗时。':'箭头从调用者指向被调用者，粗线表示多处调用。仅展示可解析的静态调用。';
    const {w,h,svg,palette}=chart,width=Math.max(680,w);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h+76}" viewBox="0 0 ${width} ${h+76}" font-family="Microsoft YaHei UI, sans-serif"><rect width="100%" height="100%" fill="${palette.canvas}"/><text x="18" y="29" font-size="18" font-weight="600" fill="${palette.title}">${title}</text><text x="18" y="54" font-size="13" fill="${palette.detail}">${note}</text><g transform="translate(${(width-w)/2} 70)">${svg}</g></svg>`;
  }

  const el=id=>document.getElementById('map'+id);
  let surface,exporter,exportTimer,filterTimer;
  function stopExport(){
    clearTimeout(exportTimer);
    exporter?.terminate();exporter=null;
    el('Export').textContent='导出 SVG';
  }
  function release(){
    clearTimeout(filterTimer);
    el('Drawing').removeAttribute('aria-busy');
    surface?.destroy();surface=null;
    stopExport();
  }
  function saveSvg(blob,name){
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function download(){
    if(!chart || updating || !visible.length || exporter)return;
    const name=`zan-${model.level}-${heat?'heat':chart.network?'network':chart.matrix?'matrix':chart.root?'radial':'layers'}.svg`;
    if(!surface)return saveSvg(new Blob([exportSvg(chart,model,visible,heat)],{type:'image/svg+xml;charset=utf-8'}),name);
    const finish=blob=>{
      stopExport();
      if(!dialog.open)return;
      el('Export').disabled=false;
      if(blob){el('Scope').textContent=el('Scope').dataset.summary;saveSvg(blob,name)}
      else el('Scope').textContent='导出失败，请重新点击「导出 SVG」';
    };
    try {
      const job=exporter=new Worker('zan-map-export.js');
      el('Export').disabled=true;el('Export').textContent='正在导出…';
      job.onmessage=e=>{if(job===exporter)finish(e.data)};
      job.onerror=job.onmessageerror=()=>{if(job===exporter)finish()};
      exportTimer=setTimeout(()=>finish(),30000);
      // No source text or symbol objects cross this boundary.
      const nodes=visible.map(n=>[n.id,n.path,n.label,n.symbol?.line,n.incoming.length,n.outgoing.length,n.local.length,
        chart.links?chart.pos.get(n):null]);
      const links=[];
      if(chart.links)for(const {a,b,sites} of chart.links)links.push([a.id,b.id,sites.length]);
      else if(!heat)for(const n of visible)for(const [to,edge] of n.to)if(chart.pos.has(to))links.push([n.id,to.id,edge.sites.length]);
      job.postMessage({nodes,links,heat,palette:chart.palette,aspect:chart.aspect,maximum:chart.maximum,
        mode:chart.root?'radial':chart.links?'layers':'matrix',root:chart.root?.id,w:chart.w,h:chart.h,
        total:model.nodes.length,cross:model.cross,level:model.level});
    }catch{finish()}
  }
  let dialog,options,model,chart,selected,visible,focus=null,heat=false,cross=false,scale=1,needsFit=true,timer,epoch=0;
  let previousKey, pendingSymbol, explicitLevel=false, updating=false, review=null;
  const nodeKey=n=>n && JSON.stringify([n.path,n.label,n.symbol?.line]);
  function open(config) {
    if (!dialog) init();
    if (options && config.root!==options.root) reset();
    options=config;pendingSymbol=config.symbol;review=null;
    if (!dialog.open) dialog.showModal();
    if (config.symbol) {
      el('Level').value=config.symbol.kind==='method'?'method':'file';
      focus=null;el('Query').value='';heat=false;
    }
    reload();
    el('Query').focus();el('Query').select();
  }
  function reset() {
    review=null;
    if (dialog?.open) dialog.close();
    if(dialog)release();
    clearTimeout(timer);epoch++;
    options=model=chart=selected=visible=focus=previousKey=pendingSymbol=null;heat=cross=explicitLevel=updating=false;
    if (dialog) {el('Layout').value='auto';el('Query').value='';el('Drawing').replaceChildren();el('Info').replaceChildren()}
  }
  function changed(reason) {
    if (!dialog?.open) return;
    if (reason==='libraries') {
      // Project locations remain valid. Do not disable their buttons during
      // the debounce interval or redraw a graph with no library references.
      if (updating || !model || (!model.external && !global.ZanRelations.projectCalls().external.length)) return;
      clearTimeout(timer);timer=setTimeout(()=>reload(),100);
      return;
    }
    epoch++;updating=true;release();
    clearTimeout(timer);timer=setTimeout(()=>reload(),100);
    el('Summary').textContent='正在更新索引…';
    el('Export').disabled=true;
  }
  function reload(symbol) {
    if (!dialog?.open) return;
    clearTimeout(timer);epoch++;release();
    el('Refresh').disabled=options.indexing();
    if (options.indexing()) {
      updating=true;
      el('Summary').textContent='正在索引工程…';el('Export').disabled=true;
      el('Info').replaceChildren();el('Drawing').replaceChildren();el('Scope').textContent='';
      el('Empty').hidden=false;el('Empty').textContent='正在分析项目中的声明和调用位置…';return;
    }
    updating=false;symbol ||= pendingSymbol;pendingSymbol=null;
    const snapshot=global.ZanRelations.projectCalls();
    // An early open can see just the active buffer. Re-evaluate the default
    // when indexing completes, without overriding manual choices or drill-down.
    if (symbol) explicitLevel=true;
    if (!explicitLevel && !focus) el('Level').value=snapshot.methods.length>60?'file':'method';
    const previous=nodeKey(selected) || previousKey;
    el('Cross').hidden=el('Level').value==='file';
    model=build(snapshot,el('Level').value,!el('Cross').hidden && cross);
    el('Cross').setAttribute('aria-pressed',String(cross));
    selected=symbol ? (symbol.kind==='method' ? model.methods.get(symbol) : model.nodes.find(n=>n.path===symbol.path)) :
      model.nodes.find(n=>nodeKey(n)===previous);
    if (symbol && selected && model.nodes.length>60 && !heat) {focus=nodeKey(selected);el('Layout').value='radial'}
    if (focus && !model.nodes.some(n=>nodeKey(n)===focus)) focus=null;
    render();
    if (symbol && selected && !chart.root) reveal(selected);
  }
  function render() {
    if (!dialog.open || updating || !model || options.indexing()) return;
    release();
    const palette=themePalette();
    const query=el('Query').value.trim().toLowerCase();
    let anchor=focus && model.nodes.find(n=>nodeKey(n)===focus);
    const {matches,counts,total,builtins,onlyLibrary}=searchNodes(model.nodes,query);
    model.libraryMatches=onlyLibrary ? counts : null;
    const mode=el('Layout').value;
    if (!heat && mode==='radial' && !anchor) anchor=matches.includes(selected)?selected:matches[0];
    const nearby=new Set();
    if (anchor || (query && !heat && !onlyLibrary)) for (const n of anchor?[anchor]:matches) {
      nearby.add(n);for(const a of n.from) nearby.add(a);for(const b of n.to.keys()) nearby.add(b);
    }
    visible=nearby.size?[...nearby]:matches;
    if (!visible.includes(selected) || (query && !matches.includes(selected))) selected=anchor || matches[0] || visible[0];
    const viewport=el('Viewport');
    el('Calls').setAttribute('aria-pressed',String(!heat));el('Heat').setAttribute('aria-pressed',String(heat));
    el('Layout').hidden=heat;
    const files=model.level==='file';
    const localLabel=model.localCount?`  ·  ${model.localCount} 处${files?'文件内部调用':'直接递归'}`:'';
    el('Summary').textContent=`${model.fileCount} 个文件  ·  ${model.methods.size} 个方法  ·  ${model.count-model.localCount} 处${model.cross || files?'跨文件':'方法间'}调用${localLabel}${model.external>model.builtinCount?`  ·  ${model.external-model.builtinCount} 处库调用`:''}${model.builtinCount?`  ·  ${model.builtinCount} 处内建调用`:''}  ·  `;
    if (model.unmatched.length) {
      const link=document.createElement('button');link.id='mapUnmatched';
      link.textContent=`${model.unresolved} 处未解析`;
      link.title='核对未计入调用连线的源码位置';link.setAttribute('aria-controls','mapInfo');
      link.onclick=()=>{
        if(updating || options.indexing()) return;
        if(review) {inspect();return;}
        review={query:'',kind:''};inspect(null,true);el('ReviewFilter')?.focus();
      };
      el('Summary').append(link);
    } else {
      review=null;el('Summary').append(`${model.unresolved} 处未解析`);
    }
    el('Summary').title=(model.lambdaArgumentCount ? `另有 ${model.lambdaArgumentCount} 处工程方法调用位于实参 Lambda 内，见节点详情的事件与委托。` : '')+
      '库源码和编译器内建签名分别统计，不计入工程热度。未解析包括隐式构造、未加载的库及有歧义的调用。';
    el('Scope').textContent=(anchor?'聚焦 '+anchor.label:query?`匹配 ${matches.length} 项`+(heat?'':'及直接关联'):'全项目')+` · 显示 ${visible.length} / ${model.nodes.length}`;
    if (onlyLibrary) el('Scope').textContent=`${total} 处${callKind(builtins,total)} · 匹配 ${matches.length} 个${files?'文件':'方法'} · 显示 ${visible.length} / ${model.nodes.length}`;
    el('Scope').dataset.summary=el('Scope').textContent;
    el('Legend').innerHTML=heat?`被调用位置少 ${palette.heat.map(c=>`<i style="background:${c}"></i>`).join('')} 多`:'调用者 → 被调用者　·　粗线代表多处调用';
    el('Legend').title=heat?'面积按被调用位置数加 1 分配，保留没有已知调用者的节点':'点击连线查看对应的所有调用位置';
    el('Empty').hidden=!!visible.length;el('Export').disabled=!visible.length;
    el('Empty').textContent=query?'没有匹配的符号，试试其他方法名或文件名。':'未找到可显示的 Zan 声明。可切换到文件视图或刷新索引。';
    const layoutMode=mode==='auto'?(anchor?'radial':autoLayout(visible)):mode;
    const aspect=Math.max(.65,viewport.clientWidth/Math.max(1,viewport.clientHeight));
    const matrix=layoutMode==='matrix' || (layoutMode==='network' && visible.length>160);
    const large=visible.length>240 || (visible.length>55 && model.edges.length>1200);
    if(large && (matrix || heat || layoutMode!=='network')){
      chart=heat?{...heatLayout(visible,aspect),palette,aspect,maximum:model.nodes.reduce((max,n)=>Math.max(max,n.incoming.length),1)}:
        matrix?matrixDrawing(model,visible,palette,true):connections(model,visible,layoutMode==='radial'?anchor:null,palette);
      surface=global.ZanMapViewport.create(el('Drawing'),viewport,chart);
    }
    if(!surface)chart=drawing(model,visible,heat,aspect,layoutMode,anchor,palette);
    if (chart.network) el('Legend').textContent='二维网络 · 圆内为传入位置数，蓝线传入、橙线传出';
    if (chart.matrix) {
      el('Legend').textContent=(mode==='network'?'超过 160 个节点，已切换到':'')+'调用矩阵 · 行调用列，点击数字查看调用位置';
      el('Legend').title='蓝色 1 处，绿色 2–3 处，橙色 4–9 处，红色 10 处以上';
    } else if (chart.root) el('Legend').textContent='环形聚焦 · 蓝色传入，橙色传出';
    if(!surface)el('Drawing').innerHTML=visible.length?chart.svg:'';
    else {
      if(matrix && !heat)el('Legend').textContent='调用矩阵 · 行调用列，点密集区域放大，点数字查看位置';
      if(chart.links)el('Legend').textContent=(chart.root?'环形聚焦':'分层调用图')+' · 点缩略图放大，蓝线传入、橙线传出';
      el('Legend').title+=' · 方向键选择，Enter 定位，F12 跳转';
    }
    fit();inspect(null,true);
  }
  function zoom(value,point) {
    if (!chart) return;
    const viewport=el('Viewport'),draw=el('Drawing');
    const x=point?.x??viewport.clientWidth/2, y=point?.y??viewport.clientHeight/2;
    const cx=(viewport.scrollLeft+x-draw.offsetLeft)/(chart.sx||scale),cy=(viewport.scrollTop+y-draw.offsetTop)/(chart.sy||scale);
    scale=Math.min(5,Math.max(.00001,value));
    // Keep an extreme single row or column wide enough to target in the overview.
    chart.sx=surface && chart.links?Math.max(scale,96/chart.w):scale;
    chart.sy=surface && chart.links?Math.max(scale,96/chart.h):scale;
    surface?.zoom(scale);
    draw.style.width=chart.w*chart.sx+'px';draw.style.height=chart.h*chart.sy+'px';
    viewport.scrollTo(cx*chart.sx-x+draw.offsetLeft,cy*chart.sy-y+draw.offsetTop);
    el('Fit').textContent=(scale<.01?'<1':Math.round(scale*100))+'%';
    needsFit=false;
  }
  function fit() {
    if (!chart) return;
    const v=el('Viewport');
    zoom(Math.min((v.clientWidth-24)/chart.w,(v.clientHeight-24)/chart.h,heat?3:1.4));
    needsFit=true;
  }
  function reveal(n) {
    const p=chart?.pos.get(n);if (!p) return;
    if (scale<.68) zoom(1);
    const draw=el('Drawing'),v=el('Viewport');
    v.scrollTo(draw.offsetLeft+(p.x+(p.w||218)/2)*scale-v.clientWidth/2,draw.offsetTop+(p.y+(p.h||58)/2)*scale-v.clientHeight/2);
  }
  function select(n,center=false) {
    if (!chart.pos.has(n)) {focus=nodeKey(n);el('Query').value='';selected=n;render()}
    else {selected=n;inspect()}
    if (center) reveal(n);
  }
  function inspect(edge,preserve=false) {
    if(!preserve) review=null;
    el('Unmatched')?.setAttribute('aria-expanded',String(!!review));
    const panel=el('Info'),n=selected;
    panel.replaceChildren();panel.scrollTop=0;
    if (!n && !review) return;
    const version=epoch;
    const add=(tag,text,cls='',parent=panel)=>{
      const item=document.createElement(tag);item.textContent=text;item.className=cls;parent.append(item);return item;
    };
    const button=(text,fn,cls='',parent=panel)=>{
      const b=add('button',text,cls,parent);b.onclick=()=>{if (version===epoch) fn()};return b;
    };
    function list(items,renderRow,parent=panel) {
      const rows=add('div','','',parent);
      let index=0;
      function more() {
        const part=items.slice(index,index+24);index+=part.length;
        for (const item of part) renderRow(item,rows);
        if (index<items.length) {
          const next=button(`再显示 ${Math.min(24,items.length-index)} 项`,()=>{next.remove();more()},'map-more',rows);
        }
      }
      more();
    }
    if(surface)surface.mark(n,edge);
    if(review){
      const categories={delegate:'委托触发',constructor:'构造调用',qualified:'成员调用',direct:'直接调用'};
      add('h2','未解析调用');
      button('← 返回节点详情',()=>{inspect();el('Unmatched')?.focus()},'map-location');
      add('p','这些位置尚未关联到唯一的方法声明。隐式构造和委托触发也可能出现在这里。','map-review-note');
      const filter=add('input','','map-review-filter');filter.id='mapReviewFilter';filter.type='search';
      filter.placeholder='搜索文件、调用者、方法名或原因';filter.setAttribute('aria-label',filter.placeholder);filter.value=review.query;
      const bar=add('div','','map-commands');
      for (const [id,label] of Object.entries({'':'全部',...categories})) {
        const count=id?model.unmatched.filter(r=>r.kind===id).length:model.unmatched.length;
        if(!count) continue;
        const b=button(`${label} ${count}`,()=>{review.kind=id;show()},'',bar);b.dataset.kind=id;
      }
      if(![...bar.children].some(b=>b.dataset.kind===review.kind)) review.kind='';
      const status=add('h3','');status.setAttribute('role','status');
      const results=add('div','','map-review-results');
      function show(){
        if(!review || version!==epoch) return;
        const q=review.query.trim().toLowerCase();
        for(const b of bar.children) b.setAttribute('aria-pressed',String(b.dataset.kind===review.kind));
        const items=model.unmatched.filter(({site:s,kind,reason})=>(!review.kind || kind===review.kind) &&
          (!q || `${s.path} ${methodName(s.caller)} ${s.name} ${reason || ''}`.toLowerCase().includes(q)));
        status.textContent=items.length?`匹配 ${items.length} 处 · 点击跳转源码`:'没有匹配的调用位置';
        results.replaceChildren();
        list(items,({site:s,kind,reason},rows)=>{
          const row=button('',()=>jump(s),'map-review-site',rows);
          add('span',`${categories[kind]} · ${methodName(s.caller)}`,'',row);
          add('strong',`${s.name} · ${basename(s.path)}:${s.line}:${s.column} ↗`,'',row);
          if (reason) add('span',reason,'',row);
          const src=global.ZanRelations.sourceOf(s.path),end=src.indexOf('\n',s.offset);
          const start=Math.max(src.lastIndexOf('\n',s.offset-1)+1,s.offset-76);
          const line=src.slice(start,Math.min(end<0?src.length:end,s.offset+100));
          const code=add('code',line.slice(0,s.offset-start).trimStart(),'',row);
          add('mark',s.name,'',code);code.append(line.slice(s.offset-start+s.name.length).trimEnd());
          row.title=`${s.path}:${s.line}:${s.column}`;
        },results);
      }
      filter.oninput=()=>{if(review && version===epoch){review.query=filter.value;show()}};
      filter.onkeydown=e=>{
        if(e.key!=='Enter' || e.isComposing) return;
        e.preventDefault();results.querySelector('.map-review-site')?.click();
      };
      show();return;
    }
    if(!surface)highlight(n,edge);
    function highlight(n,edge) {
      const firstBox=el('Drawing').querySelector('[data-node]');
      const chosen=chart.matrix && edge?edge.a:n;
      for (const box of el('Drawing').querySelectorAll('[data-node]')) box.classList.toggle('chosen',+box.dataset.node===chosen.id);
      if (chart.matrix) {
        const a=edge?.a || n,b=edge?.b || n;
        const row=el('RowBand'),col=el('ColBand');
        row.setAttribute('y',chart.pos.get(a).y);row.setAttribute('opacity',.22);
        col.setAttribute('x',chart.pos.get(b).x);col.setAttribute('opacity',.22);
        for (const box of el('Drawing').querySelectorAll('[data-axis]')) box.classList.toggle('chosen',+box.dataset.axis===b.id);
      } else for (const path of el('Drawing').querySelectorAll('[data-a]')) {
        const color=edge ? (+path.dataset.a===edge.a.id && +path.dataset.b===edge.b.id ? 2 : 0) :
          +path.dataset.b===(chart.root || n).id?1:+path.dataset.a===(chart.root || n).id?2:0;
        path.setAttribute('stroke',chart.arrows[color]);path.setAttribute('marker-end',`url(#mapArrow${color})`);
        path.setAttribute('opacity',color?1:(chart.network ? .26 : .46));
        if(chart.network) path.setAttribute('stroke-width',color?2.6:1.4);
        if (color) path.parentNode.insertBefore(path,firstBox);
      }
    }
    if (edge) {
      add('h2',edge.a.label+' → '+edge.b.label);
      button('返回节点详情',()=>inspect(),'map-location');
      sites(edge.sites,false,'调用位置');
      return;
    }
    add('h2',n.label);
    const site=n.symbol || {path:n.path,line:1,column:1};
    button(n.path+(n.symbol?`:${site.line}:${site.column}`:'')+' ↗',()=>jump(site),'map-location').title='打开源文件';
    const bar=add('div','','map-commands');
    button(n.symbol?'转到定义':'打开文件',()=>jump(site),'',bar);
    if (options.preview) button('架构摘要',()=>options.preview(n),'',bar);
    const centered=chart.root===n || focus===nodeKey(n);
    button(centered?'取消聚焦':chart.root?'设为中心':'仅看直接关联',()=>{
      focus=centered?null:nodeKey(n);el('Query').value='';
      if (!heat) el('Layout').value=centered?'auto':'radial';
      render();
    },'',bar);
    if (!n.symbol && n.members.length) {
      const methods=add('details','');methods.open=n.members.length<=6;
      add('summary',`文件中的方法 · ${n.members.length}`,'',methods);
      list(n.members,(s,rows)=>button(methodName(s),()=>{el('Level').value='method';el('Query').value='';focus=null;reload(s)},'map-rank',rows),methods);
    }
    function sites(calls,incoming,label) {
      const group=add('details','');group.open=!!edge || !!n.symbol || (!label && calls.length<=24);
      add('summary',(label || (incoming?'传入调用':'传出调用'))+' · '+calls.length+' 处',incoming?'map-in':'map-out',group);
      if (!calls.length) return;
      list(calls,(call,rows)=>{
        const row=add('div','','map-site',rows),s=call.site,target=incoming?call.caller:call.callee;
        const relation=label?methodName(call.caller)+' → '+methodName(call.callee):methodName(target);
        button(relation,()=>select(model.methods.get(target),true),'map-related',row).title='在图中定位关联节点';
        const b=button(`${basename(s.path)}:${s.line}:${s.column} ↗`,()=>jump(s),'map-location',row);
        b.title=s.path+' · 点击打开调用位置';
        const src=global.ZanRelations.sourceOf(s.path);
        const snippet=src.slice(src.lastIndexOf('\n',s.offset-1)+1,src.indexOf('\n',s.offset)<0?undefined:src.indexOf('\n',s.offset)).trim();
        add('code',snippet,'',b).title=snippet;
      },group);
    }
    if (n.external.length) {
      const query=el('Query').value.trim().toLowerCase();
      const filtered=query ? n.external.filter(c=>externalLabel(c).toLowerCase().includes(query)) : [];
      const matches=filtered.length ? filtered : n.external;
      const groups=libraryGroups(matches), box=add('details','','map-libraries');
      box.open=!!filtered.length || matches.length<=6;
      add('summary',`${callKind(matches.filter(c=>c.callee.builtin).length,matches.length)} · ${groups.length} 个声明 · ${matches.length} 处`,'map-in',box);
      list(groups,({label,callee,sites},parent)=>{
        const group=add('details','','map-library',parent);
        group.open=groups.length===1;
        add('summary',`${label} ×${sites.length}`,'',group);
        const current=()=>{
          if (!dialog.open || version!==epoch) return false;
          const rel=global.ZanRelations, symbol=rel.libraryAt(sites[0].site)?.symbol;
          return symbol && rel.libraryKey(symbol)===rel.libraryKey(callee);
        };
        button(callee.builtin?'内建签名 · 只读 ↗':`定义 · ${basename(callee.path)}:${callee.line} ↗`,()=>options.library?.(callee,current),
          'map-location map-definition',group).title=callee.builtin?'查看编译器公开声明':'查看只读库源码';
        list(sites,({caller,site},rows)=>{
          const row=add('div','','map-site',rows);
          const b=button(`${caller.owner}.${caller.name} · ${site.line}:${site.column} ↗`,()=>jump(site),'map-location',row);
          b.title=site.path+' · 点击打开调用位置';
          const src=global.ZanRelations.sourceOf(site.path),end=src.indexOf('\n',site.offset);
          add('code',src.slice(src.lastIndexOf('\n',site.offset-1)+1,end<0?undefined:end).trim(),'',b);
        },group);
      },box);
    }
    if (n.callbacks.length) {
      const group=add('details','');group.open=n.callbacks.length<=6;
      add('summary',`事件与委托 · ${n.callbacks.length} 处`,'',group);
      add('small','委托实参和事件绑定不计入直接调用。字段按声明汇总。','',group);
      list(n.callbacks,({kind,site,field,method,handler,api,lambda},rows)=>{
        const row=add('div','','map-site map-callback',rows);
        if (lambda) button(kind,()=>jump(lambda.site),'map-related',row).title='跳到接收 Lambda 的调用';
        else if (api) button(kind,()=>jump(site),'map-related',row).title='跳到传入回调的位置';
        else button(`${kind} · ${field.owner}.${field.name}`,()=>jump(field),'map-related',row).title='跳到字段声明';
        button(`${methodName(method)} · ${basename(site.path)}:${site.line}:${site.column} ↗`,()=>jump(site),'map-location',row);
        if (handler) button('关联方法 · '+methodName(handler),()=>jump(handler),'map-related',row);
      },group);
    }
    if (n.local.length) sites(n.local,false,n.symbol?'直接递归':'文件内部调用');
    sites(n.incoming,true);sites(n.outgoing,false);
    const counts=model.libraryMatches;
    add('h3',counts?'匹配结果 · 按库调用位置排序':'当前视图 · 按传入位置排序');
    const ranked=counts ? [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a) || byHeat(a,b)) : visible.slice().sort(byHeat);
    list(ranked,(item,rows)=>{
      const b=button(item.label,()=>select(item,true),'map-rank',rows);b.title=item.path;
      add('span',counts?.get(item) ?? item.incoming.length,'',b);
    });
  }
  async function jump(site) {
    const config=options;
    if (updating || !config || config.indexing()) return;
    const source=global.ZanRelations.sourceOf(site.path);
    if (source===undefined) return changed();
    const version=epoch;
    if (await config.jump(site,source,()=>dialog.open && epoch===version && config===options)) {
      dialog.close();global.ZanEditor?.layout();global.monaco?.editor.getEditors()[0]?.focus();
    } else if (options===config && dialog.open && version===epoch) {
      reload();el('Scope').textContent='源码位置已变化，请刷新后重试';
    }
  }
  function init() {
    global.addEventListener('zan-theme-change',()=>{
      if (!dialog.open)return;
      if(!surface)return render();
      const palette=themePalette();
      surface.recolor(palette);
      el('Legend').querySelectorAll('i').forEach((swatch,i)=>swatch.style.background=palette.heat[i]);
    });
    dialog=document.getElementById('projectMap');
    global.ZanRelations.onChange(changed);
    el('Close').onclick=()=>dialog.close();
    el('Calls').onclick=()=>{heat=false;render()};el('Heat').onclick=()=>{heat=true;render()};
    el('Layout').onchange=()=>{focus=null;render()};
    el('Level').onchange=()=>{explicitLevel=true;focus=null;reload()};
    el('Cross').onclick=()=>{cross=!cross;reload()};
    el('Home').onclick=()=>{review=null;focus=null;cross=false;el('Layout').value='auto';el('Query').value='';reload()};
    const filtering=()=>el('Drawing').hasAttribute('aria-busy');
    el('Query').oninput=()=>{
      review=null;focus=null;
      if(!model || updating || (model.nodes.length<=240 && model.edges.length<=1200))return render();
      clearTimeout(filterTimer);stopExport();epoch++;
      el('Export').disabled=true;el('Drawing').setAttribute('aria-busy','true');
      filterTimer=setTimeout(render,65);
    };
    el('Query').onkeydown=e=>{
      if(e.key!=='Enter'||e.isComposing||updating)return;
      if(filtering())render();
      if(selected){
        reveal(selected);
        (surface?.canvas||el('Drawing').querySelector('.chosen'))?.focus({preventScroll:true});
      }
    };
    el('Refresh').onclick=async()=>{
      const current=options;
      el('Refresh').disabled=true;
      try {await current.refresh()} finally {if(options===current)reload()}
    };
    el('Fit').onclick=fit;el('Less').onclick=()=>zoom(scale/1.25);el('More').onclick=()=>zoom(scale*1.25);
    el('Export').onclick=download;
    const v=el('Viewport');
    new ResizeObserver(()=>{if(dialog.open){if(needsFit)fit();else surface?.schedule()}}).observe(v);
    v.onwheel=e=>{
      if (e.shiftKey) return;
      e.preventDefault();const r=v.getBoundingClientRect();
      zoom(scale*(e.deltaY<0?1.15:1/1.15),{x:e.clientX-r.left,y:e.clientY-r.top});
    };
    let drag,moved=false;
    v.onpointerdown=e=>{
      if (e.button!==0 || e.target.closest('[data-node],[data-a],[data-axis]')) return;
      moved=false;
      if(!surface)v.setPointerCapture(e.pointerId);
      drag={x:e.clientX+v.scrollLeft,y:e.clientY+v.scrollTop,startX:e.clientX,startY:e.clientY};
    };
    v.onpointermove=e=>{
      if(drag && !(e.buttons&1))drag=null;
      if(drag){
        if(!moved && Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<4)return;
        moved=true;v.setPointerCapture(e.pointerId);v.classList.add('dragging');
        v.scrollTo(drag.x-e.clientX,drag.y-e.clientY);return;
      }
      if(surface && !updating && !filtering()){
        const dense=surface.overview(),hit=dense?null:surface.hit(e),scope=el('Scope');
        const hint=hit?.sites?`${hit.a.label} → ${hit.b.label} · ${hit.sites.length} 处`:
          hit?`${hit.label} · ${hit.path} · ${hit.incoming.length} 处调用`:scope.dataset.summary;
        if(scope.textContent!==hint)scope.textContent=hint;
        surface.canvas.style.cursor=dense?'zoom-in':hit?'pointer':'';
      }
    };
    v.onpointerup=v.onpointercancel=()=>{drag=null;v.classList.remove('dragging')};
    v.onpointerleave=()=>{if(surface && !updating)el('Scope').textContent=el('Scope').dataset.summary};
    v.onpointerover=e=>{
      const line=e.target.closest('[data-a]');
      if (!line || updating) return;
      el('Scope').textContent=line.querySelector('title').textContent;
    };
    v.onpointerout=e=>{
      if (e.target.closest('[data-a]') && !updating) el('Scope').textContent=el('Scope').dataset.summary;
    };
    v.onlostpointercapture=()=>{drag=null;v.classList.remove('dragging')};
    function choose(item,openSource,center=false){
      if(!item)return;
      if(item.sites){
        selected=item.b;inspect(item);
        if(center && !chart.matrix)reveal(item.b);
        else if(center){
          if(scale<.68)zoom(1);
          const d=el('Drawing');
          v.scrollTo(d.offsetLeft+(chart.pos.get(item.b).x+chart.cell/2)*scale-v.clientWidth/2,
            d.offsetTop+(chart.pos.get(item.a).y+chart.cell/2)*scale-v.clientHeight/2);
        }
      }else if(openSource)jump(item.symbol || {path:item.path,line:1,column:1});
      else select(item,center);
    }
    let enlarged=false;
    function activate(e,openSource) {
      if (updating || filtering() || !model || options.indexing()) return;
      if(surface){
        if(moved)return;
        if(e.detail<=1)enlarged=false;
        else if(enlarged)return;
        // At overview scale several pairs may occupy one device pixel.
        // Enlarge the region before letting a click select a source location.
        if(surface.overview()){
          const d=el('Drawing'),r=d.getBoundingClientRect();
          const x=(e.clientX-r.left)/chart.sx,y=(e.clientY-r.top)/chart.sy;
          if(x<0 || x>chart.w || y<0 || y>chart.h)return;
          enlarged=true;
          zoom(1);
          v.scrollTo(d.offsetLeft+x-v.clientWidth/2,d.offsetTop+y-v.clientHeight/2);
          return;
        }
        choose(surface.hit(e),openSource);
        return;
      }
      const line=e.target.closest('[data-a]');
      if (line) {
        selected=model.nodes[+line.dataset.b];
        inspect(model.nodes[+line.dataset.a].to.get(selected));return;
      }
      const hit=e.target.closest('[data-node],[data-axis]');if(!hit) return;
      const n=model.nodes[+(hit.dataset.node??hit.dataset.axis)];
      if (openSource) jump(n.symbol || {path:n.path,line:1,column:1});else select(n);
    }
    v.onclick=e=>activate(e,false);v.ondblclick=e=>activate(e,true);
    v.onkeydown=e=>{
      if(surface && selected && !updating && !filtering()){
        if(e.key.startsWith('Arrow')){e.preventDefault();choose(surface.move(e.key),false,true)}
        else if(['Enter',' ','F12'].includes(e.key)){
          e.preventDefault();choose(selected,e.key==='F12',true);
        }
      }else if(['Enter',' ','F12'].includes(e.key)){e.preventDefault();activate(e,e.key==='F12')}
    };
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    dialog.onclose=()=>{
      if (dialog.open) return;
      clearTimeout(timer);release();epoch++;el('Drawing').replaceChildren();el('Info').replaceChildren();
      previousKey=nodeKey(selected);selected=chart=visible=model=pendingSymbol=null;
    };
  }
  global.ZanProjectMap={open,reset,changed,build,searchNodes,libraryGroups,layout,heatLayout,drawing,exportSvg,autoLayout};
})(window);
