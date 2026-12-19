// Usage: node tests/agent.worker.cjs <compiled worker integration executable> [scenario ...]
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const exe = path.resolve(process.argv[2]);
const original = 'using System;\nclass App {\n    public static void Main() {\n        Console.WriteLine(1);\n    }\n}\n';
const patch = (a,b) => ['chunk_patch',{path:'src/App.zan',search:`Console.WriteLine(${a});`,replace:`Console.WriteLine(${b});`}];
async function run(scenario) {
  if (scenario==='recovery') return require('./worker/recovery.cjs')(exe);
  if (scenario==='probetools') return require('./worker/probe-tools.cjs')(exe);
  if (scenario==='solutionpoints') return require('./worker/solutionpoints.cjs')(exe);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'zan-worker-'));
  for (const name of ['src','bin','profile','local','roaming']) fs.mkdirSync(path.join(cwd,name));
  const write = (file,value) => fs.writeFileSync(path.join(cwd,file),value);
  write('.worker-fixture',scenario);
  if (scenario==='quality') {
    for (const name of ['.agents/skills/game-dev','.agents/skills/data-modeling','fixture-sdk/ai/skills/product-quality']) fs.mkdirSync(path.join(cwd,name),{recursive:true});
    fs.mkdirSync(path.join(cwd,'fixture-sdk/src'));
    write('fixture-sdk/zan.proj','type = gui\nname = hidden-01');
    write('fixture-sdk/src/main.zan','using Zan.Game.Foundation;');
    write('AGENTS.md','local-rule-73');
    write('.agents/skills/game-dev/SKILL.md','local-skill-37');
    write('.agents/skills/data-modeling/SKILL.md','oversized-55'+'a'.repeat(131072));
    write('fixture-sdk/ai/skills/product-quality/SKILL.md','published-skill-81');
  }
  if (scenario==='success') write('noise.cjs',`process.stdout.write('HEAD中文\\n'+'x'.repeat(2097152)+'\\nTAIL中文\\n');process.exitCode=7;`);
  if (scenario==='process') {
    fs.mkdirSync(path.join(cwd,'space 目录'));
    write('process.cjs',String.raw`
      const fs=require('node:fs');
      const {spawn}=require('node:child_process');
      const mode=process.argv[2];
      if (mode==='stream') {
        const data=Buffer.from('中'.repeat(100000));
        process.stdout.write(data.subarray(0,1));
        setTimeout(()=>process.stdout.write(data.subarray(1)),90);
      } else if (mode==='merged') {
        process.stdout.write('stdout-tail');process.stderr.write('stderr-tail');process.exitCode=7;
      } else if (mode==='flood') {
        const data=Buffer.alloc(131072,120);
        const pump=()=>{if(!process.stdout.write(data)) process.stdout.once('drain',pump);else setImmediate(pump)};
        pump();setTimeout(()=>process.exit(9),9000);
      } else if(process.argv[3]==='leaf') {
        if(mode==='cancel' && fs.readFileSync('src/App.zan','utf8')!=='// staged-only') process.exit(8);
        fs.writeFileSync(mode+'.child',String(process.pid));
        setTimeout(()=>fs.writeFileSync(mode+'.leaked','1'),6500);
      } else {
        fs.writeFileSync(mode+'.parent',String(process.pid));
        const leaf=spawn(process.execPath,[__filename,mode,'leaf'],{stdio:'ignore',windowsHide:true});
        if(mode==='orphan') {
          leaf.unref();
          const tick=setInterval(()=>{if(fs.existsSync(mode+'.child')) clearInterval(tick)},10);
        }
      }
    `);
  }
  const workers=new Set();
  const collision=scenario==='mergeconflict';
  const parallel=collision || scenario==='parallel';
  write('src/App.zan',original);
  write('src/original.txt','\uFEFFabc');
  write('zan.proj','name = Demo\ntype = console\nentry = src/App.zan\n');
  const user='class User { public int Id = 1; }';
  const api='class UserApi { public static int Value(User user) { return user.Id; } }';
  const updatedApi=`using Zan.Json;
class UserApi {
    public static string Response(User user) {
        JsonValue data = JsonValue.NewObject();
        data.PutInt("id", user.Id);
        data.PutInt("points", user.Points);
        return data.ToJson();
    }
}`;
  const sql='-- migration for users';
  const view='module.exports = user => String(user.id);';
  const display='module.exports = user => String(user.points ?? 0);';
  const unrelated='using System; class UserTests { public static void Main() { if (2+2!=4) Environment.Exit(1); } }';
  const behavior=`// zan-test-input: src/users.sql
// zan-test-source: src/User.zan
// zan-test-source: src/UserApi.zan
using System;
using System.IO;
using Zan.Data;
using Zan.Data.Sqlite;
class UserTests {
    public static void Main() {
        SqliteConnection db = SqliteConnection.Open(":memory:");
        db.Execute("CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users(id) VALUES(1);");
        db.Execute(File.ReadAllText("src/users.sql"));
        User user = new User();
        if (user.Points != 0 || db.ExecuteScalar("SELECT points FROM users WHERE id=1") != "0") Environment.Exit(1);
        user.Points = 37;
        DbParams change = new DbParams();
        change.AddInt(user.Points).AddInt(user.Id);
        db.Execute("UPDATE users SET points=? WHERE id=?",change);
        db.Execute("INSERT INTO users(id) VALUES(2);");
        user.Points = 91;
        user.Id = 3;
        db.Execute("INSERT INTO users(id, points) VALUES(?, ?)",new DbParams().AddInt(user.Id).AddInt(user.Points));
        if (db.ExecuteScalar("SELECT points FROM users WHERE id=3") != "91") Environment.Exit(5);
        if (db.ExecuteScalar("SELECT points FROM users WHERE id=2") != "0") Environment.Exit(2);
        SqliteDataReader row = db.ExecuteReader("SELECT id, points FROM users WHERE id=1");
        if (!row.Read()) Environment.Exit(3);
        user.Id = row.GetInt32(0);
        user.Points = row.GetInt32(1);
        row.Close();
        db.Close();
        if (user.Points != 37) Environment.Exit(4);
        Console.WriteLine(UserApi.Response(user));
    }
}`;
  let apiResponse;
  if (scenario==='points') {
    for (const dir of ['web','tests','child']) fs.mkdirSync(path.join(cwd,dir));
    write('src/User.zan',user);write('src/UserApi.zan',api);write('src/users.sql',sql);write('web/users.js',view);
    write('tests/UserTests.zan','// existing User test\n'+unrelated);
    write('web/readonly.js','// User migration reference');
    write('child/zan.proj','name = child');write('child/Hidden.zan','class User { }');
  }
  const linked = ['batch','testfix','combined'].includes(scenario);
  const gate = ['gatefix','gatefail'].includes(scenario);
  let manual=0, manualTools, turn=0, audits=0, graphQueries=0, historyTurns=0, error;
  const server = http.createServer(async (req,res)=>{
    try {
      const body=[];
      for await (const chunk of req) body.push(chunk);
      const request=JSON.parse(Buffer.concat(body).toString());
      const text=JSON.stringify(request.messages);
      let reply='done';
      if (scenario==='quality'||!request.tools)assert.doesNotMatch(text,/仅对本次实际断言的需求|每个短名在当前文件与任务内唯一|必须执行读取并断言行为/);
      if (scenario==='combined' && (!request.tools || !turn)) {
        if(request.tools){assert.match(text,/zan-accept: T-101 后接一个空格/);assert.match(text,/zan-check: T-101 短名 单行需求原文/);}
        assert.match(text,/price-rule-51/);
        assert.match(text,/bin\/price.exe 返回 2/);
      }
      if(scenario==='quality') assert.doesNotMatch(text,/必改文件核对|必改进度|范围外文本候选|只允许且必须改动 · 按路径分类/);
      if(scenario!=='quality')assert.doesNotMatch(text,/\[SDK zan-modeling\]|manual-guide-81/);
      if (scenario==='points') {
        assert.match(text,/DbParams 参数顺序、写入列和读回列/);
        if (!request.tools) {
          assert.equal(turn,7,'no review until all five files and the linked run pass');
          assert.match(text,/【必改文件核对】/);
          assert.match(text,/字段线索 Points.*输出键、成员访问.*SQL 列.*界面成员/);
          assert.match(text,/src\/UserApi.zan · 已改，直接链接于 tests\/UserTests.zan/);
          assert.match(text,/tests\/UserTests.zan · 已改，运行通过/);
          assert.match(text,/src\/users.sql · 已改，运行时读取于 tests\/UserTests.zan/);
          assert.match(text,/web\/users.js · 已改，未确认直接测试关联/);
          assert.doesNotMatch(text,/范围外文本候选|readonly.js|child\/Hidden/);
          audits++; reply='{"verdict":"APPROVE","issues":[]}';
        } else {
          turn++;
          if (turn===1) {
            assert.match(text,/只允许且必须改动 · 按路径分类/);
            assert.match(text,/zan-test-input: src\/users.sql/);
            for(const entry of ['[实现] src/User.zan','[接口] src/UserApi.zan','[存储] src/users.sql','[界面] web/users.js','[测试] tests/UserTests.zan']) assert.ok(text.includes(entry),entry);
            assert.ok(request.tools.find(t=>t.function.name==='search_code').function.parameters.properties.related);
            assert.ok(request.tools.find(t=>t.function.name==='search_code').function.parameters.properties.field);
            reply=[['search_code',{query:'Points',related:'User, users',impact:true,field:true}]];
          } else if (turn===2) {
            for(const file of ['src/User.zan','src/UserApi.zan','src/users.sql','web/users.js','tests/UserTests.zan']) assert.ok(text.includes(file+':1'),file+' candidate');
            assert.doesNotMatch(text,/child\/Hidden/);
            reply=[['batch_patch',{patches:[
              {path:'src/User.zan',search:user,replace:'class User { public int Id = 1; public int Points = 0; }'},
              {path:'src/UserApi.zan',search:api,replace:updatedApi},
              {path:'src/users.sql',search:sql,replace:sql+'\nALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 0;'},
              {path:'tests/UserTests.zan',search:'// existing User test\n'+unrelated,replace:unrelated}
            ]}]];
          } else if (turn===3) {
            assert.match(text,/BATCH_PATCH SUCCESS/);
            assert.match(text,/字段线索 Points.*UserTests.zan · 未识别到字段/);
            assert.match(text,/有效改动 4\/5，待改 web\/users.js/);
            assert.match(text,/范围外文本候选，仅供参考.*未载入 1 · web\/readonly.js/);
          }
          else if (turn===4) {
            assert.match(text,/没有实际改动.*web\/users.js/);
            reply=[['chunk_patch',{path:'web/users.js',search:view,replace:display}],['zan_test',{}]];
          } else if (turn===5) {
            assert.match(text,/passed.*1/);
            assert.match(text,/有效改动 5\/5/);
            assert.match(text,/未确认直接测试关联\] src\/User.zan、src\/UserApi.zan、src\/users.sql、web\/users.js/);
          }
          else if (turn===6) {
            assert.match(text,/尚未通过验收.*zan-test-source/);
            assert.equal(fs.readFileSync(path.join(cwd,'src/User.zan'),'utf8'),user);
            reply=[['chunk_patch',{path:'tests/UserTests.zan',search:unrelated,replace:behavior}],['zan_test',{}]];
          } else {
            assert.match(text,/未确认直接测试关联\] web\/users.js/);
            assert.equal(turn,7,'unexpected points retry: '+request.messages.at(-1).content.slice(-900));
            const feedback=request.messages.at(-1).content.split('Tool [zan_test]:\n').at(-1).split('\n')[0];
            const suite=JSON.parse(feedback);
            assert.ok(suite.ok,feedback);
            assert.equal(suite.details[0].linkedSources,'src/User.zan,src/UserApi.zan');
            assert.equal(suite.details[0].readInputs,'src/users.sql');
            apiResponse=JSON.parse(suite.details[0].output.trim().split('\n').at(-1));
            assert.deepEqual(apiResponse,{id:1,points:37});
          }
        }
      } else if (scenario==='quality' && /manual-guide-81|after-guide-81/.test(text)) {
        assert.doesNotMatch(request.messages[0].content,/\[SDK zan-modeling\]/);
        if (++manual===1) {
          assert.equal(text.match(/\[SDK zan-modeling\]/g)?.length,1);
          assert.equal(request.tools.find(t=>t.function.name==='search_code').function.parameters.properties.field.type,'boolean');
          manualTools=request.tools.map(t=>t.function.name);
        } else {
          assert.match(text,/after-guide-81/);
          assert.doesNotMatch(text,/\[SDK zan-modeling\]/);
          assert.deepEqual(request.tools.map(t=>t.function.name),manualTools);
        }
      } else if (scenario==='quality') {
        turn++;
        assert.match(request.messages[0].content,/结算与重开/);
        assert.match(request.messages[0].content,/文件名与主类型同名/);
        assert.match(request.messages[0].content,/HTTP 动词和 URL.*表名和列名/);
        assert.doesNotMatch(request.messages[0].content,/local-rule-73|local-skill-37/);
        assert.doesNotMatch(text,/oversized-55/);
        const names=request.tools.map(t=>t.function.name);
        for (const name of ['zan_ui_test','zan_web_test']) assert.ok(names.includes(name));
        if (turn===1) {
          assert.match(text,/local-rule-73/);
          assert.match(text,/local-skill-37/);
          for (const skill of ['product-quality','quality-assurance','interaction-design','performance-engineering','server-dev-standards']) assert.ok(text.includes('[SDK '+skill+']'),skill);
          reply=[patch(1,2)];
        } else {
          assert.doesNotMatch(text,/local-rule-73|local-skill-37/);
          if (turn===2) reply=[['zan_build',{mode:'debug'}]];
          if (turn===3) assert.match(text,/zan_build.*exitCode/);
          if (turn===4) assert.match(text,/行为验收门禁提醒/);
        }
      } else if (parallel) {
        if (!request.tools && text.includes('plan-two-workers') && !text.includes('独立代码审计')) {
          assert.match(text,/writeFiles/);
          if(process.platform==='win32' && text.includes('with-dependency'))
            fs.chmodSync(path.join(cwd,'TASKS.md'),text.includes('readonly-md')?0o444:0o666);
          reply=JSON.stringify([{id:1,title:'parallel-A',writeFiles:'src/App.zan',probe:'unexpected'}, {id:2,title:'parallel-B',deps:text.includes('with-dependency')?'1':'',writeFiles:'src/Other.zan'}]);
        } else if (!request.tools) {
          audits++;
          const begin=Date.now();
          while(audits<2 && Date.now()-begin<15000) await new Promise(r=>setTimeout(r,30));
          assert.equal(audits,2,'both revisions independently passed before merge');
          reply='{"verdict":"APPROVE","issues":[]}';
        } else {
          turn++;
          const who=text.match(/parallel-([AB])/)[1];
          if (!workers.has(who)) {
            workers.add(who);
            const begin=Date.now();
            while(workers.size<2 && Date.now()-begin<8000) await new Promise(r=>setTimeout(r,30));
            assert.equal(workers.size,2,'both worker requests in flight together');
            reply=who==='A'?[collision?['chunk_patch',{path:'src/App.zan',search:'class App {',replace:'class Other {}\nclass App {'}]:patch(1,2)]:[['chunk_patch',{path:'src/Other.zan',replace:'class Other { public static int Value() { return 7; } }'}]];
          }
        }
      } else if (scenario==='success' && text.includes('history-probe')) {
        assert.doesNotMatch(text,/old-guess|private-/);
        assert.equal(text.match(/history-probe/g)?.length,1);
        if (++historyTurns===1) {
          assert.match(text,/old-quote 中文/);
          reply=[['list_files',{dir:'src'}]];
        } else {
          assert.doesNotMatch(text,/old-quote/);
          assert.match(text,/工具反馈/);
          reply='history-tested';
        }
      } else if (!request.tools) {
        audits++;
        assert.match(text,/独立代码审计/);
        assert.match(text,/仅构建或零用例/);
        assert.doesNotMatch(text,/修改前影响快照|worker-fixture|tests\/Check.zan/);
        assert.match(text,scenario==='newtest'||linked?/Price.zan/:/Console.WriteLine\(2\)|Console.WriteLine\(3\)/);
        assert.match(text,['newtest','suite'].includes(scenario)||linked?/zan_test/:/zan_build/);
        if (scenario==='cancel') {
          write('.cancel','1');
          await new Promise(resolve=>setTimeout(resolve,350));
        }
        assert.equal(fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8'),original,'disk restored during review');
        if (scenario==='stale') write('TASKS.md','- [ ] T-101: replacement requirement\n');
        if (scenario==='external') write('src/App.zan','user edit');
        reply = scenario==='invalid' ? 'not a verdict' : scenario==='rework' && audits===1 ?
          '{"verdict":"REJECT","issues":["use three"]}' : '{"verdict":"APPROVE","issues":[]}';
      } else if (scenario==='graph' && graphQueries===0) {
        assert.match(text,/worker-fixture/);
        assert.ok(request.tools.some(t=>t.function.name==='zan_graph'));
        graphQueries++;
        assert.ok(request.tools.find(t=>t.function.name==='zan_graph').function.parameters.properties.kind.enum.includes('impact'));
        reply=[['zan_graph',{kind:'impact',symbol:'App.Main()'}]];
      } else {
        turn++;
        if (scenario==='graph' && turn===1) {
          assert.match(text,/App.zan:3:24/);
          assert.match(text,/直接关联 1 处，新增上游方法 1 个.*测试目录 1 个文件/);
          assert.match(text,/略过自身引用 1 处/);
          assert.match(text,/上游调用 Use.Run\(\).*tests\/Check.zan:7:20/);
          assert.doesNotMatch(text,/Check.zan:8:20/);
        }
        if (scenario==='graph' && turn===3) assert.match(text,/已改 1，已载入未改 0，未载入 2.*src\/Use.zan.*tests\/Check.zan/);
        else assert.doesNotMatch(text,/修改前影响快照/);
        if (turn>1 || scenario!=='graph') assert.doesNotMatch(text,/worker-fixture/);
        const names=request.tools.map(t=>t.function.name);
        for (const name of ['zan_diff','zan_api','zan_build','zan_test','search_code','mem_read','chunk_patch']) assert.ok(names.includes(name),name);
        for (const name of ['zan_project_create','zan_publish','zan_project_config']) assert.ok(!names.includes(name),name);
        if (turn===1 && linked && scenario!=='combined') {
          fs.mkdirSync(path.join(cwd,'tests/unit'),{recursive:true});
          write('tests/unit/PriceTests.zan','// zan-test-source: src/Price.zan\nusing System; class PriceTests { public static void Main() { if (Price.Calc() != 2) Environment.Exit(7); } }');
          const patchSchema=request.tools.find(t=>t.function.name==='batch_patch').function.parameters.properties.patches.items;
          assert.ok(patchSchema.required.includes('path') && patchSchema.required.includes('replace'));
        }
        if (turn===1 && scenario==='suite') {
          fs.mkdirSync(path.join(cwd,'tests'),{recursive:true});
          write('tests/Pass.zan','using System; class Pass { public static void Main() { Console.WriteLine(42); } }');
        }
        if (turn===1 && scenario==='failedtest') {
          fs.mkdirSync(path.join(cwd,'tests'),{recursive:true});
          write('tests/Fail.zan','using System; class Fail { public static void Main() { Environment.Exit(3); } }');
        }
        if (turn===1) reply=[['search_code',{query:'WriteLine',dir:'src'}],['mem_read',{path:'src/App.zan',fromLine:3,maxLines:3}]];
        if (turn===2) {
          assert.match(text,/Console.WriteLine\(1\)/);
          if (scenario==='newtest') {
            assert.match(text,/tests\/\*/);
            reply=[['chunk_patch',{path:'tests/Price.zan',replace:'using System; class Price { public static void Main() { if (2 + 2 != 4) Environment.Exit(1); } }'}],['zan_diff',{}]];
          } else if (scenario==='combined') {
            assert.match(text,/src\/\*,tests\/\*/);
            reply=[['batch_patch',{patches:[{path:'src/App.zan',search:'WriteLine(1)',replace:'WriteLine(Price.Calc())'},
              {path:'src/Price.zan',replace:'class Price { public static int Calc() { return 2; } }'},
              {path:'tests/unit/PriceTests.zan',replace:'// zan-test-source: src/Price.zan\nusing System; class PriceTests { public static void Main() { if (Price.Calc()!=2) Environment.Exit(7); } }'}]}],['zan_diff',{}]];
          } else if (linked) {
            reply=[['batch_patch',{patches:[{path:'src/App.zan',search:'WriteLine(1)',replace:'WriteLine(Price.Calc())'},
              {path:'src/Price.zan',replace:`class Price { public static int Calc() { return ${scenario==='batch'?2:1}; } }`}]}],['zan_diff',{}]];
          } else if (scenario==='reviewfix') {
            reply=[['chunk_patch',{path:'src/App.zan',search:'Console.WriteLine(1);',replace:'Console.WriteLine(2); Console.WriteLine("[probe] temporary");'}],['zan_diff',{}]];
          } else if (gate) reply=[['chunk_patch',{path:'src/App.zan',search:'Console.WriteLine(1);',replace:'Console.WriteLine(2); Environment.Exit(3);'}],['zan_diff',{}]];
          else if (scenario==='partial') reply=[patch(99,3),patch(1,2)];
          else if (scenario!=='noop') reply=[patch(scenario==='badpatch'?99:1,2),['zan_diff',{}]];
        }
        if (turn===3 && scenario==='newtest') reply=[['zan_test',{}]];
        else if (turn===3 && linked) {
          assert.match(text,/BATCH_PATCH SUCCESS/);
          assert.match(text,/WriteLine\(Price\.Calc\(\)\)/);
        } else if (turn===4 && scenario==='testfix') {
          assert.match(text,/ExitCode: 7/);
          reply=[['chunk_patch',{path:'src/Price.zan',search:'return 1;',replace:'return 2;'}]];
        } else if (turn===3 && !['badpatch','noop','partial'].includes(scenario)) {
          assert.match(text,/Console.WriteLine\(2\)/);
          reply = scenario==='failed' ? [['zan_build',{entry:'src/missing.zan',mode:'debug'}]] : [['zan_build',{mode:'debug'}]];
        }
        if (gate && turn===5) {
          assert.match(text,/ExitCode: 3/);
          assert.equal(fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8'),original);
          reply=[['zan_diff',{}]];
        }
        if (gate && turn===6) {
          assert.match(text,/Environment.Exit\(3\)/);
          reply=[['chunk_patch',{path:'src/App.zan',search:'Console.WriteLine(2); Environment.Exit(3);',replace:scenario==='gatefix'?'Console.WriteLine(3);':'Environment.Exit(4);'}]];
        }
        if (scenario==='reviewfix' && turn===5) {
          assert.match(text,/DBG009_PROBE/);
          assert.match(text,/src\/App.zan:4/);
          assert.equal(fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8'),original);
          reply=[['chunk_patch',{path:'src/App.zan',search:'Console.WriteLine(2); Console.WriteLine("[probe] temporary");',replace:'Console.WriteLine(2);'}],['zan_diff',{}]];
        }
        if (scenario==='rework' && turn===5) {
          assert.match(text,/use three/);
          assert.match(text,/acceptance-marker-83/);
          assert.match(text,/有效改动 1\/1/);
          reply=[patch(2,3),['zan_diff',{}]];
        }
      }
      const delta=typeof reply==='string'?{content:reply}:{tool_calls:reply.map(([name,args],index)=>({index,id:`call${index}`,type:'function',function:{name,arguments:JSON.stringify(args)}}))};
      const event={choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'});
      res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
    } catch (e) {
      // Retain the first tool failure even if the driver retries the local model request.
      error ??= e;res.writeHead(400);res.end('unexpected request');
    }
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  let output='';
  try {
    const temp=path.join(cwd,'isolated temp');
    fs.mkdirSync(temp);
    const proc=spawn(exe,[],{cwd,windowsHide:true,timeout:120000,env:{...process.env,TMP:temp,TEMP:temp,TMPDIR:temp,LLM_API_KEY:'local-fixture',LLM_MODEL:'fixture',LLM_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,HOME:path.join(cwd,'profile'),USERPROFILE:path.join(cwd,'profile'),LOCALAPPDATA:path.join(cwd,'local'),APPDATA:path.join(cwd,'roaming')}});
    for (const stream of [proc.stdout,proc.stderr]) stream.on('data',chunk=>{output+=chunk;});
    const [status]=await once(proc,'close');
    if (scenario==='success') {
      console.log(output.match(/noise bytes retained=.*/)?.[0]);
      if (process.platform==='win32') {
        assert.match(output,/system sample=.*"cpu":\d+.*"memory":\d+/);
        console.log(output.match(/system sample=.*/)[0]);
      }
    }
    if (error) throw error;
    assert.equal(status,0,output.slice(-3500));
    assert.deepEqual(fs.readdirSync(temp).filter(n=>n.startsWith('zan-agent-')),[]);
    assert.ok(!fs.existsSync(path.join(cwd,'_scratch')));
    if (scenario==='publish') {
      assert.match(output,/worker retained previous binary/);
      assert.match(output,/worker published after recovery/);
      const folders=fs.readdirSync(path.join(cwd,'publish'));
      assert.equal(folders.length,1);
      const folder=path.join(cwd,'publish',folders[0]);
      assert.deepEqual(fs.readdirSync(folder).filter(n=>n.startsWith('.zan-')),[]);
      const bin=path.join(folder,process.platform==='win32'?'Demo.exe':'Demo');
      assert.equal(require('node:child_process').execFileSync(bin,[],{cwd,encoding:'utf8',windowsHide:true,timeout:5000}).trim(),'1');
      console.log('PASS publish (worker failure preserves previous output, recovery produces executable returning 1)');
      return;
    }
    if (scenario==='fields') { assert.match(output,/bounded field locations/);assert.equal(turn+audits,0);console.log('PASS fields (roles, spelling, locations, bounded results, context isolation)');return; }
    if (scenario==='resources') {
      assert.equal(turn+audits,0);
      assert.match(output,/early return blocks resource verification/);
      assert.match(output,/resource recheck confirms only after recovery/);
      console.log('PASS resources (SQL and JSON reads, nested assertions, input-only changes, missing and skipped reads, restart, confirmation)');
      return;
    }
    if (scenario==='recheck') {
      assert.match(output,/preview selects only obsolete marker without executing tests/);
      assert.match(output,/rebuild priority after restart/);
      assert.match(output,/priority failure first and independent failure still counted without mutating ledger order/);
      assert.match(output,/missed fee blocks a green exit/);assert.match(output,/early return cannot certify the second requirement/);assert.match(output,/repeated direct and multiline checks/);assert.match(output,/stale claim blocks otherwise passing test/);assert.match(output,/targeted evidence survives restart/);assert.match(output,/rewritten marker and comments cannot pass/);assert.match(output,/log change cannot certify an old assertion/);assert.match(output,/confirmed assertion digest survives restart/);assert.match(output,/restored baseline protects revised requirement/);assert.match(output,/reconfirmed parent invalidates downstream result/);assert.match(output,/other assertion cannot certify revised fee/);assert.match(output,/confirmed bound checks survive restart without test text/);assert.equal(turn+audits,0);console.log('PASS recheck (runtime reachability, early returns, output clipping, named assertions, per-requirement references, removed and rewritten markers, assertion conditions, accepted baseline, stale and duplicate claims, source links, exact entry, failure, cancellation, mid-run edit, stale result, drafts, retention, restart, multiple entries and dependency revision)'); return; }
    if (scenario==='sync') {
      assert.equal(turn+audits,0);
      assert.match(output,/input impact survives restart and exact paths exclude prefix matches/);
      assert.match(output,/limited evidence cannot offer executable targets/);
      assert.match(output,/bounded preview explicitly reports incomplete analysis/);
      assert.match(output,/empty markdown never clears WAL/);
      console.log('PASS sync (preview, tracked inputs, downstream propagation, limits, restart, malformed input, scope protection)');
      return;
    }
    if (scenario==='points') {
      assert.equal(audits,1);
      const read=file=>fs.readFileSync(path.join(cwd,file),'utf8');
      assert.equal(read('web/readonly.js'),'// User migration reference');
      assert.equal(read('tests/UserTests.zan'),behavior);
      assert.equal(read('web/users.js'),display);
      const render=require(path.join(cwd,'web/users.js'));
      assert.equal(render({id:1}),'0');
      assert.equal(render({id:2,points:0}),'0');
      assert.equal(render(apiResponse),'37');
      console.log('PASS points (5 layers, missing view blocked, unrelated green test blocked, linked Zan test, SQLite migration and JS render)');
      return;
    }
    if (scenario==='quality') {
      assert.equal(manual,2);
      assert.equal(turn,4);
      assert.equal(fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8'),original);
      console.log('PASS quality (one-shot SDK skill, combined skills, context isolation, build-only evidence)');
      return;
    }
    if (scenario==='process') {
      assert.equal(turn+audits,0);
      for (const mode of ['silent','cancel','orphan']) {
        for (const role of ['parent','child']) {
          const pid=Number(fs.readFileSync(path.join(cwd,mode+'.'+role),'utf8'));
          assert.ok(Number.isInteger(pid) && pid>0);
          assert.throws(()=>process.kill(pid,0), {code:'ESRCH'}, `${mode} ${role} still alive`);
        }
        assert.ok(!fs.existsSync(path.join(cwd,mode+'.leaked')));
      }
      console.log(output.split(/\r?\n/).filter(line=>line.includes('ms=')||line.includes('command stats=')));
      console.log('PASS process (managed command lifetime, VFS rollback and UTF-8)');
      return;
    }
    if (parallel) assert.match(output,/WORKER_RECHECK/);
    if (collision) {
      const app=fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8');
      assert.notEqual(app.includes('class Other'),fs.existsSync(path.join(cwd,'src/Other.zan')));
      assert.match(output,/合并验证失败/);
      if(process.platform==='win32') assert.match(output,/read-only markdown rolls back WAL byte for byte/);
      assert.deepEqual(fs.readdirSync(path.join(cwd,'.zan')).filter(f=>f.startsWith('tasks.wal.')),[]);
      console.log('PASS mergeconflict (overlap rejected, plan preview, stale progress, WAL rollback, identity, replay and reload)');
      return;
    }
    if (parallel) assert.match(fs.readFileSync(path.join(cwd,'src/Other.zan'),'utf8'),/return 7/);
    const value=['reviewfix','parallel','success','graph','suite'].includes(scenario)?2:linked?'Price.Calc()':['gatefix','rework'].includes(scenario)?3:1;
    assert.equal(fs.readFileSync(path.join(cwd,'src/App.zan'),'utf8'),scenario==='external'?'user edit':original.replace('Line(1)',`Line(${value})`));
    if (scenario==='stale') {assert.match(output,/旧草稿未写入/);assert.match(fs.readFileSync(path.join(cwd,'TASKS.md'),'utf8'),/replacement requirement/);}
    if (scenario==='newtest') assert.match(fs.readFileSync(path.join(cwd,'tests/Price.zan'),'utf8'),/Environment.Exit/);
    if (scenario==='combined') assert.match(fs.readFileSync(path.join(cwd,'tests/unit/PriceTests.zan'),'utf8'),/Price.Calc/);
    if (linked) assert.match(fs.readFileSync(path.join(cwd,'src/Price.zan'),'utf8'),/return 2;/);
    assert.equal(audits,parallel||scenario==='rework'?2:['noop','badpatch','failed','failedtest','partial','gatefail','incomplete'].includes(scenario)?0:1);
    const log=fs.readFileSync(path.join(cwd,'.zan/local-agent/usage.jsonl'),'utf8');
    assert.doesNotMatch(log,/Console\.WriteLine|local-fixture|worker-fixture|price-rule-51|VERDICT|src\/App|WriteLine|use three/);
    const events=log.trim().split('\n').map(line=>JSON.parse(line));
    assert.ok(Math.abs(Date.now()-events.at(-1).at)<60000,'activity timestamps must use UTC');
    if (gate) assert.deepEqual(events.filter(e=>e.name==='gate_probe').map(e=>e.ok),[false,scenario==='gatefix']);
    if (scenario==='testfix') assert.deepEqual(events.filter(e=>e.task===101 && e.kind==='tool' && e.name==='zan_test').map(e=>e.ok),[false,true]);
    const isolation=events.filter(e=>e.name==='check-isolation'||e.name==='late-call');
    assert.deepEqual(isolation.map(e=>e.name),scenario==='success'?['check-isolation']:[]);
    assert.ok(events.every(e=>!('parts' in e) && !('messages' in e) && !('run' in e)));
    const models=events.filter(e=>e.kind==='model'&&!isolation.includes(e));
    assert.equal(models.length,turn+audits+graphQueries);
    assert.equal(models.filter(e=>e.role==='auditor').length,audits);
    assert.ok(models.every(e=>e.task>0 && e.estimated && (!e.ok || e.tokens>0)));
    assert.equal(events.filter(e=>e.kind==='commit').length,parallel?2:value!==1||scenario==='newtest'?1:0);
    if (scenario==='graph') assert.ok(events.some(e=>e.name==='zan_graph'));
    if (scenario==='badpatch') assert.ok(events.some(e=>e.name==='chunk_patch'&&!e.ok));
    console.log(`PASS ${scenario} (${turn} turns, ${audits} audits)`);
  } catch (e) {console.error(output.slice(-4200),{scenario,turn,audits});throw e;}
  finally {server.close();fs.rmSync(cwd,{recursive:true,force:true,maxRetries:4});}
}
(async()=>{
  const cases=process.argv.slice(3);
  const defaults=['publish','sync','stale','recheck','fields','resources','points','solutionpoints','quality','process','recovery','parallel','mergeconflict','combined','incomplete','batch','testfix','reviewfix','gatefix','gatefail','partial','newtest','success','noop','badpatch','failed','failedtest','invalid','external','pending','rework','graph','suite','cancel'];
  for (const name of cases.length?cases:defaults) {
    try { await run(name); }
    catch (err) {
      if (cases.length<2) throw err;
      // Finish explicitly requested cases on this build without losing any failure.
      console.error(`FAIL ${name}`,err);
      process.exitCode=1;
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
