import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { zstdCompressSync } from 'node:zlib';
import { codexEvents } from './meter-codex.mjs';
import { workbuddyEvents } from './meter-workbuddy.mjs';
import { gravityEvents } from './meter-astral.mjs';
import { meteringDay, planFor, scanUsage } from './meter-worker.mjs';
import { createUsageIndex } from './usage.mjs';

const instant = '2026-11-21T23:30:12Z';
const ms = Date.parse(instant);
const stringify = rows => rows.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n') + '\n';
const read = events => Array.fromAsync(events);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'desk-meter-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.match(basename(root), /^desk-meter-test-\w+$/);
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function write(path, rows) {
    const file = join(root, path);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, Array.isArray(rows) ? stringify(rows) : rows);
    return file;
  }
  const roots = Object.fromEntries(['codex','agy','workbuddy'].map(s => [s, join(root,s)]));
  const database = join(root, 'usage.sqlite');
  return {root, roots, database, write, scan: () => scanUsage(database, roots)};
}
function timezone(t, zone) {
  const saved = process.env.TZ;
  t.after(() => { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved; });
  process.env.TZ = zone;
}
function wb(sessionId = 's', changes = {}) {
  return {sessionId, timestamp:ms, type:'message', id:'row',
    providerData:{messageId:'m', model:'gpt-6.3-astra', rawUsage:{prompt_tokens:30,completion_tokens:5,credit:1.5}}, ...changes};
}
const wbPath = 'workbuddy/projects/A/same.jsonl';
test('同名 WorkBuddy 项目文件各自入账且不重复扫描', async t => {
  const f = fixture(t);
  f.write(wbPath,[wb('x')]);
  f.write('workbuddy/projects/B/same.jsonl',[wb('y')]);
  const a = await f.scan(), b = await f.scan();
  assert.equal(a.sources.workbuddy.files, 2);
  assert.deepEqual(a.rows.map(row => row[4]).sort(), ['workbuddy:x','workbuddy:y']);
  assert.deepEqual(a.rows,b.rows);
  assert.equal(b.sources.workbuddy.cached,2);
});
test('WorkBuddy 驼峰用量、缓存和 message.model', async t => {
  const file = fixture(t).write(wbPath,[wb('x',{providerData:{},message:{model:'model-test',usage:{
    inputTokens:42, cacheReadInputTokens:20, cacheCreationInputTokens:4, outputTokens:9
  }}})]);
  const [event] = await read(workbuddyEvents(file));
  assert.deepEqual(event?.amounts,[18,20,4,9]);
  assert.equal(event.model,'model-test');
});
test('WorkBuddy 仅输出的非空消息不能被预筛误删', async t => {
  const file = fixture(t).write(wbPath,[wb('x',{providerData:{usage:{output_tokens:5}}})]);
  assert.deepEqual((await read(workbuddyEvents(file)))[0]?.amounts,[0,0,0,5]);
});
test('WorkBuddy 数字秒、毫秒字符串和标准日期一致', async t => {
  const rows = [ms / 1000, String(ms), instant].map((timestamp,i) => wb('s'+i,{timestamp,providerData:{...wb().providerData,messageId:'m'+i}}));
  const file = fixture(t).write(wbPath,rows);
  assert.deepEqual((await read(workbuddyEvents(file))).map(e=>e.stamp),[ms,ms,ms]);
});
test('同文件内不同会话可以复用 WorkBuddy 消息号', async t => {
  const file = fixture(t).write(wbPath,[wb('first'),wb('second')]);
  assert.deepEqual((await read(workbuddyEvents(file))).map(e=>e.id),['first','second']);
});
test('WorkBuddy 结算副本补全积分和缓存且只计一次', async t => {
  const pending = wb('x',{type:'function_call',providerData:{messageId:'m',usage:{input_tokens:30,output_tokens:5}}});
  const settled = wb('x');
  settled.providerData.rawUsage.cached_tokens = 22;
  const file = fixture(t).write(wbPath,[pending,settled,settled]);
  const events = await read(workbuddyEvents(file));
  assert.equal(events.length,1);
  assert.equal(events[0].credit,1.5);
  assert.deepEqual(events[0].amounts,[8,22,0,5]);
});
test('来源消失不带入旧账，恢复后仍可重新扫描', async t => {
  const f = fixture(t);
  f.write(wbPath,[wb()]);
  assert.equal((await f.scan()).rows.length,1);
  const tmp = join(f.root,'away');
  renameSync(f.roots.workbuddy,tmp);
  const missing = await f.scan();
  assert.equal(missing.sources.workbuddy.state,'missing');
  assert.equal(missing.rows.length,0);
  renameSync(tmp,f.roots.workbuddy);
  assert.equal((await f.scan()).rows.length,1);
});
test('已入账文件损坏后剔除旧行并报告读取错误', async t => {
  const f = fixture(t);
  f.write(wbPath,[wb('old')]);
  await f.scan();
  f.write(wbPath,'{"rawUsage": !}\n');
  f.write('workbuddy/projects/B/healthy.jsonl',[wb('good')]);
  const snap = await f.scan();
  assert.deepEqual(snap.rows.map(r=>r[4]),['workbuddy:good']);
  assert.equal(snap.sources.workbuddy.state,'partial');
  assert.ok(snap.sources.workbuddy.errors);
  assert.doesNotMatch(JSON.stringify(snap), /rawUsage/);
});
test('跨时区重建索引，保留本地自然日', async t => {
  timezone(t,'Asia/Shanghai');
  const f = fixture(t);
  f.write(wbPath,[wb()]);
  assert.equal((await f.scan()).rows[0][0],'2026-11-22');
  process.env.TZ = 'America/New_York';
  assert.equal((await f.scan()).rows[0][0],'2026-11-21');
});
test('缓存单行 JSON 损坏允许从原日志恢复', async t => {
  const f = fixture(t);
  f.write(wbPath,[wb()]);
  const first = await f.scan();
  const db = new DatabaseSync(f.database);
  try { db.exec("UPDATE usage_files_v1 SET rows='bad'"); } finally { db.close(); }
  const snap = await f.scan();
  assert.deepEqual(snap.rows,first.rows);
  assert.equal(snap.sources.workbuddy.rebuilt,1);
});
test('Worker 无法克隆参数时可报告失败并再次发起', t => {
  const f = fixture(t);
  const index = createUsageIndex(f.root,{...f.roots,invalid:()=>0});
  assert.equal(index.refresh(),false);
  assert.equal(index.data().progress.running,false);
  assert.equal(index.summary().state,'error');
  assert.equal(index.refresh(),false);
});
test('不把损坏或无版本的磁盘快照误报为可用', t => {
  const f = fixture(t);
  f.write('meter-snapshot.json','{"rows":"not rows"}');
  const index = createUsageIndex(f.root,f.roots);
  assert.equal(index.summary().state,'error');
  assert.equal(index.data().snapshot,null);
  assert.ok(index.data().progress.error);
});

const counts = (input=123, output=10) => ({input_tokens:input,cached_input_tokens:30,output_tokens:output,reasoning_output_tokens:4});
const record = (response_id='a',usage=counts(),thread_token_usage=usage) => ({
  type:'token_usage_record',timestamp:instant,payload:{model:'gpt-6.3-astra',response_id,usage,thread_token_usage}
});
const count = (last_token_usage=counts(),total_token_usage=last_token_usage) => ({
  type:'event_msg',timestamp:instant,payload:{type:'token_count',info:{last_token_usage,total_token_usage}}
});
const compact = {type:'compacted',timestamp:instant,payload:{compaction_response_id:'a',latest_token_usage_record:record().payload}};
const codexPath = 'codex/sessions/rollout-test.jsonl';
test('孤立 Codex 响应用量按 response_id 去重', async t => {
  const path = fixture(t).write(codexPath,[record(),record()]);
  const list = await read(codexEvents(path));
  assert.equal(list.length,1);
  assert.deepEqual(list[0].amounts,[93,30,0,10]);
});
test('Codex 两种顺序的镜像保留显式模型和准确费用', async t => {
  const f = fixture(t);
  for (const rows of [[record(),count()],[count(),record()],[record(),count(counts(),null)]]) {
    f.write(codexPath,rows);
    const snap = await f.scan();
    assert.equal(snap.rows.length,1);
    assert.equal(snap.rows[0][2],'gpt-6.3-astra');
    assert.equal(snap.rows[0][12],1);
    assert.ok(Math.abs(snap.rows[0][10]-(93*8+30*.4+10*40)/1e6)<1e-10);
  }
});
test('压缩事件、响应与用量三份副本无论先后只计一次', async t => {
  const f = fixture(t);
  for(const rows of [[compact,record(),count()],[record(),compact,count()],[count(),compact],[compact,count(),record()],[record(),count(),compact]]) {
    const events = await read(codexEvents(f.write(codexPath,rows)));
    assert.equal(events.length,1);
    assert.equal(events[0].model,'gpt-6.3-astra');
  }
});
test('同额不同响应不合并，只有一条汇总镜像也不漏计', async t => {
  const rows = [record('a'),record('b',counts(),{input_tokens:246,cached_input_tokens:60,output_tokens:20,reasoning_output_tokens:8}),count()];
  const file = fixture(t).write(codexPath,rows);
  assert.equal((await read(codexEvents(file))).length,2);
});
test('仅累计值的分支会话扣除继承总用量', async t => {
  const meta = {type:'session_meta',timestamp:instant,payload:{forked_from_id:'parent',timestamp:instant,id:'child'}};
  const file = fixture(t).write(codexPath,[meta,{...count(),timestamp:'2026-10-01T00:00:00Z'},count(null,counts(170,15))]);
  const [event] = await read(codexEvents(file));
  assert.deepEqual(event.amounts,[47,0,0,5]);
});
test('6.3 带日期与努力档位的版本别名保留原名并按单次上下文计价', async t => {
  const f = fixture(t);
  const model = 'codex/gpt-6.3-astra-2026-11-20-high';
  const req = (id,n) => ({...record(id),payload:{...record(id).payload,model,usage:counts(n),thread_token_usage:null}});
  f.write(codexPath,[req('a',272000),req('b',272001)]);
  const snap = await f.scan();
  assert.deepEqual(planFor(model,model,'2026-11-21',272000).rates,[8,.4,10,40]);
  assert.equal(snap.rows[0][12],2);
  assert.equal(snap.rows[0][11],0);
  assert.equal(snap.pricing.plans.length,2);
  assert.deepEqual(snap.pricing.plans.map(p=>p.rates),[[8,.4,10,40],[16,.8,20,60]]);
  assert.ok(snap.pricing.plans.every(p=>p.recordedModel===model));
});
test('Codex 损坏行需提示，保留其余合法计量', async t => {
  const f = fixture(t);
  f.write(codexPath,['{"type":"token_usage_record", bad}',count()]);
  const snap = await f.scan();
  assert.equal(snap.rows.length,1);
  assert.equal(snap.sources.codex.state,'partial');
});
test('Codex 归档压缩副本不与活动会话重复计量', async t => {
  const f = fixture(t);
  f.write(codexPath,[count()]);
  f.write('codex/archived_sessions/rollout-test.jsonl.zst',zstdCompressSync(Buffer.from(stringify([count()]))));
  const snap = await f.scan();
  assert.equal(snap.rows.length,1);
  assert.equal(snap.rows[0][12],1);
  assert.equal(snap.rows[0][0],meteringDay(ms));
});

// Synthetic protobuf rows contain only the numeric fields used by this reader.
function varint(n) {
  const out = [];
  while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  return Buffer.from([...out,n]);
}
function packet(...fields) {
  return Buffer.concat(fields.flatMap(([key,v]) => typeof v === 'number'
    ? [varint(key*8),varint(v)] : [varint(key*8+2),varint(v.length),v]));
}
function gravityFile(t, steps, records) {
  const file = join(fixture(t).root,'usage.db');
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE gen_metadata(idx INTEGER,data BLOB); CREATE TABLE steps(idx INTEGER,metadata BLOB)');
    steps.forEach((row,i) => db.prepare('INSERT INTO steps VALUES (?,?)').run(i,row));
    records.forEach((row,i) => db.prepare('INSERT INTO gen_metadata VALUES (?,?)').run(i,row));
  } finally { db.close(); }
  return file;
}
test('AGY 未知步骤不可继承无关末尾模型，显式关联可识别', t => {
  const step = packet([9,packet([2,50],[3,20],[5,30],[9,7])]);
  const file = gravityFile(t,[step,step],[packet([1,packet([3,246])],[2,1]),packet([1,packet([3,312])])]);
  const list = [...gravityEvents(file)];
  assert.deepEqual(list.map(e=>e.model),['未知模型','gemini-2.5-pro']);
  assert.deepEqual(list[0].amounts,[50,30,0,20]);
});
test('AGY 生成记录缺少型号不能沿用前一个型号', t => {
  const file = gravityFile(t,[],[packet([1,packet([3,246])]),packet([1,packet([4,packet([2,10])])])]);
  assert.equal([...gravityEvents(file)][0].model,'未知模型');
});

test('带日期、max 或 ultra 的 Astra 按基础型号计价，不将无关的 Max 型号猜成同价',()=>{
 for(const model of ['codex/gpt-6.3-astra-2026-11-20-ultra','gpt-6.3-astra-max']){
   const p=planFor(model,model,'2026-12-29',200);
   assert.equal(p.recordedModel,model);assert.deepEqual(p.rates,[8,.4,10,40]);
 }
 assert.equal(planFor('gpt-5-max',null,'2026-12-29',200).model,null);
});
test('Codex 子会话的首条身份不被继承的父记录改写，缓存保留明确关系',async t=>{
  const {write,scan}=fixture(t);
  const meta=(id,data={})=>({type:'session_meta',timestamp:instant,payload:{id,timestamp:instant,...data}});
  const spawn={subagent:{thread_spawn:{parent_thread_id:'parent'}}};
  const child=meta('child',{source:spawn,forked_from_id:'parent'});
  const before={...record('inherited'),timestamp:new Date(ms-1000).toISOString()};
  const p=write(codexPath,[child,meta('parent'),before,record('child-new')]);
  write('codex/sessions/rollout-parent.jsonl',[meta('parent'),record('inherited')]);
  write('codex/sessions/rollout-manual.jsonl',[meta('branch',{forked_from_id:'parent'}),meta('parent'),record('manual')]);
  write('codex/sessions/rollout-odd.jsonl',[meta('uncertain',{source:spawn,forked_from_id:'other'}),record('mismatch')]);
  const events=await read(codexEvents(p));
  assert.equal(events.length,1);assert.equal(events[0].id,'child');assert.equal(events[0].parentId,'parent');
  const fresh=await scan(),cached=await scan();
  assert.equal(cached.sources.codex.cached,4);
  for(const snapshot of [fresh,cached]){
    assert.deepEqual({...snapshot.sessionParents},{'codex:child':'codex:parent'});
    assert.deepEqual(snapshot.rows.map(r=>r[4]).sort(),['codex:branch','codex:child','codex:parent','codex:uncertain']);
    assert.equal(snapshot.rows.reduce((sum,row)=>sum+row[5]+row[6]+row[8],0),4*133);
  }
});
