'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,createHash,sign}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync,existsSync}=require('node:fs');

test('signed downloads, scoped approvals, lock protection and dependency conflicts with offline Git',async t=>{
  const sdk=resolve(process.env.ZAN_HOME||join(__dirname,'../../zan-lang'));
  const {payload,verifyRelease}=await import(pathToFileURL(join(sdk,'zan-site/assets/release.js')));
  const bin=process.platform==='win32'?'.exe':'';
  mkdirSync(join(sdk,'_scratch'),{recursive:true});
  const root=mkdtempSync(join(sdk,'_scratch','package review '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const probe=process.env.ZAN_REVIEW_PROBE||join(root,'probe'+bin);
  const env={...process.env,ZAN_HOME:sdk,ZAN_AGENT_EXTERNAL_SDK:'1',ZAN_PM_PATH:join(sdk,'build','zan-pm'+bin),
    GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_COUNT:'0',GIT_CONFIG_GLOBAL:join(root,'global'),
    ZAN_PM_STORE:join(root,'cache'),ZAN_LICENSE_DIR:join(root,'licenses'),ZAN_PACKAGES_PATH:join(root,'sdk'),
    LOCALAPPDATA:root,HOME:root,TEMP:root,TMP:root,TMPDIR:root};
  mkdirSync(env.ZAN_PACKAGES_PATH);
  const run=(cmd,args,cwd=root)=>{
    const res=spawnSync(cmd,args,{cwd,env,encoding:'utf8',timeout:240000,windowsHide:true});
    assert.ifError(res.error);
    assert.equal(res.status,0,res.stdout+res.stderr);
    return res.stdout.trim();
  };
  if(!process.env.ZAN_REVIEW_PROBE) {
    const sources=readdirSync(join(__dirname,'../src'),{recursive:true})
      .filter(f=>f.endsWith('.zan') && f!=='App.zan').map(f=>join('src',f));
    run(join(sdk,'build','zanc'+bin),['tests/worker/PackageReviewProbe.zan',...sources,
      '--auto-stdlib','--pkg-dir',join(sdk,'packages'),'-o',probe],join(__dirname,'..'));
  }
  const config=[];
  async function release(name,deps=[],paid=false) {
    const repo=join(root,name),official=name.startsWith('Zan.');
    const remote=official?'joyspinch/'+name.toLowerCase().replaceAll('.','-'):'vendor/'+name.toLowerCase();
    mkdirSync(join(repo,'src'),{recursive:true});
    const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const pub=publicKey.export({type:'spki',format:'der'}).subarray(-65);
    const publisher=pub.toString('hex'),pricing=paid?'paid':'free',purchase=paid?'https://example.org/buy':'';
    const files={'src/Api.zan':`namespace ${name}; public class Api { public static int Count(){return 42;} }\n`,
      'zan.pkg':`name = "${name}"\nversion = "1.0.0"\npricing = "${pricing}"\n`+
        (paid?`license_key = "${publisher}"\n`:'')+
        (deps.length?'[dependencies]\n'+deps.map(d=>`"${d.name}" = "1.0.0"\n`).join(''):'')};
    if(!paid) files['publisher.pub']=publisher+'\n';
    const hash=createHash('sha256').update('zan-pkg-tree-v1\n');
    for(const file of Object.keys(files).sort()) {
      const body=Buffer.from(files[file]);
      writeFileSync(join(repo,file),body);
      hash.update('F '+file+'\0'+body.length+'\0').update(body).update('\n');
    }
    const git=(...args)=>run('git',['-C',repo,...args]);
    git('init','-q');git('add','--',...Object.keys(files));
    git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
    config.push(`[url "${pathToFileURL(repo).href}"]\n    insteadOf = https://github.com/${remote}.git\n`);
    writeFileSync(env.GIT_CONFIG_GLOBAL,config.join(''));
    const pkg={name,version:'1.0.0',source:`github:${remote}#main`,gitCommit:git('rev-parse','HEAD'),
      integrity:'sha256:'+hash.digest('hex'),dependencies:deps.map(d=>d.name+'@1.0.0'),
      author:'测试作者',license:'LicenseRef-Demo',description:'图表 "示例" / charts',pricing,purchase,publisher};
    if(official) return {row:{...pkg,publisherId:'official'}};
    const signed=async changes=>{
      const row={...pkg,...changes};
      row.signature=sign('sha256',payload(row),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex');
      await verifyRelease(row);
      return {...row,publisherId:createHash('sha256').update(pub).digest('hex')};
    };
    return {row:await signed({}),signed};
  }
  const {row:dep}=await release('Other.Tools');
  const {row:pkg,signed}=await release('Demo.Charts',[dep],true);
  const name=pkg.name;
  let serial=0;
  const save=(data)=>{
    const file=join(root,`data-${++serial}.json`);writeFileSync(file,JSON.stringify(data));return file;
  };
  const catalog=(p=pkg,d=dep)=>save({schema:1,packages:[p,d]});
  env.ZAN_PACKAGE_CENTER_FILE=catalog();
  const project=join(root,'app'),store=join(project,'.zan-packages');
  mkdirSync(project);
  const steps=(...steps)=>run(probe,[project,save(steps.map(step=>({name,...step})))])
    .split(/\r?\n/).map(line=>JSON.parse(line));
  const preview={action:'preview'},confirm={action:'confirm'},download={action:'download'};
  const [denied,plan,wrongRoot,changed]=steps(download,preview,{...preview,expectedRoot:'bad'},
    {...confirm,catalog:catalog(await signed({license:'MIT'}))});
  assert.match(denied.error,/预览/);
  assert.equal(plan.ok,true,JSON.stringify(plan));
  assert.deepEqual(plan.items.map(r=>r.name),[dep.name,name]);
  assert.ok(plan.items.every(r=>!r.trusted));
  assert.equal(wrongRoot.ok,false);assert.equal(changed.ok,false);
  assert.ok(!existsSync(store));
  for(const bad of [catalog({...pkg,pricing:'free'}),catalog({...pkg,gitCommit:'0'.repeat(40)}),
      catalog({...pkg,publisherId:dep.publisherId}),catalog(pkg,{...dep,license:'changed'}),
      catalog(await signed({dependencies:['Other.Tools@2.0.0']}))]) {
    assert.equal(steps({...preview,catalog:bad})[0].ok,false);
  }
  const corrupt=catalog(await signed({integrity:'sha256:'+'1'.repeat(64)}));
  assert.equal(steps({...preview,catalog:corrupt},confirm)[1].ok,false);
  assert.ok(!existsSync(store));
  const pins=plan.items.map(({name,version,source,gitCommit,integrity,dependencies})=>
    ({name,version,source:source.replace('#main','#'+gitCommit),gitCommit,integrity,dependencies}));
  const [collision]=steps({action:'collision',pins,items:plan.items});
  assert.match(collision.error,/已撤回/);
  assert.deepEqual(readdirSync(store),[name]);
  assert.equal(readFileSync(join(store,name,'keep'),'utf8'),'other writer');
  rmSync(join(store,name),{recursive:true});
  const [initial,once,restricted]=steps(preview,{...confirm,remember:[name]}, {action:'reserve'},download);
  assert.ok(initial.ok && once.ok,JSON.stringify(once));
  assert.match(restricted.error,/Other.Tools/);
  rmSync(join(project,'previous'),{recursive:true});
  const result=steps(preview,{...confirm,remember:[name,dep.name]},{action:'reserve'},
    {...download,scope:'src/*'},{...download,catalog:catalog(await signed({license:'MIT'}))},
    {...download,catalog:catalog()}, {action:'forget'},download);
  assert.equal(result[1].ok,true,JSON.stringify(result));
  assert.deepEqual(result[1].requiresLicense,[name]);
  assert.equal(result[2].scope,false);
  assert.match(result[3].error,/预览/);
  assert.equal(result[4].ok,true,JSON.stringify(result));
  assert.deepEqual(result[4].added,[name]);
  assert.match(result[6].error,/预览/);
  assert.equal(steps(download)[0].ok,false);
  assert.deepEqual(readdirSync(store).sort(),[name,dep.name]);
  assert.ok(!existsSync(join(project,'zan.lock')) && !existsSync(join(project,'zan.pkg')));
  const main=join(project,'main.zan');
  writeFileSync(main,'using Demo.Charts; class App { static int Main() { return Api.Count()-42; } }');
  const build=spawnSync(join(sdk,'build','zanc'+bin),[main,'--auto-stdlib','--pkg-dir',store,'--check-only'],
    {env,cwd:project,encoding:'utf8',timeout:45000,windowsHide:true});
  assert.ifError(build.error);
  assert.notEqual(build.status,0);
  assert.match(build.stdout+build.stderr,/Demo\.Charts requires a publisher license/);
  const [different]=steps({...preview,catalog:corrupt});
  assert.match(different.blocked,/冲突/);
  assert.equal(different.items.at(-1).localIntegrity,pkg.integrity);
  rmSync(join(project,'previous'),{recursive:true});
  const local=join(store,dep.name,'src','Api.zan');
  writeFileSync(local,'preserve local edits');
  const [existing,conflict]=steps({action:'reserve'},preview,confirm);
  assert.ok(existing.items[0].present);
  assert.match(conflict.error,/已修改/);
  assert.equal(readFileSync(local,'utf8'),'preserve local edits');
  assert.deepEqual(readdirSync(store),[dep.name]);
  const {row:official}=await release('Zan.Xml');
  const auto={...download,name:official.name};
  const [mixed,installed,repeat]=steps({...auto,catalog:catalog({...official,dependencies:[dep.name+'@1.0.0']})},
    {...auto,catalog:catalog(official)},auto);
  assert.match(mixed.error,/Other.Tools/);
  assert.ok(installed.ok,JSON.stringify(installed));
  assert.match(repeat.error,/未覆盖/);
  assert.ok(existsSync(join(store,official.name,'zan.pkg')) && !existsSync(join(project,'zan.lock')));
  writeFileSync(join(project,'zan.lock'),'keep');
  assert.match(steps(preview)[0].error,/zan.lock/);
  assert.equal(readFileSync(join(project,'zan.lock'),'utf8'),'keep');
});
