import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const analyze=(runs,now=12000)=>runInNewContext(readFileSync(new URL('./team-insights.js',import.meta.url),'utf8')+'\nmeasureTeam(runs,now)',{runs,now});
const run=(agent,started,ended,usage,status='done')=>({agent,started,ended,status,usage});
test('用不同助手的交集展示真实重叠，空档和同一人重入不算并发',()=>{
 const rows=[run('codex',1000,6000),run('codex',2000,3000),run('workbuddy',2000,5000),run('antigravity',4000,7000),run('workbuddy',9000,10000)];
 const result=analyze(rows);
 assert.equal(result.triple,1000);assert.equal(result.shared,4000);
 assert.equal(result.duration,9000);assert.equal(result.active,7000);
 assert.equal(result.peak,3);assert.equal(result.receipts,0);assert.equal(result.total,null);
});
test('不连接首尾相邻的区间，未记录中断时间不补成当前时间',()=>{
 const result=analyze([run('codex',1000,2000),run('workbuddy',2000,3000),run('antigravity',3000,undefined,null,'stopped'),run('codex',11000,undefined,null,'running')]);
 assert.equal(result.active,3000);assert.equal(result.peak,1);
 assert.equal(result.shared,0);assert.equal(result.untimed,1);
 assert.equal(result.rows.find(r=>r.agent==='antigravity').segments.length,0);
 assert.equal(result.rows.find(r=>r.agent==='codex').segments.length,2);
});
test('只对有回执的调用汇总，失败的缓存及积分纳入总账，未知不填零',()=>{
 const r=analyze([run('codex',10,20,{total:100,cache:80}),{...run('workbuddy',10,32,{total:40,cache:5},'failed'),credits:1.52},run('workbuddy',50,70,{total:30,cache:0}),run('antigravity',10,30)]);
 assert.equal(r.total,170);assert.equal(r.cache,85);assert.equal(r.noncache,85);assert.equal(r.receipts,3);
 assert.equal(r.failed,1);assert.equal(r.failedCost,40);assert.equal(r.credits,1.52);
 assert.equal(r.rows.find(x=>x.agent==='antigravity').total,null);
 assert.equal(r.rows.find(x=>x.agent==='workbuddy').calls,2);
});
test('缓存字段缺失或不合法不能假设命中为零，失败无回执不视为免费',()=>{
 for(const cache of [undefined,null,-1,111,'80']){
  const r=analyze([run('codex',1,2,{total:100,cache}),run('workbuddy',3,4,null,'failed')]);
  assert.equal(r.total,100);assert.equal(r.cache,null);assert.equal(r.noncache,null);
  assert.equal(r.failedCost,null);assert.equal(r.credits,null);assert.equal(r.failedReceipts,0);
 }
});

test('未被采纳的答复也要计入失败用量，缺回执单独标记',()=>{
  const items=[run('workbuddy',1,10,{total:800,cache:500},'stopped'),run('antigravity',2,6,{total:99,cache:10},'rejected'),run('codex',1,12,null,'rejected'),run('codex',13,16,{total:40,cache:5})];
  const r=analyze(items);
  assert.equal(r.failed,3);assert.equal(r.failedCost,899);
  assert.equal(r.failedReceipts,2);assert.equal(r.total,939);assert.equal(r.cache,515);
});
test('运行人数只数不同客户端的真实调用，不把尚未启动的排队成员点亮',()=>{
  const read=(task)=>runInNewContext(readFileSync(new URL('./team-insights.js',import.meta.url),'utf8')+'\nrunningAgents(task)',{task});
  const t={status:'running',activeAgent:'workbuddy',activeMembers:['codex','antigravity'],runs:[
    run('workbuddy',0,null,null,'running'),run('codex',1,null,null,'running'),run('workbuddy',2,null,null,'running')]};
  assert.deepEqual([...read(t)],['workbuddy','codex']);
  assert.deepEqual([...read({...t,status:'stopped'})],[]);
  assert.deepEqual([...read({...t,runs:[]})],[]);
});
test('子助手独立用量只加一次，不作为额外协作台成员或重复调用',()=>{
  const row={...run('codex',1,500,{total:100,cache:78},'failed'),nestedUsage:{count:3,total:60,cache:40,included:true}};
  const r=analyze([row]);assert.equal(r.total,160);assert.equal(r.cache,118);assert.equal(r.noncache,42);
  assert.equal(r.rows[0].calls,1);assert.equal(r.rows[0].total,160);assert.equal(r.receipts,1);assert.equal(r.failedCost,160);
  assert.equal(r.nestedCount,3);assert.equal(r.nestedTotal,60);assert.equal(r.peak,1);
  row.nestedUsage.included=false;
  const unknown=analyze([row]);assert.equal(unknown.total,100);assert.equal(unknown.partial,true);
});
