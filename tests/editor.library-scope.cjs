// Shared unchanged bytes for the editor providers, package loader and compiler.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const name='Parity.StoreKit', library=`packages/${name}/src/Parity/StoreKit/Store.zan`;
const store=`namespace ${name};
public class Store {
    public int Stock;
    public int Put(int id) { return id; }
    public string Put(string text) { return text; }
}
`;
const collision=store.replace(name,'Tools').replace('Stock','Fake');
const original=collision.replace('class Store','class Row');
const caller=`using ${name};
namespace Sales;
class App {
    public static void Main() {}
    public void Run(Store db) {
        db.Put(1);
        db.Put("s");
        var copy=db;
        copy.Put(2);
    }
}
`;
const listSource=owner=>`class ${owner} {
    public static void Main() {}
    public void Run(List<string> items, List<int> ids) {
        items.Add("x");
        ids.Add(1);
    }
}
`;
const second=listSource('Second');
const draft=second.replace('items.Add("x");','var copy=items;\n        copy.Add("x");\n        copy.Add("more");');
const main='src/App.zan', other='src/Other.zan', child='server/src/Child.zan';
const childDraft=listSource('Child').replace('items.Add("x");','items.Add("child");\n        items.Add("foreign");');

// Use a distinct field probe for each possible owner. Equal public Put
// signatures alone let a wrong binding compile successfully.
function packageControls() {
  const cases=[];
  for (const [id,text,peer,owner] of [
    ['original',caller,original,name],
    ['dirty',caller,collision,name],
    ['same',caller.replace('Sales','Tools'),collision,'Tools'],
    ['unimported',caller.slice(caller.indexOf('\n')+1),collision,'Tools'],
    ['package-first',caller.replace('namespace Sales','using Tools;\nnamespace Sales'),collision,name],
    ['project-first','using Tools;\n'+caller,collision,'Tools'],
    ['global',caller,collision.replace('namespace Tools;\n',''),name],
    ['explicit',caller.replace('Store db','Tools.Store db'),collision,'Tools']
  ]) {
    const add=(suffix,source,error)=>cases.push({name:id+suffix,target:'src',inputs:{[main]:source,[other]:peer},error});
    if (id==='original' || id==='dirty') add('',text);
    for (const field of ['Stock','Fake']) {
      const probe=text.replace('db.Put(1);',`int value=db.${field}; db.Put(1);`);
      add('-'+field,probe,(field==='Stock')===(owner===name) ? undefined :
        {line:probe.split('\n').findIndex(l=>l.includes('int value='))+1,
          detail:`error: [S0108] type '${owner}.Store' has no member '${field}'`});
    }
  }
  return cases;
}
function standaloneControls(files) {
  return [['app','App.zan'],['second','Second.zan'],['child',child],
    ['second-draft','Second.zan',draft],['child-draft',child,childDraft]]
    .map(([id,target,text])=>({name:id,target,inputs:{[target]:text || files[target]}}));
}
function accept(c,{exit,log}) {
  const errors=log.split(/\r?\n/).filter(line=>/\berror:/i.test(line) &&
    !/^error: compilation failed with \d+ errors?$/i.test(line.trim()));
  if (!c.error) return exit===0 && !errors.length;
  return exit===1 && errors.length===1 && errors[0].replaceAll('\\','/').includes(`${main}:${c.error.line}:`) &&
    errors[0].includes(c.error.detail);
}
function fixture(scenario) {
  assert.ok(['library-package','library-root'].includes(scenario));
  const standalone=scenario==='library-root', app=standalone?'App.zan':main;
  return {standalone,app,count:standalone?5:18,accept,controls:standalone?standaloneControls:packageControls,
    sources:project=>standalone ? {
      [app]:listSource('App'),'Second.zan':second,'server/zan.proj':project.replace('src/App.zan','src/Child.zan'),
      [child]:listSource('Child')
    } : {
      'zan.proj':project,[app]:caller,[other]:original,[library]:store,
      [`packages/${name}/zan.pkg`]:`name = "${name}"\nversion = "1.0.0"\n`
    },
    exercise:ctx=>exercise(ctx,app,standalone)};
}
module.exports={name,library,store,collision,original,caller,listSource,second,draft,fixture};

// Invoked only by editor.semantic-parity.ps1 -Scenario library-scope.
// Keep editor actions separate from raw LSP evidence. The standalone server
// only knows the foreground document and cannot supply the other file's hits.
async function exercise({page,report,sources,openModel,tab,place,key,ids,checkModels,checkDisk,until,changeText,lastWrite,
    visible,widget,referencePanel,sameSet,shift,native,shot,check,save,root,sleep,begin},app,standalone) {
  const peer=standalone?'Second.zan':other, wanted={...sources};
  const storePath=path.join(root,library).replaceAll('\\','/');
  const word=standalone?'Add':'Put', site=(path,line,column)=>({path,line,column});
  const calls=standalone ? [site(app,4,15),site(app,5,13)] : [site(app,6,12),site(app,7,12),site(app,9,14)];
  await page.waitForFunction(()=>+document.querySelector('#editorStatusSdk').dataset.files>0,null,{timeout:30000});
  if (!standalone) await page.waitForFunction(({p,text})=>ZanIntelliSense.sdkFile(p)?.source===text,
    {p:storePath,text:store},{timeout:30000});
  const status=report.status=await until(async()=>{
    const st=await page.evaluate(()=>zan.invoke('wb_lsp_status',{}));
    if (st.warmed && st.running && (standalone || st.packages?.includes(name)))
      return {session:st.lspSession,mainTarget:st.mainTarget,isolated:st.targetIsolation,packages:st.packages};
  },15000);
  assert.ok(status?.isolated && status.session>0 && status.mainTarget===(standalone?'':'src/'),'Unexpected target or package');
  const listing=report.listing=await page.evaluate(async()=>{
    const r=await zan.invoke('wb_list_files',{});
    return {projects:r.projects.map(p=>p.path),files:r.files.filter(f=>f.isZan).map(f=>f.path).sort()};
  });
  assert.deepEqual(listing.files,[app,peer].sort());
  if (standalone) assert.ok(listing.projects.includes('server'));
  await openModel(peer);
  await openModel(app);
  const ready=p=>until(()=>lastWrite(p)?.params.lspSession===status.session && lastWrite(p).params.content===sources[p],12000);
  assert.ok(await ready(app));
  if (!standalone) assert.ok(await ready(peer));
  let stage;
  async function change(p,text) {
    const undo=text===sources[p], before=lastWrite(p);
    if (p===child && !ids[p]) {
      await place(shift(calls[0]));
      await key('Control+Shift+f');
      await page.fill('#editorProjectSearchInput','class Child');
      await key('Enter');
      await page.locator(`#editorSearchResults .search-hit-item[data-path="${p}"]`).click();
      await page.waitForFunction(p=>ZanEditor.getActivePath()===p,p);
      ids[p]=await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id);
    } else await tab(p);
    await place(site(p,1,1));
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getModel().id),ids[p]);
    if (undo) await key('Control+z');
    else await page.evaluate(text=>{
      const ed=monaco.editor.getEditors()[0];
      ed.pushUndoStop();
      if (!ed.executeEdits('library-scope',[{range:ed.getModel().getFullModelRange(),text}])) throw Error('Edit rejected');
      ed.pushUndoStop();
    },text);
    await page.waitForFunction(text=>monaco.editor.getEditors()[0].getValue()===text,text);
    await tab(app);
    if (!standalone) {
      const ack=await until(()=>report.rpc.find(r=>r.id>before.id && r.params.path===p && r.method==='wb_lsp_change' &&
        r.params.lspSession===status.session && r.response?.ok && r.response.version>before.response.version &&
        (!r.params.range || r.params.baseVersion===before.response.version) && changeText(wanted[p],r.params)===text),12000);
      assert.ok(ack,'Missing dependency edit/undo acknowledgement');
      stage.native.edit=ack.id;
    }
    wanted[p]=text;
  }
  async function completion(p) {
    await place(p);
    const start=report.rpc.length;
    await key('Control+Space');
    const first=await visible('complete');
    const rpc=await native('complete',p,start,'completion');
    await sleep(300);
    const current=await page.evaluate(widget,'complete');
    stage.ui.completion={first,current};
    const good=labels=>labels?.includes('Stock') && labels.includes('Put') && !labels.includes('Fake');
    for (const [k,box] of Object.entries({first,current})) check('Monaco',
      box?.full && box.cursor.model===ids[app] && good(box.labels),`completion ${k} Stock/Put without Fake`);
    stage.native.labels=rpc?.response?.items?.map(item=>item.label?.label || item.label);
    if (stage.phase==='dirty') await shot('complete');
    await key('Escape');
    await page.waitForFunction(()=>!document.querySelector('.suggest-widget.visible'));
  }
  async function definition(p,line) {
    await place(shift(p));
    const start=report.rpc.length;
    await key('F12');
    await until(()=>page.evaluate(app=>document.querySelector('#sdkPreview').open ||
      ZanEditor.getActivePath()!==app || !!document.querySelector('.peekview-widget'),app),3000);
    const dest=stage.ui['F12-'+p.line]=await page.evaluate(()=>{
      const dialog=document.querySelector('#sdkPreview');
      const viewer=monaco.editor.getEditors().find(e=>dialog.contains(e.getDomNode()));
      return {open:dialog.open,active:ZanEditor.getActivePath(),origin:document.querySelector('#sdkOrigin').innerText,
        location:document.querySelector('#sdkLocation').innerText,position:viewer?.getSelection()?.getStartPosition(),
        code:viewer?.getModel()?.getLineContent(viewer.getPosition().lineNumber),
        readOnly:viewer?.getOption(monaco.editor.EditorOption.readOnly)};
    });
    stage.native['F12-'+p.line]=report.rpc.slice(start).filter(r=>r.method==='wb_lsp_definition').map(r=>r.id);
    check('Monaco',dest.open && dest.readOnly && dest.active===app && dest.origin===name+' 只读' &&
      dest.location.replaceAll('\\','/').includes(storePath) && dest.position?.lineNumber===line &&
      dest.position.column===(line===4?16:19) && dest.code===store.split('\n')[line-1],`F12 ${p.line} package overload ${line}`);
    if (p===calls[0]) await shot('definition');
    await key('Escape');
    await page.locator('#sdkPreview').waitFor({state:'hidden'});
    if (dest.active!==app) await tab(app);
  }
  async function references(i,dirty) {
    const p=calls[i], type=standalone ? (i?'int':'string') : (i?'string':'int');
    const label=standalone?`List<${type}>.Add(${type})`:`${name} · Store.Put(${type})`;
    const expected=standalone ? [p,...(dirty ? i?[site(peer,7,13)]:[site(peer,5,14),site(peer,6,14)] :
      [site(peer,p.line,p.column)])] : i?[p]:[p,calls[2]];
    const local=stage.local[type]=await page.evaluate(p=>{
      const r=ZanRelations.libraryAt(p);
      return {project:ZanRelations.at(p)?.symbol.path,owner:r?.symbol.path,line:r?.symbol.line,signature:r?.symbol.signature,
        sites:r?.incoming.map(({site:{path,line,column}})=>({path,line,column}))};
    },p);
    check('index',!local.project && local.signature===`(${type})` && sameSet(local.sites,expected) &&
      (standalone?local.owner==='zan-builtin:/List.zan':local.owner?.replaceAll('\\','/')===storePath &&
        local.line===(i?5:4)),label+' exact group');
    await place(shift(p));
    const start=report.rpc.length;
    await key('Shift+F12');
    const rpc=await native('references',p,start,type);
    check('rpc',rpc?.params.includeDeclaration===false && rpc.params.lspSession===status.session &&
      (!standalone || rpc.params.targetSeq===lastWrite(app)?.params.targetSeq),label+' target');
    await until(async()=>{const v=await page.evaluate(referencePanel);return v.summary && v.enabled;},2500);
    const view=stage.ui[type]=await page.evaluate(referencePanel);
    check('Monaco',view.enabled && view.label.includes(label) && view.count===String(expected.length) &&
      sameSet(view.rows,expected) && view.rows.every(r=>r.match===word &&
        r.code.trim()===wanted[r.path].split('\n')[r.line-1].trim()),'Shift+F12 '+label);
    if (!i) await shot('references');
    if (standalone && dirty && !i) {
      const target=expected.at(-1);
      const row=page.locator(`#editorReferenceResults button[data-path="${peer}"][data-line="${target.line}"]`);
      if (await row.count()===1) {
        await row.click();
        const landed=await until(()=>page.evaluate(({id,line,column})=>{
          const ed=monaco.editor.getEditors()[0], pos=ed.getPosition();
          return ed.getModel().id===id && pos.lineNumber===line && pos.column===column && ed.hasTextFocus();
        },{...target,id:ids[peer]}),2500);
        check('Monaco',landed,'navigate to actual dirty alias');
        await tab(app);
      } else check('Monaco',false,'dirty alias row available for navigation');
    }
  }
  async function rename() {
    const p=calls[0];
    await place(shift(p));
    const start=report.rpc.length;
    await key('F2');
    const input=page.locator('#extractName');
    assert.equal(await input.inputValue(),word);
    await input.fill('Send');
    await key('Enter');
    await page.waitForFunction(()=>document.querySelector('#extractMessage.error') ||
      document.querySelector('#extractApply').textContent==='应用重命名');
    const r=stage.ui.rename=await page.evaluate(()=>({
      error:!!document.querySelector('#extractMessage.error'),message:document.querySelector('#extractMessage').innerText,
      action:document.querySelector('#extractApply').innerText,rows:document.querySelectorAll('#extractPreview .rename-file').length
    }));
    const preflight=report.rpc.slice(start).filter(q=>q.method==='wb_lsp_prepare_rename');
    stage.native.rename=report.rpc.slice(start).filter(q=>q.method.endsWith('_rename')).map(q=>q.id);
    check('rpc',preflight.some(q=>q.params.path===app && q.params.line===p.line-1 &&
      q.params.character===p.column-1 && q.params.documentVersion===lastWrite(app)?.response.version &&
      q.response?.ok),'F2 online preflight');
    check('Monaco',r.error && r.message && !r.rows && r.action!=='应用重命名' &&
      !/无法同步|工程或代码已变化/.test(r.message),'F2 no writable library rename');
    await shot('rename');
    await key('Escape');
    await page.waitForFunction(()=>!document.querySelector('#extractDialog').open && monaco.editor.getEditors()[0].hasTextFocus());
  }
  const steps=standalone ? [['original'],['dirty',peer,draft],['child-edit',child,childDraft],
    ['child-undo',child,sources[child]],['undo',peer,second]] : [['original'],['dirty',peer,collision],['undo',peer,original]];
  for (const [phase,p,text] of steps) {
    stage=begin(phase);
    if (p) await change(p,text);
    await page.waitForFunction(entries=>entries.every(([k,v])=>ZanRelations.sourceOf(k)===v),
      [app,peer].map(k=>[k,wanted[k]]));
    await checkModels(false,wanted);
    if (!standalone) {
      stage.local.labels=await page.evaluate(p=>ZanIntelliSense.provideCompletions(monaco,
        monaco.editor.getEditors()[0].getModel(),new monaco.Position(p.line,p.column),[]).suggestions.map(s=>s.label.label||s.label),calls[0]);
      check('index',stage.local.labels.includes('Stock') && !stage.local.labels.includes('Fake'),'package completion');
      await completion(calls[0]);
      for (const p of calls) await definition(p,p.line===7?5:4);
      await rename();
    }
    for (const i of [0,1]) await references(i,wanted[peer]===draft);
    stage.models=await checkModels(false,wanted,true);
    check('Monaco',stage.models.active===app && stage.models.model===ids[app] && stage.models.focus,'caller model and focus');
    check('index',await page.evaluate(p=>ZanRelations.sourceOf(p)===undefined,standalone?child:library),'external file not indexed');
    stage.disk=checkDisk();
    save('report.json',report);
    console.log(report.scenario,phase,stage.checks.filter(c=>c.pass).length+'/'+stage.checks.length);
  }
  assert.deepEqual(stage.models.dirty,[]);
  assert.deepEqual(report.rpc.filter(({method,params:p})=>/^wb_(write_file|lsp_save)$/.test(method) ||
    method==='wb_lsp_save_batch' && p.op==='save' || [p.path,p.warmFile].some(s=>s?.replaceAll('\\','/').startsWith('server/'))),[]);
}
