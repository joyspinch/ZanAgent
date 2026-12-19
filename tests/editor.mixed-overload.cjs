// Shared source bytes for the local index, compiler controls and desktop editor.
'use strict';
const page='src/Page.zan', catalog='src/Catalog.zan', router='src/Router.zan';
const files={
  'src/View.zan':`namespace Screen;
public class Item { public int Color; }
`,
  [catalog]:`namespace Catalog;
public class Row { public int Stock; }
`,
  [router]:`namespace Screen;
public class Hit { public int Exact; public void Save() {} }
public class Fallback { public int Other; public void Save() {} }
public class Router {
    public Hit Pick(Screen.Item value) { return new Hit(); }
    public Fallback Pick(object value) { return new Fallback(); }
}
`,
  [page]:`namespace Screen;
class Page {
    public void Run(Router r, Item b, object c) {
        var v=r.Pick(b);
        v.Save();
        var u=r.Pick(c);
        u.Save();
    }
}
`
};

// Change a different tab each time. The second edit changes only the spelling
// of the formal parameter. Neither edit should change the caller's bindings.
const collision={...files,[catalog]:files[catalog].replace('class Row','class Item')};
const both={...collision,[router]:files[router].replace('Screen.Item','Item')};
const stages=[
  ['before',files],['collision',collision,catalog],['both',both,router],
  ['undo-router',collision,router],['undo-catalog',files,catalog]
];
// Separate from the five preview/cancel controls. The input belongs to the
// caller's own undo history. Neither the draft nor the expected edit uses LSP.
const input='// keep my unsaved input';
const draft={...collision,[page]:collision[page]+input};
const renamed={...draft,
  [router]:draft[router].replace('Hit Pick(Screen.Item','Hit Choose(Screen.Item'),
  [page]:draft[page].replace('r.Pick(b)','r.Choose(b)')};
const actual=(src,type)=>({...src,[page]:src[page].replace('Item b',type+' b')});
const imported=(...names)=>({...collision,[page]:files[page].replace('namespace Screen;',
  names.map(name=>`using ${name};\n`).join('')+'namespace Client;')});
// The two tokens both say Item. Only Router is qualified at the call site.
const cross=(owner,caller)=>({...both,
  [router]:both[router].replace('namespace Screen;',`namespace ${owner};`),
  [page]:both[page].replace('namespace Screen;',`namespace ${caller};`).replace('Router r',`${owner}.Router r`)});
const variants=[
  ['qualified-actual',actual(both,'Screen.Item')],
  ['foreign',actual(collision,'Catalog.Item'),true],
  ['catalog-to-screen',cross('Screen','Catalog'),true,'Stock'],
  ['screen-to-catalog',cross('Catalog','Screen'),true,'Color'],
  ['shadow-class',{...collision,[page]:files[page].replace('class Page','class Page<Item>')},true,null],
  ['shadow-method',{...collision,[page]:files[page].replace('Run(','Run<Item>(')},true,null],
  ['single-import',imported('Screen')]
];
// SDK 0.2.22 takes the first matching import. The local index intentionally
// refuses to pick between equally visible declarations (including for F2).
const imports=[
  ['catalog-first',imported('Catalog','Screen'),true],
  ['screen-first',imported('Screen','Catalog')]
];
const controls=[...stages.slice(0,3).map(([name,src])=>[name,src]),...variants,...imports];
function compilerControls(compile) {
  for (const [name,src,foreign,field=foreign?'Stock':'Color'] of controls) {
    const ns=src[router].split(';')[0].slice('namespace '.length);
    const good=foreign?'Fallback':'Hit', bad=foreign?'Hit':'Fallback';
    const replace=stmt=>({...src,[page]:src[page].replace('v.Save();',stmt)});
    const typed=replace(`${ns}.${good} value=v; int n=v.${foreign?'Other':'Exact'};`+(field?` int k=b.${field};`:''));
    typed[page]=typed[page].replace('u.Save();',`${ns}.Fallback other=u; int m=u.Other;`);
    compile(name+'-typed',typed);
    const wrong=replace(`${ns}.${bad} bad=v;`);
    compile(name+'-wrong',wrong,{line:wrong[page].split('\n').findIndex(s=>s.includes('bad=v;'))+1,
      code:'S0110',detail:`cannot assign value of type '${ns}.${good}' to variable 'bad' of type '${ns}.${bad}'`});
  }
  for (const [name,src] of stages.slice(0,3)) compile(name,src);
}
module.exports={page,catalog,router,files,stages,input,draft,renamed,variants,imports,compilerControls,controlCount:controls.length*2+3};
