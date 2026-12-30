import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {existsSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createBroker} from './broker.mjs';
import {choose} from './policy.mjs';
const agents=['codex','antigravity','workbuddy'];
function lab(t,operation,{verify=true,limit=null}={}){
 const dir=mkdtempSync(join(tmpdir(),'desk-eff-'));
 const workspace=join(dir,'project');mkdirSync(workspace);
 const counters={};
 const model=async(agent,p,s,f,w,write,opts)=>{
  counters[agent]=(counters[agent]||0)+1;
  return operation(agent,w,write,p,opts);
 };
 let broker;
 const open=()=>{
  broker=createBroker(join(dir,'room.sqlite'),model,()=>true,undefined,true,x=>x,undefined,verify?{verifyProject:async()=>({passed:true,summary:'已检查'})}:{});
  broker.configure({enabled:true,maxAuto:limit});
 };
 open();t.after(async()=>{broker.stopAll();await broker.waitAll();broker.close()});
 const input={goal:'project',agents,participation:'team',parallel:true,delegate:false,workspace,prompt:'开发三个独立模块',
   modules:agents.map(agent=>({title:'负责'+agent,agent,brief:'开发 '+agent+'.js',files:[agent+'.js']}))};
 const wait=async({id})=>{await broker.wait(id);return broker.task(id)};
 return {get b(){return broker},workspace,counters,wait,input,restart(){broker.close();open()}};
}
function write(agent,dir){writeFileSync(join(dir,agent+'.js'),'const sample=1;');return '已交付\nAGENT_DONE'}
test('一个模块失败后跨重启仅重做该模块，成功的模块不重复扣费',async t=>{
 let first=true;
 const lab1=lab(t,async(a,w)=>{
   if(a==='antigravity'&&first){first=false;throw Error('模拟超时')}
   return write(a,w);
 });
 const {wait,input,counters,workspace}=lab1;
 const bad=await wait(lab1.b.start(input));
 assert.equal(bad.status,'blocked');assert.equal(existsSync(join(workspace,'codex.js')),false);
 assert.deepEqual(bad.savedModules.sort(),['codex','workbuddy']);
 lab1.restart();
 const good=await wait(lab1.b.resume(bad.id));
 assert.equal(good.status,'done',JSON.stringify(good.messages));
 assert.deepEqual(counters,{codex:1,antigravity:2,workbuddy:1});assert.equal(good.used,3);
 assert.equal(good.modules.filter(x=>x.reused).length,2);
 for(const agent of agents)assert.equal(readFileSync(join(workspace,agent+'.js'),'utf8'),'const sample=1;');
});
test('改动来源或增加要求后不能复用旧结果',async t=>{
 for(const change of ['input','source']){
  let first=true;
  const {b,input,workspace,counters,wait}=lab(t,async(a,w)=>{
    if(a==='workbuddy'&&first){first=false;throw Error('断开')}
    return write(a,w);
  });
  const bad=await wait(b.start(input));
  if(change==='source')writeFileSync(join(workspace,'readme.md'),'不同来源');
  const result=await wait(change==='source'?b.resume(bad.id):b.continueTask({id:bad.id,prompt:'新要求'}));
  assert.equal(result.status,'done');assert.equal(counters.codex,2);
 }
});
test('集成复核受阻可只复查，不能重做三份模块',async t=>{
 let valid=false;let integrated=0;
 const ctx=lab(t,async(a,w,writable,p,o)=>{
  if(w!==ctx.workspace)return write(a,w);
  if(writable){
    integrated++;o.onEvent({type:'tool',tool:'command_execution',ref:'test',detail:'node --test'});
    o.onEvent({type:'result',tool:'command_execution',ref:'test',detail:'tests passed',exitCode:0});
    return '执行验证通过\nAGENT_DONE';
  }
  if(!valid)throw Error('临时网络异常');
  return '检查通过\nAGENT_PASS';
 },{verify:false});
 const first=await ctx.wait(ctx.b.start(ctx.input));assert.equal(first.status,'blocked');
 valid=true;
 const retry=await ctx.wait(ctx.b.resume(first.id));assert.equal(retry.status,'done',JSON.stringify(retry.messages).slice(-450));
 assert.equal(retry.runs.filter(r=>r.role==='并行开发').length,3);
 assert.ok(integrated>0);
});
test('默认严格复核预留两次专员和一次复核，不能发出注定无法验收的任务',t=>{
 const {b,input,counters}=lab(t,()=>{throw Error('不应启动')},{verify:false,limit:2});
 assert.throws(()=>b.start(input),/复核|验收/);
 assert.deepEqual(counters,{});
});
test('本机快速检查可在 3 次 CLI 内收口，拒绝无效 JS，不执行项目代码',async t=>{
 for(const broken of [false,true]){
   const {b,input,wait}=lab(t,(a,w)=>{
    const file=join(w,a+'.js');writeFileSync(file,broken&&a==='codex'?'let = ;':'throw Error("do not run");');
    return '已创建\nAGENT_DONE';
   },{verify:false,limit:2});
   const r=await wait(b.start({...input,localCheck:true}));
   assert.equal(r.status,broken?'blocked':'done',JSON.stringify(r.messages).slice(-300));
   assert.equal(r.runs.length,3);assert.match(r.verification.summary,/语法|结构/);
   assert.equal(r.reviewPassed,false);
 }
});
test('临时缓存与检查配置独立于交付物，敏感信息不进入模块副本',async t=>{
 const {b,workspace,input,wait}=lab(t,(a,w)=>{
  assert.equal(existsSync(join(w,'.env')),false);
  assert.equal(readFileSync(join(w,'.editorconfig'),'utf8'),'root=true');
  mkdirSync(join(w,'node_modules'));mkdirSync(join(w,'.cache'));
  writeFileSync(join(w,'.cache','build'),'cache');return write(a,w);
 });
 writeFileSync(join(workspace,'.editorconfig'),'root=true');writeFileSync(join(workspace,'.env'),'sensitive');
 const result=await wait(b.start(input));assert.equal(result.status,'done',JSON.stringify(result.messages).slice(-480));
 assert.equal(existsSync(join(workspace,'.cache')),false);assert.equal(existsSync(join(workspace,'node_modules')),false);
});
test('别名选择和单人智能调度，说明与成员一致',()=>{
 const res=choose({prompt:'修复 bug',goal:'project',config:{models:{codex:'codex/gpt-6.3-astra'},efforts:{codex:'high'}}},['codex'],[],{codex:{status:'可用',models:{'gpt-6.3-astra':['high']}}},true);
 assert.deepEqual(res.agents,['codex']);assert.equal(res.reviewOnly,false);assert.doesNotMatch(res.reason,/另一位|互补/);
});
test('深层且超过两百个文件的工程可以核实真实变化，伪测试命令不算验收',async t=>{
 for(const fake of [false,true]){
  const {b,workspace,input,wait}=lab(t,(a,w,write,p,o)=>{
   const sub=join(w,'z','z','z','z','z');mkdirSync(sub,{recursive:true});writeFileSync(join(sub,'app.js'),'updated');
   o.onEvent({type:'tool',tool:'command_execution',ref:'t',detail:fake?'echo "node --test"':'node --test'});
   o.onEvent({type:'result',tool:'command_execution',ref:'t',detail:fake?'node --test':'tests passed',exitCode:0});
   return '检查完成\nAGENT_DONE';
  },{verify:false});
  for(let i=0;i<205;i++)writeFileSync(join(workspace,'a'+i+'.txt'),'ok');
  const r=await wait(b.start({...input,participation:'solo',agents:['codex'],parallel:false,prompt:'开发网页'}));
  assert.equal(r.status,fake?'blocked':'done');
 }
});
test('命令证据独立于滚动窗口，失败、输出冒充测试、未匹配的调用无效',async t=>{
 for(const [cmd,exit,ref,ok] of [
   ['"C:\\Tools\\pwsh.exe" -Command "node --test ./app.test.mjs"',0,'t',true],
   ['{"CommandLine":"npm run build"}',0,'t',true],
   ['node --test',2,'t',false],['pytest',0,'z',false],
   ['Get-ChildItem',0,'t',false],['node -e "console.log(123)"',0,'t',false],
   ['npm run test',0,'t',true],['echo "pytest"',0,'t',false]
 ]){
  const {b,workspace,input,wait}=lab(t,(a,w,write,p,o)=>{
   writeFileSync(join(w,'code.js'),'const code = 1;');
   o.onEvent({type:'tool',tool:'command_execution',ref:'t',detail:cmd});
   o.onEvent({type:'result',tool:'command_execution',ref,detail:'tests passed',exitCode:exit});
   for(let i=0;i<175;i++)o.onEvent({type:'warning',detail:'日志'+i});
   return '检查完成\nAGENT_DONE';
  },{verify:false});
  const r=await wait(b.start({...input,participation:'solo',agents:['codex'],parallel:false,prompt:'开发网页'}));
  assert.equal(r.status,ok?'done':'blocked',cmd);
  assert.equal(r.runs[0].checks?.length||0,Number(ok),cmd);
 }
});
test('仅在当前对话显式同意时补充恰好的缺项次数，已完成模块可另存',async t=>{
 let fail=true;
 const {b,input,wait,counters}=lab(t,(a,w)=>{
   if(a==='workbuddy'&&fail){fail=false;throw Error('一次失败')}
   return write(a,w);
 },{limit:2});
 const bad=await wait(b.start(input));assert.equal(bad.extraNeeded,1);
 assert.match(b.pendingFile(bad.id,'codex',0).after,/sample/);
 assert.throws(()=>b.resume(bad.id,3),/核对/);
 const ok=await wait(b.resume(bad.id,1));
 assert.equal(ok.status,'done');assert.equal(b.settings().maxAuto,2);
 assert.deepEqual(counters,{codex:1,antigravity:1,workbuddy:2});
 assert.throws(()=>b.pendingFile(bad.id,'codex',0));
});

test('任务正运行时重复发继续不废弃在途成果、不再计费，真实补充和结束后的追问仍生效',async t=>{
  for(const addition of ['继续','继续执行！','继续，并补上导出功能']){
    const gate=Promise.withResolvers(),began=Promise.withResolvers(),prompts=[];
    const {b,wait}=lab(t,async(a,w,write,prompt)=>{
      prompts.push(prompt);began.resolve();await gate.promise;
      return '核对完成\nAGENT_DONE';
    });
    const j=b.start({goal:'answer',agents:['codex'],prompt:'列出核对项',participation:'solo'});
    await began.promise;
    const update=b.continueTask({id:j.id,prompt:addition});
    gate.resolve();
    const result=await wait(j);
    const duplicate=!addition.includes('导出');
    assert.equal(prompts.length,duplicate?1:2,addition);
    assert.equal(Boolean(update.alreadyRunning),duplicate);
    assert.equal(result.status,'done');
    if(!duplicate)assert.match(prompts[1],/导出功能/);
    assert.equal(result.alreadyRunning,undefined);
    await wait(b.continueTask({id:j.id,prompt:'继续'}));
    assert.equal(prompts.length,duplicate?2:3);
  }
});

test('旧授权错误与最新超时不能混为一谈，连续失败要在会话展示最近原因',async t=>{
  const gate=Promise.withResolvers(),began=Promise.withResolvers();
  let n=0;
  const {b,wait}=lab(t,async()=>{
    if(++n<3)throw Error('前次授权未通过');
    if(n===3){began.resolve();await gate.promise}
    throw Error('ACP 无新增操作或答复，已超时。');
  });
  const first=await wait(b.start({prompt:'检查实现',agents:['codex'],goal:'answer',participation:'solo'}));
  const second=await wait(b.resume(first.id));
  const last=b.resume(second.id);
  await began.promise;
  b.continueTask({id:last.id,prompt:'另外核对兼容性'});
  gate.resolve();
  const final=await wait(last);
  assert.equal(n,3);
  assert.equal(final.status,'blocked');
  assert.match(final.waitingFor.question,/超时/);
  assert.equal(final.messages.at(-1).kind,'blocked');
  assert.doesNotMatch(final.messages.at(-1).text,/授权未通过/);
});

test('中断后重开同一任务只给原助手近期变更路径，不外传私密文件、内容或旧验证结果',async t=>{
  let n=0;
  const prompts=[];
  const lab2=lab(t,(a,w,write,prompt)=>{
    prompts.push(prompt);
    if(n++===0){
      writeFileSync(join(w,'resume-entry.js'),'PRIVATE_CONTENT_7606');
      mkdirSync(join(w,'页面'));
      writeFileSync(join(w,'页面','样式.css'),'body{}');
      writeFileSync(join(w,'.env.local'),'FAKE_SECRET');
      writeFileSync(join(w,'credentials.json'),'{}');
      mkdirSync(join(w,'.local'));
      writeFileSync(join(w,'.local','private.log'),'private');
      throw Error('模拟断开');
    }
    return '已核对结果\nAGENT_DONE';
  });
  const {b,wait,workspace}=lab2;
  const job=await wait(b.start({agents:['antigravity'],goal:'execute',workspace,prompt:'修改已有网站',participation:'solo'}));
  assert.equal(job.status,'failed');
  assert.deepEqual(job.runs[0].changedBeforeStop?.slice().sort(),['resume-entry.js','页面/样式.css']);
  lab2.restart();
  const done=await wait(lab2.b.resume(job.id));
  assert.equal(done.status,'done');assert.equal(prompts.length,2);
  assert.match(prompts[1],/上次中断/);assert.match(prompts[1],/页面\/样式\.css/);
  assert.doesNotMatch(prompts[1],/FAKE_SECRET|PRIVATE_CONTENT_7606|\.env\.local|credentials\.json|private\.log/);
  await wait(lab2.b.continueTask({id:job.id,prompt:'另一件事'}));
  assert.doesNotMatch(prompts[2],/上次中断/);
});
