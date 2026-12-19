// -Scenario generic-guard. Exercise the visible Monaco result separately from
// the raw SDK diagnostics in generic-stdio and the successful generic-rename.
'use strict';
const assert=require('node:assert/strict');
const {page:caller,router,catalog,variants,stages}=require('./editor.generic-overload.cjs');
const two=variants.find(([id])=>id==='two-lists')[1], collision=stages[1][1];
const files={...two,
  [caller]:two[caller].replace('Pick(b)','Pick(b, true)').replace('Pick(c)','Pick(c, true)'),
  [router]:two[router].replace('List<Screen.Item> value','List<Screen.Item> value, bool exactFlag')
    .replace('List<Catalog.Item> value','List<Catalog.Item> value, bool backupFlag')};
const reverse={...collision,[caller]:collision[caller].replace('namespace Screen;',
  'using Catalog;\nusing Screen;\nnamespace Client;')+'// unsaved input\n'};
const probes=[
  {v:'v',arg:'b',type:'Hit',ns:'Screen',flag:'exactFlag'},
  {v:'u',arg:'c',type:'Fallback',ns:'Catalog',flag:'backupFlag'}
];
const renames=[
  {word:'Pick',name:'Choose',decl:'Pick(object',call:'Pick(c)',missing:'Pick(b)',args:1},
  {word:'Save',name:'WriteIt',decl:'Other; public void Save',call:'u.Save',missing:'v.Save',args:0}
];
function compilerControls(compile) {
  for (const [phase,src,good,bad] of [['flags',files,'Hit','Fallback'],['reverse',reverse,'Fallback','Hit']]) {
    const typed=t=>src[caller].replace('v.Save();',`Screen.${t} checkV=v;`).replace('u.Save();','Screen.Fallback checkU=u;');
    compile(phase,src);
    compile(phase+'-typed',{...src,[caller]:typed(good)});
    for (const [id,text,name,from,to] of [
      ['v',typed(bad),'checkV',good,bad],
      ['u',src[caller].replace('u.Save();','Screen.Hit wrongU=u;'),'wrongU','Fallback','Hit']
    ]) compile(`${phase}-wrong-${id}`,{...src,[caller]:text},{
      line:text.split('\n').findIndex(line=>line.includes(name))+1,code:'S0110',
      detail:`cannot assign value of type 'Screen.${from}' to variable '${name}' of type 'Screen.${to}'`});
  }
  // Only the compiler fixture gets the incomplete two-site edits. Never apply
  // them to the live buffers, even if an old UI offers the second Enter.
  for (const {word,name,decl,call,missing,args} of renames) {
    const replace=(p,token)=>reverse[p].replace(token,token.replace(word,name));
    compile('omitted-'+word,{...reverse,[caller]:replace(caller,call),[router]:replace(router,decl)},{
      line:reverse[caller].split('\n').findIndex(line=>line.includes(missing))+1,code:'S0114',
      detail:`no matching overload for '${word}' with ${args} argument(s)`});
  }
}

function correctSignature(box,{type,ns,flag}) {
  return box?.active?.trim()===`bool ${flag}` &&
    new RegExp(`^(?:Screen\\.)?${type}(?:Router\\.)?Pick\\(List<${ns}\\.Item>value,bool${flag}\\)$`)
      .test(box.text.replace(/\s/g,''));
}
function correctHints(rows,{v,type,arg,flag}) {
  const expected=`var${v}:${type}=r.Pick(${arg},${flag}:true);`;
  return rows.filter(text=>text.replace(/\s/g,'').replace(':Screen.',':')===expected).length===1;
}
function viewLines() {
  const ed=monaco.editor.getEditors()[0], root=ed.getDomNode(), bounds=root.getBoundingClientRect();
  return [...root.querySelectorAll('.view-lines .view-line')].filter(el=>{
    const r=el.getBoundingClientRect();
    return r.height && r.width && r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1 && el.checkVisibility();
  }).map(el=>el.innerText).filter(text=>text.includes('Pick'));
}
async function exercise({page,report,sources,point,shift,ids,tab,place,key,until,lastWrite,changed,sync,
  native,widget,visible,shot,check,checkModels,checkDisk,save,begin}) {
  const draft={...sources,...reverse};
  let stage=begin('flags');
  function finish() {
    stage.disk=checkDisk();
    save('report.json',report);
    console.log('generic-guard',stage.phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
  }
  await sync(sources);
  const original=await checkModels(false,sources,true);
  assert.equal(original.model,ids[caller]);
  const inlays=await until(()=>report.rpc.findLast(r=>r.method==='wb_lsp_inlay_hints' &&
    r.params.path===caller && r.params.startLine<=3 && r.params.endLine>=5 &&
    r.params.documentVersion===lastWrite(caller)?.response.version && r.response?.ok),5000);
  stage.native.inlays=inlays?.id??null;
  check('rpc',inlays?.params.documentVersion>0 && Array.isArray(inlays.response.hints),'versioned caller inlay response');
  await until(async()=>{
    stage.ui.lines=await page.evaluate(viewLines);
    return probes.every(c=>correctHints(stage.ui.lines,c));
  },3000);
  for (const c of probes) check('Monaco',correctHints(stage.ui.lines,c),`${c.v} visible ${c.type} and ${c.flag}: true`);
  await shot('inline');
  for (const c of probes) {
    const call=`Pick(${c.arg}, true)`, cursor=point(caller,call,call.length-1);
    await place(cursor);
    const start=report.rpc.length;
    await key('Control+Shift+Space');
    const first=await visible('signature');
    const r=await native('signature',cursor,start,c.v);
    const current=await page.evaluate(widget,'signature');
    stage.ui[c.v]={first,current,cursor};
    check('rpc',r?.response?.result?.signatures?.length>0,c.v+' raw signatures received');
    check('Monaco',[first,current].every(box=>correctSignature(box,c)),`${c.v} full generic signature and active bool ${c.flag}`);
    await shot(c.v+'-signature');
    await key('Escape');
    await page.waitForFunction(()=>!document.querySelector('.parameter-hints-widget.visible'));
  }
  assert.deepEqual((await checkModels(false,sources,true)).versions,original.versions);
  finish();

  async function edit(p,undo) {
    const [from,to]=undo?[draft[p],sources[p]]:[sources[p],draft[p]];
    const before=lastWrite(p);
    await tab(p);
    await place({path:p,line:1,column:1});
    if (undo) await key('Control+z');
    else await page.evaluate(({from,to})=>{
      const ed=monaco.editor.getEditors()[0], m=ed.getModel();
      if (m.getValue()!==from) throw Error('Unexpected generic input');
      ed.pushUndoStop();
      if (!ed.executeEdits('semantic-parity',[{range:m.getFullModelRange(),text:to}])) throw Error('Edit rejected');
      ed.pushUndoStop();
    },{from,to});
    stage.native[p]=await changed(p,before,from,to);
  }
  stage=begin('reverse-imports');
  for (const p of [router,caller]) await edit(p,false);
  await sync(draft);
  const before=await checkModels(false,draft,true);
  assert.deepEqual(before.dirty.sort(),[caller,router].sort());
  // Observe the editor's own request for the changed caller. The server still
  // says Hit even though the reverse-import compiler control proved Fallback.
  const anchor=point(caller,'var v=',5,draft);
  const inlay=await until(()=>report.rpc.findLast(r=>r.id>stage.native[caller] &&
    r.method==='wb_lsp_inlay_hints' && r.params.path===caller &&
    r.params.documentVersion===lastWrite(caller)?.response.version && r.response?.ok &&
    r.response.hints?.some(h=>h.kind===1 && h.position.line===anchor.line-1 &&
      h.position.character===anchor.column-1 && h.label===': Screen.Hit')),5000);
  stage.native.inlays=inlay?.id??null;
  check('rpc',inlay?.params.documentVersion>0,'changed caller received the incorrect Screen.Hit type');
  const rows=await until(async()=>{
    stage.ui.lines=(await page.evaluate(viewLines)).map(line=>line.replace(/\s/g,''));
    return stage.ui.lines.includes('varv:Screen.Hit（类型未确认）=r.Pick(b);') &&
      stage.ui.lines.some(line=>/^varu:(?:Screen\.)?Fallback=r\.Pick\(c\);$/.test(line));
  },3000);
  check('Monaco',rows,'flag only the unresolved inferred type and retain the object overload');
  await shot('uncertain-type');
  const selection=()=>page.evaluate(()=>monaco.editor.getEditors()[0].getSelection());
  for (const {word,name,decl,call,missing} of renames) {
    const location=(p,token)=>point(p,token,token.indexOf(word),draft);
    const target=location(router,decl), use=location(caller,call), omitted=location(caller,missing);
    for (const p of word==='Pick'?[use,target]:[use]) {
      const id=word+(p===target?'-decl':'-call');
      await tab(p.path);
      await place(shift(p));
      const cursor=await selection(), start=report.rpc.length;
      await key('F2');
      const input=page.locator('#extractName');
      assert.equal(await input.inputValue(),word);
      await input.fill(name);
      await key('Enter');
      await page.waitForFunction(()=>document.querySelector('#extractMessage.error') ||
        document.querySelector('#extractApply').textContent==='应用重命名');
      const ui=stage.ui[id]=await page.evaluate(()=>({
        error:document.querySelector('#extractMessage.error')?.innerText,
        action:document.querySelector('#extractApply').textContent,
        rows:document.querySelectorAll('#extractPreview .rename-file').length,
        focused:document.activeElement===document.querySelector('#extractName'),name:document.querySelector('#extractName').value
      }));
      await shot(id);
      const prep=await native('prepare_rename',p,start,id+'-prepare');
      const plan=await native('rename',p,start,id);
      const edits=plan?.response?.files?.flatMap(f=>f.edits.map(e=>({path:f.path,...e})));
      check('rpc',prep?.response?.result && edits?.length===2 && [target,use].every(pos=>edits.some(e=>
        e.path===pos.path && e.newText===name && e.range.start.line===pos.line-1 && e.range.end.line===pos.line-1 &&
        e.range.start.character===pos.column-1 && e.range.end.character===pos.column-1+word.length)),
        `${id} reproduce SDK omission at ${caller}:${omitted.line}`);
      check('Monaco',ui.error?.includes(`${caller} 第 ${omitted.line} 行无法确认 ${word} 的调用归属，已停止重命名`) &&
        ui.action==='预览修改' && !ui.rows && ui.focused && ui.name===name,id+' refuse incomplete preview and preserve input');
      await key('Escape');
      await page.waitForFunction(()=>!document.querySelector('#extractDialog').open && monaco.editor.getEditors()[0].hasTextFocus());
      const after=await checkModels(false,draft,true);
      assert.equal(after.active,p.path);
      assert.equal(after.model,ids[p.path]);
      assert.deepEqual(after.versions,before.versions);
      assert.deepEqual(await selection(),cursor);
      check('Monaco',after.focus,id+' cancel restores focus, cursor and both drafts');
    }
  }
  finish();
  stage=begin('undo');
  for (const p of [caller,router]) await edit(p,true);
  await sync(sources);
  await checkModels(false);
  check('Monaco',!report.rpc.some(r=>r.method==='wb_write_file' || r.method==='wb_lsp_save' ||
    (r.method==='wb_lsp_save_batch' && r.params.op!=='inspect')),'both drafts undone without saving');
  finish();
}
module.exports={files,router,catalog,compilerControls,controlCount:10,exercise};
