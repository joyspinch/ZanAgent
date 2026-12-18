// Preview and task review use separate, cancellable workers. No document I/O here.
'use strict';
importScripts('assets/markdown-it/markdown-it.min.js','zan-markdown.js');
let match,targets;
self.onmessage=({data})=>{
  try {
    if(data.preview!==undefined){
      self.postMessage({value:ZanMarkdown.sections(data.preview,true)});
      return;
    }
    if(!match){
      importScripts('zan-task-tracking.js');
      targets=data.targets;
      match=ZanTaskTracking.matchDocuments(targets);
    }
    const value=data.sources.map(text=>{
      if(text===null)return null;
      const hit=match(text);
      if(!hit)return null;
      const blocks=data.review?ZanTaskTracking.linkedBlocks(text,targets):[];
      return {hit,blocks:blocks.map(({task,find,text})=>{
        if(find===text)return {id:task.id,aligned:true};
        if(find.length+text.length>6000)return {id:task.id,manual:true};
        return {id:task.id,find,text};
      })};
    });
    self.postMessage({value});
  } catch(error){self.postMessage({error:error.message || '文档解析失败'});}
};
