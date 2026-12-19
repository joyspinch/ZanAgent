'use strict';
// node --test tests/package-grants.cjs with a source SDK in ZAN_HOME.
const test = require('node:test');
const assert = require('node:assert/strict');
const {generateKeyPairSync} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync} = require('node:fs');
const {join,resolve} = require('node:path');

test('Agent imports a local grant and shares its status with the actual compiler', t => {
  const sdk=resolve(process.env.ZAN_HOME||join(__dirname,'../../zan-lang'));
  const windows=process.platform==='win32', ext=windows?'.exe':'';
  const zanc=join(sdk,'build','zanc'+ext);
  const scratch=join(sdk,'_scratch');
  mkdirSync(scratch,{recursive:true});
  const root=mkdtempSync(join(scratch,'grant test '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const probe=resolve(process.env.ZAN_GRANT_PROBE||join(root,'worker'+ext));
  if(!process.env.ZAN_GRANT_PROBE) {
    const sources=readdirSync(join(__dirname,'../src'),{recursive:true})
      .filter(file=>file.endsWith('.zan') && file!=='App.zan').map(file=>join('src',file));
    const result=spawnSync(zanc,['tests/worker/PackageGrantProbe.zan',...sources,
      '--auto-stdlib','--pkg-dir',join(sdk,'packages'),'-o',probe],
      {encoding:'utf8',cwd:join(__dirname,'..'),timeout:180000});
    assert.ifError(result.error);
    assert.equal(result.status,0,result.stderr+result.stdout);
  }
  const project=join(root,'app'), name='Demo.Charts', version='1.0.0';
  const pkg=join(project,'.zan-packages',name), grants=join(root,'licenses');
  const author=join(root,'author'), file=join(author,'new grant.license');
  const env={...process.env,ZAN_HOME:sdk,ZAN_AGENT_EXTERNAL_SDK:'1',ZANC_PATH:zanc,ZAN_LICENSE_DIR:grants,
    ZAN_PACKAGES_PATH:join(root,'sdk'),ZAN_PACKAGE_CENTER_FILE:join(root,'catalog.json'),
    LOCALAPPDATA:root,HOME:root,ZAN_CACHE_DIR:join(root,'cache')};
  for(const dir of [join(pkg,'src'),author,env.ZAN_PACKAGES_PATH]) mkdirSync(dir,{recursive:true});
  const run=(exe,args,fail=false)=>{
    const result=spawnSync(exe,args,{encoding:'utf8',cwd:root,env,timeout:45000});
    assert.ifError(result.error);
    if(fail) {assert.notEqual(result.status,0);assert.match(result.stdout+result.stderr,/D0013/);}
    else assert.equal(result.status,0,result.stderr+result.stdout);
    return result.stdout.trim();
  };
  const pem=join(author,'vendor.pem');
  const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  writeFileSync(pem,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
  const vendor=(...args)=>run(process.execPath,[join(sdk,'scripts','package-license.mjs'),pem,...args]);
  const key=vendor();
  const manifest=`name = "${name}"\nversion = "${version}"\npricing = "paid"\nlicense_key = "${key}"\n`;
  writeFileSync(join(pkg,'zan.pkg'),manifest);
  writeFileSync(join(pkg,'src','Chart.zan'),'namespace Demo.Charts; public class Chart { public static int Count() { return 42; } }');
  const main=join(project,'main.zan');
  writeFileSync(main,'using Demo.Charts; class Program { static int Main() { return Chart.Count()-42; } }');
  const purchase='https://example.com/store';
  writeFileSync(env.ZAN_PACKAGE_CENTER_FILE,JSON.stringify({schema:1,packages:[
    {name,version,author:'Vendor',search:'demo.charts',pricing:'paid',purchase,
      details:'https://example.com/fake',license:'Commercial',publisherId:'a'.repeat(64),dependencies:['Zan.Json@1.0.0']},
    {name:'Other.Charts',version,search:'other.charts',pricing:'paid',purchase:'http://example.com',
      publisherId:'official',dependencies:['bad/url@1.2.3']}]}));
  const agent=(...args)=>{
    const out=run(probe,args);
    assert.ok(!out.includes(key) && !out.includes('buyer42') && !out.includes('new grant.license'));
    return JSON.parse(out);
  };
  const list=()=>agent('list',project).licenses.find(g=>g.name===name);
  const apply=(replace='new',ver=version)=>agent('import',project,name,ver,file,replace);
  const build=(mode,fail)=>run(zanc,[main,'--auto-stdlib','--package-project',project,mode,'-o',join(root,'app-out'+ext)],fail);
  const [first,second]=agent('search').packages;
  assert.equal(first.purchase,purchase);assert.equal(first.author,'Vendor');assert.equal(first.downloadable,false);
  assert.equal(first.details,'https://www.zanlang.top/zh-cn/packages/Demo.Charts/');
  assert.equal(first.license,'Commercial');assert.equal(first.publisherId,'a'.repeat(64));
  assert.deepEqual(first.dependencies,['Zan.Json@1.0.0']);
  assert.equal(second.publisherId,undefined);assert.equal(second.dependencies,undefined);
  assert.equal(second.purchase,undefined);
  // Optional cross-repository check against an already built, read-only site.
  if(process.env.ZAN_TEST_SITE) {
    const source=join(resolve(process.env.ZAN_TEST_SITE),'api/v1/packages.json');
    const snapshot=JSON.parse(readFileSync(source,'utf8')).packages;
    const fixture=env.ZAN_PACKAGE_CENTER_FILE;
    env.ZAN_PACKAGE_CENTER_FILE=source;
    const result=agent('search','').packages;
    env.ZAN_PACKAGE_CENTER_FILE=fixture;
    assert.ok(result.length>0);
    assert.equal(result.length,snapshot.length);
    for(const [i,pkg] of snapshot.entries()) {
      const row=result[i];
      assert.equal(row.name,pkg.name);
      assert.equal(row.license,pkg.license);
      assert.equal(row.publisherId,pkg.publisherId,pkg.name);
      assert.deepEqual(row.dependencies,pkg.dependencies,pkg.name);
      assert.equal(row.details,`https://www.zanlang.top/zh-cn/packages/${pkg.name}/`);
    }
    t.diagnostic(`Matched ${result.length} package details against the site build`);
  }
  assert.equal(agent('ticket','unknown').ok,false);
  assert.equal(list().status,'missing');
  build('--check-only',true);
  const expires=Math.floor(Date.now()/1000)+1800;
  const issue=(kind,until)=>{
    const dir=join(author,kind);mkdirSync(dir);
    vendor(name,version,kind,'buyer42',String(until),dir);
    writeFileSync(file,readFileSync(join(dir,`${name}@${version}.license`)));
  };
  issue('trial',expires);
  assert.equal(apply('new','1.0.1').status,'changed');
  assert.equal(apply().ok,true);
  assert.deepEqual(list(),{name,version,ok:true,status:'trial',existing:true,expires});
  build('--check-only');build('--publish',true);
  writeFileSync(file,'unrecognized');
  assert.equal(apply('replace').status,'invalid');assert.equal(list().status,'trial');
  issue('paid',0);
  assert.equal(apply().status,'exists');assert.equal(list().status,'trial');
  assert.equal(apply('replace').status,'paid');assert.equal(list().status,'paid');
  build('--publish');
  env.ZAN_LICENSE_DIR=join(project,'private');assert.equal(list().status,'directory');
  delete env.ZAN_LICENSE_DIR;
  assert.equal(list().status,'missing');assert.equal(apply().status,'paid');
  const fallback=windows?join(root,'Zan','licenses'):join(root,'.zan','licenses');
  assert.deepEqual(readFileSync(join(fallback,`${name}@${version}.license`)),readFileSync(file));
  const override=join(env.ZAN_PACKAGES_PATH,name);
  mkdirSync(join(override,'src'),{recursive:true});
  writeFileSync(join(override,'zan.pkg'),manifest.replace(version,'2.0.0'));
  assert.equal(list().version,'2.0.0');assert.equal(apply('replace').status,'changed');
});
