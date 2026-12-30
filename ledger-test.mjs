import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as usage from './usage.mjs';
import {serve} from './server.mjs';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const task={id:'t',tokens:0,runs:[{agent:'workbuddy',sessionId:'sid',status:'failed'}]};
const records=[['d','workbuddy','m','p','workbuddy:sid',1,2,3,4,0,0,10,1,0,[],2],
 ['d','workbuddy','n','p','workbuddy:sid',2,3,4,5,0,0,14,2,0,[],1],
 ['d','codex','m','p','codex:sid',75,25,0,50,10,1,0,1,0,[]]];
const ledger={'workbuddy:sid':{task:'t'},'codex:sid':{task:'t'}};
test('失败任务没有终态用量时从唯一会话补齐，积分按全部模型求和，不污染已存数据',()=>{
 const read=usage.createRunReconciler();
 const t=read(task,{rows:records},ledger);
 assert.equal(t.tokens,24);assert.equal(t.runs[0].credits,3);
 assert.deepEqual(t.runs[0].usage,{input:15,output:9,cache:5,write:7,reasoning:0,total:24});
 assert.equal(t.runs[0].usageSource,'ledger');assert.equal(task.tokens,0);assert.equal(task.runs[0].usage,undefined);
});
test('唯一会话匹配按助手区分，重复关联或其他任务不重复记账',()=>{
 const read=usage.createRunReconciler();
 for(const info of [null,{task:'other'},undefined]){
   const t=read(task,{rows:records},{'workbuddy:sid':info});
   assert.equal(t.runs[0].usage,undefined);assert.equal(t.runs[0].credits,undefined);
 }
 const t=read({...task,runs:[{agent:'codex',sessionId:'sid',status:'done'}]},{rows:records},ledger);
 assert.equal(t.tokens,150);assert.equal(t.runs[0].credits,undefined);
});
test('实时与账本的差值单列，重复读取不叠加，尚在运行不提前结算',()=>{
 const read=usage.createRunReconciler();
 const req={...task,tokens:12,runs:[{...task.runs[0],usage:{total:12}}]};
 const snapshot={rows:records};
 for(const result of [read(req,snapshot,ledger),read(req,snapshot,ledger)]){
   assert.equal(result.runs[0].usage.total,12);assert.equal(result.runs[0].meterTotal,24);assert.equal(result.tokens,12);
 }
 assert.equal(read({...task,runs:[{...task.runs[0],status:'running'}]},snapshot,ledger).tokens,0);
});
test('空闲轮询跳过历史传输，任务更新与永久删除会让旧版本失效',async t=>{
 const state=mkdtempSync(join(tmpdir(),'desk-ledger-'));
 const desk=await serve({state,port:0,status:()=>({codex:true}),usageRoots:{codex:join(state,'empty')},execute:async()=> '已答复\nAGENT_DONE'});
 t.after(()=>desk.close());
 const call=async(path,data,revision)=>{
   const res=await fetch(desk.url+'api/'+path,{headers:{'x-agent-desk':'local','content-type':'application/json',...(revision?{'x-history-version':revision}:{})},
    method:data?'POST':'GET',body:data&&JSON.stringify(data),signal:AbortSignal.timeout(5000)});
   assert.equal(res.status<400,true);return res.json();
 };
 const first=await call('state');assert.ok(first.historyVersion);
 const unchanged=await call('state',null,first.historyVersion);assert.equal(unchanged.tasks,undefined);
 const {id}=await call('tasks',{agents:['codex'],prompt:'test',goal:'answer'});
 for(let i=0;i<50;i++){if((await call('task/'+id)).status==='done')break;await delay(20)}
 const next=await call('state',null,first.historyVersion);assert.equal(next.tasks[0].id,id);
 await call('conversation',{id,action:'delete'});const gone=await call('state',null,next.historyVersion);assert.deepEqual(gone.tasks,[]);
 await call('conversation',{id,action:'purge'});const purged=await call('state',null,gone.historyVersion);assert.deepEqual(purged.tasks,[]);
 assert.notEqual(gone.historyVersion,purged.historyVersion);
});
test('子会话只归明确父链，歧义、独立归属、循环、差异不叠加',()=>{
 const row=id=>['d','codex','m','p','codex:'+id,3,5,0,2,0,1,0,1,0,[]];
 const snapshot={rows:[records[2],...['a','b','c','d','x','y','z'].map(row)],sessionParents:{
  'codex:a':'codex:sid','codex:b':'codex:a','codex:c':'codex:sid','codex:d':'codex:sid',
  'codex:x':'codex:y','codex:y':'codex:x','codex:z':'workbuddy:sid'}};
 const original={...ledger,'codex:c':{task:'other'},'codex:d':null};
 const r={agent:'codex',sessionId:'sid',status:'done',usage:{total:150,cache:25}};
 const read=usage.createRunReconciler();
 const result=read({...task,runs:[r]},snapshot,original);
 assert.equal(result.tokens,170);assert.equal(result.runs[0].meterTotal,150);
 assert.deepEqual(result.runs[0].nestedUsage,{count:2,total:20,cache:10,included:true});
 const linked=read.ledger(snapshot,original);
 assert.equal(linked['codex:b'].task,'t');assert.equal(linked['codex:c'].task,'other');
 assert.equal(linked['codex:d'],null);assert.ok(!linked['codex:x']&&!linked['codex:y']&&!linked['codex:z']);
 assert.ok(!('codex:a' in original));
 assert.equal(read({...task,runs:[{...r,usage:undefined}]},snapshot,original).tokens,170);
 const differs=read({...task,runs:[{...r,usage:{total:170}}]},snapshot,original);
 assert.equal(differs.tokens,170);assert.equal(differs.runs[0].nestedUsage.included,false);
 assert.equal(read({...task,runs:[r]},snapshot,{...original,'codex:sid':null}).tokens,150);
});
test('历史缺失会话仅以唯一隔离目录、明确时间和唯一执行回执补齐',()=>{
 const root=join(tmpdir(),'agent-desk-modules-a2B3c4','antigravity').toLowerCase();
 const r={agent:'antigravity',id:'run1',role:'并行开发',status:'failed',workspace:root,started:10000,ended:20000};
 const current={...task,selfDev:true,moduleWorkspaces:{antigravity:root},runs:[r]};
 const claim={task:task.id,run:r.id,project:root,started:r.started,ended:r.ended,role:r.role,status:r.status};
 const row=['d','agy','m',root,'agy:gone',3,5,0,2,0,0,0,1,0,[]];
 const snapshot={rows:[row],sessionTimes:{'agy:gone':[11500,19000]},sources:{agy:{state:'ok'}}};
 const read=usage.createRunReconciler();
 const matched=read(current,snapshot,ledger,[claim]);
 assert.equal(matched.tokens,10);assert.equal(matched.runs[0].usageSource,'workspaceLedger');
 assert.equal(matched.runs[0].sessionId,undefined);assert.equal(read.ledger(snapshot,ledger,[claim])['agy:gone'].task,task.id);
 for(const [snap,direct,claims] of [
  [snapshot,ledger,[claim,claim]],[snapshot,{...ledger,'agy:gone':null},[claim]],
  [{...snapshot,sessionTimes:{'agy:gone':[9000,19000]}},ledger,[claim]],
  [{...snapshot,rows:[row,[...row.slice(0,4),'agy:second',...row.slice(5)]]},ledger,[claim]],
  [{...snapshot,sources:{agy:{state:'partial'}}},ledger,[claim]],
  [{...snapshot,sessionTimes:{}},ledger,[claim]],[snapshot,ledger,[]]
 ])assert.equal(read(current,snap,direct,claims).tokens,0);
 const ordinary=join(tmpdir(),'user','antigravity').toLowerCase();
 assert.equal(read(current,{...snapshot,rows:[row.map(a=>a===root?ordinary:a)]},ledger,[{...claim,project:ordinary}]).tokens,0);
});
