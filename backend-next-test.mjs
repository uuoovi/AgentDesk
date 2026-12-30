import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { command } from './providers.mjs';
import { createBroker, readReply } from './broker.mjs';
const agents = ['codex','workbuddy','antigravity'];
const modules = agents.map(agent=>({agent,title:'独立模块 '+agent,brief:'交付 '+agent+'.txt',files:[agent+'.txt']}));
function setup(t, run, hooks = {}) {
  const workspace = mkdtempSync(join(tmpdir(),'desk-next-backend-'));
  const broker = createBroker(':memory:',run,()=>true,undefined,true,v=>v,undefined,hooks);
  broker.configure({ enabled:true, maxAuto:null });
  t.after(async()=>{
    broker.stopAll();
    await broker.waitAll();
    broker.close();
    assert.equal(dirname(resolve(workspace)),resolve(tmpdir()));
    assert.match(basename(workspace),/^desk-next-backend-\w+$/);
    rmSync(workspace,{recursive:true,force:true,maxRetries:3});
  });
  const input={agents,workspace,goal:'project',participation:'team',parallel:true,delegate:false,prompt:'按约定开发三个互不重叠的模块',modules};
  const runTask=async(payload={})=>{
    const {id}=broker.start({...input,...payload});
    await broker.wait(id);
    return broker.task(id);
  };
  return {broker,workspace,runTask,input};
}

test('delegated file access requires a literal true',()=>{
  for(const writable of ['false',1,{},false,true]){
    const job={writable,target:'workbuddy',title:'报告',question:'写报告',acceptance:'实际验收'};
    assert.equal(readReply('AGENT_TEAM '+JSON.stringify({jobs:[job]})).team[0].writable,writable===true);
  }
});

test('writable only accepts literal true and codex read-only keeps user config', () => {
  const read = command('codex', 'codex', 'x', [], false, 1, { cwd: 'C:/project' });
  assert.ok(read.args.includes('--sandbox'));
  assert.ok(!read.args.includes('--ignore-user-config'));
  const write = command('codex', 'codex', 'x', [], false, true, { cwd: 'C:/project' });
  assert.ok(write.args.includes('--approve-for-me'));
});

test('parallel team invokes three assigned modules concurrently in distinct workspaces', async t => {
  const started = [];
  const gate=Promise.withResolvers();
  let checks=0;
  const {workspace:root,runTask}=setup(t,async(agent,prompt,signal,files,workspace,writable,options)=>{
    started.push({agent,workspace,writable,prompt,time:Date.now()});
    if(started.length===3)gate.resolve();
    const timer=setTimeout(()=>gate.reject(new Error('三人没有并行启动')),2200);
    try{await gate.promise}finally{clearTimeout(timer)}
    assert.ok(options.taskId);
    assert.equal(options.goal,'project');
    assert.match(prompt,new RegExp('交付 '+agent+'\\.txt'));
    assert.equal(readFileSync(join(workspace,'shared.md'),'utf8'),'INPUT');
    writeFileSync(join(workspace,agent+'.txt'),agent);
    return agent+' 已生成并自测\nAGENT_DONE';
  },{verifyProject:async({workspace,modules,parallel})=>{
    assert.equal(workspace,root);
    assert.equal(parallel,true);
    assert.equal(modules.length,3);
    for(const agent of agents)assert.equal(readFileSync(join(workspace,agent+'.txt'),'utf8'),agent);
    checks++;
    return {passed:true,summary:'三个输出回读、交叉检查通过'};
  }});
  writeFileSync(join(root,'shared.md'),'INPUT');
  const task=await runTask();
  assert.equal(started.length,3);
  assert.equal(new Set(started.map(x=>x.workspace)).size,3);
  assert.ok(started.every(x=>x.workspace!==root&&x.writable));
  assert.ok(Math.max(...started.map(s=>s.time))-Math.min(...started.map(s=>s.time))<1000);
  assert.equal(task.status,'done',JSON.stringify(task.messages));
  assert.equal(task.runs.length,3);
  assert.ok(task.runs.every(r=>r.status==='done'));
  assert.ok(task.modules.every(m=>m.status==='done'&&m.files.includes(m.agent+'.txt')));
  assert.equal(checks,1);
  assert.ok(task.messages.some(m=>m.kind==='answer'&&agents.every(a=>m.text.includes(a+'.txt'))));
});

test('parallel conflict blocks merge instead of claiming success', async t => {
  const {workspace:root,runTask}=setup(t,async (agent, prompt, signal, files, workspace) => {
    writeFileSync(join(workspace, 'shared.txt'), agent);
    return agent+' wrote shared.txt\nAGENT_DONE';
  });
  writeFileSync(join(root,'shared.txt'),'base');
  const task=await runTask({modules:undefined});
  assert.equal(task.status,'blocked');
  assert.match(task.messages.at(-1).text,/冲突/);
  assert.equal(readFileSync(join(root,'shared.txt'),'utf8'),'base');
});

for(const failure of ['unverified','empty','rejected','out of scope','external edit','deletion','follow-up','cancel']){
  test('atomic merge rejects '+failure,async t=>{
    const {broker,workspace:root,runTask}=setup(t,async(agent,prompt,signal,files,workspace,writable,options)=>{
      if(agent==='codex'){
        if(failure==='external edit')writeFileSync(join(root,'codex.txt'),'external');
        if(failure==='empty')return '全部完成\nAGENT_DONE';
        if(failure==='out of scope')writeFileSync(join(workspace,'unassigned.txt'),'x');
        if(failure==='deletion')rmSync(join(workspace,'codex.txt'));
        if(failure==='follow-up')broker.continueTask({id:options.taskId,prompt:'还有另一项新需求'});
        if(failure==='cancel')broker.stop(options.taskId);
      }
      if(agent!=='codex'||failure!=='deletion')writeFileSync(join(workspace,agent+'.txt'),agent);
      if(agent==='codex'&&failure==='rejected')return 'AGENT_BLOCKED {"question":"没有权限"}';
      return agent+' 实际完成\nAGENT_DONE';
    });
    writeFileSync(join(root,'codex.txt'),'original');
    const result=await runTask();
    assert.equal(result.status,failure==='cancel'?'stopped':'blocked',JSON.stringify(result.messages));
    if(failure!=='unverified'){
      assert.equal(readFileSync(join(root,'codex.txt'),'utf8'),failure==='external edit'?'external':'original');
      assert.equal(existsSync(join(root,'workbuddy.txt')),false);
    }
  });
}

test('single benchmark uses one CLI and external verifier alone',async t=>{
  let runs=0,checks=0;
  const {runTask}=setup(t,async(agent,p,s,f,w)=>{
    runs++;
    writeFileSync(join(w,'implementation.js'),'export default 1;');
    return '已实现\nAGENT_DONE';
  },{verifyProject:async({workspace,parallel})=>{
    checks++; assert.equal(parallel,false);
    assert.equal(readFileSync(join(workspace,'implementation.js'),'utf8'),'export default 1;');
    return {passed:true,summary:'独立检查通过'};
  }});
  const task=await runTask({agents:['codex'],participation:'solo',parallel:false,modules:undefined});
  assert.equal(task.status,'done',JSON.stringify(task.messages));
  assert.equal(runs,1); assert.equal(checks,1);
});

test('lead starts while two read-only system preflights are in flight',async t=>{
  const lead=Promise.withResolvers(),peers=[];
  const {runTask}=setup(t,async(agent,p,s,f,w,writable)=>{
    if(agent==='codex'){lead.resolve();return '执行完成\nAGENT_DONE'}
    assert.equal(writable,false);
    const timer=setTimeout(()=>lead.reject(new Error('预检阻塞了主助手')),1000);
    try{await lead.promise;peers.push(agent)}finally{clearTimeout(timer)}
    return '已完成检查';
  });
  const task=await runTask({goal:'execute',parallel:false,modules:undefined});
  assert.equal(task.status,'done');
  assert.deepEqual(peers.sort(),agents.slice(1).sort());
});

test('unavailable assistant cannot strand a resumed task in the queue',async()=>{
  let online=true;
  const broker=createBroker(':memory:',async()=>{throw new Error('未连接')},()=>online);
  try{
    const {id}=broker.start({agents:['codex'],prompt:'恢复'});
    await broker.wait(id);
    const before=broker.task(id);
    assert.equal(before.status,'failed');
    online=false;
    assert.throws(()=>broker.resume(id),/未连接/);
    assert.deepEqual(broker.task(id),before);
  }finally{broker.close()}
});

test('shutdown reaches a running task older than 300 entries and drains the provider queue',async()=>{
  const gate=Promise.withResolvers();
  const broker=createBroker(':memory:',async(a,p,s)=>{
    if(a==='codex'){
      gate.resolve();
      await new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason),{once:true}));
    }
    return 'ok\nAGENT_DONE';
  },()=>true);
  try {
    const {id}=broker.start({agents:['codex'],prompt:'keep alive'});
    await gate.promise;
    for(let i=0;i<301;i++)await broker.wait(broker.start({agents:['workbuddy'],prompt:'done '+i}).id);
    assert.equal(broker.list().length,302);
    assert.equal(broker.stopAll(),1);
    await broker.waitAll();
    assert.equal(broker.task(id).status,'stopped');
  }finally{broker.stopAll();await broker.waitAll();broker.close()}
});

test('native caller cancellation stops the provider and rejects the request',async()=>{
  const gate=Promise.withResolvers(),controller=new AbortController();
  const broker=createBroker(':memory:',async(a,p,s)=>{
    gate.resolve();
    await new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason),{once:true}));
  },()=>true);
  try {
    broker.configure({enabled:true,maxAuto:null});
    const native=broker.nativeConsult({source:'codex',target:'workbuddy',taskId:'disconnect',question:'check'},controller.signal);
    await gate.promise;
    controller.abort(new Error('连接断开'));
    await assert.rejects(native,/连接断开/);
    await broker.waitAll();
    assert.equal(broker.task('mcp:codex:disconnect').status,'stopped');
  }finally{broker.stopAll();await broker.waitAll();broker.close()}
});

test('archived and recycled history stays immutable until restored',async t=>{
  const {broker,runTask}=setup(t,async()=> '答复\nAGENT_DONE');
  const {id}=await runTask({agents:['codex'],participation:'solo',goal:'answer',parallel:false});
  broker.conversation({id,action:'archive'});
  assert.throws(()=>broker.continueTask({id,prompt:'continue'}),/归档/);
  assert.throws(()=>broker.resume(id),/归档/);
  broker.conversation({id,action:'delete'});
  assert.equal(broker.list().length,0);
  assert.equal(broker.history().length,1);
  assert.throws(()=>broker.continueTask({id,prompt:'continue'}),/回收站/);
  assert.throws(()=>broker.resume(id),/回收站/);
  broker.conversation({id,action:'restore'});
  broker.continueTask({id,prompt:'continue'});await broker.wait(id);
  assert.equal(broker.task(id).status,'done');
});

test('private materials and artifact metadata are scoped, refreshed and cleaned without serializing raw bytes',async()=>{
  const seen=[],cleaned=[];
  let broker;
  const prepare=async(task,signal,files)=>{
    const ids=files.map(f=>f.id);
    return {ids,privateBytes:'PRIVATE_SOURCE_BYTES',cleanup:async()=>{cleaned.push(ids)}};
  };
  broker=createBroker(':memory:',async(a,p,s,files,w,write,options)=>{
    seen.push(options.materials.ids);
    assert.equal(options.generation,'image');
    assert.equal(options.originalPrompt,'素材');
    options.onEvent({type:'inputs',detail:'范围摘要'});
    options.onEvent({type:'artifacts',files:[{name:'result-'+seen.length+'.png',size:100}]});
    if(seen.length===1)broker.continueTask({id:options.taskId,prompt:'补充',attachments:[{id:'a'},{id:'b'}]});
    return '已生成\nAGENT_DONE';
  },()=>true,items=>items??[],true,undefined,undefined,{prepare});
  try {
    const {id}=broker.start({agents:['codex'],prompt:'素材',generation:'image',attachments:[{id:'a'}]});
    await broker.wait(id);
    const task=broker.task(id);
    assert.equal(task.status,'done',JSON.stringify(task.messages));
    assert.deepEqual(seen,[['a'],['a','b']]);
    assert.deepEqual(cleaned,seen);
    assert.equal(task.inputSummary,'范围摘要');
    assert.equal(task.artifacts.length,2);
    assert.doesNotMatch(JSON.stringify(task),/PRIVATE_SOURCE_BYTES/);
  }finally{broker.close()}
});

test('invalid parallel scope, duplicate file assignments and exhausted budgets reject before invocation',async t=>{
  let calls=0;
  const {broker,input}=setup(t,async()=>{calls++});
  for(const change of [
    {participation:'solo',agents:['codex']},{agents:['codex','workbuddy']},{goal:'execute'},{delegate:true},
    {modules:modules.map(m=>({...m,files:['../bad.txt']}))},
    {modules:modules.map(m=>({...m,files:['shared.txt']}))}
  ])assert.throws(()=>broker.start({...input,...change}));
  broker.configure({enabled:true,maxAuto:1});
  assert.throws(()=>broker.start(input),/两次/);
  broker.configure({enabled:false,maxAuto:null});
  assert.throws(()=>broker.start(input),/并行/);
  assert.equal(calls,0);
  assert.equal(broker.list().length,0);
});

test('normal projects still require integrated command evidence and independent review',async t=>{
  const {workspace,runTask}=setup(t,async(a,p,s,f,w,write,o)=>{
    if(w!==workspace){
      writeFileSync(join(w,a+'.txt'),a);
      return '模块完成\nAGENT_DONE';
    }
    if(!write)return '已核对合并记录\nAGENT_PASS';
    for(const agent of agents)assert.equal(readFileSync(join(w,agent+'.txt'),'utf8'),agent);
    o.onEvent({type:'tool',ref:'test',tool:'command_execution',detail:'node --test'});
    o.onEvent({type:'result',ref:'test',tool:'command_execution',detail:'tests passed'});
    return '完成验证\nAGENT_DONE';
  });
  const task=await runTask();
  assert.equal(task.status,'done',JSON.stringify(task.messages));
  assert.equal(task.reviewPassed,true);
  assert.deepEqual(task.runs.map(r=>r.role),['并行开发','并行开发','并行开发','复查','独立复核']);
});

test('a follow-up arriving during attachment preparation is included before the first call',async t=>{
  const entered=Promise.withResolvers(),finish=Promise.withResolvers(),calls=[];
  const {runTask,broker}=setup(t,async(agent,prompt)=>{
    calls.push(prompt);
    return '已回复\nAGENT_DONE';
  },{prepare:async task=>{entered.resolve(task.id);await finish.promise;return {}}});
  const result=runTask({agents:['codex'],parallel:false,goal:'answer',participation:'solo'});
  const id=await entered.promise;
  broker.continueTask({id,prompt:'第一次准备期间新增'});
  finish.resolve();
  const task=await result;
  assert.equal(task.status,'done',JSON.stringify(task.messages));
  assert.equal(calls.length,1);
  assert.match(calls[0],/第一次准备期间新增/);
});

test('a late follow-up during cleanup never gets marked as already handled',async t=>{
  const entered=Promise.withResolvers(),finish=Promise.withResolvers(),calls=[];
  const {runTask,broker}=setup(t,async(agent,prompt)=>{
    calls.push(prompt);
    return '已回复\nAGENT_DONE';
  },{prepare:async task=>({cleanup:async()=>{entered.resolve(task.id);await finish.promise}})});
  const result=runTask({agents:['codex'],parallel:false,goal:'answer',participation:'solo'});
  const id=await entered.promise;
  broker.continueTask({id,prompt:'清理期间新增'});
  finish.resolve();
  const task=await result;
  assert.equal(task.status,'done',JSON.stringify(task.messages));
  assert.equal(calls.length,2);
  assert.match(calls[1],/清理期间新增/);
});

test('a cleanup failure surfaces the actual error and releases the task',async t=>{
  const {runTask,broker}=setup(t,async()=> '已回复\nAGENT_DONE',{
    prepare:async()=>({cleanup:async()=>{throw new Error('access denied for cleanup')}})
  });
  const task=await runTask({agents:['codex'],parallel:false,goal:'answer',participation:'solo'});
  assert.equal(task.status,'blocked');
  assert.match(task.waitingFor.question,/access denied/);
  assert.equal(broker.stop(task.id),false);
});

test('a slow preflight never blocks the lead from finishing its next file edit', async t=>{
  const edited=Promise.withResolvers();
  let calls=0;
  const {workspace,runTask}=setup(t,async(agent,prompt)=>{
    if(agent==='codex'){
      if(++calls===1)return 'AGENT_EDIT '+JSON.stringify({path:'phase1.txt',before:null,after:'A'});
      edited.resolve();return '已验证\nAGENT_DONE';
    }
    const timer=setTimeout(()=>edited.reject(new Error('主助手的下一次编辑被预检阻塞')),900);
    try{await edited.promise}finally{clearTimeout(timer)}
    return '已核对';
  });
  const task=await runTask({goal:'execute',parallel:false,modules:undefined});
  assert.equal(readFileSync(join(workspace,'phase1.txt'),'utf8'),'A');
  assert.equal(task.messages.some(m=>m.kind==='peerError'),false,JSON.stringify(task.messages));
  assert.equal(task.status,'done');
});
