import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createBlueprintNotes} from './blueprint-notes.mjs';
import {rowState,composeDraft} from './blueprint-review.js';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY,data TEXT); INSERT INTO tasks VALUES('a','{}')");
  const job={id:'a',revision:5,status:'done',roundStart:0,prompt:'PRIVATE_PROMPT',flow:{intent:'搭建页面',criteria:['可离线打开']},
    parallel:true,agents:['codex'],moduleSpecs:[{agent:'codex',title:'界面',files:['a.js','b.js']}],
    modules:[{agent:'codex',status:'done',files:['a.js'],ended:2050}],mergedFiles:['a.js'],finishedAt:2700,
    runs:[{agent:'codex',id:'r',started:1000,ended:2000,status:'done',events:[{type:'toolError',tool:'command_execution',exitCode:2,at:1200,output:'PRIVATE_RESULT'}]}],
    verification:{type:'syntax',started:2100,ended:2200,passed:true,details:[{type:'node --check',path:'a.js',exitCode:0,detail:'PRIVATE_CHECK'}]}};
  const service=createBlueprintNotes({db,task:id=>id==='a'?job:null,busy:()=>!!job.busy});
  const read=()=>service.read('a');
  const write=(snapshot,changes={})=>service.write({...snapshot,action:'save',...changes});
  return {job,db,read,write};
}
test('只读查询不建表，任务目标和标准不猜测关联',t=>{
  const {read,db}=fixture(t),s=read();
  assert.deepEqual(s.requirements.map(r=>r.text),['搭建页面','可离线打开']);
  assert.equal(s.rows.length,2);
  assert.equal(rowState(s,s.rows[0]),'未覆盖');
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,1);
  assert.doesNotMatch(JSON.stringify(s),/PRIVATE/);
});
test('文件归属和检查范围由服务复核，保留历史失败',t=>{
  const {read,write}=fixture(t),s=read(),r=s.rows[0];
  r.agent='codex';r.file='b.js';
  assert.throws(()=>write(s),/文件/);
  r.file='a.js';r.evidence='fake';
  assert.throws(()=>write(s),/证据/);
  r.evidence=s.evidence.find(e=>e.path==='a.js').id;
  const saved=write(s);
  assert.match(rowState(saved,r),/检查通过.*待人工/);
  assert.match(composeDraft(saved),/退出码 2/);
  assert.doesNotMatch(composeDraft(saved),/PRIVATE/);
});
test('同时保存、修改撤销确认、清空和彻底删除',t=>{
  const {read,write,job,db}=fixture(t),initial=read(),before=structuredClone(job);
  const a=write(initial,{draft:'甲'});
  assert.throws(()=>write(initial),/冲突/);
  assert.throws(()=>write(a,{action:'confirm',draft:'乙'}),/保存/);
  const b=write(a,{action:'confirm'});
  assert.ok(b.confirmedAt);
  assert.equal(write(b,{draft:'乙'}).confirmedAt,null);
  assert.equal(write(read(),{action:'clear'}).draft,'');
  assert.throws(()=>write(initial),/冲突/);
  write(read(),{draft:'丙'});
  db.exec("DELETE FROM tasks; INSERT INTO tasks VALUES('a','{}')");
  assert.equal(read().draft,'');
  assert.deepEqual(job,before);
});
for(const field of ['revision','roundStart'])test(field+' 变化不复用旧证据',t=>{
  const {job,read,write}=fixture(t),a=write(read(),{draft:'旧稿'});
  job[field]++;
  assert.throws(()=>write(a),/版本/);
  assert.equal(read().stale,true);assert.equal(read().draft,'');
});
for(const field of ['archived','busy','deletedAt','cleanupPending'])test(field+' 禁止写入',t=>{
  const {job,read,write}=fixture(t),a=read();job[field]=true;
  assert.throws(()=>write(a),/只读|不可用/);
});
test('补充项和容量、凭证限制',t=>{
  const {read,write}=fixture(t),s=read();
  assert.throws(()=>write(s,{draft:'password=abc'}),/敏感/);
  assert.throws(()=>write(s,{draft:'字'.repeat(66000)}),/长度/);
  s.rows.push({key:'extra-1',text:'支持键盘',agent:'',file:'',evidence:''});
  assert.match(composeDraft(write(s)),/支持键盘/);
});

test('切页保留未保存的文本，确认前不复制，无自动写入',async t=>{
  const {read,job,write}=fixture(t);
  const {reviewScreen}=await import('./blueprint-review.js');
  const calls=[];
  const saved={api:globalThis.api,node:globalThis.node};
  t.after(()=>{for(const [k,v] of Object.entries(saved))if(v===undefined)delete globalThis[k];else globalThis[k]=v});
  globalThis.node=(tag,text,className)=>({tag,textContent:text,className,children:[],dataset:{},
    append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},setAttribute(k,v){this[k]=v},focus(){}});
  globalThis.api=async(route,data)=>{calls.push(route);return data?write(data,{action:data.action}):read()};
  const find=(n,id)=>n.id===id?n:n.children?.map(c=>find(c,id)).find(Boolean);
  const ctx={mode:'handoff',task:job,full:{roundStart:0},latest:()=>job,error:assert.fail};
  const open=async mode=>{ctx.disposeView?.();ctx.mode=mode;const root=reviewScreen(ctx);await new Promise(resolve=>setImmediate(resolve));return id=>find(root,id)};
  let get=await open('handoff');
  const field=get('br-draft');field.value='这是草稿';field.oninput();
  await open('review');get=await open('handoff');
  assert.equal(get('br-draft').value,'这是草稿');
  assert.equal(get('br-copy').disabled,true);
  assert.deepEqual(calls,['blueprint-notes/a']);
  await get('br-save').onclick();
  assert.equal(read().draft,'这是草稿');
  await get('br-confirm').onclick();
  assert.ok(read().confirmedAt);
  assert.equal(get('br-copy').disabled,false);
});

test('复测单独列出，不能因命令结束就改变失败结论',t=>{
  const {read,job}=fixture(t);
  job.runs[0].checks=[{at:1500,command:'npm test',exitCode:0},{at:1450,command:'npm test',exitCode:3}];
  const s=read();
  const check=s.evidence.find(e=>e.label.includes('复测')&&e.label.includes('退出码 0'));
  assert.equal(check?.state,'unknown');
  assert.match(composeDraft(s),/复测.*退出码 3/);
  assert.match(composeDraft(s),/复测.*退出码 0/);
});
test('上版草稿只读可找回，清空后彻底移除正文',t=>{
  const {read,write,job,db}=fixture(t);
  write(read(),{draft:'归档前交接稿'});job.revision++;job.archived=true;
  assert.equal(read().previous?.draft,'归档前交接稿');
  assert.equal(read().draft,'');job.archived=false;
  write(read(),{action:'clear'});
  assert.equal(db.prepare('SELECT body FROM blueprint_notes').get().body,null);
});
test('本机初检带有文件记录，无退出码不虚构命令',t=>{
  const {job,read}=fixture(t);
  job.verification={type:'local',started:2100,ended:2200,passed:true,details:[{type:'非空文本',path:'a.js'}]};
  const evidence=read().evidence.find(e=>e.path==='a.js');
  assert.equal(evidence.state,'pass');
  assert.doesNotMatch(evidence.label,/退出码/);
});
test('敏感内容、无效关联及其他任务拒绝复用',t=>{
  const {job,read,write}=fixture(t);
  job.flow.intent='api_key = abc';
  const s=read();
  assert.doesNotMatch(JSON.stringify(s),/abc/);
  assert.throws(()=>write({...s,id:'b'}),/不可用/);
  s.rows[0].agent='other';
  assert.throws(()=>write(s),/负责人/);
});
