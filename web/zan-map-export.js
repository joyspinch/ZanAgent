// Build the full vector document off the UI thread using the screen's counts.
'use strict';
self.window=self;
importScripts('zan-project-map.js');
self.onmessage=({data})=>{
  const {heat,aspect,palette,level,cross,total,maximum,mode,w,h}=data;
  const nodes=data.nodes.map(([id,path,label,line,inCount,outCount,local])=>({
    id,path,label,symbol:line?{line}:null,incoming:{length:inCount},outgoing:{length:outCount},local:{length:local}
  }));
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const edges=data.links.map(([a,b,length])=>({a:byId.get(a),b:byId.get(b),sites:{length}}));
  const model={nodes,edges,level,cross,maximum};
  const positions=mode==='matrix'?null:{w,h,pos:new Map(nodes.map((n,i)=>[n,data.nodes[i][7]]))};
  if(mode==='radial'){
    for(const n of nodes)n.to=new Set();
    for(const {a,b} of edges)a.to.add(b);
  }
  const chart=ZanProjectMap.drawing(model,nodes,heat,aspect,mode,byId.get(data.root),palette,positions);
  const svg=ZanProjectMap.exportSvg(chart,{level,cross,nodes:{length:total}},nodes,heat);
  self.postMessage(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));
};
