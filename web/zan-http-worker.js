// One worker per scan. Only parsed metadata goes into the reusable cache.
'use strict';
self.window=self;
importScripts('zan-relations.js','zan-http-database.js','zan-http-models.js','zan-http-fields.js','zan-http-references.js','zan-http-review.js');
const records=[],declarations=[],database=[],links=[],incomplete=new Set(),linksLimited=new Set();
let members=0,limited=false;
async function fingerprint(source) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
async function parse(project,file) {
    const {path,source,dirty}=file;
    if(file.cached)return file.cached;
    try {
      if(typeof source!=='string')throw Error('missing');
      const entry={stamp:dirty?'':file.stamp,links:[],...ZanHttpReferences.analyze(project,path,source)};
      if (file.testInputs) {
        // A fixture must not become a production controller, caller, model or SQL binding.
        entry.links=entry.sites.filter(s=>s.role==='client').slice(0,128)
          .map(({verb,url,line,column})=>({project,path,verb,url,line,column,role:'test',label:'测试请求'}));
        entry.limited=!!file.invalidInputs||dirty||entry.sites.length>128;
        if(!dirty)for(const input of file.testInputs)entry.links.push({
          project,path,line:input.line,column:1,target:input.path,role:'test',label:input.read?'声明资源':'声明源码'
        });
        entry.sites=[];entry.models=[];entry.database=[];
      }
      // A previously unrelated file can acquire a caller without changing its stamp.
      // Never offer an editor buffer's digest as a disk cache hit.
      const digest=await fingerprint(source);
      if (!dirty && file.digest!==undefined && digest!==file.digest) throw Error('source digest');
      entry.digest=dirty?'':digest;
      for (const s of [...entry.sites,...entry.models,...entry.database,...entry.links]) { s.digest=digest; if (dirty) s.dirty=true; }
      return entry;
    } catch {incomplete.add(project);return null;}
}
async function batch({project,files}) {
  const entries=[];
  let skipped=0;
  // Let the browser batch the page's digest jobs. Preserve input order regardless of completion order.
  const parsed=await Promise.all(files.map(file=>parse(project,file)));
  for(const [index,file] of files.entries()) {
    const entry=parsed[index];
    if(!entry){skipped++;continue;}
    for(const model of entry.models)members+=1+model.members.size;
    if(members>65536||database.length+entry.database.length>16384||records.length+entry.sites.length>12000){limited=true;break;}
    declarations.push(...entry.models);database.push(...entry.database);records.push(...entry.sites);
    if(entry.limited)linksLimited.add(project);
    for(const link of entry.links) {
      if(links.length>=16384){linksLimited.add(project);break;}
      links.push(link);
    }
    entries.push([file.name,file.cached?null:entry]);
  }
  self.postMessage({entries,skipped,limited});
}
function nearest(routes,point) {
  if(!point?.project)return null;
  let best=Infinity,focus=null;
  for(const route of routes)for(const site of ZanHttpReview.participants(route)) {
    if(site.project!==point.project||site.path!==point.path)continue;
    for(const p of [site,...(site.response?.fields||site.reads||[])]) {
      if(p.line!==point.line)continue;
      const distance=Math.abs(point.column-p.column);
      if(distance>=best)continue;
      best=distance;
      const mismatch=route.fields.rows.find(row=>row.candidate&&(row.candidate.write.field===p||row.reads.some(read=>read.field===p)));
      focus={key:route.key,query:['model','database','test','document'].includes(site.role)?ZanHttpReview.location(site):mismatch?.name||''};
    }
  }
  return focus;
}
function finish(data) {
  for(const project of data.incomplete)incomplete.add(project);
  const complete=items=>data.partial?[]:items.filter(item=>!incomplete.has(item.project));
  const found=ZanHttpReferences.group(records,complete(declarations),complete(database),!data.partial&&!data.skipped);
  ZanHttpReview.connect(found,links,linksLimited);
  for(let i=0;i<found.length;i+=100)self.postMessage({chunk:found.slice(i,i+100)});
  self.postMessage({done:true,focus:nearest(found,data.point)});
}
self.onmessage=async({data})=>{
  try { if(data.files)await batch(data);else finish(data); }
  catch { self.postMessage(null); }
};
