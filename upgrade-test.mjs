import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createBroker} from './broker.mjs';
import {choose} from './policy.mjs';
import {command} from './providers.mjs';
import {parseAgy, parseEfforts} from './capabilities.mjs';
import {classify,streamReader,publicText,safeText} from './events.mjs';
import {scanUsage} from './meter-worker.mjs';
const ids=['codex','workbuddy','antigravity'];
const dir=()=>mkdtempSync(join(tmpdir(),'协作 回归-'));
const settings={enabled:true,maxAuto:null};
function setup(t,fn,db=':memory:'){
  const b=createBroker(db,fn,()=>true,undefined,true,x=>x);
  b.configure(settings);t.after(()=>b.close());return b;
}
for(const agent of ids){
  test('独立范围与重试 '+agent,async t=>{
    const calls=[],other=ids.find(id=>id!==agent);
    const b=setup(t,async a=>{
      calls.push(a);
      if(calls.length===1)return 'AGENT_HELP '+JSON.stringify({target:other,reason:'越界',question:'请求越界'});
      if(calls.length===2)throw new Error('网络超时');
      return '已验收。\nAGENT_DONE';
    });
    const job=b.start({agents:[agent],prompt:'检查',participation:'solo'});
    await b.wait(job.id);
    assert.throws(()=>b.continueTask({id:job.id,prompt:'请继续',agents:[other]}),/范围/);
    assert.throws(()=>b.continueTask({id:job.id,prompt:'@'+other+' 继续'}),/范围/);
    await assert.rejects(()=>b.nativeConsult({source:agent,target:other,question:'越界',taskId:job.id}),/绕过/);
    b.continueTask({id:job.id,prompt:'重试'});await b.wait(job.id);
    b.resume(job.id);await b.wait(job.id);
    assert.deepEqual(calls,[agent,agent,agent]);assert.equal(b.task(job.id).status,'done');assert.equal(b.task(job.id).used,0);
  });
  test('任意两人排除 '+agent,async t=>{
    const pair=ids.filter(x=>x!==agent),calls=[];
    const b=setup(t,async a=>{calls.push(a);return a===pair[0]?'已整合。\nAGENT_DONE':'资料齐全'});
    const j=b.start({agents:pair,participation:'team',prompt:'核对资料'});
    await b.wait(j.id);assert.equal(b.task(j.id).status,'done');assert.deepEqual(calls,[pair[1],pair[0]]);
    assert.equal(b.task(j.id).owner,pair[0]);
    assert.throws(()=>b.start({agents:pair,participation:'solo',prompt:'越界'}),/独立/);
  });
}
test('补充、模型与限额快照',async t=>{
 const calls=[];const b=setup(t,async(a,p,s,f,w,write,o)=>{calls.push(o);return '输出\nAGENT_DONE'});
 b.configure({...settings,maxAuto:2,models:{codex:'version1'},efforts:{codex:'high'}});
 const j=b.start({agents:['codex'],prompt:'初始'});
 b.configure({...settings,models:{codex:'version2'}});await b.wait(j.id);
 b.continueTask({id:j.id,prompt:'继续'});await b.wait(j.id);
 assert.deepEqual(calls.map(c=>[c.model,c.effort]),[['version1','high'],['version1','high']]);assert.equal(b.task(j.id).limit,2);
});
test('只读目标拒绝协议编辑，同目录写入互斥',async t=>{
 const path=dir();const b=setup(t,async()=>'AGENT_EDIT {"path":"bad.txt","before":null,"after":"x","final":true}');
 const request={agents:['workbuddy'],prompt:'只读',workspace:path};
 const j=b.start({...request,goal:'answer'});await b.wait(j.id);
 assert.ok(!existsSync(join(path,'bad.txt')));assert.equal(b.task(j.id).status,'blocked');
 const job=b.start(request);assert.throws(()=>b.start({...request,agents:['codex']}),/写入任务/);
 await b.wait(job.id);assert.equal(b.task(job.id).status,'done');
});
test('真实文件与命令证据缺失时不能交付',async t=>{
 const b=setup(t,async()=>'已经全部完成\nAGENT_DONE');
 const job=b.start({agents:['codex'],goal:'project',prompt:'开发应用',workspace:dir()});
 await b.wait(job.id);assert.equal(b.task(job.id).status,'blocked');
});
test('独立无进展停止，无限额度也不能循环',async t=>{
 let n=0;const b=setup(t,async()=>'AGENT_MORE {"question":"继续 '+(++n)+'"}');
 const j=b.start({agents:['workbuddy'],prompt:'继续'});await b.wait(j.id);
 assert.equal(n,2);assert.equal(b.task(j.id).status,'blocked');
});
test('重启停止失效进程，恢复遵守原成员',async t=>{
 const f=join(dir(),'room.sqlite');const seed=new DatabaseSync(f);
 seed.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY,data TEXT)');
 seed.prepare('INSERT INTO tasks VALUES(?,?)').run('x',JSON.stringify({id:'x',status:'running',prompt:'恢复',agents:['codex'],resumeAgents:['antigravity','codex'],messages:[],used:0,limit:null}));
 seed.close();const calls=[];const b=setup(t,async a=>{calls.push(a);return '核实完成\nAGENT_DONE'},f);
 assert.equal(b.task('x').status,'stopped');b.resume('x');await b.wait('x');assert.deepEqual(calls,['codex']);
});
test('调度按复杂度、策略、状态和范围选择',()=>{
 const q=(prompt,goal,strategy,info={})=>choose({prompt,goal,strategy},ids,[],info,true);
 assert.equal(q('列出提纲','answer','quality').agents.length,1);
 assert.deepEqual(q('开发离线网页图表','project','balanced').agents,['codex','antigravity']);
 assert.equal(q('开发离线网页图表','project','balanced').reviewOnly,true);
 assert.equal(q('开发多模块应用','project','quality').agents.length,3);
 assert.equal(q('开发多模块应用','project','economy').agents.length,1);
 assert.ok(!q('开发软件','project','balanced',{codex:{status:'未登录'}}).agents.includes('codex'));
});
test('WorkBuddy 能力分级且不绕过授权，目录按具体模型划分',()=>{
 const opt=(w,n)=>command('workbuddy','codebuddy.exe','x',[],false,w,{network:n}).args;
 for(const [w,n]of [[false,false],[false,true],[true,false],[true,true]]){
   const a=opt(w,n);const tools=a[a.indexOf('--tools')+1].split(',');
   assert.ok(tools.includes('Read'));assert.equal(tools.includes('Write'),w);
   assert.equal(tools.includes('PowerShell'),w);assert.equal(tools.includes('WebSearch'),n);
   assert.ok(!a.includes('--dangerously-skip-permissions'));assert.ok(a.includes('stream-json'));
 }
 assert.deepEqual(parseAgy('gemini-4-neon-low\tLow\ngemini-4-neon-xhigh\tXHigh\nfixed\tFixed'),{'gemini-4-neon':['low','xhigh'],fixed:[]});
});
test('流式公开事件忽略思维原文，处理权限、错误、用量和协议',()=>{
 const events=[];const r=streamReader('workbuddy',e=>events.push(e));
 r.consume({type:'assistant',message:{model:'actual',content:[{type:'thinking',thinking:'private'},{type:'tool_use',id:'i',name:'Read',input:{file_path:'test'}}]}});
 r.consume({type:'user',message:{content:[{type:'tool_result',tool_use_id:'i',content:'denied',is_error:true}]}});
 r.consume({type:'result',permission_denials:[{tool_name:'Read'}],usage:{input_tokens:20,output_tokens:3,cache_read_input_tokens:15}});
 assert.deepEqual(events.map(e=>e.type),['tool','toolError','permission','usage']);assert.equal(r.meta.usage.total,23);assert.equal(r.meta.denied,'Read');
 assert.doesNotMatch(JSON.stringify(events),/private/);
 assert.equal(publicText('结果\nAGENT_WAIT {"question":"x"}'),'结果');
 assert.ok(!safeText('http://127.0.0.1:47339/'+'a'.repeat(48)).includes('aaaa'));
 for(const [msg,text] of [['login','未登录'],['quota','额度不足'],['permission','授权'],['socket','网络异常']])assert.ok(classify(msg).includes(text));
});
test('WorkBuddy 按消息去重、分离缓存和积分，旧计价版本自动重算',async()=>{
 const root=dir(),file=join(root,'usage.sqlite');
 const {mkdirSync}=await import('node:fs');const folder=join(root,'projects','user');mkdirSync(folder,{recursive:true});
 const record=JSON.stringify({id:'1',sessionId:'s',type:'function_call',timestamp:Date.now(),providerData:{messageId:'a',model:'gpt-6.3-astra',rawUsage:{prompt_tokens:120,completion_tokens:40,cached_tokens:100,credit:1.25}}});
 writeFileSync(join(folder,'s.jsonl'),record+'\n'+record+'\n');
 const roots={workbuddy:root,agy:root,codex:root};
 const data=await scanUsage(file,roots);assert.equal(data.rows.length,1);
 const row=data.rows[0];assert.deepEqual(row.slice(5,13),[20,100,0,40,0,0,160,1]);assert.equal(row[15],1.25);
 const db=new DatabaseSync(file);db.exec("UPDATE usage_files_v1 SET version='old',rows='[]'");db.close();
 const after=await scanUsage(file,roots);assert.deepEqual(after.rows,data.rows);
});
test('变化的错误编辑也不能无限重试',async t=>{
 let n=0;
 const b=setup(t,async()=>{if(++n>3)throw Error('未停止');return 'AGENT_EDIT '+JSON.stringify({path:n+'.txt',before:'不存在的内容',after:'x'})});
 const j=b.start({agents:['codex'],workspace:dir(),prompt:'修改文本'});
 await b.wait(j.id);assert.equal(n,2);assert.equal(b.task(j.id).status,'blocked');
});
test('标准授权头与 JSON 均完整隐藏',()=>{
 for(const s of ['Authorization: Bearer opaque-123456','{"authorization":"Basic opaque-123456"}','Bearer opaque-123456']){
   assert.doesNotMatch(safeText(s),/opaque/);
 }
});
test('单次使用官方默认档位不修改原配置',async t=>{
 const b=setup(t,async(a,p,s,f,w,write,o)=>{assert.equal(o.effort,undefined);return '结果\nAGENT_DONE'});
 b.configure({...settings,models:{antigravity:'gemini-4-neon'},efforts:{antigravity:'max'}});
 const j=b.start({agents:['antigravity'],defaultEffort:['antigravity'],prompt:'回答'});await b.wait(j.id);
 assert.equal(b.task(j.id).status,'done');assert.equal(b.settings().efforts.antigravity,'max');
});

test('Antigravity 将独立缓存列纳入总量，并与真实双轮会话索引一致',()=>{
 const r=streamReader('antigravity',()=>{});
 r.consume({event:'result',result:{status:'SUCCESS',usage:{input_tokens:29331,output_tokens:11207,cache_read_tokens:17356,thinking_tokens:9618}}});
 assert.equal(r.meta.usage.total,57894);
 assert.equal(r.meta.usage.input,46687);
 assert.equal(r.meta.usage.cache,17356);
});

test('ACP 必须按所选模型重新核对强度并确认，拒绝无回执或不支持选项',async()=>{
 const {configureAcp}=await import('./gravity-attachments.mjs');
 const session={sessionId:'test',configOptions:[{id:'model',currentValue:'a',options:[{value:'a'},{value:'b'}]}]};
 const options=[{id:'model',currentValue:'b'},{id:'thought_level',currentValue:'high',options:[{value:'low'}]}];
 const log=[];
 const mock=async(method,p)=>{assert.equal(method,'session/set_config_option');log.push(p.value);
 return {configOptions:options.map(o=>o.id===p.configId?{...o,currentValue:p.value}:o)}};
 assert.deepEqual(await configureAcp(session,mock,{model:'b',effort:'low'}),{model:'b',actualEffort:'low'});
 assert.deepEqual(log,['b','low']);
 await assert.rejects(configureAcp(session,mock,{model:'b',effort:'max'}),/不支持/);
 await assert.rejects(configureAcp(session,async()=>({}),{model:'b'}),/未确认/);
});

test('目录列表不能替代成功的工程运行证据',async t=>{
 const b=setup(t,async(a,p,s,f,path,w,o)=>{
  writeFileSync(join(path,'app.js'),'console.log(1)');
  o.onEvent({type:'tool',tool:'command_execution',ref:'x',detail:'Get-ChildItem'});
  o.onEvent({type:'result',tool:'command_execution',ref:'x',detail:'app.js'});
  return '完成\nAGENT_DONE';
 });
 const j=b.start({agents:['codex'],workspace:dir(),goal:'project',prompt:'开发网页'});
 await b.wait(j.id);assert.equal(b.task(j.id).status,'blocked');
});

test('动态推理档位保留 ultra 并原样透传，不以 max 冒充且拒绝非法档位',async t=>{
 assert.deepEqual(
   parseEfforts([{effort:'low'},{reasoningEffort:'high'},{effort:'xhigh'},{effort:'max'},{effort:'ultra'},'ultra','bad value',null]),
   ['low','high','xhigh','max','ultra']
 );
 assert.deepEqual(
   parseAgy('gemini-4-neon-xhigh\tXHigh\ngemini-4-neon-ultra\tUltra\n'),
   {'gemini-4-neon':['xhigh','ultra']}
 );
 const codexCmd=command('codex','codex','查询',[],false,false,{model:'gpt-6.3-astra',effort:'ultra'});
 assert.ok(codexCmd.args.includes('model_reasoning_effort=ultra'));
 assert.ok(!codexCmd.args.includes('model_reasoning_effort=max'));
 const calls=[];
 const b=createBroker(':memory:',async(a,p,s,f,w,write,o)=>{calls.push(o);return '完成\nAGENT_DONE'},()=>true,undefined,true,x=>x,()=>({
   codex:{status:'可用',models:{'gpt-6.3-astra':['low','medium','high','xhigh','max','ultra','turbo_custom']}}
 }));
 t.after(()=>b.close());
 b.configure({...settings,models:{codex:'gpt-6.3-astra'},efforts:{codex:'ultra'}});
 assert.equal(b.settings().efforts.codex,'ultra');
 const j=b.start({agents:['codex'],prompt:'使用 ultra 档位'});
 await b.wait(j.id);
 assert.deepEqual(calls.map(c=>[c.model,c.effort]),[['gpt-6.3-astra','ultra']]);
 b.configure({...settings,models:{codex:'gpt-6.3-astra'},efforts:{codex:'turbo_custom'}});
 assert.equal(b.settings().efforts.codex,'turbo_custom');
 assert.throws(()=>b.configure({...settings,efforts:{codex:'unknown_tier'}}),/不支持的推理强度/);
});

test('某型号的档位字段损坏不应使整个客户端的模型探测崩溃',async()=>{
 const {parseEfforts}=await import('./capabilities.mjs');
 for(const bad of ['ultra',{},1,null])assert.deepEqual(parseEfforts(bad),[]);
 assert.deepEqual(parseEfforts([null,{value:'ultra'},'max','bad effort','ultra']),['ultra','max']);
});
