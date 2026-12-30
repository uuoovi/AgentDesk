import {test} from 'node:test';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,writeFileSync,readFileSync,existsSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {serve} from './server.mjs';
import {inspectZip} from './attachment-zip.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.AGENT_DESK_PLAYWRIGHT||'playwright');
const files={
  codex:{'engine.js':'window.DeskLogic={initial:()=>({items:[{title:"模块合并成功"}]})};'},
  antigravity:{
    'index.html':'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>排班演示</title><link rel="stylesheet" href="style.css"><h1 id="title"></h1><script src="engine.js"></script><script src="storage.js"></script><script src="app.js"></script></html>',
    'style.css':'h1{color:teal}',
    'app.js':'document.querySelector("#title").textContent=window.DeskStore.load(window.DeskLogic.initial()).items[0].title;'
  },
  workbuddy:{'storage.js':'window.DeskStore={load:s=>s};','README.md':'双击 index.html 预览示例。'}
};
const ordered=['codex','antigravity','workbuddy'];
const headers={'Content-Type':'application/json','X-Agent-Desk':'local'};

test('Edge → 真实本地服务 → 三路模拟客户端 → 缺项续做 → 下载回读与对话管理',{timeout:60000},async t=>{
  const temp=mkdtempDisposableSync(join(tmpdir(),'desk-team-'));
  const state=temp.path,calls=[],errors=[];
  const gate=Promise.withResolvers(),entered=Promise.withResolvers();
  const shots=process.env.AGENT_DESK_CHAT_SCREENSHOTS;
  let desk,browser;
  t.after(async()=>{
    gate.resolve();
    try{await browser?.close()}finally{
      try{await desk?.close()}finally{temp.remove()}
    }
  });
  desk=await serve({state,port:0,status:()=>Object.fromEntries(ordered.map(id=>[id,true])),
    usageRoots:Object.fromEntries(['codex','agy','workbuddy'].map(k=>[k,join(state,k)])),
    execute:async(a,p,s,cwd,attachments,w,o)=>{
      calls.push({a,cwd,w,submission:o.fileSubmission});
      assert.match(p,/独立排班演示/);assert.equal(w,true);
      if(calls.length===3)entered.resolve();
      await gate.promise;s.throwIfAborted();
      o.onEvent({type:'usage',usage:{input:80,output:20,cache:70,write:0,total:100}});
      if(a==='antigravity'&&calls.length===3)throw Error('测试模拟中断，仅此一次');
      if(a==='codex'){
        writeFileSync(join(cwd,'engine.js'),files.codex['engine.js']+'\n');
        return '逻辑已写入。\nAGENT_DONE';
      }
      return Object.entries(files[a]).map(([name,body])=>'AGENT_FILE '+name+'\n'+body+'\nAGENT_END_FILE\n').join('')+'已提交负责的文件。\nAGENT_DONE';
    }});
  async function api(path,body){
    const response=await fetch(desk.url+'api/'+path,{headers,method:body?'POST':'GET',body:body&&JSON.stringify(body),signal:AbortSignal.timeout(6000)});
    const data=await response.json();
    if(!response.ok)throw Error(data.error);
    return data;
  }
  await api('settings',{enabled:true,maxAuto:2});
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'zh-CN'});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  const screen=async name=>{if(shots)await page.screenshot({path:join(shots,name+'.png'),animations:'disabled',
    mask:[page.locator('#workspace-label:visible'),page.locator('#delivery-path:visible')],maskColor:'#b8c6c4'})};
  const click=sel=>page.locator(sel).click();
  const wait=sel=>page.locator(sel).first().waitFor();
  const menu=async(id,action)=>{
    const reply=page.waitForResponse(r=>r.url()===desk.url+'api/conversation'&&r.request().method()==='POST');
    await click('[data-options="'+id+'"]');
    await click('#chat-menu [data-action="'+action+'"]');
    if(['delete','purge'].includes(action))await click('#chat-confirm');
    const r=await reply;assert.equal(r.ok(),true,action);return r.json();
  };
  await page.goto(desk.url);
  await wait('#roster button:not(:disabled)');
  await page.fill('#prompt','测试样例 · 请做独立排班演示');
  await click('#parallel-starter');
  await click('#send');
  try{
    await Promise.race([entered.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('三路未能同时启动')),7000).unref())]);
    assert.deepEqual(calls.map(c=>c.a).sort(),[...ordered].sort());
    assert.equal(new Set(calls.map(c=>c.cwd)).size,3);
    assert.deepEqual(calls.filter(c=>c.submission).map(c=>c.a).sort(),['antigravity','workbuddy']);
    await page.waitForFunction(()=>document.querySelectorAll('#modules [data-state="running"]').length===3);
    await screen('flow-running');
    const contrast=await page.locator('.user .assignment-details summary').evaluate(summary=>{
     const lum=s=>{
       const rgb=s.match(/[\d.]+/g).slice(0,3).map(x=>Number(x)/255).map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4));
       return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
     };
      const a=lum(getComputedStyle(summary).color),b=lum(getComputedStyle(summary.closest('.message.user')).backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    assert.ok(contrast>=4.5,'分工折叠入口对比度不足 '+contrast);
  }finally{gate.resolve()}
  await wait('#retry-in-place');
  assert.match(await page.innerText('#transcript .message.blocked strong'),/协作台/);
  assert.match(await page.innerText('#presence'),/已暂存/);
  const [{id}]=await api('history');
  const failed=await api('task/'+id);
  assert.equal(failed.status,'blocked');assert.equal(failed.extraNeeded,1);
  assert.deepEqual([...failed.savedModules].sort(),['codex','workbuddy']);
  assert.deepEqual(readdirSync(failed.workspace),[]);
  assert.equal(await page.locator('#modules button').count(),3);
  await screen('flow-blocked');
  await click('#retry-in-place');
  await wait('#chat-confirm');await click('#chat-confirm');
  await wait('#delivery');
  await wait('#artifacts button');
  assert.match(await page.innerText('#delivery strong'),/本机初检.*待验证/);
  assert.equal(calls.length,4);assert.equal(calls[3].a,'antigravity');
  assert.equal((await api('state')).settings.maxAuto,2);
  const result=await api('task/'+id);
  assert.equal(result.status,'done');assert.equal(result.modules.filter(m=>m.reused).length,2);
  assert.ok(result.verification.passed);assert.equal(result.mergedFiles.length,6);
  assert.ok(calls.every(c=>!existsSync(c.cwd)));
  assert.equal(await page.locator('#modules [data-state="done"]').count(),3);
  assert.doesNotMatch(await page.innerText('#transcript'),/AGENT_(FILE|DONE|END_FILE)/);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:/改动.*zip/i}).click();
  const item=await download;
  assert.equal(await item.failure(),null);
  const zip=inspectZip(readFileSync(await item.path()));
  assert.equal(zip.entries.length,6);
  const expected=Object.assign({},...Object.values(files));
  for(const file of zip.entries){
    assert.equal(file.read().toString(),expected[file.path]+'\n');
    assert.deepEqual(file.read(),readFileSync(join(result.workspace,file.path)));
  }
  await screen('flow-delivery');
  assert.doesNotMatch(await page.innerText('#transcript .message.user'),/DeskStore/);
  await click('#transcript .assignment-details summary');
  assert.match(await page.innerText('#transcript .message.user'),/DeskStore/);
  await click('#jump-team');
  await wait('#team-insights[open]');
  assert.equal(await page.locator('#team-insights .team-line').count(),3);
  assert.equal(await page.locator('#team-insights .team-track rect').count(),4);
  const bill=await page.innerText('#team-insights');
  assert.match(bill,/400 Token/);assert.match(bill,/缓存读取 280/);assert.match(bill,/扣除缓存读取后 120/);
  assert.match(bill,/失败或停止.*100 Token/);
  assert.match(bill,/三人同时/);
  await screen('flow-cost');
  const bar=await page.evaluate(()=>['toggle-sidebar','chat-location','thread-options'].map(id=>{
    const r=document.getElementById(id).getBoundingClientRect();return r.y+r.height/2;
  }));
  const activity=await page.innerText('#activity');
  const status=await page.innerText('#route-status');
  const title=await page.innerText('#chat-location');
  const label=await page.locator('#transcript .message.answer strong').last().innerText();
  await click('#connections [data-agent=antigravity]');
  await wait('#hud-drawer');
  const drawer=await page.innerText('#hud-drawer-feed');
  await click('#hud-drawer-close');
  assert.deepEqual({
    recovered:await page.locator('#connections [data-agent=antigravity]').getAttribute('data-ring')==='done',
    row:Math.max(...bar)-Math.min(...bar)<4,
    transfers:!/(undefined|null|→\s*$)/m.test(activity+'\n'+status+'\n'+drawer),
    retries:/模块.*(未交付|失败)/.test(activity),
    completed:/模块.*(交付|收齐|收到|合并)/.test(activity),
    system:label.includes('协作台')&&!label.includes('型号未记录'),
    title
  },{recovered:true,row:true,transfers:true,retries:true,completed:true,system:true,title:'测试样例 · 请做独立排班演示'});
  const demo=await browser.newPage();
  const {pathToFileURL}=await import('node:url');
  await demo.goto(pathToFileURL(join(result.workspace,'index.html')).href);
  assert.equal(await demo.innerText('#title'),'模块合并成功');
  await demo.close();
  const branch=await menu(id,'branch');
  assert.equal(branch.branchOf,id);assert.equal(branch.status,'paused');assert.equal(branch.runs.length,0);
  await wait('#branch-parent');
  await menu(branch.id,'archive');await click('[data-shelf="archive"]');
  await menu(branch.id,'delete');await click('[data-shelf="trash"]');
  await menu(branch.id,'restore');await click('[data-shelf="current"]');
  await menu(branch.id,'delete');await click('[data-shelf="trash"]');
  await menu(branch.id,'purge');await page.locator('[data-options="'+branch.id+'"]').waitFor({state:'detached'});
  assert.deepEqual((await api('history')).map(t=>t.id),[id]);
  assert.equal((await api('task/'+id)).status,'done');assert.equal(readdirSync(result.workspace).length,6);
  assert.equal(calls.length,4);assert.deepEqual(errors,[]);
});
