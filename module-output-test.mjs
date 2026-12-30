import test from 'node:test';
import assert from 'node:assert/strict';
import {createBroker} from './broker.mjs';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const agents=['codex','antigravity','workbuddy'];
async function run(t,produce){
 const folder=mkdtempSync(join(tmpdir(),'module-answer-'));
 const dest=join(folder,'final');mkdirSync(dest);
 writeFileSync(join(dest,'page.css'),'old');
 const outputs=[['logic.js'],['page.htm','page.css'],['中文 说明.md']];
 const modules=agents.map((agent,i)=>({agent,title:agent,files:outputs[i],brief:'负责自己的部分'}));
 const broker=createBroker(':memory:',async (agent,p,s,f,w,access,opts)=>{
  if(agent==='codex'){
   writeFileSync(join(w,'logic.js'),'console.log(4)');
   return '完成\nAGENT_DONE';
  }
  assert.equal(access,true);assert.ok(p.includes('AGENT_FILE'));
  if(agent==='workbuddy')return 'AGENT_FILE 中文 说明.md\n## 说明\nAGENT_END_FILE\nAGENT_DONE';
  return produce(p,w,opts);
 },()=>true,undefined,true,w=>w);
 t.after(()=>broker.close());
 broker.configure({enabled:true,maxAuto:2});
 const {id}=broker.start({agents,modules,workspace:dest,prompt:'开发页面',goal:'project',participation:'team',parallel:true,localCheck:true,delegate:false});
 await broker.wait(id);
 return {task:broker.task(id),dest};
}
const response='AGENT_FILE page.htm\n<!doctype html><html><body>示例</body></html>\nAGENT_END_FILE\nAGENT_FILE page.css\nb { color: red; }\nAGENT_END_FILE\n已提交\nAGENT_DONE';
test('专员原生终端不可用时可在同一次调用提交多份限定文件，代码不污染消息',async t=>{
 const {task,dest}=await run(t,()=>response);
 assert.equal(task.status,'done',JSON.stringify(task.messages).slice(-320));
 assert.equal(task.runs.length,3);
 assert.match(readFileSync(join(dest,'中文 说明.md'),'utf8'),/^## 说明/);
 assert.match(readFileSync(join(dest,'page.css'),'utf8'),/^b \{/);
 assert.doesNotMatch(JSON.stringify(task.messages),/color: red/);
 assert.ok(task.runs[1].events.some(e=>e.type==='moduleReceipt'));
});
test('未授权文件、重复或不完整的边界、混合落盘均不合并',async t=>{
 for(const output of [response.replace('page.css','../page.css'),response.replace('page.css','page.htm'),response.replace('AGENT_END_FILE',''),response.replace('AGENT_FILE page.css','AGENT_FILE page.js'),response.slice(0,84),'mixed']){
  const {task,dest}=await run(t,(_,w)=>{
   if(output==='mixed'){writeFileSync(join(w,'page.css'),'other');return response}
   return output;
  });
  assert.equal(task.status,'blocked',output);assert.equal(readFileSync(join(dest,'page.css'),'utf8'),'old');
  assert.equal(existsSync(join(dest,'logic.js')),false);
  assert.deepEqual(task.savedModules.sort(),['codex','workbuddy']);
 }
});
