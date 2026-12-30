// Run using AGENT_DESK_PLAYWRIGHT=<installed playwright> node chat-ui-test.mjs.
// Intercept every request, serve only shipped assets, and use fresh Edge profiles. No providers are called.
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.AGENT_DESK_PLAYWRIGHT || 'playwright');
const root = fileURLToPath(new URL('.', import.meta.url));
const shots = process.env.AGENT_DESK_CHAT_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const origin = 'http://127.0.0.1:48935/mock/';
const headers = { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" };
const now = new Date().toISOString();
const task = (id, prompt, data = {}) => ({
  id, prompt, agents: ['codex'], status: 'done', goal: 'answer', createdAt: now, revision: 1, used: 0,
  messages: [{kind:'queued'}, { kind: 'answer', author: 'codex', text: '已核对。', at: now, model: '示例模型' }], ...data
});
let browser;
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }); });
after(async () => { await browser?.close(); });

async function fixture(t, tasks = [], override) {
  const context = await browser.newContext({ viewport: {width:1280,height:720} });
  const page = await context.newPage();
  const calls = [], errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(3500);
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  const state = {settings: {enabled:true, maxAuto:null}, version:'2.1.0', dashboard:true,
    providers:{ codex:true, workbuddy:true, antigravity:true },
    connections:{ codex:{status:'可用'},workbuddy:{status:'可用'},antigravity:{status:'可用'} }
  };
  const summary = () => tasks.map(({messages,runs,...item}) => item);
  await page.route('**/*', async route => {
    const request = route.request(), url = request.url();
    if (!url.startsWith(origin)) return route.abort();
    const path = url.slice(origin.length);
    if (!path) return route.fulfill({contentType:'text/html; charset=utf-8', headers,
      body: readFileSync(join(root,'index.html'),'utf8').replace('<!-- usage-fragment -->', () => readFileSync(join(root,'dashboard.html'),'utf8'))});
    if (/^(?:[\w-]+\.(?:js|css)|vendor\/[\w.-]+\.js|icons\/[\w.-]+\.(?:png|webp))$/.test(path))
      return route.fulfill({path:join(root,path), headers});
    const data = request.postDataJSON();
    calls.push({path,data});
    if (override && await override({path,data,route,state,tasks})) return;
    let json;
    if (path === 'api/state') json = {...state,tasks:summary().filter(t => !t.deletedAt)};
    else if (path === 'api/history') json = summary();
    else if (path.startsWith('api/task/')) json = tasks.find(t => t.id === path.split('/').pop());
    else if (path === 'api/settings') json = state.settings = data;
    else if (path === 'api/access') json = state.settings = {...state.settings,access:data.access};
    else if (path === 'api/usage-summary') json = {state:'ready',bySource:{codex:{tokens:390000},agy:{tokens:22300},workbuddy:{tokens:44250}}};
    else if (path === 'api/tasks') {
      json = task('created-' + tasks.length, data.prompt, {agents:data.agents,workspace:data.workspace});
      tasks.unshift(json);
    } else if (path === 'api/follow-up') {
      json = tasks.find(t => t.id === data.id);
      json.messages.push({kind:'user',text:data.prompt || '补充材料'}); json.revision++;
    } else if (path === 'api/conversation') {
      json = tasks.find(t => t.id === data.id);
      json.revision++;
      const a = data.action;
      if (a === 'branch') {
        json = task('branch', '对话分支', {branchOf:data.id,status:'paused',messages:json.messages.slice(0,data.index+1)});
        tasks.unshift(json);
      } else if (a === 'rename') json.title = data.title;
      else if (a === 'pin' || a === 'unpin') json.pinned = a === 'pin';
      else if (a === 'archive' || a === 'unarchive') json.archived = a === 'archive';
      else if (a === 'delete' || a === 'restore') json.deletedAt = a === 'delete' ? now : null;
      else if (a === 'purge') { tasks.splice(tasks.indexOf(json),1); json = {removed:true}; }
    }
    if (json === undefined) return route.fulfill({status:404,json:{error:'模拟数据不存在'}});
    await route.fulfill({json,headers});
  });
  await page.goto(origin);
  await page.waitForSelector('#roster button:not(:disabled)');
  const shot = name => shots ? page.screenshot({path:join(shots,name+'.png'),animations:'disabled'}) : Promise.resolve();
  return {page,calls,tasks,state,shot};
}

test('创建可下载文件时给出一键新建目录入口，不静默启用项目写入',async t=>{
 const {page,calls,shot}=await fixture(t);
 for(const plain of ['讲一下网页的原理','如何导出 CSV 文件？','不要生成文件，只要告诉我步骤','检查当前工程的构建脚本']){
   await page.fill('#prompt',plain);assert.equal(await page.isVisible('#output-choice'),false);
 }
 const text='做一个可以离线运行的网页，展示课程安排';
 await page.fill('#prompt',text);
 await page.waitForSelector('#output-choice');
 assert.equal(await page.inputValue('#goal'),'execute');
 assert.equal(calls.filter(x=>x.path==='api/tasks').length,0);
 await shot('output-choice');
 await page.click('#create-output');
 assert.equal(await page.inputValue('#goal'),'project');
 assert.equal(await page.inputValue('#prompt'),text);
 assert.equal(await page.isVisible('#output-choice'),false);
 assert.match(await page.innerText('#selection'),/自动新建项目目录/);
 await page.click('#send');await page.waitForSelector('.message.answer');
 const data=calls.find(x=>x.path==='api/tasks').data;
 assert.equal(data.goal,'project');assert.deepEqual(data.agents,['codex']);assert.equal(data.workspace,undefined);
});
test('生图与问答分开，主动开启后才改变目标和助手',async t=>{
 const {page,calls}=await fixture(t);
 await page.click('#roster [data-agent=workbuddy]');
 await page.fill('#prompt','画一张软件工程的概念插画');
 await page.waitForSelector('#suggest-image');
 assert.equal(await page.getAttribute('#roster [data-agent=workbuddy]','aria-pressed'),'true');
 await page.click('#suggest-image');
 assert.equal(await page.getAttribute('#generate-image','aria-pressed'),'true');
 await page.click('#send');await page.waitForSelector('.message.answer');
 const data=calls.find(x=>x.path==='api/tasks').data;
 assert.equal(data.generation,'image');assert.deepEqual(data.agents,['codex']);assert.equal(data.goal,'project');
});
test('Project review asks for source locally and keeps the draft', async t => {
  const {page,calls,shot} = await fixture(t);
  await shot('empty');
  assert.equal(await page.locator('#samples').count(), 0);
  await page.click('#open-commands');
  await page.fill('#command-search','示例 编程');
  await page.locator('#command-results button').first().click();
  const content = await page.inputValue('#prompt');
  assert.match(content,/检查当前工程/);
  await page.click('#send');
  await page.waitForTimeout(180);
  assert.equal(calls.filter(c=>c.path==='api/tasks').length,0);
  assert.equal(await page.inputValue('#prompt'),content);
  await page.locator('#source-needed').waitFor();
  await shot('project');
  await page.click('#set-workspace');
  await page.evaluate(() => window.setAgentDeskWorkspace('C:\\Examples\\Demo'));
  await page.click('#send');
  await page.waitForSelector('.message.answer');
  assert.equal(calls.find(c=>c.path==='api/tasks').data.workspace,'C:\\Examples\\Demo');
  await page.click('#new');
  assert.equal(await page.locator('#workspace-label').isVisible(),false);
});
test('保留原有三个模型，只为不受支持的两个旧档位切换本次默认',async t=>{
 const {page,calls}=await fixture(t,[],async({state,path})=>{
   if(path==='api/state'){
     state.capabilities={codex:{'gpt-6.3-astra':['high']},antigravity:{'gemini-4-neon':['high','xhigh','medium','low']},workbuddy:{hy4std:[]}};
     state.settings.models={codex:'gpt-6.3-astra',antigravity:'gemini-4-neon',workbuddy:'hy4std'};
     state.settings.efforts={codex:'high',antigravity:'max',workbuddy:'medium'};
   }
   return false;
 });
 await page.fill('#prompt','做一个离线图书工作台');
 await page.click('#parallel-starter');
 assert.ok(await page.isDisabled('#send'));
 assert.ok(await page.isVisible('#apply-defaults'));
 const note=await page.innerText('#policy-note');
 assert.match(note,/Antigravity.*max/);assert.match(note,/WorkBuddy.*medium/);
 await page.click('#apply-defaults');
 assert.ok(await page.isEnabled('#send'));
 await page.click('#send');await page.waitForSelector('.message.answer');
 assert.deepEqual(calls.find(x=>x.path==='api/tasks').data.defaultEffort.sort(),['antigravity','workbuddy']);
 assert.equal(calls.filter(x=>x.path==='api/settings').length,0);
});
test('团队输入邮箱地址不应改变主助手和分工顺序',async t=>{
 const {page,calls}=await fixture(t);
 await page.click('#parallel-starter');
 await page.fill('#prompt','制作一个预约页面，示例邮箱 hello@workbuddy.example');
 await page.click('#send');await page.waitForSelector('.message.answer');
 assert.deepEqual(calls.find(x=>x.path==='api/tasks').data.agents,['codex','antigravity','workbuddy']);
});
test('Codex 历史设置有前缀时仍可使用已验证的档位，且动态 ultra 档位不以 max 冒充',async t=>{
 const {page,calls}=await fixture(t,[],async({state,path})=>{
   if(path==='api/state'){
     state.capabilities={codex:{'gpt-6.3-astra':['low','medium','high','xhigh','max','ultra']}};
     if(!state.settings.models){
       state.settings.models={codex:'codex/gpt-6.3-astra'};state.settings.efforts={codex:'high'};
     }
   }
   return false;
 });
 assert.ok(await page.isEnabled('#send'));
 const option=page.locator('select.effort-select[data-agent="codex"] option[value="high"]');
 assert.equal(await option.count(),1);assert.equal(await option.isDisabled(),false);
 const ultra=page.locator('select.effort-select[data-agent="codex"] option[value="ultra"]');
 assert.equal(await ultra.count(),1);assert.equal(await ultra.isDisabled(),false);
 await page.locator('#model-config summary').click();
 const save=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.status()===200);
 await page.selectOption('select.effort-select[data-agent="codex"]','ultra');
 await save;
 const saved=calls.findLast(c=>c.path==='api/settings')?.data;
 assert.equal(saved?.efforts?.codex,'ultra');
 assert.match(await page.innerText('#model-summary'),/极致/);
 await page.reload();await page.waitForSelector('#roster button:not(:disabled)');
 assert.equal(await page.inputValue('select.effort-select[data-agent="codex"]'),'ultra');
});

test('首页按 connections 实际返回展示单或双窗口剩余额度，缺失不虚构且无推荐卡片', async t => {
 const {page,shot}=await fixture(t,[],async({state,path})=>{
   if(path==='api/state'){
     state.connections={
       antigravity:{status:'可用',at:Date.now(),windows:[
         {group:'Gemini Models',window:'5h limit',remaining:100,reset:'2026-12-29T17:00:00.000Z'},
         {group:'Gemini Models',window:'Weekly limit',remaining:86,reset:'2027-01-04T00:00:00.000Z'},
         {group:'Claude and GPT models',window:'5h limit',remaining:100,reset:null}
       ]},
       codex:{status:'可用',at:Date.now(),windows:[
         {group:'codex',window:'5h',remaining:64,reset:'2026-12-29T16:30:00.000Z'}
       ]},
       workbuddy:{status:'已安装 · 待实测',windows:[],reason:'CLI 无可靠余额查询'}
     };
   }
   return false;
 });
 assert.equal(await page.locator('#samples').count(),0);
 const groups=page.locator('#home-quota-groups .quota-group');
 assert.equal(await groups.count(),3);
 assert.equal(await groups.nth(0).locator('.quota-row').count(),2);
 assert.equal(await groups.nth(1).locator('.quota-row').count(),1);
 assert.equal(await groups.nth(2).locator('.quota-row').count(),1);
 const text=await page.innerText('#home-quota');
 assert.match(text,/Gemini Models/);assert.match(text,/Weekly limit/);assert.match(text,/剩余 86%/);
 assert.match(text,/Claude and GPT models/);assert.match(text,/Codex/);assert.match(text,/剩余 64%/);
 assert.match(await page.innerText('#home-quota-notes'),/WorkBuddy/);
  assert.match(await page.innerText('#home-quota-notes'),/未返回额度/);
 await shot('home-quota');
});
test('聊天中展示真实成果的图片来源及下载按钮，不为纯元数据提供死链接',async t=>{
 const {page}=await fixture(t,[task('img','图片任务',{artifacts:[{name:'pic.png',url:'api/artifact/img/1',origin:'codex-session',mime:'image/png'},{name:'远程结果.png'}]})],async({path,route})=>{
  if(path!=='api/artifact/img/1')return false;
  await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Xh8AAAAASUVORK5CYII=','base64')});return true;
 });
 await page.click('[data-task="img"]');await page.waitForSelector('#artifacts .artifact');
 assert.match(await page.innerText('#artifacts'),/生图原件/);
 assert.equal(await page.locator('#artifacts button').count(),1);
 const dl=page.waitForEvent('download');await page.locator('#artifacts button').click();assert.equal((await dl).suggestedFilename(),'pic.png');
});

test('图片预览异步回填时保留用户上滚的位置，仍在底部才跟进预览',async t=>{
 const text=Array.from({length:68},(_,i)=>'预约记录 '+(i+1)+'，逐条核对。').join('\n\n');
 const {page}=await fixture(t,[task('preview','核对预约记录',{messages:[{kind:'answer',author:'codex',text,at:now}]})],async({path,route})=>{
   if(!path.startsWith('api/artifact/preview/'))return false;
   await route.fulfill({contentType:'image/png',path:join(root,'icons','agent-desk.png')});return true;
 });
 await page.click('[data-task="preview"]');await page.waitForSelector('#transcript .answer');
 for(const width of [390,1440]){
   await page.setViewportSize({width,height:width===390?765:900});
   for(const read of [true,false]){
     const id=String(width)+'-'+Number(read);
     await page.evaluate(async({id,read})=>{
       const view=el('thread-scroll');
       releasePreviews();await new Promise(requestAnimationFrame);
       view.scrollTop=view.scrollHeight;
       window.previewReading={start:view.scrollTop};
       const watch=new MutationObserver(()=>{
         const img=el('artifacts').querySelector('img');
         if(!img)return;
         watch.disconnect();
         if(read)view.scrollTop=125;
         window.previewReading.before=view.scrollTop;
       });
       watch.observe(el('artifacts'),{childList:true,subtree:true});
       showArtifacts({id:active,artifacts:[{name:'preview.png',url:'api/artifact/preview/'+id,mime:'image/png'}]});
       view.scrollTop=view.scrollHeight;
     },{id,read});
     await page.waitForFunction(()=>window.previewReading.before!=null&&el('artifacts').querySelector('img:not([hidden])')?.naturalWidth>0);
     const result=await page.evaluate(async()=>{
       await new Promise(requestAnimationFrame);
       return {...window.previewReading,after:el('thread-scroll').scrollTop,gap:bottomGap()};
     });
     assert.ok(result.start>600,JSON.stringify(result));
     if(read){assert.equal(result.before,125);assert.equal(result.after,125,JSON.stringify({width,...result}));}
     else assert.ok(Math.abs(result.gap)<=1,JSON.stringify({width,...result}));
   }
 }
});

test('Quick examples protect existing drafts and reload stores draft text only and never persists attachments', async t => {
  const {page} = await fixture(t);
  assert.equal(await page.locator('#samples').count(), 0);
  await page.fill('#prompt','先保留这段需求。');
  await page.locator('#attachment-picker').setInputFiles({name:'PRIVATE.txt',mimeType:'text/plain',buffer:Buffer.from('MY_SECRET_BYTES')});
  await page.click('#open-commands');
  await page.fill('#command-search','示例 编程');
  await page.locator('#command-results button').first().click();
  assert.match(await page.inputValue('#prompt'), /先保留这段需求/);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)), /PRIVATE|MY_SECRET_BYTES/);
  await page.reload();
  await page.waitForSelector('#roster button:not(:disabled)');
  assert.match(await page.inputValue('#prompt'), /先保留这段需求/);
  assert.equal(await page.locator('#draft-attachments li').count(),0);
});

test('Selecting only a project can continue a waiting task', async t => {
  const {page,calls} = await fixture(t,[task('a','检查当前工程',{status:'waiting',waitingFor:{question:'请补充工程'}})]);
  await page.click('#history [data-task="a"]');
  await page.click('#set-workspace');
  await page.evaluate(() => window.setAgentDeskWorkspace('C:\\Project'));
  await page.click('#send');
  await page.getByText('补充材料',{exact:true}).waitFor();
  assert.equal(calls.find(c=>c.path==='api/follow-up').data.workspace,'C:\\Project');
});

test('Delayed prompt import never writes to a different conversation', async t => {
  const {page} = await fixture(t,[task('a','我们的项目')]);
  await page.evaluate(() => { File.prototype.text = () => new Promise(resolve=>window.readDone = resolve); });
  await page.fill('#prompt','我的草稿。');
  await page.locator('#prompt-picker').setInputFiles({name:'需求.txt',mimeType:'text/plain',buffer:Buffer.from('资料')});
  await page.click('#history [data-task="a"]');
  await page.fill('#prompt','对话补充。');
  await page.evaluate(()=> window.readDone('资料'));
  assert.equal(await page.inputValue('#prompt'),'对话补充。');
  await page.click('#new');
  assert.match(await page.inputValue('#prompt'),/我的草稿。/);
  assert.match(await page.inputValue('#prompt'),/资料/);
});

test('Rapid preferences keep latest change, even across delayed responses', async t => {
  const first = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(()=>release.resolve());
  let count=0;
  const {page,state} = await fixture(t,[],async ({path})=>{
    if (path==='api/settings' && !count++) { first.resolve(); await release.promise; }
  });
  await page.locator('#auto').uncheck();
  await Promise.race([first.promise,AbortSignalTimeout(3000)]);
  await page.locator('#auto').check();
  await page.waitForTimeout(100);
  release.resolve();
  await page.waitForTimeout(400);
  assert.equal(state.settings.enabled,true);
  assert.equal(await page.isChecked('#auto'),true);
});
function AbortSignalTimeout(ms) {
  return new Promise((_,reject)=>setTimeout(()=>reject(new Error('Timed out waiting for the first preference request')),ms).unref());
}

test('附件交接：一键转交带上原图和补传文件，发送前可移除，不重复上传原件',async t=>{
 const item=task('pics','请核对图片',{attachments:[{id:'img',name:'image.png',size:72,mime:'image/png'}]});
 item.messages.unshift({kind:'user',text:'这是文件夹',attachments:[{id:'zip',name:'示例.zip',size:820,mime:'application/zip'}]});
 const {page,calls}=await fixture(t,[item]);
 await page.click('[data-task="pics"]');
 await page.getByRole('button',{name:'→ Antigravity',exact:true}).click();
 assert.equal(await page.locator('#draft-attachments li').count(),2);
 assert.doesNotMatch(await page.inputValue('#prompt'),/附件未转发/);
 assert.ok(!calls.some(r=>r.path==='api/tasks'));
 await page.getByRole('button',{name:'移除 示例.zip'}).click();
 await page.click('#send');await page.waitForSelector('.message.answer');
 const sent=calls.find(c=>c.path==='api/tasks').data;
 assert.deepEqual(sent.agents,['antigravity']);
 assert.deepEqual(sent.attachments,[{sourceTask:'pics',attachmentId:'img'}]);
});
test('转交保留原始只读目标和补充，旧点名不阻断新接手人，邮件保持原样',async t=>{
 const item=task('blocked1','@Codex 排查我的工程，邮箱 hello@codex.example',{status:'blocked',workspace:'C:\\演示目录',
   messages:[{kind:'user',text:'只查构建入口'},{kind:'blocked',author:'codex',text:'缺少读取权限'}]});
 const {page,calls}=await fixture(t,[item]);
 await page.click('[data-task="blocked1"]');
 await page.waitForSelector('#manual');
 await page.selectOption('#manual','workbuddy');
 const text=await page.inputValue('#prompt');
 assert.match(text,/只查构建入口/);assert.match(text,/缺少读取权限/);
 assert.match(text,/hello@codex\.example/);assert.doesNotMatch(text,/@Codex /);
 assert.equal(await page.inputValue('#goal'),'answer');
 assert.equal(calls.filter(c=>c.path==='api/tasks').length,0);
 await page.click('#send');await page.waitForSelector('.message.answer');
 const body=calls.find(c=>c.path==='api/tasks').data;
 assert.deepEqual(body.agents,['workbuddy']);assert.equal(body.goal,'answer');assert.equal(body.workspace,item.workspace);
});
test('快速操作如实区分原团队继续与单人转交，不在归档记录上提供续聊',async t=>{
 const item=task('tm1','做个课表',{goal:'project',agents:['codex','antigravity']});
 const {page,calls}=await fixture(t,[item,task('arch1','旧课表',{archived:true})]);
 await page.click('[data-task="tm1"]');await page.waitForSelector('#transcript .message.answer');
 await page.click('#open-commands');
 const commands=()=>page.innerText('#command-results');
 assert.match(await commands(),/继续当前任务 · 原团队/);
 assert.doesNotMatch(await commands(),/继续当前任务 · Antigravity/);
 await page.getByText('转交到新对话 · Antigravity',{exact:true}).click();
 assert.equal(await page.getAttribute('#roster [data-agent=antigravity]','aria-pressed'),'true');
 assert.match(await page.inputValue('#prompt'),/已核对/);
 assert.equal(calls.filter(c=>c.path==='api/tasks').length,0);
 await page.click('[data-shelf="archive"]');await page.click('[data-task="arch1"]');
 await page.waitForSelector('#archive-banner');await page.click('#open-commands');
 assert.doesNotMatch(await commands(),/继续当前任务/);
});
test('桌面快速操作能打开固定的离线实测，浏览器不会自动触发客户端',async t=>{
 const {page,calls}=await fixture(t);
 await page.addInitScript(()=>{window.sent=[];Object.defineProperty(window.chrome,'webview',{value:{postMessage:x=>window.sent.push(x)}})});
 await page.reload();await page.waitForSelector('#roster [data-agent=codex]');
 await page.click('#open-commands');await page.fill('#command-search','实测');
 await page.getByRole('button',{name:/并行实测/}).click();
 assert.deepEqual(await page.evaluate(()=>window.sent.filter(x=>x==='open-comparison')),['open-comparison']);
 assert.equal(calls.filter(c=>c.path==='api/tasks').length,0);
});
test('History, pin, rename, archive, recycle, restore and message branch', async t => {
  const {page,calls,shot} = await fixture(t,[task('a','核对构建脚本'),task('b','整理课堂笔记',{agents:['workbuddy']})]);
  const menu = async (id,action) => {
    await page.click('[data-options="'+id+'"]');
    await page.click('#chat-menu [data-action="'+action+'"]');
  };
  await menu('b','pin');
  await page.getByRole('heading',{name:'置顶'}).waitFor();
  await menu('b','rename');
  await page.fill('#chat-title-input','期末复习');
  await page.click('#chat-confirm');
  await page.locator('#history').getByText('期末复习',{exact:true}).waitFor();
  await menu('b','archive');
  await page.click('[data-shelf="archive"]');
  await menu('b','unarchive');
  await page.click('[data-shelf="current"]');
  await menu('b','delete');
  await page.click('#chat-confirm');
  await page.click('[data-shelf="trash"]');
  await menu('b','restore');
  await page.click('[data-shelf="current"]');
  await page.click('#history [data-task="a"]');
  await page.locator('#transcript [data-branch-index="1"]').click();
  await page.waitForFunction(()=> document.querySelector('#subtitle').textContent.includes('已暂停'));
  assert.equal(calls.find(c=>c.data?.action==='branch').data.index,1);
  await shot('branch');
  await page.fill('#filter-history','期末');
  assert.equal(await page.locator('#history [data-task]').count(),1);
});

test('Parallel mode previews assignments and sends mutually compatible flags', async t => {
  const {page,calls,shot} = await fixture(t);
  await page.selectOption('#participation','team');
  await page.selectOption('#goal','project');
  await page.click('#roster [data-agent=antigravity]');
  await page.click('#roster [data-agent=workbuddy]');
  await page.check('#parallel');
  await page.fill('#parallel-plan','Codex 负责前端，WorkBuddy 负责文档，Antigravity 负责交互。');
  await page.fill('#prompt','做一个新工具');
  await shot('parallel');
  await page.click('#send');
  await page.waitForSelector('.message.answer');
  const data = calls.find(c=>c.path==='api/tasks').data;
  assert.equal(data.parallel,true);
  assert.equal(data.delegate,false);
  assert.match(data.prompt,/负责前端/);
  assert.equal(data.agents.length,3);
});

test('一键分工不会自动开全局协作，文件重名时本机即拦截，三人快速检查按三份文件清单发出',async t=>{
 const {page,calls,shot}=await fixture(t);
 await page.fill('#prompt','写一个离线看板');
 await page.click('#parallel-starter');
 assert.equal(await page.inputValue('#prompt'),'写一个离线看板');
 assert.equal(await page.isChecked('#local-check'),true);
 assert.equal(calls.filter(x=>x.path==='api/settings').length,0);
 await page.locator('#module-scope summary').click();
 await page.fill('#module-workbuddy','ENGINE.js');
 assert.ok(await page.isDisabled('#send'));
 assert.match(await page.innerText('#module-feedback'),/冲突|重复/);
 await page.fill('#module-workbuddy','storage.js、README.md');
 await shot('module-editor');
 await page.click('#send');await page.waitForSelector('.message.answer');
 const data=calls.find(x=>x.path==='api/tasks').data;
 assert.equal(data.localCheck,true);assert.equal(data.parallel,true);
 assert.deepEqual(data.modules.find(m=>m.agent==='antigravity').files,['index.html','style.css','app.js']);
 assert.deepEqual(data.modules.find(m=>m.agent==='workbuddy').files,['storage.js','README.md']);
  assert.match(data.prompt,/DeskLogic/);assert.match(data.prompt,/DeskStore/);
});
test('网页共享接口可编辑，新对话有选定目录时不强加模板',async t=>{
 const {page,calls}=await fixture(t);
 await page.fill('#prompt','做一个离线看板');
 await page.click('#parallel-starter');
 await page.locator('#module-scope summary').click();
 assert.match(await page.inputValue('#web-contract'),/DeskLogic/);
 await page.fill('#web-contract','约定 window.MyBoard.load()');
 await page.click('#send');await page.waitForSelector('.message.answer');
 const body=calls.find(x=>x.path==='api/tasks').data;
 assert.match(body.prompt,/window.MyBoard/);assert.doesNotMatch(body.prompt,/DeskLogic/);
 await page.click('#new');await page.click('#set-workspace');
 await page.evaluate(()=>window.setAgentDeskWorkspace('C:\\Examples\\Demo'));
 await page.fill('#prompt','按项目现有接口开发');await page.click('#parallel-starter');
 assert.equal(await page.inputValue('#web-contract'),'');
});
test('带标签的目录能进入预检，工程压缩包在导入和仅作参考间清楚切换',async t=>{
 const {page}=await fixture(t);
 await page.fill('#prompt','检查当前工程\n项目目录：C:\\工程 示例');
 assert.ok(await page.isHidden('#source-needed'));
 await page.selectOption('#goal','project');
 await page.locator('#attachment-picker').setInputFiles({name:'校园.zip',mimeType:'application/zip',buffer:Buffer.from('test')});
 assert.match(await page.innerText('#archive-hint'),/独立|可编辑/);
 await page.click('#set-workspace');await page.evaluate(()=>window.setAgentDeskWorkspace('C:\\Examples\\Demo'));
 assert.match(await page.innerText('#archive-hint'),/参考/);
 await page.click('#unset-workspace');assert.match(await page.innerText('#archive-hint'),/可编辑/);
});
test('归档对话只读，取消归档才可继续，来源识别接纳整行的 Windows 路径',async t=>{
 const {page}=await fixture(t,[task('a','只读存档',{archived:true,status:'paused'})]);
 await page.click('[data-shelf="archive"]');await page.click('[data-task="a"]');
 await page.locator('#unarchive-active').waitFor();assert.ok(await page.isHidden('#composer'));assert.ok(await page.isHidden('#retry-in-place'));
 await page.click('#unarchive-active');await page.waitForSelector('#composer');
 await page.click('#new');
 await page.fill('#prompt','检查当前工程\nC:\\我的资料\\新建 文件夹');
 assert.ok(await page.isHidden('#source-needed'));
});
test('失败模块展示暂存文件，继续前单独确认追加次数，不改全局设置',async t=>{
 const a=task('a','开发页面',{status:'blocked',extraNeeded:1,parallel:true,agents:['codex','antigravity','workbuddy'],
  modules:[{agent:'codex',files:['engine.js'],status:'saved'},{agent:'workbuddy',files:[],status:'blocked'}],
  savedModules:['codex'],limit:2,used:2});
 const {page,calls}=await fixture(t,[a],async({route,path})=>{
  if(path!=='api/resume')return false;
  await route.fulfill({json:{...a,status:'running',revision:3}});return true;
 });
 await page.click('[data-task="a"]');
 await page.locator('#modules button').waitFor();
 assert.match(await page.innerText('#modules'),/已暂存/);
 assert.match(await page.innerText('#retry-in-place'),/追加 1 次/);
 await page.click('#retry-in-place');await page.click('#chat-cancel');
 assert.ok(!calls.find(x=>x.path==='api/resume'));
 await page.click('#retry-in-place');await page.click('#chat-confirm');
 await page.waitForFunction(()=>document.querySelector('#retry-in-place').hidden);
 await page.evaluate(()=>refresh());
 assert.ok(await page.isHidden('#retry-in-place'),'stale polling must not restore a blocked pre-resume view');
 assert.equal(calls.filter(x=>x.path==='api/resume').length,1);
 assert.equal(calls.find(x=>x.path==='api/resume').data.extra,1);
 assert.equal(calls.filter(x=>x.path==='api/settings').length,0);
});
test('已发送附件不会从新对话草稿复活，来源有缺口时可识别',async t=>{
 const {page}=await fixture(t,[],async({path,route})=>{
  if(path!=='api/usage-summary')return false;
  await route.fulfill({json:{state:'ready',sources:{codex:{state:'partial'},agy:{state:'missing'}},bySource:{codex:{tokens:370},agy:{tokens:0}}}});
  return true;
 });
 await page.locator('#attachment-picker').setInputFiles({name:'示例.txt',mimeType:'text/plain',buffer:Buffer.from('演示')});
 await page.fill('#prompt','总结文件');await page.click('#send');await page.waitForSelector('.message.answer');
 await page.click('#new');assert.equal(await page.locator('#draft-attachments li').count(),0);
 assert.match(await page.innerText('#usage-summary'),/部分/);
 assert.match(await page.innerText('#usage-summary'),/不可用|未找到/);
});
test('小桌面展开共享接口后底部发送按钮仍在视野内，不需上下找',async t=>{
 const {page,shot}=await fixture(t);
 await page.fill('#prompt','制作活动工作台');await page.click('#parallel-starter');
 await page.locator('#module-scope summary').click();
 for(const [width,height] of [[1280,720],[970,610],[1366,768]]){
   await page.setViewportSize({width,height});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const box=await page.locator('#send').boundingBox();
   assert.ok(box.y>=0&&box.y+box.height<=height,JSON.stringify({width,height,box}));
   assert.equal(await page.locator('#composer').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 }
 await shot('compact-plan');
});
test('未发送的并行方案在查看历史后可以原样继续，旧会话不会继承新对话的分工',async t=>{
 const {page}=await fixture(t,[task('before','过去的一条')]);
 await page.fill('#prompt','后台离线看板');await page.click('#parallel-starter');
 await page.fill('#parallel-plan','各自核对接口');await page.click('[data-task="before"]');
 assert.equal(await page.isHidden('#parallel-fields'),true);
 await page.click('#new');assert.equal(await page.isChecked('#parallel'),true);
 assert.equal(await page.inputValue('#parallel-plan'),'各自核对接口');
 assert.equal(await page.inputValue('#prompt'),'后台离线看板');
});
test('Stable scroll, history and readable controls in narrow and dark layouts', async t => {
  const long = task('a','分析数据清洗流程',{title:'分析数据清洗流程',messages:[
    {kind:'answer',author:'codex',text:'## 已完成处理\n\n'+ '我检查了每条记录的日期和编号。\n\n'.repeat(30),at:now,model:'示例模型'},
    {kind:'user',text:'再帮我列一下异常项。',at:now},
    {kind:'answer',author:'codex',text:'复核完成，共 **3** 条异常项。详情已附在表格中。',at:now,model:'示例模型'}
  ]});
  const {page,shot} = await fixture(t,[long,task('b','为课程表设计移动端布局',{agents:['antigravity']}),task('c','生成销售周报',{agents:['workbuddy'],status:'waiting'})]);
  await page.click('#history [data-task="a"]');
  await page.waitForSelector('#transcript .answer');
  await page.waitForTimeout(180);
  for (const [width,height] of [[1280,720],[854,900],[470,680]]) {
    await page.setViewportSize({width,height});
    const bounds = await page.locator('#prompt').boundingBox();
    assert.ok(bounds && bounds.y >= 0 && bounds.y+bounds.height <=height, 'Prompt must stay in viewport at '+width);
    assert.equal(await page.evaluate(()=>document.querySelector('.desk-nav').scrollWidth<=document.body.clientWidth),true);
    await shot('thread-'+width);
  }
  await page.setViewportSize({width:1280,height:720});
  await page.selectOption('#desk-theme','starlight');
  await shot('dark');
});

test('额外授权展示实际命令，不执行 HTML，默认不批准并只提交一次',async t=>{
 let resolved=false;
 const command='node build.js && echo "<img src=x onerror=alert(1)>"';
 const {page,calls}=await fixture(t,[],async({path,data,route,state})=>{
   if(path==='api/state')state.pendingPermissions=resolved?[]:[{id:'grant',taskId:'test',agent:'antigravity',workspace:'C:\\workspace',kind:'execute',action:command,expiresAt:Date.now()+120000}];
   if(path==='api/permission'){resolved=true;await route.fulfill({json:{ok:true}});return true}
 });
 const approval=page.locator('#desk-approval');
 assert.equal(await approval.locator('pre').textContent(),command);
 assert.equal(await approval.locator('img').count(),0);
 assert.ok((await approval.innerText()).includes('C:\\workspace'));
 assert.equal(calls.filter(x=>x.path==='api/permission').length,0);
 await page.setViewportSize({width:360,height:640});
 assert.ok(await approval.evaluate(e=>e.getBoundingClientRect().width<=innerWidth&&e.scrollWidth<=e.clientWidth+1));
 await approval.getByRole('button',{name:'仅允许这一次'}).click();
 await approval.waitFor({state:'hidden'});
 assert.deepEqual(calls.filter(x=>x.path==='api/permission').map(x=>x.data),[{id:'grant',taskId:'test',allow:true}]);
});

test('只有参考图时保留草稿并阻止误发，可一键选择只读分析或补充工程',async t=>{
 const {page,calls}=await fixture(t);
 const upload=()=>page.locator('#attachment-picker').setInputFiles({name:'示意.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
 const prompt='对这个协助台的前端进行全面优化';
 await upload();await page.fill('#prompt',prompt);await page.click('#send');
 assert.equal(calls.filter(c=>c.path==='api/tasks').length,0);
 assert.match(await page.innerText('#source-needed'),/截图|参考图/);
 assert.equal(await page.inputValue('#prompt'),prompt);
 await page.click('#source-advice');
 assert.equal(await page.inputValue('#goal'),'answer');await page.click('#send');
 await page.waitForSelector('.message.answer');
 const first=calls.find(x=>x.path==='api/tasks').data;assert.equal(first.attachments.length,1);assert.equal(first.goal,'answer');
 await page.click('#new');await page.selectOption('#goal','execute');await upload();await page.fill('#prompt',prompt);
 await page.locator('#source-project').click();await page.evaluate(()=>window.setAgentDeskWorkspace('C:\\Examples\\Demo'));
 assert.ok(await page.isHidden('#source-needed'));await page.click('#send');
 await page.waitForSelector('.message.answer');
 const next=calls.filter(x=>x.path==='api/tasks').at(-1).data;
 assert.equal(next.workspace,'C:\\Examples\\Demo');assert.equal(next.attachments.length,1);
});
test('压缩包与截图一起发送也可以一键创建可编辑副本',async t=>{
 const {page,calls}=await fixture(t);
 await page.locator('#attachment-picker').setInputFiles([
  {name:'代码.zip',mimeType:'application/zip',buffer:Buffer.from('z')},{name:'参考.png',mimeType:'image/png',buffer:Buffer.from('f')}]);
 await page.fill('#prompt','优化已有项目的前端');await page.click('#archive-copy');
 assert.equal(await page.inputValue('#goal'),'project');assert.match(await page.innerText('#archive-hint'),/独立|可编辑/);
 assert.ok(await page.isHidden('#source-needed'));await page.click('#send');await page.waitForSelector('.message.answer');
 const sent=calls.find(x=>x.path==='api/tasks').data;assert.equal(sent.goal,'project');assert.equal(sent.attachments.length,2);
});

test('指定团队只看图分析时明确改用已选主助手，保留草稿与截图',async t=>{
 const {page,calls}=await fixture(t);
 await page.locator('#roster [data-agent="antigravity"]').click();
 await page.selectOption('#participation','team');
 await page.locator('#roster [data-agent="codex"]').click();
 await page.locator('#attachment-picker').setInputFiles({name:'图.png',mimeType:'image/png',buffer:Buffer.from('demo')});
 await page.fill('#prompt','帮我优化当前网站的首页');
 await page.locator('#source-advice').click();
 assert.equal(await page.inputValue('#participation'),'solo');
 assert.equal(await page.inputValue('#goal'),'answer');
 await page.click('#send');await page.waitForSelector('.message.answer');
 const sent=calls.find(x=>x.path==='api/tasks').data;
 assert.deepEqual(sent.agents,['antigravity']);assert.equal(sent.attachments.length,1);assert.equal(sent.prompt,'帮我优化当前网站的首页');
});

test('首页主题独立于用量页，深浅色均可读且 720p 第一屏完整显示三组额度',async t=>{
 const {page}=await fixture(t,[],async({state,path})=>{
  if(path==='api/state'){
   const make=(group,window,remaining)=>({group,window,remaining,reset:'2027-01-04T00:00:00.000Z'});
   state.connections.codex.windows=[make('codex','周',72)];
   state.connections.antigravity.windows=[make('Gemini Models','weekly',90),make('Gemini Models','5h',62),make('Claude and GPT models','weekly',100),make('Claude and GPT models','5h',100)];
  }
 });
 await page.locator('.quota-ring').first().waitFor();
 const check=async theme=>{
   const view=await page.evaluate(()=>{
     const lum=s=>{
       const rgb=s.match(/[\d.]+/g).slice(0,3).map(x=>Number(x)/255).map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4));
       return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
     };
     const cell=document.querySelector('.quota-pct'),group=cell.closest('.quota-group');
     const fg=lum(getComputedStyle(cell).color),bg=lum(getComputedStyle(group).backgroundColor);
     return {scheme:document.documentElement.dataset.deskScheme,contrast:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05),
       fits:Array.from(document.querySelectorAll('#home-quota .quota-group')).every(c=>c.getBoundingClientRect().bottom<=innerHeight+1),
       labels:Array.from(document.querySelectorAll('.quota-window-name')).every(el=>el.scrollWidth<=el.clientWidth+1)};
   });
   assert.equal(view.scheme,theme);
   assert.ok(view.contrast>=4.5,JSON.stringify(view));assert.ok(view.fits,JSON.stringify(view));assert.ok(view.labels,JSON.stringify(view));
 };
 await check('light');
 await page.selectOption('#desk-theme','starlight');await check('dark');
 await page.locator('[data-theme-filter]').evaluate(e=>{e.value='light';e.dispatchEvent(new Event('change',{bubbles:true}))});
 await check('dark');await page.selectOption('#desk-theme','lake');await check('light');
});

test('小窗能打开、操作和收起模型弹窗，关闭与推理档位不越过可视区域',async t=>{
  const {page}=await fixture(t);
  for(const [width,height] of [[800,600],[360,640],[1280,720]]){
    await page.setViewportSize({width,height});
    await page.locator('#model-config summary').click();
    const bounds=await page.locator('.model-pop').evaluate(async pop=>{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const animations=pop.getAnimations();
      for(const a of animations){a.pause();a.currentTime=0}
      const box=pop.getBoundingClientRect();
      for(const a of animations)a.play();
      return {x:box.left+box.width/2,y:box.top+box.height/2};
    });
    assert.ok(Math.abs(bounds.x-width/2)<2&&Math.abs(bounds.y-height/2)<2,JSON.stringify({width,height,bounds}));
    for(const selector of ['#close-models','.model-pop','.effort-select']){
      const box=await page.locator(selector).first().boundingBox();
      assert.ok(box&&box.x>=-1&&box.x+box.width<=width+1&&box.y>=-1&&box.y<height,JSON.stringify({selector,width,height,box}));
    }
    await page.click('#close-models');
    assert.equal(await page.locator('#model-config').evaluate(e=>e.open),false);
  }
});

test('首次打开用量分析跟随主界面的深浅，之后保留单独偏好',async t=>{
  const {page}=await fixture(t);
  await page.waitForSelector('[data-theme-filter]',{state:'attached'});
  assert.equal(await page.inputValue('[data-theme-filter]'),'light');
  await page.evaluate(()=>localStorage.setItem('agent-desk:room-theme-v2','starlight'));
  await page.reload();await page.waitForSelector('[data-theme-filter]',{state:'attached'});
  assert.equal(await page.inputValue('[data-theme-filter]'),'dark');
  await page.locator('[data-theme-filter]').evaluate(e=>{e.value='light';e.dispatchEvent(new Event('change',{bubbles:true}))});
  await page.reload();await page.waitForSelector('[data-theme-filter]',{state:'attached'});
  assert.equal(await page.inputValue('[data-theme-filter]'),'light');
  assert.equal(await page.inputValue('#desk-theme'),'starlight');
});

test('助手权限独立编辑、取消、保存、刷新；停用名单与执行条件联动',async t=>{
  const {page,calls,state,shot}=await fixture(t);
  await page.click('#access-button');
  const select=a=>page.locator('#access-dialog [data-access-agent="'+a+'"]');
  await select('antigravity').selectOption('off');
  await page.keyboard.press('Escape');
  assert.equal(calls.filter(c=>c.path==='api/access').length,0);
  await page.click('#access-button');
  assert.equal(await select('antigravity').inputValue(),'workspace');
  await select('antigravity').selectOption('off');
  await select('codex').selectOption('read');
  assert.equal(await select('workbuddy').inputValue(),'workspace');
  await shot('access-wide');
  await page.setViewportSize({width:380,height:700});
  await shot('access-narrow');
  assert.ok(await page.locator('#access-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().width<innerWidth));
  await page.click('#save-access');
  await page.waitForSelector('#access-dialog',{state:'hidden'});
  assert.deepEqual(state.settings.access,{codex:'read',workbuddy:'workspace',antigravity:'off'});
  assert.equal(calls.filter(c=>c.path==='api/access').length,1);
  await page.reload();
  await page.waitForSelector('#roster [data-agent="codex"]:not(:disabled)');
  assert.ok(await page.isDisabled('#roster [data-agent="antigravity"]'));
  assert.match(await page.locator('#roster [data-agent="codex"]').getAttribute('title'),/只读/);
  assert.ok(await page.isDisabled('#parallel-starter'));
  assert.ok(await page.isDisabled('#generate-image'));
  await page.selectOption('#participation','smart');
  assert.equal(await page.getAttribute('#roster [data-agent="antigravity"]','aria-pressed'),'false');
});
test('助手权限写入失败保留草稿且不虚报成功',async t=>{
  const {page}=await fixture(t,[],async({path,route})=>{
    if(path==='api/access'){await route.fulfill({status:409,json:{error:'仍在参与任务'}});return true}
  });
  await page.click('#access-button');
  await page.selectOption('[data-access-agent=codex]','off');
  await page.click('#save-access');
  await page.waitForSelector('#access-error:not([hidden])');
  assert.match(await page.innerText('#access-error'),/仍在参与任务/);
  assert.equal(await page.inputValue('[data-access-agent=codex]'),'off');
  assert.ok(await page.isEnabled('#roster [data-agent="codex"]'));
});
test('评估协作台会在发送前显示实际范围，没有目录也不要求另传项目',async t=>{
  const {page,calls}=await fixture(t);
  await page.selectOption('#participation','smart');
  await page.selectOption('#goal','project');
  await page.fill('#prompt','看看这个协作台还有哪些地方需要优化，可以从不同角度看');
  await page.waitForSelector('#review-hint:not([hidden])');
  assert.match(await page.innerText('#review-hint'),/只读.*源码/);
  assert.equal(await page.isVisible('#source-needed'),false);
  await page.click('#send');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='');
  const call=calls.find(c=>c.path==='api/tasks');
  assert.ok(call);assert.equal(call.data.workspace,undefined);assert.equal(call.data.network,false);
});

test('旧会话评估分开列出本轮和历史，保留早期未采纳消耗，终态不误报旧错误',async t=>{
  const items=[
    {id:'p0',role:'专员',agent:'antigravity',status:'rejected',started:100,ended:990,error:'原咨询失败',events:[],usage:{total:100,cache:5}},
    ...['workbuddy','codex','antigravity'].map((agent,i)=>({id:'a'+i,agent,role:'只读评估',access:'read',status:'done',started:2000+i*50,ended:4000,events:[],usage:{total:50,cache:10}}))
  ];
  const data=task('r1','已有评估',{agents:['workbuddy','codex','antigravity'],status:'done',deskReview:true,evidenceStart:1,runs:items,tokens:250,
    messages:[{kind:'peerError',author:'antigravity',text:'失败旧记录',at:now},{kind:'answer',author:'workbuddy',text:'评估通过',at:now,systemReport:'只读评估 · 本机汇总'}]});
  const {page}=await fixture(t,[data]);
  await page.click('#history [data-task="r1"]');await page.click('#jump-team');
  await page.waitForSelector('#team-insights[open] #team-round:not([hidden])');
  const text=await page.innerText('#team-round');
  assert.match(text,/本轮.*3 次调用.*150 Token/);
  assert.match(text,/三人同时 1.9 秒/);
  assert.match(await page.innerText('#team-tokens'),/250 Token/);
  assert.match(await page.innerText('#team-loss'),/未采纳.*100 Token/);
  assert.equal(await page.getAttribute('#connections [data-agent="antigravity"]','data-ring'),'done');
  assert.doesNotMatch(await page.innerText('#route-status'),/失败/);
});
test('主助手和两位专员都在执行时，顶栏与进度同时显示三位参与者',async t=>{
  const agents=['workbuddy','codex','antigravity'];
  const r=task('r2','检查运行人数',{agents,status:'running',activeAgent:'workbuddy',activeMembers:['codex','antigravity'],phase:'并行分工',
    runs:agents.map((agent,i)=>({agent,id:'b'+i,status:'running',role:i?'专员':'主助手整合',started:Date.now()-1000,events:[]}))});
  const {page}=await fixture(t,[r]);await page.click('#history [data-task="r2"]');
  await page.waitForSelector('#task-progress-title');
  const line=await page.innerText('#task-progress-title');
  for(const name of ['WorkBuddy','Codex','Antigravity'])assert.ok(line.includes(name),line);
  assert.equal(await page.locator('#connections [data-ring="running"]').count(),3);
});

test('精确用量在详情保留千分位，本轮、累计、缓存和未采纳均可与账本逐个核对',async t=>{
  const agents=['workbuddy','codex','antigravity'];
  const samples=[
    ['codex','done',22095,16000],['workbuddy','stopped',1400000,1280000],
    ['antigravity','rejected',1394716,1273472],
    ['workbuddy','done',12148,2560],['codex','done',12113,6656],['antigravity','done',52781,0]
  ];
  const runs=samples.map(([agent,status,total,cache],i)=>({
    id:'x'+i,agent,status,role:'评估',events:[],started:i*1000,ended:i*1000+500,usage:{total,cache}
  }));
  const data=task('precise','显示完整用量',{agents,deskReview:true,roundStart:3,runs,tokens:2893853});
  const {page}=await fixture(t,[data]);
  await page.click('#history [data-task="precise"]');
  await page.click('#jump-team');
  await page.waitForSelector('#team-insights[open] #team-round:not([hidden])');
  assert.match(await page.innerText('#team-round'),/本轮 3 次调用 · 77,042 Token/);
  assert.equal(await page.innerText('#team-tokens'),'已记录 2,893,853 Token · 覆盖 6/6 次 · 缓存读取 2,578,688 · 扣除缓存读取后 315,165');
  assert.match(await page.innerText('#team-loss'),/未采纳合计 2 次 · 2,794,716 Token 已计入上方/);
  assert.match(await page.innerText('#team-lines'),/1,412,148 Token/);
  await page.setViewportSize({width:360,height:740});
  assert.equal(await page.locator('#team-insights').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
});

test('自我开发专用入口无需目录，明确确认后仅提交目标与授权，取消不清除原草稿',async t=>{
  const {page,calls}=await fixture(t,[],async({path,route,tasks,state,data})=>{
    if(path==='api/state')state.selfUpdate={enabled:true,busy:false};
    if(path==='api/self-preview'){await route.fulfill({json:{decision:'ready',calls:1,agents:['antigravity'],files:['room.js'],autoInstall:false,summary:'仅留副本'}});return true}
    if(path!=='api/self-development')return false;
    const row=task('self1',data.prompt,{selfDev:true,agents:['codex','antigravity','workbuddy'],status:'running'});
    tasks.unshift(row);await route.fulfill({json:row});return true;
  });
  await page.fill('#prompt','优化协作台的快捷操作');
  await page.click('#self-start');
  assert.equal(await page.inputValue('#self-request'),'优化协作台的快捷操作');
  assert.equal(await page.isDisabled('#self-confirm'),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#prompt'),'优化协作台的快捷操作');
  await page.setViewportSize({width:370,height:690});
  await page.click('#self-start');await page.click('#self-preview');await page.check('#self-consent');
  assert.ok(await page.locator('#self-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight));
  await page.click('#self-confirm');await page.waitForSelector('#task-progress:not([hidden])');
  assert.deepEqual(calls.filter(c=>c.path==='api/self-development').map(c=>c.data),[{prompt:'优化协作台的快捷操作',confirm:true}]);
  assert.equal(await page.locator('#welcome-starters,.starter-chip').count(),0);
  assert.ok(!calls.some(c=>c.path==='api/tasks'));
  assert.equal(await page.isVisible('#pause'),false);
  assert.equal(await page.isVisible('#stop'),true);
});

test('开发补做只在新确认后提交，失效时不调用普通继续或重派全组',async t=>{
  const agents=['codex','antigravity','workbuddy'];
  const item=task('recover','修复任务视图',{agents,selfDev:true,status:'blocked',selfReusable:['workbuddy','codex'],savedModules:['codex']});
  const {page,calls}=await fixture(t,[item],async({path,state,route})=>{
    if(path==='api/state')state.selfUpdate={enabled:true,busy:false};
    if(path!=='api/self-development')return false;
    await route.fulfill({status:400,json:{error:'基线变化，未发起调用。'}});return true;
  });
  await page.click('#history [data-task="recover"]');
  await page.waitForSelector('#composer',{state:'hidden'});
  assert.equal(await page.isVisible('#resume'),false);
  assert.equal(await page.isVisible('#self-retry'),true);
  assert.match(await page.innerText('#self-retry'),/补做 1/);
  await page.click('#self-retry');
  assert.equal(await page.inputValue('#self-request'),item.prompt);
  assert.equal(await page.isEditable('#self-request'),false);
  assert.match(await page.innerText('#self-scope'),/仅调用 Antigravity/);
  assert.equal(await page.isEnabled('#self-confirm'),false);
  await page.check('#self-consent');await page.click('#self-confirm');await page.waitForSelector('#self-error');
  assert.match(await page.innerText('#self-error'),/未发起/);
  assert.deepEqual(calls.filter(c=>c.path==='api/self-development').map(c=>c.data),[{prompt:item.prompt,confirm:true,reuseFrom:item.id}]);
  assert.equal(calls.some(c=>['api/resume','api/tasks'].includes(c.path)),false);
  await page.click('#self-cancel');
  await page.click('#new');await page.click('#self-start');
  assert.ok(await page.isEditable('#self-request'));
  assert.equal(await page.isChecked('#self-consent'),false);
  assert.doesNotMatch(await page.innerText('#self-scope'),/仅调用/);
});
test('开发补做已齐的三份成果只重验且无新调用，查看历史保留独立权限入口',async t=>{
  const agents=['codex','antigravity','workbuddy'];
  const {page}=await fixture(t,[task('allready','检查交付',{agents,selfDev:true,status:'blocked',selfReusable:agents})]);
  await page.click('#history [data-task="allready"]');
  await page.waitForSelector('#composer',{state:'hidden'});
  assert.ok(await page.isVisible('#access-fallback'));
  await page.click('#access-fallback');await page.waitForSelector('#access-dialog[open]');
  await page.keyboard.press('Escape');
  await page.click('#self-retry');
  assert.match(await page.innerText('#self-scope'),/不调用助手/);
  assert.equal(await page.isChecked('#self-consent'),false);
});
test('模型选择先打字再直接点击候选、清除或默认，最终只保存点击值',async t=>{
  const {page,calls}=await fixture(t,[],async({path,state})=>{
    if(path==='api/state'){
      state.catalog={workbuddy:['a-model','b-model']};
      state.settings.models??={workbuddy:'a-model'};
    }
    return false;
  });
  await page.click('#model-config summary');
  const group=page.locator('.model-card[data-agent="workbuddy"]');
  const box=group.locator('input.model-input');
  await box.fill('typed-model');await group.getByRole('button',{name:'b-model',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('input.model-input[data-agent="workbuddy"]').value==='b-model');
  await box.fill('unused');await group.locator('.model-clear').click();
  await page.waitForFunction(()=>document.querySelector('input.model-input[data-agent="workbuddy"]').value==='');
  await group.getByRole('button',{name:'a-model',exact:true}).click();
  await box.fill('unused');const stored=page.waitForResponse(r=>r.url().endsWith('api/settings')&&r.request().postDataJSON().models.workbuddy==='');await group.getByRole('button',{name:'官方默认',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('input.model-input[data-agent="workbuddy"]').value==='');
  try{await stored}catch(error){
    throw new Error('模型提交顺序 '+JSON.stringify(calls.filter(c=>c.path==='api/settings').map(c=>c.data.models)),{cause:error});
  }
  assert.deepEqual(calls.filter(c=>c.path==='api/settings').map(c=>c.data.models.workbuddy),['b-model','','a-model','']);
});
test('模型设置失败在选择面板中提示，避免将未保存的模型当作成功',async t=>{
  const {page}=await fixture(t,[],async({path,state,route})=>{
    if(path==='api/state')state.catalog={workbuddy:['local-model']};
    if(path!=='api/settings')return false;
    await route.fulfill({status:400,json:{error:'该模型暂不可用。'}});return true;
  });
  await page.click('#model-config summary');
  await page.locator('.model-card[data-agent="workbuddy"] .model-option[title="local-model"]').click();
  await page.waitForSelector('#model-config[open] #model-error:not([hidden])');
  assert.match(await page.innerText('#model-error'),/暂不可用/);
});
test('模块卡区分允许文件与交付文件、补丁与直接修改，账本按内部子助手单列',async t=>{
  const agents=['codex','antigravity','workbuddy'];
  const runs=agents.map((agent,i)=>({id:'file'+i,agent,role:'并行开发',started:100+i,ended:1000+i,status:i===1?'failed':'done',
    events:i===2?[{type:'moduleReceipt',at:now,detail:'已按范围回读'}]:[],usage:{total:100,cache:80}}));
  runs[0].nestedUsage={included:true,total:50,cache:30,count:3};
  runs[1].usageSource='workspaceLedger';
  const item=task('saved-files','核对分别交付',{agents,runs,goal:'project',parallel:true,selfDev:true,status:'blocked',localCheck:true,
    savedModules:['codex','workbuddy'],tokens:350,
    modules:[{agent:'codex',status:'saved',files:['broker.mjs']},{agent:'antigravity',status:'blocked',files:['a.css','b.js','c.html'],error:'没有完整提交'},
      {agent:'workbuddy',status:'saved',files:['README.md','usage.mjs']}]});
  const {page}=await fixture(t,[item]);await page.click('#history [data-task="saved-files"]');
  await page.waitForSelector('#modules button');
  const rows=await page.locator('#modules > div').allTextContents();
  assert.match(rows[0],/直接修改.*已交付 1 个文件.*150 Token/);
  assert.match(rows[1],/补丁提交.*尚无交付.*范围 3 个文件/);
  assert.doesNotMatch(rows[1],/已交付 3/);
  assert.match(rows[2],/补丁回读.*已交付 2 个文件/);
  await page.click('#jump-team');
  assert.match(await page.innerText('#team-caption'),/三人同时/);
  assert.match(await page.innerText('#team-tokens'),/350 Token.*内部子助手 3 个.*50 Token/);
  assert.match(await page.textContent('#execution'),/唯一隔离目录与时段/);
  assert.doesNotMatch(await page.textContent('#team-cost'),/初检通过/);
});
test('接收模块代码的实时进度只显示字符数，工具失败不当成中止',async t=>{
  const agents=['codex','antigravity','workbuddy'];
  const events=[{type:'result',tool:'file_change'},{type:'progress',moduleBytes:80000,moduleChars:52813,detail:'受控内容不会出现在进度行'},{type:'toolError',tool:'Glob'}];
  const data=task('writing','并行改界面',{status:'running',agents,goal:'project',parallel:true,activeMembers:agents,phase:'并行开发',
    runs:agents.map((agent,i)=>({id:'live'+i,agent,status:'running',role:'并行开发',started:Date.now()-5000,events:[{...events[i],at:Date.now()}]}))});
  const {page}=await fixture(t,[data]);await page.click('#history [data-task="writing"]');
  await page.waitForSelector('#task-progress-title');
  const line=await page.innerText('#task-progress-detail');
  assert.match(line,/Codex.*文件变更.*Antigravity.*52,813 字符.*WorkBuddy.*Glob.*仍在运行/);
  assert.doesNotMatch(line,/受控内容|中止/);
});

test('一万条历史首屏按页，能定位最旧记录、归档和回收，按键翻页不丢焦点',async t=>{
 const tasks=Array.from({length:10000},(_,i)=>task('n'+i,'样本 '+i+(i===9999?' 皓月':''),{workspace:'C:/demo',pinned:i===198}));
 const {page}=await fixture(t,tasks);
 const count=()=>page.locator('#history .chat-row').count();
 assert.ok(await count()<=100);assert.equal(await page.locator('#history .chat-select').first().getAttribute('data-task'),'n198');
 await page.locator('#history-more').focus();await page.keyboard.press('Enter');
 assert.ok(await count()>=120&&await count()<=200);
 assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('chat-select')),true);
 await page.fill('#filter-history','皓月');assert.equal(await count(),1);
 await page.click('[data-task="n9999"]');
 await page.waitForFunction(()=>document.querySelector('#history [aria-current=true]')?.dataset.task==='n9999');
 await page.fill('#filter-history','');
 assert.ok(await count()<=100);
 assert.ok(await page.locator('#history [data-task="n9999"]').count()===1);
});
test('分支不静默重派，需选择独立实验或另行确认最新自我开发',async t=>{
 const item=task('fork','新窗口设计',{status:'paused',selfBranch:true,branchOf:'gone',agents:['codex','antigravity','workbuddy'],goal:'project',parallel:true});
 const {page,calls}=await fixture(t,[item],async({path,route})=>{
   if(path!=='api/resume')return false;
   await route.fulfill({json:{...item,status:'queued',revision:2,experiment:true}});return true;
 });
 await page.click('[data-task="fork"]');await page.waitForSelector('#experiment-banner');assert.equal(await page.innerText('#retry-in-place'),'独立实验…');
 await page.click('#retry-in-place');await page.waitForSelector('#chat-dialog[open]');
 assert.match(await page.textContent('#chat-dialog-hint'),/额度/);await page.click('#chat-cancel');
 assert.equal(calls.some(c=>c.path==='api/resume'),false);
 await page.click('#fork-latest');await page.waitForSelector('#self-dialog[open]');
 assert.equal(await page.inputValue('#self-request'),item.prompt);
 assert.equal(await page.isChecked('#self-consent'),false);await page.click('#self-cancel');
 await page.click('#retry-in-place');await page.click('#chat-confirm');
 await page.waitForFunction(()=>document.querySelector('#chat-dialog').open===false);
 const actions=calls.filter(c=>c.path==='api/resume');assert.equal(actions.length,1);
 assert.deepEqual(actions[0].data,{id:item.id,experiment:true,revision:1});
});

test('自我开发本机预检不派活，允许明确选人，局部变化撤回授权，诊断不能按回车提交',async t=>{
 const {page,calls}=await fixture(t,[],async({path,route,state,data})=>{
   if(path==='api/state')state.selfUpdate={enabled:true,busy:false,preflight:true};
   if(path==='api/self-preview'){
     const diagnosis=data.prompt.includes('建议');
     await route.fulfill({json:diagnosis?{decision:'diagnosis',calls:0,summary:'已核实 · 减少动态时动画数为 0'}:{decision:'ready',agents:data.agents||['workbuddy'],billable:data.agents||['workbuddy'],files:['hub.css'],calls:data.agents?.length||1,autoInstall:false,summary:'需人工核验',planId:'version-a'}});return true;
   }
   if(path==='api/self-development'){await route.fulfill({json:{decision:'satisfied',calls:0,summary:'已满足 · 无需重复安装'}});return true}
   return false;
 });
 await page.fill('#prompt','帮我给动效提建议');await page.click('#self-start');
 assert.ok(await page.isDisabled('#self-confirm'));await page.click('#self-preview');
 await page.waitForSelector('#self-scope[data-decision=diagnosis]');
 assert.match(await page.innerText('#self-scope'),/0 次/);
 assert.ok(await page.isDisabled('#self-confirm'));
 await page.locator('#self-form').evaluate(el=>el.requestSubmit());
 assert.equal(calls.filter(c=>c.path==='api/self-development').length,0);
 await page.fill('#self-request','改进用量标签');await page.click('#self-preview');
 await page.waitForSelector('#self-scope[data-decision=ready]');
 assert.match(await page.innerText('#self-scope'),/WorkBuddy/);assert.match(await page.innerText('#self-scope'),/hub\.css/);
 await page.check('#self-consent');assert.ok(await page.isEnabled('#self-confirm'));
 await page.check('#self-members input[value=antigravity]');
 assert.equal(await page.isChecked('#self-consent'),false);assert.ok(await page.isDisabled('#self-confirm'));
 await page.click('#self-preview');await page.waitForSelector('#self-scope[data-decision=ready]');
 assert.match(await page.innerText('#self-scope'),/Antigravity/);
 await page.check('#self-consent');await page.click('#self-confirm');
 await page.waitForSelector('#self-scope[data-decision=satisfied]');
 assert.ok(await page.isDisabled('#self-confirm'));
 assert.equal(await page.inputValue('#prompt'),'帮我给动效提建议');
 assert.deepEqual(calls.filter(c=>c.path==='api/self-development').map(c=>c.data),[{prompt:'改进用量标签',agents:['antigravity'],confirm:true,planId:'version-a'}]);
 await page.setViewportSize({width:375,height:700});
 assert.ok(await page.locator('#self-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight));
});
