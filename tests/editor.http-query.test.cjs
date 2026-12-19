// node --test tests/editor.http-query.test.cjs
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={};
for (const mod of ['relations','http-database','http-models','http-fields','http-references','http-review','changes'])
  require('../web/zan-'+mod+'.js');
const {ZanHttpReferences:http,ZanHttpReview:review,ZanHttpFields:fields}=window;
const server=`[Route("api/users")] class UsersController : ApiController {
  [HttpGet] public void List() {
    JsonValue data=JsonValue.NewObject();
    data.PutStr("name","PRIVATE_VALUE");
    /* 积分😀 */ data.PutInt("reward_points",37);
    this.Ok(data.ToJson());
  }
}`;
const load=`// page
  const r=await fetch('/api/users/list?token=PRIVATE_TOKEN');
  const user=await r.json();
  show(user.data.name);`;
const read=load+`\nshow(user.data.reward_points ?? 'PRIVATE_DEFAULT');`;
const caller=(source,project='frontend',path='src/page.js')=>http.extract(project,path,source);
function route(sites=caller(load),complete=true,api=server) {
  const group=http.group([...http.extract('server','src/Users.zan',api),...sites],[],[],complete);
  return group.find(r=>r.key==='GET /api/users/list');
}
const note=(r,q,partial=false)=>review.create().summary(r,partial,'server',q);
const message='未见直接读取';
test('explicit field handoff names the actual output and request without changing ordinary risks or writes',()=>{
  const r=route(),state=review.create(),before=state.summary(r,false);
  assert.equal(r.fields.risks,0);
  assert.ok(!before.includes(message));
  const text=state.summary(r,false,'server','RewardPoints');
  assert.match(text,/未见直接读取 data\.reward_points/);
  assert.ok(text.includes(`server/src/Users.zan:5:${server.split('\n')[4].indexOf('"reward_points"')+1}`));
  assert.ok(text.includes(`frontend/src/page.js:2:${load.split('\n')[1].indexOf('fetch')+1}`));
  assert.doesNotMatch(text,/PRIVATE_|token=/);
  assert.deepEqual(review.eligible(r,'server',window.ZanChanges.writable),['src/Users.zan']);
  assert.equal(state.summary(r,false),before);
  assert.equal(r.fields.risks,0);
  assert.equal(state.size(),0);
});
test('spelling search is symmetric, respects data level and never merges distinct JSON keys',()=>{
  for(const output of ['reward_points','rewardPoints','RewardPoints']) {
    const r=route(caller(load),true,server.replace('reward_points',output));
    for(const query of ['RewardPoints','rewardPoints','reward_points','data.RewardPoints']) {
      assert.ok(fields.matchName('data.'+output,query),query);
      assert.ok(note(r,query).includes(message),query);
    }
    for(const query of ['','points','reward','Other.RewardPoints','users.reward_points','/api/users/list','reward_points2'])
      assert.ok(!note(r,query).includes(message),query);
  }
  const ambiguous=route(caller(load),true,server.replace('this.Ok','data.PutInt("rewardPoints",42); this.Ok'));
  assert.ok(!note(ambiguous,'RewardPoints').includes(message));
  const wrong=route(caller(read.replace('reward_points','rewardPoints')));
  assert.equal(wrong.fields.risks,1);
  assert.ok(wrong.fields.rows.some(row=>row.candidate?.name==='data.reward_points'&&!row.write));
});
test('a reader in a sibling project or another file cannot satisfy a missing read',()=>{
  const r=route([...caller(read,'other'),...caller(read,'frontend','src/other.js'),...caller(load),
    ...caller(load,'frontend','src/also.js'),...caller(load,'frontend','src/also.js')]);
  const gaps=review.fieldGaps(r,false,'reward_points');
  assert.deepEqual(gaps.map(site=>review.location(site)),['frontend/src/page.js:2:17','frontend/src/also.js:2:17']);
  assert.equal(r.fields.risks,0);
  assert.ok(!note(route(caller(read)),'RewardPoints').includes(message));
  assert.ok(!note(route([...caller(load),...caller(read)]),'RewardPoints').includes(message));
});
test('unresolved, indirect, dynamic and truncated consumers produce no negative evidence',()=>{
  for (const js of [`fetch('/api/users/list')`,load.split('show(')[0],load+` show(user.data[key]);`,
    load+` show(user.data?.[key]);`,load+` const fields=user.data; show(fields[key]);`,
    load+` const {data:{name,...rest}}=user;`,load+` render(user.data);`,
    load+` const amount=readFrom(user);`,load+` show(\`amount=\${user.data.reward_points}\`);`,
    load+` const {[key]:amount}=user.data;`,load+` const later=()=>user.data[key];`,
    load+` show(user.data.name);`.repeat(100)]) {
    assert.ok(!note(route(caller(js)),'RewardPoints').includes(message));
  }
  assert.ok(!note(route(caller(load+` show(user.data.reward_points);`)),'RewardPoints').includes(message));
  for (const [r,partial] of [[route([]),false],[route(caller(load),false),true],
    [route([...caller(load),...http.extract('other','Api.zan',server)]),false],
    [{...route(),linksLimited:true},false],
    [route(caller(load),true,server.replace('this.Ok','if (false) return; this.Ok')),false]])
    assert.ok(!note(r,'RewardPoints',partial).includes(message));
  assert.ok(!note(route(),'RewardPoints',true).includes(message));
  assert.ok(!note(route(caller(load),false),'RewardPoints').includes(message));
});
test('top-level JSON distinguishes named reads from computed keys and whole-body handoff',()=>{
  const api=server.replace('this.Ok','this.Json'), js=load.replace('user.data.name','user.name');
  const check=source=>route(caller(source),true,api);
  const r=check(js);
  assert.equal(r.state,'matched');
  assert.equal(r.fields.risks,0);
  assert.deepEqual(review.fieldGaps(r,false,'RewardPoints').map(review.location),['frontend/src/page.js:2:17']);
  for(const q of ['points','reward','data.reward_points']) assert.deepEqual(review.fieldGaps(r,false,q),[]);
  for(const tail of ['show(user.reward_points);','show(user[key]);','render(user);','const {name,...rest}=user;'])
    assert.deepEqual(review.fieldGaps(check(js+tail),false,'RewardPoints'),[],tail);
});
test('all calls in a file contribute, independent of order, with uncertainty confined to that file',()=>{
  const block=js=>`{\n${js}\n}\n`, dynamic=load+`show(user.data[key]);`;
  for(const other of [read,dynamic]) for(const pair of [[load,other],[other,load]]) {
    const r=route([...caller(pair.map(block).join('')),...caller(load,'mobile')]);
    assert.equal(r.clients.length,3);
    assert.deepEqual(review.fieldGaps(r,false,'RewardPoints').map(review.location),['mobile/src/page.js:2:17']);
  }
  const alias=load.replace('show(user.data.name);','const info=user.data; show(info.name);');
  assert.deepEqual(review.fieldGaps(route(caller(block(alias)+block(load))),false,'RewardPoints').map(review.location),
    ['frontend/src/page.js:3:17']);
});
test('Zan and Axios consumers are checked independently, and dynamic keys suppress a suggestion',()=>{
  const zan=`class App { async void Read(HttpClient http) {
    string raw=await http.GetAsync("/api/users/list");
    JsonValue user=JsonValue.Parse(raw);
    JsonValue detail=user.Get("data");
    string name=detail.Str("name","");
  } }`;
  const client=source=>caller(source,'apps/client','src/Users.zan');
  const axios=`const res=await axios.get('/api/users/list');show(res.data.data.name);`;
  const r=route([...client(zan),...caller(axios)]);
  assert.deepEqual(review.fieldGaps(r,false,'RewardPoints').map(review.fileKey),
    ['apps/client\nsrc/Users.zan','frontend\nsrc/page.js']);
  assert.ok(!note(route(client(zan.replace('"name"','key'))),'RewardPoints').includes(message));
  assert.ok(!note(route(caller(axios+'show(res.data.data[key]);')),'RewardPoints').includes(message));
});
