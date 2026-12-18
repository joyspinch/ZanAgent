// Workbench pane sizes are user preferences. Save only on release, never per frame.
(function(){
  'use strict';
  const $=selector=>document.querySelector(selector),sizes={},panes=new Map(),changed=new Set();
  let saving,drag;
  const storage='zan.panes.v1';
  const read=()=>{try{return JSON.parse(localStorage.getItem(storage))}catch{return null}};
  function save(key){
    changed.add(key);
    try{localStorage.setItem(storage,JSON.stringify(sizes))}catch{}
    clearTimeout(saving);
    saving=setTimeout(()=>window.zan?.invoke('workbenchLayout',sizes).catch(()=>{}),120);
  }
  function attach(key,label,selector,edge,min,max,options={}){
    const host=$(selector),target=options.target?$(options.target):host;
    if(!host || !target || host.querySelector(':scope > .pane-grip'))return;
    panes.get(key)?.disconnect();
    const grip=document.createElement('div');
    grip.className='pane-grip';grip.dataset.pane=key;grip.tabIndex=0;
    grip.setAttribute('role','separator');grip.setAttribute('aria-label',label);
    grip.title=`拖动调整${label} · 双击恢复默认 · 方向键微调`;
    if(!target.id)target.id='pane-'+key;
    grip.setAttribute('aria-controls',target.id);
    host.append(grip);
    const parent=options.parent?$(options.parent):host.parentElement;
    const side=()=>key==='md' ? host.clientWidth<=720?'bottom':'right' : edge;
    const vertical=()=>['left','right'].includes(side());
    const measure=()=>{
      const x=vertical(),dim=x?'width':'height',px=target.getBoundingClientRect()[dim];
      const scale=options.percent?Math.max(1,parent.getBoundingClientRect()[dim])/100:1;
      const high=Math.max(min,typeof max==='function'?max(parent):max);
      return {x,dim,scale,high,current:Math.round(px/scale),sign:['left','top'].includes(side())?-1:1};
    };
    function apply(){
      if(!host.isConnected)return;
      const {x,dim,high,current}=measure(),value=sizes[key];
      const prop=options.prop||dim,style=(options.percent?parent:target).style;
      const text=value?Math.min(high,Math.max(min,value))+(options.percent?'%':'px'):'';
      if(style.getPropertyValue(prop)!==text){
        if(text)style.setProperty(prop,text);else style.removeProperty(prop);
      }
      grip.dataset.edge=side();
      grip.setAttribute('aria-orientation',x?'vertical':'horizontal');
      grip.setAttribute('aria-valuemin',min);grip.setAttribute('aria-valuemax',high);
      grip.setAttribute('aria-valuenow',Math.max(min,Math.min(current,high)));
      grip.setAttribute('aria-valuetext',current+(options.percent?'%':' 像素'));
    }
    function set(n,high){sizes[key]=Math.max(min,Math.min(high,Math.round(n)));apply()}
    function reset(){delete sizes[key];apply();save(key)}
    grip.ondblclick=reset;
    grip.onkeydown=e=>{
      const m=measure(),keys=m.x?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
      if(!keys.includes(e.key)&&!['Home','End','Enter','Escape'].includes(e.key))return;
      if(e.key==='Escape'){if(drag?.grip===grip)finish(true);else return}
      else if(e.key==='Enter')reset();
      else {
        const delta=(e.key===keys[0]?-1:1)*m.sign*(options.percent?2:e.shiftKey?32:8);
        set(e.key==='Home'?min:e.key==='End'?m.high:m.current+delta,m.high);save(key);
      }
      e.preventDefault();e.stopPropagation();
    };
    const update=()=>{
      if(drag?.grip!==grip)return;
      drag.frame=0;
      const d=drag;
      set(d.current+(d.last-d.origin)*d.sign/d.scale,d.high);
    };
    function finish(cancel){
      if(drag?.grip!==grip)return;
      const d=drag;cancelAnimationFrame(d.frame);
      if(cancel){if(d.previous)sizes[key]=d.previous;else delete sizes[key];apply()}
      else if(d.moved){update();save(key)}
      drag=null;grip.classList.remove('moving');document.body.removeAttribute('data-resizing');
      if(grip.hasPointerCapture(d.id))grip.releasePointerCapture(d.id);
    }
    grip.onpointerdown=e=>{
      if(e.button!==0 || drag)return;
      e.preventDefault();grip.focus({preventScroll:true});grip.setPointerCapture(e.pointerId);
      const m=measure(),origin=m.x?e.clientX:e.clientY;
      drag={...m,grip,id:e.pointerId,previous:sizes[key],origin,last:origin,frame:0};
      grip.classList.add('moving');document.body.dataset.resizing=m.x?'width':'height';
    };
    grip.onpointermove=e=>{
      if(drag?.grip!==grip || drag.id!==e.pointerId)return;
      drag.last=drag.x?e.clientX:e.clientY;drag.moved=true;
      if(!drag.frame)drag.frame=requestAnimationFrame(update);
    };
    grip.onpointerup=e=>{
      if(drag?.grip!==grip || drag.id!==e.pointerId)return;
      drag.last=drag.x?e.clientX:e.clientY;
      if(drag.last!==drag.origin)drag.moved=true;
      finish(false);
    };
    grip.onpointercancel=grip.onlostpointercapture=()=>finish(true);
    const observer=new ResizeObserver(apply);
    observer.observe(parent);observer.observe(target);
    panes.set(key,{apply,disconnect:()=>observer.disconnect()});apply();
  }
  const width=el=>Math.floor(el.clientWidth*.58);
  attach('left','左侧栏宽度','.sidebar-left','right',218,el=>el.clientWidth<=620?Math.floor(el.clientWidth*.92):el.clientWidth>=940 && !$('.sidebar-right').classList.contains('collapsed')?Math.floor(el.clientWidth*.34):width(el));
  attach('right','审查栏宽度','.sidebar-right','left',268,el=>Math.floor(el.clientWidth*(el.clientWidth<940 ? .94 : .41)));
  attach('ai','AI 辅助栏宽度','#editorAiDrawer','left',268,el=>Math.floor(el.clientWidth*(el.clientWidth<600 ? .96 : .65)));
  attach('bottom','底部面板高度','#editorBottomDrawer','top',80,el=>Math.floor(el.clientHeight*.58),{target:'#editorDrawerBody'});
  attach('composer','消息输入区高度','.composer-input-row','top',24,()=>Math.floor(innerHeight*.32),{target:'#taskMessageInput',prop:'--input-height'});
  attach('md','Markdown 源码比例','#editorPanes','right',20,80,{target:'#monacoEditorContainer',parent:'#editorPanes',percent:true,prop:'--source-size'});
  attach('stack','调用栈宽度','#editorDebugPanel .debug-col:first-child','right',15,42,{percent:true,prop:'--stack-size'});
  attach('watch','监视区宽度','.debug-eval-col','left',18,45,{percent:true,prop:'--watch-size'});
  window.ZanLayout={designer(){
    attach('palette','组件栏宽度','.ds-left-pane','right',165,el=>Math.floor(el.clientWidth*.38));
    attach('properties','属性栏宽度','.ds-right-pane','left',190,el=>Math.floor(el.clientWidth*.4));
  }};
  function restore(data){
    if(!data)return;
    for(const [key,value] of Object.entries(data)){
      if(!/^(left|right|ai|bottom|md|stack|watch|composer|palette|properties)$/.test(key) || changed.has(key) || drag?.grip.dataset.pane===key)continue;
      if(Number.isInteger(value)&&value>0&&value<=8192){sizes[key]=value;panes.get(key)?.apply()}
    }
  }
  const local=read();restore(local);
  if(!local)window.zan?.invoke('workbenchLayout','read').then(restore).catch(()=>{});
})();
