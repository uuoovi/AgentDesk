import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {command} from './providers.mjs';
import {localCatalog} from './capabilities.mjs';
import {createBroker} from './broker.mjs';
import {serve} from './server.mjs';
import * as acp from './gravity-attachments.mjs';
const mockCommand='Get-ChildItem -Force | Select-Object Name, Length, Mode | Format-Table -AutoSize';
const permission={sessionId:'a',toolCall:{kind:'execute',title:'description',rawInput:{CommandLine:mockCommand}},options:[
 {kind:'allow_always',optionId:'never-use'},{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'reject'}
]};
const scope={taskId:'demo',agent:'antigravity',workspace:'local',action:mockCommand,kind:'execute'};

test('选择原生自动审查，保留只读和工具边界，不绕过审批',()=>{
 for(const [agent,option,reg,readonly] of [['antigravity','--mode','auto','plan'],['workbuddy','--permission-mode','auto','default']]){
   for(const value of [true,false,'true']){
     const args=command(agent,'cli','test',[],false,value,{cwd:'here'}).args;
     assert.equal(args[args.indexOf(option)+1],value===true?reg:readonly);
     assert.doesNotMatch(args.join(' '),/dangerously|bypass|skip-permissions|allow-all/i);
     if(agent==='antigravity'&&value===true)assert.ok(args.includes('--sandbox'));
     if(agent==='workbuddy')assert.equal(args[args.indexOf('--tools')+1].includes('PowerShell'),value===true);
   }
 }
 const c=command('codex','cli','test',[],false,true,{cwd:'here',effort:'ultra'}).args;
 assert.ok(c.includes('--approve-for-me'));
 assert.ok(c.includes('model_reasoning_effort=ultra'));
 assert.ok(!c.includes('--ignore-user-config'));
 assert.ok(!c.some(t=>/dangerously|danger-full-access/.test(t)));
});
test('原生能力表、偏好与命令保持 ultra，不能给其他模型虚构该档位',()=>{
 const dir=mkdtempDisposableSync(join(tmpdir(),'desk-level-'));
 const old=process.env.CODEX_HOME;
 const broker=createBroker(':memory:',()=>{},()=>true);
 try{
   process.env.CODEX_HOME=dir.path;
   writeFileSync(join(dir.path,'models_cache.json'),JSON.stringify({models:[
     {slug:'gpt-6.3-astra',supported_reasoning_levels:[{effort:'max'},{effort:'ultra'},{effort:'ultra'}]},
     {slug:'other',supported_reasoning_levels:['low']}
   ]}));
   const catalog=localCatalog().codex;
   assert.deepEqual(catalog['gpt-6.3-astra'],['max','ultra']);assert.deepEqual(catalog.other,['low']);
   broker.configure({enabled:true,maxAuto:1,models:{codex:'gpt-6.3-astra'},efforts:{codex:'ultra'}});
   assert.equal(broker.settings().efforts.codex,'ultra');
 }finally{if(old===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=old;broker.close();dir.remove()}
});
test('ACP 根据会话声明选择安全模式，缺少只读或写入审查能力则停止',()=>{
 const pick=(xs,w)=>acp.chooseMode({modes:{availableModes:xs.map(id=>({id}))}},w);
 assert.equal(pick(['accept-edits','auto','plan'],true),'auto');
 assert.equal(pick(['accept-edits','plan'],true),'accept-edits');
 assert.equal(pick(['auto','plan'],'true'),'plan');
 assert.throws(()=>pick(['auto'],false),/只读/);
 assert.throws(()=>pick(['always'],true),/模式/);
});
test('ACP 只转交当前会话的单次请求，显示完整实际命令且不接受笼统允许',async()=>{
 let decisions=0;
 const decide=async d=>{++decisions;assert.equal(d.action,mockCommand);return true};
 const ask=(p,w=true,f=decide)=>acp.decidePermission(p,'a',w,f);
 assert.deepEqual(await ask(permission),{outcome:'selected',optionId:'once'});
 assert.deepEqual(await ask(permission,true,async()=>false),{outcome:'selected',optionId:'reject'});
 for(const p of [
   {...permission,sessionId:'other'}, {...permission,options:permission.options.slice(0,1)},
   {...permission,toolCall:{kind:'execute',title:mockCommand,rawInput:{}}},
   ...['a'.repeat(6000),'api_key=confidential','echo \u202etest','\x1b[1m'].map(CommandLine=>({...permission,toolCall:{kind:'execute',rawInput:{CommandLine}}}))
 ])assert.notEqual((await ask(p)).optionId,'once');
 assert.notEqual((await ask(permission,false)).optionId,'once');
 assert.notEqual((await ask(permission,true,async()=>'true')).optionId,'once');
 assert.equal(decisions,1);
});
test('一次授权与对应任务绑定，过期、停止、重放和非布尔输入不可放行',async()=>{
 const {createInbox}=await import('./permissions.mjs');
 const inbox=createInbox(75),controller=new AbortController();
 const answer=inbox.request(scope,controller.signal);
 const [p]=inbox.list();assert.equal(p.action,mockCommand);
 assert.throws(()=>inbox.resolve({id:p.id,taskId:'other',allow:true}));
 assert.throws(()=>inbox.resolve({...p,allow:'true'}));
 inbox.resolve({id:p.id,taskId:p.taskId,allow:true});assert.equal(await answer,true);
 assert.throws(()=>inbox.resolve({...p,allow:true}));
 const next=inbox.request(scope,controller.signal);controller.abort();assert.equal(await next,false);
 assert.equal(inbox.list().length,0);
 const expired=inbox.request(scope,new AbortController().signal);
 await wait(100);assert.equal(await expired,false);assert.equal(inbox.list().length,0);
});
test('真实本机 API 只为可写工作区提供一次授权，不能跨来源、跨任务或重放',async t=>{
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-consent-'));
 // The project must not contain the live conversation store.
 const store=mkdtempDisposableSync(join(tmpdir(),'desk-consent-data-'));
 const rights=[];
 const desk=await serve({state:join(store.path,'state'),port:0,status:()=>({antigravity:true}),usageRoots:{codex:join(tmp.path,'empty')},
   execute:async(agent,prompt,signal,cwd,files,write,opts)=>{
     rights.push(await opts.requestPermission({action:mockCommand,kind:'execute'},signal));return '已检查。';
   }});
 t.after(async()=>{await desk.close();tmp.remove();store.remove()});
 const send=async(path,data,headers={})=>fetch(desk.url+'api/'+path,{headers:{'x-agent-desk':'local','content-type':'application/json',...headers},
   signal:AbortSignal.timeout(4000),method:data?'POST':'GET',body:data&&JSON.stringify(data)});
 async function api(path,data){const r=await send(path,data);const out=await r.json();assert.ok(r.ok,out.error);return out}
 const parent=await send('tasks',{goal:'execute',agents:['antigravity'],participation:'solo',prompt:'列出目录',workspace:store.path});
 assert.equal(parent.status,400);assert.match((await parent.json()).error,/私有数据/);assert.deepEqual(rights,[]);
 const start=goal=>api('tasks',{goal,agents:['antigravity'],participation:'solo',prompt:'列出目录',workspace:tmp.path});
 const active=await start('execute');let p;
 for(let i=0;i<50&&!p;i++){p=(await api('state')).pendingPermissions?.[0];if(!p)await wait(25)}
 assert.ok(p);assert.equal(p.taskId,active.id);assert.equal(p.workspace,tmp.path);
 const body={id:p.id,taskId:p.taskId,allow:true};
 assert.equal((await send('permission',body,{origin:'https://example.org'})).status,403);
 assert.equal((await send('permission',body,{'x-agent-desk':'invalid'})).status,403);
 assert.equal((await send('permission',{...body,taskId:'wrong'})).status,400);
 assert.equal((await api('permission',body)).ok,true);assert.equal((await send('permission',body)).status,400);
 await start('answer');for(let i=0;i<40&&rights.length<2;i++)await wait(25);
 assert.deepEqual(rights,[true,false]);assert.deepEqual((await api('state')).pendingPermissions,[]);
});

test('停止 ACP 后，已启动的长命令不会继续写入原项目',{skip:process.platform!=='win32'},async()=>{
 const {existsSync}=await import('node:fs');
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-stop-'));
 const script="require('node:fs').writeFileSync('ready','1');setTimeout(()=>require('node:fs').writeFileSync('late','1'),1300)";
 writeFileSync(join(tmp.path,'acp'),[
   "const {spawn}=require('node:child_process');",
   "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
   "const {id,method}=JSON.parse(line);if(method==='session/prompt'){",
   "spawn(process.execPath,['-e',"+JSON.stringify(script)+"],{stdio:'ignore',windowsHide:true,detached:true});return}",
   "const result=method==='session/new'?{sessionId:'s',modes:{availableModes:[{id:'auto'}]}}:{};",
   "console.log(JSON.stringify({id,result}));});"
 ].join('\n'));
 const ctrl=new AbortController();
 const pending=assert.rejects(acp.gravityAttachmentReply(process.execPath,tmp.path,'demo',[],AbortSignal.any([ctrl.signal,AbortSignal.timeout(6500)]),process.env,true),/abort|停止/i);
 try{
   for(let i=0;i<160&&!existsSync(join(tmp.path,'ready'));i++)await wait(25);
   assert.ok(existsSync(join(tmp.path,'ready')),'未运行测试子进程');
   ctrl.abort(new Error('停止'));await pending;await wait(1600);
   assert.equal(existsSync(join(tmp.path,'late')),false,'停止后仍发生延迟写入');
 }finally{ctrl.abort();await pending;tmp.remove()}
});

test('Windows 只在本机默认沙箱启动失败且官方同级 MXC 通过时选用它，不能因策略或权限拒绝切换',async()=>{
 const {chooseCodexSandbox}=await import('./permissions.mjs');
 for(const write of [true,false]){
   const steps=[],events=[];
   const probe=async (mode,profile)=>{steps.push([mode,profile]);return mode==='default'?{ok:false,reason:'app runtime provisioning service is unavailable; refusing helper fallback'}:{ok:true}};
   const chosen=await chooseCodexSandbox(probe,write,e=>events.push(e));
   assert.equal(chosen,'mxc');assert.equal(steps.length,2);
   assert.deepEqual(steps.map(x=>x[1]),Array(2).fill(write?':workspace':':read-only'));
   assert.match(events.at(-1).detail,/MXC/);
   const args=command('codex','codex','review',[],false,write,{cwd:'work',sandboxImpl:chosen}).args;
   assert.ok(args.includes('windows.sandbox=mxc'));assert.equal(args.includes('read-only'),!write);
   assert.equal(args.includes('--approve-for-me'),write);
   assert.ok(!args.includes('danger-full-access'));
   assert.ok(!command('codex','codex','test',[],false,write,{sandboxImpl:'danger-full-access'}).args.includes('danger-full-access'));
 }
 for(const reason of ['', 'Permission denied by administrator', 'unsupported argument', 'File not found']){
   let calls=0;
   const selected=await chooseCodexSandbox(async()=>{calls++;return {ok:!reason,reason}},true,()=>{});
   assert.equal(calls,1);assert.equal(selected,undefined);
 }
 const log=[];
 assert.equal(await chooseCodexSandbox(async()=>({ok:false,reason:'app runtime provisioning service is unavailable'}),false,x=>log.push(x)),undefined);
 assert.ok(log.some(x=>x.type==='warning'));
});

test('ACP 命令回执保留退出码与核验命令，不把非零退出和仅有标题当成验证成功',async()=>{
 const {checkRecorder}=await import('./events.mjs');
 const run={},record=checkRecorder(run);
 const start={sessionUpdate:'tool_call',kind:'execute',status:'in_progress',title:'执行检查',rawInput:{CommandLine:'node --test'}};
 const end={sessionUpdate:'tool_call_update',kind:'execute',status:'completed'};
 for(const code of [1,0]){
   const ref=String(code);
   let event=acp.toolEvent({...start,toolCallId:ref});record(event);
   assert.equal(event.detail,'node --test');assert.equal(event.tool,'run_command');
   event=acp.toolEvent({...end,toolCallId:ref,rawOutput:{output:'api_key=SECRET\nok',exit_code:code}});record(event);
   assert.equal(event.exitCode,code);assert.equal(event.type,code?'toolError':'result');
   assert.doesNotMatch(event.detail,/SECRET/);
 }
 record(acp.toolEvent({...start,rawInput:{},title:'node --test',toolCallId:'other'}));
 record(acp.toolEvent({...end,rawOutput:{exit_code:0},toolCallId:'other'}));
 assert.equal(run.checks.length,1);assert.equal(run.checks[0].exitCode,0);
 const e=acp.toolEvent({kind:'read',status:'completed',title:'file',rawOutput:{output:'unrelated private text'}});
 assert.doesNotMatch(e.detail,/private text/);
});

test('活跃的 ACP 任务按有效进展更新空闲计时，仍受总时限、用户停止与结束清理约束',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const clock=t.mock.timers, parent=new AbortController();
  const active=acp.acpDeadline(parent.signal,100,320);
  for(const type of ['text','tool','result']){
    clock.tick(90);active.note({type,detail:'有效进展'});
    assert.equal(active.signal.aborted,false);
  }
  clock.tick(50);assert.match(active.signal.reason.message,/总时限/);
  const stalled=acp.acpDeadline(parent.signal,100,320);
  clock.tick(80);stalled.note({type:'progress',detail:'心跳'});stalled.note({type:'text',detail:' '});
  clock.tick(20);assert.match(stalled.signal.reason.message,/无新增/);
  const stopped=acp.acpDeadline(parent.signal,100,320);
  const done=acp.acpDeadline(new AbortController().signal,100,320);
  done.close();done.note({type:'result'});parent.abort(Error('停止'));
  assert.equal(stopped.signal.reason.message,'停止');
  clock.tick(500);assert.equal(done.signal.aborted,false);
});

test('Windows 任务容器保留参数、输入输出、环境和真实退出码，主进程先退也清理后台子命令',{skip:process.platform!=='win32'},async()=>{
  const {existsSync}=await import('node:fs');
  const {spawnClient}=await import('./permissions.mjs');
  const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-job-'));
  try{
    const argv=['文件 夹','a"b','d:\\a b\\','', '汉字\n多行 & |'];
    const program=[
      "const fs=require('node:fs'),{spawn}=require('node:child_process');",
      "const code=\"const fs=require('node:fs');fs.writeFileSync('child','1');setTimeout(()=>fs.writeFileSync('late','1'),800)\";",
      "const p=spawn(process.execPath,['-e',code],{stdio:'ignore',windowsHide:true,detached:true});p.unref();",
      "const text=fs.readFileSync(0,'utf8');console.log(JSON.stringify({argv:process.argv.slice(1),text,mark:process.env.DESK_CASE}));",
      "console.error('receipt');let n=0;const t=setInterval(()=>{if(fs.existsSync('child')||++n>180){clearInterval(t);process.exitCode=17}},20);"
    ].join('\n');
    const child=spawnClient(process.execPath,['-e',program,...argv],{cwd:tmp.path,env:{...process.env,DESK_CASE:'测试'},stdio:'pipe',windowsHide:true});
    let out='',err='';
    child.stdout.setEncoding('utf8').on('data',part=>out+=part);
    child.stderr.setEncoding('utf8').on('data',part=>err+=part);
    const close=new Promise((res,rej)=>{child.once('close',res);child.once('error',rej)});
    child.stdin.end('验证回读');
    assert.equal(await close,17,err);
    assert.equal(err.trim(),'receipt');
    assert.deepEqual(JSON.parse(out),{argv,text:'验证回读',mark:'测试'});
    assert.equal(existsSync(join(tmp.path,'child')),true);
    await wait(1000);assert.equal(existsSync(join(tmp.path,'late')),false);
  }finally{tmp.remove()}
});

test('ACP 大模块完整交给补丁校验，公开流不显示源代码，普通消息仍脱敏和限长',async t=>{
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-module-acp-'));
 t.after(()=>tmp.remove());
 const raw='AGENT_PATCH room.js\nconst label="api_key=DEMO_MARK";\nAGENT_WITH\n//'+ '长'.repeat(41500)+'\nAGENT_END_PATCH\n说明\nAGENT_DONE';
 writeFileSync(join(tmp.path,'acp'),[
  'const text='+JSON.stringify(raw)+';',
  "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
  "const {id,method}=JSON.parse(line);let result={};",
  "if(method==='session/new')result={sessionId:'session',modes:{availableModes:[{id:'auto'}],currentModeId:'auto'}};",
  "if(method==='session/prompt'){for(const content of [text.slice(0,20000),text.slice(20000)])console.log(JSON.stringify({method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:content}}}}));result.stopReason='end_turn'}",
  "console.log(JSON.stringify({id,result}));});"
 ].join('\n'));
 const events=[];
 const ask=fileSubmission=>acp.gravityAttachmentReply(process.execPath,tmp.path,'demo',[],AbortSignal.timeout(5500),process.env,true,{fileSubmission,onEvent:e=>events.push(e)});
 const reply=await ask(true);
 assert.equal(reply.moduleResponse?.length,raw.length);
 assert.ok(reply.moduleResponse===raw);
 assert.ok(!events.some(e=>e.type==='text'||e.detail?.includes('AGENT_PATCH')));
 assert.ok(events.some(e=>e.type==='progress'&&e.detail.includes('字符')));
 assert.doesNotMatch(reply.text,/DEMO_MARK/);
 const normal=await ask(false);
 assert.equal(normal.moduleResponse,undefined);assert.ok(normal.text.length<=40000);
 assert.doesNotMatch(normal.text,/DEMO_MARK/);
});
test('并行成员禁止 Codex 内部再派模型，单人项目和访问权限不变',()=>{
 const args=extra=>command('codex','cli','abc',[],false,true,{cwd:'here',model:'gpt-5.4',...extra}).args;
 const normal=args({}),parallel=args({parallelMember:true});
 assert.ok(parallel.includes('--no-subagents'));
 assert.ok(parallel.some((a,i)=>a==='--disable'&&parallel[i+1]==='multi_agent_v2'));
 assert.deepEqual(parallel.filter(a=>!['--no-subagents','--disable','multi_agent_v2'].includes(a)),normal);
 assert.deepEqual(args({parallelMember:'false'}),normal);
 assert.ok(!normal.includes('--no-subagents'));
 assert.ok(args({review:true}).includes('--no-subagents'));
});
test('Windows 协作台宿主意外退出，已运行的模拟客户端不能再延迟写入',{skip:process.platform!=='win32'},async t=>{
 const {spawn}=await import('node:child_process');
 const {existsSync}=await import('node:fs');
 const {once}=await import('node:events');
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-host-stop-'));
 t.after(()=>tmp.remove());
 const client="const f=require('node:fs');f.writeFileSync('ready','1');setTimeout(()=>f.writeFileSync('late','1'),1200)";
 const host=[
   "import {spawnClient} from "+JSON.stringify(new URL('./permissions.mjs',import.meta.url).href)+";",
   "import {existsSync} from 'node:fs';",
   "const c=spawnClient(process.execPath,['-e',"+JSON.stringify(client)+"],{cwd:process.cwd(),env:process.env,stdio:'pipe',windowsHide:true});",
   "c.on('error',e=>{console.error(e);process.exit(2)});",
   "const check=setInterval(()=>{if(existsSync('ready'))process.exit(21)},10);",
   "setTimeout(()=>process.exit(3),4600);"
 ].join('\n');
 const owner=spawn(process.execPath,['--input-type=module','-e',host],{cwd:tmp.path,windowsHide:true,stdio:'ignore',timeout:6000});
 const [code]=await once(owner,'close',{signal:AbortSignal.timeout(7800)});
 assert.equal(code,21);assert.ok(existsSync(join(tmp.path,'ready')));await wait(1600);
 assert.equal(existsSync(join(tmp.path,'late')),false,'宿主退出后仍有未结束的计费进程');
});
test('停止信号发出时立即请求结束 ACP 进程，不排到下一轮事件循环',{skip:process.platform!=='win32'},async t=>{
 const {ChildProcess}=await import('node:child_process');
 const {existsSync}=await import('node:fs');
 const tmp=mkdtempDisposableSync(join(tmpdir(),'desk-fast-cancel-'));
 t.after(()=>tmp.remove());
 const orig=ChildProcess.prototype.kill;let requested=0;
 t.mock.method(ChildProcess.prototype,'kill',function(...args){requested++;return orig.apply(this,args)});
 writeFileSync(join(tmp.path,'acp'),"require('node:fs').writeFileSync('up','1');process.stdin.resume();");
 const ctrl=new AbortController();
 const pending=assert.rejects(acp.gravityAttachmentReply(process.execPath,tmp.path,'test',[],AbortSignal.any([ctrl.signal,AbortSignal.timeout(5500)]),process.env,true),/停止/);
 try{
   for(let i=0;i<150&&!existsSync(join(tmp.path,'up'));i++)await wait(25);
   assert.ok(existsSync(join(tmp.path,'up')));
   ctrl.abort(Error('停止'));assert.equal(requested,1);
 }finally{ctrl.abort();await pending}
 assert.equal(requested,1);
});
