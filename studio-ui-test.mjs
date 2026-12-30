import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {serve} from './server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.AGENT_DESK_PLAYWRIGHT||'playwright');
const agents=['codex','antigravity','workbuddy'];
let browser;
before(async()=>{browser=await chromium.launch({channel:'msedge',headless:true})});
after(async()=>{await browser?.close()});
async function fixture(t,{width=1440,height=900,run,online=true}={}){
 const local=mkdtempDisposableSync(join(tmpdir(),'studio-ui-')),state=local.path;
 const calls=[],errors=[],requests=[];
 const web=await serve({state,port:0,status:()=>Object.fromEntries(agents.map(a=>[a,online])),
  usageRoots:Object.fromEntries(['codex','agy','workbuddy'].map(a=>[a,join(state,a)])),
  execute:async(agent,prompt,signal,cwd,items,writable,options)=>{
   const call={agent,prompt,items,cwd,writable,options};calls.push(call);
   if(run)return run(call,signal,calls);
   return {text:'已核对测试输入，证据充足。\nAGENT_DONE',model:agent==='workbuddy'?'hy4':'demo',finished:true};
  }});
 const page=await browser.newPage({viewport:{width,height},locale:'zh-CN'});
 page.setDefaultTimeout(5500);page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>requests.push({path:r.url().slice(web.url.length),method:r.method()}));
 t.after(async()=>{try{await page.close()}finally{try{await web.close()}finally{local.remove()}}assert.deepEqual(errors,[])});
 const direct=async(route,data)=>{
  const r=await fetch(web.url+'api/'+route,{method:data?'POST':'GET',body:data&&JSON.stringify(data),signal:AbortSignal.timeout(6000),headers:{'x-agent-desk':'local','Content-Type':'application/json'}});
  const result=await r.json();if(!r.ok)throw Error(result.error);return result;
 };
 await direct('settings',{enabled:true,maxAuto:3,models:{workbuddy:'hy4std'}});
 await page.goto(web.url);
 await page.waitForSelector('#hub-flows',{state:'attached'});await page.waitForFunction(()=>document.documentElement.dataset.deskVersion);
 const shots=process.env.AGENT_DESK_STUDIO_SHOTS;
 const shot=async label=>{
   if(!shots)return;
   mkdirSync(shots,{recursive:true});
   await page.screenshot({path:join(shots,label+'.png'),animations:'disabled',mask:[page.locator('#delivery-path:visible'),page.locator('#workspace-label:visible')]});
 };
 const click=sel=>page.locator(sel).click();
 const wait=sel=>page.locator(sel).first().waitFor();
 const size=async()=>assert.deepEqual(await page.evaluate(()=>{
   const ids=['app-studio','hub-body','hub-main'];
   return [document.documentElement,...ids.map(i=>document.getElementById(i))].filter(n=>n&&n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.id||n.nodeName)
 }),[]);
 return {page,calls,errors,requests,click,wait,shot,direct,size,state};
}
test('真实界面复用审核流程，确认阶段、带附件交接、人工验收与撤回，来源可回溯',{timeout:50000},async t=>{
 const {page,calls,click,wait,shot,direct,size}=await fixture(t);
 await shot('welcome');
 await page.fill('#prompt','先核对可用性，再交叉验证');
 await page.locator('#attachment-picker').setInputFiles({name:'brief.txt',mimeType:'text/plain',buffer:Buffer.from('预约规则')});
 await click('#hub-flows');await wait('[data-use="builtin-check"]');await size();await shot('flows');
 await click('[data-use="builtin-check"]');
 assert.equal(await page.inputValue('#flow-goal'),'先核对可用性，再交叉验证');
 assert.equal(calls.length,0);await click('#flow-start');
 await wait('#flow-next');assert.equal(calls.length,1);
 assert.equal(calls[0].items.length,1);assert.equal(calls[0].writable,false);
 await shot('stage');await click('#flow-next');await wait('#flow-advance');
 assert.match(await page.textContent('#hub-body'),/brief.txt/);
 assert.equal(calls.length,1);
 await page.fill('#flow-decision','保留键盘交互，再核对一次');
 await click('#flow-advance');await wait('#flow-review');
 assert.equal(calls.length,2);assert.equal(calls[1].items[0].name,'brief.txt');assert.match(calls[1].prompt,/保留键盘交互/);
 await click('#flow-review');assert.equal(await page.isDisabled('#flow-accept'),true);
 for(const box of await page.locator('#flow-criteria input').all())await box.check();
 await click('#flow-accept');await wait('#flow-revoke');await shot('accepted');
 await click('#flow-revoke');await wait('#flow-review');assert.equal(calls.length,2);
 await click('#flow-previous');await wait('#flow-child');await click('#flow-child');await wait('#flow-review');
 await click('#hub-tasks');await wait('#hub-list [data-open-task]');await shot('missions');
 await page.fill('#hub-search','不存在');await wait('#hub-body .hub-empty');
 await page.fill('#hub-search','交叉');assert.equal(await page.locator('#hub-list [data-open-task]').count(),2);
 await click('#hub-close');assert.equal((await direct('state')).tasks.length,2);
});
test('自定义流程能编辑角色、排序、复制、删除及撤销；未授权不派发，取消不清草稿',async t=>{
 const {page,click,wait,shot,direct,calls}=await fixture(t);
 await page.fill('#prompt','私人草稿');
 await click('#hub-flows');await click('#flow-new');
 await page.fill('#edit-flow-name','用例设计');await page.fill('#edit-flow-criteria','覆盖输入\n异常流程');
 await page.fill('#edit-flow-rules','每位成员只读并报告风险。');
 await page.locator('.edit-stage-title').first().fill('拆解');
 await page.locator('.edit-stage-brief').first().fill('列出问题');
 await click('#stage-add');
 await page.locator('.edit-stage-title').last().fill('找反例');
 await page.locator('.edit-stage-brief').last().fill('必须给反例');
 await page.locator('.edit-stage-agent').last().selectOption('workbuddy');
 await page.locator('[data-move="up"]').last().click();assert.equal(await page.locator('.edit-stage-title').first().inputValue(),'找反例');
 await shot('editor');await click('#flow-save');
 await wait('[data-edit-flow]');
 const row=(await direct('flows')).find(r=>r.name==='用例设计');
 assert.equal(row.stages[0].agent,'workbuddy');
 await click('[data-edit-flow="'+row.id+'"]');await page.fill('#edit-flow-name','边界条件');await click('#flow-save');
 await click('[data-copy-flow="'+row.id+'"]');await click('#flow-save');
 await wait('[data-remove-flow="'+row.id+'"]');await click('[data-remove-flow="'+row.id+'"]');await click('#flow-undo');await wait('[data-edit-flow="'+row.id+'"]');
 assert.equal((await direct('flows')).filter(x=>!x.builtin&&!x.deletedAt).length,2);
 await click('[data-use="'+row.id+'"]');await click('#hub-close');assert.equal(await page.inputValue('#prompt'),'私人草稿');
 assert.equal(calls.length,0);
});
test('权限常驻发送按钮左侧且无框，回执区能区分候选和实际，允许单独切换旧会话模型',async t=>{
 const {page,click,wait,shot,direct,calls}=await fixture(t);
 const compact=await page.evaluate(()=>{const p=document.getElementById('access-button'),s=document.getElementById('send'),a=p.getBoundingClientRect(),b=s.getBoundingClientRect(),css=getComputedStyle(p);
   return p.nextElementSibling===s&&css.borderTopWidth==='0px'&&css.boxShadow==='none'&&Math.abs(a.y+a.height/2-b.y-b.height/2)<2&&b.x-a.right<12});
 assert.ok(compact);await click('#access-button');await wait('#access-dialog');await shot('permissions');await page.keyboard.press('Escape');
 const job=await direct('tasks',{prompt:'一加一等于多少',agents:['workbuddy'],goal:'answer',participation:'solo'});
 await page.reload();await click('[data-task="'+job.id+'"]');await wait('#thread-model');
 await click('#thread-model');await wait('[data-receipt-model="hy4std"]');
 assert.match(await page.textContent('#hub-body'),/hy4\b/);await shot('model-history');
 await page.fill('#thread-model-input','hy4.1-flash');await click('#thread-model-save');
 await page.locator('#app-studio').waitFor({state:'hidden'});
 assert.equal((await direct('task/'+job.id)).config.models.workbuddy,'hy4.1-flash');
 assert.equal(calls.length,1);
});
test('手机宽度、暗色、键盘和离线异常状态不会产生水平溢出或隐式扣费',async t=>{
 const {page,click,wait,size,calls,shot}=await fixture(t,{width:380,height:720,online:false});
 await page.selectOption('#desk-theme','starlight');
 await click('#toggle-sidebar');await click('#hub-flows');
 await wait('[data-use="builtin-web"]');await size();await shot('mobile');
 await click('[data-use="builtin-web"]');await size();
 await page.fill('#flow-goal','从零做网页');await click('#flow-start');
 await wait('#hub-error:not([hidden])');await size();assert.equal(calls.length,0);
 await page.keyboard.press('Escape');assert.equal(await page.locator('#app-studio').isVisible(),false);
});

test('用户主动验证单个候选，取消不会调用，确认只发一次，回执显示实际别名和用量',async t=>{
 const {page,click,wait,calls,shot}=await fixture(t,{run:async()=>({text:'DESK427',model:'hy4.1-flash-free',usage:{input:20,output:5,total:25},finished:true})});
 await page.fill('#prompt','待修改的文档');await click('#hub-models');await wait('#thread-model-input');
 await page.fill('#thread-model-input','hy4.1-flash');await click('#model-test');
 assert.match(await page.textContent('#check-prompt'),/积分/);await click('#check-cancel');
 assert.equal(calls.length,0);await click('#model-test');await click('#check-go');
 await wait('#flow-strip [data-show-receipts]');
 await page.waitForFunction(()=>document.querySelector('#flow-strip').textContent.includes('hy4.1-flash-free'));
 assert.equal(calls.length,1);assert.equal(calls[0].prompt.includes('待修改的文档'),false);
 await shot('model-check');await click('[data-show-receipts]');await wait('[data-receipt-model="hy4.1-flash"]');
 await click('#hub-close');await click('#new');assert.equal(await page.inputValue('#prompt'),'待修改的文档');
});

test('看板显示待交接与已验收，支持列表和关键词、键盘打开与小屏重排',async t=>{
 const {page,direct,click,wait,shot,size,calls}=await fixture(t);
 const a=await direct('flow-run',{id:'builtin-check',revision:1,confirm:true,prompt:'校园预约规则核对'});
 const b=await direct('tasks',{prompt:'梳理材料',agents:['workbuddy'],goal:'answer',participation:'solo'});
 await page.reload();await wait('#hub-tasks');await page.waitForFunction(()=>document.querySelector('#hub-pending')?.textContent==='1');
 await click('#hub-tasks');await wait('#hub-board-view');
 await click('#hub-board-view');await wait('[data-lane="todo"] [data-open-task]');
 assert.equal(await page.getAttribute('#hub-board-view','aria-pressed'),'true');
 const pending=page.locator('[data-lane="todo"] [data-open-task]');
 assert.equal(await pending.count(),1);assert.match(await pending.textContent(),/待交接/);
 assert.doesNotMatch(await pending.textContent(),/验收依据|当前阶段|用户目标：/);
 assert.equal(await pending.getAttribute('data-open-task'),a.id);
 assert.equal(await page.locator('[data-lane="done"] [data-open-task]').getAttribute('data-open-task'),b.id);
 await size();await shot('board');
 await click('#hub-list-view');await wait('.hub-task-row');
 await page.fill('#hub-search','校园 交叉');assert.equal(await page.locator('#hub-list [data-open-task]').count(),1);
 await page.locator('#hub-list [data-open-task]').first().focus();
 await page.keyboard.press('Enter');await wait('#flow-next');
 await click('#flow-next');await wait('#flow-advance');
 await page.locator('#flow-materials summary').click();
 assert.match(await page.textContent('#flow-materials'),/已核对测试输入/);
 await page.locator('#flow-include-reports').uncheck();
 await click('#flow-advance');await wait('#flow-review');
 assert.equal(calls.length,3);assert.doesNotMatch(calls.at(-1).prompt,/已核对测试输入/);
 await click('#hub-tasks');await click('#hub-board-view');await page.setViewportSize({width:380,height:740});await size();await shot('board-mobile');
 await wait('[data-lane="todo"] [data-open-task]');assert.match(await page.locator('[data-lane="todo"]').textContent(),/待验收/);
});
test('已并行交付的输入框先询问范围，取消保留草稿，确认仅一人并可下载全套文件',{timeout:50000},async t=>{
 const {page,click,wait,shot,size,calls,requests}=await fixture(t,{run:async({agent,cwd,options})=>{
   if(options.focused)return 'AGENT_PATCH app.js\nwindow.App=1;\nAGENT_WITH\nwindow.App=2;\nAGENT_END_PATCH\n更新完成。\nAGENT_DONE';
   if(agent==='codex'){writeFileSync(join(cwd,'engine.js'),'window.Sample=1;');return '完成\nAGENT_DONE'}
   const files=agent==='workbuddy'?{'storage.js':'window.Store=true;','README.md':'说明'}:{'index.html':'<title>样例</title><script src="app.js"></script>','style.css':'h1{color:red}','app.js':'window.App=1;'};
   return Object.entries(files).map(([k,v])=>'AGENT_FILE '+k+'\n'+v+'\nAGENT_END_FILE').join('\n')+'\n已交付。\nAGENT_DONE';
 }});
 await click('#hub-flows');await click('[data-use="builtin-web"]');await page.fill('#flow-goal','从零写离线校园预约网页');await click('#flow-start');await wait('#module-fix');
 assert.equal(calls.length,3);await page.fill('#prompt','只修冲突提示');await click('#send');await wait('#fix-start');await size();
 assert.equal(await page.inputValue('#fix-goal'),'只修冲突提示');assert.equal(calls.length,3);
 await click('#hub-close');assert.equal(await page.inputValue('#prompt'),'只修冲突提示');
 await click('#module-fix');await wait('#fix-owner');await page.selectOption('#fix-owner','antigravity');
 for(const box of await page.locator('#fix-files input').all())await box.uncheck();
 assert.equal(await page.isDisabled('#fix-start'),true);
 await page.locator('#fix-files label').filter({hasText:'app.js'}).locator('input').check();
 await shot('fix');await click('#fix-start');
 await wait('#flow-next');await page.waitForFunction(()=>document.querySelector('#flow-strip')?.textContent.includes('追改'));
 assert.equal(calls.length,4);assert.equal(calls.at(-1).agent,'antigravity');
 assert.equal(requests.filter(r=>r.path==='api/module-fix').length,1);
 assert.equal(requests.filter(r=>r.path==='api/follow-up').length,0);
 await click('#hub-files');await wait('#hub-list .hub-file');await size();
 assert.match(await page.textContent('#hub-list'),/模块交付-6个文件/);await shot('delivery');
 const delivered=page.locator('.hub-file').filter({hasText:'模块交付-6个文件'});
 assert.equal(await delivered.count(),1);await delivered.locator('[data-inspect]').click();await wait('#delivery-index');
 await click('[data-delivery-file="index.html"]');await wait('#delivery-code');
 assert.match(await page.textContent('#delivery-code'),/<script src="app.js"><\/script>/);
 assert.equal(await page.locator('#delivery-code script').count(),0);
 await click('[data-delivery-file="app.js"]');await page.waitForFunction(()=>document.querySelector('#delivery-code')?.textContent.includes('window.App=2;'));
 await size();await shot('file-preview');assert.equal(calls.length,4);
 const downloading=page.waitForEvent('download');await click('#download-part');
 assert.equal((await downloading).suggestedFilename(),'app.js');
 await page.setViewportSize({width:380,height:740});await size();await shot('preview-mobile');
});

test('提交已送达但响应丢失，刷新同窗口后重发只核对原请求，临时存储不含正文',async t=>{
 const {page,click,wait,calls}=await fixture(t);
 const keys=[],prompt='检查线索 DEDUP-78291';
 await page.route('**/api/flow-run',async route=>{
   keys.push(route.request().headers()['x-desk-request']);
   if(keys.length===1){
     const received=await route.fetch();assert.equal(received.status(),202);
     await route.abort('failed');
   }else await route.continue();
 });
 const submit=async()=>{
   await click('#hub-flows');await click('[data-use="builtin-check"]');await page.fill('#flow-goal',prompt);await click('#flow-start');
 };
 await submit();await wait('#hub-error');
 assert.match(await page.textContent('#hub-error'),/回执/);
 assert.ok(!await page.evaluate(()=>JSON.stringify(sessionStorage).includes('DEDUP-78291')));
 await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.deskVersion);
 await submit();await wait('#flow-next');
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.equal(calls.length,1);
 assert.ok(!await page.evaluate(key=>JSON.stringify(sessionStorage).includes(key),keys[0]));
});

test('主工作区是常驻导航和页内路由，页面切换不弹窗、不丢草稿，可从侧栏直接回到对话',async t=>{
 const {page,click,wait,shot,size,calls,direct}=await fixture(t);
 const entry=await direct('tasks',{prompt:'离线活动报名，检查可访问性',agents:['codex'],participation:'solo',goal:'answer'});
 await page.reload();await wait('[data-task="'+entry.id+'"]');
 await page.fill('#prompt','未发送的项目说明');
 const dimensions=await page.evaluate(()=>Object.fromEntries(['.sidebar','.desk-brand','main','.desk-nav','.compose-box','.inspector'].map(s=>{
   const el=document.querySelector(s);const {width,height,top,left}=el.getBoundingClientRect();
   return [s,{width,height,top,left}];
 })));
 assert.ok(dimensions['.sidebar'].top<=1&&dimensions['.sidebar'].height>=899,JSON.stringify(dimensions));
 assert.ok(dimensions['.desk-brand'].left<dimensions.main.left);
 assert.equal(dimensions['.inspector'].width,0);
 assert.ok(dimensions['.compose-box'].width>=830);
 await wait('#home-art');await wait('#quick-review');await size();
 const wave=await page.locator('#home-art').evaluate(svg=>({
   mask:getComputedStyle(svg).maskImage,
   paths:svg.querySelectorAll('path').length,
   lines:[...svg.querySelectorAll('path')].reduce((sum,p)=>sum+(p.getAttribute('d').match(/M/g)||[]).length,0),
   inks:new Set([...svg.querySelectorAll('path')].map(p=>p.getAttribute('stroke'))).size
 }));
 assert.equal(wave.lines,54);assert.equal(wave.inks,2);
 assert.ok(wave.paths<=10,'首页曲线应按色带合并，保留全部线条');assert.equal(wave.mask,'none');
 for(const key of ['tasks','flows','files','models']){
   await click('#hub-'+key);await wait('#app-studio:not([hidden])');
   assert.equal(await page.locator('#app-studio').evaluate(e=>e.tagName),'SECTION');
   assert.equal(await page.locator('dialog[open],:modal').count(),0);
   assert.equal(await page.locator('#hub-'+key).getAttribute('aria-current'),'page');
   assert.ok(await page.isVisible('.sidebar'));assert.equal(await page.isVisible('#prompt'),false);
   assert.ok(await page.locator('#app-studio').evaluate(e=>e.clientWidth>=document.querySelector('main').clientWidth-2));
   await size();await shot('workspace-'+key);
 }
 await click('[data-page="usage"]');await wait('#usage-workspace');await size();
 assert.equal(await page.isVisible('#app-studio'),false);assert.equal(await page.isVisible('#new'),true);
 await click('[data-page="room"]');await wait('#prompt');assert.equal(await page.inputValue('#prompt'),'未发送的项目说明');
 await click('#quick-review');await wait('#flow-goal');assert.equal(await page.inputValue('#flow-goal'),'未发送的项目说明');
 await click('[data-task="'+entry.id+'"]');await wait('#transcript .answer');
 assert.equal(await page.isVisible('#app-studio'),false);
 await click('#new');assert.equal(await page.inputValue('#prompt'),'未发送的项目说明');
 assert.equal(calls.length,1);
});
test('从工作流编辑页换栏目会保护未保存更改，窄屏页内导航可达，Esc 逐层返回',async t=>{
 const {page,click,wait,size,calls}=await fixture(t);
 await click('#hub-flows');await click('#flow-new');await page.locator('#hub-body input').first().fill('不应丢弃的流程');
 page.once('dialog',d=>d.dismiss());await click('#new');
 assert.equal(await page.locator('#hub-body input').first().inputValue(),'不应丢弃的流程');
 page.once('dialog',d=>d.accept());await click('#hub-files');await wait('#hub-files[aria-current=page]');
 await page.setViewportSize({width:375,height:715});
 await click('#toggle-sidebar');await click('#hub-tasks');await wait('#hub-board-view');await size();
 assert.equal(await page.isVisible('.sidebar'),false);await page.keyboard.press('Escape');await wait('#prompt');
 assert.equal(calls.length,0);
});

test('模型中心等候官方检测结束，自动补全候选，不改手填型号，刷新不调用助手',async t=>{
 const {page,click,wait,calls,requests,shot}=await fixture(t);
 let ready=false;
 await page.route('**/api/state',async route=>{
   const res=await route.fetch(),data=await res.json();
   data.catalog.workbuddy=ready?['hy4std','hy4.1-flash','qwen4-max','glm-5.3-flash']:['hy4std'];
   data.connections.workbuddy={status:ready?'已安装 · 待实测':'检测中',windows:[],manualModels:true,filtered:false};
   await route.fulfill({json:data});
 });
 await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.deskVersion);
 await click('#hub-models');await wait('#thread-model-input');
 assert.match(await page.textContent('#hub-body'),/检测中/);
 await page.fill('#thread-model-input','待核对原设置');await page.fill('#hub-search','qwen');
 ready=true;
 await wait('[data-receipt-model="qwen4-max"]');
 assert.equal(await page.inputValue('#thread-model-input'),'待核对原设置');
 assert.equal(await page.inputValue('#hub-search'),'qwen');
 await click('#models-detect');await page.waitForFunction(()=>!document.querySelector('#models-detect').disabled);
 assert.equal(requests.filter(r=>r.path==='api/detect').length,1);assert.equal(calls.length,0);
 await page.fill('#hub-search','');await click('[data-receipt-model="qwen4-max"]');
 assert.equal(await page.inputValue('#thread-model-input'),'qwen4-max');await shot('models-loaded');
});
test('协作详情与折叠浮窗不丢失当前页，宽窄屏都能打开和收起实时状态',async t=>{
 const {page,wait,click,size}=await fixture(t);
 await click('#hub-tasks');await wait('#hub-board-view');
 for(const width of [1440,1000,670,375]){
   await page.setViewportSize({width,height:760});
   await click('#toggle-inspector');await wait('.inspector');await size();
   assert.equal(await page.getAttribute('#toggle-inspector','aria-expanded'),'true');
   await click('#panel-close');assert.equal(await page.isVisible('.inspector'),false);
   assert.equal(await page.getAttribute('#toggle-inspector','aria-expanded'),'false');
 }
 await page.evaluate(()=>window.setAgentDeskMonitor(true));
 await wait('.compact #connections [data-agent=codex]');assert.equal(await page.isVisible('#app-studio'),false);
 await page.evaluate(()=>window.setAgentDeskMonitor(false));await wait('#hub-board-view');
 assert.equal(await page.locator('#connection-slot #agent-map').count(),1);
});

test('简洁首页和单人对话不重复堆叠工具，动作可达且正文先于运行档案',async t=>{
 const {page,click,wait,size,shot}=await fixture(t);
 const buttons=await page.locator('.quick-modes button').evaluateAll(ns=>ns.map(n=>[getComputedStyle(n).borderTopWidth,n.getBoundingClientRect().height]));
 assert.ok(buttons.every(([b,h])=>b==='0px'&&h<43));
 assert.ok(await page.locator('.compose-box').evaluate(e=>e.clientWidth<880));
 assert.equal(await page.getAttribute('#send','aria-label'),'发送任务');
 await page.fill('#prompt','用两句话概括这个活动的验收范围。');await click('#send');await wait('#transcript .answer');
 await wait('#chat-meta');await size();
 assert.equal(await page.locator('#transcript .user').evaluate(x=>getComputedStyle(x).boxShadow),'none');
 assert.ok(await page.evaluate(()=>document.querySelector('#run-log').getBoundingClientRect().top>=document.querySelector('#transcript .answer').getBoundingClientRect().bottom-1));
 assert.equal(await page.isVisible('#run-log'),true);await click('#run-log > summary');await wait('#execution .run');
 await click('#run-log > summary');await wait('[data-branch-index]');
 assert.ok(await page.isVisible('#thread-model'));await shot('solo-simple');
 for(const width of [1440,960,720,390,320]){
   await page.setViewportSize({width,height:740});await size();
   assert.ok(await page.evaluate(()=>['send','prompt','access-button'].every(id=>{
     const r=document.getElementById(id).getBoundingClientRect();return r.x>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&r.width>0;
   })),String(width));
 }
});
test('并行执行区逐人展示公开进度，工具失败不误报中止，结束后只读回看不泄漏未来事件',async t=>{
 const {page,click,wait,calls,direct,shot,size}=await fixture(t);
 const task=await direct('tasks',{prompt:'开发预约网页',agents:['codex'],participation:'solo',goal:'answer'});
 const start=Date.now()-10000,agents=['codex','antigravity','workbuddy'];
 const running=JSON.parse(JSON.stringify(task));
 const events=[
    [{at:start+500,type:'tool',tool:'Read'},{at:start+6000,type:'result',tool:'file_change'}],
    [{at:start+1000,type:'progress',moduleChars:12905,detail:'内部内容不能出现在概览中'}],
    [{at:start+3500,type:'toolError',tool:'Glob'}]];
 const modules=agents.map((agent,i)=>({agent,status:'running',started:start+i*100,title:['业务规则','预约界面','本地存储'][i],files:[['engine.js'],['app.js','index.html'],['storage.js']][i]}));
 const runs=agents.map((agent,i)=>({agent,id:'example-'+i,status:'running',role:'并行开发',started:start+i*100,delivery:i?'submission':'workspace',events:events[i]}));
 Object.assign(running,{agents,parallel:true,phase:'并行开发',goal:'project',status:'running',activeMembers:agents,modules,runs,messages:[]});
 let row=running;
 await page.route('**/api/task/'+task.id,route=>route.fulfill({json:row}));
 const show=async()=>{await page.reload();await click('#history [data-task="'+task.id+'"]');await wait('#modules [data-member]')};
 await show();
 const work=page.locator('#modules');
 assert.equal(await work.locator('[data-member]').count(),3);
 assert.match(await work.textContent(),/Codex.*文件变更.*engine\.js.*Antigravity.*12,905.*app\.js.*WorkBuddy.*Glob.*仍在运行/s);
 assert.doesNotMatch(await work.textContent(),/内部内容/);await size();await shot('three-live');
 assert.match(await page.textContent('#module-overview'),/3 位.*执行/);
 await click('[data-inspect-run="workbuddy"]');await wait('#run-example-2[open]');
 const finished=JSON.parse(JSON.stringify(running));
 finished.status='done';finished.revision++;finished.activeMembers=[];
 finished.modules.forEach((m,i)=>Object.assign(m,{status:'done',ended:start+9000+i*100}));
 finished.runs.forEach((r,i)=>Object.assign(r,{status:'done',ended:start+9000+i*100,usage:{total:200}}));
 row=finished;await show();await click('#replay-button');await wait('#replay-offset');
 await page.locator('#replay-offset').evaluate(e=>{e.value=2000;e.dispatchEvent(new Event('input',{bubbles:true}))});
 assert.match(await work.textContent(),/读取文件/);assert.doesNotMatch(await work.textContent(),/文件变更|Glob|200 Token|已交付|已合并/);
 assert.match(await page.textContent('#module-overview'),/回看/);
 await page.locator('#replay-offset').evaluate(e=>{e.value=7000;e.dispatchEvent(new Event('input',{bubbles:true}))});
 assert.match(await work.textContent(),/文件变更/);
 await click('#replay-button');assert.match(await work.textContent(),/已合并/);
 assert.equal(calls.length,1);
});

test('用量页订阅卡按本机今天显示，筛选只影响分析；多窗口、无额度、成本及重复归属不混账',async t=>{
 const {page,click,wait,calls,size}=await fixture(t);
 const date=new Date(),today=date.toLocaleDateString('sv-SE');
 date.setDate(date.getDate()-1);
 const yesterday=date.toLocaleDateString('sv-SE');
 const model='study';
 const snapshot={rows:[
  [today,'codex',model,'项目甲','s1',200,500,100,200,10,.01,0,2],
  [today,'agy',model,'项目甲','s2',100,100,0,100,0,.02,0,1],
  [today,'workbuddy',model,'项目乙','s3',300,300,0,100,40,0,700,3,0,null,2.1],
  [yesterday,'codex',model,'项目甲','s4',2000,2000,0,3000,500,.11,0,5]
 ]};
 const connections={codex:{at:Date.now(),status:'可用',windows:[{group:'Codex',remaining:63,window:'周',reset:new Date(Date.now()+3600000).toISOString()},{group:'Codex',window:'5h',remaining:0,reset:null}]},
 antigravity:{status:'可用',at:Date.now(),windows:[{group:'Gemini Models',window:'5h limit',remaining:83}]},
 workbuddy:{status:'已安装 · 待实测',windows:[],reason:'客户端未返回积分余额'}};
 const data={snapshot,scannedAt:new Date().toISOString(),connections,ledger:{'codex:s1':{task:'t1',status:'done',role:'并行开发'},'agy:s2':{task:'t1',role:'并行开发',status:'failed'},'workbuddy:s3':null},tasks:[{id:'t1',prompt:'预约流程'}]};
 await page.route('**/api/usage/data',r=>r.fulfill({json:data}));
 await click('[data-page=usage]');await wait('#usage-workspace[data-meter-ready=true] .usage-hero #quota-grid [data-meter="codex"] strong');
 assert.equal(await page.locator('#quota-grid').getAttribute('aria-busy'),'false');
 const grid=page.locator('#quota-grid');
 assert.equal(await grid.locator('button').count(),3);
 const a=await grid.locator('[data-meter=codex]').innerText();
 assert.match(a,/今日.*1,000 Token/s);assert.doesNotMatch(a,/8,000/);assert.match(a,/63%/);assert.match(a,/0%/);assert.match(a,/重置时间未知/);
 const b=await grid.locator('[data-meter=workbuddy]').innerText();
 assert.match(b,/2\.10 积分/);assert.match(b,/未返回/);assert.doesNotMatch(b,/0%|\$/);
 await wait('#meter-attribution');
 const bill=await page.innerText('#meter-attribution');assert.match(bill,/1,300 Token/);assert.match(bill,/300 Token/);assert.match(bill,/700 Token/);
 await page.selectOption('[data-date-preset]','yesterday');
 assert.equal(await grid.locator('[data-meter=codex]').innerText(),a);
 assert.equal(await page.locator('[data-kpi-tokens]').getAttribute('title'),'7,000 tokens');
 await page.selectOption('[data-date-preset]','today');
 await click('#meter-more');await wait('[data-model-filter]');
 await page.selectOption('[data-project-filter]','项目甲');assert.equal(await page.locator('[data-kpi-tokens]').getAttribute('title'),'1,300 tokens');
 await page.focus('[data-project-filter]');await page.keyboard.press('Escape');
 assert.ok(await page.isHidden('#meter-filters'),'Esc 应收起筛选');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'meter-more');
 assert.equal(await page.getAttribute('#meter-more','aria-expanded'),'false');
 await page.keyboard.press('Enter');await wait('[data-project-filter]');
 assert.equal(await page.inputValue('[data-project-filter]'),'项目甲');
 assert.equal(await page.locator('[data-kpi-tokens]').getAttribute('title'),'1,300 tokens');
 await click('[data-filter-reset]');await click('[data-meter-filter=ambiguous]');
 assert.equal(await page.locator('#origin').inputValue(),'ambiguous');
 assert.equal(await page.locator('[data-kpi-tokens]').getAttribute('title'),'700 tokens');
 assert.match(await page.locator('[data-kpi-cost]').innerText(),/暂无估值/);
 await click('[data-meter-filter=all]');await page.selectOption('#origin','job:t1');
 assert.equal(await page.locator('[data-kpi-tokens]').getAttribute('title'),'1,300 tokens');
 for(const view of ['sessions','models','projects','overview']){
   await click('[data-usage-view='+view+']');await wait('[data-usage-tbody] tr');
 }
 const download=page.waitForEvent('download');await click('[data-usage-export-csv]');const file=await download;
 assert.equal(await file.failure(),null);
 await click('[data-usage-open-cost]');await wait('.usage-modal');await page.keyboard.press('Escape');
 for(const width of [1440,1024,720,390,320]){
   await page.setViewportSize({width,height:780});
   await size();
   assert.deepEqual(await page.evaluate(()=>['#usage-workspace','.usage-shell','.usage-hero','#quota-grid','.usage-topbar','.usage-content'].map(sel=>document.querySelector(sel)).filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)),[],String(width));
 }
 assert.equal(calls.length,0);
});

test('单助手公开草稿在消息下方增量显示，完成后被正式答复替换且不执行标记',async t=>{
 const gate=Promise.withResolvers();
 const {page,click,wait,calls}=await fixture(t,{run:async({options})=>{
   options.onEvent({type:'tool',tool:'Read',detail:'仅限记录，不放入草稿'});
   options.onEvent({type:'text',detail:'第一个时段存在重叠。<img src=x onerror=alert(1)>\nAGENT_DONE'});
   await gate.promise;return {text:'两个时段均已核对。\nAGENT_DONE',finished:true};
 }});
 try{
  await page.fill('#prompt','看看时间是否重叠');await page.selectOption('#goal','answer');await click('#send');
  await wait('#live-reply #task-progress');await wait('#live-reply-text:not([hidden])');
  assert.match(await page.innerText('#live-reply'),/第一个时段/);
  assert.doesNotMatch(await page.innerText('#live-reply'),/仅限记录|AGENT_DONE/);
  assert.equal(await page.locator('#live-reply-text img').count(),0);
  assert.equal(await page.locator('#live-reply').evaluate(e=>e.previousElementSibling.id),'transcript');
  await click('#focus-follow-up');assert.ok(await page.locator('#prompt').evaluate(e=>e===document.activeElement));
 }finally{gate.resolve()}
 await wait('#transcript .answer');assert.ok(await page.isHidden('#live-reply'));assert.equal(await page.textContent('#live-reply-text'),'');
 assert.match(await page.innerText('#transcript'),/两个时段均已核对/);assert.equal(calls.length,1);
 await click('#new');assert.equal(await page.locator('#task-progress').count(),1);
});
test('排版与逐段回执在首次返回时切换状态，减少动态、隐藏或重复数据时不重播输入',async t=>{
 const {page}=await fixture(t);
 const ui=await page.evaluate(()=>{
   const css=id=>getComputedStyle(document.getElementById(id));
   return [css('heading').fontSize,css('heading').fontWeight,css('hub-tasks').fontSize,css('prompt').fontSize,css('prompt').fontFamily];
 });
 assert.ok(['28px','29px','30px'].includes(ui[0]));assert.ok(+ui[1]>=450&&+ui[1]<=560);
 assert.deepEqual(ui.slice(2,4),['14px','16px']);assert.match(ui[4],/Noto Sans SC/);
 const data=await page.evaluate(()=>{
   const r={agent:'codex',status:'running',id:'reply-1',events:[]};
   const task={id:'solo-preview',agents:['codex'],goal:'answer',status:'running',runs:[r]};
   const box=el('live-reply'),draft=el('live-reply-text');
   placeLiveReply(task);const rest=box.dataset.activity;
   r.preview='AGENT_PATCH x';placeLiveReply(task);const guarded=[draft.hidden,el('live-phase').textContent];
   r.preview='第一段';placeLiveReply(task);
   const first=box.dataset.activity;
   r.preview+='，第二段';placeLiveReply(task);
   const tail=draft.querySelector('[data-stream-tail]');const value=draft.textContent;
   placeLiveReply(task);
   const same=!!tail&&draft.contains(tail);
   r.preview='截短<img src=x>';placeLiveReply(task);
   const safe=!draft.querySelector('img')&&draft.textContent===r.preview;
   task.pausing=true;placeLiveReply(task);const paused=box.dataset.activity;
   task.status='blocked';placeLiveReply(task);
   return {rest,first,guarded,value,same,tail:tail?.textContent,safe,paused,clean:box.hidden&&!draft.textContent};
 });
 assert.deepEqual(data,{rest:'waiting',first:'reply',guarded:[true,'等待答复'],value:'第一段，第二段',same:true,tail:'，第二段',safe:true,paused:'paused',clean:true});
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await page.evaluate(()=>{deskMotion.appear(el('heading'));return el('heading').getAnimations().length}),0);
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.ok(await page.evaluate(()=>{
   const h=el('heading');deskMotion.appear(h);const did=h.getAnimations().length;
   Object.defineProperty(document,'hidden',{configurable:true,value:true});
   document.dispatchEvent(new Event('visibilitychange'));deskMotion.appear(h);
   const paused=document.documentElement.hasAttribute('data-motion-paused')&&!h.getAnimations().length;
   delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
   return did&&paused&&!document.documentElement.hasAttribute('data-motion-paused');
 }));
});

test('三成员同轮回执沿用行节点、动作和焦点，只有文件和合并回执改变交付语义',async t=>{
 const {page}=await fixture(t);
 const result=await page.evaluate(()=>{
   el('room-workspace').classList.add('reading');
   const names=['codex','antigravity','workbuddy'];
   const t={id:'parallel',agents:names,status:'running',modules:names.map(agent=>({agent,status:'running',files:[agent+'.js']})),
      runs:names.map(agent=>({agent,role:'并行开发',started:Date.now()-2000,id:agent,status:'running',events:[]}))};
   const row=id=>el('modules').querySelector('[data-member="'+id+'"]');
   renderModuleActivity(t);
   const ids=names.map(row),line=row('antigravity').querySelector('.member-action');
   const focus=row('workbuddy').querySelector('a');focus.focus();
   t.runs[0].events.push({at:Date.now(),type:'tool',tool:'file_change'});
   renderModuleActivity(t);
   const requested=row('codex').dataset.activity;
   t.runs[0].events.push({at:Date.now(),type:'result',tool:'file_change'});
   t.runs[1].events.push({at:Date.now(),type:'progress',moduleChars:25});
   t.runs[2].events.push({at:Date.now(),type:'moduleReceipt'});
   renderModuleActivity(t);
   const activities=names.map(a=>row(a).dataset.activity);
   const stable=ids.every((v,i)=>v===row(names[i]))&&document.activeElement===focus&&line===row('antigravity').querySelector('.member-action');
   const before=row('workbuddy').textContent;
   t.runs[2].status='done';t.runs[2].ended=Date.now();t.modules[2].status='ready';
   renderModuleActivity(t);const ready=row('workbuddy').textContent;
   t.status='done';for(const r of t.runs){r.status='done';r.ended=Date.now()}for(const m of t.modules)m.status='done';
   renderModuleActivity(t);
   return {stable,activities,requested,before,ready,merged:el('module-overview').textContent};
 });
 assert.equal(result.stable,true);assert.equal(result.requested,'tool');
 assert.deepEqual(result.activities,['written','stream','receipt']);
 assert.doesNotMatch(result.before,/已合并/);assert.match(result.ready,/待合并/);assert.match(result.merged,/模块交付完成/);
});
test('长输入框跟随正文伸缩，连续回执不重绘无变化的侧栏且菜单指向正确记录',async t=>{
 const {page}=await fixture(t);
 const prompt=page.locator('#prompt');
 const size=()=>prompt.evaluate(x=>x.clientHeight);
 const initial=await size();
 await prompt.fill('第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行');
 assert.ok((await size())>initial+30,'多行需要扩展');
 await prompt.fill('短句');assert.ok((await size())<=initial+1);
 const r=await page.evaluate(()=>{
   const now=Date.now();
   const tasks=Array.from({length:80},(_,i)=>({id:'item-'+i,agents:['codex'],revision:1,title:'标题 '+i,status:i?'done':'running',createdAt:new Date(now-i*60000).toISOString()}));
   renderShelf(tasks);
   const target=el('history').querySelector('[data-task="item-11"]');target.focus();
   const row=el('history').querySelector('[data-task="item-3"]');
   const update=tasks.map((x,i)=>i===0?{...x,revision:2,updatedAt:new Date(now+1000).toISOString()}:i===3?{...x,title:'变更后'}:{...x});
   renderShelf(update);
   const fresh=el('history').querySelector('[data-task="item-3"]');
   const result={stable:document.activeElement===target&&target.isConnected,changed:fresh!==row&&fresh.innerText.includes('变更后'),count:el('history').querySelectorAll('[data-task]').length};
   el('filter-history').value='标题 79';renderShelf(update);result.last=el('history').querySelector('[data-options]')?.dataset.options;
   const live=update.filter(t=>t.id!=='item-2').map(t=>t.id==='item-3'?{...t,title:'搜索期间改名'}:t);
   renderShelf(live);
   el('filter-history').value='';renderShelf(live);
   result.reused=target.isConnected&&el('history').querySelector('[data-task="item-11"]')===target;
   result.removed=!el('history').querySelector('[data-task="item-2"]');
   result.renamed=el('history').querySelector('[data-task="item-3"]').innerText.includes('搜索期间改名');
   return result;
 });
 assert.deepEqual(r,{stable:true,changed:true,count:64,last:'item-79',reused:true,removed:true,renamed:true});
 const hit=await page.evaluate(()=>{
   const rows=[0,1].map(i=>({id:'press-'+i,agents:['codex'],title:'点击 '+i,status:'done',createdAt:new Date(Date.now()-i*60000).toISOString()}));
   renderShelf(rows);
   const button=el('history').querySelector('[data-task="press-1"]');
   const b=button.getBoundingClientRect();
   window.shelfUpdate=revision=>renderShelf([rows[0],{...rows[1],revision,updatedAt:new Date(Date.now()+1000).toISOString(),title:'新标题 '+revision}]);
   window.chosenRow=null;
   el('history').addEventListener('click',e=>{
     e.stopPropagation();e.preventDefault();
     window.chosenRow=e.target.closest('[data-task]')?.dataset.task;
   },{capture:true,once:true});
   return {x:b.x+b.width/2,y:b.y+b.height/2};
 });
 await page.mouse.move(hit.x,hit.y);await page.mouse.down();
 const under=await page.evaluate(({x,y})=>{
   shelfUpdate(2);shelfUpdate(3);
   return document.elementFromPoint(x,y)?.closest('[data-task]')?.dataset.task;
 },hit);
 await page.mouse.up();
 assert.equal(under,'press-1','按下到松开期间不能因新回执把另一条历史移到指针下');
 await page.waitForFunction(()=>el('history').querySelector('[data-task]')?.innerText.includes('新标题 3'),null,{timeout:2000});
 assert.equal(await page.evaluate(()=>window.chosenRow),'press-1');
 await page.evaluate(()=>{
   const b=el('history').querySelector('[data-task]');
   b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:42,bubbles:true,isPrimary:true}));
   shelfUpdate(4);
   b.dispatchEvent(new PointerEvent('pointercancel',{pointerId:42,bubbles:true,isPrimary:true}));
 });
 await page.waitForFunction(()=>el('history').querySelector('[data-task]')?.innerText.includes('新标题 4'),null,{timeout:2000});
});
test('部分和延迟到达的回执与执行记录、时段统计一致，不会把缺少预计算合计当成零',async t=>{
 const {page}=await fixture(t);
 const values=await page.evaluate(()=>{
   const runs=['codex','antigravity','workbuddy'].map((agent,i)=>({id:'bill'+i,agent,started:1000,ended:5000,status:'done',role:'并行开发',events:[]}));
   const record={id:'bill',goal:'project',status:'done',agents:runs.map(r=>r.agent),runs,updatedAt:new Date().toISOString()};
   const capture=()=>{
     execution(record);renderTeamInsights(record);
     return ['run-trigger','job-line','team-tokens'].map(id=>el(id).textContent);
   };
   const missing=capture();
   runs[0].usage={total:305185};runs[2].usage={total:30098};
   const partial=capture();
   record.tokens=335283;runs[1].usage={total:50};
   runs[1].nestedUsage={count:1,total:100,included:true};
   const full=capture();
   return {missing,partial,full};
 });
 assert.doesNotMatch(values.missing[0],/0 Token/);
 assert.match(values.partial[0],/已知 335,283 Token/);
 assert.ok(values.partial.every(v=>v.includes('335,283 Token')));
 assert.ok(values.full.every(v=>v.includes('335,433 Token')));
 assert.doesNotMatch(values.full[0],/已知/);
});

test('发送过渡把排队状态直接放入回复区，不在底栏短闪，直到真实回执才显示工具状态',async t=>{
 const {page}=await fixture(t);
 const result=await page.evaluate(()=>{
  const task={id:'launch',status:'queued',runs:[],messages:[],agents:['codex'],goal:'answer'};
  const progress=el('task-progress'),box=el('live-reply');
  progress.hidden=false;progress.dataset.status='queued';
  const capture=()=>{placeLiveReply(task);return [!box.hidden,box.contains(progress),el('live-phase').textContent]};
  const queued=capture();
  task.status='running';const starting=capture();
  const r={agent:'codex',id:'r',status:'running',events:[]};task.runs=[r];
  const waiting=capture();r.events.push({type:'tool',tool:'Read'});const tool=capture();
  r.events.push({type:'result',tool:'Read'});const received=capture();
  task.status='blocked';placeLiveReply(task);
  return {queued,starting,waiting,tool,received,clear:box.hidden&&el('taskActions').previousElementSibling===progress};
 });
 assert.deepEqual(result,{queued:[true,true,'已排队'],starting:[true,true,'准备执行'],waiting:[true,true,'等待答复'],tool:[true,true,'正在使用工具'],received:[true,true,'等待答复'],clear:true});
});
test('发送过渡与答复定稿保持同一段落位置、焦点和旧片段，操作区不会挤压已读正文',async t=>{
 const gate=Promise.withResolvers();
 const answer='整段可用时才会转正。\n\n先取消第一项。\n\n再检查第二个时段。\n\n两个时段都释放后再转正。';
 const {page,click,wait}=await fixture(t,{run:async({options})=>{
   options.onEvent({type:'text',detail:answer});await gate.promise;return {text:answer+'\nAGENT_DONE',finished:true};
 }});
 const anchors=()=>page.evaluate(()=>{
   const root=el('live-reply').hidden?document.querySelector('#transcript .answer .markdown'):el('live-reply-text');
   const positions=[];
   const it=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
   for(let n=it.nextNode();n;n=it.nextNode())for(const word of ['整段','先取消','再检查','两个时段']){
     const k=n.data.indexOf(word);if(k<0)continue;
     const range=new Range();range.setStart(n,k);range.setEnd(n,k+1);positions.push(range.getBoundingClientRect().y);
   }
   return positions;
 });
 let before,inputY;
 try{
   await page.fill('#prompt','候补怎样转正？');await page.selectOption('#goal','answer');await click('#send');
   await wait('#live-reply-text:not([hidden])');before=await anchors();
   await page.waitForFunction(()=>!document.querySelector('.compose-box').getAnimations().some(a=>a.playState==='running'||a.playState==='paused'));
   inputY=(await page.locator('.compose-box').boundingBox()).y;
   assert.equal(await page.evaluate(()=>document.activeElement.id),'prompt');
   assert.equal(await page.textContent('#live-reply-text'),answer);
 }finally{gate.resolve()}
 await wait('#transcript .answer .chat-message-actions');const after=await anchors();
 assert.equal(before.length,4);assert.equal(after.length,4);
 assert.ok(after.every((n,i)=>Math.abs(n-before[i])<=2),JSON.stringify({before,after}));
 assert.equal(await page.locator('#transcript .answer .markdown').evaluate(e=>e.getAnimations().length),0);
 assert.ok(Math.abs((await page.locator('.compose-box').boundingBox()).y-inputY)<=2,'答复结束不能挤动输入框');
});
test('发送过渡保留增量文本节点，分隔符跨批次不重复，切换任务不会串流',async t=>{
 const {page}=await fixture(t);
 const values=await page.evaluate(()=>{
  const r={id:'stream',status:'running',agent:'codex',preview:'你好',events:[]};
  const t={id:'one',status:'running',goal:'answer',agents:['codex'],runs:[r]};
  const draft=el('live-reply-text');
  placeLiveReply(t);const first=draft.querySelector('[data-stream-tail]')?.firstChild;
  const received=[];
  for(const p of ['你好，','你好，朋友。\n','你好，朋友。\n\n第一行','你好，朋友。\n\n第一行\n下一行']){r.preview=p;placeLiveReply(t);received.push(draft.textContent)}
  const same=first?.isConnected;
  const next=draft.lastChild;placeLiveReply(t);const repeat=next===draft.lastChild;
  r.preview='替换内容';placeLiveReply(t);const clean=draft.textContent;
  t.id='two';r.preview='';placeLiveReply(t);return {received,same,repeat,clean,empty:!draft.textContent&&draft.hidden};
 });
 assert.deepEqual(values.received,['你好，','你好，朋友。','你好，朋友。\n\n第一行','你好，朋友。\n\n第一行\n下一行']);
 assert.equal(values.same,true);assert.equal(values.repeat,true);assert.equal(values.clean,'替换内容');assert.equal(values.empty,true);
});
test('发送过渡后三人合并回复在本轮工作区之后，保留节点、键盘和阅读原位，旧消息不倒序',async t=>{
 const {page,click,wait,direct}=await fixture(t);
 const job=await direct('tasks',{prompt:'按模块分工',agents:['codex'],participation:'solo',goal:'answer'});
 const start=Date.now()-10000,agents=['codex','antigravity','workbuddy'];
 const modules=agents.map(agent=>({agent,title:'子模块',files:[agent+'.js'],status:'ready'}));
 const runs=agents.map((agent,i)=>({agent,id:'row-'+i,status:'done',role:'并行开发',started:start+i,ended:start+5000,events:[]}));
 const active={...job,agents,modules,runs,messages:[],goal:'project',status:'running',parallel:true,activeMembers:[]};
 await page.route('**/api/task/'+job.id,route=>route.fulfill({json:active}));
 await page.reload();await click('#history [data-task="'+job.id+'"]');await wait('#modules [data-member]');
 const info=await page.evaluate(async task=>{
   const rows=Array.from(el('modules').children),mark=rows[1].querySelector('.member-mark');
   const measure=()=>rows.map(r=>r.getBoundingClientRect().y);
   rows[1].querySelector('a').focus({preventScroll:true});
   const y=measure();task.status='done';task.revision=901;
   for(const m of task.modules)m.status='done';
   task.messages=[{kind:'answer',at:new Date().toISOString(),systemReport:'交付回顾',text:'已合并六个文件。'}];
   showTask(task);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const a=document.querySelector('#transcript .answer');
   return {y,after:measure(),same:mark.isConnected,focus:document.activeElement.dataset.inspectRun,below:a.getBoundingClientRect().y>=rows.at(-1).getBoundingClientRect().bottom};
 },active);
 assert.ok(info.below&&info.same,JSON.stringify(info));assert.equal(info.focus,'antigravity');
 assert.ok(info.y.every((n,i)=>Math.abs(n-info.after[i])<2),JSON.stringify(info));
 const follow=await page.evaluate(async task=>{
   const view=el('thread-scroll');
   const append=async index=>{
     task.revision++;
     task.messages.push({kind:'answer',at:new Date(Date.now()+index).toISOString(),author:'codex',
       text:Array.from({length:18},(_,i)=>'后续答复 '+index+'，核对第 '+i+' 项。').join('\n\n')});
     showTask(task);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   };
   task.status='done';task.revision=910;for(const m of task.modules)m.status='done';
   await append(1);view.scrollTop=view.scrollHeight;
   const before=view.scrollTop;
   await append(2);
   const gap=bottomGap(),step=view.scrollTop-before;
   view.scrollTop-=28;
   const held=view.scrollTop;task.revision++;showTask(task);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const drift=view.scrollTop-held;
   view.scrollTop=135;await append(3);
   return {gap,step,after:view.scrollTop,drift};
 },active);
 assert.ok(follow.step>200&&Math.abs(follow.gap)<=1&&follow.after===135,JSON.stringify(follow));
 assert.equal(follow.drift,0,'无新增消息的后续回执不应拉动成员列表');
 await click('#new');assert.equal(await page.locator('#module-activity').count(),1);
 assert.equal(await page.locator('#transcript .message').count(),0);
});

test('已合并的答复不会被较早的详情请求或迟到的操作回执撤回',async t=>{
 const {page,click,wait,direct}=await fixture(t);
 const job=await direct('tasks',{prompt:'保留本轮确认结果',agents:['codex'],participation:'solo',goal:'answer'});
 await page.reload();await click('#history [data-task="'+job.id+'"]');await wait('#transcript .answer');
 const stale={...job,status:'running',revision:899,messages:[],runs:[]};
 await page.route('**/api/task/'+job.id,route=>route.fulfill({json:stale}));
 const observed=await page.evaluate(async previous=>{
   const read=readTask(previous);
   const merged={...previous,status:'done',revision:900,messages:[{
     kind:'answer',systemReport:'交付回顾',at:new Date().toISOString(),text:'保留已合并的文件。'
   }]};
   showTask(merged);
   const answer=el('transcript').querySelector('.answer');
   const incoming=await read;showTask(incoming);
   const afterPoll=answer?.isConnected;
   showTask(previous);
   const afterCallback=answer?.isConnected;
   showTask({...previous,id:'other',revision:901});
   const snapshot=[incoming.revision,taskDetails.get(previous.id)?.revision,afterPoll,afterCallback,answer?.isConnected,activeStatus];
   showTask({...previous,revision:901});
   return [...snapshot,activeStatus,taskDetails.get(previous.id)?.revision,taskDetails.has('other')];
 },stale);
 assert.deepEqual(observed,[900,900,true,true,true,'done','running',901,false]);
});
test('效果门槛在 Edge 同时验证跨文件减少动画、真实点击区域和键盘交互，不凭 CSS 字样判断',async()=>{
 const {measureEffect}=await import('./self-effect.mjs');
 const {sourceSnapshot}=await import('./self-dev.mjs');
 const {root}=await import('./server.mjs');
 const sources=sourceSnapshot(root),signal=AbortSignal.timeout(39000);
 const probe=(goal,release)=>measureEffect({root,sources,browser,goal,release,signal});
 const original=sources.get('dashboard.css').toString();
 const motion=await probe({kind:'motion'},{changes:[{name:'dashboard.css',after:original.replace(/\/\* 减少动态效果：[^]*$/,'')}]});
 assert.equal(motion.met,true,motion.summary);assert.match(motion.summary,/850.*1500/);
 assert.ok(motion.samples.every(r=>r.reduced.every(n=>n===0)&&r.normal.every(n=>n>0)));
 const hit={kind:'target',size:48};
 const bad=await probe(hit,{changes:[{name:'dashboard.css',after:original+'\n/* min-height:48px; */'}]});
 assert.equal(bad.verified,true,bad.summary);assert.equal(bad.met,false);
 const overridden=await probe(hit,{changes:[{name:'dashboard.css',after:original+'\n#usage-workspace button[data-usage-refresh]{min-width:48px;min-height:48px}'}]});
 assert.equal(overridden.met,false,'全局按钮规则会覆盖局部的宽度，不能只看本地数值');
 const main=sources.get('hub.css').toString();
 const good=await probe(hit,{changes:[{name:'hub.css',after:main+'\n #desk-app #usage-workspace .usage-actions button[data-usage-refresh]{min-width:48px;min-height:48px}'}]});
 assert.equal(good.met,true,good.summary);assert.equal(good.samples.length,2);
 assert.ok(good.samples.every(r=>r.hits===5&&!r.overflow));
 const small=await probe(hit,{changes:[{name:'hub.css',after:main+'\n#desk-app #usage-workspace .usage-actions button[data-usage-refresh]{min-width:47.9px;min-height:48px}'}]});
 assert.equal(small.met,false,'不得将 47.9 像素舍入成满足 48 像素');
 const broken=await probe(hit,{changes:[{name:'hub.css',after:main+'\n#desk-app #usage-workspace .usage-actions button[data-usage-refresh]{width:1000px;height:48px;pointer-events:none}'}]});
 assert.equal(broken.met,false,'禁用点击或者横向溢出不能过关');
 const key=await probe({kind:'escape'});
 assert.ok(key.verified,key.summary);
 assert.equal(key.met,key.samples.every(r=>r.closed&&r.focused&&r.reopened));
});

test('连续反馈：悬停跟随、点击无位移，工具和等待显示品牌波形，暂停、文字、隐藏和减少动态停动',async t=>{
 const {page}=await fixture(t);
 await page.mouse.move(1100,200);const nav=page.locator('#hub-flows'),box=await nav.boundingBox();
 await page.hover('#hub-tasks');await page.hover('#hub-flows');
 const slider=page.locator('#shelf-glide');
 assert.equal(await slider.getAttribute('data-for'),'hub-flows');
 assert.ok(await slider.evaluate(e=>getComputedStyle(e).pointerEvents==='none'));
 assert.ok(await slider.isVisible(),'跟随底色在关闭弹窗时也必须可见');
 const travel=await slider.evaluate(e=>e.getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.transform?.includes('translateY'))));
 assert.ok(travel,'相邻控件间须有真实跟随位移');
 await page.waitForFunction(()=>!el('shelf-glide').getAnimations().some(a=>a.playState==='running'));
 const panel=await slider.boundingBox();
 assert.ok(['x','y','width','height'].every(k=>Math.abs(box[k]-panel[k])<1.1),JSON.stringify({box,panel}));
 assert.ok(await slider.evaluate(e=>getComputedStyle(e).opacity==='1'&&getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)'));
 await page.mouse.down();const down=await nav.boundingBox();
 await page.mouse.move(1000,550);await page.mouse.up();
 assert.deepEqual(down,box);
 const wave=await page.evaluate(()=>{
   const r={id:'test',agent:'codex',status:'running',events:[]};
   const t={status:'running',agents:['codex'],goal:'answer',id:'wave',runs:[r]};
   const facts=()=>{
     placeLiveReply(t);
     const w=el('live-wave');return [el('live-reply').dataset.activity,w.querySelectorAll('path').length,w.getAnimations({subtree:true}).some(a=>a.effect.getTiming().iterations===Infinity&&a.playState==='running')];
   };
   const waiting=facts();r.events.push({type:'tool',tool:'Read'});const tool=facts();
   t.pausing=true;const pause=facts();t.pausing=false;r.events.push({type:'result'});r.preview='已收到一段。';const reply=facts();
   r.preview='';placeLiveReply(t);Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
   const hidden=facts();delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
   return {waiting,tool,pause,reply,hidden};
 });
 assert.ok(wave.waiting[1]>=2);assert.ok(wave.waiting[2]&&wave.tool[2]);assert.ok(!wave.pause[2]&&!wave.reply[2]&&!wave.hidden[2]);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.hover('#hub-files');
 assert.ok(await page.evaluate(()=>[el('shelf-glide'),el('live-wave')].every(n=>!n.getAnimations({subtree:true}).some(a=>a.playState==='running'))));
});
test('连续反馈：修订通知在下一次定时拉取前唤醒活动视图，空闲和关闭不积压请求',async t=>{
 const {page,direct}=await fixture(t);
 await page.evaluate(async()=>{
  const start=await api('state'),headers={'x-agent-desk':'local','x-history-version':start.historyVersion,'x-desk-wait':'1','x-desk-delta':'1'};
  window.pendingReceipt=fetch('api/state',{headers,signal:AbortSignal.timeout(4000)}).then(r=>r.json()).then(v=>{window.nextReceipt=v;return v});
 });
 await new Promise(r=>setTimeout(r,80));
 assert.equal(await page.evaluate(()=>!!window.nextReceipt),false);
 const job=await direct('tasks',{prompt:'本机接收检查',agents:['codex'],participation:'solo',goal:'answer'});
 const state=await page.evaluate(()=>window.pendingReceipt);
 assert.ok(state.delta?.some(r=>r.id===job.id));
 assert.equal(state.canWait,true,'服务端必须向当前客户端声明回执等待能力');
});
test('连续反馈：390 像素四段流式收尾时执行记录位置稳定，用户向上阅读时不抢回滚动',async t=>{
 const release=Promise.withResolvers();
 const answer='会，但要等候补申请的整段时间都空出来。\n\n以 09:30 到 10:30 的候补为例。\n\n先取消第一项，后半小时仍被占用，不能提前转正。\n\n再取消另一项，这条申请就会自动转正。';
 const {page,click,wait}=await fixture(t,{width:390,height:765,run:async({options})=>{
    options.onEvent({type:'text',detail:answer});await release.promise;return {text:answer+'\nAGENT_DONE',finished:true};
 }});
 const y=async()=>page.evaluate(()=>[document.querySelector('.thread-evidence').getBoundingClientRect().top,el('thread-scroll').scrollTop,el('composer').getBoundingClientRect().bottom]);
 let before;
 try{
   await page.fill('#prompt','有人取消预约后，候补会自动转正吗？请检查跨时段的情况。');
   await page.selectOption('#goal','answer');await click('#send');await wait('#live-reply-text:not([hidden])');
   await page.waitForFunction(()=>document.querySelector('.thread-evidence')?.getBoundingClientRect().height>0);
   const headers=await page.waitForRequest(r=>r.url().endsWith('/api/state')&&r.headers()['x-desk-wait']==='1',{timeout:2700});
   assert.ok(headers.headers()['x-history-version']);
   before=await y();
 }finally{release.resolve()}
 await wait('#transcript .answer .chat-message-actions');const after=await y();
 assert.ok(after.every((v,i)=>Math.abs(v-before[i])<=2),JSON.stringify({before,after}));
 const pos=await page.evaluate(async()=>{
    const t=taskDetails.get(active);const root=el('thread-scroll');
    t.messages.at(-1).text=Array.from({length:65},(_,i)=>'记录 '+i+' 本段核对。').join('\n\n');
    t.revision++;showTask(t);await new Promise(requestAnimationFrame);
    root.scrollTop=154;const prior=root.scrollTop;
    t.title='只更新标题';t.revision++;showTask(t);root.scrollTop=97;
    await new Promise(requestAnimationFrame);return [prior,root.scrollTop];
 });
 assert.deepEqual(pos,[154,97]);
});
test('390 窄窗带工具及换行回复定稿时每段首字、提问和记录都留在原位',async t=>{
 const release=Promise.withResolvers();
 const pieces=['会，但要等候补申请的整段时间都空出来。','\n\n以 09:30 到 10:30 的候补为例。','\n\n先取消 09:00 到 10:00 的预约，','后半小时仍被占用，申请继续候补。','\n\n再取消 10:00 到 11:00 的预约，','这条申请就会自动转正。'];
 const {page,click,wait}=await fixture(t,{width:390,height:764,run:async({options})=>{
   options.onEvent({type:'tool',tool:'Read',detail:'检查候补的时间范围'});
   options.onEvent({type:'result',tool:'Read',detail:'已收到两段相邻时间'});
   for(const detail of pieces)options.onEvent({type:'text',detail});
   await release.promise;return {text:pieces.join('')+'\nAGENT_DONE',model:'演示回复',finished:true};
 }});
 const sample=()=>page.evaluate(async()=>{
   await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
   const live=!el('live-reply').hidden;
   const paras=document.querySelectorAll(live?'#live-reply-text .stream-paragraph':'#transcript .answer .markdown>p');
   const ys=Array.from(paras,p=>{
      const n=document.createTreeWalker(p,NodeFilter.SHOW_TEXT).nextNode();
      const first=new Range();first.setStart(n,0);first.setEnd(n,1);return first.getBoundingClientRect().y;
   });
   const rect=sel=>document.querySelector(sel).getBoundingClientRect();
   return {ys,question:rect('#transcript .user').y,footer:rect('.thread-evidence').y,scroll:el('thread-scroll').scrollTop,
     composer:rect('#composer').y,actions:live?rect('#task-progress').height:rect('.answer .chat-message-actions').height};
 });
 let before;
 try{
   await page.evaluate(text=>{
     const sampleFirst=()=>{
       if(el('live-reply-text').hidden||el('live-reply-text').textContent!==text){
         requestAnimationFrame(sampleFirst);return;
       }
       const n=document.createTreeWalker(el('live-reply-text'),NodeFilter.SHOW_TEXT).nextNode();
       const r=new Range();r.setStart(n,0);r.setEnd(n,1);
       window.firstReplyFrame={top:r.getBoundingClientRect().top,footer:document.querySelector('.thread-evidence').getBoundingClientRect().top};
     };
     requestAnimationFrame(sampleFirst);
   },pieces.join(''));
   await page.fill('#prompt','有人取消预约后，候补会自动转正吗？请检查跨时段的情况。');
   await page.selectOption('#goal','answer');await click('#send');await wait('#live-reply-text:not([hidden])');
   await page.waitForFunction(text=>el('live-reply-text').textContent===text,pieces.join(''));
   await page.waitForFunction(()=>!el('live-reply-text').getAnimations({subtree:true}).some(a=>a.playState==='running'&&a.effect.getTiming().iterations!==Infinity));
   before=await sample();
 }finally{release.resolve()}
 await wait('#transcript .answer .chat-message-actions');
 const after=await sample(),evidence=JSON.stringify({before,after});
 assert.equal(before.ys.length,4);assert.equal(after.ys.length,4);
 assert.ok(after.ys.every((v,i)=>Math.abs(v-before.ys[i])<=2),evidence);
 for(const k of ['question','footer','scroll','composer'])assert.ok(Math.abs(before[k]-after[k])<=2,evidence);
 const first=await page.evaluate(()=>window.firstReplyFrame);
 assert.ok(Math.abs(first.top-after.ys[0])<=2&&Math.abs(first.footer-after.footer)<=2,JSON.stringify({first,before,after}));
});
test('波峰沿水平方向连续移动，工具阶段提速，首段到达后停止循环',async t=>{
 const {page}=await fixture(t,{width:390,height:765});
 const result=await page.evaluate(async()=>{
   el('room-workspace').classList.add('reading');
   const r={id:'flow',agent:'codex',status:'running',events:[]};
   const task={id:'sample',agents:['codex'],status:'running',goal:'answer',runs:[r]};
   const frames=async ms=>{const start=performance.now();do{await new Promise(requestAnimationFrame)}while(performance.now()-start<ms)};
   const w=el('live-wave'),anim=()=>w.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===Infinity&&a.playState==='running');
   placeLiveReply(task);await frames(430);
   const paths=Array.from(w.querySelectorAll('path'));
   const bounds=()=>paths.map(p=>{const r=p.getBoundingClientRect();return {x:r.x,h:r.height}});
   const rect=w.getBoundingClientRect(),first=bounds(),initial=anim();
   await frames(360);const next=bounds();
   r.events.push({type:'tool',tool:'Read',at:Date.now()});placeLiveReply(task);await frames(190);
   const sped=anim();
   const continuous=sped.length>0&&sped.every(a=>initial.includes(a));
   const speed=sped.map(a=>a.playbackRate);
   const offset=w.getBoundingClientRect().left-rect.left;
   Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
   const idle=anim().length===0;
   delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
   await frames(170);const resumed=anim().map(a=>a.playbackRate);
   r.events.push({type:'result',tool:'Read'});r.preview='收到第一段。';placeLiveReply(task);
   const settled=anim().length===0&&!el('live-reply-text').hidden;
   await frames(370);
   return {width:rect.width,height:rect.height,left:rect.left,right:rect.right,first,next,continuous,speed,offset,idle,resumed,settled,hidden:getComputedStyle(w).opacity};
 });
 assert.ok(result.width>=78&&result.height>=23&&result.left>0&&result.right<=390,JSON.stringify(result));
 assert.ok(result.first.length>=3&&result.first.every((r,i)=>Math.abs(r.x-result.next[i].x)>=3&&Math.abs(r.h-result.next[i].h)>.01),JSON.stringify(result));
 assert.ok(result.continuous&&result.speed.every(rate=>rate>1.1),JSON.stringify(result));
 assert.ok(result.idle&&Math.abs(result.offset)<1,JSON.stringify(result));
 assert.deepEqual(result.resumed,result.speed);
 assert.ok(result.settled);assert.equal(result.hidden,'0');
});
test('三人汇合图只按实际提交变色，第三行可独立提交，工具回执不算提交，合并信号不重复',async t=>{
 const {page}=await fixture(t,{width:390,height:765});
 const result=await page.evaluate(async()=>{
   el('room-workspace').classList.add('reading');
   const agents=['codex','antigravity','workbuddy'];
   const t={id:'joint',agents,status:'running',runs:agents.map(agent=>({agent,id:agent,status:'running',role:'并行开发',events:[],started:Date.now()-9800})),
     modules:agents.map((agent,i)=>({agent,status:'running',title:['业务规则','页面交互','数据与文档'][i],files:[['engine.js'],['app.js','index.html','style.css'],['README.md','storage.js']][i]}))};
   const read=()=>{
     renderModuleActivity(t);
     const map=el('merge-flow');
     const branches=[...document.querySelectorAll('#merge-flow [data-branch]')];
     return {bits:branches.map(b=>b.dataset.state),caption:map?.textContent.trim(),stage:map?.dataset.stage,
       activity:el('modules').lastElementChild.dataset.activity,
       rows:[...el('modules').children].map(n=>n.getBoundingClientRect().height),
       widths:[...el('modules').querySelectorAll('.member-wave')].map(n=>n.offsetWidth),
       pulses:branches.map(b=>b.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)};
   };
   const start=read();
   t.runs[2].events.push({type:'tool',tool:'Read',at:Date.now()});const tool=read();
   t.runs[2].events.push({type:'moduleReceipt',at:Date.now()+1});const receipt=read();
   t.runs[2].status='done';t.runs[2].ended=Date.now();t.modules[2].status='ready';const partial=read();
   const h=el('module-activity').getBoundingClientRect().height;
   const row=el('modules').lastElementChild,receiptText=row.innerText;
   const otherLoops=[...el('modules').children].map(n=>n.querySelector('.member-wave').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===Infinity&&a.playState==='running').length);
   for(const r of t.runs){r.status='done';r.ended=Date.now()}for(const m of t.modules)m.status='ready';
   const collected=read();
   t.status='done';for(const m of t.modules)m.status='done';
   const merged=read(),animations=el('merge-flow')?.getAnimations({subtree:true})||[];
   const repeat=read(),current=el('merge-flow')?.getAnimations({subtree:true})||[];
   const same=current.length>0&&animations.length===current.length&&current.every(a=>animations.includes(a));
   t.modules[2].status='saved';const saved=read();
   t.modules[2].status='blocked';t.status='blocked';const failed=read();
   return {start,tool,receipt,partial,h,receiptText,otherLoops,collected,merged,same,repeat,saved,failed};
 });
 assert.deepEqual(result.start.bits,['running','running','running']);
 assert.ok(result.start.widths.length===3&&result.start.widths.every(w=>w>=60),'390 宽的三个波形须在成员名旁清楚可见 '+result.start.widths);
 assert.equal(result.tool.stage,'running');assert.equal(result.receipt.stage,'running');
 assert.deepEqual(result.partial.bits,['running','running','ready']);
 assert.ok(result.partial.pulses[2]>0&&result.partial.pulses[0]===0&&result.partial.pulses[1]===0);
 assert.match(result.partial.caption,/1.*3.*提交/);assert.match(result.receiptText,/待合并/);
 assert.ok(result.otherLoops[0]>0&&result.otherLoops[1]>0&&result.otherLoops[2]===0);
 assert.ok(result.h>120&&result.h<=307,'390 宽的三人时间线应能完整显示，实际高度 '+result.h);
 for(const stage of ['partial','collected','merged']){
   assert.deepEqual(result[stage].rows,result.start.rows,'390 宽成员提交与合并时保持各行高度不变 '+stage);
 }
 assert.equal(result.collected.stage,'ready');assert.doesNotMatch(result.collected.caption,/已合并/);
 assert.equal(result.merged.stage,'done');assert.match(result.merged.caption,/6.*文件.*合并|已合并.*6.*文件/);
 assert.ok(result.same);assert.equal(result.saved.stage,'saved');assert.equal(result.failed.stage,'blocked');
 assert.doesNotMatch(result.saved.caption+result.failed.caption,/已合并/);
});
test('三人等待波形各自持续变化，稳定绘制时不逐帧触发布局',async t=>{
 const {page}=await fixture(t);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Performance.enable');
 const layouts=async()=>(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='LayoutCount').value;
 await page.evaluate(()=>{
   el('room-workspace').classList.add('reading');
   const names=['codex','antigravity','workbuddy'];
   renderModuleActivity({id:'waves',agents:names,status:'running',
     modules:names.map(agent=>({agent,status:'running',files:[agent+'.js']})),
     runs:names.map(agent=>({agent,role:'并行开发',started:Date.now()-2000,id:agent,status:'running',events:[]}))});
 });
 await page.waitForSelector('#modules .member-wave');
 const samples=await page.evaluate(async()=>{
   const waves=[...document.querySelectorAll('#modules .member-wave')];
   await Promise.all(waves.flatMap(w=>w.getAnimations({subtree:true}).map(a=>a.ready)));
   await new Promise(requestAnimationFrame);
   const values=()=>waves.map(w=>w.querySelector('path').getBoundingClientRect().height);
   const first=values();
   const t=performance.now();
   do{await new Promise(requestAnimationFrame)}while(performance.now()-t<350);
   const second=values();
   return {first,second,periods:waves.map(w=>w.getAnimations({subtree:true}).find(a=>a.effect.getTiming().iterations===Infinity)?.effect.getTiming().duration)};
 });
 assert.equal(samples.first.length,3);assert.ok(samples.first.every((v,i)=>v>0&&v!==samples.second[i]),JSON.stringify(samples));
 assert.ok(samples.periods.every(Number.isFinite));assert.equal(new Set(samples.periods).size,3);
 const start=await layouts();
 await page.evaluate(async()=>{for(let i=0;i<40;i++)await new Promise(requestAnimationFrame)});
 const count=await layouts()-start;
 assert.ok(count<=8,'40 帧的等待区触发布局 '+count+' 次');
 await cdp.detach();
});
test('历史搜索预检提供首页所需的隔离详情，命中最旧记录且拒绝只搜索首页',async()=>{
 const {measureEffect}=await import('./self-effect.mjs');
 const {sourceSnapshot}=await import('./self-dev.mjs');
 const {root}=await import('./server.mjs');
 const sources=sourceSnapshot(root);
 const probe=release=>measureEffect({root,sources,browser,goal:{kind:'search',limit:150},release,signal:AbortSignal.timeout(24000)});
 const result=await probe();
 assert.ok(result.verified,result.summary);
 const s=result.samples[0];
 assert.equal(s.durations.length,20);
 assert.equal(result.met,s.p95<=150&&s.durations[0]<=150);
 const original=sources.get('chat-ui.js').toString();
 const partial=original.replace('function renderShelf(tasks){','function renderShelf(tasks){tasks=tasks.slice(0,64);');
 assert.notEqual(partial,original);
 await assert.rejects(probe({changes:[{name:'chat-ui.js',after:partial}]}),/搜索结果有误/);
 const unknown=original+"\nfetch('api/task/not-a-fixture').catch(error=>console.warn(error.message));";
 await assert.rejects(probe({changes:[{name:'chat-ui.js',after:unknown}]}),/隔离检查拦截/);
});

import {registerBlueprintTests,registerBlueprintHistoryTests} from './blueprint-ui-test.mjs';
registerBlueprintTests(fixture);
registerBlueprintHistoryTests(fixture);
import {registerBoardTests} from './blueprint-ui-test.mjs';
registerBoardTests(fixture);
import {registerReviewTests,registerScopedFixTests} from './blueprint-review-ui-test.mjs';
registerReviewTests(fixture);
registerScopedFixTests(fixture);
import {registerTrackTests} from './blueprint-tracks-ui-test.mjs';
registerTrackTests(fixture);
import {registerVisibilityTests} from './blueprint-ui-test.mjs';
registerVisibilityTests(fixture);
import {registerBranchStyleTests} from './blueprint-ui-test.mjs';
registerBranchStyleTests(fixture);
import {registerStreamTests} from './stream-ui-test.mjs';
registerStreamTests(fixture);
import {registerCodexIconTests} from './codex-icon-ui-test.mjs';
registerCodexIconTests(fixture);
import {registerRingTests} from './connection-rings-ui-test.mjs';
registerRingTests(fixture);
import {registerTouchFinish} from './blueprint-ui-test.mjs';
registerTouchFinish(fixture);
