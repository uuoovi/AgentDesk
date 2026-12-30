import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const {build}=createRequire(import.meta.url)('./blueprint-facts.js');
const ids=['codex','antigravity','workbuddy'];
const spec=[
  {agent:'codex',title:'业务规则',brief:'只读计划说明',files:['engine.js','extra.js']},
  {agent:'antigravity',title:'页面交互',files:['view.js']},
  {agent:'workbuddy',title:'数据与文档',files:['store.js','README.md']}
];
const call=(agent,i=0)=>({id:'r-'+agent+'-'+i,agent,role:'并行开发',status:'running',started:1000+i*100,events:[]});
function task(){
  return {id:'t1',status:'running',roundStart:0,agents:[...ids],parallel:true,
    moduleSpecs:structuredClone(spec),modules:spec.map(s=>({...structuredClone(s),status:'running'})),runs:ids.map(call)};
}
const view=(t,extra={})=>build(t,{now:3500,...extra});
function deliver(t,i,files=t.moduleSpecs[i].files){
  Object.assign(t.runs[i],{status:'done',ended:2000+i,usage:{total:50+i}});
  Object.assign(t.modules[i],{status:'ready',files:[...files],ended:2050+i});
}
function merged(){
  const t=task();ids.forEach((_,i)=>deliver(t,i));
  for(const m of t.modules)m.status='done';
  return {...t,status:'done',mergedFiles:t.modules.flatMap(m=>m.files),finishedAt:2700};
}
test('普通 script 与 CommonJS 有一致的只读入口，输入不被修改，无跨任务残留',()=>{
  const context={};
  runInNewContext(readFileSync(new URL('./blueprint-facts.js',import.meta.url),'utf8'),context,{timeout:1000});
  const t=task(),original=structuredClone(t);
  t.runs[1].events.push({type:'progress',moduleChars:501,at:1450});
  const start=structuredClone(t);
  const a=view(t);
  assert.deepEqual(JSON.parse(JSON.stringify(context.DeskBlueprintFacts.build(t,{now:3500}))),a);
  assert.deepEqual(t,start);
  a.members[0].plannedFiles.length=0;a.events[0].label='修改输出';
  assert.deepEqual(t,start);assert.deepEqual(view(t).members[0].plannedFiles,spec[0].files);
  const b=view({...original,id:'t2'});assert.equal(b.taskId,'t2');assert.equal(b.events.length,0);
  assert.equal(view(t).events[0].taskId,'t1');assert.equal(view(t).events[0].agent,'antigravity');
});
test('计划、工具回执、传输回读与实际交付分开，只有第三位提交才点亮它',()=>{
  const t=task();
  const c=t.runs[0];c.events=[{at:1300,type:'tool',tool:'file_change',ref:'a'},{at:1350,type:'result',ref:'a',tool:'file_change'}];
  const w=t.runs[2];w.moduleFiles=['store.js'];w.events=[{at:1351,type:'moduleReceipt',detail:'回读'}];
  let a=view(t);assert.equal(a.stage,'running');assert.deepEqual(a.members.map(m=>m.id),ids);
  assert.equal(a.members[0].title,'业务规则');assert.equal(a.members[2].elapsed,2300);
  assert.ok(a.members.every(m=>m.actualFiles.length===0&&!m.submitted&&!m.merged));
  assert.match(a.members[0].action,/文件变更/);assert.match(a.members[2].action,/回读|接收/);
  assert.equal(a.members[2].runIndex,2);assert.equal(a.members[2].runId,w.id);
  assert.equal(a.result.expected,3);assert.equal(a.result.submitted,0);
  deliver(t,2,['store.js']);a=view(t);
  assert.deepEqual(a.members.map(m=>m.submitted),[false,false,true]);assert.equal(a.members[2].status,'ready');
  assert.deepEqual(a.members[2].actualFiles,['store.js']);assert.deepEqual(a.members[2].plannedFiles,['store.js','README.md']);
  assert.equal(a.stage,'running');assert.equal(a.result.submitted,1);assert.equal(a.result.merged,false);
  assert.deepEqual(a.result.files,[]);
});
test('已提交、检查通过、合并、验收四件事分别取证，可撤销人工验收',()=>{
  const t=task();ids.forEach((_,i)=>deliver(t,i));
  t.verification={type:'local',passed:true,started:2100,ended:2200,summary:'仅表示初检'};
  const ready=view(t);assert.equal(ready.stage,'ready');assert.equal(ready.result.verification.passed,true);
  assert.equal(ready.result.accepted,false);assert.equal(ready.result.merged,false);
  const done=merged();
  let a=view(done);assert.equal(a.stage,'merged');assert.equal(a.result.merged,true);
  assert.deepEqual(a.result.files,done.mergedFiles);assert.ok(a.members.every(m=>m.merged));
  assert.equal(a.result.accepted,false);
  done.flow={acceptedAt:new Date(2900).toISOString()};
  a=view(done);assert.equal(a.stage,'accepted');assert.equal(a.result.acceptedAt,2900);assert.equal(a.result.accepted,true);
  delete done.flow.acceptedAt;assert.equal(view(done).stage,'merged');
  done.status='blocked';done.verification={passed:false,started:2500,ended:2800};
  a=view(done);assert.equal(a.stage,'blocked');assert.equal(a.result.merged,true);assert.equal(a.result.verification.passed,false);
});
test('结束的普通答复没有文件提交证据；失败后出现回复也不自动认定修复',()=>{
  const t={id:'solo',status:'done',agents:['codex'],runs:[{...call('codex'),role:'答复',status:'done',ended:3000,
    events:[{at:1200,type:'toolError',tool:'command_execution',exitCode:1}]}],messages:[{kind:'answer',text:'已修复'}]};
  const a=view(t);
  assert.equal(a.stage,'ended');assert.equal(a.result.merged,false);assert.equal(a.result.accepted,false);
  assert.equal(a.members[0].status,'ended');assert.equal(a.members[0].failures.length,1);
  assert.equal(a.result.verification.passed,null);assert.equal(a.result.expected,0);
  assert.doesNotMatch(JSON.stringify(a),/已修复|已通过验收/);
});
test('待授权只使用当前任务、当前成员、未过期的实时请求，历史拒绝不当成待审批',()=>{
  const t=task(),p={agent:'workbuddy',taskId:'t1',expiresAt:6000,action:'PRIVATE_ACTION'};
  t.runs[0].events.push({at:2300,type:'permission'});
  const a=view(t,{pendingPermissions:[{...p,taskId:'t2',agent:'codex'},{...p,agent:'antigravity',expiresAt:3500},p]});
  assert.equal(a.stage,'permission');assert.deepEqual(a.members.map(m=>m.awaitingPermission),[false,false,true]);
  assert.equal(a.members[2].status,'permission');assert.doesNotMatch(JSON.stringify(a),/PRIVATE_ACTION/);
  assert.equal(view(t).stage,'running');
  t.pausing=true;assert.equal(view(t).stage,'pausing');delete t.pausing;
  t.status='paused';assert.equal(view(t).stage,'paused');
  t.status='waiting';t.waitingFor={kind:'authorization',agent:'antigravity'};
  assert.equal(view(t).stage,'permission');assert.equal(view(t).members[1].awaitingPermission,true);
});
test('有缺口、已复用、无变更与零 Token 不能混为一谈，嵌套用量与协作台现有口径一致',()=>{
  const t=task();t.runs.pop();
  t.modules[2]={...t.modules[2],reused:true,status:'ready',files:['README.md']};
  t.runs[0].usage={total:100};t.runs[0].nestedUsage={included:true,count:2,total:60};
  let a=view(t);assert.equal(a.usage.total,160);assert.equal(a.usage.missing,1);assert.equal(a.usage.known,1);
  assert.equal(a.usage.complete,false);assert.equal(a.members[2].usage.calls,0);assert.equal(a.members[2].runId,null);
  assert.equal(a.members[2].usage.total,null);assert.equal(a.members[2].reused,true);assert.equal(a.members[2].submitted,true);
  t.runs[1].usage={total:0};a=view(t);assert.equal(a.usage.complete,true);assert.equal(a.members[1].usage.total,0);
  t.runs[0].nestedUsage.included=false;a=view(t);assert.equal(a.usage.total,100);assert.equal(a.usage.complete,false);
  t.modules[2].status='reviewed';t.modules[2].files=[];
  a=view(t);assert.equal(a.members[2].submitted,false);assert.equal(a.members[2].status,'reviewed');
  t.modules[2].status='saved';t.modules[2].files=['store.js'];a=view(t);
  assert.equal(a.members[2].submitted,false);assert.deepEqual(a.members[2].actualFiles,['store.js']);
});
test('当前轮按 runs 的原始索引定位，缺失调用编号不能链接到别的记录',()=>{
  const t=task();const old=call('workbuddy',8);
  Object.assign(old,{ended:1900,status:'done',usage:{total:200},events:[{at:1850,type:'toolError',tool:'Read'}]});
  t.runs.unshift(old);t.roundStart=1;
  t.runs[1].id=old.id;delete t.runs[2].id;
  const a=view(t);assert.equal(a.roundStart,1);assert.equal(a.events.length,0);assert.equal(a.usage.total,null);
  assert.deepEqual(a.members.map(m=>m.runIndex),[1,2,3]);assert.deepEqual(a.members.map(m=>m.runId),[null,null,t.runs[3].id]);
  assert.equal(a.incomplete,true);assert.ok(a.warnings.length);
});
test('同一成员并发时按区间并集计算耗时，缺失结束的异常调用不制造时长',()=>{
  const t={id:'time',status:'done',agents:['codex','workbuddy'],runs:[
    {...call('codex',0),started:100,ended:250,status:'done'}, {...call('codex',1),started:180,ended:400,status:'done'},
    {...call('codex',2),started:430,ended:450,status:'done'}, {...call('workbuddy'),started:10,status:'stopped'}]};
  const a=view(t);assert.equal(a.members[0].elapsed,320);assert.equal(a.members[1].elapsed,null);
  assert.equal(a.members[1].status,'stopped');assert.equal(a.members[1].incomplete,true);
});
test('公开投影不包含内部思考、会话标识、完整项目目录、口令和原始工具输出',()=>{
  const t=task(),secret='NEVER_EXPOSE_THIS';
  Object.assign(t,{prompt:secret,workspace:'C:\\Users\\User\\'+secret,sessionId:secret});
  t.runs[0].events=['reasoning','summary','thinking','text','toolError','result','inputs','progress'].map((type,i)=>({type,at:1200+i,detail:secret}));
  Object.assign(t.runs[0],{error:secret,preview:secret,sessionId:secret});
  t.verification={passed:false,summary:secret};t.modules[2].report=secret;
  t.moduleSpecs[0].files.push('C:\\Users\\User\\'+secret,'../private','.local/'+secret);
  t.moduleSpecs[1].title='token='+secret;
  assert.doesNotMatch(JSON.stringify(view(t)),/NEVER_EXPOSE_THIS|reasoning|thinking|sessionId|\.local\/|\.\.\/private/);
});


const tool=(at,ref,detail='node --test spec.js',name='command_execution')=>({type:'tool',at,ref,detail,tool:name});
const result=(at,ref,exitCode,failed=false,name='command_execution')=>({type:failed?'toolError':'result',tool:name,at,ref,exitCode});
test('工具按同一调用内的 tool 与 ref 匹配，原下标可追溯，重复回执只显示一次',()=>{
  const t=task(),r=t.runs[0];
  r.events=[{type:'summary',detail:'hidden',at:1190},tool(1200,'a'),tool(1200,'a'),
    tool(1210,'b','npm run lint'),result(1220,'b',0),result(1240,'a',2,true),
    result(1240,'a',2,true),result(1241,'a',2,true),tool(1250,'a','cargo check'),result(1260,'a',0)];
  t.runs[1].events=[result(1230,'a',-1,true),result(1242,'b',undefined,false,'Read')];
  const a=view(t),c=a.members[0],other=a.members[1];
  assert.deepEqual(c.tools.map(e=>e.eventIndex),[1,3,4,5,8,9]);
  assert.deepEqual(c.tools.map(e=>e.pairedIndex),[null,null,3,1,null,8]);
  assert.equal(c.failures.length,1);assert.equal(c.failures[0].exitCode,2);
  assert.equal(c.failures[0].command,'node --test spec.js');assert.equal(c.tools.at(-1).command,'cargo check');
  assert.equal(c.failures[0].runIndex,0);assert.equal(c.failures[0].runId,r.id);
  assert.equal(other.failures[0].pairedIndex,null);assert.equal(other.failures[0].command,null);
  assert.equal(other.tools.at(-1).exitCode,null);
  assert.deepEqual(a.events.map(e=>e.at),[1200,1210,1220,1230,1240,1242,1250,1260]);
  assert.equal(new Set(a.events.map(e=>e.id)).size,a.events.length);
});
test('同一人不同调用、缺少 ref、同 ref 异名、冲突请求一律不能借用上一个命令',()=>{
  const t=task();
  t.runs[0].events=[tool(1200,'same')];
  t.runs.push({...call('codex',4),events:[result(1410,'same',3),tool(1420,'same','cargo test'),
    result(1430,'same',1,true,'run_command'),tool(1440,null),result(1450,null,-1,true),
    tool(1460,'collision','npm run build'),tool(1470,'collision','npm test'),result(1480,'collision',7)]});
  const a=view(t),f=a.members[0].failures;
  assert.equal(f.length,4);assert.ok(f.every(e=>e.command===null&&e.pairedIndex===null&&e.runIndex===3));
  assert.equal(a.incomplete,true);assert.ok(a.warnings.length);
});
test('Windows 与 JSON 工具请求只保留可核对的简短命令，隐藏敏感参数、输出及歧义脚本',()=>{
  const t=task(),hidden='PRIVATE_SENTINEL',r=t.runs[0];
  const requests=[
    ['"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "node --check view.js"','node --check view.js'],
    [JSON.stringify({CommandLine:'npm run build',env:hidden}),'npm run build'],
    [JSON.stringify({command:"bash -lc 'pytest tests/test_api.py'"}),'pytest tests/test_api.py'],
    ['node .\\smoke-test.mjs','node ./smoke-test.mjs'],
    ['npm run build && echo '+hidden,null],['npm test --token='+hidden,null],
    ['curl https://example.invalid/'+hidden,null],['node --test C:\\Users\\'+hidden+'\\test.js',null],
    ['node --check ../'+hidden+'/test.js',null],['{"command":"npm test",'+hidden,null],
    ['node --check .env',null],['npm test -H "Authorization: Bearer '+hidden+'"',null],
    ['echo '+hidden,null],['npm run test '+hidden,null],['node --test; '+hidden,null]
  ];
  r.events=requests.flatMap(([cmd],i)=>[tool(1300+2*i,i,cmd),{...result(1301+2*i,i,9,true),detail:hidden}]);
  const a=view(t);
  assert.deepEqual(a.members[0].failures.map(e=>e.command),requests.map(r=>r[1]));
  assert.doesNotMatch(JSON.stringify(a),/PRIVATE_SENTINEL|Authorization|PowerShell\\|\.env/);
});
test('截断条数按调用累计，保留检查线索、不猜退出码、不把后续复测算成修复',()=>{
  const t=task(),r=t.runs[0];r.omitted=25;t.runs[1].omitted=50;
  r.events=[result(1200,'truncated',1,true),...Array.from({length:124},(_,i)=>({type:'progress',at:1201+i,moduleChars:i+1}))];
  const check={at:1380,command:'npm run test',exitCode:0,detail:'DO_NOT_DISPLAY_CHECK_OUTPUT'};
  r.checks=[check,{...check},{at:1400,command:'node --check view.js'}];
  const a=view(t);assert.equal(a.omitted,75);assert.ok(a.incomplete);assert.ok(a.warnings.some(w=>w.includes('75')));
  assert.equal(a.members[0].omitted,25);assert.equal(a.members[0].events.length,125);
  assert.deepEqual(a.members[0].checks,a.checks);
  assert.deepEqual(a.checks.map(c=>[c.runIndex,c.runId,c.command,c.exitCode]),[[0,r.id,'npm run test',0],[0,r.id,'node --check view.js',null]]);
  assert.equal(a.members[0].failures[0].command,null);assert.equal(a.result.verification.passed,null);
  assert.doesNotMatch(JSON.stringify(a),/DO_NOT_DISPLAY_CHECK_OUTPUT/);
  const id=a.events[25].id;r.events.splice(0,25);r.omitted+=25;
  assert.equal(view(t).events[0].id,id);
});
test('明确标示为另一个任务、成员或调用的记录不参与当前投影',()=>{
  const t=task();t.runs[1].taskId='foreign';
  t.runs[0].events=[{...tool(1400,'x'),taskId:'other'},{...result(1401,'x',1),runId:'foreign'},
    {...result(1402,'x',-2),agent:'workbuddy'},tool(1403,'valid')];
  const a=view(t);assert.equal(a.incomplete,true);assert.equal(a.events.length,1);
  assert.equal(a.events[0].eventIndex,3);assert.equal(a.members[1].runId,null);assert.equal(a.usage.calls,2);
});


const digest='a4'.repeat(32);
const stamp=ms=>new Date(ms).toISOString();
function timed(){
  const t=merged();
  t.flow={acceptedAt:stamp(3100)};
  t.verification={type:'local',started:2210,ended:2300,passed:true};
  t.runs.forEach((r,i)=>{
    r.roundStart=0;r.events=[tool(1300+i,'cmd'),result(1500+i,'cmd',i===0?4:0),{type:'progress',at:1600+i,moduleChars:400+i}];
    r.checks=[{at:1800+i,command:'npm test',exitCode:0}];
    Object.assign(t.modules[i],{started:r.started,submittedAt:2100+i*10,mergedAt:2500});
  });
  t.blueprintRounds=[{
    roundStart:0,runIds:t.runs.map(r=>r.id),started:1000,ended:2700,status:'done',
    modules:t.modules.map((m,i)=>({...structuredClone(m),plannedFiles:spec[i].files})),mergedAt:2500,
    versions:[{path:'view.js',digest,agent:'antigravity',at:2500,source:'merge'}],
    verification:{started:2210,ended:2300,passed:true}
  }];
  return t;
}
function withHistory(){
  const t=timed();const start=t.runs.length;
  t.runs.push({...call('workbuddy',9),role:'单模块追改',started:3200,roundStart:start,events:[tool(3300,'cmd','cargo test')]});
  t.agents=['workbuddy'];t.roundStart=start;t.evidenceStart=1;t.status='running';
  t.moduleSpecs=[{agent:'workbuddy',title:'本轮任务',files:['current.txt']}];
  t.modules=[{...t.moduleSpecs[0],status:'running',started:3200}];
  delete t.finishedAt;delete t.verification;delete t.flow;
  return t;
}
test('回放游标按绝对毫秒闭区间裁切，每个成员在收到自己回执时才变化',()=>{
  const t=timed();
  const f=at=>view(t,{at,pendingPermissions:[{agent:'codex',taskId:t.id,expiresAt:9000}]});
  let a=f(1100);
  assert.equal(a.replay,true);assert.equal(a.stage,'running');assert.equal(a.at,1100);
  assert.deepEqual(a.range,{start:1000,end:3100});
  assert.deepEqual(a.members.map(m=>m.runIndex),[0,1,null]);assert.equal(a.members[0].elapsed,100);
  assert.equal(a.members[0].ended,null);assert.equal(a.members[1].elapsed,0);
  assert.equal(a.events.length,0);assert.equal(a.checks.length,0);assert.equal(a.usage.total,null);
  assert.equal(a.members.some(m=>m.awaitingPermission||m.submitted||m.merged),false);
  assert.ok(a.members.every(m=>!m.actualFiles.length));assert.equal(a.result.verification.passed,null);
  assert.equal(a.result.acceptedAt,null);assert.equal(a.versions.length,0);
  a=f(1500);assert.equal(a.events.length,4);assert.deepEqual(a.members.map(m=>m.failures.length),[1,0,0]);
  assert.equal(a.members[0].failures[0].command,'node --test spec.js');
  a=f(1800);assert.equal(a.checks.length,1);assert.equal(a.checks[0].agent,'codex');
  a=f(2000);assert.equal(a.members[0].status,'ended');assert.equal(a.members[0].ended,2000);
  assert.equal(a.usage.total,50);assert.equal(a.usage.missing,2);
  assert.equal(f(2099).result.submitted,0);a=f(2100);assert.equal(a.result.submitted,1);
  assert.deepEqual(a.members.map(m=>m.submitted),[true,false,false]);assert.equal(a.members[0].submittedAt,2100);
  assert.equal(a.members[2].submittedAt,null);assert.equal(a.members[0].mergedAt,null);
  a=f(2120);assert.equal(a.stage,'ready');assert.equal(a.result.submitted,3);
  assert.equal(f(2299).result.verification.passed,null);assert.equal(f(2300).result.verification.passed,true);
  assert.equal(f(2499).result.merged,false);a=f(2500);assert.equal(a.stage,'merged');assert.equal(a.result.mergedAt,2500);
  assert.ok(a.members.every(m=>m.merged));assert.deepEqual(a.result.files,t.mergedFiles);
  assert.equal(f(3099).result.accepted,false);assert.equal(f(3100).stage,'accepted');
  assert.equal(view(t).stage,'accepted');assert.equal(view(t).replay,false);
});
test('旧任务即使滑到结尾也不拿调用终点冒充提交或合并时间，历史缺时刻会说明',()=>{
  const t=merged();t.runs[0].events=[tool(1400,'a'),{...result(1500,'a',1,true),at:undefined}];
  t.runs[1].checks=[{command:'npm test',exitCode:0}];
  const a=view(t,{at:3500});
  assert.equal(a.stage,'ended');assert.equal(a.result.merged,false);assert.equal(a.result.submitted,0);
  assert.equal(a.members[0].status,'ended');assert.equal(a.members[0].actualFiles.length,0);
  assert.equal(a.members[0].failures.length,0);assert.equal(a.checks.length,0);
  assert.equal(a.incomplete,true);assert.ok(a.warnings.some(s=>/时间/.test(s)));
  assert.equal(view(t).result.merged,true);
});
test('切换轮次不串职责、提交、验收、命令或用量，严格使用原来的绝对下标和整轮编号',()=>{
  const t=withHistory();const current=view(t);
  assert.deepEqual(current.rounds.map(r=>[r.roundStart,r.endIndex,r.current,r.complete]),[[0,3,false,true],[3,4,true,true]]);
  assert.equal(current.members.length,1);assert.equal(current.members[0].title,'本轮任务');
  assert.equal(current.members[0].runIndex,3);assert.equal(current.events[0].command,'cargo test');
  assert.equal(current.result.merged,false);assert.equal(current.usage.total,null);assert.equal(current.versions.length,0);
  assert.deepEqual(current.range,{start:3200,end:3500});
  t.flow={acceptedAt:stamp(3400)};t.verification={started:3350,ended:3380,passed:false};
  const old=view(t,{roundStart:0});
  assert.equal(old.current,false);assert.equal(old.stage,'merged');assert.equal(old.result.accepted,false);
  assert.deepEqual(old.range,{start:1000,end:2700});assert.equal(old.result.verification.passed,true);
  assert.deepEqual(old.members.map(m=>m.title),spec.map(s=>s.title));assert.equal(old.usage.total,153);
  assert.doesNotMatch(JSON.stringify(old),/本轮任务|current\.txt|cargo test/);
  assert.ok(old.events.every(e=>e.roundStart===0&&e.runIndex<3));
  assert.equal(view(t,{roundStart:0,at:2100}).result.submitted,1);
  assert.equal(view(t,{roundStart:0,at:2499}).stage,'ready');
  assert.equal(view(t,{roundStart:0,at:2500}).result.merged,true);
});
test('边界由真实调用确定，老版未存轮次的调用只做不完整分组，不以 evidenceStart 拆分',()=>{
  const t=withHistory();delete t.blueprintRounds;
  for(const run of t.runs)delete run.roundStart;
  const old=view(t,{roundStart:0});assert.equal(old.rounds.length,2);
  assert.equal(old.rounds[0].complete,false);assert.equal(old.incomplete,true);
  assert.equal(old.usage.total,153);assert.equal(old.members.length,3);
  assert.ok(old.members.every(m=>!m.submitted&&!m.plannedFiles.length));
  assert.equal(old.result.verification.passed,null);assert.equal(old.result.merged,false);
  assert.ok(old.warnings.some(w=>/轮次/.test(w)));
  assert.equal(view(t,{roundStart:1}).members.length,0);
  assert.equal(view(t,{roundStart:2}).usage.total,null);
});
test('历史快照缺号、乱序、短截、跨任务、重复时一律不当成该轮证据',()=>{
  for(const damage of [
    (s,t)=>s.runIds.reverse(),s=>s.runIds.pop(),s=>s.runIds.push('extra'),s=>s.runIds[0]=null,
    s=>s.taskId='other',(s,t)=>t.blueprintRounds.push(structuredClone(s)),(s,t)=>t.runs[1].id=t.runs[0].id
  ]){
    const t=withHistory(),s=t.blueprintRounds[0];damage(s,t);
    const old=view(t,{roundStart:0});
    assert.equal(old.result.merged,false);assert.equal(old.result.verification.passed,null);assert.deepEqual(old.versions,[]);
    assert.ok(old.members.every(m=>m.plannedFiles.length===0&&m.actualFiles.length===0));assert.equal(old.incomplete,true);
    assert.ok(old.warnings.some(w=>/快照/.test(w)));
  }
});
test('明确的多轮调用可独立选中，省略轮次与省略事件分别计数',()=>{
  const t=withHistory();
  t.blueprintRoundsOmitted=5;
  t.runs.push({...call('codex',7),started:3400,roundStart:4});
  t.runs[3].status='done';t.runs[3].ended=3380;t.runs[3].omitted=25;
  t.roundStart=4;
  const a=view(t,{roundStart:3});
  assert.deepEqual(a.rounds.map(r=>r.roundStart),[0,3,4]);assert.equal(a.members.length,1);
  assert.equal(a.members[0].runIndex,3);assert.equal(a.members[0].agent,'workbuddy');
  assert.equal(a.omitted,25);assert.equal(a.omittedRounds,5);assert.ok(a.warnings.some(w=>/5 .*轮/.test(w)));
  assert.equal(a.result.merged,false);assert.equal(a.result.accepted,false);
});
test('非法时间点、非法轮次、损坏的当前起点都不回落到另一轮实时结果',()=>{
  const t=timed();
  for(const options of [{at:NaN},{at:-1},{at:'2090'},{at:10.5},{roundStart:-1},{roundStart:'0'},{roundStart:1},{roundStart:3}]){
    const a=view(t,options);assert.deepEqual(a.members,[]);assert.deepEqual(a.events,[]);assert.equal(a.stage,'unknown');
    assert.equal(a.result.accepted,false);assert.equal(a.usage.total,null);assert.equal(a.incomplete,true);
  }
  t.roundStart=99;assert.equal(view(t).members.length,0);
});
test('无时间的账本补录不泄漏到历史，带时间的用量回执可按游标显示',()=>{
  const t=timed();const r=t.runs[0];
  r.usageSource='ledger';r.usage={total:850};r.nestedUsage={total:100,count:1,included:true};
  r.events.push({type:'usage',at:1750,usage:{total:30,reasoning:999}});
  assert.equal(view(t).members[0].usage.total,950);
  assert.equal(view(t,{at:1749}).members[0].usage.total,null);
  assert.equal(view(t,{at:1750}).members[0].usage.total,30);
  assert.equal(view(t,{at:2600}).members[0].usage.total,30);
  assert.doesNotMatch(JSON.stringify(view(t,{at:2600})),/reasoning|999/);
});


test('版本绑定整轮、成员、实际改动、合并时刻，回放不能提前看到指纹或当前交付包',()=>{
  const t=withHistory(),s=t.blueprintRounds[0],v=s.versions[0];
  s.versions.push({...v},{...v,agent:'workbuddy'},{...v,path:'not-an-edit.js'},
    {...v,source:'artifact'},{...v,path:'../../secret'},{...v,digest:'xyz'},{...v,at:2100});
  const currentDigest='f1'.repeat(32);
  t.artifacts=[{bundle:true,parts:[{path:'current.txt',digest:currentDigest}]}];
  const before=view(t,{roundStart:0,at:2499}),after=view(t,{roundStart:0,at:2500});
  assert.deepEqual(before.versions,[]);assert.deepEqual(after.versions,[v]);
  assert.deepEqual(view(t,{roundStart:0}).versions,[v]);
  assert.equal(after.incomplete,true);
  assert.doesNotMatch(JSON.stringify(after),/not-an-edit|xyz|current\.txt|secret|f1f1f1f1/);
  assert.equal(view(t).versions.some(v=>v.source==='merge'),false);
  s.versions.push({...v,digest:'c3'.repeat(32)});
  const ambiguous=view(t,{roundStart:0});
  assert.deepEqual(ambiguous.versions,[]);assert.ok(ambiguous.warnings.some(w=>/冲突/.test(w)));
});
test('合并后才展示合并版本，同文件的语法复测与当前交付清单保留各自来源，不作历史文件承诺',()=>{
  const t=timed();const updated='b0'.repeat(32);
  t.artifacts=[{bundle:true,parts:[{path:'view.js',digest:updated},{path:'.local/private',digest}]},
    {path:'engine.js',digest,workspace:'PRIVATE_LOCATION',url:'PRIVATE_LOCATION'}];
  t.focused={parts:[{path:'untouched.js',digest:updated}],owners:[{agent:'workbuddy',files:['untouched.js']}]};
  t.verification={type:'syntax',passed:true,started:2510,ended:2600,details:[
    {path:'view.js',digest:updated,type:'node --check',exitCode:0,detail:'PRIVATE_CHECK'},
    {path:'../bad.js',digest:updated,type:'PRIVATE_CHECK'}]};
  const f=at=>view(t,{at});
  assert.deepEqual(f(2500).versions,t.blueprintRounds[0].versions);
  assert.deepEqual(f(2599).versions,t.blueprintRounds[0].versions);
  const after=f(2600);
  assert.deepEqual(after.versions.map(v=>[v.path,v.source,v.at]),[['view.js','merge',2500],['view.js','verification',2600]]);
  assert.equal(after.result.verification.details[0].type,'node --check');
  assert.equal(after.result.verification.details[0].exitCode,0);
  const a=view(t);
  assert.deepEqual(a.versions.map(v=>v.source).sort(),['artifact','bundle','focused','merge','verification']);
  assert.equal(a.versions.find(v=>v.path==='untouched.js').agent,null);
  assert.equal(a.versions.find(v=>v.source==='artifact').at,null);
  assert.equal(a.versions.find(v=>v.source==='bundle').at,null);
  assert.doesNotMatch(JSON.stringify(a),/PRIVATE_|\.local\/|bad.js/);
});
test('复用与无需修改按真实时刻变化，不补造调用、提交时间或 Token',()=>{
  const t=timed();delete t.blueprintRounds;
  t.runs.splice(0,2);
  t.modules[0]={...spec[0],status:'done',reused:true,reusedAt:1250,mergedAt:2500,files:['engine.js']};
  t.modules[1]={...spec[1],status:'reviewed',reviewedAt:1450,files:[]};
  t.mergedFiles=['engine.js','store.js','README.md'];
  const f=at=>view(t,{at});
  assert.equal(f(1249).members[0].reused,false);assert.equal(f(1249).members[0].submitted,false);
  const a=f(1250);assert.equal(a.members[0].reused,true);assert.equal(a.members[0].submitted,true);
  assert.equal(a.members[0].reusedAt,1250);assert.equal(a.members[0].submittedAt,null);
  assert.equal(a.members[0].usage.calls,0);assert.equal(a.members[0].runId,null);
  assert.equal(f(1449).result.expected,3);assert.equal(f(1450).result.expected,2);
  assert.equal(f(1450).members[1].status,'reviewed');assert.equal(f(1450).members[1].actualFiles.length,0);
  assert.equal(f(2200).stage,'ready');assert.equal(f(2500).result.merged,true);
});
test('新尝试没有调用时不重复显示上一轮的提交、用量、人工验收、交付包或合并',()=>{
  const t=timed();t.roundStart=t.runs.length;
  t.status='running';t.artifacts=[{bundle:true,parts:[{path:'view.js',digest}]}];
  const a=view(t);
  assert.equal(a.usage.calls,0);assert.equal(a.result.merged,false);assert.equal(a.result.accepted,false);
  assert.equal(a.result.verification.passed,null);assert.equal(a.result.submitted,0);assert.deepEqual(a.versions,[]);
  assert.ok(a.members.every(m=>!m.submitted&&!m.actualFiles.length));assert.equal(a.incomplete,true);
  assert.equal(view(t,{roundStart:0}).result.merged,true);
});
test('缺乏有效版本的检查仍能核对通过、失败与具体相对路径，绝不展示错误正文',()=>{
  const t=merged();
  t.verification={type:'local',started:2300,ended:2400,passed:false,
    details:[{path:'view.js',type:'任意原始诊断词'}],issues:[{path:'engine.js',error:'PRIVATE_CHECK_ERROR'}]};
  assert.deepEqual(view(t,{at:2399}).result.verification.details,[]);
  const a=view(t,{at:2400});assert.equal(a.result.verification.passed,false);
  assert.equal(a.result.verification.details[0].path,'view.js');
  assert.deepEqual(a.result.verification.issues,['engine.js']);assert.deepEqual(a.versions,[]);
  assert.doesNotMatch(JSON.stringify(a),/PRIVATE_CHECK_ERROR|任意原始诊断词/);
});


test('整轮没有保存成果快照时，仍按调用时间回放运行或异常，不能串入另一轮的职责',()=>{
  const t=withHistory();delete t.blueprintRounds;
  const mid=view(t,{roundStart:0,at:1350});
  assert.equal(mid.stage,'running');assert.ok(mid.members.every(m=>m.status==='running'));
  assert.ok(mid.members.every(m=>!m.plannedFiles.length&&!m.submitted));
  t.runs[1].status='failed';
  const late=view(t,{roundStart:0,at:2100});assert.equal(late.members[1].status,'failed');
  assert.equal(late.result.merged,false);assert.equal(late.result.accepted,false);
});
test('分工和合并时间矛盾时不采信提前的提交、合并、检验或验收时间',()=>{
  const t=timed();delete t.blueprintRounds;
  t.modules[0].mergedAt=1990;t.modules[1].submittedAt=1101;
  t.verification={started:3300,ended:1700,passed:true};t.flow={acceptedAt:stamp(1800)};
  const a=view(t,{at:1990});assert.equal(a.members[0].merged,false);assert.equal(a.members[1].submitted,false);
  assert.equal(a.members[0].mergedAt,null);assert.equal(a.result.accepted,false);
  assert.equal(a.result.verification.passed,null);assert.equal(a.result.verification.started,null);
  assert.equal(a.incomplete,true);assert.equal(view(t,{at:3500}).result.merged,false);
});
test('同一人多轮重新执行后不会套用上轮残留的提交或验证时间',()=>{
  const t=timed();
  t.runs.push(...ids.map((id,i)=>({...call(id,i+6),started:3200+i,ended:3300+i,roundStart:3,status:'done'})));
  t.roundStart=3;t.finishedAt=stamp(3400);t.status='done';
  const a=view(t);assert.equal(a.usage.calls,3);
  assert.equal(a.result.merged,false);assert.equal(a.result.submitted,0);assert.equal(a.result.accepted,false);
  assert.equal(a.result.verification.passed,null);assert.ok(a.members.every(m=>m.actualFiles.length===0));
  assert.equal(view(t,{at:3300}).result.merged,false);
  assert.equal(view(t,{roundStart:0}).result.merged,true);
});
test('没有准确结束时刻的中断调用不能在滑块末尾被标为正在执行或虚构时长',()=>{
  const t={id:'x',status:'stopped',agents:['codex'],runs:[{...call('codex'),status:'stopped',events:[tool(1100,'a')]}]};
  const a=view(t,{at:3500});assert.equal(a.members[0].status,'unknown');assert.equal(a.members[0].elapsed,null);
  assert.equal(a.stage,'unknown');assert.equal(a.incomplete,true);
  assert.equal(view(t).members[0].status,'stopped');
});
test('旧式交付未知时间时不可提前点亮，显式复用时刻也不可覆盖尚在运行的本轮调用',()=>{
  const t=task();Object.assign(t.modules[0],{reused:true,reusedAt:1200,status:'ready',files:['engine.js']});
  const a=view(t,{at:1500});assert.equal(a.members[0].submitted,false);assert.equal(a.members[0].reused,false);
  assert.equal(a.incomplete,true);assert.equal(view(t).members[0].submitted,false);
});
test('整段重复的工具流只保留一份，相同引用键不同时间的真实复测仍能单独定位',()=>{
  const t=task(),r=t.runs[0];
  const block=[tool(1300,'r'),result(1350,'r',5,true)];
  r.events=[...block,...structuredClone(block),tool(1500,'r'),result(1501,'r',0)];
  const m=view(t).members[0];assert.deepEqual(m.tools.map(e=>e.eventIndex),[0,1,4,5]);
  assert.equal(m.failures.length,1);assert.equal(m.tools.at(-1).pairedIndex,4);
});
test('调用之外的异常时间不能把回执或检查误放进回放，快照保留异常记录和缺口提示',()=>{
  const t=timed(),r=t.runs[0];
  r.events=[tool(990,'a'),result(1300,'a',4,true),tool(2500,'b'),result(2505,'b',3,true)];
  r.checks=[{at:2400,command:'npm test',exitCode:0}];
  const a=view(t,{at:2800});assert.deepEqual(a.members[0].events.map(e=>e.eventIndex),[1]);
  assert.equal(a.members[0].failures[0].command,null);assert.equal(a.members[0].checks.length,0);
  const live=view(t);assert.equal(live.members[0].failures.length,2);assert.equal(live.incomplete,true);
});
test('脱敏保护公共标题与相对路径，不能把私人目录、密钥文件或思考块塞进界面',()=>{
  const t=task();
  t.moduleSpecs[0].title='/Users/PRIVATE_ID/历史';
  t.moduleSpecs[1].title='reasoning: PRIVATE_ID';
  t.modules[1].title='<think>PRIVATE_ID</think>';
  t.moduleSpecs[2].files.push('.codex/PRIVATE_ID','~/.config/PRIVATE_ID','.envrc','.npmrc','a/.netrc','cert.p12','id_ed25519');
  t.runs[0].events.push({...tool(1250,'a','node --check .codex/PRIVATE_ID.js'),detail:'node --check src/.codex/PRIVATE_ID.js'});
  const a=view(t);assert.doesNotMatch(JSON.stringify(a),/PRIVATE_ID|\.envrc|\.npmrc|\.netrc|cert\.p12|id_ed25519/);
});
test('异步结束的受阻快照使用其已记录的准确终点，复测矛盾时不宣告通过',()=>{
  const t=timed(),s=t.blueprintRounds[0];delete t.finishedAt;delete t.flow;
  t.status=s.status='blocked';t.verification={started:2200,ended:2400,passed:true,issues:[{path:'engine.js'}]};
  const before=view(t,{at:2650});assert.notEqual(before.stage,'blocked');
  const after=view(t,{at:2700});assert.equal(after.stage,'blocked');
  assert.notEqual(after.result.verification.passed,true);assert.ok(after.incomplete);
});


test('两人实际修改、一人已核对无需修改，集体合并时不能给第三人补造提交或版本',()=>{
  const t=withHistory(),s=t.blueprintRounds[0];
  s.modules[2]={agent:'workbuddy',title:'资料复核',status:'reviewed',reviewedAt:2090,files:[],plannedFiles:['README.md']};
  const a=view(t,{roundStart:0,at:2500});
  assert.equal(a.result.merged,true);assert.equal(a.result.expected,2);assert.equal(a.result.submitted,2);
  const m=a.members[2];assert.equal(m.status,'reviewed');assert.equal(m.reviewedAt,2090);
  assert.equal(m.mergedAt,null);assert.equal(m.submittedAt,null);assert.equal(m.merged,false);assert.equal(m.submitted,false);
  assert.deepEqual(m.plannedFiles,['README.md']);assert.deepEqual(m.actualFiles,[]);assert.deepEqual(a.versions,s.versions);
});
test('校验失败导致已提交模块受阻时，按检查完成时间展示问题，不能把受阻留在待合并',()=>{
  const t=timed(),s=t.blueprintRounds[0];delete t.finishedAt;delete t.flow;delete s.mergedAt;s.versions=[];
  t.status=s.status='blocked';
  for(const list of [t.modules,s.modules]){
    for(const [i,m] of list.entries()){delete m.mergedAt;m.status=i===0?'blocked':'saved'}
  }
  t.verification=s.verification={type:'local',started:2200,ended:2300,passed:false,issues:[{path:'engine.js'}]};
  const f=at=>view(t,{at});
  assert.equal(f(2150).members[0].status,'ready');
  const bad=f(2300);assert.equal(bad.members[0].status,'blocked');assert.equal(bad.members[0].submitted,false);
  assert.deepEqual(bad.members[0].actualFiles,['engine.js','extra.js']);
  assert.equal(bad.stage,'blocked');assert.equal(bad.result.verification.passed,false);
  const end=f(2700);assert.deepEqual(end.members.map(m=>m.status),['blocked','saved','saved']);assert.equal(end.result.merged,false);
  assert.equal(end.result.submitted,0);
});
test('Windows 路径大小写、Unicode 等价或目录层级冲突时不宣称统一合并，也不猜归属',()=>{
  for(const [left,right] of [['engine.js','ENGINE.js'],['é.js','e\u0301.js'],['src','src/main.js']]){
    const t=timed();
    t.modules[0].files=[left];t.modules[1].files=[right];
    t.mergedFiles=t.modules.flatMap(m=>m.files);
    t.blueprintRounds[0].versions=[{source:'merge',path:left,digest,agent:'codex',at:2500}];
    delete t.flow;
    const a=view(t);assert.equal(a.result.merged,false);assert.equal(a.versions.length,0);
    assert.ok(a.warnings.some(w=>/冲突/.test(w)));assert.equal(a.incomplete,true);
  }
});
test('与 broker 的私密路径和 Windows 文件名保护一致，命令参数也经相同校验',()=>{
  const t=task();const bad=['secret.json','secrets.json','credential','key.kdbx','node_modules/example/a.js','foo./abc','src/aux.js','root/.config/secret','src/x.js '];
  t.moduleSpecs[0].files.push(...bad);
  t.runs[0].events=[tool(1400,'x','node --check src/aux.js')];
  const a=view(t);assert.deepEqual(a.members[0].plannedFiles,spec[0].files);assert.equal(a.events[0].command,null);
});
test('只在明确有账本回执时保留 WorkBuddy 点数，不能从 Token、别家点数和未来补录推算',()=>{
  const t=timed();
  t.runs[0].credits=1234;t.runs[2].credits=1.25;
  const a=view(t);
  assert.equal(a.usage.credits,1.25);assert.equal(a.members[0].usage.credits,null);
  assert.equal(a.members[2].usage.credits,1.25);assert.equal(a.members[2].runs[0].usage.credits,1.25);
  assert.equal(view(t,{at:3100}).usage.credits,null);
  t.runs[2].credits=0;assert.equal(view(t).usage.credits,0);
  t.runs[2].credits=-5;assert.equal(view(t).usage.credits,null);
});
test('当前轮投影不读已结束旧轮的详细事件或任意私密字段，支持冻结输入与大量旧轮次',()=>{
  const t=withHistory();
  for(let i=0;i<200;i++)t.runs.push({...call('codex',i+12),started:3310,ended:3311,status:'done',roundStart:4+i});
  const last=t.runs.length-1;
  t.roundStart=last;t.status='done';t.agents=['codex'];t.modules=[];t.moduleSpecs=[];
  t.runs[3].status='done';t.runs[3].ended=3301;
  for(let i=0;i<last;i++){
    Object.defineProperty(t.runs[i],'events',{get(){throw Error('触碰旧轮详细记录')}});
    Object.freeze(t.runs[i]);
  }
  for(const field of ['messages','prompt','reasoning','sessionId','workspace']){
    Object.defineProperty(t,field,{get(){throw Error('读取无关字段')}});
  }
  Object.freeze(t.runs);Object.freeze(t);
  const a=view(t);assert.equal(a.usage.calls,1);assert.equal(a.members[0].runIndex,last);
  assert.equal(a.rounds.length,202);
});


test('单文件公开回读按事件来源保留分次指纹，跨轮不沿用当前清单或假定文件作者',()=>{
  const t=withHistory();delete t.blueprintRounds;
  const r=t.runs[0],second='3e'.repeat(32),privateLabel='PRIVATE_OUTPUT';
  const file={path:'engine.js',name:'engine.js',digest,url:privateLabel,origin:privateLabel};
  r.events.push({type:'artifacts',at:1800,files:[file,{...file},{...file,path:'other.js',taskId:'outside'}]},
    {type:'artifacts',at:1900,files:[{...file,digest:second},{...file,path:'.local/PRIVATE_OUTPUT'}]});
  t.artifacts=[{...file,path:'stale.js'}];
  const f=at=>view(t,{roundStart:0,at});
  assert.equal(f(1799).versions.length,0);
  const first=f(1800);assert.deepEqual(first.versions.map(v=>[v.path,v.digest,v.agent,v.source]),[['engine.js',digest,null,'receipt']]);
  const history=f(1900);assert.equal(history.versions.length,2);
  assert.deepEqual(history.versions.map(v=>[v.runIndex,v.runId,v.eventIndex,v.reportedBy,v.at,v.digest]),
    [[0,r.id,3,'codex',1800,digest],[0,r.id,4,'codex',1900,second]]);
  assert.equal(history.members[0].actualFiles.length,0);assert.equal(history.result.merged,false);
  assert.doesNotMatch(JSON.stringify(history),/PRIVATE_OUTPUT|stale\.js|other\.js/);
  assert.equal(view(t).versions.length,0);
  assert.ok(history.warnings.some(w=>/快照/.test(w)));
});
test('当前任务留存的旧清单仅在该轮确有对应版本时显示，无法按时间定位的版本不倒灌',()=>{
  const t=withHistory(),r=t.runs[3];
  t.artifacts=[{bundle:true,parts:[{path:'current.txt',digest},{path:'prior.js',digest}]}];
  r.events.push({type:'artifacts',at:3350,files:[{path:'current.txt',name:'current.txt',digest}]});
  const a=view(t);
  assert.ok(a.versions.some(v=>v.source==='receipt'&&v.path==='current.txt'));
  assert.ok(a.versions.every(v=>v.path==='current.txt'));
  assert.equal(view(t,{at:3349}).versions.length,0);assert.equal(view(t,{at:3350}).versions.length,1);
});
test('回放以可见记录为准，改动游标之后的回复、命令、点数、验收和版本不影响过去的画面',()=>{
  const t=timed();
  const before=view(t,{at:1499});
  t.runs[0].events.push(tool(1800,'future','python -m pytest'),result(1810,'future',19,true));
  t.runs[2].usage={total:999999};t.runs[2].credits=853;
  t.modules[2].files=['future.js'];t.blueprintRounds[0].versions[0].digest='66'.repeat(32);
  t.flow.acceptedAt=stamp(3300);t.verification.passed=false;
  const after=view(t,{at:1499});
  const withoutNavigation=({rounds,range,...safe})=>safe;
  assert.deepEqual(withoutNavigation(after),withoutNavigation(before));
  assert.equal(after.usage.credits,null);
});
test('成员近期动作按当前调用中最新可见时间挑选，缺时回执不会覆盖已知时刻',()=>{
  const t=task();t.runs[0].events=[
    {type:'progress',moduleChars:99,at:1700},tool(1200,'x'),{type:'warning'}];
  const a=view(t);
  assert.match(a.members[0].action,/99/);assert.match(view(t,{at:1300}).members[0].action,/命令/);
});


test('模块、复测、人工验收带显式归属时先复核任务、轮次、调用与成员，错配资料不能越界',()=>{
  const t=timed();delete t.blueprintRounds;
  t.moduleSpecs[0].taskId='t2';t.moduleSpecs[0].title='FOREIGN_SPEC';
  t.modules[0].taskId='t2';t.modules[0].title='FOREIGN_MEMBER';
  t.modules[1].runId=t.runs[2].id;t.modules[2].roundStart=1;
  t.verification.taskId='t2';t.flow.roundStart=1;
  const a=view(t);
  assert.equal(a.result.verification.passed,null);assert.equal(a.result.accepted,false);assert.equal(a.result.merged,false);
  assert.equal(a.result.submitted,0);assert.ok(a.incomplete);
  assert.doesNotMatch(JSON.stringify(a),/FOREIGN_/);
});
test('待处理授权不能沿用另一个调用、轮次或过期状态，不把任务受阻扩散给其他成员',()=>{
  const t=task();
  const p={taskId:'t1',agent:'workbuddy',expiresAt:3700};
  const a=view(t,{pendingPermissions:[{...p,runId:t.runs[0].id},{...p,roundStart:1},{...p,status:'rejected'}]});
  assert.equal(a.stage,'running');assert.ok(a.members.every(m=>!m.awaitingPermission));
  const b=view(t,{pendingPermissions:[{...p,runId:t.runs[2].id,roundStart:0}]});
  assert.equal(b.stage,'permission');assert.equal(b.members[2].status,'permission');
  t.status='blocked';t.waitingFor={status:'blocked',agent:'workbuddy',question:'PRIVATE_ACTION'};
  for(const r of t.runs){r.status='done';r.ended=2100}
  const c=view(t);assert.deepEqual(c.members.map(m=>m.status),['ended','ended','blocked']);
  assert.doesNotMatch(JSON.stringify(c),/PRIVATE_ACTION/);
});
test('旧轮编号与当前明确不符时不从错误调用点亮对应模块',()=>{
  const t=timed();delete t.blueprintRounds;t.runs[2].roundStart=1;
  const a=view(t);assert.equal(a.members[2].runId,null);assert.equal(a.members[2].submitted,false);
  assert.deepEqual(a.members[2].actualFiles,[]);assert.equal(a.result.merged,false);assert.equal(a.incomplete,true);
});
test('不可定位调用不会变成未核实的成功或虚假计量，缺失、损坏输入安全返回空视图',()=>{
  for(const t of [null,undefined,{},[],{id:'bad id',runs:[call('workbuddy')]},{id:'x',runs:[null,5,'x',{agent:'unlisted'}]}]){
    const a=view(t);assert.equal(a.usage.total,null);assert.equal(a.usage.credits,null);
    assert.equal(a.result.accepted,false);assert.equal(a.result.merged,false);assert.equal(a.incomplete,true);
    assert.deepEqual(a.events,[]);assert.deepEqual(a.members,[]);
  }
  const t=task();t.runs[0].usage={total:10};t.runs[0].meterTotal=90;
  t.runs[1].usage={total:0};t.runs[2].usage={total:2};t.runs[2].partialLedger=true;
  const a=view(t);assert.equal(a.usage.total,12);assert.equal(a.usage.complete,false);
  assert.equal(a.usage.missing,0);assert.equal(a.usage.known,3);
});

