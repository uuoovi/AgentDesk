import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,readFileSync,writeFileSync,existsSync,linkSync,mkdirSync,copyFileSync,appendFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {buildSource,makeRelease,installFiles,acceptPatches,codeFiles,verifyBase} from './self-dev.mjs';
import {serve} from './server.mjs';
import {objective} from './self-plan.mjs';

const here=dirname(fileURLToPath(import.meta.url));
function fixture(t){
  const d=mkdtempDisposableSync(join(tmpdir(),'desk-source-'));
  t.after(()=>d.remove());
  const root=join(d.path,'app'),workspace=join(d.path,'work');
  mkdirSync(root);mkdirSync(workspace);
  for(const f of codeFiles)copyFileSync(join(here,f),join(root,f));
  mkdirSync(join(root,'.local'));writeFileSync(join(root,'.local','room.sqlite'),'private');
  writeFileSync(join(root,'extra.js'),'untracked');
  return {root,workspace};
}
test('自我开发只复制固定文本源码，不含数据库、更新器、任意脚本或链接',t=>{
  const {root,workspace}=fixture(t);
  const base=buildSource(root,workspace);
  assert.ok(base.has('broker.mjs')&&base.has('index.html'));
  for(const f of ['.local','extra.js','self-install.mjs','tools'])assert.ok(!existsSync(join(workspace,f)));
  assert.throws(()=>makeRelease(root,workspace,base,['../broker.mjs']),/范围/);
  assert.throws(()=>makeRelease(root,workspace,base,[]),/变化/);
  linkSync(join(root,'room.js'),join(root,'other'));
  assert.throws(()=>verifyBase(root,base),/链接|普通/);
});
test('自我开发局部替换要求唯一原文、指定文件和结束标记',t=>{
  const {root,workspace}=fixture(t);
  const base=buildSource(root,workspace);
  const patch='AGENT_PATCH index.html\n<title>\nAGENT_WITH\n<title>研发 · \nAGENT_END_PATCH\n界面完成\nAGENT_DONE';
  assert.throws(()=>acceptPatches(patch,['room.js'],base,workspace),/越界/);
  assert.throws(()=>acceptPatches(patch.replace('<title>','div'),['index.html'],base,workspace),/唯一/);
  assert.throws(()=>acceptPatches(patch.slice(0,-5),['index.html'],base,workspace),/完整/);
  const result=acceptPatches(patch,['index.html'],base,workspace);
  assert.deepEqual(result.files,['index.html']);
  assert.match(readFileSync(join(workspace,'index.html'),'utf8'),/<title>研发/);
});
test('安装已测试的字节，启动失败逐项回退，保留会话和备份',async t=>{
  const {root,workspace}=fixture(t),base=buildSource(root,workspace);
  const files=['room.js','policy.mjs'];
  for(const f of files)appendFileSync(join(workspace,f),'\n// new');
  const release=makeRelease(root,workspace,base,files);
  appendFileSync(join(workspace,files[0]),'unverified');
  const before=readFileSync(join(root,files[0]),'utf8');
  await assert.rejects(installFiles(root,join(root,'backup'),release,async()=>{
    assert.equal(readFileSync(join(root,'room.js'),'utf8'),before+'\n// new');
    throw Error('窗口未响应');
  }),/已回退.*窗口未响应/);
  for(const f of files)assert.deepEqual(readFileSync(join(root,f)),base.get(f));
  assert.equal(readFileSync(join(root,'backup','room.js'),'utf8'),before);
  assert.equal(readFileSync(join(root,'.local','room.sqlite'),'utf8'),'private');
  await installFiles(root,join(root,'backup2'),release,async()=>true);
  assert.equal(readFileSync(join(root,'room.js'),'utf8'),before+'\n// new');
});
test('基线漂移和未声明的副本修改都在发布前阻断',t=>{
  const {root,workspace}=fixture(t),base=buildSource(root,workspace);
  appendFileSync(join(workspace,'room.js'),'\n// edit');
  appendFileSync(join(workspace,'policy.mjs'),'\n// drift');
  assert.throws(()=>makeRelease(root,workspace,base,['room.js']),/未声明/);
  appendFileSync(join(root,'dashboard.js'),'\n// drift');
  assert.throws(()=>makeRelease(root,workspace,base,['room.js','policy.mjs']),/版本|变化/);
});
export async function mockDesk(t,options={}){
  const d=mkdtempDisposableSync(join(tmpdir(),'self-flow-')),state=d.path;
  const calls=[],installs=[],agents=['codex','antigravity','workbuddy'];
  const gate=Promise.withResolvers();
  const start=probe=>serve({probe,state,port:0,status:()=>Object.fromEntries(agents.map(a=>[a,!options.offline?.includes(a)])),
    usageRoots:Object.fromEntries(['codex','agy','workbuddy'].map(k=>[k,join(state,k)])),
    selfTest:{measure:options.measure??mockMeasure,verify:options.verify??(async()=> '测试通过'),publish:async r=>{installs.push(r);return '测试环境已模拟安装';}},
    execute:async(a,p,s,cwd,items,w,o)=>{
      calls.push({a,cwd,extra:/policy\.mjs|README\.md/.test(p),copies:p.split(hitRequest.prompt).length-1,parallel:o.parallelMember,scoped:p.includes("不要再派发")});assert.equal(w,true);assert.ok(!existsSync(join(cwd,'.local')));
      if(calls.length===(options.count??3))gate.resolve();
      await gate.promise;s.throwIfAborted();
      if(options.onCall)return options.onCall(a,cwd);
      if(a==='codex'){appendFileSync(join(cwd,'policy.mjs'),'\n// feature');return '已修改\nAGENT_DONE'}
      const f=a==='antigravity'?'index.html':'README.md';
      const key=a==='antigravity'?'<title>':readFileSync(join(cwd,f),'utf8').split(/\r?\n/)[0];
      return ['AGENT_PATCH '+f,key,'AGENT_WITH',key+' · 研发','AGENT_END_PATCH','完成','AGENT_DONE'].join('\n');
    }});
  let server=await start();
  async function restart(change,probe){
    const {DatabaseSync}=await import('node:sqlite');
    await server.close();server=null;
    const db=new DatabaseSync(join(state,'room.sqlite'),{timeout:3000});
    try{change(db)}finally{db.close()}
    server=await start(probe);return server;
  }
  t.after(async()=>{gate.resolve();await server?.close();d.remove()});
  async function api(route,payload){
    const r=await fetch(server.url+'api/'+route,{method:payload?'POST':'GET',headers:{'X-Agent-Desk':'local','content-type':'application/json'},body:payload&&JSON.stringify(payload),signal:AbortSignal.timeout(4000)});
    const data=await r.json();if(!r.ok)throw Error(data.error);return data;
  }
  await api('settings',{enabled:true,maxAuto:2});
  return {api,restart,calls,installs,url:server.url};
}
const req={prompt:'让用量分析刷新按钮的可点击区域至少 46×46 像素',confirm:true,agents:['codex','antigravity','workbuddy']};
async function finished(api,id){
  for(let i=0;i<120;i++){
    const r=await api('task/'+id);
    if(!['queued','running'].includes(r.status)&&(await api('state')).selfUpdate?.busy!==true)return r;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error('自我开发未按时结束');
}
test('自我开发只由独立入口发起，三人同时在不同副本工作，验收后只发布一次',async t=>{
  const {api,calls,installs}=await mockDesk(t);
  await assert.rejects(api('self-development',{...req,workspace:here}),/参数/);
  await assert.rejects(api('self-development',{prompt:'无确认'}),/确认/);
  assert.equal(calls.length,0);
  const job=await api('self-development',req);
  const done=await finished(api,job.id);
  assert.equal(done.status,'done',done.messages.at(-1)?.text);
  assert.equal(installs.length,1);
  assert.equal(new Set(calls.map(c=>c.cwd)).size,3);
  assert.ok(calls.every(c=>c.parallel===true&&c.scoped));
  assert.equal(calls.length,3);assert.equal(done.runs.length,3);
  assert.deepEqual(new Set(installs[0].changes.map(c=>c.name)),new Set(['README.md','index.html','policy.mjs']));
  const result=(await api('state')).selfUpdate.last;
  assert.equal(result.id,job.id);
  assert.equal(result.ok,true);
  await assert.rejects(api('follow-up',{id:job.id,prompt:'继续'}),/自我开发/);
  await assert.rejects(api('tasks',{...req,selfDev:true,agents:['codex']}),/专用|入口/);
});
test('权限、验收失败和主动停止都不会安装，不能借恢复任务重放',async t=>{
  const {api,calls,installs}=await mockDesk(t,{verify:async()=>{throw Error('回归未通过')}});
  const access={codex:'workspace',antigravity:'workspace',workbuddy:'read'};
  await api('settings',{enabled:true,maxAuto:2,access});
  await assert.rejects(api('self-development',req),/只读|权限/);assert.equal(calls.length,0);
  await api('settings',{enabled:true,maxAuto:2,access:{...access,workbuddy:'workspace'}});
  const job=await api('self-development',req);
  const failed=await finished(api,job.id);
  assert.equal(failed.status,'blocked');assert.match(failed.messages.at(-1).text,/回归未通过/);
  await assert.rejects(api('resume',{id:job.id}),/自我开发/);
  const replay=await api('self-development',req);assert.equal(replay.decision,'duplicate');assert.equal(calls.length,3);
  const next=await api('self-development',{...req,prompt:'开发第二个独立测试协作台'});
  await api('stop',{id:next.id});assert.equal((await finished(api,next.id)).status,'stopped');
  assert.equal(installs.length,0);
});

test('无关模块允许明确不改，三人都不改时不发布，双击只发一次',async t=>{
  const latch=Promise.withResolvers(),entered=Promise.withResolvers();
  const {api,calls,installs}=await mockDesk(t,{onCall:async()=>{
    entered.resolve();await latch.promise;
    return '已检查相关源码，暂无改动\nAGENT_NO_CHANGE\nAGENT_DONE';
  }});
  const job=await api('self-development',req);
  try{
    await entered.promise;
    await assert.rejects(api('self-development',req),/暂停其他变更|正在处理/);
    await assert.rejects(api('tasks',{prompt:'并发',agents:['codex']}),/暂停其他变更/);
  }finally{latch.resolve()}
  const r=await finished(api,job.id);
  assert.equal(r.status,'blocked');
  assert.match(r.messages.at(-1).text,/均未产生源码变化/);
  assert.equal(calls.length,3);assert.equal(installs.length,0);
});
test('助手不能借自我开发替换验收程序或更新器',async t=>{
  const {api,installs}=await mockDesk(t,{onCall:async(a,cwd)=>{
    if(a==='codex'){
      writeFileSync(join(cwd,'self-install.mjs'),'throw Error("invalid")');
      return '已改\nAGENT_DONE';
    }
    return '已核对无需修改\nAGENT_NO_CHANGE\nAGENT_DONE';
  }});
  const r=await finished(api,(await api('self-development',req)).id);
  assert.equal(r.status,'blocked');assert.match(r.messages.at(-1).text,/范围/);
  assert.equal(installs.length,0);
});

test('自我开发补做必须是新确认，旧授权不能重放，完整成果和无修改审查均不重复计费',async t=>{
  let attempts=0;
  const {api,calls,installs}=await mockDesk(t,{onCall:async(agent,cwd)=>{
    if(agent==='codex'){appendFileSync(join(cwd,'policy.mjs'),'\n// isolated rule');return '已写规则\nAGENT_DONE'}
    if(agent==='workbuddy')return '核实了计量逻辑，本次无需数据更新\nAGENT_NO_CHANGE\nAGENT_DONE';
    if(!attempts++)return {text:'AGENT_PATCH index.html\n缺少原片段\nAGENT_WITH\nok\nAGENT_END_PATCH\nAGENT_DONE',
       usage:{total:72212,cache:333},model:'test-model',sessionId:'test-runtime',turns:6};
    return 'AGENT_PATCH index.html\n<title>\nAGENT_WITH\n<title>验收 · \nAGENT_END_PATCH\n已处理\nAGENT_DONE';
  }});
  const first=await finished(api,(await api('self-development',req)).id);
  assert.equal(first.status,'blocked');
  const bad=first.runs.find(r=>r.agent==='antigravity');
  assert.equal(bad.usage?.total,72212);assert.equal(bad.sessionId,'test-runtime');assert.equal(bad.actual,'test-model');
  assert.equal(first.tokens,72212);assert.equal(installs.length,0);
  assert.deepEqual(first.selfReusable.slice().sort(),['codex','workbuddy']);
  assert.match(first.messages.at(-1).text,/重新确认/);
  await assert.rejects(api('resume',{id:first.id}),/自我开发/);
  const reuse={...req,reuseFrom:first.id};
  await assert.rejects(api('self-development',{...reuse,confirm:false}),/确认/);
  await assert.rejects(api('self-development',{...reuse,prompt:'换一个需求'}),/变化|不符|相同/);
  await assert.rejects(api('self-development',{...reuse,reuseFrom:'not-valid'}),/来源|记录/);
  assert.equal(calls.length,3);
  const result=await finished(api,(await api('self-development',reuse)).id);
  assert.notEqual(result.id,first.id);assert.equal(result.status,'done',result.messages.at(-1)?.text);
  assert.equal(result.reusedFrom,first.id);
  assert.deepEqual(result.runs.map(r=>r.agent),['antigravity']);assert.equal(result.used,1);
  assert.equal(calls.length,4);assert.equal(installs.length,1);
  assert.equal(result.modules.filter(m=>m.reused).length,2);
  assert.deepEqual(installs[0].changes.map(x=>x.name).sort(),['index.html','policy.mjs']);
  await assert.rejects(api('self-development',reuse),/已|来源/);
  assert.equal(calls.length,4);
});
test('自我开发在验收中止后可明确重新验收，不再调用三位助手或绕过回归',async t=>{
  let rounds=0;
  const {api,calls,installs}=await mockDesk(t,{verify:async()=>{if(!rounds++)throw Error('测试运行器异常');return '重验通过'}});
  const first=await finished(api,(await api('self-development',req)).id);
  assert.equal(first.status,'blocked');assert.equal(calls.length,3);
  assert.equal(first.selfReusable?.length,3);
  const second=await finished(api,(await api('self-development',{...req,reuseFrom:first.id})).id);
  assert.equal(second.status,'done',second.messages.at(-1)?.text);
  assert.equal(second.runs?.length??0,0);
  assert.equal(second.used,0);assert.equal(rounds,2);
  assert.equal(installs.length,1);assert.equal(calls.length,3);
  assert.equal(second.selfReusable,undefined);
  assert.ok(second.modules.every(m=>m.reused));
  await assert.rejects(api('self-development',{...req,reuseFrom:second.id}),/来源|可.*用/);
  assert.equal(calls.length,3);
});
test('自我开发不能复用已归档任务、越权角色或已改变的模型配置，禁止静默整组重派',async t=>{
  const {api,calls}=await mockDesk(t,{verify:async()=>{throw Error('回归故障')}});
  const first=await finished(api,(await api('self-development',req)).id);
  const retry={...req,reuseFrom:first.id};
  await api('conversation',{action:'archive',id:first.id});
  await assert.rejects(api('self-development',retry),/归档|来源/);
  await api('conversation',{action:'unarchive',id:first.id});
  const access={codex:'workspace',antigravity:'read',workbuddy:'workspace'};
  await api('settings',{enabled:true,maxAuto:2,access});
  await assert.rejects(api('self-development',retry),/权限/);
  await api('settings',{enabled:true,maxAuto:2,access:{...access,antigravity:'workspace'},models:{codex:'gpt-5.4'}});
  await assert.rejects(api('self-development',retry),/变化|不符|相同/);
  assert.equal(calls.length,3);
});
test('原子提交遇到短暂占用可以重试，持续占用、并发改动或临时文件被换均停止',async t=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {applyProjectEdit}=await import('./project-edits.mjs');
  const {workspace}=fixture(t),target=join(workspace,'main.js');
  const args={path:'main.js',before:'start',after:'done'};
  const original=fs.renameSync;
  let mode='transient',tries=0;
  const busy=()=>Object.assign(Error('占用'),{code:'EPERM'});
  const stub=t.mock.method(fs,'renameSync',(from,to)=>{
    assert.equal(to,target);tries++;
    if(mode==='transient'&&tries===2)return original(from,to);
    if(mode==='changed')writeFileSync(target,'new work');
    if(mode==='tampered')writeFileSync(from,'unexpected');
    if(mode==='other')throw Object.assign(Error('存储故障'),{code:'ENOSPC'});
    throw busy();
  });
  syncBuiltinESMExports();
  try{
    writeFileSync(target,'start');
    applyProjectEdit(workspace,args);
    assert.equal(tries,2);assert.equal(readFileSync(target,'utf8'),'done');
    for(mode of ['changed','tampered','other','locked']){
      tries=0;writeFileSync(target,'start');
      assert.throws(()=>applyProjectEdit(workspace,args),mode==='other'?/存储故障/:mode==='locked'?/占用/:/变化|改动/);
      if(mode==='locked')assert.ok(tries>1&&tries<=5);else assert.equal(tries,1);
      assert.equal(readFileSync(target,'utf8'),mode==='changed'?'new work':'start');
      assert.deepEqual(fs.readdirSync(workspace),['main.js']);
    }
  }finally{stub.mock.restore();syncBuiltinESMExports()}
});
test('重启恢复执行中及补做刚入队的成果，不重放确认也不丢无需修改结论',async t=>{
  let attempts=0;
  const {api,restart,calls,installs}=await mockDesk(t,{onCall:async(a,cwd)=>{
    if(a==='codex'){appendFileSync(join(cwd,'policy.mjs'),'\n// saved');return '已开发\nAGENT_DONE'}
    if(a==='workbuddy')return '检查完数据无需更改\nAGENT_NO_CHANGE\nAGENT_DONE';
    if(++attempts<3)throw Error('模拟退出前的未完成任务');
    return 'AGENT_PATCH index.html\n<title>\nAGENT_WITH\n<title>独立验收 · \nAGENT_END_PATCH\n完成\nAGENT_DONE';
  }});
  let previous=await finished(api,(await api('self-development',req)).id);
  assert.equal(previous.status,'blocked');
  for(const phase of ['running','queued']){
    const id=previous.id,count=calls.length;
    await restart(db=>{
      const job=JSON.parse(db.prepare('SELECT data FROM tasks WHERE id=?').get(id).data);
      job.status=phase;delete job.selfReusable;delete job.waitingFor;
      job.savedModules=[];job.modules=job.moduleSpecs.map(m=>({...m,status:phase}));
      if(phase==='queued')job.runs=[];
      else job.runs.at(-1).status='running';
      db.prepare('UPDATE tasks SET data=? WHERE id=?').run(JSON.stringify(job),id);
    });
    const stopped=await api('task/'+id);
    assert.equal(stopped.status,'stopped');assert.equal(calls.length,count);assert.equal(installs.length,0);
    assert.deepEqual(stopped.selfReusable?.slice().sort(),['codex','workbuddy']);
    assert.equal(stopped.modules.find(m=>m.agent==='workbuddy').status,'reviewed');
    assert.deepEqual(stopped.modules.find(m=>m.agent==='codex').files,['policy.mjs']);
    await assert.rejects(api('resume',{id}),/自我开发/);
    previous=await finished(api,(await api('self-development',{...req,reuseFrom:id})).id);
    assert.equal(calls.length,count+1);assert.equal(calls.at(-1).a,'antigravity');
  }
  assert.equal(previous.status,'done');assert.equal(installs.length,1);
});
test('发布确认前重启只允许专用检查进程确认，普通重开仅恢复暂存',async t=>{
  const {api,restart,calls,installs}=await mockDesk(t,{verify:async()=>{throw Error('模拟待验收')}});
  const first=await finished(api,(await api('self-development',req)).id);
  assert.equal(first.status,'blocked');
  const toReview=db=>db.prepare("UPDATE tasks SET data=json_remove(json_set(data,'$.status','review'),'$.selfReusable') WHERE id=?").run(first.id);
  const probe=await restart(toReview,{ready(){}});
  assert.equal((await api('task/'+first.id)).status,'review');
  probe.confirmUpdate(first.id,false,'回退已确认');
  assert.equal((await api('task/'+first.id)).status,'blocked');
  await restart(toReview);
  const current=await api('task/'+first.id);
  assert.equal(current.status,'stopped');assert.equal(current.selfReusable?.length,3);
  assert.equal(calls.length,3);assert.equal(installs.length,0);
});

test('自我开发分支明确选择后才能在全新副本实验，不复用安装权或覆盖原版',async t=>{
  const {api,calls,installs}=await mockDesk(t,{onCall:(agent,cwd)=>{
    if(agent==='codex'){appendFileSync(join(cwd,'policy.mjs'),'\n// 独立实验');return '已改\nAGENT_DONE'}
    if(agent==='workbuddy')return '经核对，用量无变更\nAGENT_NO_CHANGE\nAGENT_DONE';
    return ['AGENT_PATCH index.html','<title>','AGENT_WITH','<title>验证 ','AGENT_END_PATCH','完成','AGENT_DONE'].join('\n');
  }});
  const first=await finished(api,(await api('self-development',req)).id);
  assert.equal(first.status,'done');
  const before=readFileSync(join(first.workspace,'policy.mjs'),'utf8');
  const branch=await api('conversation',{id:first.id,action:'branch'});
  assert.equal(branch.selfBranch,true);
  assert.equal(branch.selfDev,undefined);
  assert.equal(branch.status,'paused');
  const id=branch.id;
  await assert.rejects(api('resume',{id}),/独立副本/);
  await assert.rejects(api('resume',{id,experiment:'true',revision:branch.revision}),/独立副本/);
  await assert.rejects(api('resume',{id,experiment:true,revision:branch.revision-1}),/已变化/);
  assert.equal(calls.length,3);
  const saved=await api('follow-up',{id,prompt:'在分支补充，只改字样'});
  assert.equal(saved.status,'paused');assert.equal(calls.length,3);
  await assert.rejects(api('resume',{id,experiment:true,revision:branch.revision}),/已变化/);
  await api('resume',{id,experiment:true,revision:saved.revision});
  const done=await finished(api,id);
  assert.equal(done.status,'done',done.messages.at(-1)?.text);assert.equal(installs.length,1);
  assert.equal(done.experiment,true);assert.equal(done.selfDev,undefined);assert.notEqual(done.workspace,first.workspace);
  assert.equal(readFileSync(join(first.workspace,'policy.mjs'),'utf8'),before);
  assert.equal(readFileSync(join(done.workspace,'policy.mjs'),'utf8'),before+'\n// 独立实验');
  assert.equal(done.modules.find(m=>m.agent==='workbuddy').status,'reviewed');
  assert.equal(calls.length,6);
  await assert.rejects(api('follow-up',{id,prompt:'继续'}),/独立副本|已完成/);assert.equal(calls.length,6);
});
test('父任务不可见时也能识别旧式分支，不能从补充、恢复或重开静默派发',async t=>{
  const {api,restart,calls,installs}=await mockDesk(t);
  const first=await finished(api,(await api('self-development',req)).id);
  const b=await api('conversation',{id:first.id,action:'branch'});
  await restart(db=>{
    db.prepare('delete from tasks where id=?').run(first.id);
    delete b.selfBranch;b.status='stopped';b.runs=[{status:'stopped',agent:'codex'}];
    db.prepare('update tasks set data=? where id=?').run(JSON.stringify(b),b.id);
  });
  assert.equal((await api('task/'+b.id)).selfBranch,true);
  await assert.rejects(api('follow-up',{id:b.id,prompt:'继续'}),/独立副本/);
  await assert.rejects(api('resume',{id:b.id}),/独立副本/);
  assert.equal(calls.length,3);assert.equal(installs.length,1);
});

// Every simulated meter reports its provenance. The protected production probe uses Edge.
const motionRequest={prompt:'你觉得协作台动效还有什么值得要改的？',confirm:true};
const hitRequest={prompt:'把用量分析的刷新按钮点击区域增大到至少 44×44 像素，桌面和窄屏都不能溢出。',confirm:true};
const mockMeasure=async ({release})=>({verified:true,met:!!release,summary:release?'测试目标已达成':'测试目标未满足'});
const cssPatch=(a,cwd)=>{
  assert.equal(a,'workbuddy');
  const key=readFileSync(join(cwd,'hub.css'),'utf8').split(/\r?\n/).find(s=>s.startsWith('#desk-app #usage-workspace .usage-actions button {'));
  assert.ok(key);
  return ['AGENT_PATCH hub.css',key,'AGENT_WITH',key,'#desk-app #usage-workspace .usage-actions .usage-refresh-btn {min-width:44px;min-height:44px}','AGENT_END_PATCH','提交了刷新区域的样式','AGENT_DONE'].join('\n');
};
test('本机预检把征求意见留在诊断，返回跨文件线索，即使全员可用也不派活或更新',async t=>{
  const {api,calls,installs}=await mockDesk(t,{count:1});
  for(const prompt of [motionRequest.prompt,'帮我看看协作台动效是否还有问题，先别改','只分析用量页，不要改代码','What could we improve about the animations?']){
    const x=await api('self-development',{prompt,confirm:true});
    assert.equal(x.decision,'diagnosis');assert.equal(x.calls,0);assert.equal(x.autoInstall,false);
    if(prompt===motionRequest.prompt){assert.match(x.summary,/hub\.css/);assert.match(x.summary,/dashboard\.css/)}
    if(prompt===motionRequest.prompt){
      const rule=readFileSync(new URL('./hub.css',import.meta.url),'utf8').split('\n').findIndex(s=>s.includes('#desk-app *')&&s.includes('animation:none!important'));
      assert.ok(rule>0);assert.ok(x.refs.includes('hub.css:'+(rule+1)),x.refs.join(' '));
    }
  }
  assert.equal(calls.length,0);assert.equal(installs.length,0);assert.equal((await api('history')).length,0);
});
test('本机预检即使禁用协作也能确认已满足，不能把混合需求误当全部实现',async t=>{
  const {api,calls,installs}=await mockDesk(t,{count:1,measure:async()=>({verified:true,met:true,summary:'刷新及骨架均为 0 · 测试回执'})});
  await api('settings',{enabled:false,maxAuto:1,access:{codex:'off',antigravity:'off',workbuddy:'read'}});
  const req={prompt:'让用量看板的刷新旋转和骨架动画在系统减少动态效果时停止',confirm:true};
  const r=await api('self-development',req);
  assert.equal(r.decision,'satisfied');assert.equal(r.calls,0);assert.match(r.summary,/刷新及骨架/);
  assert.equal(r.autoInstall,false);assert.equal(installs.length,0);assert.equal(calls.length,0);
  const m=await api('self-preview',{prompt:req.prompt+'，另外新增模型分组和导出 PDF'});
  assert.notEqual(m.decision,'satisfied');assert.equal(m.autoInstall,false);
});
test('本机预检按目标默认一人且只带相关文件，授权不足不越权，成功还须通过独立回归',async t=>{
  const checks=[];
  const {api,calls,installs}=await mockDesk(t,{count:1,measure:async x=>{checks.push(!!x.release);return mockMeasure(x)},onCall:cssPatch});
  const access={codex:'off',antigravity:'read',workbuddy:'workspace'};
  await api('settings',{enabled:false,maxAuto:1,access});
  const plan=await api('self-preview',{prompt:hitRequest.prompt});
  assert.deepEqual(plan.agents,['workbuddy']);assert.deepEqual(plan.files,['hub.css']);assert.equal(plan.calls,1);assert.equal(calls.length,0);
  await assert.rejects(api('self-development',{...hitRequest,agents:['antigravity']}),/权限|只读/);
  const done=await finished(api,(await api('self-development',hitRequest)).id);
  assert.equal(done.status,'done',done.messages.at(-1)?.text);assert.equal(done.selfCheck.outcome,'improved');
  assert.equal(done.used,0);assert.equal(done.runs.length,1);assert.equal(done.parallel,false);
  assert.equal(calls.length,1);assert.equal(calls[0].a,'workbuddy');assert.equal(calls[0].extra,false);
  assert.equal(calls[0].copies,1);assert.ok(checks.includes(false)&&checks.includes(true));assert.equal(installs.length,1);
});
test('本机预检选择两项互斥分工可并发，强制越权或错误选择无法受理',async t=>{
  const {api,calls}=await mockDesk(t,{count:2});
  const opts={...req,agents:['codex','workbuddy']};
  for(const agents of [[],['workbuddy','workbuddy'],['other'],'codex',null])await assert.rejects(api('self-development',{...opts,agents}),/成员|助手/);
  const plan=await api('self-preview',{prompt:'重构后端调度策略，同时重做首页布局，并重构用量统计和持久化'});
  assert.deepEqual(plan.agents,['codex','antigravity','workbuddy']);
  await api('settings',{enabled:true,maxAuto:1});
  await assert.rejects(api('self-development',req),/次数|额度|协作/);
  const job=await finished(api,(await api('self-development',opts)).id);
  assert.equal(job.status,'done',job.messages.at(-1)?.text);assert.equal(job.used,1);
  assert.deepEqual(new Set(calls.map(x=>x.a)),new Set(opts.agents));assert.equal(new Set(calls.map(x=>x.cwd)).size,2);
});
test('本机预检无变化和无法核实时即便测试全绿也不能安装，重复提交与重启不重扣',async t=>{
  for(const verified of [true,false]){
    const {api,calls,installs,restart}=await mockDesk(t,{count:1,onCall:cssPatch,measure:async ({release})=>({
      verified:!release||verified,met:false,summary:verified?'仍为 36 px':'渲染证据不可用'})});
    const job=await finished(api,(await api('self-development',hitRequest)).id);
    assert.equal(job.status,'blocked');assert.equal(job.selfCheck.outcome,verified?'unchanged':'unverified');
    assert.match(job.messages.at(-1).text,/未改善|未能验证|无法核实/);
    assert.equal(installs.length,0);
    const repeat=async()=>{const x=await api('self-development',{...hitRequest,prompt:'  '+hitRequest.prompt.replace('至少 ','至少    ')+'  '});
      assert.equal(x.decision,'duplicate');assert.equal(x.previousId,job.id);assert.equal(x.calls,0);assert.equal(calls.length,1)};
    await repeat();await restart(()=>{});await repeat();
  }
});
test('本机预检没有进展不会自动改派，局部修改不可凭助手声称成功获得安装权限',async t=>{
  const {api,calls,installs}=await mockDesk(t,{count:1,onCall:()=> '已检查，没有改动。\nAGENT_NO_CHANGE\nAGENT_DONE'});
  const r=await finished(api,(await api('self-development',hitRequest)).id);
  assert.equal(r.status,'blocked');assert.equal(r.selfCheck.outcome,'unchanged');
  const retry=await api('self-development',{...hitRequest,agents:['codex']});assert.equal(retry.decision,'duplicate');
  assert.equal(calls.length,1);assert.equal(installs.length,0);
});

test('本机预检批准只复用本次基线，提交仍要复核源码权限和目标，不能把客户端伪造的实测写入证据',async t=>{
  const observed=[];
  const {api,calls}=await mockDesk(t,{count:1,measure:async v=>{observed.push(!!v.release);return mockMeasure(v)},onCall:cssPatch});
  const {planId}=await api('self-preview',{prompt:hitRequest.prompt});
  await assert.rejects(api('self-development',{...hitRequest,before:{met:true}}),/参数/);
  await assert.rejects(api('self-development',{...hitRequest,agents:['codex'],planId}),/变化/);
  assert.equal(calls.length,0);
  const job=await finished(api,(await api('self-development',{...hitRequest,planId})).id);
  assert.equal(job.status,'done');assert.equal(job.runs[0].role,'单模块开发');
  assert.deepEqual(observed,[false,true]);assert.equal(calls.length,1);
});
test('本机预检未知和混合目标不会自动装，单成员分支沿用相同权限且实验不能安装',async t=>{
  const {api,calls,installs}=await mockDesk(t,{count:1,onCall:cssPatch});
  for(const prompt of ['把用量页刷新按钮点击区域调到至少44×44，并把侧栏改宽','把用量分析的刷新按钮增大到至少44×44，通知铃声也要好听','用量页骨架增加减少动态支持，并更换标题']){
    const decision=await api('self-preview',{prompt});assert.equal(decision.autoInstall,false,prompt);
  }
  const prompt='请优化用量页的观感，修改 hub.css';
  const job=await finished(api,(await api('self-development',{prompt,agents:['workbuddy'],confirm:true})).id);
  assert.equal(job.status,'blocked');assert.equal(job.selfCheck.outcome,'unverified');assert.equal(installs.length,0);
  const branch=await api('conversation',{action:'branch',id:job.id});
  await assert.rejects(api('resume',{id:branch.id}),/独立副本/);
  await api('resume',{id:branch.id,experiment:true,revision:branch.revision});
  const result=await finished(api,branch.id);assert.equal(result.status,'done',result.messages.at(-1)?.text);
  assert.equal(calls.length,2);assert.equal(installs.length,0);assert.equal(result.runs.length,1);
});
test('精确预检只对完整可测的目标自动安装，不忽略第二个目标、反向要求或额外数值',async ()=>{
  for(const prompt of [
    '让用量分析刷新按钮至少44×44，顺便把加载提示改成两行',
    '不要把用量分析刷新按钮增大到至少44×44',
    '让用量分析刷新按钮至少44×44，刷新频率改到15秒',
    '让用量分析刷新按钮至少44×44，最好做到 50×50',
    '把用量分析刷新按钮调到至少44×44，保持图标尺寸12px',
    '让用量页减少动态效果时不要停止动画',
    '用量页减少动态时只停骨架动画但保留加载反馈',
    '让用量页按 Esc 关闭筛选，顺便保存草稿',
    '历史1500条搜索P95低于150ms，并且耗时最多 1 秒',
    '改用量分析刷新按钮到至少44×44，弹出时自动显示昨天记录'
  ]){
    const parsed=objective(prompt);
    assert.ok(parsed.advice||parsed.kind==='manual',prompt);
  }
  assert.equal(objective('让用量页按 Esc 关闭筛选并返回焦点').kind,'escape');
  assert.equal(objective('1500 条对话历史搜索 P95 不超过 150 ms').kind,'search');
  assert.equal(objective(hitRequest.prompt).kind,'target');
  assert.equal(objective('减少动态效果时让用量页刷新和骨架动画停止').kind,'motion');
});
test('精确预检仅在未指定人时建议有项目权限且已安装的替补，原有范围保持，需再确认',async t=>{
  const {api,calls}=await mockDesk(t,{count:1,offline:['antigravity']});
  const access={codex:'workspace',antigravity:'workspace',workbuddy:'read'};
  await api('settings',{enabled:false,maxAuto:1,access});
  const preview=await api('self-preview',{prompt:hitRequest.prompt});
  assert.deepEqual(preview.agents,['codex']);assert.deepEqual(preview.files,['hub.css']);
  assert.equal(preview.calls,1);assert.match(preview.summary,/WorkBuddy.*Codex/);
  await assert.rejects(api('self-development',hitRequest),/确认/);
  for(const agent of ['workbuddy','antigravity']){
    const q=await api('self-preview',{prompt:hitRequest.prompt,agents:[agent]});
    assert.equal(q.decision,'unavailable');
  }
  const direct=await api('self-preview',{prompt:'请 @WorkBuddy 修改用量分析刷新按钮'});
  assert.equal(direct.decision,'unavailable');
  await api('settings',{enabled:false,maxAuto:1,access:{...access,workbuddy:'workspace'}});
  await assert.rejects(api('self-development',{...hitRequest,planId:preview.planId}),/变化/);
  assert.equal(calls.length,0);
});
test('本机预检运行失败或缺指标，明确区分无法核实与已达标，绝不启动模型',async t=>{
  const {api,calls,installs}=await mockDesk(t,{count:1,measure:async()=>{throw Error('测试超时')}});
  const job=await api('self-development',hitRequest);
  assert.equal(job.decision,'unverified');assert.match(job.summary,/超时/);
  assert.equal(calls.length,0);assert.equal(installs.length,0);
});

test('明确调整请求带问号仍检查目标，建议和只读请求不派发',()=>{
  assert.equal(objective('请把用量页刷新按钮调整到至少 44×44？').kind,'target');
  assert.ok(objective('你觉得需要把用量页刷新按钮调整到至少 44×44？').advice);
  assert.ok(objective('只分析，请把用量页刷新按钮调整到至少 44×44？').advice);
});
test('仅询问建议或可行性时，即使包含改成和尺寸也不进入付费计划',async t=>{
  const {api,calls}=await mockDesk(t,{count:1});
  for(const prompt of ['请给我一些协作台动效改进建议','你觉得把用量页刷新按钮改成至少 48×48 合适吗？','我只想听建议，暂时不用改','请只给出优化建议，看看如何设计鼠标反馈']){
    const plan=await api('self-preview',{prompt});
    assert.equal(plan.decision,'diagnosis',prompt);
    assert.equal(plan.calls,0);assert.equal(plan.autoInstall,false);
  }
  assert.equal(calls.length,0);
});
test('自我开发预检沿用点名规则，邮箱不换人，明确指定和勾选冲突时阻止提交',async t=>{
  const {api,calls}=await mockDesk(t,{count:1});
  const preview=prompt=>api('self-preview',{prompt});
  assert.deepEqual((await preview('调整首页布局，示例邮箱 desk@codex.com')).agents,['antigravity']);
  assert.deepEqual((await preview('请 @反重力 优化后端调度策略')).agents,['antigravity']);
  const directed=await preview('请让 Codex 把用量页刷新按钮调整到至少 48×48');
  assert.deepEqual(directed.agents,['codex']);assert.deepEqual(directed.files,['hub.css']);
  const different={prompt:'请 @WorkBuddy 修改用量页样式',agents:['codex']};
  const blocked=await api('self-preview',different);
  assert.equal(blocked.decision,'unavailable');assert.equal(blocked.calls,0);
  await assert.rejects(api('self-development',{...different,confirm:true}),/点名/);
  assert.equal(calls.length,0);
});
test('修改指令中的「是否」属于开关说明时继续预检，征求可行性时只做诊断',()=>{
  assert.equal(objective('请新增开关，控制是否显示历史时间').kind,'manual');
  assert.ok(!objective('请新增开关，控制是否显示历史时间').advice);
  assert.ok(objective('把按钮改成蓝色是否可行？').advice);
});
test('未达标的相同尺寸指令只变间距、乘号和句号仍阻止重派，实际改尺寸可以重新规划',async t=>{
  const {api,calls}=await mockDesk(t,{count:1,onCall:()=> '检查后没有改动。\nAGENT_NO_CHANGE\nAGENT_DONE'});
  const r=await finished(api,(await api('self-development',hitRequest)).id);
  assert.equal(r.selfCheck.outcome,'unchanged');
  const prompt=hitRequest.prompt.replace(' 44×44 像素','44 x 44像素').replace('。','');
  const near=await api('self-preview',{prompt});
  assert.equal(near.decision,'duplicate');assert.equal(near.previousId,r.id);assert.equal(near.calls,0);
  const next=await api('self-preview',{prompt:prompt.replace('44 x 44','48 x 48')});
  assert.equal(next.decision,'ready');assert.equal(next.kind,'target');assert.equal(calls.length,1);
});
