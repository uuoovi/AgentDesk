import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempDisposableSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createBroker} from './broker.mjs';
import {serve} from './server.mjs';
import {command} from './providers.mjs';
import projectSources from './source-guard.js';
const team=['workbuddy','codex','antigravity'];
const ask='看看这个协作台还有哪些地方需要优化，可以从不同角度看';
const solo={prompt:'处理需求',agents:['codex'],participation:'solo',goal:'execute'};
const roles={codex:'workspace',workbuddy:'read',antigravity:'off'};
function fixture(t,operation,opts={}){
 const tmp=mkdtempDisposableSync(join(tmpdir(),'access-test-'));
 const dir=join(tmp.path,'app');mkdirSync(dir);
 const db=join(tmp.path,'test.sqlite');
 const calls=[];
 const open=()=>createBroker(db,async(agent,prompt,signal,files,workspace,writable,options)=>{
   const info={agent,prompt,signal,files,workspace,writable,options};
   calls.push(info);
   return operation?operation(info,calls):'已核对。\nAGENT_DONE';
 },()=>true,undefined,true,x=>x,undefined,opts);
 let b=open();
 b.configure({enabled:true,maxAuto:5});
 t.after(async()=>{b.stopAll();await b.waitAll();b.close();tmp.remove()});
 return {get b(){return b},dir,calls,db,reopen(){b.close();b=open()},wait:async job=>{await b.wait(job.id);return b.task(job.id)}};
}

test('权限分开保存，更新旧界面配置不清空，恶意值与无效助手不得授权',async t=>{
 const f=fixture(t);
 assert.equal(f.b.configure({...f.b.settings(),access:roles}).access?.workbuddy,'read');
 f.b.configure({enabled:true,maxAuto:4});
 f.reopen();assert.deepEqual(f.b.settings().access,roles);
 for(const bad of [null,[],false,{codex:true},{codex:'true'},{codex:'fullAccess'},{unknown:'read'},JSON.parse('{"__proto__":"workspace"}')]){
  assert.throws(()=>f.b.configure({...f.b.settings(),access:bad}),/权限|助手/);
  assert.deepEqual(f.b.settings().access,roles);
 }
 assert.throws(()=>f.b.start({...solo,agents:['antigravity']}),/停用/);
 await assert.rejects(f.b.nativeConsult({source:'codex',target:'antigravity',question:'x',taskId:'mcp-access'}),/停用/);
 assert.equal(f.calls.length,0);
 const j=await f.wait(f.b.start({...solo,agents:team,participation:'smart',prompt:'@codex 检查'}));
 assert.deepEqual(j.agents,['codex']);assert.ok(!j.allowed.includes('antigravity'));
});

test('只读助手不能借主动工具、内置编辑、并行开发或创建项目写入',async t=>{
 const f=fixture(t,()=> 'AGENT_EDIT '+JSON.stringify({path:'extra.md',before:null,after:'unexpected',final:true}));
 f.b.configure({...f.b.settings(),access:roles});
 const result=await f.wait(f.b.start({...solo,agents:['workbuddy'],workspace:f.dir,access:{workbuddy:'workspace'}}));
 assert.equal(f.calls[0].writable,false);assert.equal(f.calls[0].options.access,'read');
 assert.match(f.calls[0].prompt,/只读/);assert.equal(result.status,'blocked');
 assert.equal(existsSync(join(f.dir,'extra.md')),false);
 assert.throws(()=>f.b.start({...solo,agents:['workbuddy'],goal:'project'}),/只读|权限/);
 f.b.configure({...f.b.settings(),access:{...roles,antigravity:'workspace'}});
 assert.throws(()=>f.b.start({...solo,workspace:f.dir,agents:team,goal:'project',parallel:true,participation:'team',delegate:false}),/权限|只读/);
 assert.equal(f.calls.length,1);
});

test('权限下调拦截旧任务和分支，重新放宽不自动提升原只读授权，忙时不偷改',async t=>{
 const entered=Promise.withResolvers(),gate=Promise.withResolvers();
 const f=fixture(t,async()=>{entered.resolve();await gate.promise;return '完成\nAGENT_DONE'});
 f.b.configure({...f.b.settings(),access:roles});
 const j=f.b.start({...solo,agents:['workbuddy'],workspace:f.dir});
 await entered.promise;
 try{assert.throws(()=>f.b.configure({...f.b.settings(),access:{...roles,workbuddy:'off'}}),/运行|任务/)}
 finally{gate.resolve()}
 await f.wait(j);
 f.b.configure({...f.b.settings(),access:{...roles,workbuddy:'workspace'}});
 await f.wait(f.b.continueTask({id:j.id,prompt:'再看一次'}));
 assert.equal(f.calls[1].writable,false);
 const branch=f.b.conversation({action:'branch',id:j.id});
 f.b.configure({...f.b.settings(),access:{...roles,workbuddy:'off'}});
 assert.throws(()=>f.b.resume(branch.id),/停用/);
 assert.throws(()=>f.b.continueTask({id:j.id,prompt:'继续'}),/停用/);
 assert.equal(f.b.task(branch.id).status,'paused');assert.equal(f.calls.length,2);
});

test('只读专员不会因主助手要求写入而扩大权限',async t=>{
 const f=fixture(t,(x,calls)=>{
   if(calls.length===1)return 'AGENT_TEAM '+JSON.stringify({jobs:[{target:'workbuddy',title:'检查',question:'改写页面',writable:true,acceptance:'列出问题'}]});
   return '已核对。\nAGENT_DONE';
 });
 f.b.configure({...f.b.settings(),access:roles});
 const j=await f.wait(f.b.start({...solo,agents:['codex','workbuddy'],participation:'team',delegate:true,workspace:f.dir}));
 assert.equal(j.status,'done');assert.equal(f.calls.length,3);
 assert.equal(f.calls[1].writable,false);assert.match(f.calls[1].prompt,/只读/);
 assert.doesNotMatch(f.calls[1].prompt,/已授权在项目工作目录/);
 assert.equal(f.calls[0].writable,true);
});

test('识别协作台建议类问题，正常改造、明确要求执行的项目不降级',()=>{
 assert.ok(projectSources.deskReview({prompt:ask}));
 for(const prompt of ['请修改这个协作台的前端','优化这个协作台并直接实现','实现这个协作台的代理权限设置','从不同角度看看这个网页','只设计一个协作台']){
   assert.equal(projectSources.deskReview({prompt}),false,prompt);
 }
 assert.equal(projectSources.deskReview({prompt:ask,parallel:true}),false);
});

test('只读评估的命令使用受限工具，无批准、外部 MCP 或绕过参数',()=>{
 for(const agent of team){
  const {args}=command(agent,'x.exe','brief',[],false,false,{network:true,review:true});
  assert.doesNotMatch(args.join(' '),/dangerously|bypass|--approve-for-me|--add-dir/);
  if(agent==='workbuddy'){assert.equal(args[args.indexOf('--tools')+1],'');assert.ok(args.includes('--strict-mcp-config'))}
  if(agent==='codex'){assert.ok(args.includes('read-only')&&args.includes('shell_tool')&&args.includes('--no-subagents'))}
  if(agent==='antigravity'){assert.ok(args.includes('--sandbox'));assert.match(args.join(' '),/read_file\(\*\)/);assert.match(args.join(' '),/command\(\*\)/)}
 }
});

async function service(t,fn){
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-lens-'));
 const state=join(tmp.path,'.local'),root=join(tmp.path,'project');mkdirSync(root);
 const captured=[];
 const app=await serve({state,port:0,status:()=>Object.fromEntries(team.map(a=>[a,true])),usageRoots:{codex:join(tmp.path,'empty'),agy:join(tmp.path,'empty'),workbuddy:join(tmp.path,'empty')},
 execute:async(agent,prompt,signal,cwd,files,writable,options)=>{
   const info={agent,prompt,signal,cwd,files,writable,options};captured.push(info);
   return fn?fn(info,captured):'核对完成。\nAGENT_DONE';
 }});
 t.after(async()=>{await app.close();tmp.remove()});
 async function api(path,data,fail=false){
  const req=await fetch(app.url+'api/'+path,{signal:AbortSignal.timeout(5000),headers:{'X-Agent-Desk':'local','Content-Type':'application/json'},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
  const result=await req.json();assert.equal(req.ok,!fail,JSON.stringify(result).slice(-300));return result;
 }
 async function complete(task){
  for(let i=0;i<125;i++){
   const now=await api('task/'+task.id);
   if(!['running','queued'].includes(now.status))return now;
   await new Promise(r=>setTimeout(r,20));
  }
  throw Error('任务未结束');
 }
 await api('settings',{enabled:true,maxAuto:3});
 return {api,complete,tmp,state,root,captured};
}

test('复现本机问题，评估只给三份分工证据，并行一次到齐，跳过写入、二次整合与私有目录',async t=>{
 let concurrent=0,peak=0;
 const s=await service(t,async x=>{
   concurrent++;peak=Math.max(peak,concurrent);
   try{
     await new Promise(r=>setTimeout(r,80));
     const source=x.prompt.match(/(?:[a-z-]+\.(?:m?js|css|html)):\d+/)?.[0];
     return source+' · 实测依据及建议 '+x.agent+'\nAGENT_DONE';
   }finally{concurrent--}
 });
 writeFileSync(join(s.root,'sentinel.txt'),'PRIVATE_SENTINEL');
 const started=await s.api('tasks',{agents:team,goal:'project',participation:'smart',strategy:'quality',prompt:ask,workspace:join(homedir(),'Documents','Codex'),network:true});
 const j=await s.complete(started);
 assert.equal(j.deskReview,true);assert.equal(j.goal,'answer');assert.equal(j.status,'done',JSON.stringify(j.messages).slice(-300));
 assert.equal(j.workspace,undefined);assert.equal(j.used,2);
 assert.equal(s.captured.length,3);assert.equal(peak,3);assert.equal(new Set(s.captured.map(x=>x.agent)).size,3);
 for(const x of s.captured){
  assert.equal(x.writable,false);assert.equal(x.options.review,true);assert.equal(x.options.network,false);
  assert.ok(!x.cwd.includes(s.state)&&x.cwd!==s.root);
  assert.doesNotMatch(x.prompt,/PRIVATE_SENTINEL|room\.sqlite|禁止操作文件或调用工具/);
  assert.ok(x.prompt.length<12500);
  assert.match(x.prompt,x.agent==='antigravity'?/(?:index\.html|chat-ui\.css):\d+/:x.agent==='codex'?/(?:broker|permissions)\.mjs:\d+/:/(?:workspace\.js|room\.js|policy\.mjs):\d+/);
  assert.equal(existsSync(x.cwd),false);
 }
 assert.ok(j.runs.every(r=>r.access==='read'));
 assert.ok(j.messages.some(m=>m.kind==='answer'&&team.every(a=>m.text.includes('建议 '+a))));
});

test('评估中途有一人失败，只向缺席者补做，不重扣其他助手',async t=>{
 let failed=false;
 const s=await service(t,async x=>{
   if(x.agent==='antigravity'&&!failed){failed=true;throw Error('模拟一次超时')}
   return x.prompt.match(/[a-z-]+\.(?:m?js|html|css):\d+/)?.[0]+' 可读性检查及建议。\nAGENT_DONE';
 });
 const first=await s.complete(await s.api('tasks',{agents:team,goal:'project',participation:'smart',strategy:'quality',prompt:ask}));
 assert.equal(first.status,'blocked');
 const next=await s.complete(await s.api('resume',{id:first.id}));
 assert.equal(next.status,'done');assert.deepEqual(s.captured.map(x=>x.agent).sort(),['antigravity','antigravity','codex','workbuddy']);
 assert.equal(next.used,3);
});

test('系统只读专员实际取得授权项目摘要，不再只有无工具禁令',async t=>{
 const s=await service(t);
 writeFileSync(join(s.root,'index.html'),'<h1>UI_CASE_712</h1>');
 writeFileSync(join(s.root,'package.json'),'{"name":"API_CASE_388"}');
 writeFileSync(join(s.root,'.env'),'NOT_A_REAL_SECRET_950');
 await s.complete(await s.api('tasks',{workspace:s.root,agents:team,goal:'execute',participation:'team',prompt:'核对界面和项目入口，不需写入'}));
 for(const agent of ['codex','antigravity']){
  const x=s.captured.find(c=>c.agent===agent);
  assert.ok(x);assert.equal(x.writable,false);
  assert.match(x.prompt,agent==='antigravity'?/UI_CASE_712/:/API_CASE_388/);
  assert.doesNotMatch(x.prompt,/NOT_A_REAL_SECRET|禁止操作文件或调用工具/);
 }
});

test('不能让程序数据目录或过宽的工作区直接成为通用开发目录，未发起调用',async t=>{
 const s=await service(t);
 const {homedir}=await import('node:os');
 for(const p of [s.state,homedir()])assert.match((await s.api('tasks',{...solo,workspace:p},true)).error,/范围|数据|目录/);
 assert.equal(s.captured.length,0);
});

test('旧版任务停止后在原 ID 下继续，跳过总目录、旧答复和既有调用，不重复提交',async t=>{
  const workspace=join(homedir(),'Documents','Codex');
  const f=fixture(t,x=>x.prompt.match(/[a-z-]+\.(?:m?js|html|css):\d+/)?.[0]+' 检查。\nAGENT_DONE',{
    builtInReview:path=>path===workspace,
    checkWorkspace:path=>{if(path===workspace)throw Error('不能读取集合目录')}
  });
  const db=new DatabaseSync(f.db);
  const id='stopped-sample';
  const old={id,createdAt:new Date().toISOString(),agents:team,allowed:team,workspace,mode:'team',
    attachments:[],status:'stopped',prompt:ask,owner:team[0],participation:'smart',system:true,
    config:{enabled:true,models:{},efforts:{}},used:3,limit:null,goal:'project',autonomous:true,
    runs:[{agent:'workbuddy',status:'stopped',events:[{detail:'NO_RAW_EVENTS'}]}],
    messages:[{kind:'peerError',text:'NO_RAW_CHAT'}]};
  try{db.prepare('INSERT INTO tasks(id,data) VALUES(?,?)').run(id,JSON.stringify(old))}finally{db.close()}
  const next=f.b.resume(id);
  assert.throws(()=>f.b.resume(id),/无法继续/);
  const j=await f.wait(next);
  assert.equal(j.id,id);assert.equal(j.status,'done');assert.equal(j.used,5);
  assert.equal(j.workspace,undefined);assert.equal(j.reviewRoot,undefined);assert.equal(j.runs.length,4);
  assert.equal(j.messages[0].text,'NO_RAW_CHAT');
  for(const x of f.calls){
    assert.equal(x.workspace,undefined);assert.equal(x.options.review,true);
    assert.doesNotMatch(x.prompt,/NO_RAW|Documents[\\/]Codex/);
  }
  const repeat=await f.wait(f.b.continueTask({id,prompt:'继续'}));
  assert.equal(repeat.status,'done');assert.equal(f.calls.length,3);
});

test('选择了另一份协作台源码时，只评估选中版本，不把目录交给客户端',async t=>{
  const s=await service(t,x=>x.prompt.match(/index\.html:\d+/)?.[0]+' 已检查。\nAGENT_DONE');
  writeFileSync(join(s.root,'index.html'),'<div id="prompt">EXPLICIT_DESK_41</div>');
  writeFileSync(join(s.root,'.env'),'NO_PROJECT_SECRET');
  const job=await s.complete(await s.api('tasks',{agents:['antigravity'],goal:'project',participation:'solo',prompt:ask,workspace:s.root}));
  assert.equal(job.status,'done');assert.equal(s.captured.length,1);
  const [x]=s.captured;assert.equal(x.writable,false);assert.notEqual(x.cwd,s.root);
  assert.match(x.prompt,/EXPLICIT_DESK_41/);assert.doesNotMatch(x.prompt,/NO_PROJECT_SECRET|当前安装版/);
  assert.equal(job.reviewRoot,s.root);assert.equal(job.workspace,undefined);
  const other=join(s.tmp.path,'different');mkdirSync(other);
  const empty=await s.complete(await s.api('tasks',{agents:['antigravity'],goal:'project',participation:'solo',prompt:ask,workspace:other}));
  assert.equal(empty.status,'blocked');assert.equal(s.captured.length,1);
});

test('三人评估达到上限，只能显式追加一个缺项，不重复消耗已完成者',async t=>{
  let down=true;
  const s=await service(t,x=>{
    if(down&&x.agent==='antigravity'){down=false;throw Error('短暂故障')}
    return x.prompt.match(/[a-z-]+\.(?:m?js|css|html):\d+/)?.[0]+' 建议。\nAGENT_DONE';
  });
  await s.api('settings',{enabled:true,maxAuto:2});
  const first=await s.complete(await s.api('tasks',{agents:team,goal:'project',participation:'team',prompt:ask}));
  assert.equal(first.status,'blocked');assert.equal(first.extraNeeded,1);
  await s.api('resume',{id:first.id,extra:2},true);
  assert.equal(s.captured.length,3);
  const retry=await s.complete(await s.api('resume',{id:first.id,extra:1}));
  assert.equal(retry.status,'done');assert.equal(retry.used,3);assert.equal(retry.limit,3);
  assert.deepEqual(s.captured.map(c=>c.agent).sort(),['antigravity','antigravity','codex','workbuddy']);
  assert.equal((await s.api('state')).settings.maxAuto,2);
});
test('权限 API 拒绝旧窗口覆盖，调整权限不修改模型和协作次数',async t=>{
  const s=await service(t);
  const initial=(await s.api('state')).settings;
  const changed=await s.api('access',{access:roles,expectedAccess:initial.access});
  assert.deepEqual(changed,{...initial,access:roles});
  await s.api('access',{access:initial.access,expectedAccess:initial.access},true);
  await s.api('access',{access:{codex:1},expectedAccess:roles},true);
  assert.deepEqual((await s.api('state')).settings,changed);
});

test('直接粘贴会话库目录或文件，也不应绕过项目范围检查',async t=>{
  const s=await service(t);
  const sentinel=join(s.state,'private-data.txt');
  writeFileSync(sentinel,'LOCAL_SECRETS_SENTINEL_852');
  for(const p of [s.state,sentinel,s.tmp.path,homedir()]){
    const job=await s.complete(await s.api('tasks',{...solo,goal:'answer',prompt:'检查资料\n'+p}));
    assert.equal(job.status,'blocked');assert.match(job.waitingFor.question,/范围|私有数据|目录/);
  }
  assert.equal(s.captured.length,0);
  const safe=join(s.root,'summary.txt');
  writeFileSync(safe,'ORDINARY_INPUT_424');
  const j=await s.complete(await s.api('tasks',{...solo,goal:'answer',prompt:'检查资料\n'+safe}));
  assert.equal(j.status,'done');assert.equal(s.captured.length,1);
  assert.match(s.captured[0].prompt,/ORDINARY_INPUT_424/);
  assert.doesNotMatch(s.captured[0].prompt,/LOCAL_SECRETS_SENTINEL/);
});

test('专员等待上限应覆盖实测慢响应，每位独立计时，不因普通预检 90 秒提前结束',async t=>{
  const timeouts=[];
  const original=AbortSignal.timeout;
  t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return original.call(AbortSignal,ms)});
  const f=fixture(t);
  const j=await f.wait(f.b.start({...solo,prompt:'审阅工程结构',agents:team,participation:'team',workspace:f.dir}));
  assert.equal(j.status,'done');
  assert.equal(f.calls.length,3);
  assert.equal(timeouts.filter(n=>n===90000).length,0);
  assert.equal(timeouts.filter(n=>n>240000&&n<=720000).length,2);
});
test('智能调度单一评估默认一人，明确多角度或质量优先时三人，节省时仍一人',async t=>{
 const f=fixture(t,x=>x.prompt.match(/[a-z-]+\.(?:m?js|html|css):\d+/)?.[0]+' 建议。\nAGENT_DONE');
 for(const [prompt,strategy,count] of [['看看这个协作台有哪些可以优化','balanced',1],[ask,'balanced',3],['看看这个协作台有哪些可以优化','quality',3],[ask,'economy',1]]){
   const before=f.calls.length;
   const j=await f.wait(f.b.start({...solo,agents:team,participation:'smart',strategy,prompt}));
   assert.equal(j.status,'done');assert.equal(f.calls.length-before,count);
 }
});

test('授权失败混有超时和成功落盘时不自动重放，不转交给另一个写入者',async t=>{
  for(const reason of ['本次有操作未获授权或已超时。','等待授权 · 客户端审批未通过','approval request failed']){
    const f=fixture(t,(x,calls)=>{
      writeFileSync(join(x.workspace,'before.txt'),'part '+calls.length);
      throw Error(reason);
    });
    const j=await f.wait(f.b.start({...solo,workspace:f.dir}));
    assert.equal(f.calls.length,1);
    assert.equal(j.used,0);
    assert.equal(j.status,'blocked');assert.equal(j.waitingFor.kind,'authorization');
    assert.match(j.waitingFor.question,/授权|审批/);
    assert.equal(readFileSync(join(f.dir,'before.txt'),'utf8'),'part 1');
    assert.ok(j.runs[0].changedBeforeStop.includes('before.txt'));
  }
});

test('授权请求的拒绝、到期、停止、队列已满和不安全内容有不同回执，不回显命令或秘密',async()=>{
 const {createInbox}=await import('./permissions.mjs');
 const inbox=createInbox(150);
 const report=[],record=reason=>report.push(reason);
 const scope={taskId:'a',agent:'antigravity',workspace:'demo',kind:'execute',action:'Get-Date'};
 const live=new AbortController();
 assert.equal(await inbox.request({...scope,action:'api_key=HIDDEN_701'},live.signal,record),false);
 assert.match(report.at(-1)||'',/内容|展示/);
 const answer=inbox.request(scope,live.signal,record);
 const [p]=inbox.list();
 inbox.resolve({id:p.id,taskId:p.taskId,allow:false});
 assert.equal(await answer,false);
 assert.match(report.at(-1),/拒绝/);
 const requests=Array.from({length:12},()=>inbox.request(scope,live.signal,record));
 assert.equal(await inbox.request(scope,live.signal,record),false);
 assert.match(report.at(-1),/已满/);
 live.abort();assert.ok((await Promise.all(requests)).every(x=>x===false));assert.match(report.at(-1),/取消/);
 const expired=inbox.request(scope,new AbortController().signal,record);
 assert.equal(await expired,false);assert.match(report.at(-1),/超时/);
 assert.doesNotMatch(report.join(' '),/HIDDEN_701|Get-Date/);
});

test('未能形成单次授权时提供具体原因，禁止以永久选项回退',async()=>{
 const {decidePermission}=await import('./gravity-attachments.mjs');
 const valid={sessionId:'a',toolCall:{kind:'execute',rawInput:{CommandLine:'Get-Date'}},options:[{kind:'allow_once',optionId:'yes'}]};
 for(const [params,write,pattern] of [[valid,false,/只读/],[{...valid,sessionId:'other'},true,/会话/],[{...valid,options:[{kind:'allow_always',optionId:'yes'}]},true,/单次/]]){
   const reasons=[];
   const r=await decidePermission(params,'a',write,()=>{throw Error('不应询问')},detail=>reasons.push(detail));
   assert.equal(r.outcome,'cancelled');assert.match(reasons[0]??'',pattern);
 }
});

test('评估后只需一个助手追问，@ 指定目标，失败则只恢复这个问题，杜绝整组重跑',async t=>{
  let fail=true;
  const f=fixture(t,(x,calls)=>{
    if(calls.length<=3)return x.prompt.match(/[\w-]+\.(?:m?js|html|css):\d+/)?.[0]+' 原评估参考 '+x.agent+'\nAGENT_DONE';
    if(fail){fail=false;throw Error('服务暂时不可达')}
    return '按现有评估先改权限。\nAGENT_DONE';
  });
  const original=await f.wait(f.b.start({...solo,prompt:ask,agents:team,participation:'team'}));
  assert.equal(original.status,'done');assert.equal(original.used,2);
  const id=original.id;
  assert.throws(()=>f.b.continueTask({id,prompt:'@codex @workbuddy 优先改什么'}),/一位/);
  assert.throws(()=>f.b.continueTask({id,prompt:'核对一下',workspace:f.dir}),/项目|目录/);
  const failed=await f.wait(f.b.continueTask({id,prompt:'@codex 先做哪一项，为什么？'}));
  assert.equal(failed.status,'blocked');assert.equal(f.calls.length,4);assert.equal(f.calls[3].agent,'codex');
  assert.match(f.calls[3].prompt,/原评估参考/);assert.match(f.calls[3].prompt,/先做哪一项/);
  assert.doesNotMatch(f.calls[3].prompt,/function configure\(|function start\(/);
  const answered=await f.wait(f.b.resume(id));
  assert.equal(answered.status,'done');assert.equal(f.calls.length,5);
  assert.equal(answered.used,2);assert.equal(f.calls[4].agent,'codex');assert.equal(f.calls[4].options.review,true);
  assert.equal(f.calls[4].writable,false);assert.equal(f.calls[4].workspace,undefined);
  assert.equal(answered.messages.at(-1).author,'codex');
  const next=await f.wait(f.b.continueTask({id,prompt:'用一句话总结'}));
  assert.equal(next.status,'done');assert.equal(f.calls.length,6);assert.equal(f.calls[5].agent,'workbuddy');
  assert.equal(next.roundStart,5);
  await f.wait(f.b.continueTask({id,prompt:'继续'}));assert.equal(f.calls.length,6);
});

test('内置评估既展示功能入口也展示限制、分支和窄屏实际覆写，不据不完整上下文误判',async()=>{
 const {reviewBrief}=await import('./desk-review.mjs');
 const code=id=>reviewBrief(id,ask,{}).prompt;
 assert.match(code('codex'),/typeof value==='string'/);
 assert.match(code('codex'),/allowWrite\?12:8/);
 assert.match(code('antigravity'),/max-width:\s*455px/);
 assert.match(code('antigravity'),/grid-column:1\/-1/);
 assert.match(code('workbuddy'),/score-=weight/);
 assert.match(code('workbuddy'),/version===settingsRevision/);
 for(const id of team)assert.ok(code(id).length<9500);
});
