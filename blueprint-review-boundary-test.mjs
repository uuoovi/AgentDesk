// Isolated regression. All input is invented. No browser, credentials, provider or filesystem access.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as flush} from 'node:timers/promises';
import {createBlueprintNotes} from './blueprint-notes.mjs';
import {reviewScreen,composeDraft,rowState} from './blueprint-review.js';

function sample(id){
  return {id,status:'done',revision:4,roundStart:0,agents:['codex'],parallel:true,
    flow:{intent:'创建离线计时页',criteria:['关闭后恢复']},prompt:'SYSTEM_INSTRUCTIONS',
    moduleSpecs:[{agent:'codex',title:'计时',files:['timer.js']}],
    modules:[{agent:'codex',files:['timer.js'],ended:1700,status:'done'}],
    runs:[{agent:'codex',id:'run-'+id,started:1000,ended:1600,status:'done',events:[
      {type:'reasoning',detail:'PRIVATE_THOUGHT',at:1200},
      {type:'result',tool:'command_execution',detail:'PRIVATE_OUTPUT',exitCode:0,at:1400}
    ]}],mergedFiles:['timer.js'],finishedAt:2400,
    verification:{type:'local',passed:true,started:1800,ended:2000,
      details:[{type:'JS 语法',path:'timer.js',detail:'PRIVATE_DETAIL'}]}};
}
function lab(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY,data TEXT); INSERT INTO tasks VALUES ('alpha','{}'),('beta','{}')");
  const a=sample('alpha'),b=sample('beta');
  const {read,write}=createBlueprintNotes({db,task:id=>[a,b].find(x=>x.id===id),busy:()=>false});
  function save(s,changes={}){return write({...s,action:'save',...changes})}
  const confirm=s=>write({...s,action:'confirm'});
  function linked(){
    const s=read(a.id),e=s.evidence.find(x=>x.path==='timer.js');
    assert.equal(e?.state,'pass');
    Object.assign(s.rows[0],{agent:'codex',file:'timer.js',evidence:e.id});
    s.draft=composeDraft(s);
    return save(s);
  }
  return {a,b,db,read,save,confirm,linked,write};
}
test('需求边界 · 分支只取原始目标，不把上游阶段提示、工具正文和内部摘要放入文稿',t=>{
  const {a,read}=lab(t);
  a.sourceIntent='只保留分支目标';delete a.flow;
  const s=read(a.id);
  assert.deepEqual(s.requirements.map(x=>x.text),[a.sourceIntent]);
  assert.doesNotMatch(JSON.stringify(s)+composeDraft(s),/SYSTEM_INSTRUCTIONS|PRIVATE_/);
});
test('需求边界 · 两个任务首次保存版本均为空也不能把甲的需求绑定到乙',t=>{
  const {a,b,read,save}=lab(t),s=read(a.id),other=read(b.id);
  assert.equal(other.version,s.version);assert.equal(other.revision,s.revision);
  assert.throws(()=>save(s,{id:b.id,draft:'仅在甲出现'}),/需求|任务|版本/);
  assert.deepEqual(read(b.id),other);
});
test('需求边界 · 切换轮次无旧关联，旧窗口不能确认或清空',t=>{
  const {a,linked,read,write}=lab(t),old=linked();
  a.roundStart=1;
  a.runs.push({...a.runs[0],id:'run-two',started:3100,ended:3600,events:[]});
  delete a.verification;
  const now=read(a.id);
  assert.equal(now.stale,true);assert.equal(now.draft,'');
  assert.ok(now.rows.every(r=>!r.agent&&!r.file&&!r.evidence));
  for(const action of ['confirm','clear','save'])assert.throws(()=>write({...old,action}),/版本/);
  assert.equal(read(a.id).version,now.version);
});
for(const what of ['检查记录','文件归属','验收条件'])test('需求边界 · 已保存后移除'+what+'，同版本不能沿用，页面仍可清空',t=>{
  const {a,linked,confirm,read,write}=lab(t);
  const old=confirm(linked());
  if(what==='检查记录')delete a.verification;
  if(what==='文件归属'){a.modules[0].files=[];a.mergedFiles=[]}
  if(what==='验收条件')a.flow.criteria[0]='替换后的条件';
  const now=read(a.id);
  assert.equal(now.stale,true);assert.equal(now.draft,'');assert.equal(now.confirmedAt,null);
  assert.equal(now.previous.draft,old.draft);
  assert.ok(now.rows.every(r=>!r.evidence));
  assert.throws(()=>confirm(old),/保存|需求|证据|文件|版本/);
  const clean=write({...now,action:'clear'});
  assert.equal(clean.previous,null);
});
test('需求边界 · 移除已保存关联后原稿不能继续确认，编辑后重新保存才能确认',t=>{
  const {linked,save,confirm}=lab(t);
  const old=confirm(linked());
  old.rows[0].evidence='';
  const changed=save(old);
  assert.equal(changed.confirmedAt,null);assert.equal(changed.needsReview,true);
  assert.throws(()=>confirm(changed),/交接稿/);
  const fixed=save(changed,{draft:composeDraft(changed)});
  assert.match(fixed.draft,/未验证/);assert.ok(confirm(fixed).confirmedAt);
});
test('需求边界 · 失效证据不再显示为检查通过或覆盖',t=>{
  const {linked}=lab(t),s=linked();
  s.rows[0].file='wrong.js';
  assert.doesNotMatch(rowState(s,s.rows[0]),/检查通过/);
  assert.doesNotMatch(composeDraft(s),/JS 语法 · timer\.js/);
});
test('需求边界 · 补充文字和已保存文稿不能包含危险标记、系统路径、凭证或隐藏字段',t=>{
  const {a,read,save}=lab(t);
  const cases=['<script>fakeMarker()</script>','<img src=x onerror="fakeMarker()">',
    '[示例](javascript:fakeMarker())','![图片](https://invalid.example/fakeMarker)',
    'C:\\Users\\fakeMarker\\file','\\\\server\\fakeMarker\\file','/home/fakeMarker/file',
    'file:///tmp/fakeMarker','../fakeMarker/.env','~/.ssh/fakeMarker','%USERPROFILE%\\fakeMarker',
    'Authorization: Bearer fakeMarker12345','密码：fakeMarker','token=fakeMarker','https://fakeMarker:demo@invalid.example/',
    'http://127.0.0.1:5000/'+'f'.repeat(48)+'/fakeMarker','内部思考：fakeMarker',
    'sk-fakeMarker01234567890','\u202efakeMarker','\u0000fakeMarker'];
  for(const value of cases){
    a.flow.intent='正常目标\n'+value;
    a.flow.criteria=[value];
    const s=read(a.id);
    assert.ok(s.requirements.some(x=>x.text==='正常目标'),'应保留不敏感的目标行');
    assert.doesNotMatch(JSON.stringify(s),/fakeMarker/);
    assert.throws(()=>save(s,{draft:value}),/敏感/);
    const extra={key:'extra-1',text:value,file:'',agent:'',evidence:''};
    s.rows.push(extra);
    assert.doesNotMatch(composeDraft(s),/fakeMarker/);
    assert.throws(()=>save(s),/敏感/);
    assert.equal(read(a.id).version,null);
  }
});
test('需求边界 · 正常文件、Markdown、技术词和中文路径说明不应被误伤',t=>{
  const {a,read,save}=lab(t);
  const value='## 复核\n检查 src/view.js 和 docs/说明.md 的 token 计数，支持明暗主题和 390 px。\n- 任务分支运行 npm test';
  assert.equal(save(read(a.id),{draft:value}).draft,value);
});
test('需求边界 · 旧记录含敏感字段不回显，仍可显式清空',t=>{
  const {a,db,linked,read,write}=lab(t),s=linked();
  db.prepare('UPDATE blueprint_notes SET body=? WHERE id=?').run(JSON.stringify({rows:s.rows,draft:'C:\\Users\\fakeMarker\\brief.txt'}),a.id);
  const clean=read(a.id);
  assert.doesNotMatch(JSON.stringify(clean),/fakeMarker/);assert.equal(clean.stale,true);
  assert.equal(write({...clean,action:'clear'}).draft,'');
});
test('需求边界 · 公开复测的时间超出日期范围仍可核对退出码',t=>{
  const {a,read}=lab(t);
  a.runs[0].checks=[{command:'npm test',exitCode:2,at:Number.MAX_SAFE_INTEGER}];
  const s=read(a.id);
  assert.match(composeDraft(s),/退出码 2/);
});

function simulatedDom(t,request){
  const previous=['api','node'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  const clipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard'),copies=[];
  t.after(()=>{
    for(const [key,descriptor] of previous)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
    if(clipboard)Object.defineProperty(navigator,'clipboard',clipboard);else delete navigator.clipboard;
  });
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(v){copies.push(v)}}});
  globalThis.node=(tag,textContent='',className='')=>({tag,textContent,className,dataset:{},children:[],focus(){},
    setAttribute(k,v){this[k]=v},append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items}});
  globalThis.api=request;
  const all=n=>[n,...n.children.flatMap(all)];
  let root;
  const errors=[],ctx={error:msg=>errors.push(msg),latest:()=>ctx.task};
  function open(task,mode='handoff'){
    ctx.disposeView?.();ctx.mode=mode;ctx.task=task;
    ctx.full={taskId:task.id,current:true,roundStart:task.roundStart};
    root=reviewScreen(ctx);
  }
  const get=id=>all(root).find(n=>n.id===id);
  const type=value=>{const field=get('br-draft');field.value=value;field.oninput()};
  return {ctx,errors,copies,open,get,type,text:()=>all(root).map(n=>n.textContent).join('\n')};
}
test('需求边界 · 迟到的甲 GET 不改变乙的草稿和保存状态',async t=>{
  const {a,b,read}=lab(t),late=Promise.withResolvers();
  const dom=simulatedDom(t,async route=>route.endsWith(a.id)?late.promise:read(b.id));
  dom.open(a);dom.open(b);await flush();
  dom.type('乙草稿');late.resolve(read(a.id));await flush();
  assert.equal(dom.get('br-draft').value,'乙草稿');
  assert.match(dom.text(),/未保存/);assert.deepEqual(dom.errors,[]);
});
test('需求边界 · 迟到的甲保存失败不向乙报错或覆盖乙的未保存草稿',async t=>{
  const {a,b,read}=lab(t),late=Promise.withResolvers();
  const dom=simulatedDom(t,async(route,input)=>input?late.promise:read(route.split('/').at(-1)));
  dom.open(a);await flush();dom.type('甲');
  const saving=dom.get('br-save').onclick();
  dom.open(b);await flush();dom.type('乙');
  late.reject(Error('甲保存冲突'));await saving;
  assert.equal(dom.get('br-draft').value,'乙');assert.match(dom.text(),/未保存/);assert.deepEqual(dom.errors,[]);
});
test('需求边界 · 确认稿被另一窗口编辑后，旧窗口不能继续复制',async t=>{
  const {a,read,save,confirm,linked}=lab(t);
  const confirmed=confirm(linked()),dom=simulatedDom(t,async()=>read(a.id));
  dom.open(a);await flush();assert.equal(dom.get('br-copy').disabled,false);
  save(confirmed,{draft:'另一个窗口的新稿'});
  await dom.get('br-copy').onclick();
  assert.deepEqual(dom.copies,[]);assert.match(dom.errors.join(' '),/变化|失效|过期/);
});
test('需求边界 · 双窗口冲突保留另一份本地编辑，切换页仍提示未保存',async t=>{
  const {a,read,save,write}=lab(t);
  const dom=simulatedDom(t,async(route,data)=>data?write(data):read(a.id));
  dom.open(a);await flush();dom.type('未保存草稿');
  save(read(a.id),{draft:'其他窗口'});
  await dom.get('br-save').onclick();
  assert.match(dom.errors.join(' '),/冲突/);assert.equal(read(a.id).draft,'其他窗口');
  dom.open(a,'review');dom.open(a);await flush();
  assert.equal(dom.get('br-draft').value,'未保存草稿');assert.match(dom.text(),/未保存/);
});
test('需求边界 · 新版本不沿用旧证据，旧版未保存编辑可只读找回',async t=>{
  const {a,b,read}=lab(t);
  const dom=simulatedDom(t,async route=>read(route.split('/').at(-1)));
  dom.open(a);await flush();dom.type('甲的未保存版本');
  a.revision++;dom.open(a);await flush();
  assert.equal(dom.get('br-draft').value,'');assert.match(dom.text(),/甲的未保存版本/);
  dom.open(b);await flush();assert.doesNotMatch(dom.text(),/甲的未保存版本/);
});
test('需求边界 · 同一任务投影轮次不符时不允许保存',async t=>{
  const {a,read}=lab(t);
  const dom=simulatedDom(t,async()=>read(a.id));
  dom.open(a);dom.ctx.full.roundStart=4;await flush();
  assert.equal(dom.get('br-save'),undefined);assert.match(dom.text(),/轮次/);
});

test('需求边界 · 跨行私钥、凭证与思考块不能因拆行泄漏',t=>{
  const {a,read}=lab(t);
  const pem=['-----BEGIN','PRIVATE','KEY-----'].join(' ')+'\nfakeMarker\n'+['-----END','PRIVATE','KEY-----'].join(' ');
  for(const value of [pem,'password:\nfakeMarker','内部思考：\nfakeMarker','<script>\nfakeMarker\n</script>']){
    a.flow.intent='创建计时页面\n'+value;
    assert.doesNotMatch(JSON.stringify(read(a.id)),/fakeMarker/);
  }
});
test('需求边界 · 兼容没有 revision 或 roundStart 的早期任务',async t=>{
  const {a,read}=lab(t);
  delete a.revision;delete a.roundStart;
  const dom=simulatedDom(t,async()=>read(a.id));dom.open(a);dom.ctx.full.roundStart=0;await flush();
  assert.ok(dom.get('br-draft'));
});
test('需求边界 · 公开网址和常规标题保留',t=>{
  const {a,read,save}=lab(t);
  const text='公开文档 https://example.org/guide 供人工核对';
  assert.equal(save(read(a.id),{draft:text}).draft,text);
});
