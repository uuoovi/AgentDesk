// Loaded by the existing Edge suite. Every task below is synthetic and all dispatches are counted.
import {test} from 'node:test';
import assert from 'node:assert/strict';
export function projectSnapshot({id='bp-one',long=false,now=Date.now()}={}){
 const origin=now-95000;
 const agents=['codex','antigravity','workbuddy'];
 const specs=agents.map((agent,i)=>({agent,title:['预约规则','页面交互','数据与文档'][i],
   brief:['跨时段取消时检查完整时段','调整预约入口和候补状态','补齐本地存储和操作说明'][i],
   files:[['engine.js','tests/logic.js'],['app.js','style.css','index.html'],['storage.js','README.md','sample.json']][i]}));
 const runs=agents.map((agent,i)=>({agent,id:id+'-call-'+i,role:'并行开发',started:origin+1000+i*100,
   status:i===2?'done':'running',access:'workspace',events:[],delivery:i?'submission':'workspace'}));
 runs[0].events=[
   {type:'tool',tool:'command_execution',at:origin+13000,ref:'task-check',detail:'node --test tests/logic.js'},
   {type:'toolError',tool:'command_execution',at:origin+14400,ref:'task-check',detail:'候补校验仍未通过',exitCode:1},
   {type:'progress',at:origin+24000,detail:'已继续处理'},
   {type:'reasoning',at:origin+26000,detail:'禁止在蓝图出现的非公开摘要'}];
 runs[1].events=[{type:'tool',tool:'Read',at:origin+18000,ref:'task-check',detail:'读取页面配置'},
   {type:'result',tool:'Read',at:origin+19400,ref:'task-check',detail:'同名引用不得串到别人的回执'}];
 Object.assign(runs[2],{ended:now-5000,actual:'demo',usage:{total:30098,input:28674,output:1424,cache:14496},
  events:[{type:'moduleReceipt',at:now-5100,detail:'补丁已收到'}],moduleFiles:['storage.js','README.md']});
 const modules=specs.map((s,i)=>({...s,files:i===2?s.files.slice(0,2):s.files,status:i===2?'ready':'running'}));
 const createdAt=new Date(origin).toISOString(),updatedAt=new Date(now).toISOString();
 return {id,agents,title:'场地预约 · 并行开发',owner:'codex',status:'running',revision:7,mode:'team',kind:'工程',
   createdAt,updatedAt,parallel:true,goal:'project',roundStart:0,moduleSpecs:specs,modules,runs,activeMembers:agents.slice(0,2),used:3,limit:3,
   prompt:'做一个离线的校园场地预约页。时间冲突时允许候补，三位助手分别负责业务规则、界面和本地存储。'+(long?'\n\n'+('跨时段也要检查全部预约。\n'.repeat(65)):''),
   messages:[],artifacts:[]};
}
export function mergeSnapshot(task,time=Date.now()){
 for(const [i,r] of task.runs.entries()){
  r.ended??=time-600+i*90;r.status='done';
  task.modules[i].status='done';
 }
 task.status='done';task.revision++;task.finishedAt=new Date(time).toISOString();
 task.activeMembers=[];task.mergedFiles=task.modules.flatMap(m=>m.files);
 task.messages.push({kind:'answer',at:task.finishedAt,systemReport:'交付回顾',text:'本机文件已合并。'});
}
export async function blueprintSession(fx,task,others=[],shelf=[]){
 const {direct,page,click,wait}=fx;
 const original=await direct('state');
 const all=[task,...others];
 const approvals=[];
 const forbidden=[];
 await page.route('**/api/state',async route=>{
  await route.fulfill({json:{...original,pendingPermissions:approvals,canWait:false,historyVersion:'bp-'+all.map(t=>t.revision).join('-'),
    tasks:all.map(({id,agents,status,prompt,title,updatedAt,createdAt,mode,revision,goal})=>({id,agents,status,prompt,title,updatedAt,createdAt,mode,revision,goal})).concat(shelf)}});
 });
 for(const t of all)await page.route('**/api/task/'+t.id,route=>route.fulfill({json:t}));
 await page.route(/\/api\/(tasks|follow-up|resume|module-fix|self-development|model-check|flow-run|flow-next|permission)$/,async route=>{
  forbidden.push(route.request().url().split('/').at(-1));await route.fulfill({status:409,json:{error:'验收不允许真实派发'}});
 });
 await page.reload();
 await page.waitForSelector('#history [data-task="'+task.id+'"]',{state:'attached'});
 if(!await page.locator('#history').isVisible())await click('#toggle-sidebar');
 await click('#history [data-task="'+task.id+'"]');await wait('#chat-meta');
 const refresh=async()=>{
  task.revision++;
  await page.evaluate(()=>refresh());
  await page.waitForFunction(({id,revision})=>taskDetails.get(id)?.revision===revision,{id:task.id,revision:task.revision});
 };
 return {forbidden,refresh,approvals};
}
export function registerBlueprintTests(fixture){
test('协作蓝图 · 按需打开，实际回执和合并分别点亮，原文、草稿、焦点和滚动保留',async t=>{
 const fx=await fixture(t),{page,click,wait,requests}=fx;
 const task=projectSnapshot({long:true});
 const {refresh,forbidden}=await blueprintSession(fx,task);
 assert.equal(requests.some(r=>r.path.startsWith('blueprint')),false);
 assert.ok(await page.locator('#blueprint-toggle').isVisible(),'对话顶部应提供蓝图入口');
 await page.fill('#prompt','先保留这条补充和光标');
 const y=await page.evaluate(()=>{el('thread-scroll').scrollTop=161;return el('thread-scroll').scrollTop});
 assert.ok(y>40);
 await click('#blueprint-toggle');await wait('#bp-overview');
 assert.equal(await page.locator('#bp-people [data-person]').count(),3);
 assert.ok(await page.locator('#bp-people [data-person=codex] img').evaluate(img=>{
   const s=getComputedStyle(img),colors=s.backgroundColor.match(/\d+/g)?.map(Number);
   return colors&&colors.slice(0,3).every(n=>n===0)&&img.complete&&img.naturalWidth>0&&
     s.objectFit==='contain'&&s.filter==='invert(1)'&&s.borderTopWidth==='1px'&&s.borderTopStyle==='solid'&&
     s.borderTopColor==='rgb(255, 255, 255)';
 }),'Codex 白底黑标和 1px 细黑框应一起反色，原图须完整加载');
 const {assertCodexIcon}=await import('./codex-icon-ui-test.mjs');
 await assertCodexIcon(page);
 assert.equal(await page.locator('#bp-people [data-submitted=true]').count(),1);
 assert.equal(await page.locator('#bp-people [data-person=workbuddy]').getAttribute('data-submitted'),'true');
 assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),1);
 assert.doesNotMatch(await page.innerText('#bp-result'),/已合并|验收通过/);
 await click('#bp-people [data-person=workbuddy]');await wait('#bp-detail');
 assert.match(await page.innerText('#bp-plan-files'),/sample.json/);
 assert.doesNotMatch(await page.innerText('#bp-actual-files'),/sample.json/);
 assert.match(await page.innerText('#bp-actual-files'),/storage\.js/);
 assert.match(await page.innerText('#bp-detail'),/30,098/);
 await page.keyboard.press('Escape');await wait('#bp-overview');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.person),'workbuddy');
 await refresh();assert.equal(await page.locator('#bp-people [data-person]').count(),3);
 mergeSnapshot(task);await refresh();
 await page.waitForFunction(()=>el('bp-result')?.innerText.includes('已合并'));
 assert.doesNotMatch(await page.innerText('#bp-result'),/验收通过/);
 assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),3);
 await click('#blueprint-toggle');
 assert.equal(await page.inputValue('#prompt'),'先保留这条补充和光标');
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.ok(Math.abs(await page.locator('#thread-scroll').evaluate(el=>el.scrollTop)-y)<=1);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'blueprint-toggle');
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 390 像素暗色和减效，命令失败定位到同一调用，切换任务不串资料',async t=>{
 const fx=await fixture(t,{width:390,height:764}),{page,click,wait}=fx;
 const task=projectSnapshot(),other=projectSnapshot({id:'bp-two'});
 other.title='另一场讨论';other.moduleSpecs[0].title=other.modules[0].title='第二项独立工作';
 const {forbidden}=await blueprintSession(fx,task,[other]);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.selectOption('#desk-theme','starlight');
 await page.locator('#blueprint-toggle').focus();await page.keyboard.press('Enter');await wait('#bp-overview');
 const rows=await page.locator('#bp-people [data-person]').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return [r.left,r.right,r.top,r.bottom]}));
 assert.equal(rows.length,3);
 assert.ok(rows.every(([left,right,y],i)=>left>=0&&right<=390&&(!i||y>=rows[i-1][3])),JSON.stringify(rows));
 const view=await page.evaluate(()=>{
   const map=el('bp-result').getBoundingClientRect(),panel=el('blueprint-panel').getBoundingClientRect();
   return {bottom:map.bottom,panel:panel.bottom,scroll:el('blueprint-panel').scrollTop,rows:[...el('bp-people').children].map(n=>n.offsetHeight)};
 });
 assert.ok(view.bottom<=Math.min(view.panel,764)+.5&&view.scroll===0&&view.rows.every(n=>n>=90),'三人状态和合并进度应在首屏同时可见 '+JSON.stringify(view));
 assert.equal(await page.locator('#blueprint-panel').evaluate(n=>n.scrollWidth-n.clientWidth),0);
 assert.equal(await page.locator('#blueprint-panel').evaluate(n=>n.getAnimations({subtree:true}).filter(a=>a.playState==='running').length),0);
 await click('#bp-people [data-person=codex]');
 assert.match(await page.innerText('#bp-detail'),/退出码\s*1/);
 assert.doesNotMatch(await page.innerText('#bp-detail'),/禁止在蓝图|同名引用不得串/);
 await click('#bp-detail [data-source-run="bp-one-call-0"][data-event-index="1"]');
 assert.ok(await page.locator('#run-bp-one-call-0 .steps details:nth-child(2)[open]').isVisible());
 assert.equal(await page.evaluate(()=>document.activeElement.closest('.run')?.id),'run-bp-one-call-0');
 await click('#blueprint-toggle');await wait('#bp-overview');
 await click('#toggle-sidebar');await click('#history [data-task=bp-two]');
 await page.waitForFunction(()=>active==='bp-two'&&el('blueprint-panel').hidden);
 await click('#blueprint-toggle');await wait('#bp-overview');
 assert.match(await page.innerText('#bp-overview'),/第二项独立工作/);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 按住成员时连续回执不打断点击，缺失原记录时拒绝错跳',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx;
 const task=projectSnapshot();
 const {refresh,forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await wait('#bp-overview');
 const rect=await page.locator('[data-person=codex]').boundingBox();
 await page.mouse.move(rect.x+26,rect.y+26);await page.mouse.down();
 task.runs[0].events.push({type:'result',tool:'Read',at:Date.now(),detail:'刷新成员卡片'});
 await refresh();await refresh();
 await page.mouse.up();await wait('#bp-detail');
 const failure='#bp-detail [data-source-run="bp-one-call-0"][data-event-index="1"]';
 await wait(failure);
 await page.evaluate(()=>{el('run-bp-one-call-0').querySelector('.steps details').remove()});
 await click(failure);
 assert.match(await page.innerText('#bp-error'),/变化|不完整/);
 assert.equal(await page.locator('#run-log').evaluate(n=>n.open),false);
 await page.keyboard.press('Escape');await wait('#bp-overview');
 assert.equal(await page.locator('#bp-people [data-person]').count(),3);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 打开过程中换任务，迟到资源不激活旧任务，加载失败可重试',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx;
 const task=projectSnapshot(),other=projectSnapshot({id:'bp-late'});
 other.title='独立蓝图任务';
 const {forbidden}=await blueprintSession(fx,task,[other]);
 let release;
 const hold=new Promise(resolve=>{release=resolve});
 await page.route('**/blueprint.css',async r=>{await hold;await r.continue()},{times:1});
 const requested=page.waitForRequest('**/blueprint.css');
 await click('#blueprint-toggle');await requested;
 await click('#history [data-task=bp-late]');
 await page.waitForFunction(()=>active==='bp-late'&&el('blueprint-panel').hidden);
 release();await click('#blueprint-toggle');await wait('#bp-overview');
 assert.match(await page.innerText('#bp-overview'),/独立蓝图任务/);
 assert.equal(await page.locator('.content').first().evaluate(n=>n.inert),true);
 await page.keyboard.press('Escape');
 await page.reload();
 await click('#history [data-task=bp-one]');await wait('#blueprint-toggle');
 await page.route('**/blueprint.css',r=>r.abort('failed'),{times:1});
 await click('#blueprint-toggle');
 await page.waitForFunction(()=>el('notice').textContent.includes('样式加载失败'));
 assert.ok(await page.locator('#blueprint-panel').isHidden());
 assert.equal(await page.locator('main > .content').evaluate(n=>n.inert),false);
 await click('#blueprint-toggle');await wait('#bp-overview');
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 万条历史只读活动任务，后台停动，工具回执和暂存不冒充提交',async t=>{
 const fx=await fixture(t),{page,click,wait,requests}=fx;
 const task=projectSnapshot();
 task.modules[2].status='saved';
 const older=new Date(Date.now()-3600000).toISOString();
 const shelf=Array.from({length:9999},(_,i)=>({id:'old-'+i,title:'旧任务 '+i,prompt:'历史记录',status:'done',agents:['codex'],createdAt:older,updatedAt:older,revision:2}));
 const {refresh,forbidden}=await blueprintSession(fx,task,[],shelf);
 assert.equal(await page.evaluate(()=>recentTasks.length),10000);
 const index=requests.length;
 await click('#blueprint-toggle');await wait('#bp-overview');
 assert.equal(await page.locator('#bp-map [data-lit=true][data-branch]').count(),0);
 assert.match(await page.innerText('#bp-people [data-person=workbuddy]'),/暂存/);
 const rows=await page.locator('#history .chat-row').count();
 assert.ok(rows>0&&rows<=150);
 const state=await page.evaluate(()=>{
   const panel=el('blueprint-panel'),before=panel.querySelectorAll('*').length;
   const member=panel.querySelector('[data-person=workbuddy]');
   const single=taskDetails.get(active);
   const start=performance.now();
   for(let i=0;i<20;i++)deskBlueprint.update(single);
   const cost=performance.now()-start;
   Object.defineProperty(document,'hidden',{configurable:true,value:true});
   document.dispatchEvent(new Event('visibilitychange'));
   const paused=panel.getAnimations({subtree:true}).every(a=>a.playState!=='running');
   delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
   return {before,cost,paused,after:panel.querySelectorAll('*').length,stable:member===panel.querySelector('[data-person=workbuddy]')};
 });
 assert.equal(state.before,state.after);assert.ok(state.paused);
 assert.ok(state.stable,'重复回执不要重建成员卡片');
 assert.ok(state.before<200,JSON.stringify(state));
 task.modules[2].status='ready';await refresh();
 await page.waitForFunction(()=>el('bp-map').querySelectorAll('[data-lit=true][data-branch]').length===1);
 assert.ok(!requests.slice(index).some(r=>r.path.startsWith('api/task/old-')));
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 按住原始记录时移除最早 25 条，不能跳到同下标同类型的新回执',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx;
 const task=projectSnapshot();
 const {refresh,forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await wait('#bp-overview');
 await click('[data-person=codex]');
 const sel='#bp-detail [data-source-run="bp-one-call-0"][data-event-index="1"]';
 const p=await page.locator(sel).boundingBox();
 await page.mouse.move(p.x+10,p.y+p.height/2);await page.mouse.down();
 task.runs[0].omitted=25;
 task.runs[0].events[1]={...task.runs[0].events[1],at:Date.now(),exitCode:9};
 await refresh();await page.mouse.up();
 await page.waitForFunction(()=>el('bp-detail')?.innerText.includes('退出码 9'));
 assert.equal(await page.locator('#run-log').evaluate(n=>n.open),false);
 assert.match(await page.innerText('#bp-error'),/变化|不完整/);
 await click(sel);
 assert.equal(await page.evaluate(()=>document.activeElement.closest('.run')?.id),'run-bp-one-call-0');
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
}

export function historyExample(options={}){
 const task=projectSnapshot(options);
 const origin=task.runs[0].started-1000;
 mergeSnapshot(task,origin+94600);
 task.verification={type:'local',started:origin+94002,ended:origin+94056,passed:true,
  details:[{type:'node --check',path:'engine.js',digest:'cd'.repeat(32),exitCode:0}]};
 const older={id:task.id+'-earlier',agent:'codex',started:origin-14700,ended:origin-5000,role:'单模块开发',
   roundStart:0,status:'failed',omitted:25,events:[
     {type:'tool',tool:'command_execution',at:origin-11500,ref:'task-check',detail:'npm test'},
     {type:'toolError',tool:'command_execution',at:origin-10200,ref:'task-check',exitCode:4}
   ]};
 const merge=origin+94100;
 task.runs.forEach((r,i)=>{
  r.roundStart=1;r.ended=origin+[93936,74200,40500][i];
  const m=task.modules[i];Object.assign(m,{started:r.started,ended:r.ended+12,submittedAt:r.ended+6,mergedAt:merge});
 });
 task.runs[0].checks=[{at:origin+53000,command:'node --test tests/logic.js',exitCode:0}];
 task.runs[2].events[0].at=origin+40400;
 task.runs.unshift(older);task.roundStart=1;
 task.blueprintRounds=[
   {taskId:task.id,roundStart:0,runIds:[older.id],status:'blocked',started:older.started,ended:older.ended,
    modules:[{agent:'codex',status:'blocked',title:'早期冲突规则',plannedFiles:['old-rule.js'],files:[]}],versions:[]},
   {taskId:task.id,roundStart:1,runIds:task.runs.slice(1).map(r=>r.id),started:origin,status:'done',ended:origin+94600,mergedAt:merge,
    modules:task.modules.map((m,i)=>({...m,plannedFiles:task.moduleSpecs[i].files})),
    versions:task.modules.flatMap((m,i)=>m.files.map(path=>({path,digest:['af','bc','ef'][i].repeat(32),agent:m.agent,at:merge,source:'merge'}))),
    verification:{passed:true,started:origin+94002,ended:origin+94056}}
 ];
 return task;
}
export function registerBlueprintHistoryTests(fixture){
test('协作蓝图 · 同毫秒的两次失败和两项检查可以逐条选择，切回同一成员时保留可靠详情',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
 const run=task.runs[1];
 run.events.splice(2,0,{...run.events[1],ref:'task-second',exitCode:8,detail:'第二次据实记录'});
 run.checks.push({...run.checks[0],command:'node --check storage.js',exitCode:7});
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await wait('#bp-overview');await click('[data-person=codex]');
 const handle=await page.locator('#bp-detail').elementHandle();
 await click('[data-person=antigravity]');await click('[data-person=codex]');
 const reused=await handle.evaluate(e=>e===el('bp-detail'));
 await click('#bp-nav-replay');await wait('#bp-range');
 const records=async selector=>{
   const values=[];
   for(let i=0;i<3;i++){
     await click(selector);
     const selected=page.locator('#bp-replay-receipts .bp-selected-event');
     assert.equal(await selected.count(),1);assert.ok(await selected.evaluate(e=>document.activeElement===e));
     values.push({at:await page.inputValue('#bp-range'),exit:Number((await selected.innerText()).match(/退出码\s*(\d+)/)?.[1])});
   }
   return values;
 };
 const failures=await records('#bp-to-failure'),checks=await records('#bp-to-check');
 for(const [rows,at,expected] of [[failures,'14400',[1,8]],[checks,'53000',[0,7]]]){
    assert.deepEqual(rows.map(r=>r.at),[at,at,at]);
    assert.deepEqual(rows.slice(0,2).map(r=>r.exit).sort((a,b)=>a-b),expected);
    assert.equal(rows[2].exit,rows[0].exit);
 }
 assert.equal(reused,true);
 assert.equal(await handle.evaluate(e=>e.isConnected),false);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 滑动与精确定位切开第三人提交、待合并和合并时刻，回放不派发',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-replay');await wait('#bp-range');
 assert.equal(await page.inputValue('#bp-round'),'1');
 assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),0);
 await click('[data-mark="submit-workbuddy"]');
 assert.equal(await page.inputValue('#bp-range'),'40506');
 assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),1);
 await page.locator('#bp-range').focus();await page.keyboard.press('ArrowLeft');
 assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),0);
 await click('[data-mark="submit-codex"]');
 assert.match(await page.innerText('#bp-result'),/待合并/);
 await click('[data-mark="merge"]');assert.match(await page.innerText('#bp-result'),/已合并/);
 await page.locator('#bp-range').focus();await page.keyboard.press('ArrowLeft');
 assert.doesNotMatch(await page.innerText('#bp-result'),/已合并/);
 await page.locator('#bp-range').press('Home');
 await click('#bp-play');
 await page.waitForFunction(()=>Number(el('bp-range').value)>100);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
 assert.equal(await page.getAttribute('#bp-play','aria-pressed'),'false');
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
 await click('#bp-realtime');await wait('#bp-overview');
 assert.equal(await page.locator('#bp-range').count(),0);
 assert.match(await page.innerText('#bp-result'),/已合并/);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 窄窗历史轮次有裁切仍能定位失败，命令和退出码跳回正确调用',async t=>{
 const fx=await fixture(t,{width:390,height:764}),{page,click,wait}=fx,task=historyExample();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-replay');await wait('#bp-range');
 await page.selectOption('#bp-round','0');
 await click('#bp-to-failure');await wait('#bp-replay-receipts');
 assert.match(await page.innerText('#bp-frame'),/已省略 25 条/);
 assert.match(await page.innerText('#bp-replay-receipts'),/npm test/);
 assert.match(await page.innerText('#bp-replay-receipts'),/退出码 4/);
 assert.doesNotMatch(await page.innerText('#bp-frame'),/tests\/logic|页面交互|已合并|数据与文档/);
 await click('[data-source-run="bp-one-earlier"][data-event-index="1"]');
 assert.equal(await page.evaluate(()=>document.activeElement.closest('.run')?.id),'run-bp-one-earlier');
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 成果对比按成员和当时的版本列出，复测通过仍保留失败',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-compare');await wait('#bp-compare');
 const codex=page.locator('[data-compare=codex]');
 assert.match(await codex.innerText(),/engine\.js/);assert.doesNotMatch(await codex.innerText(),/storage\.js/);
 assert.match(await page.innerText('#bp-compare'),/退出码 1/);
 assert.match(await page.innerText('#bp-compare'),/退出码 0/);
 assert.doesNotMatch(await page.innerText('#bp-compare'),/已修复|验收通过|禁止在蓝图/);
 assert.match(await page.innerText('#bp-versions'),/afafafaf/);
 assert.match(await page.innerText('#bp-versions'),/cdcdcdcd/);
 assert.match(await page.innerText('#bp-versions'),/当前文件|现有文件/);
 await page.selectOption('#bp-round','0');
 assert.doesNotMatch(await page.innerText('#bp-compare'),/afafafaf|storage\.js|已合并/);
 assert.match(await page.innerText('#bp-compare'),/old-rule\.js/);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 无时间的历史提交只在快照显示，回放末尾不偷用定稿结论',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
 mergeSnapshot(task);
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-replay');await wait('#bp-range');
 await page.locator('#bp-range').press('End');
 assert.doesNotMatch(await page.innerText('#bp-result'),/已合并/);
 assert.match(await page.innerText('#bp-frame'),/时间|完整/);
 assert.equal(await page.locator('[data-mark="merge"]').count(),0);
 await click('#bp-realtime');
 assert.match(await page.innerText('#bp-result'),/已合并/);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 回放期间实时收尾不改动历史截面，无新回执的播放节拍保留卡片',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
 const {refresh,forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-replay');await wait('#bp-range');
 await page.locator('#bp-range').evaluate(n=>{n.value='5000';n.dispatchEvent(new Event('input'))});
 await click('#bp-play');await page.waitForFunction(()=>el('bp-range').valueAsNumber>5150);
 const first=await page.locator('[data-person=codex]').elementHandle();
 await page.waitForFunction(()=>el('bp-range').valueAsNumber>5520);
 await click('#bp-play');
 assert.ok(await first.evaluate(n=>n.isConnected),'无新事件的时钟更新不应替换可点击的成员');
 const pos=await page.inputValue('#bp-range');
 mergeSnapshot(task);await refresh();
 assert.equal(await page.inputValue('#bp-range'),pos);
 assert.doesNotMatch(await page.innerText('#bp-result'),/已合并/);
 await click('#bp-realtime');assert.match(await page.innerText('#bp-result'),/已合并/);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
}

export function registerBoardTests(fixture){
test('三人协作首帧收到合并答复时已定位的成员保持原位，保留手动滚动和已存位置',async t=>{
 const fx=await fixture(t),{page}=fx,task=projectSnapshot();
 const {forbidden}=await blueprintSession(fx,task);
 await page.waitForSelector('[data-member] a');
 const complete=structuredClone(task);
 mergeSnapshot(complete);
 complete.messages.at(-1).text='交付结果已逐条记录。\n\n'.repeat(24);
 const rows=await page.evaluate(async ({task,complete})=>{
   const next=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const viewport=el('thread-scroll'),out=[];
   await next();
   for(const mode of ['member','restore','scroll']){
     task.revision+=3;complete.revision=task.revision+1;
     chatState.pixelPositions.delete(task.id);
     if(mode==='restore')chatState.pixelPositions.set(task.id,172);
     cacheChatTask(structuredClone(task));
     select(task.id);
     const link=el('modules').children[1].querySelector('a');
     link.focus({preventScroll:true});
     const y=link.getBoundingClientRect().top;
     showTask(structuredClone(complete));
     if(mode==='scroll')viewport.scrollTop=121;
     await next();
     out.push({mode,pos:viewport.scrollTop,dy:link.getBoundingClientRect().top-y,focus:document.activeElement===link,gap:bottomGap()});
   }
   return out;
 },{task,complete});
 assert.ok(rows.every(row=>row.focus&&row.gap>100),JSON.stringify(rows));
 assert.ok(Math.abs(rows[0].dy)<2,JSON.stringify(rows));
 assert.equal(rows[1].pos,172);assert.equal(rows[2].pos,121);
 assert.deepEqual(forbidden,[]);
});
test('协作蓝图 · 跨轮追改取消旧提交光束，排队和沿用成果不触发新派工',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await wait('#bp-overview');
 const previous=structuredClone(task);
 mergeSnapshot(previous);
 const queued=structuredClone(previous);
 queued.roundStart=previous.runs.length;
 queued.status='running';queued.revision++;delete queued.finishedAt;
 queued.modules=queued.moduleSpecs.map(spec=>({...spec,status:'queued'}));
 const active=structuredClone(queued);
 active.revision++;active.activeMembers=['codex'];
 active.modules=active.moduleSpecs.map((spec,i)=>i?{...spec,reused:true,status:'ready',reusedAt:Date.now()-30}:{...spec,status:'running'});
 active.runs.push({agent:'codex',id:'amend-codex',roundStart:active.roundStart,role:'单模块追改',started:Date.now()-20,events:[],status:'running'});
 const result=await page.evaluate(async ({previous,queued,active})=>{
   const play=deskMotion.play,seen=[],old=[];
   deskMotion.play=(node,...args)=>{
     const a=play(node,...args);
     if(node?.matches('path[data-agent]')&&a){
       if(node.hasAttribute('data-branch'))old.push(a);
       else seen.push(node.dataset.agent);
     }
     return a;
   };
   try{
     deskBlueprint.update(previous);
     const pending=old.length;
     deskBlueprint.update(queued);
     const canceled=old.every(a=>a.playState==='idle'),atQueue=seen.slice();
     deskBlueprint.update(active);deskBlueprint.update(structuredClone(active));
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     return {pending,canceled,atQueue,seen,
       extra:document.querySelectorAll('#bp-map .bp-links path:not([data-agent])').length};
   }finally{deskMotion.play=play}
 },{previous,queued,active});
 assert.deepEqual(result,{pending:2,canceled:true,atQueue:[],seen:['codex'],extra:0});
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 桌面并排详情，分支只随新回执响应，文件变更、提交与权限彼此独立',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
 const work=task.runs[2];delete work.ended;delete work.usage;work.events=[];work.status='running';
 task.modules[2].status='running';task.activeMembers.push('workbuddy');
 const {forbidden,refresh,approvals}=await blueprintSession(fx,task);
 await wait('#modules [data-member=workbuddy]');
 const activity=await page.evaluate(()=>{
   const loops=document.getAnimations().filter(a=>a.playState==='running'&&a.effect.getTiming().iterations===Infinity);
   return {waves:loops.filter(a=>a.animationName==='desk-current'&&el('modules').contains(a.effect.target)).length,
     surplus:loops.filter(a=>['od-pulse','desk-air'].includes(a.animationName)&&
       (el('modules').contains(a.effect.target)||el('task-progress').contains(a.effect.target))).map(a=>a.animationName)};
 });
 assert.equal(activity.waves,9);
 assert.deepEqual(activity.surplus,[],'成员色带已运动时不重复刷新头像角标和隐藏状态行');
 await click('#blueprint-toggle');await wait('#bp-overview');
 const cards=page.locator('[data-person]'),waves=page.locator('[data-person][data-pulse="waiting"] .member-wave');
 assert.equal(await waves.count(),3);
 assert.ok(await waves.evaluateAll(list=>list.every(n=>n.querySelectorAll('svg').length===3&&getComputedStyle(n).opacity==='1')));
 const old=await page.locator('[data-person=antigravity] .member-wave').elementHandle();
 await click('[data-person=codex]');await wait('#bp-detail');
 const a=await page.locator('#bp-detail').boundingBox(),b=await page.locator('#bp-map').boundingBox();
 assert.ok(b&&a&&b.x+b.width<=a.x&&a.y<b.y+b.height&&b.y<a.y+a.height,JSON.stringify({a,b}));
 assert.equal(await cards.count(),3);
 assert.equal(await page.locator('.bp-links [data-selected=true]').count(),2);
 assert.equal(await page.getAttribute('[data-person=codex]','aria-pressed'),'true');
 await page.evaluate(()=>{
   window.bpAnimations=[];
   const play=deskMotion.play;
   deskMotion.play=(node,...args)=>{
    if(node?.matches('path[data-agent],.bp-file-line'))window.bpAnimations.push([node.dataset.agent||node.closest('[data-person]').dataset.person,node.hasAttribute('data-branch')?'submit':node.matches('path')?'event':'file']);
    return play(node,...args);
   };
 });
 const tool={type:'tool',tool:'file_change',ref:'file-123',at:Date.now()-500};
 work.events.push(tool);await refresh();
 await page.waitForSelector('[data-person=workbuddy][data-pulse=tool]');
 assert.deepEqual(await page.evaluate(()=>bpAnimations),[['workbuddy','event']]);
 work.events.push({...tool,at:Date.now()-100,type:'result'});await refresh();await refresh();
 assert.deepEqual(await page.evaluate(()=>bpAnimations),[['workbuddy','event'],['workbuddy','event'],['workbuddy','file']]);
 const other=await page.locator('[data-person=workbuddy]').elementHandle();
 await click('[data-person=workbuddy]');
 assert.match(await page.innerText('#bp-detail'),/WorkBuddy/);assert.doesNotMatch(await page.innerText('#bp-detail'),/退出码 1/);
 await page.locator('#bp-back').focus();
 work.ended=Date.now();work.status='done';task.modules[2].status='ready';task.modules[2].submittedAt=Date.now();
 task.activeMembers.pop();await refresh();await refresh();
 assert.equal(await page.evaluate(()=>document.activeElement.id),'bp-back');
 assert.deepEqual(await page.evaluate(()=>bpAnimations.filter(x=>x[1]==='submit')),[['workbuddy','submit']]);
 assert.match(await page.innerText('#bp-detail'),/已提交，待合并/);
 assert.equal(await page.locator('[data-person=workbuddy] .bp-tick:visible').count(),1);
 assert.ok(await other.evaluate(n=>n.isConnected)&&await old.evaluate(n=>n.isConnected));
 assert.equal(await waves.count(),2);
 approvals.push({taskId:task.id,agent:'antigravity',expiresAt:Date.now()+60000});
 await refresh();
 assert.match(await page.innerText('[data-person=antigravity]'),/等待授权/);
 assert.equal(await waves.count(),1);
 assert.equal(await page.locator('[data-person=antigravity] .member-wave').evaluate(w=>w.getAnimations({subtree:true}).filter(a=>a.animationName==='desk-current').length),0);
 await page.keyboard.press('Escape');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.person),'workbuddy');
 assert.equal(await page.locator('#bp-detail').count(),0);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 画布缩放和原位返回，窄窗只看详情也保留进度与焦点',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await wait('#bp-overview');
 assert.equal(await page.locator('#bp-zoom-in').count(),1);
 await click('#bp-zoom-in');
 const width=await page.locator('#bp-map').evaluate(n=>n.getBoundingClientRect().width);
 assert.ok(width>await page.locator('#bp-viewport').evaluate(n=>n.clientWidth));
 await click('[data-person=codex]');await click('#bp-back');
 assert.equal(await page.locator('#bp-map').evaluate(n=>n.getBoundingClientRect().width),width);
 await click('#bp-fit');
 assert.ok(await page.locator('#bp-viewport').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 await click('#bp-expand');assert.ok(await page.locator('#blueprint-panel').evaluate(n=>n.getBoundingClientRect().left<4));
 await page.keyboard.press('Escape');assert.ok(await page.locator('#bp-overview').isVisible());
 await page.setViewportSize({width:390,height:764});
 await click('#bp-nav-replay');await click('[data-mark=submit-workbuddy]');
 await page.locator('[data-person=workbuddy]').scrollIntoViewIfNeeded();
 const pos=await page.locator('#blueprint-panel').evaluate(n=>n.scrollTop);
 await click('[data-person=workbuddy]');await wait('#bp-detail');
 assert.ok(await page.locator('#bp-map').isHidden());assert.match(await page.innerText('#bp-detail'),/WorkBuddy/);
 await page.keyboard.press('Escape');
 assert.equal(await page.inputValue('#bp-range'),'40506');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.person),'workbuddy');
 assert.ok(Math.abs(pos-await page.locator('#blueprint-panel').evaluate(n=>n.scrollTop))<2);
 assert.equal(await page.locator('#blueprint-panel').evaluate(n=>n.scrollWidth-n.clientWidth),0);
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 调速和往返拖动，成员详情按同一时刻更新，绝不重复播放提交动效',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
 const {forbidden}=await blueprintSession(fx,task);
 await click('#blueprint-toggle');await click('#bp-nav-replay');await wait('#bp-range');
 assert.deepEqual(await page.locator('#bp-rate option').evaluateAll(ns=>ns.map(n=>n.value)),['0.5','1','2','4']);
 assert.equal(await page.inputValue('#bp-rate'),'1');
 await click('[data-mark=submit-workbuddy]');await click('[data-person=workbuddy]');await wait('#bp-detail');
 assert.match(await page.innerText('#bp-detail'),/已提交，待合并/);
 await page.locator('#bp-range').press('ArrowLeft');
 // The call ended 6 ms before submission, so the final usage is already known here.
 assert.equal(await page.inputValue('#bp-range'),'40505');
 assert.match(await page.innerText('#bp-detail'),/执行结束，未验收/);
 assert.match(await page.innerText('#bp-detail'),/30,098/);
 assert.doesNotMatch(await page.innerText('#bp-detail'),/待合并|已合并/);
 for(let i=0;i<6;i++)await page.locator('#bp-range').press('ArrowLeft');
 assert.equal(await page.inputValue('#bp-range'),'40499');
 assert.doesNotMatch(await page.innerText('#bp-detail'),/待合并|30,098|已合并/);
 await click('[data-mark=merge]');assert.match(await page.innerText('#bp-detail'),/已合并/);
 assert.equal(await page.locator('#bp-map path[data-agent]').evaluateAll(ns=>ns.flatMap(n=>n.getAnimations()).length),0);
 await page.locator('#bp-range').press('Home');
 await page.selectOption('#bp-rate','4');
 await click('#bp-play');
 await page.waitForFunction(()=>el('bp-range').valueAsNumber>1600);
 await page.selectOption('#bp-rate','0.5');
 const from=Number(await page.inputValue('#bp-range'));assert.ok(from>=1600);
 await page.waitForFunction(n=>el('bp-range').valueAsNumber>n+70,from);await click('#bp-play');
 const to=Number(await page.inputValue('#bp-range'));assert.ok(to>from&&to<from+1500);
 await click('#bp-back');assert.equal(await page.inputValue('#bp-range'),String(to));
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
}

export function registerVisibilityTests(fixture){
test('协作蓝图 · 短状态文字分相扫光，首段、受阻、降效和离屏即时停动',async t=>{
 const fx=await fixture(t,{width:390,height:764}),{page}=fx;
 const phase=async name=>page.evaluate(value=>{
   el('room-workspace').classList.add('reading');
   const r={id:'sweep',agent:'codex',started:Date.now()-5000,events:[],status:'running'};
   const task={status:'running',agents:['codex'],goal:'answer',id:'glint',runs:[r]};
   if(value==='tool')r.events.push({type:'tool',tool:'Read'});
   if(value==='reply')r.preview='第一段已经可读。';
   if(value==='paused')task.pausing=true;
   placeLiveReply(task);
   const word=el('live-phase'),wave=el('live-wave');
   const loops=word.getAnimations({subtree:true}).filter(a=>a.playState==='running'&&a.effect.getTiming().iterations===Infinity);
   const rect=wave.getBoundingClientRect();
   return {word:word.textContent,glint:loops.some(a=>a.animationName==='desk-glint'),dots:loops.some(a=>a.animationName==='desk-ellipsis'),
     x:rect.x,end:rect.right,text:el('live-reply-text').textContent};
 },name);
 const initial=await phase('waiting');
 assert.ok(initial.glint&&initial.dots,JSON.stringify(initial));
 const dots=await page.locator('#live-phase').evaluate(n=>n.getAnimations({subtree:true})
   .filter(a=>a.animationName==='desk-ellipsis')
   .map(a=>[a.effect.getTiming().delay,a.effect.getKeyframes().some(f=>Object.hasOwn(f,'boxShadow'))]));
 assert.deepEqual(dots,[[0,false],[150,false],[300,false]],'三个点只动透明度和位置，每个错开 150ms');
 const sweep=await page.locator('#live-phase .desk-glint').evaluate(layer=>{
    const a=layer.getAnimations({subtree:true}).find(a=>a.animationName==='desk-glint');
    return {keys:a.effect.getKeyframes().flatMap(f=>Object.keys(f)).filter(k=>!['easing','offset','computedOffset','composite','opacity','transform'].includes(k)),
      duration:a.effect.getTiming().duration,hidden:layer.getAttribute('aria-hidden'),text:layer.textContent};
 });
 assert.deepEqual(sweep,{keys:[],duration:2550,hidden:'true',text:''},'扫光只移动预绘图层，不能每帧重算裁剪或重复可复制文字');
 assert.equal(initial.word,'等待答复');assert.ok(initial.end<=390);
 const tool=await phase('tool');assert.ok(tool.glint);assert.ok(Math.abs(tool.x-initial.x)<1.2,JSON.stringify({initial,tool}));
 const swatch=await page.locator('#live-phase .desk-band').evaluate(n=>[getComputedStyle(n.parentElement.parentElement).color,getComputedStyle(n,'::before').color]);
 assert.notEqual(swatch[0],swatch[1],'工具扫光需要与标签本色可辨');
 const paused=await phase('paused');assert.ok(!paused.glint&&!paused.dots);
 const reply=await phase('reply');assert.ok(!reply.glint&&!reply.dots);assert.equal(reply.text,'第一段已经可读。');
 assert.equal(await page.locator('#live-reply-text .desk-glint').count(),0);
 await phase('waiting');
 await page.evaluate(()=>{el('live-sender').style.transform='translateY(-3000px)'});
 await page.waitForFunction(()=>el('live-sender').hasAttribute('data-motion-away'));
 const running=()=>page.evaluate(()=>el('live-sender').getAnimations({subtree:true}).filter(a=>a.playState==='running'&&a.effect.getTiming().iterations===Infinity).length);
 assert.equal(await running(),0);
 await page.evaluate(()=>{el('live-sender').style.transform=''});
 await page.waitForFunction(()=>!el('live-sender').hasAttribute('data-motion-away'));
 assert.ok(await running()>=4);
 await page.emulateMedia({reducedMotion:'reduce'});const reduced=await phase('waiting');
 assert.ok(!reduced.glint&&!reduced.dots&&await running()===0);
 assert.equal(fx.calls.length,0);
});
test('协作蓝图 · 遮住原对话时暂停三路动效，受阻图标与文字同现，标签移动不带走键盘焦点',async t=>{
 const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
 task.runs[0].events=[];task.runs[1].events=[];
 const {refresh,approvals,forbidden}=await blueprintSession(fx,task);
 await wait('#modules [data-member=codex]');await click('#blueprint-toggle');await wait('#bp-overview');
 const activeLoops=selector=>page.locator(selector).evaluate(n=>n.getAnimations({subtree:true}).filter(a=>a.playState==='running'&&a.effect.getTiming().iterations===Infinity).length);
 assert.equal(await activeLoops('#modules'),0);
 const phases=await page.locator('#bp-people .desk-glint').evaluateAll(ns=>ns.flatMap(n=>n.getAnimations({subtree:true}).filter(a=>a.animationName==='desk-glint').map(a=>a.effect.getTiming().delay)));
 assert.equal(phases.length,2);assert.notEqual(phases[0],phases[1]);
 assert.equal(await activeLoops('[data-person=workbuddy]'),0);
 approvals.push({taskId:task.id,agent:'antigravity',expiresAt:Date.now()+60000,action:'等待用户处理'});
 await refresh();
 assert.equal(await activeLoops('[data-person=antigravity]'),0);
 assert.equal(await page.locator('[data-person=antigravity] .bp-hold:visible').count(),1);
 assert.match(await page.innerText('[data-person=antigravity]'),/等待授权/);
 assert.ok(await activeLoops('[data-person=codex]')>0);
 approvals.length=0;await refresh();
 await page.locator('#bp-nav-replay').press('Enter');await wait('#bp-range');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'bp-nav-replay');
 assert.equal(await page.locator('#blueprint-panel .desk-glint').count(),0);
 assert.ok(await page.evaluate(()=>document.querySelector('.bp-glide')?.getAnimations().length>0));
 await click('#bp-realtime');await click('#blueprint-toggle');
 await wait('#module-activity');await page.locator('#modules').scrollIntoViewIfNeeded();
 await page.waitForFunction(()=>el('modules').getAnimations({subtree:true}).some(a=>a.animationName==='desk-current'&&a.playState==='running'));
 assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
});
}


export function registerBranchStyleTests(fixture){
 test('协作蓝图 · 回执点亮的连线与实际执行段用各自色带，静态复用与回放没有无依据的光束',async t=>{
   const fx=await fixture(t),{page,click,wait}=fx,task=historyExample();
   const {forbidden}=await blueprintSession(fx,task);
   await click('#blueprint-toggle');await wait('#bp-overview');
   const graphic=await page.evaluate(()=>{
     const lines=[...document.querySelectorAll('#bp-map .bp-links path[data-lit=true]')];
     return {count:lines.length,strokes:lines.map(p=>getComputedStyle(p).stroke),
       stops:[...document.querySelectorAll('.bp-links linearGradient')].map(g=>[...g.children].map(s=>getComputedStyle(s).stopColor)),
       stripes:document.querySelectorAll('#bp-people .bp-tint').length,
       marks:document.querySelectorAll('#bp-result[data-merged=true] .bp-finish-line').length};
   });
   assert.equal(graphic.count,6);
   assert.ok(graphic.strokes.every(s=>s.includes('url(')),JSON.stringify(graphic));
   assert.ok(graphic.stops.length>=3&&graphic.stops.every(items=>new Set(items).size>=2));
   assert.equal(graphic.stripes,3);assert.equal(graphic.marks,1);
   await click('#bp-nav-replay');await wait('.bp-track-interval');await wait('.bp-track-point');
   const colors=await page.locator('.bp-track-row[data-agent] .bp-track-interval').evaluateAll(list=>list.map(n=>getComputedStyle(n).backgroundImage));
   assert.equal(new Set(colors).size,3);assert.ok(colors.every(s=>s.includes('gradient')));
   await click('.bp-track-point[data-kind="submit"][data-lane="workbuddy"]');
   await wait('[data-person=workbuddy][data-cursor=true]');
   await click('[data-person=workbuddy]');
   const lane=await page.locator('.bp-track-row[data-track=antigravity] .bp-track-lane').boundingBox();
   await page.mouse.move(lane.x+lane.width*.59,lane.y+lane.height/2);
   await page.mouse.down();await page.mouse.move(lane.x+lane.width*.66,lane.y+lane.height/2,{steps:12});await page.mouse.up();
   assert.equal(await page.getAttribute('[data-person=antigravity]','aria-pressed'),'true');
   assert.match(await page.innerText('#bp-detail'),/Antigravity/);
   await click('.bp-track-point[data-kind="failure"]');
   assert.equal(await page.getAttribute('[data-person=codex]','aria-pressed'),'true');
   assert.match(await page.innerText('#bp-detail'),/退出码 1/);
   assert.equal(await page.locator('#bp-map path[data-agent]').evaluateAll(ps=>ps.flatMap(p=>p.getAnimations()).length),0);
   await click('#bp-back');await click('[data-mark="merge"]');
   assert.equal(await page.locator('#bp-result[data-cursor=true]').count(),1);
   assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
 });
}


export function registerTouchFinish(fixture){
 test('动效预绘 · 同一窗口只建三张小图，头像按成员和主题取色，复用和减效不泄漏',async t=>{
   const {page,calls}=await fixture(t);
   await page.waitForFunction(()=>document.documentElement.hasAttribute('data-motion-tiles'));
   const actual=await page.evaluate(async()=>{
     const root=document.documentElement;
     const urls=['masks','rings','beams'].map(name=>root.style.getPropertyValue('--desk-'+name).match(/blob:[^"')]+/)?.[0]);
     const sizes=await Promise.all(urls.map(async url=>{
       if(!url)return [];
       const pic=new Image();pic.src=url;await pic.decode();
       return [pic.naturalWidth,pic.naturalHeight];
     }));
     const people=[...document.querySelectorAll('#connections .agent-node')];
     for(const who of people)who.dataset.ring='running';
     const read=()=>people.map(who=>{
       const s=getComputedStyle(who.querySelector('b'),'::before');
       return [s.backgroundImage.includes(urls[1]),s.maskImage,s.backgroundPositionX,s.backgroundPositionY];
     });
     const light=read();
     root.dataset.deskScheme='dark';
     const dark=read();
     const first=people[0];first.dataset.ringPhase='permission';
     const alert=read()[0];
     const r={id:'tile-run',agent:'codex',started:Date.now()-5000,events:[],status:'running'};
     const task={status:'running',agents:['codex'],goal:'answer',id:'tile',runs:[r]};
     for(let i=0;i<3;i++)placeLiveReply(task);
     const masks=['#live-wave','#live-phase .desk-band'].map(sel=>{
       const style=getComputedStyle(document.querySelector(sel));
       return [style.maskImage.includes(urls[0]),style.maskPosition.split(' ').at(-1)];
     });
     const beam=getComputedStyle(document.querySelector('.compose-beam')).backgroundImage.includes(urls[2]);
     const released=new Set(),revoke=URL.revokeObjectURL.bind(URL);
     URL.revokeObjectURL=url=>{if(urls.includes(url))released.add(url);revoke(url)};
     window.tileStats=()=>released.size;
     return {sizes,light,dark,alert,masks,beam};
   });
   assert.deepEqual(actual.sizes,[[256,128],[288,192],[256,32]]);
   assert.equal(actual.light.length,3);
   for(const [row,y] of [[actual.light,'0%'],[actual.dark,'100%']]){
     assert.equal(new Set(row.map(r=>r[2])).size,3);
     assert.ok(row.every(r=>r[0]&&r[1]==='none'&&r[3]===y),JSON.stringify(row));
   }
   assert.equal(actual.alert[0],false,'授权不得保留运行渐变');
   assert.deepEqual(actual.masks,[[true,'0%'],[true,'100%']]);assert.ok(actual.beam);
   assert.equal(await page.evaluate(()=>window.tileStats()),0);
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.waitForFunction(()=>window.tileStats()===3&&!document.documentElement.hasAttribute('data-motion-tiles'));
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.waitForFunction(()=>document.documentElement.hasAttribute('data-motion-tiles'));
   assert.equal(calls.length,0);
 });
 test('动效预绘 · 无法导出时提示并保留原样式，减少动态时不发起预绘',async t=>{
   const {page,calls}=await fixture(t);
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.addInitScript(()=>{
     window.tileFailures=[];
     const warn=console.warn.bind(console);
     console.warn=(...args)=>{window.tileFailures.push(String(args[0]));warn(...args)};
     window.exportsAttempted=0;
     HTMLCanvasElement.prototype.toBlob=function(cb){window.exportsAttempted++;cb(null)};
   });
   await page.reload();
   await page.waitForFunction(()=>document.documentElement.dataset.deskVersion);
   assert.equal(await page.evaluate(()=>window.exportsAttempted),0);
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.waitForFunction(()=>window.tileFailures.some(s=>s.includes('动效预绘')));
   const result=await page.evaluate(()=>[document.documentElement.hasAttribute('data-motion-tiles'),
      getComputedStyle(el('live-wave')).maskImage.startsWith('linear-gradient('),window.exportsAttempted]);
   assert.deepEqual(result,[false,true,3]);assert.equal(calls.length,0);
 });
 test('动作细节 · 焦点按所选成员轻扫一次，发送时向按钮收束，减效和后台均停止',async t=>{
   const {page,click,calls}=await fixture(t);
   const start=await page.evaluate(()=>{
     const input=el('prompt'),beam=document.querySelector('.compose-beam');
     const box=input.closest('.compose-box'),skin=getComputedStyle(box);
     return {direct:document.activeElement===input,action:beam.dataset.action||'',
       lens:getComputedStyle(el('home-art')).contain,fill:skin.backgroundImage,shadow:skin.boxShadow,
       keyboard:parseFloat(skin.borderTopWidth)>=1&&!['transparent','rgba(0, 0, 0, 0)'].includes(skin.borderTopColor)};
   });
   assert.deepEqual(start,{direct:true,action:'',lens:'paint',fill:'none',shadow:'none',keyboard:true});
   // A context click, secondary contact, or reduced motion must not consume
   // the first eligible primary press on a programmatically focused input.
   for(const [button,isPrimary] of [[2,true],[1,true],[0,false]]){
     await page.dispatchEvent('#prompt','pointerdown',{button,isPrimary});
   }
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.waitForFunction(()=>document.documentElement.hasAttribute('data-motion-paused'));
   await page.dispatchEvent('#prompt','pointerdown',{button:0,isPrimary:true});
   assert.equal(await page.locator('.compose-beam').getAttribute('data-action'),null);
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-motion-paused'));
   await click('#prompt');
   const beamState=()=>page.locator('.compose-beam').evaluate(b=>[b.dataset.action,b.dataset.owner]);
   assert.deepEqual(await beamState(),['focus','codex']);
   await page.evaluate(()=>{window.firstBeam=document.querySelector('.compose-beam').getAnimations()[0]});
   await click('#prompt');
   assert.ok(await page.evaluate(()=>document.querySelector('.compose-beam').getAnimations().every(a=>a===window.firstBeam)));
   await page.selectOption('#participation','solo');
   await click('#roster [data-agent=antigravity]');
   const info=await page.evaluate(()=>{
     const prompt=el('prompt'),box=prompt.closest('.compose-box');
     prompt.blur();
     const before=box.getBoundingClientRect();
     prompt.focus();
     const beam=box.querySelector('.compose-beam');
     if(!beam)return {missing:true};
     const a=beam.getAnimations()[0];
     prompt.value='单次焦点';prompt.dispatchEvent(new InputEvent('input',{bubbles:true}));
     const same=beam.getAnimations()[0]===a;
     const stamp={who:beam.dataset.owner,mode:beam.dataset.action,once:a?.effect.getTiming().iterations,same,
       noHit:getComputedStyle(beam).pointerEvents,shift:box.getBoundingClientRect().x-before.x};
     deskMotion.sendFrom(before,['codex','workbuddy']);
     stamp.after=beam.dataset.action;stamp.team=beam.dataset.owner;
     const send=beam.getAnimations()[0];
     stamp.send=!!send&&send!==a&&send.effect.getKeyframes().at(-1).opacity==='0';
     return stamp;
   });
   assert.deepEqual(info,{who:'antigravity',mode:'focus',once:1,same:true,noHit:'none',shift:0,after:'send',team:'team',send:true});
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.waitForFunction(()=>document.documentElement.hasAttribute('data-motion-paused'));
   await page.evaluate(()=>{el('prompt').blur();el('prompt').focus()});
   assert.equal(await page.locator('.compose-beam').evaluate(n=>n.getAnimations().length),0);
   assert.equal(calls.length,0);
 });
 test('动作细节 · 光带跟随入射方向且卡片按下不换位，重复刷新与键盘不重播',async t=>{
   const fx=await fixture(t),{page,click,wait}=fx,task=projectSnapshot();
   const {refresh,forbidden}=await blueprintSession(fx,task);
   await click('#blueprint-toggle');await wait('#bp-people');
   const button=page.locator('#bp-people [data-person=antigravity]');
   const initial=await button.boundingBox();
   const p=await button.evaluate(e=>{
     const r=e.getBoundingClientRect(),n=e.querySelector('.bp-tint');
     const enter=x=>e.dispatchEvent(new PointerEvent('pointerenter',{clientX:x,pointerType:'mouse'}));
     enter(r.left+3);
     const left=n.getAnimations().find(a=>a.effect.getKeyframes().some(k=>k.transform))?.effect.getKeyframes();
     enter(r.right-3);
     const right=n.getAnimations().find(a=>a.effect.getKeyframes().some(k=>k.transform))?.effect.getKeyframes();
     return [left?.[0].transform,right?.[0].transform];
   });
   assert.match(p[0]||'',/-[0-9.]+px/);assert.ok(p[1]&&!p[1].includes('-'));
   await button.hover();await page.mouse.down();
   await refresh();
   assert.deepEqual(await button.boundingBox(),initial);await page.mouse.up();await wait('#bp-detail');
   assert.equal(await page.getAttribute('#bp-detail','data-agent'),'antigravity');
   await click('#bp-back');await page.emulateMedia({reducedMotion:'reduce'});
   await page.mouse.move(20,50);await button.hover();
   assert.equal(await button.locator('.bp-tint').evaluate(n=>n.getAnimations().length),0);
   assert.deepEqual(forbidden,[]);assert.equal(fx.calls.length,0);
 });
}

