import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {existsSync,readFileSync,writeFileSync,mkdtempSync,mkdirSync,readdirSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {serve} from './server.mjs';
import {taskInputs} from './task-inputs.mjs';
import {command} from './providers.mjs';
import {codexModelKey} from './capabilities.mjs';
import {classify,streamReader} from './events.mjs';
import {applyProjectEdit} from './project-edits.mjs';
import {inspectZip} from './attachment-zip.mjs';
import * as outputs from './artifacts.mjs';
import {randomUUID} from 'node:crypto';
const headers={'content-type':'application/json','x-agent-desk':'local'};
const fresh=()=>mkdtempSync(join(tmpdir(),'desk-接入 空格-'));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Xh8AAAAASUVORK5CYII=','base64');
const base={agents:['codex'],goal:'answer',participation:'solo'};
test('生图来源凭据仅核对本次会话、时窗和文件哈希，拒绝其他会话和过期文件',()=>{
 const work=fresh(),home=fresh(),session=randomUUID(),other=randomUUID(),warn=[];
 for(const sid of [session,other])mkdirSync(join(home,'generated_images',sid),{recursive:true});
 const began=Date.now()-100,collect=outputs.watchOutputs(work,{imagesOnly:true});
 writeFileSync(join(work,'result.png'),png);
 writeFileSync(join(home,'generated_images',other,'other.png'),png);
 const files=collect('t');
 const match=(id,since=began)=>outputs.verifyImageOrigin(files,id,since,x=>warn.push(x),home);
 assert.equal(match(session),0);assert.equal(match('../'+other),0);
 writeFileSync(join(home,'generated_images',session,'sample.png'),png);
 assert.equal(match(session,Date.now()+5000),0);
 assert.equal(match(session),1);
 assert.equal(files[0].origin,'codex-session');
 assert.ok(!JSON.stringify(files).includes(session));assert.ok(!JSON.stringify(files).includes(home));
});
test('生成任务不将只改过时间戳的原图当成新成果',()=>{
 const dir=fresh(),file=join(dir,'demo.png');writeFileSync(file,png);
 const collect=outputs.watchOutputs(dir,{imagesOnly:true});
 writeFileSync(file,png);utimesSync(file,new Date(),new Date(Date.now()+10000));
 assert.equal(collect('t').length,0);
});
test('Codex 别名实际传到 CLI 时与已验证型号一致，非布尔联网标志无效',()=>{
 const c=command('codex','codex','查询',[],false,false,{model:'codex/gpt-6.3-astra'});
 assert.equal(c.args[c.args.indexOf('--model')+1],'gpt-6.3-astra');
 assert.ok(!command('workbuddy','wb','读取',[],false,false,{network:'false'}).args.join(' ').includes('WebSearch'));
});
test('内置编辑和上传材料对敏感文件使用同一排除范围，普通 auth 代码仍可编辑',()=>{
 const root=fresh();
 for(const path of ['auth.json','id_ecdsa','cookies.txt','api.ppk','service-account.json','client.p12'])assert.throws(()=>applyProjectEdit(root,{path,before:null,after:'fixture'}));
 applyProjectEdit(root,{path:'auth/login.ts',before:null,after:'const ok=true'});
 assert.equal(readFileSync(join(root,'auth','login.ts'),'utf8'),'const ok=true');
});
import {utimesSync} from 'node:fs';
async function fixture(t,execute){
 const state=fresh(),runs=[];
 const desk=await serve({state,port:0,status:()=>({codex:true,workbuddy:true,antigravity:true}),usageRoots:{codex:join(state,'empty')},execute:async(...args)=>{runs.push(args);return execute(...args)}});
 t.after(()=>desk.close());
 const fetchDesk=async(path,data)=>fetch(desk.url+path,{method:data?'POST':'GET',headers,body:data&&JSON.stringify(data),signal:AbortSignal.timeout(7000)});
 async function api(path,data){
   const r=await fetchDesk('api/'+path,data);const result=await r.json();
   if(!r.ok)throw Error(result.error);return result;
 }
 async function end(task){
  for(let i=0;i<130;i++){
    const x=await api('task/'+task.id);
    if(!['queued','running'].includes(x.status))return x;
    await delay(25);
  }
  throw Error('任务未及时结束');
 }
 const manage=(id,action,props)=>api('conversation',{id,action,...props});
 return {api,end,state,runs,manage,fetchDesk};
}
test('无效的本机路径不调用助手，写明目录的检查请求首轮已带真实脚本内容',async t=>{
 const f=await fixture(t,async()=> '读取完成\nAGENT_DONE');
 const ws=fresh();
 await assert.rejects(f.api('tasks',{...base,prompt:'检查当前工程\n项目目录：'+join(ws,'不存在')}),/文件夹|路径/);
 assert.equal(f.runs.length,0);
 writeFileSync(join(ws,'package.json'),'{"name":"actual-src-18"}');
 const x=await f.end(await f.api('tasks',{...base,prompt:'检查当前工程\n项目目录：'+ws}));
 assert.equal(x.status,'done');assert.equal(f.runs.length,1);
 assert.match(f.runs[0][1],/actual-src-18/);assert.equal(f.runs[0][5],false);
});
test('桌面就绪检测不搬运历史数据，文件夹打开只接收有效任务号并再次核实目录',async t=>{
 const f=await fixture(t,async()=> '完成\nAGENT_DONE');
 assert.deepEqual(await f.api('health'),{version:'2.1.0'});
 const workspace=fresh();
 const req=await f.end(await f.api('tasks',{...base,prompt:'查找资料',workspace}));
 const folder=await f.fetchDesk('api/project-path/'+req.id);
 assert.equal(folder.status,200);assert.equal(await folder.text(),workspace);
 assert.equal((await f.fetchDesk('api/project-path/anything')).status,404);
 await f.manage(req.id,'delete');
 assert.equal((await f.fetchDesk('api/project-path/'+req.id)).status,404);
});
test('浏览器可下载未合并的有效模块，不能拿到未分配文件、回收站成果或过期链接',async t=>{
 const agents=['codex','antigravity','workbuddy'];
 let fail=true;
 const f=await fixture(t,async(a,p,s,cwd)=>{
  if(a==='antigravity'&&fail){fail=false;throw Error('模拟断线')}
  writeFileSync(join(cwd,a+'.txt'),a);return '模块交付\nAGENT_DONE';
 });
 await f.api('settings',{enabled:true,maxAuto:2});
 const req=await f.end(await f.api('tasks',{agents,participation:'team',parallel:true,delegate:false,goal:'project',localCheck:true,
  prompt:'做一个三个文本文件的项目',workspace:fresh(),modules:agents.map(agent=>({agent,files:[agent+'.txt']}))}));
 assert.equal(req.status,'blocked');assert.equal(req.extraNeeded,1);
 const link='api/module/'+req.id+'/codex/';
 const dl=await f.fetchDesk(link+'0');assert.equal(dl.status,200);assert.equal(await dl.text(),'codex');
 for(const suffix of ['0x0','-1','1','0/test'])assert.equal((await f.fetchDesk(link+suffix)).status,404);
 await f.manage(req.id,'delete');assert.equal((await f.fetchDesk(link+'0')).status,404);await f.manage(req.id,'restore');
 const result=await f.end(await f.api('resume',{id:req.id,extra:1}));
 assert.equal(result.status,'done');assert.equal(f.runs.length,4);assert.equal((await f.fetchDesk(link+'0')).status,404);
 const item=result.artifacts?.find(x=>x.bundle);
 assert.ok(item?.url);assert.equal(item.mime,'application/zip');
 const full=await f.fetchDesk(item.url);assert.equal(full.status,200);
 const zip=inspectZip(Buffer.from(await full.arrayBuffer())).entries;
 assert.deepEqual(zip.map(e=>e.path).sort(),agents.map(a=>a+'.txt').sort());
 for(const entry of zip)assert.equal(entry.read().toString(),entry.path.split('.')[0]);
 await f.manage(req.id,'delete');assert.equal((await f.fetchDesk(item.url)).status,404);await f.manage(req.id,'restore');
 writeFileSync(join(result.workspace,'codex.txt'),'外部已修改');
 assert.equal((await f.fetchDesk(item.url)).status,404);
});
test('多个文件的一键下载只包括当次助手生成的改动，排除旧文件、凭据和隐藏目录',async t=>{
 const workspace=fresh();
 writeFileSync(join(workspace,'既有.txt'),'不要导出旧文件');
 const f=await fixture(t,async(a,p,s,cwd,files,w,o)=>{
   writeFileSync(join(cwd,'业务.js'),'const a=123;');writeFileSync(join(cwd,'style.css'),'div{color:red}');
   writeFileSync(join(cwd,'cookies.txt'),'hidden');writeFileSync(join(cwd,'auth.json'),'{}');
   writeFileSync(join(cwd,'文档.md'),'password=protected-value');
   o.onEvent({type:'tool',ref:'qa',tool:'command_execution',detail:'node --check 业务.js'});
   o.onEvent({type:'result',ref:'qa',tool:'command_execution',exitCode:0,detail:'ok'});
   return '文件已保存\nAGENT_DONE';
 });
 const x=await f.end(await f.api('tasks',{...base,goal:'project',workspace,prompt:'开发离线模块'}));
 assert.equal(x.status,'done');assert.deepEqual(x.artifacts.filter(x=>!x.bundle).map(x=>x.path).sort(),['style.css','业务.js']);
 const zip=x.artifacts.find(x=>x.bundle);assert.ok(zip);const r=await f.fetchDesk(zip.url);
 assert.ok(r.ok);assert.deepEqual(inspectZip(Buffer.from(await r.arrayBuffer())).entries.map(x=>x.path).sort(),['style.css','业务.js']);
});
test('未选目录时从压缩包创建可编辑工程，保留层级与修改，重试不回滚，原始附件不动',async t=>{
 let n=0;
 const source='export const n=1;';
 const f=await fixture(t,async(a,p,s,cwd,files,write,o)=>{
   assert.equal(write,true);assert.ok(existsSync(join(cwd,'src','file.js')));
   assert.equal(existsSync(join(cwd,'.env')),false);n++;
   assert.equal(readFileSync(join(cwd,'src','file.js'),'utf8'),n===1?source:'已经修改');
   writeFileSync(join(cwd,'src','file.js'),n===1?'已经修改':'已经修复');
   if(n===1)throw Error('本轮模拟断开');
   o.onEvent({type:'tool',ref:'1',tool:'command_execution',detail:'npm test'});
   o.onEvent({type:'result',ref:'1',tool:'command_execution',exitCode:0,detail:'ok'});
   return '项目已修复\nAGENT_DONE';
 });
 const items=[{name:'目录.zip',entries:[{path:'原工程/src/file.js',data:Buffer.from(source).toString('base64')},{path:'原工程/.env',data:Buffer.from('PRIVATE=hidden').toString('base64')}]}];
 const t1=await f.end(await f.api('tasks',{...base,goal:'project',attachments:items,prompt:'修复工程中的脚本'}));
 assert.equal(n,1);assert.ok(t1.importedProject);
 assert.equal(t1.workspace.startsWith(join(f.state,'projects')),true);
 const t2=await f.end(await f.api('resume',{id:t1.id}));
 assert.equal(t2.status,'done',JSON.stringify(t2.messages).slice(-410));assert.equal(n,2);
 assert.equal(readFileSync(join(t2.workspace,'src','file.js'),'utf8'),'已经修复');
 const original=await f.fetchDesk('api/attachment/'+t2.attachments[0].id);
 assert.ok(Buffer.from(await original.arrayBuffer()).includes(Buffer.from(source)));
});
test('已有项目上的压缩包只作为材料，不会自动覆盖本地同名文件',async t=>{
 const workspace=fresh();writeFileSync(join(workspace,'existing.txt'),'原本内容');
 const f=await fixture(t,async(a,p,s,cwd)=>{assert.equal(cwd,workspace);return '已看完\nAGENT_DONE'});
 const t1=await f.end(await f.api('tasks',{...base,goal:'project',workspace,attachments:[{name:'代码.zip',entries:[{path:'existing.txt',data:Buffer.from('替换').toString('base64')}]}],prompt:'分析这个工程'}));
 assert.equal(readFileSync(join(workspace,'existing.txt'),'utf8'),'原本内容');
 assert.equal(t1.importedProject,undefined);
});
test('没有任何可用材料时不扣模型调用，弹出有效的本地阅读错误',async t=>{
 const f=await fixture(t,async()=>{throw Error('不应产生调用')});
 const out=await f.end(await f.api('tasks',{...base,goal:'project',attachments:[{name:'代码.zip',data:Buffer.from('broken').toString('base64')}],prompt:'修复这个工程'}));
 assert.equal(f.runs.length,0);assert.equal(out.status,'blocked');
 assert.match(JSON.stringify(out.messages),/ZIP|附件/);
 assert.equal(out.runs?.length||0,0);
});
test('无来源时本地拦截、随后 ZIP 只读取得脚本，不调用外部命令或扩大权限',async t=>{
 const f=await fixture(t,async(a,p,s,cwd,items,w,o)=>{
  assert.equal(w,false);assert.equal(cwd,o.inputRoot);
  assert.equal(JSON.parse(readFileSync(join(cwd,'package.json'))).scripts.build,'node 特定构建.js');
  assert.match(p,/特定构建/);assert.match(p,/materials/);
  assert.equal(p.split('node 特定构建.js').length,2);
  return '实际看到了构建命令。\nAGENT_DONE';
 });
 const prompt='检查当前工程的构建脚本，列出可以复现的问题和修复建议。';
 await assert.rejects(f.api('tasks',{...base,prompt}),/文件夹|工程/);
 assert.equal(f.runs.length,0);
 const attachments=[{name:'项目资料.zip',entries:[{path:'项目资料/package.json',data:Buffer.from('{"scripts":{"build":"node 特定构建.js"}}').toString('base64')}]}];
 const x=await f.end(await f.api('tasks',{...base,prompt,attachments}));
 assert.equal(x.status,'done',JSON.stringify(x.messages));assert.equal(f.runs.length,1);
 assert.match(x.inputSummary,/文件/);assert.doesNotMatch(x.inputSummary,/特定构建/);
 assert.equal(existsSync(f.runs[0][3]),false);
 const src=await f.fetchDesk('api/attachment/'+x.attachments[0].id);
 assert.ok(src.ok&&Number(src.headers.get('content-length'))>0);
});
test('新对话及正在等待的旧对话均可补交附件，内置读取使用受控根',async t=>{
 const f=await fixture(t,async(a,p,s,cwd,items,w,o)=>{
  if(!items.length)return 'AGENT_WAIT {"kind":"missing_input","reason":"缺少文件","question":"请补交文件"}';
  if(!p.includes('完整读取完毕'))return 'AGENT_INSPECT {"root":"materials","path":"输入.txt"}';
  return '已收到文件\nAGENT_DONE';
 });
 const initial=await f.end(await f.api('tasks',{...base,prompt:'读取我给的材料'}));
 assert.equal(initial.status,'waiting');
 const attachments=[{name:'输入.txt',data:Buffer.from('A'.repeat(8200)+'完整读取完毕').toString('base64')}];
 const x=await f.end(await f.api('follow-up',{id:initial.id,attachments}));
 assert.equal(x.status,'done',JSON.stringify(x.messages).slice(0,700));assert.equal(f.runs.length,3);
 assert.ok(f.runs[2][1].includes('完整读取完毕'));
});
test('附件交接：系统分工和补充轮将原图、文件夹和文本一起发给只读专员',async t=>{
 const f=await fixture(t,async(a,p,s,cwd,items,w,o)=>{
   if(a==='antigravity')return '已核对附件。';
   return '结论已整理。\nAGENT_DONE';
 });
 await f.api('settings',{enabled:true,maxAuto:null});
 const start=await f.end(await f.api('tasks',{agents:['codex','antigravity'],participation:'team',goal:'execute',
   prompt:'检查图像错位',attachments:[{name:'image.png',data:png.toString('base64')},
   {name:'示例.zip',entries:[{path:'示例/说明.txt',data:Buffer.from('FOLDER-MARK').toString('base64')}]}]}));
 const next=await f.end(await f.api('follow-up',{id:start.id,prompt:'补充说明',attachments:[
   {name:'对齐.txt',data:Buffer.from('ALIGN-MARK').toString('base64')}]}));
 const peers=f.runs.filter(x=>x[0]==='antigravity');
 assert.equal(peers.length,2);
 assert.deepEqual(next.messages.filter(m=>m.kind==='handoff').map(m=>m.forwardedFiles.map(x=>x.name)),
  [['image.png','示例.zip'],['image.png','示例.zip','对齐.txt']]);
 for(const [i,run] of peers.entries()){
   assert.deepEqual(run[4].find(x=>x.mime==='image/png')?.bytes,png);
   assert.match(run[1],/FOLDER-MARK/);assert.equal(run[5],false);
   assert.ok(run[6].inputRoot);assert.equal(existsSync(run[6].inputRoot),false);
   assert.ok(f.runs.some(r=>r[0]==='codex'&&r[6].inputRoot===run[6].inputRoot));
   assert.equal(run[1].includes('ALIGN-MARK'),i===1);
 }
 assert.equal(f.runs.some(r=>r[0]==='workbuddy'),false);
 assert.ok(!JSON.stringify(next).includes(png.toString('base64')));
});
test('附件交接：主助手主动求助时保留截图，不把其他对话附件带进来',async t=>{
 const f=await fixture(t,async(a,p)=>a==='codex'&&p.includes('AGENT_HELP')&&!p.includes('核对完成')?
  'AGENT_HELP {"target":"workbuddy","reason":"核对","question":"核对图片"}':'核对完成\nAGENT_DONE');
 await f.api('settings',{enabled:true,maxAuto:1});
 await f.end(await f.api('tasks',{agents:['codex','workbuddy'],mode:'assist',prompt:'核对界面',attachments:[{name:'shot.png',data:png.toString('base64')}]}));
 await f.end(await f.api('tasks',{agents:['codex','workbuddy'],mode:'assist',prompt:'核对文字'}));
 const peers=f.runs.filter(x=>x[0]==='workbuddy');
 assert.equal(peers.length,2);
 assert.deepEqual(peers[0][4][0].bytes,png);
 assert.equal(peers[1][4].length,0);
 assert.ok(!peers[1][6].inputRoot);
});
test('附件交接：手动转交复用原件，校验所属会话，删除源对话不破坏新任务',async t=>{
 const f=await fixture(t,async()=> '已读\nAGENT_DONE');
 const a=await f.end(await f.api('tasks',{...base,prompt:'看图',attachments:[{name:'image.png',data:png.toString('base64')}]}));
 const x=await f.end(await f.api('tasks',{...base,prompt:'其他对话'}));
 const send=sourceTask=>f.api('tasks',{...base,agents:['workbuddy'],prompt:'接手',attachments:[
   {sourceTask,attachmentId:a.attachments[0].id},{name:'新增.txt',data:Buffer.from('NEW-TEXT').toString('base64')}]});
 await assert.rejects(send(x.id),/附件/);
 const b=await f.end(await send(a.id));
 assert.deepEqual(b.attachments[0],a.attachments[0]);
 assert.deepEqual(f.runs.at(-1)[4][0].bytes,png);assert.match(f.runs.at(-1)[1],/NEW-TEXT/);
 await f.manage(a.id,'delete');await f.manage(a.id,'purge');
 await assert.rejects(send(a.id),/附件/);
 assert.equal((await f.fetchDesk('api/attachment/'+b.attachments[0].id)).status,200);
});
test('历史接口支持归档、软删除、分支与清理，保留共享附件及用户项目',async t=>{
 const f=await fixture(t,async()=>({text:'收到\nAGENT_DONE',sessionId:'same',finished:true}));
 assert.equal((await f.api('state')).version,'2.1.0');
 for(const asset of ['chat-ui.js','chat-ui.css'])assert.equal((await f.fetchDesk(asset)).status,200);
 const workspace=fresh();writeFileSync(join(workspace,'keep'),'stay');
 const x=await f.end(await f.api('tasks',{...base,workspace,prompt:'请阅读',attachments:[{name:'读我.txt',data:Buffer.from('hello').toString('base64')}]}));
 const id=x.id,file='api/attachment/'+x.attachments[0].id;
 const b=await f.manage(id,'branch',{index:x.messages.length-1});assert.equal(b.status,'paused');
 assert.deepEqual(b.runs,[]);
 await f.manage(id,'archive');await assert.rejects(f.api('follow-up',{id,prompt:'hi'}),/归档/);
 await f.manage(id,'delete');assert.equal((await f.api('state')).tasks.length,1);
 assert.equal((await f.api('history')).length,2);
 await f.manage(id,'restore');await f.manage(id,'delete');await f.manage(id,'purge');
 assert.equal((await f.fetchDesk(file)).status,200);
 await f.manage(b.id,'delete');await f.manage(b.id,'purge');
 assert.equal((await f.fetchDesk(file)).status,404);
 assert.equal(readFileSync(join(workspace,'keep'),'utf8'),'stay');
});
test('生图模式按新图片验收，主题带工程或代码时也不误触发软件构建要求',async t=>{
 const f=await fixture(t,async(a,p,s,cwd,items,w,o)=>{
   assert.equal(w,true);
   if(!p.includes('故意无图'))writeFileSync(join(cwd,'流程.png'),png);
   return '本轮的处理结果。\nAGENT_DONE';
 });
 const input={...base,goal:'project',generation:'image'};
 const good=await f.end(await f.api('tasks',{...input,prompt:'请生成一张软件工程代码流程示意图'}));
 assert.equal(good.status,'done',JSON.stringify(good.waitingFor));
 assert.equal(good.artifacts.length,1);assert.equal(good.artifacts[0].mime,'image/png');
 assert.deepEqual(Buffer.from(await (await f.fetchDesk(good.artifacts[0].url)).arrayBuffer()),png);
 const bad=await f.end(await f.api('tasks',{...input,prompt:'故意无图 生成软件工程代码流程示意图'}));
 assert.notEqual(bad.status,'done');assert.equal(bad.artifacts?.length??0,0);
});
test('生成图片只收取本轮真实新增的可读文件，拒绝把既有图片当成果',async t=>{
 const workspace=fresh();
 const prior=readFileSync(new URL('./icons/codex.png',import.meta.url));
 assert.notDeepEqual(prior,png);
 writeFileSync(join(workspace,'prior.png'),prior);
 const f=await fixture(t,async(a,p,s,cwd,items,w,o)=>{
  if(p.includes('原样复制'))writeFileSync(join(cwd,'旧图改名.png'),prior);
  if(p.includes('蓝色马克杯'))writeFileSync(join(cwd,'蓝色.png'),png);
  return '已完成。\nAGENT_DONE';
 });
 const input={...base,goal:'project',generation:'image',workspace};
 const bad=await f.end(await f.api('tasks',{...input,prompt:'画一张书桌照片'}));assert.notEqual(bad.status,'done');
 const duplicate=await f.end(await f.api('tasks',{...input,prompt:'原样复制'}));assert.notEqual(duplicate.status,'done');
 assert.equal(duplicate.artifacts?.length??0,0);
 const good=await f.end(await f.api('tasks',{...input,prompt:'画一个蓝色马克杯'}));
 assert.equal(good.status,'done',JSON.stringify(good.messages));assert.equal(good.artifacts.length,1);
 const {url,name,mime}=good.artifacts[0];assert.equal(name,'蓝色.png');assert.equal(mime,'image/png');
 assert.deepEqual(Buffer.from(await (await f.fetchDesk(url)).arrayBuffer()),png);
 writeFileSync(join(workspace,'蓝色.png'),Buffer.from('changed'));assert.notEqual((await f.fetchDesk(url)).status,200);
});
test('有限权限，错误分类及真实命令状态',()=>{
 assert.equal(codexModelKey('codex/gpt-6.3-astra'),'gpt-6.3-astra');assert.equal(codexModelKey('other/m'),'other/m');
 assert.match(classify('approval request failed'),/授权|审批/);
 assert.match(classify('app runtime provisioning service is unavailable'),/运行时/);
 for(const w of [false,true]){
   const cmd=command('codex','codex','task',[],true,w,{cwd:'D:/project',inputRoot:'D:/materials'});
   assert.ok(!cmd.args.includes('D:/materials'));assert.ok(!cmd.args.includes('--dangerously-bypass-approvals-and-sandbox'));
 }
 const out=[];const reader=streamReader('codex',e=>out.push(e));
 reader.consume({type:'item.completed',item:{id:'1',type:'command_execution',command:'node test',status:'failed',exit_code:1,aggregated_output:'Fail'}});
 assert.equal(out.at(-1).type,'toolError');assert.equal(out.at(-1).exitCode,1);
});
test('可见目录截断提示、只读附件根和不可达路径提示',()=>{
 const root=fresh();
 for(let i=0;i<28;i++)writeFileSync(join(root,'abc'+i+'.txt'),'x');
 const scope=taskInputs({messages:[],prompt:'读 “'+join(root,'不存在')+'”'},root);
 assert.match(scope.overview,/未能|无法|不存在/);
 assert.match(scope.overview,/截断|仅展示|未列完|预览不完整/);
 assert.equal(scope.inspect({root:'materials',path:'abc20.txt'}),'x');
 assert.throws(()=>scope.inspect({root:'materials',path:'../file'}));
});
test('无效编辑不在项目中残留目录，路径不可写入凭据',()=>{
 const root=fresh();
 assert.throws(()=>applyProjectEdit(root,{path:'src/bad.txt',before:null,after:'a'.repeat(130*1024)}));
 assert.deepEqual(readdirSync(root),[]);
 for(const path of ['.env','a/../unsafe','secrets.json','nested/.git/config'])assert.throws(()=>applyProjectEdit(root,{path,before:null,after:'x'}));
});

test('改已有界面只有截图时先提示源码，纯看图和从零创建正常发送',async t=>{
 const f=await fixture(t,async()=> '图片已看过。');
 const prompt='对这个协助台的前端进行全面优化，首页显示剩余额度';
 const attachments=[{name:'参考图.png',data:png.toString('base64')}];
 for(const goal of ['execute','project']){
   await assert.rejects(f.api('tasks',{...base,goal,prompt,attachments}),/项目文件夹|源码/);
   await assert.rejects(f.api('tasks',{...base,goal,prompt:'请修复我现有项目的登录页面'}),/项目文件夹|源码/);
 }
 assert.equal(f.runs.length,0);
 for(const [goal,q] of [['answer',prompt],['execute','只看截图给出如何优化当前前端的建议，不要修改工程'],['execute','参考截图从零做一个新的网站'],['execute','把这张图片的前端示意图改成红色']]){
    await f.end(await f.api('tasks',{...base,goal,prompt:q,attachments}));
 }
 assert.equal(f.runs.length,4);
});
test('源码压缩包和参考图混合时只把解包后的源码导入独立工程，参考图仍交给助手',async t=>{
 const f=await fixture(t,async(a,p,s,cwd,files,write,o)=>{
    assert.equal(write,true);assert.equal(readFileSync(join(cwd,'src','ui.js'),'utf8'),'let a=1;');
    assert.equal(existsSync(join(cwd,'参考.png')),false);
    assert.ok(files.some(file=>file.mime==='image/png'&&file.bytes.equals(png)));
    writeFileSync(join(cwd,'src','ui.js'),'let a=2;');
    o.onEvent({type:'tool',ref:'ok',tool:'command_execution',detail:'npm test'});
    o.onEvent({type:'result',ref:'ok',tool:'command_execution',exitCode:0,detail:'ok'});
    return '修改完成\nAGENT_DONE';
 });
 const shots={name:'参考.png',data:png.toString('base64')};
 const source={name:'前端.zip',entries:[{path:'前端/src/ui.js',data:Buffer.from('let a=1;').toString('base64')}]};
 for(const attachments of [[shots,source],[source,shots]]){
   const out=await f.end(await f.api('tasks',{...base,goal:'project',prompt:'修复这个项目的前端',attachments}));
   assert.equal(out.status,'done',out.messages.at(-1).text);
   assert.deepEqual(out.importedProject,{count:1,from:'前端.zip'});
   assert.equal(readFileSync(join(out.workspace,'src','ui.js'),'utf8'),'let a=2;');
 }
 const broken=await f.end(await f.api('tasks',{...base,goal:'project',prompt:'修复这个项目的前端',
    attachments:[shots,{name:'问题.zip',data:Buffer.from('invalid').toString('base64')}]}));
 assert.notEqual(broken.status,'done');assert.equal(f.runs.length,2);
});
