import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHistory,assertVisible} from './history.mjs';
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('create table tasks (id text primary key,data text not null)');
  const save=x=>db.prepare('insert or replace into tasks values(?,?)').run(x.id,JSON.stringify(x));
  const task=id=>JSON.parse(db.prepare('select data from tasks where id=?').get(id)?.data??'null');
  const gone=[];
  const history=createHistory({db,save,task,isBusy:id=>id==='active',onPurge:ids=>gone.push(...ids)});
  const orig={id:'1',prompt:'首条',status:'done',agents:['codex'],allowed:['codex'],createdAt:new Date().toISOString(),
    workspace:'C:/test',goal:'execute',runs:[{sessionId:'session'}],used:2,limit:4,tokens:16,artifacts:[{name:'output'}],fileEvidence:true,
    attachments:[{id:'first'}],messages:[{kind:'queued'},{kind:'answer',text:'成果一'},{kind:'user',text:'之后',attachments:[{id:'second'}]}]};
  save(orig);
  return {...history,db,save,task,gone,orig,act:(action,data={})=>history.action({id:'1',action,...data})};
}
test('独占附件清理遇锁时保留可重试入口，避免误恢复残缺的对话',t=>{
  const {db,save,task,act}=fixture(t);act('delete');
  let busy=true;
  const h=createHistory({db,save,task,isBusy:()=>false,onPurge:()=>{if(busy)throw Error('EBUSY')}});
  assert.throws(()=>h.action({id:'1',action:'purge'}),/重试/);
  assert.ok(h.list(true)[0].cleanupPending);
  assert.throws(()=>act('restore'),/清理/);
  busy=false;
  assert.equal(h.action({id:'1',action:'purge'}).removed,true);
  assert.equal(task('1'),null);
});
test('分支保留验收成本偏好且不复用原会话暂存的代码',t=>{
  const {save,orig,act}=fixture(t);
  save({...orig,localCheck:true,savedModules:['codex'],extraNeeded:1});
  const b=act('branch');assert.equal(b.localCheck,true);
  assert.equal(b.savedModules,undefined);assert.equal(b.extraNeeded,undefined);
});
test('history changes are reversible, only deleted records can be purged', t=>{
  const {act,list,task,orig,gone}=fixture(t);
  assert.throws(()=>act('purge'));
  assert.throws(()=>act('rename',{title:'  '}));
  assert.equal(act('rename',{title:'  上海   '} ).title,'上海');
  assert.equal(act('pin').pinned,true);
  assert.equal(act('unpin').pinned,false);
  act('archive');
  assert.equal(list(false)[0].archived,true);
  assert.throws(()=>assertVisible(task('1')),/归档/);
  act('unarchive'); act('delete');
  assert.equal(list(false).length,0); assert.equal(list(true).length,1);
  assert.throws(()=>assertVisible(task('1')),/回收/);
  assert.throws(()=>act('branch'));
  assert.deepEqual(act('restore').messages,orig.messages);
  assertVisible(task('1'));
  act('delete'); assert.equal(act('purge').removed,true);
  assert.equal(task('1'),null); assert.deepEqual(gone.sort(),['first','second']);
});
test('branches retain only selected messages and referenced attachments, never bill history twice', t=>{
  const {act,task,orig,gone,list,action}=fixture(t);
  for(const index of [-5,5,0.5,null,'0'])assert.throws(()=>act('branch',{index}));
  const b=act('branch',{index:1});
  assert.equal(b.status,'paused');assert.equal(b.branchOf,'1');
  assert.deepEqual(b.messages,orig.messages.slice(0,2));
  assert.deepEqual(b.agents,orig.agents);assert.equal(b.workspace,orig.workspace);
  assert.deepEqual(b.runs,[]);assert.equal(b.used,0);assert.equal(b.tokens,0);
  assert.equal(b.fileEvidence,undefined);assert.equal(b.artifacts,undefined);
  assert.deepEqual(task('1'),orig);
  assert.ok(list(true).every(x=>!('messages' in x||'runs' in x||'config' in x)));
  act('delete');act('purge');
  assert.deepEqual(gone,['second']);
  action({id:b.id,action:'delete'});action({id:b.id,action:'purge'});
  assert.deepEqual(gone,['second','first']);
});
test('history of more than 300 conversations, including MCP, is manageable; busy tasks are safe',t=>{
  const {save,orig,action,list}=fixture(t);
  for(let i=0;i<320;i++)save({...orig,id:'mcp:codex:'+i});
  assert.equal(list(true).length,321);
  assert.equal(action({action:'delete',id:'mcp:codex:0'}).id,'mcp:codex:0');
  for(const id of ['active','queued','running']){
    save({...orig,id,...(id==='active'?{}:{status:id})});
    for(const a of ['delete','pin','archive','purge'])assert.throws(()=>action({action:a,id}),/运行|结束|停止/);
  }
  assert.throws(()=>action({id:'1',action:'unsupported'}));
});

test('摘要按变更读取，置顶、外部改名和彻底删除及时生效，查询不重读长正文',t=>{
  const {db,save,orig,list,act}=fixture(t);
  for(let i=0;i<320;i++)save({...orig,id:'desk'+i,messages:[{kind:'user',text:'不应暴露'.repeat(500)}]});
  assert.equal(list().length,321);
  const second=list();
  // An unmodified row should be a shared, deeply read-only summary.
  assert.ok(Object.isFrozen(second[0]));assert.ok(Object.isFrozen(second[0].agents));
  const untouched=second.find(x=>x.id==='desk2');
  assert.throws(()=>untouched.agents.push('workbuddy'),TypeError);
  act('pin');assert.ok(list().find(x=>x.id==='1').pinned);
  assert.equal(list().find(x=>x.id==='desk2'),untouched);
  db.prepare("update tasks set data=json_set(data,'$.title',?) where id=?").run('新名','desk2');
  assert.equal(list().find(x=>x.id==='desk2').title,'新名');
  act('delete');assert.equal(list().length,320);assert.equal(list(true).length,321);
  act('purge');assert.equal(list(true).length,320);
  assert.equal(JSON.stringify(list()).includes('不应暴露'),false);
  db.exec("begin;delete from tasks where id='desk2';rollback");
  assert.equal(list().length,320);
});
test('会话摘要不向新任务暴露运行密钥，包含可供检索的工作流与交付数',t=>{
  const {save,orig,list}=fixture(t);
  save({...orig,flow:{name:'网页交付',rules:'不外传'},artifacts:[{name:'x.js',path:'secret'},{name:'z.zip',bundle:true}]});
  const [row]=list();
  assert.equal(row.flowName,'网页交付');assert.equal(row.artifactCount,2);
  assert.ok(!JSON.stringify(row).match(/不外传|secret|x\.js/));
});

test('与调度器同语句连续 UPSERT 后只出现最后一版摘要，任务写入不会被索引阻塞',t=>{
 const {db,orig,list}=fixture(t);
 const save=db.prepare('INSERT INTO tasks (id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
 for(let i=0;i<100;i++)save.run('1',JSON.stringify({...orig,revision:i}));
 assert.equal(list()[0].revision,99);assert.equal(list().length,1);
});
test('大列表序列化只复用稳定摘要，Unicode、状态外壳、删除和回滚与普通 JSON 完全一致',async t=>{
  const {encodeShelf}=await import('./history.mjs');
  const {db,save,orig,list,act}=fixture(t);
  const odd='图 🪶 \u2028 " , } ] \n \\ \ud800';
  for(let i=0;i<600;i++)save({...orig,id:'item'+i,title:i+odd});
  const state={version:'公开',extra:odd,settings:{enabled:true},historyVersion:'v1'};
  function check(rows){
    assert.deepEqual(JSON.parse(encodeShelf(rows).toString('utf8')),JSON.parse(JSON.stringify(rows)));
    assert.deepEqual(JSON.parse(encodeShelf(rows,state).toString('utf8')),JSON.parse(JSON.stringify({...state,tasks:rows})));
  }
  check([]);check(list());
  state.historyVersion='v2';check(list());
  db.exec('BEGIN');act('rename',{title:'临时名称'});check(list());db.exec('ROLLBACK');
  assert.ok(!list().some(x=>x.title==='临时名称'));check(list());
  act('delete');check(list());check(list(true));act('purge');check(list(true));
  save({...orig,id:'item15',title:'调换顺序',updatedAt:'2030-05-06'});check(list());
  let serializations=0;
  const stable=Object.freeze({id:'immutable',get title(){serializations++;return '稳定'}});
  const many=[stable,...list()];
  encodeShelf(many);encodeShelf(many,state);
  assert.equal(serializations,1);
  const live={id:'mutable',title:'旧'};many[0]=live;check(many);live.title='新';check(many);
});
