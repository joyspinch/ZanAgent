// The model owns every path. The DOM only owns the viewport, plus focus and drag sources.
(function(global){
  async function build(entries, current) {
    const items=new Map(), roots=[], folders=[roots];
    let start=performance.now(), work=0;
    function* collect(){
      for(const entry of entries){
        const parts=entry.path.replaceAll('\\','/').split('/').filter(Boolean);
        let parent=null;
        for(let depth=0;depth<parts.length;depth++){
          const name=parts[depth], path=parent?parent.path+'/'+name:name, key=path.toLowerCase();
          let item=items.get(key);
          if(!item){
            const dir=entry.directory || depth<parts.length-1;
            item={path,key,name,depth,parent,type:dir?'dir':'file',size:entry.size || 0,index:-1};
            if(dir){item.children=[];folders.push(item.children);}
            (parent?parent.children:roots).push(item);
            items.set(key,item);
          }
          parent=item;
        }
        if(++work%128===0)yield;
      }
      for(const list of folders){
        list.sort((a,b)=>a.type===b.type?a.name.localeCompare(b.name):a.type==='dir'?-1:1);
        if(++work%64===0 || list.length>512)yield;
      }
    }
    for(const _ of collect()){
      if(performance.now()-start<7)continue;
      if(global.scheduler?.yield)await global.scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      if(!current())return null;
      start=performance.now();
    }
    return current()?{items,roots}:null;
  }

  function create(tree,makeRow){
    const step=27, inset=10, buffer=12;
    const canvas=document.createElement('div'), empty=document.createElement('div');
    canvas.className='file-tree-canvas';canvas.style.setProperty('--tree-step',step+'px');
    empty.className='drawer-empty';
    tree.setAttribute('role','tree');
    const mounted=new Map(), folded=new Set(), searchFolded=new Set();
    let items=new Map(), roots=[], visible=[], query='', savedTop=0, savedAnchor, emptyText='', dragKey;
    const folds=()=>query?searchFolded:folded;
    const focused=()=>document.activeElement?.closest('.file-tree-node')?.dataset.path;
    function paint(pin=focused(),changed=false){
      if(!visible.length)return;
      const top=tree.scrollTop-inset;
      const from=Math.max(0,Math.floor(top/step)-buffer);
      const to=Math.min(visible.length,Math.ceil((top+tree.clientHeight)/step)+buffer);
      const wanted=visible.slice(from,to);
      for(const key of [pin,dragKey]){
        const item=items.get(key);
        if(item?.index>=0 && !wanted.includes(item))wanted.push(item);
      }
      wanted.sort((a,b)=>a.index-b.index);
      const keep=new Set(wanted.map(item=>item.key));
      for(const [key,row] of mounted)if(!keep.has(key)){
        row.parentElement.remove();mounted.delete(key);
      }
      let before=null;
      for(let i=wanted.length-1;i>=0;i--){
        const item=wanted[i];
        let row=mounted.get(item.key);
        const fresh=!row;
        if(fresh){
          const node=document.createElement('div');
          node.className='file-tree-node';node.dataset.path=item.key;node.dataset.type=item.type;
          node.dataset.name=item.name.toLowerCase();node.setAttribute('role','none');
          row=makeRow(item);row.setAttribute('role','treeitem');row.setAttribute('aria-level',item.depth+1);
          node.append(row);canvas.insertBefore(node,before);mounted.set(item.key,row);
        }
        before=row.parentElement;
        if(!fresh && !changed)continue;
        before.style.top=(inset+item.index*step)+'px';
        row.setAttribute('aria-posinset',item.position);
        row.setAttribute('aria-setsize',item.siblingCount);
        if(item.children){
          const open=!folds().has(item.key);
          if(row.getAttribute('aria-expanded')!==String(open)){
            row.setAttribute('aria-expanded',String(open));
            row.querySelector('.file-tree-caret').classList.toggle('expanded',open);
            row.querySelector('.file-tree-icon').dataset.wbIcon=open?'folder-opened':'folder';
          }
        }
      }
    }
    function rebuild(top=tree.scrollTop,anchor,focus=focused()){
      // Search has its own fold state. Count siblings in the filtered hierarchy
      // even when the rest of the group is outside the rendered window.
      const matches=new Set();
      for(const item of items.values()){
        item.index=-1;
        if(query && !item.children && item.key.includes(query)){
          for(let p=item;p && !matches.has(p);p=p.parent)matches.add(p);
        }
      }
      visible=[];
      function visit(list){
        const siblings=query?list.filter(item=>matches.has(item)):list;
        let position=0;
        for(const item of siblings){
          item.position=++position;item.siblingCount=siblings.length;
          item.index=visible.length;visible.push(item);
          if(item.children && !folds().has(item.key))visit(item.children);
        }
      }
      visit(roots);
      const index=items.get(anchor)?.index;
      if(index>=0)top=index*step+top%step;
      canvas.style.height=(visible.length*step+2*inset)+'px';
      if(!visible.length){
        mounted.clear();canvas.replaceChildren();empty.textContent=query?'没有匹配的文件':emptyText;
        tree.replaceChildren(empty);return;
      }
      if(canvas.parentElement!==tree)tree.replaceChildren(canvas);
      tree.scrollTop=top;paint(focus,true);
    }
    function reset(data,sameRoot,search,message){
      const focus=sameRoot && focused(), top=sameRoot?tree.scrollTop:0;
      const anchor=sameRoot && visible[Math.floor(top/step)]?.key;
      ({items,roots}=data);emptyText=message;
      if(!sameRoot){folded.clear();savedTop=0;savedAnchor=null;}
      if(!sameRoot || search!==query)searchFolded.clear();
      for(const set of [folded,searchFolded])for(const key of set)if(!items.get(key)?.children)set.delete(key);
      query=search;dragKey=null;
      mounted.clear();canvas.replaceChildren();
      rebuild(top,anchor,focus);
      if(focus)(mounted.get(focus) || tree).focus({preventScroll:true});
    }
    function filter(text){
      if(query===text)return;
      if(!query){
        savedTop=tree.scrollTop;
        savedAnchor=visible[Math.floor(savedTop/step)]?.key;
      }
      query=text;searchFolded.clear();rebuild(query?0:savedTop,query?null:savedAnchor);
    }
    function expand(item,open,recursive=false){
      if(item && !item.children)return;
      const set=folds();
      function apply(node){
        if(node){if(open)set.delete(node.key);else set.add(node.key);}
        if(recursive)for(const child of node?node.children:roots)if(child.children)apply(child);
      }
      apply(item);rebuild();
    }
    function show(item,focus){
      if(!item || item.index<0)return;
      const y=inset+item.index*step, top=tree.scrollTop, height=tree.clientHeight;
      if(y<top)tree.scrollTop=y;
      else if(y+step>top+height)tree.scrollTop=y+step-height;
      if(y<top || y+step>top+height || !mounted.has(item.key))paint(focus?item.key:focused());
      const row=mounted.get(item.key);
      if(focus)row?.focus({preventScroll:true});
      return row;
    }
    function reveal(key,focus=false){
      const item=items.get(key);
      if(!item || (query && !key.includes(query)))return;
      if(item.index<0){
        for(let p=item.parent;p;p=p.parent)folds().delete(p.key);
        rebuild();
      }
      return show(item,focus);
    }
    function move(item,key){
      const i=item?.index ?? -1;
      if(key==='ArrowLeft' || key==='ArrowRight'){
        if(!item)return show(visible[0],true);
        const right=key==='ArrowRight';
        if(item.children && folds().has(item.key)===right)return expand(item,right);
        return show(right?(visible[i+1]?.parent===item?visible[i+1]:null):item.parent,true);
      }
      const next=key==='Home'?0:key==='End'?visible.length-1:i+(key==='ArrowDown'?1:-1);
      show(visible[Math.max(0,Math.min(next,visible.length-1))],true);
    }
    function adjacent(key){
      const item=items.get(key);
      if(!item || item.index<0)return;
      for(const sibling of [visible[item.index+1],visible[item.index-1]]){
        if(sibling?.parent===item.parent)return sibling.key;
      }
    }
    function removeFile(key){
      const item=items.get(key);
      if(!item || item.children || items.size<=1)return false;
      const siblings=item.parent?.children || roots;
      siblings.splice(siblings.indexOf(item),1);items.delete(key);
      const count=mounted.get(item.parent?.key)?.querySelector('.tree-child-count');
      if(count)count.textContent=`(${siblings.length})`;
      rebuild();return true;
    }
    function restoreFolds(keys){
      if(!keys.length)return;
      for(const key of keys)if(items.get(key)?.children)folded.add(key);
      rebuild();
    }
    tree.addEventListener('scroll',()=>paint(),{passive:true});
    new ResizeObserver(()=>paint()).observe(tree);
    return {reset,filter,expand,reveal,move,adjacent,removeFile,restoreFolds,mounted,folded,
      get items(){return items;},pinDrag(key){dragKey=key;}};
  }
  global.ZanTreeView={build,create};
})(window);
