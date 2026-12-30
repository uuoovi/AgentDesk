// The original drawing is white on transparent pixels. Inspect post-compositing pixels, not just CSS.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {blueprintSession,projectSnapshot} from './blueprint-ui-test.mjs';
const options={timeout:50000};
const codex='img[src="icons/codex.png"]';

async function probe(page,theme,surface,scope){
  const img=page.locator(scope+' '+codex+':visible').first();
  await img.waitFor();await img.scrollIntoViewIfNeeded();
  await img.evaluate(n=>n.decode(),null,{timeout:5500});
  assert.ok(await img.evaluate(n=>n.complete&&n.naturalWidth>0),'Codex 图片加载失败');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const box=await img.boundingBox();assert.ok(box,surface);
  const x=Math.max(0,Math.floor(box.x)-2),y=Math.max(0,Math.floor(box.y)-2);
  const clip={x,y,width:Math.ceil(box.x+box.width)-x+2,height:Math.ceil(box.y+box.height)-y+2};
  const png=await page.screenshot({clip,scale:'css',animations:'disabled'});
  const dir=process.env.AGENT_DESK_ICON_SHOTS;
  if(dir){mkdirSync(dir,{recursive:true});writeFileSync(join(dir,theme+'-'+surface+'.png'),png)}
  return img.evaluate(async(n,{box,clip,image,surface})=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(image),s=>s.charCodeAt(0))],{type:'image/png'}));
    const w=bitmap.width,h=bitmap.height,ctx=new OffscreenCanvas(w,h).getContext('2d');
    ctx.drawImage(bitmap,0,0);bitmap.close();
    const pixels=ctx.getImageData(0,0,w,h).data;
    const cx=box.x-clip.x+box.width/2,cy=box.y-clip.y+box.height/2,R=Math.min(box.width,box.height)/2;
    const core=[],rim=[],edge=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4,d=R-Math.hypot(x+.5-cx,y+.5-cy);
      const gray=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
      if(d>=2.4)core.push(gray);
      if(d>=1.33&&d<2.35)rim.push(gray);
      if(d>=.08&&d<.99)edge.push(gray);
    }
    const css=getComputedStyle(n);
    const pct=(a,fn)=>Math.round(100*a.filter(fn).length/a.length);
    const peers=[...document.querySelectorAll('img[src="icons/antigravity.png"],img[src="icons/workbuddy.png"]')];
    return {surface,width:box.width,height:box.height,border:parseFloat(css.borderTopWidth),filter:css.filter,
      ink:pct(core,v=>v<=96),paper:pct(core,v=>v>=215),whiteRim:pct(rim,v=>v>=212),outline:pct(edge,v=>v<160),
      peerInversions:peers.filter(p=>getComputedStyle(p).filter.includes('invert(')).length};
  },{box,clip,image:png.toString('base64'),surface});
}
function verifyPixels(records){
  const problems=records.filter(r=>Math.abs(r.width-r.height)>.6||r.width<15||r.border!==1||
    !(r.ink>=6&&r.paper>=22&&r.whiteRim>=65&&r.outline>=50)||r.peerInversions!==0);
  assert.deepEqual(problems,[],'Codex 白底、黑色标志、1 px 细黑边，其他助手不反色');
}
export async function assertCodexIcon(page,scope='#bp-people [data-person=codex]',surface='inline-check'){
  const theme=await page.locator('html').getAttribute('data-desk-scheme');
  const sample=await probe(page,theme,surface,scope);
  verifyPixels([sample]);
  return sample;
}
function verdict(t,records){
  for(const sample of records)t.diagnostic(JSON.stringify(sample));
  verifyPixels(records);
}
async function scheme(page,theme){
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.selectOption('#desk-theme',theme==='dark'?'starlight':'lake');
  assert.equal(await page.locator('html').getAttribute('data-desk-scheme'),theme);
}
export function registerCodexIconTests(fixture){
 for(const theme of ['light','dark']){
  test('Codex 图标 · '+theme+' 启动、权限、工作流、模型、用量和悬浮窗的实际像素',options,async t=>{
    const {page,click,wait,direct,calls,shot}=await fixture(t);
    const records=[],sample=async(name,scope)=>records.push(await probe(page,theme,name,scope));
    const state=await direct('state');
    const windows=[{group:'Codex',remaining:78,window:'5h',reset:null}];
    const quota=route=>route.fulfill({json:{...state,canWait:false,connections:{...state.connections,codex:{status:'可用',at:Date.now(),windows}}}});
    await page.route('**/api/state',quota);
    await page.reload();await wait('#roster button');await scheme(page,theme);
    await sample('toolbar','#connection-slot');
    await sample('roster','#roster');
    await click('#roster button[data-agent=codex]');await sample('roster-switch','#roster');
    await click('#roster button[data-agent=codex]');
    await sample('quota','#home-quota-groups');
    await shot('icon-home-'+theme);
    await page.unroute('**/api/state',quota);
    await click('#access-button');await wait('#access-dialog');
    await sample('access','#access-list');await page.keyboard.press('Escape');
    await click('#model-config summary');await sample('matrix','#model-matrix');
    await page.keyboard.press('Escape');
    await click('#hub-flows');await sample('flows','.hub-owners');await click('#hub-close');
    await click('#hub-models');await sample('models','#app-studio .hub-tabs');await click('#hub-close');
    await click('[data-page=usage]');await wait('#usage-workspace[data-meter-ready=true]');
    await sample('usage','#quota-grid .meter-icon');
    await click('[data-page=room]');
    await page.evaluate(()=>window.setAgentDeskMonitor(true));
    await page.setViewportSize({width:96,height:332});
    await sample('compact','body.compact #connections');
    await shot('icon-hud-'+theme);
    assert.equal(calls.length,0);assert.equal(records.length,10);verdict(t,records);
  });

  test('Codex 图标 · '+theme+' 单人运行和定稿消息',options,async t=>{
    const gate=Promise.withResolvers();
    const {page,click,wait,calls}=await fixture(t,{run:async({agent,options},signal)=>{
      assert.equal(agent,'codex');options.onEvent({type:'text',detail:'正在核对场次。'});
      await Promise.race([gate.promise,pause(15000,null,{signal,ref:false}).then(()=>{throw Error('模拟回执超时')})]);
      return '完成核对。\nAGENT_DONE';
    }});
    const records=[];
    try{
      await scheme(page,theme);
      await page.selectOption('#goal','answer');await page.fill('#prompt','确认场地时间');await click('#send');
      await wait('#live-reply-text:not([hidden])');
      records.push(await probe(page,theme,'live','#live-reply'));
    }finally{gate.resolve()}
    await wait('#transcript .answer');
    records.push(await probe(page,theme,'author','#transcript .message.answer'));
    assert.equal(calls.length,1);verdict(t,records);
  });

  test('Codex 图标 · '+theme+' 协作模块、蓝图、侧栏、成果对比、回放与窄窗',options,async t=>{
    const fx=await fixture(t),{page,click,wait,calls,shot}=fx;
    const {forbidden}=await blueprintSession(fx,projectSnapshot());
    await scheme(page,theme);
    const records=[],sample=async(name,scope)=>records.push(await probe(page,theme,name,scope));
    await sample('member','#modules .member-mark');await sample('toolbar-busy','#connection-slot');
    await click('#blueprint-toggle');await wait('#bp-people');
    const person='#bp-people [data-person=codex]';
    await sample('blueprint',person);
    assert.equal((await assertCodexIcon(page,person)).width,records.at(-1).width);
    await click(person);
    await sample('detail','#bp-detail');await shot('icon-blueprint-'+theme);
    await click('#bp-nav-compare');await sample('compare','#bp-compare');
    await click('#bp-nav-replay');await sample('replay','#bp-people');
    await click('#bp-nav-live');await page.setViewportSize({width:390,height:780});
    await sample('narrow','#bp-people');
    assert.equal(calls.length,0);assert.deepEqual(forbidden,[]);assert.equal(records.length,7);
    verdict(t,records);
  });
 }
}
