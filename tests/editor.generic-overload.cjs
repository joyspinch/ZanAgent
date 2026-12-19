// Shared compiler / local index / desktop inputs. Keep the original mixed
// overload edit sites, but put the namespace-sensitive type inside a list.
'use strict';
const mixed=require('./editor.mixed-overload.cjs');
const {page,router,catalog,input}=mixed;
function wrap(src) {
  return {...src,
    [page]:src[page].replace('Item b','List<Item> b'),
    [router]:src[router].replace(/(Screen\.Item|Item) value/,'List<$1> value')};
}
const stages=mixed.stages.map(([name,src,path])=>[name,wrap(src),path]);
const files=stages[0][1], collision=stages[1][1], both=stages[2][1];
function pair(actual,formal,extra='') {
  return {...collision,[page]:collision[page].replace('List<Item>',actual),
    [router]:collision[router].replace('List<Screen.Item>',formal)+extra};
}
const variants=[
  ['qualified-actual',pair('List<Screen.Item>','List<Item>')],
  ['foreign',pair('List<Catalog.Item>','List<Screen.Item>'),true],
  ['foreign-short',{...both,[page]:both[page].replace('namespace Screen;','namespace Catalog;')
    .replace('Router r','Screen.Router r')},true],
  ['two-lists',{...collision,[page]:collision[page].replace('object c','List<Catalog.Item> c'),
    [router]:collision[router].replace('object value','List<Catalog.Item> value')}],
  ['second-argument',{...collision,
    [page]:collision[page].replace('object c','List<Catalog.Item> c, int number, string label')
      .replace('Pick(b)','Pick(b, number)').replace('Pick(c)','Pick(c, label)'),
    [router]:collision[router].replace('Item> value','Item> value, int id')
      .replace('object value','List<Catalog.Item> value, string text')}],
  ['other-method',{...collision,[page]:collision[page].replace('class Page {',
    'class Page {\n    public void Keep<Item>(List<Item> keep) {}')}],
  ['import',{...collision,[page]:'using Screen;\n'+collision[page].replace('namespace Screen;','namespace Client;')}],
  ['array',pair('Item[]','Screen.Item[]')],
  ['nested',pair('Dictionary<string,List<Item>>','Dictionary<string,List<Screen.Item>>')],
  ['wrong-key',pair('Dictionary<int,Item>','Dictionary<string,Screen.Item>'),true],
  ['invariant',pair('List<int>','List<long>'),true],
  ['box',pair('Box<Item>','Box<Screen.Item>','public class Box<T> { public T Value; }\n')]
];
const controls=[...stages.slice(0,3).map(([name,src])=>[name,src]),...variants];
function compilerControls(compile) {
  for (const [name,src,foreign] of controls) {
    const [good,bad]=foreign?['Fallback','Hit']:['Hit','Fallback'];
    const replace=stmt=>({...src,[page]:src[page].replace('v.Save();',stmt)});
    const typed=replace(`Screen.${good} value=v; int n=v.${foreign?'Other':'Exact'};`);
    typed[page]=typed[page].replace('u.Save();','Screen.Fallback other=u; int m=u.Other;');
    compile(name+'-typed',typed);
    const wrong=replace(`Screen.${bad} bad=v;`);
    compile(name+'-wrong',wrong,{line:wrong[page].split('\n').findIndex(s=>s.includes('bad=v;'))+1,
      code:'S0110',detail:`cannot assign value of type 'Screen.${good}' to variable 'bad' of type 'Screen.${bad}'`});
  }
  for (const [name,src] of stages.slice(0,3)) compile(name,src);
}
module.exports={page,router,catalog,files,stages,variants,input,renamed:wrap(mixed.renamed),
  compilerControls,controlCount:controls.length*2+3};
