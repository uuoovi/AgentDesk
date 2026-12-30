import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {serve} from './server.mjs';

const agents=['codex','antigravity','workbuddy'];
async function setup(t,run){
  const temp=mkdtempDisposableSync(join(tmpdir(),'desk-session-')),state=temp.path,calls=[];
  const launch=()=>serve({state,port:0,status:()=>Object.fromEntries(agents.map(a=>[a,true])),
    usageRoots:Object.fromEntries(['codex','workbuddy','agy'].map(a=>[a,join(state,a)])),
    execute:async(agent,prompt,signal,cwd,items,writable,options)=>{
      calls.push({agent,prompt,cwd,items,writable,options});
      if(run)return run(calls.at(-1),signal,calls);
      return {text:'收到。\nAGENT_DONE',model:'hy4',finished:true};
    }});
  let server=await launch();
  t.after(async()=>{try{await server?.close()}finally{temp.remove()}});
  async function api(route,body,extra={}){
    const r=await fetch(server.url+'api/'+route,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      signal:AbortSignal.timeout(8000),headers:{'X-Agent-Desk':'local','content-type':'application/json',...extra}});
    const result=await r.json();if(!r.ok)throw Error(result.error||'HTTP '+r.status);return result;
  }
  async function done(id){
    for(let n=0;n<200;n++){
      const row=await api('task/'+id);
      if(!['running','queued'].includes(row.status))return row;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw Error('测试任务超时');
  }
  return {api,calls,state,done,get url(){return server.url},async restart(){await server.close();server=null;server=await launch()}};
}
const ask={prompt:'太阳系有几颗行星？',agents:['workbuddy'],goal:'answer',participation:'solo'};
test('固定响应按真实字节数声明长度，保留多字节摘要、增量、错误和二进制资源',async t=>{
  const desk=await setup(t);
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(desk.state,'room.sqlite'));
  const prompt='跨时段 🤝 预约\n“容量”';
  const ids=Array.from({length:300},()=>randomUUID());
  try{
    db.exec('BEGIN IMMEDIATE');
    const insert=db.prepare('INSERT INTO tasks(id,data) VALUES(?,?)');
    for(const [i,id] of ids.entries()){
      const createdAt=new Date(Date.UTC(2026,11,1)+60000*i).toISOString();
      insert.run(id,JSON.stringify({id,createdAt,updatedAt:createdAt,prompt,revision:1,agents:['codex'],messages:[],runs:[],status:'done'}));
    }
    db.exec('COMMIT');
  }finally{db.close()}
  const read=async(path,status=200,extra={})=>{
    const r=await fetch(desk.url+path,{headers:{'x-agent-desk':'local',...extra},signal:AbortSignal.timeout(8000)});
    const bytes=Buffer.from(await r.arrayBuffer());
    assert.equal(r.status,status);
    assert.equal(r.headers.get('content-length'),String(bytes.byteLength),path);
    assert.equal(r.headers.get('transfer-encoding'),null);
    assert.equal(r.headers.get('cache-control'),'no-store');
    return path.startsWith('api/')?JSON.parse(bytes):bytes;
  };
  const full=await read('api/state');
  assert.equal(full.tasks.length,300);
  assert.deepEqual(full.tasks.map(row=>row.id),ids.slice().reverse());
  assert.ok(full.tasks.every(row=>row.prompt===prompt));
  assert.deepEqual(await read('api/history'),full.tasks);
  assert.equal((await read('api/state',200,{'x-history-version':full.historyVersion})).tasks,undefined);
  assert.ok((await read('api/not-present',404)).error);
  assert.ok((await read('icons/agent-desk.png')).equals(readFileSync(new URL('./icons/agent-desk.png',import.meta.url))));
  assert.deepEqual(desk.calls,[]);
});
test('同一派发凭证仅执行一次，冲突、已删除和无效类型不能创建隐形任务',async t=>{
  const {api,calls,done}=await setup(t);
  const nonce={'X-Desk-Request':randomUUID()};
  const [a,b]=await Promise.all([api('tasks',ask,nonce),api('tasks',ask,nonce)]);
  assert.equal(a.id,b.id);await done(a.id);
  assert.equal(calls.length,1);assert.equal((await api('tasks',ask,nonce)).id,a.id);
  await assert.rejects(api('tasks',{...ask,prompt:'不同任务'},nonce),/请求标识/);
  await assert.rejects(api('tasks',ask,{'X-Desk-Request':'invalid'}),/请求标识/);
  await api('conversation',{id:a.id,action:'delete'});
  await assert.rejects(api('tasks',ask,nonce),/已删除|回收站/);
  assert.equal(calls.length,1);
});
test('变动回传仅传新摘要与移除标记，旧客户端、错代与重开仍可完整恢复',async t=>{
  const {api,done,restart}=await setup(t);
  const a=await done((await api('tasks',ask)).id);
  const x=await api('state'),read=h=>api('state',null,{'x-history-version':h,'x-desk-delta':'1'});
  const b=await done((await api('tasks',ask)).id);
  const y=await read(x.historyVersion);
  assert.equal(y.tasks,undefined);assert.deepEqual(y.delta.map(i=>i.id),[b.id]);
  assert.ok(!('messages' in y.delta[0]));assert.equal(y.delta[0].status,'done');
  assert.equal((await api('state',null,{'x-history-version':x.historyVersion})).tasks.length,2);
  assert.equal((await read('fake')).tasks.length,2);
  await api('conversation',{action:'delete',id:a.id});
  const z=await read(y.historyVersion);assert.deepEqual(z.delta,[{id:a.id,removed:true}]);
  await api('conversation',{action:'restore',id:a.id});
  assert.equal((await read(z.historyVersion)).delta[0].id,a.id);
  await restart();assert.equal((await read(z.historyVersion)).tasks.length,2);
});

const editFlow={name:'独立审阅',rules:'逐条说明证据，不能猜测。',criteria:['给出复现方法','列出验证边界'],
 stages:[{title:'需求',agent:'workbuddy',mode:'read',instruction:'按优先级归纳风险'},
         {title:'反例',agent:'codex',mode:'read',instruction:'找出原结论中的反例'}]};
test('流程库重启可用，编辑、回收、恢复乐观锁，拒绝越界、脚本、同文件负责人与改内置',async t=>{
 const {api,restart,calls}=await setup(t);
 const initial=await api('flows');assert.ok(initial.filter(x=>x.builtin).length>=3);
 assert.ok(initial.some(f=>f.stages.some(s=>s.mode==='parallel')));
 const flow=await api('flows',{action:'save',draft:editFlow});
 assert.equal(flow.revision,1);assert.equal(flow.name,editFlow.name);
 const change=(action,revision,draft)=>api('flows',{action,id:flow.id,revision,draft});
 await assert.rejects(change('save',0,editFlow),/已变化/);
 await assert.rejects(api('flows',{id:initial[0].id,action:'delete',revision:1}),/内置/);
 await assert.rejects(change('save',1,{...editFlow,stages:[{mode:'shell',title:'运行',instruction:'命令',agent:'codex'}]}),/阶段/);
 await assert.rejects(change('save',1,{...editFlow,workspace:'C:/private'}),/不支持/);
 const same=agents.map(agent=>({agent,title:'模块',brief:'脚本',files:['app.js']}));
 await assert.rejects(change('save',1,{...editFlow,stages:[{title:'实现',mode:'parallel',instruction:'按约定',modules:same}]}),/冲突/);
 await assert.rejects(change('save',1,{...editFlow,stages:[{title:'实现',mode:'parallel',instruction:'按约定',modules:same.map((s,i)=>({...s,files:[i?i+'.js':'../app.js']}))}]}),/路径|模块/);
 const saved=await change('save',1,{...editFlow,name:'逻辑校验'});
 assert.equal(saved.revision,2);await restart();
 const removed=await change('delete',2);assert.ok(removed.deletedAt);
 await assert.rejects(api('flow-run',{id:flow.id,revision:3,confirm:true,prompt:'题目'}),/回收|移除/);
 await change('restore',3);
 const result=(await api('flows')).find(x=>x.id===flow.id);assert.equal(result.name,saved.name);assert.equal(result.revision,4);
 assert.equal(calls.length,0);
});
test('审批关卡保存快照和用户决策，原始附件及结论经过确认传入下一位，不交出旧授权或工具日志',async t=>{
 const {api,restart,done,calls}=await setup(t,async({agent,options})=>{
   options.onEvent({type:'tool',tool:'example',detail:'不可转发的工具记录'});
   return {text:(agent==='workbuddy'?'结论甲':'结论乙')+'\nAGENT_DONE',model:'example',finished:true};
 });
 const f=await api('flows',{action:'save',draft:editFlow});
 const run={id:f.id,revision:f.revision,prompt:'梳理课程表可用性',attachments:[{name:'input.txt',data:Buffer.from('测试资料A').toString('base64')}]};
 await assert.rejects(api('flow-run',run),/确认/);assert.equal(calls.length,0);
 await assert.rejects(api('tasks',{...ask,flow:{id:f.id}}),/专用|流程/);
 const first=await done((await api('flow-run',{...run,confirm:true})).id);
 assert.equal(first.status,'done');assert.equal(first.flow.index,0);assert.equal(calls.length,1);
 assert.equal(calls[0].writable,false);assert.match(calls[0].prompt,/按优先级归纳风险/);
 await api('flows',{action:'save',id:f.id,revision:1,draft:{...editFlow,name:'已编辑',rules:'新版规范'}});
 await restart();
 const next={id:first.id,revision:first.revision,decision:'选择第二种布局',confirm:true};
 await assert.rejects(api('flow-next',{...next,confirm:'true'}),/确认/);
 await assert.rejects(api('flow-next',{...next,revision:0}),/已变化/);
 await assert.rejects(api('flow-next',{...next,agent:'antigravity'}),/不支持/);
 const outcomes=await Promise.allSettled([api('flow-next',next),api('flow-next',next)]);
 assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);
 const child=await done(outcomes.find(o=>o.status==='fulfilled').value.id);
 assert.equal(child.flow.previousId,first.id);assert.equal(child.flow.index,1);assert.equal(child.flow.name,editFlow.name);
 assert.deepEqual(child.agents,['codex']);assert.equal(calls.length,2);
 assert.equal(calls[1].items.length,1);assert.equal(calls[1].items[0].name,'input.txt');
 assert.match(calls[1].prompt,/结论甲/);assert.match(calls[1].prompt,/选择第二种布局/);
 assert.doesNotMatch(calls[1].prompt,/不可转发的工具记录|新版规范/);assert.equal(calls[1].writable,false);
 await assert.rejects(api('flow-next',next),/已变化|已交接/);
 await assert.rejects(api('flow-next',{...next,id:child.id,revision:child.revision}),/最后/);
 const old=await api('task/'+first.id);assert.equal(old.flow.nextId,child.id);
 await assert.rejects(api('follow-up',{id:first.id,prompt:'继续'}),/已交接/);
 const mark={id:child.id,revision:child.revision,checked:[0,1],confirm:true};
 await assert.rejects(api('flow-review',{...mark,checked:[0]}),/逐项/);
 await assert.rejects(api('flow-review',{...mark,checked:[1,1]}),/逐项/);
 const accepted=await api('flow-review',mark);
 assert.ok(accepted.flow.acceptedAt);
 const reopened=await api('flow-review',{id:child.id,revision:accepted.revision,reopen:true});
 assert.ok(!reopened.flow.acceptedAt);assert.equal(calls.length,2);
});
test('流程中途收紧权限后不把写操作降为文本成功，等待、失败和归档不得推进',async t=>{
 const {api,calls,done}=await setup(t);
 const f=await api('flows',{action:'save',draft:{...editFlow,stages:[editFlow.stages[0],{...editFlow.stages[1],mode:'project'}]}});
 const first=await done((await api('flow-run',{id:f.id,revision:1,prompt:'从零制作一个网页',confirm:true})).id);
 const s=await api('state');
 await api('access',{expectedAccess:s.settings.access,access:{...s.settings.access,codex:'read'}});
 await assert.rejects(api('flow-next',{id:first.id,revision:first.revision,confirm:true}),/只读|项目执行/);
 const archived=await api('conversation',{id:first.id,action:'archive'});
 await assert.rejects(api('flow-next',{id:first.id,revision:archived.revision,confirm:true}),/归档/);
 assert.equal(calls.length,1);
});
test('内置并行流程通过真实调度器，三处互斥工作目录，人工确认后进入独立复核',async t=>{
 const gate=Promise.withResolvers(),seen=[];
 const {api,calls,done}=await setup(t,async({agent,cwd,options,writable})=>{
   if(!options.parallelMember)return {text:'独立核对\nAGENT_DONE',model:'demo',finished:true};
   assert.ok(writable);seen.push(cwd);if(seen.length===3)gate.resolve();
   await Promise.race([gate.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('未并发')),3000).unref())]);
   const files={codex:{'engine.js':'window.ok=true;'},antigravity:{'index.html':'<!doctype html><html lang="zh"><meta charset="utf-8"><title>样例</title><h1>场地</h1></html>','style.css':'h1{color:red}','app.js':'console.log(1);'},workbuddy:{'storage.js':'window.v=2;','README.md':'说明'}}[agent];
   if(agent==='codex'){writeFileSync(join(cwd,'engine.js'),files['engine.js']);return '完成\nAGENT_DONE'}
   return Object.entries(files).map(([f,s])=>'AGENT_FILE '+f+'\n'+s+'\nAGENT_END_FILE').join('\n')+'\n回执\nAGENT_DONE';
 });
 await api('settings',{enabled:true,maxAuto:2});
 const web=(await api('flows')).find(f=>f.id==='builtin-web');
 const first=await done((await api('flow-run',{id:web.id,revision:web.revision,prompt:'从零制作离线场地预约网页',confirm:true})).id);
 assert.equal(first.status,'done',first.messages.at(-1).text);
 assert.equal(calls.length,3);assert.equal(new Set(seen).size,3);assert.equal(first.mergedFiles.length,6);
 const files=await api('deliveries');assert.ok(files.some(a=>a.taskId===first.id&&a.bundle));
 assert.ok(!JSON.stringify(files).includes(first.workspace));
 const review=await done((await api('flow-next',{id:first.id,revision:first.revision,confirm:true})).id);
 assert.equal(review.status,'done',review.messages.at(-1).text);assert.equal(calls.length,4);
 assert.equal(calls.at(-1).writable,false);assert.equal(review.workspace,first.workspace);
 assert.ok(existsSync(join(review.workspace,'index.html')));
});

test('WorkBuddy 允许无过滤的显式新 ID，隐藏、白名单与自定义能力仍限制选择',async()=>{
 const {workbuddyOptions,modelAllowed}=await import('./capabilities.mjs');
 const adv=['hy4std','hy4.1-flash','qwen4-max'];
 const state=workbuddyOptions({models:[{id:'lab-v2',supportsImages:false,supportsToolCall:false,apiKey:'禁止透出',url:'https://host.invalid'}]},adv);
 assert.deepEqual(Object.keys(state.models),[...adv,'lab-v2']);
 assert.ok(state.manualModels);assert.equal(state.advertisedCount,3);
 assert.equal(state.features['lab-v2'].images,false);assert.equal(state.features['lab-v2'].tools,false);
 assert.doesNotMatch(JSON.stringify(state),/禁止透出|host\.invalid/);
 for(const name of ['new-release','hy4std'])assert.ok(modelAllowed('workbuddy',name,state.models,state));
 for(const name of ['--arbitrary','constructor','__proto__','x\nflag','  '])assert.equal(modelAllowed('workbuddy',name,state.models,state),false);
 const filtered=workbuddyOptions({availableModels:['hy4std']},adv);
 assert.equal(filtered.manualModels,false);assert.deepEqual(Object.keys(filtered.models),['hy4std']);assert.equal(filtered.filtered,true);
 assert.equal(modelAllowed('workbuddy','qwen4-max',filtered.models,filtered),false);
 const hidden=workbuddyOptions({models:[{id:'hy4std',hidden:true}]},['hy4std']);
 assert.deepEqual(hidden.models,{});assert.equal(modelAllowed('workbuddy','hy4std',hidden.models,hidden),false);
 assert.equal(modelAllowed('codex','other',{'gpt-5':[]},state),false);
});
test('模型拒绝只影响该配置，不把一次模型不匹配判为全部助手未登录',async()=>{
 const {choose}=await import('./policy.mjs');
 const {classify}=await import('./events.mjs');
 assert.match(classify('Access denied: model foo is not available for this account'),/模型/);
 const info={workbuddy:{models:{old:[],next:[]},manualModels:true,status:'模型不可用',failedModel:'old'}};
 const pick=model=>choose({...ask,config:{models:{workbuddy:model}}},['workbuddy'],[],info,false);
 assert.throws(()=>pick('old'),/模型/);assert.deepEqual(pick('new-id').agents,['workbuddy']);
 info.workbuddy.status='未登录';assert.throws(()=>pick('next'),/没有可用/);
});
test('WorkBuddy 流式元数据读取实际名称，缺失回执不能冒充所选模型',async()=>{
 const {streamReader}=await import('./events.mjs');
 const parse=events=>{const r=streamReader('workbuddy',()=>{});for(const e of events)r.consume(e);return r.meta};
 assert.equal(parse([{type:'message',role:'assistant',providerData:{model:'actual1'}}]).model,'actual1');
 assert.equal(parse([{type:'assistant',providerData:{model:'actual2'},message:{model:'fallback'}},{type:'result',model:'fallback',result:'ok'}]).model,'actual2');
 assert.equal(parse([{type:'result',model:'actual3',result:'ok'}]).model,'actual3');
 assert.equal(parse([{type:'result',result:'ok'}]).model,undefined);
});
test('模型回执只统计非回收对话，区分请求和实际模型且不公开原始内容，按对话显式更换不改全局',async t=>{
 const {api,calls,done}=await setup(t);
 await api('settings',{enabled:true,maxAuto:3,models:{workbuddy:'hy4std'}});
 const item=await done((await api('tasks',ask)).id);
 let receipts=await api('model-evidence');
 const row=receipts.find(r=>r.agent==='workbuddy'&&r.model==='hy4std');
 assert.equal(row.done,1);assert.equal(row.actual,'hy4');assert.equal(row.different,1);
 assert.ok(!JSON.stringify(receipts).includes(item.prompt));
 const update={id:item.id,revision:item.revision,agent:'workbuddy',model:'hy4.1-flash',confirm:true};
 await assert.rejects(api('task-model',{...update,agent:'codex'}),/范围/);
 await assert.rejects(api('task-model',{...update,model:'--delete'}),/模型/);
 const updated=await api('task-model',update);assert.equal(updated.config.models.workbuddy,'hy4.1-flash');assert.equal(updated.runs[0].model,'hy4std');
 assert.equal(calls.length,1);await assert.rejects(api('task-model',update),/已变化/);
 assert.equal((await api('state')).settings.models.workbuddy,'hy4std');
 await done((await api('follow-up',{id:item.id,prompt:'给个例子'})).id);
 assert.equal(calls.at(-1).options.model,'hy4.1-flash');
 await api('conversation',{action:'delete',id:item.id});
 receipts=await api('model-evidence');assert.ok(!receipts.length);
});

test('按次验证 WorkBuddy 型号只用固定问句和空目录，重发去重且不改已有偏好',async t=>{
 const {api,calls,done}=await setup(t,async({options})=>({text:'DESK427',model:'hy4.1-flash-free',usage:{input:22,output:4,total:26},finished:true}));
 const request={agent:'workbuddy',model:'hy4.1-flash',confirm:true};
 const key={'X-Desk-Request':randomUUID()};
 await api('settings',{enabled:true,maxAuto:3,models:{workbuddy:'hy4std'}});
 for(const bad of [{confirm:1},{model:'--path'},{agent:'unknown'},{prompt:'fork'},{workspace:'C:\\'},{attachments:[]},{model:''}]){
   await assert.rejects(api('model-check',{...request,...bad}),/确认|型号|模型|支持|助手/);
 }
 assert.equal(calls.length,0);
 const [x,y]=await Promise.all([api('model-check',request,key),api('model-check',request,key)]);
 assert.equal(x.id,y.id);
 const result=await done(x.id);assert.equal(result.status,'done');assert.equal(result.modelCheck,true);
 assert.equal(calls.length,1);assert.equal(calls[0].options.model,request.model);
 assert.equal(calls[0].writable,false);assert.equal(calls[0].options.network,false);assert.equal(calls[0].options.review,true);
 assert.equal(calls[0].items.length,0);assert.equal(existsSync(calls[0].cwd),false);
 assert.match(calls[0].prompt,/DESK427/);assert.equal(result.tokens,26);
 assert.equal((await api('state')).settings.models.workbuddy,'hy4std');
 assert.equal((await api('model-evidence'))[0].actual,'hy4.1-flash-free');
 await assert.rejects(api('follow-up',{id:x.id,prompt:'继续'}),/验证/);
 await assert.rejects(api('task-model',{...request,id:x.id,revision:result.revision}),/更改模型/);
 assert.equal(calls.length,1);
});
test('模型检查不能把不符的回执记作成功、不能借继续自动探测，停用助手始终优先',async t=>{
 const {api,calls,done}=await setup(t,async()=>({text:'AGENT_MORE {"question":"继续"}',model:'bad',finished:true}));
 const request={agent:'workbuddy',model:'hy4std',confirm:true};
 const item=await done((await api('model-check',request)).id);
 assert.equal(item.status,'blocked');assert.equal(calls.length,1);
 assert.equal((await api('model-evidence'))[0].failed,1);
 await assert.rejects(api('resume',{id:item.id}),/验证/);
 await api('settings',{enabled:true,maxAuto:3,access:{workbuddy:'off',codex:'workspace',antigravity:'workspace'}});
 await assert.rejects(api('model-check',request),/停用/);
 assert.equal(calls.length,1);
});
test('长阶段报告保留首尾证据、截断提示，二次交接不丢之前的关键约定和用户补充',async t=>{
 const {api,calls,done}=await setup(t,async({agent})=>({text:agent==='workbuddy'?'通用约定甲'+'证'.repeat(5700)+'结论在末尾\nAGENT_DONE':'下一步意见\nAGENT_DONE',finished:true}));
 const draft={...editFlow,stages:[...editFlow.stages,{agent:'antigravity',title:'审查',mode:'read',instruction:'检查遗漏'}]};
 const f=await api('flows',{action:'save',draft});
 const first=await done((await api('flow-run',{id:f.id,revision:1,prompt:'核对合同文字',confirm:true})).id);
 const updated=await done((await api('follow-up',{id:first.id,prompt:'额外补充要求'})).id);
 const next=async row=>done((await api('flow-next',{id:row.id,revision:row.revision,decision:'用户决定保留 B',confirm:true})).id);
 const second=await next(updated);
 assert.match(calls.at(-1).prompt,/结论在末尾/);assert.match(calls.at(-1).prompt,/节选/);
 await next(second);
 const {prompt}=calls.at(-1);
 for(const word of ['通用约定甲','额外补充要求','结论在末尾','下一步意见','用户决定保留 B'])assert.ok(prompt.includes(word),word);
 assert.ok(prompt.length<13000);
});

test('工作流的上一份报告、模板路径与验收意见不产生读取授权，分支也只保留用户原始来源',async t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'desk-proof-'));t.after(()=>dir.remove());
  const file=join(dir.path,'should-stay-private.txt'),ok=join(dir.path,'provided.txt');
  writeFileSync(file,'报告不得读取这个文件');writeFileSync(ok,'用户指定的资料');
  const path=file.replaceAll('\\','/'),given=ok.replaceAll('\\','/');
  const {api,calls,done}=await setup(t,async({agent})=>({text:agent==='workbuddy'?'请检查 “'+path+'” @workbuddy\nAGENT_DONE':'已记录。\nAGENT_DONE',finished:true}));
  const draft={...editFlow,rules:'按规范评审。样例 “'+path+'” 仅用作说明。'};
  const f=await api('flows',{action:'save',draft});
  const intent='检查这份资料 "'+given+'"';
  const a=await done((await api('flow-run',{id:f.id,revision:f.revision,prompt:intent,confirm:true})).id);
  const b=await done((await api('flow-next',{id:a.id,revision:a.revision,confirm:true,decision:'只看文字'})).id);
  assert.equal(b.status,'done');assert.ok(calls.at(-1).prompt.includes('should-stay-private.txt'));
  const branch=await api('conversation',{id:b.id,action:'branch'});
  assert.ok(!branch.flow);
  const {taskInputs}=await import('./task-inputs.mjs');
  for(const item of [b,branch]){
    const seen=[],input=taskInputs(item,undefined,p=>seen.push(p));
    assert.equal(input.sourceCount,1);assert.deepEqual(seen,[ok]);
    assert.throws(()=>input.inspect({root:'source-2',path:'.'}),/授权/);
  }
  assert.equal(calls.at(-1).options.originalPrompt,intent);
});
test('回收站记录的旧链接不返回会话内容，恢复后链接可再次访问',async t=>{
  const {api,done}=await setup(t);
  const a=await done((await api('tasks',ask)).id);
  await api('conversation',{id:a.id,action:'delete'});
  await assert.rejects(api('task/'+a.id),/找不到|已删除|回收站/);
  await api('conversation',{id:a.id,action:'restore'});
  assert.equal((await api('task/'+a.id)).prompt,ask.prompt);
});

test('PowerShell 一起提交检查与查看时只对新交付 JS 独立运行 --check；不执行代码、不重派模型',async t=>{
  const {api,calls,done}=await setup(t,async({cwd,options,writable})=>{
    assert.equal(writable,true);
    writeFileSync(join(cwd,'app.js'),"throw Error('只能检查语法，不能执行');\n");
    options.onEvent({type:'tool',tool:'command_execution',ref:'batch',detail:'"C:\\Tools\\pwsh.exe" -Command "node --check .\\app.js\nnode --check .\\engine.js\nGet-ChildItem -Force | Select-Object Name,Length"'});
    options.onEvent({type:'result',tool:'command_execution',ref:'batch',exitCode:0,detail:'包含文件清单'});
    return {text:'按要求修改。\nAGENT_DONE',finished:true};
  });
  const row=await done((await api('tasks',{...ask,agents:['codex'],goal:'project',prompt:'开发网页应用'})).id);
  assert.equal(calls.length,1);assert.equal(row.kind,'工程');
  assert.equal(row.status,'done',row.messages.at(-1)?.text);
  assert.equal(row.runs[0].checks?.length||0,0,'复合命令本身不是验收凭证');
  assert.equal(row.verification?.type,'syntax');assert.ok(row.verification.passed);
  assert.equal(row.verification.details[0].path,'app.js');
  assert.equal(row.verification.details[0].exitCode,0);assert.equal(row.verification.details[0].digest,row.artifacts[0].digest);
  assert.match(row.messages.at(-1).text,/未运行|未做功能/);
});
test('输出伪造、失败、未匹配、别的文件、只读与语法错误不能冒充新交付验收',async t=>{
 const batch='node --check app.js\nGet-ChildItem';
 for(const [command,exit,ref,content,fail] of [
   ['Write-Output "node --check app.js"\nGet-ChildItem',0,'a'],
   [batch,1,'a'],[batch,0,'b'],['node --check other.js\nGet-ChildItem',0,'a'],
   [batch,0,'a','const = invalid',true],['Write-Output ok\nnode --check app.js\nGet-ChildItem',0,'a']
 ]){
  const {api,calls,done}=await setup(t,async({cwd,options})=>{
    writeFileSync(join(cwd,'app.js'),content||'const x=1');
    options.onEvent({type:'tool',tool:'command_execution',ref:'a',detail:command});
    options.onEvent({type:exit?'toolError':'result',tool:'command_execution',ref,exitCode:exit,detail:'node --check app.js passed'});
    return {text:'已修改。\nAGENT_DONE',finished:true};
  });
  const r=await done((await api('tasks',{...ask,agents:['codex'],goal:'project',prompt:'开发网页应用'})).id);
  assert.equal(r.status,'blocked',command);assert.equal(calls.length,1);
  if(fail){assert.equal(r.verification?.passed,false);assert.match(r.messages.at(-1).text,/语法/)}
  else assert.ok(!r.verification);
 }
});

test('Windows 客户端回执可能对相对路径分隔符二次转义，仍只提取语法补验目标',async()=>{
 const {checkRecorder}=await import('./events.mjs');
 const run={},record=checkRecorder(run);
 const event={type:'tool',tool:'command_execution',ref:'item_20',detail:'"C:\\\\prefixed runtime\\\\pwsh.exe" -Command "node --check .\\\\app.js\nnode --check .\\\\src\\\\lib.js\nGet-ChildItem -Force | Select-Object Name,Length"'};
 record(event);record({...event,type:'result',exitCode:0,detail:'...'});
 assert.deepEqual(run.syntaxTargets,['app.js','src/lib.js']);assert.equal(run.checks,undefined);
});

async function labWeb(t,hook){
  const f=await setup(t,({agent,cwd,options,writable,prompt})=>{
    if(!writable)return {text:'先确认时间，再用 window.Sample。\nAGENT_DONE',finished:true};
    if(options.focused)return hook({agent,cwd,options,prompt});
    if(agent==='codex'){writeFileSync(join(cwd,'engine.js'),'window.Sample=1;');return '完成\nAGENT_DONE'}
    const files=agent==='workbuddy'?{'storage.js':'window.Store=true;','README.md':'初稿说明'}:{'index.html':'<title>样例</title><script src="app.js"></script>','style.css':'h1{color:red}','app.js':'window.App=1;'};
    return Object.entries(files).map(([k,v])=>'AGENT_FILE '+k+'\n'+v+'\nAGENT_END_FILE').join('\n')+'\n已交付。\nAGENT_DONE';
  });
  await f.api('settings',{enabled:true,maxAuto:2});
  const flow=(await f.api('flows')).find(x=>x.id==='builtin-web');
  const task=await f.done((await f.api('flow-run',{id:flow.id,revision:flow.revision,prompt:'从零制作离线预约网页',confirm:true})).id);
  assert.equal(task.status,'done',task.messages.at(-1).text);assert.equal(f.calls.length,3);
  const request={id:task.id,revision:task.revision,agent:'antigravity',files:['app.js'],prompt:'只调整提示',confirm:true};
  return {...f,task,request};
}
test('先定接口再并行的内置流程只问一次，摘要显示真实目标、当前阶段和待处理关卡',async t=>{
 const {api,calls,done}=await setup(t);
 const p=(await api('flows')).find(f=>f.id==='builtin-contract');
 assert.ok(p);assert.deepEqual(p.stages.map(s=>s.mode),['read','parallel']);
 const prompt='从零做一个离线练习记录器';
 const row=await done((await api('flow-run',{id:p.id,revision:1,prompt,confirm:true})).id);
 assert.equal(calls.length,1);assert.equal(calls[0].writable,false);assert.match(calls[0].prompt,/接口/);
 const shelf=async id=>(await api('state')).tasks.find(r=>r.id===id);
 const info=await shelf(row.id);
 assert.equal(info.prompt,prompt);assert.equal(info.workflow.step,1);assert.equal(info.workflow.count,2);
 assert.equal(info.workflow.stage,p.stages[0].title);assert.equal(info.workflow.state,'handoff');
 const second=await done((await api('flow-run',{id:'builtin-check',revision:1,prompt,confirm:true})).id);
 const last=await done((await api('flow-next',{id:second.id,revision:second.revision,confirm:true})).id);
 assert.equal((await shelf(second.id)).workflow.state,'sent');assert.equal((await shelf(last.id)).workflow.state,'review');
 await api('flow-review',{id:last.id,revision:last.revision,confirm:true,checked:[0,1]});
 assert.equal((await shelf(last.id)).workflow.state,'accepted');
});
test('明确指定一人一文件追改，跳过另外两人，继承原流程并交付完整六文件包和改动回执',async t=>{
 const {api,calls,done,task,request}=await labWeb(t,({agent,prompt,options,cwd})=>{
   assert.equal(agent,'antigravity');assert.match(prompt,/只调整提示/);assert.ok(options.fileSubmission);
   assert.notEqual(cwd,task.workspace);assert.ok(existsSync(join(cwd,'engine.js')));
   return 'AGENT_PATCH app.js\nwindow.App=1;\nAGENT_WITH\nwindow.App=2;\nAGENT_END_PATCH\n更新提示\nAGENT_DONE';
 });
 for(const bad of [{agent:'codex'},{files:['storage.js']},{files:['app.js','app.js']},{files:[]},{confirm:false},{prompt:''},{revision:0},{workspace:'X'},{agent:'other'}]){
   await assert.rejects(api('module-fix',{...request,...bad}),/文件|范围|确认|助手|变化|不支持|填写|模块/);
 }
 const nonce={'x-desk-request':randomUUID()};
 const result=await done((await api('module-fix',request,nonce)).id);
 assert.equal(result.status,'done',result.messages.at(-1).text);assert.equal(result.agents.length,1);
 assert.equal(result.runs.length,1);assert.equal(result.used,0);assert.equal(calls.length,4);
 assert.deepEqual(result.mergedFiles,['app.js']);assert.equal(result.verification.passed,true);
 assert.equal(readFileSync(join(task.workspace,'app.js'),'utf8').trim(),'window.App=2;');
 assert.equal(result.flow.previousId,task.id);assert.equal(result.flow.stages[result.flow.index+1].mode,'read');
 assert.equal((await api('module-fix',request,nonce)).id,result.id);
 await assert.rejects(api('module-fix',request),/交接|变化/);assert.equal(calls.length,4);
 const bundle=result.artifacts.find(f=>f.fullScope);
 assert.ok(bundle);assert.equal(bundle.parts.length,6);assert.match(bundle.name,/完整|模块/);
 const {readArtifact}=await import('./artifacts.mjs');
 assert.equal(readArtifact(result,bundle.id).data.length,bundle.size);
 const reviewed=await done((await api('flow-next',{id:result.id,revision:result.revision,confirm:true})).id);
 assert.equal(reviewed.status,'done');assert.equal(calls.length,5);assert.equal(calls.at(-1).writable,false);
});
test('单模块修改仍受权限、只改选中文件与并发变更检查约束，不能暗中恢复三人调用',async t=>{
 const {api,calls,done,task,request}=await labWeb(t,({cwd})=>{
   writeFileSync(join(cwd,'engine.js'),'window.Sample=2;');
   writeFileSync(join(cwd,'app.js'),'window.App=3;');
   return '调整完成\nAGENT_DONE';
 });
 await assert.rejects(api('follow-up',{id:task.id,prompt:'只改一点点'}),/三人|追改|重新/);
 const state=await api('state');
 const set=async access=>api('access',{expectedAccess:(await api('state')).settings.access,access});
 await set({...state.settings.access,codex:'read'});
 const data={...request,agent:'codex',files:['engine.js']};
 await assert.rejects(api('module-fix',data),/只读/);assert.equal(calls.length,3);
 await set(state.settings.access);
 const rejected=await done((await api('module-fix',data)).id);
 assert.equal(rejected.status,'blocked');assert.match(rejected.messages.at(-1).text,/范围/);
 assert.equal(calls.length,4);assert.equal(readFileSync(join(task.workspace,'engine.js'),'utf8'),'window.Sample=1;');
 assert.equal(readFileSync(join(task.workspace,'app.js'),'utf8').trim(),'window.App=1;');
});
test('已改动的交付基线在扣费前停止追改，回收站及错误路由不能挪用原工程权限',async t=>{
 const {api,calls,task,request}=await labWeb(t,()=>{throw Error('不得调用')});
 await assert.rejects(api('tasks',{...ask,focused:true}),/专用|模块/);
 writeFileSync(join(task.workspace,'app.js'),'// 用户已改');
 await assert.rejects(api('module-fix',request),/已变化|变更|已更改|版本/);assert.equal(calls.length,3);
 await api('conversation',{id:task.id,action:'delete'});
 await assert.rejects(api('module-fix',request),/有效|回收|删除|移除/);assert.equal(calls.length,3);
});

test('交接前可准确查看并排除助手报告，后续不会重新带入已排除的节选',async t=>{
 const {api,calls,done}=await setup(t,async({agent})=>({text:(agent==='workbuddy'?'第一阶段唯一信息':'其他说明')+'\nAGENT_DONE',finished:true}));
 const draft={...editFlow,stages:[...editFlow.stages,{agent:'antigravity',title:'独立核对',mode:'read',instruction:'查验'}]};
 const f=await api('flows',{action:'save',draft});
 const a=await done((await api('flow-run',{id:f.id,revision:1,prompt:'保留这个正式目标',confirm:true})).id);
 const ref={id:a.id,revision:a.revision};
 const preview=await api('flow-materials',ref);assert.equal(calls.length,1);assert.match(preview.reports[0].report,/第一阶段唯一信息/);
 assert.ok(!JSON.stringify(preview).includes('sessionId'));
 await assert.rejects(api('flow-next',{...ref,includeReports:'false',confirm:true}),/布尔|报告/);
 const b=await done((await api('flow-next',{...ref,confirm:true,includeReports:false,decision:'用户要求甲'})).id);
 assert.doesNotMatch(calls.at(-1).prompt,/第一阶段唯一信息/);
 const c=await done((await api('flow-next',{id:b.id,revision:b.revision,confirm:true})).id);
 assert.equal(c.status,'done');assert.match(calls.at(-1).prompt,/保留这个正式目标/);assert.match(calls.at(-1).prompt,/用户要求甲/);
 assert.doesNotMatch(calls.at(-1).prompt,/第一阶段唯一信息/);assert.equal(calls.length,3);
});

test('永久移除中间阶段会修复前后链接，末尾彻底移除后可以重新确认，不重放已有任务',async t=>{
 const {api,done,calls}=await setup(t);
 const draft={...editFlow,stages:[...editFlow.stages,{title:'核验',agent:'codex',mode:'read',instruction:'查验'}]};
 const f=await api('flows',{action:'save',draft});
 const a=await done((await api('flow-run',{id:f.id,revision:1,prompt:'核对提纲',confirm:true})).id);
 const next=async row=>done((await api('flow-next',{id:row.id,revision:row.revision,confirm:true})).id);
 const b=await next(a),c=await next(b);
 const remove=async row=>{
   await api('conversation',{id:row.id,action:'delete'});
   await api('conversation',{id:row.id,action:'purge'});
 };
 await remove(b);
 const left=await api('task/'+a.id),right=await api('task/'+c.id);
 assert.equal(left.flow.nextId,c.id);assert.equal(right.flow.previousId,a.id);assert.equal(calls.length,3);
 await assert.rejects(api('task/'+b.id),/不存在|找不到/);
 await remove(c);const reopened=await api('task/'+a.id);
 assert.equal(reopened.flow.nextId,undefined);assert.equal(calls.length,3);
 await assert.rejects(next(a),/变化/);assert.equal(calls.length,3);
 assert.equal((await next(reopened)).status,'done');assert.equal(calls.length,4);
});

test('逐件读取交付附带原始摘要且不能把链接变成任意文件读取；被改、回收后拒绝',async t=>{
 const {api,task,url,calls}=await labWeb(t,()=>{throw Error('不得再次派发')});
 const item=task.artifacts.find(a=>a.bundle);
 const path='delivery/'+task.id+'/'+item.id;
 const index=await api(path);assert.equal(index.files.length,6);
 const file=index.files.find(x=>x.path==='app.js');
 assert.match(file.digest,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(index).includes('sessionId'),false);
 assert.ok(!JSON.stringify(index).includes('workspace'));
 const get=idx=>fetch(url+'api/'+path+'/'+idx,{headers:{'x-agent-desk':'local'},signal:AbortSignal.timeout(4000)});
 for(const bad of ['-1','6','999999','1/2','engine.js','01','%2e%2e%2fapp.js'])assert.equal((await get(bad)).status,404);
 const r=await get(file.index);assert.equal(r.status,200);assert.match(r.headers.get('content-disposition'),/^attachment;/);
 assert.equal((await r.text()).trim(),'window.App=1;');
 writeFileSync(join(task.workspace,'app.js'),'不应展示新正文');
 assert.equal((await get(file.index)).status,404);
 assert.equal((await get(index.files.find(x=>x.path==='engine.js').index)).status,200);
 await api('conversation',{id:task.id,action:'delete'});await assert.rejects(api(path),/交付|访问|删除/);
 assert.equal((await get(0)).status,404);assert.equal(calls.length,3);
});

test('派发回执可跨服务重开并保障后续对话不二次扣费，已彻底删除任务也不会因旧请求复活',async t=>{
 const {api,calls,done,restart,state}=await setup(t);
 const key={'X-Desk-Request':randomUUID()},next={'X-Desk-Request':randomUUID()};
 const a=await done((await api('tasks',ask,key)).id);
 await restart();const same=await api('tasks',ask,key);
 assert.equal(same.id,a.id);assert.equal(same.alreadySubmitted,true);assert.equal(calls.length,1);
 const update={id:a.id,prompt:'那月球呢？'};
 await done((await api('follow-up',update,next)).id);assert.equal(calls.length,2);
 await restart();assert.equal((await api('follow-up',update,next)).alreadySubmitted,true);
 await assert.rejects(api('follow-up',{...update,prompt:'火星？'},next),/请求标识/);
 assert.equal(calls.length,2);
 await api('conversation',{id:a.id,action:'delete'});await api('conversation',{id:a.id,action:'purge'});
 await restart();await assert.rejects(api('tasks',ask,key),/删除|回收/);assert.equal(calls.length,2);
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(join(state,'room.sqlite'),{readOnly:true});
 try{
   const rows=db.prepare('SELECT * FROM desk_dispatch').all();
   assert.equal(rows.length,2);assert.ok(!JSON.stringify(rows).includes(ask.prompt));
 }finally{db.close()}
});

test('全队重跑还要确认当前版本，防止两个窗口按旧交付重复派发',async t=>{
 const {api,task,calls}=await labWeb(t,()=>{throw Error('旧页面不得再次派发')});
 const args={id:task.id,rerunTeam:true,prompt:'重做提示'};
 await assert.rejects(api('follow-up',args),/版本|变化/);
 await api('conversation',{id:task.id,action:'rename',title:'最新交付'});
 await assert.rejects(api('follow-up',{...args,revision:task.revision}),/版本|变化/);
 assert.equal(calls.length,3);
});

test('实验复制途中失败时只回收新建目录，不碰已有目录和越界路径',async t=>{
 const {copyWorkspace}=await import('./module-store.mjs');
 const local=mkdtempDisposableSync(join(tmpdir(),'desk-copy-failure-'));
 t.after(()=>local.remove());
 const root=local.path,target=join(root,'copy'),keep=join(root,'keep.txt');
 writeFileSync(keep,'keep');
 const content=new Map([['first/a.txt','ok'],['first/a.txt/b.txt','bad']]);
 assert.throws(()=>copyWorkspace(content,target));
 assert.equal(existsSync(target),false);
 assert.throws(()=>copyWorkspace(new Map([['../outside.txt','bad']]),target));
 assert.equal(existsSync(join(root,'outside.txt')),false);assert.equal(existsSync(target),false);
 assert.throws(()=>copyWorkspace(content,root),{code:'EEXIST'});
 assert.equal(readFileSync(keep,'utf8'),'keep');
 copyWorkspace(new Map([['first/a.txt','ok']]),target);
 assert.equal(readFileSync(join(target,'first','a.txt'),'utf8'),'ok');
});
test('工程导入遇到瞬时锁仅重试提交，重新核验来源、目录、冲突与停止；持续锁有界失败',async t=>{
 const {importArchiveProject}=await import('./broker.mjs');
 const {mkdirSync,realpathSync,renameSync,readdirSync}=await import('node:fs');
 const temp=mkdtempDisposableSync(join(tmpdir(),'desk-import-lock-'));t.after(()=>temp.remove());
 const root=realpathSync(temp.path),src=join(root,'src');
 mkdirSync(src);writeFileSync(join(src,'main.js'),'original');
 for(const mode of ['busy','blocked','new','changed','stop','invalid']){
   const parent=join(root,'task-'+mode);mkdirSync(parent);
   const current={workspace:parent,attachments:[{id:'zip',name:'project.zip'}],importArchive:true,importArchiveId:'zip'};
   const c=new AbortController();let calls=0;
   const run=()=>importArchiveProject(current,{root:src,archives:[{id:'zip'}]},root,c.signal,(stage,target)=>{
     calls++;
     if(mode==='busy'&&calls===2)return renameSync(stage,target);
     if(mode==='new'){mkdirSync(target);writeFileSync(join(target,'mine'),'keep')}
     if(mode==='changed')writeFileSync(join(stage,'main.js'),'modified');
     if(mode==='stop')c.abort();
     throw Object.assign(Error('locked'),{code:mode==='invalid'?'EINVAL':mode==='blocked'?'EBUSY':'EPERM'});
   });
   if(mode==='busy'){
     await run();assert.equal(calls,2);assert.equal(readFileSync(join(current.workspace,'main.js'),'utf8'),'original');
   }else{
     await assert.rejects(run(),({message,name,code})=>mode==='stop'?name==='AbortError':mode==='invalid'?code==='EINVAL':
       mode==='blocked'?message.includes('占用'):mode==='changed'?message.includes('回读'):message.includes('变化'));
     assert.equal(calls,mode==='blocked'?4:1);assert.equal(current.workspace,parent);
     if(mode==='new')assert.equal(readFileSync(join(parent,'project','mine'),'utf8'),'keep');
   }
   assert.equal(readdirSync(parent).some(x=>x.startsWith('.import-')),false);
   assert.equal(readFileSync(join(src,'main.js'),'utf8'),'original');
 }
});

test('协作蓝图 · 三人合并与追改各存实际版本，保留原轮归属，不重复请求',async t=>{
 const {createHash}=await import('node:crypto');
 const {createRequire}=await import('node:module');
 const {build}=createRequire(import.meta.url)('./blueprint-facts.js');
 const {api,done,calls,task,request}=await labWeb(t,()=>{
   return 'AGENT_PATCH app.js\nwindow.App=1;\nAGENT_WITH\nwindow.App=2;\nAGENT_END_PATCH\n提示改好了\nAGENT_DONE';
 });
 const before=task.blueprintRounds?.at(-1);
 assert.ok(before,'合并后保留本轮快照');
 assert.deepEqual(before.runIds,task.runs.slice(task.roundStart).map(r=>r.id));
 assert.equal(before.taskId,task.id);assert.ok(task.runs.every(r=>r.roundStart===task.roundStart));
 assert.equal(before.modules.length,3);assert.equal(before.versions.length,6);
 assert.ok(before.started<=before.mergedAt&&before.mergedAt<=before.ended);
 assert.doesNotMatch(JSON.stringify(before),/window\.Sample|AGENT_|\\Users\\|\.workspace|prompt|error|brief|detail|report|command/);
 for(const m of before.modules){
  const call=task.runs.find(r=>r.agent===m.agent);
  assert.ok(m.submittedAt>=call.ended&&m.submittedAt<=before.mergedAt);
  assert.equal(m.mergedAt,before.mergedAt);
  for(const path of m.files){
    const file=before.versions.find(v=>v.path===path);
    assert.equal(file.agent,m.agent);assert.equal(file.source,'merge');
    assert.equal(file.digest,createHash('sha256').update(readFileSync(join(task.workspace,path))).digest('hex'));
  }
 }
 const nonce={'x-desk-request':randomUUID()};
 const revised=await done((await api('module-fix',request,nonce)).id);
 assert.equal((await api('module-fix',request,nonce)).id,revised.id);
 assert.equal(revised.status,'done');assert.equal(calls.length,4);
 const change=revised.blueprintRounds?.at(-1);
 assert.equal(change.taskId,revised.id);
 assert.equal(change.versions.length,1);assert.equal(change.versions[0].agent,'antigravity');
 const old=before.versions.find(v=>v.path==='app.js');
 assert.notEqual(change.versions[0].digest,old.digest);
 const prior=await api('task/'+task.id);
 assert.deepEqual(prior.blueprintRounds.at(-1),before);
 assert.ok(build(prior).versions.some(v=>v.path==='app.js'&&v.digest===old.digest&&v.source==='merge'));
 assert.ok(build(revised).versions.some(v=>v.digest===change.versions[0].digest&&v.source==='merge'));
 assert.ok(build(prior,{at:before.mergedAt-1}).result.merged===false);
 assert.ok(build(prior,{at:before.mergedAt}).result.merged);
});


test('协作蓝图 · 不保存额外正文，限定十二轮和 96 KiB，拒绝跨轮或无调用的伪快照',async()=>{
 const {saveBlueprintRound}=await import('./blueprint-records.mjs');
 const task={id:'fixture',status:'blocked',runs:[],modules:[],moduleSpecs:[{agent:'codex',title:'示例',files:['lib.js','.env']}]};
 for(let i=0;i<16;i++){
  const run={agent:'codex',id:'call-'+i,roundStart:i,events:[{type:'reasoning',detail:'不要存储思考内容'}]};
  task.roundStart=i;task.runs.push(run);
  task.modules=[{agent:'codex',status:'saved',title:'password=private',submittedAt:10+i,files:['lib.js','auth.json'],report:'不要记录原文',brief:'不要记录工作说明'}];
  task.verification={started:i+10,ended:i+19,summary:'不要记录错误正文',passed:false};
  saveBlueprintRound(task,i+5,i+25);
 }
 assert.equal(task.blueprintRounds.length,12);assert.equal(task.blueprintRoundsOmitted,4);
 assert.equal(task.blueprintRounds[0].roundStart,4);
 assert.deepEqual(task.blueprintRounds[0].modules[0].files,['lib.js']);
 assert.doesNotMatch(JSON.stringify(task.blueprintRounds),/不要|password|private|auth\.json|\.env/);
 const before=JSON.stringify(task.blueprintRounds);
 task.roundStart=16;saveBlueprintRound(task,100,200);
 assert.equal(JSON.stringify(task.blueprintRounds),before);
 task.runs.push({id:'call-16',agent:'codex',roundStart:15});
 saveBlueprintRound(task,100,200);
 assert.equal(JSON.stringify(task.blueprintRounds),before);
 assert.equal(task.blueprintRoundsOmitted,5);
 task.runs.at(-1).roundStart=16;
 task.moduleSpecs[0].files=Array.from({length:120},(_,i)=>'内容'.repeat(105)+i+'.js');
 task.modules[0].files=task.moduleSpecs[0].files;
 saveBlueprintRound(task,100,200);
 assert.ok(Buffer.byteLength(JSON.stringify(task.blueprintRounds))<=96*1024);
 assert.ok(task.blueprintRoundsOmitted>5);
});
