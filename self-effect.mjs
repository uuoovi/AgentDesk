// A fresh, offline browser context. Only the pinned product front end can be loaded.
// The page has no access to the running desk, user ledger, model endpoints or host API.
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {browserModule} from './self-gate.mjs';
import {folder} from './self-dev.mjs';
const origin='https://desk-probe.invalid/';
const policy="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; worker-src 'none'";
const fixed=['vendor/marked.umd.js','vendor/purify.min.js','vendor/highlight.min.js','icons/lake.webp','icons/orbit.webp','icons/agent-desk.png','icons/codex.png','icons/workbuddy.png','icons/antigravity.png'];
function assets(root,sources,release){
  const map=new Map();
  const get=k=>release?.changes.find(c=>c.name===k)?.after??sources.get(k).toString('utf8');
  map.set('',get('index.html').replace('<!-- usage-fragment -->',()=>get('dashboard.html')));
  for(const name of sources.keys())if(/\.(js|css)$/.test(name))map.set(name,get(name));
  for(const name of fixed){
    const [dir,file]=name.split('/'),path=join(folder(join(root,dir)),file);
    const info=lstatSync(path);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>8*1024*1024)throw Error('检查资源异常 · '+name);
    map.set(name,readFileSync(path));
  }
  return map;
}
function fixture(size){
  const stamp=Date.now(),now=new Date(stamp).toISOString();
  const entries=Array.from({length:size},(_,index)=>{
    const i=size-1-index,createdAt=new Date(stamp-index*10000).toISOString();
    return {id:'sample-'+i,prompt:(i?'场地排班':'稀有词云岚')+String(i).padStart(4,'0'),
      revision:1,status:'done',agents:['codex'],createdAt,updatedAt:createdAt,finishedAt:createdAt};
  });
  const data=new Map([
    ['api/state',{version:'2.1.0',dashboard:true,studio:true,tasks:entries,historyVersion:'probe',
      connections:{},pendingPermissions:[],settings:{enabled:false,maxAuto:0,access:{codex:'read',antigravity:'read',workbuddy:'read'}},
      providers:{codex:true,antigravity:true,workbuddy:true}}],
    ['api/usage/data',{scannedAt:now,snapshot:{rows:[[now.slice(0,10),'codex','fixture','示例','s1',200,300,0,100,0,0,0,1]]},ledger:{},connections:{},tasks:[]}],
    ['api/usage-summary',{state:'ready',bySource:{}}],['api/history',entries],['api/flows',[]],['api/deliveries',[]],
  ]);
  // The home activity view fetches exactly the most recent task. The search
  // target is the oldest row and must be found outside the first page.
  if(entries.length)data.set('api/task/'+entries[0].id,{...entries[0],messages:[],runs:[],goal:'answer',mode:'solo'});
  return data;
}
async function loadProbe(context,files,goal,issues){
  const data=fixture(goal.kind==='search'?1500:0);
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>issues.push(e.message.slice(0,160)));
  page.on('dialog',d=>{issues.push('页面出现意外对话框');void d.dismiss().catch(e=>issues.push(e.message))});
  await context.route('**/*',async route=>{
    const req=route.request(),url=req.url();
    if(req.method()==='GET'&&url.startsWith(origin)){
      const key=url.slice(origin.length).split('?')[0];
      if(files.has(key)){
        const contentType=!key?'text/html; charset=utf-8':key.endsWith('.js')?'text/javascript; charset=utf-8':
          key.endsWith('.css')?'text/css; charset=utf-8':key.endsWith('.png')?'image/png':'image/webp';
        return route.fulfill({body:files.get(key),contentType,headers:{'Content-Security-Policy':policy,'Cache-Control':'no-store'}});
      }
      if(key==='api/state'&&req.headers()['x-history-version']==='probe')return route.fulfill({json:{...data.get(key),tasks:undefined}});
      if(data.has(key))return route.fulfill({json:data.get(key)});
      if(key==='favicon.ico')return route.fulfill({status:204});
    }
    issues.push('隔离检查拦截了未声明的请求');return route.abort();
  });
  await context.routeWebSocket('**/*',ws=>{issues.push('隔离检查阻止了实时连接');return ws.close()});
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#roster button').first().waitFor({state:'attached'});
  if(goal.kind==='search'){
    await page.locator('#history .chat-select').first().waitFor();
  }else{
    if(!await page.locator('[data-page=usage]').isVisible())await page.locator('#toggle-sidebar').click();
    await page.locator('[data-page=usage]').first().click();
    await page.locator('#usage-workspace[data-meter-ready=true] [data-usage-refresh]').waitFor();
  }
  return page;
}
async function animationSample(page,reducedMotion){
  await page.emulateMedia({reducedMotion});
  return page.evaluate(async()=>{
    const get=s=>document.querySelector('#usage-workspace '+s);
    get('[data-usage-refresh]').classList.add('is-syncing');
    get('[data-usage-loading-panel]').hidden=false;
    const nodes=['.usage-refresh-icon','.usage-skeleton-card','.usage-skeleton-panel'].map(get);
    const count=()=>nodes.map(n=>n.getAnimations().filter(a=>a.playState==='running'&&a.effect.getTiming().duration>1).length);
    const values=()=>nodes.map((n,i)=>getComputedStyle(n)[i?'opacity':'transform']);
    await new Promise(r=>requestAnimationFrame(r));
    const first=count(),start=values();
    const durations=nodes.map(n=>Number.parseFloat(getComputedStyle(n).animationDuration)*1000);
    const changed=nodes.map(()=>false),counts=[...first];
    const began=performance.now();
    do{
      await new Promise(r=>setTimeout(r,75));await new Promise(r=>requestAnimationFrame(r));
      const marks=count(),next=values();
      for(let i=0;i<nodes.length;i++){
        counts[i]=Math.max(counts[i],marks[i]);
        changed[i]||=start[i]!==next[i];
      }
    }while(performance.now()-began<180||!matchMedia('(prefers-reduced-motion: reduce)').matches&&!changed.every(Boolean)&&performance.now()-began<1600);
    if(nodes.some(n=>!n.getClientRects().length||getComputedStyle(n).visibility==='hidden'))throw Error('动画目标不可见');
    return {counts,changed,durations};
  });
}
async function sample(page,goal,width){
  if(goal.kind==='motion'){
    const a=await animationSample(page,'no-preference'),b=await animationSample(page,'reduce');
    return {width,normal:a.counts,reduced:b.counts,durations:a.durations,normalMotion:a.changed,reducedMotion:b.changed,
      pass:a.counts.every(n=>n>0)&&a.changed.every(Boolean)&&b.counts.every(n=>!n)&&b.changed.every(c=>!c)};
  }
  if(goal.kind==='target'){
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.usage-hero')).every(n=>
      n.getAnimations({subtree:true}).every(a=>a.effect?.getTiming().iterations===Infinity||a.playState!=='running')));
    // Border-box values are CSS layout units. Viewport rects on Windows can
    // lose precision after subtracting two fractional, transformed coordinates.
    return page.locator('[data-usage-refresh]').evaluate(async(el,{width,size})=>{
      const [w,h]=await new Promise((resolve,reject)=>{
        const observer=new ResizeObserver(([entry])=>{
          clearTimeout(timeout);observer.disconnect();
          const {inlineSize,blockSize}=entry.borderBoxSize[0];resolve([inlineSize,blockSize]);
        });
        const timeout=setTimeout(()=>{observer.disconnect();reject(Error('布局尺寸读取超时'))},1800);
        observer.observe(el,{box:'border-box'});
      });
      const box=el.getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;
      const d=(size-1/devicePixelRatio)/2;
      const hits=[[0,0],[d,0],[-d,0],[0,d],[0,-d]].filter(([dx,dy])=>el.contains(document.elementFromPoint(x+dx,y+dy))).length;
      const pixels=Math.min(Math.round(box.width*devicePixelRatio),Math.round(box.height*devicePixelRatio));
      let normalScale=true;
      for(let n=el;n;n=n.parentElement){
        const style=getComputedStyle(n),m=style.transform;
        if(m!=='none'){
          const matrix=new DOMMatrixReadOnly(m);
          if(Math.hypot(matrix.a,matrix.b)<1||Math.hypot(matrix.c,matrix.d)<1)normalScale=false;
        }
        if(style.scale!=='none'&&style.scale.split(' ').some(v=>Number(v)<1)||Number(style.zoom)<1)normalScale=false;
      }
      const overflow=box.left<0||box.top<0||box.right>innerWidth||box.bottom>innerHeight||
        ['#usage-workspace','.usage-shell','.usage-topbar'].some(s=>{const n=document.querySelector(s);return !n||n.scrollWidth>n.clientWidth+1});
      const icon=el.querySelector('svg')?.getBoundingClientRect();
      const usable=!!icon?.width&&!el.disabled&&getComputedStyle(el).visibility==='visible'&&+getComputedStyle(el).opacity>0;
      return {width,w,h,rect:[box.width,box.height],hits,normalScale,overflow,usable,
        pass:usable&&hits===5&&!overflow&&normalScale&&Math.min(w,h)>=size&&pixels>=Math.ceil(size*devicePixelRatio)};
    },{width,size:goal.size});
  }
  if(goal.kind==='escape'){
    const toggle=page.locator('#meter-more'),filters=page.locator('#meter-filters');
    await toggle.click();await filters.waitFor();
    await filters.locator('select,button').first().focus();
    await page.keyboard.press('Escape');
    const closed=await filters.isHidden()&&(await toggle.getAttribute('aria-expanded'))==='false';
    const focused=await toggle.evaluate(el=>el===document.activeElement);
    let reopened=false;
    if(closed){await toggle.click();reopened=await filters.isVisible()&&(await toggle.getAttribute('aria-expanded'))==='true'}
    return {width,closed,focused,reopened,pass:closed&&focused&&reopened};
  }
  if(goal.kind!=='search')throw Error('尚无可执行的检查');
  const durations=await page.evaluate(async()=>{
    const q=document.getElementById('filter-history'),values=[];
    const count=()=>document.querySelectorAll('#history .chat-select').length;
    const start=count();
    if(start<2)throw Error('缺少历史样本');
    for(let i=0;i<20;i++){
      const begin=performance.now();
      q.value='稀有词云岚0000';q.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      values.push(performance.now()-begin);
      if(count()!==1||!document.querySelector('#history [data-task="sample-0"]'))throw Error('搜索结果有误');
      q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      if(count()!==start)throw Error('清空搜索后列表未恢复');
    }
    return values;
  });
  const p95=[...durations].sort((a,b)=>a-b)[Math.ceil(.95*durations.length)-1];
  return {width,durations,p95,pass:[p95,durations[0]].every(x=>goal.strict?x<goal.limit:x<=goal.limit)};
}

function summary({kind},samples){
  if(kind==='motion'){
    const s=samples[0];
    return '用量页刷新 / 骨架 · 普通模式 '+s.durations.slice(0,2).join(' / ')+' ms，减少动态后运行数 '+s.reduced.slice(0,2).join(' / ')+
      (s.pass?'，时间采样一致':'，未同时满足正常播放与停动');
  }
  if(kind==='target')return samples.map(s=>s.width+' 屏 '+Number(s.w.toFixed(2))+'×'+Number(s.h.toFixed(2))+' px · '+s.hits+'/5 命中'+(s.overflow?' · 溢出':'')+(s.usable?'':' · 不可用')).join('，');
  if(kind==='escape')return samples.map(s=>s.width+' 屏 '+(s.closed?'已收起':'未收起')+' · '+(s.focused?'焦点已返回':'焦点未返回')+' · '+(s.reopened?'可再打开':'未证实可重开')).join('，');
  return '1500 条历史，20 次搜索 P95 '+samples[0].p95.toFixed(1)+' ms，首轮 '+samples[0].durations[0].toFixed(1)+' ms';
}
export async function measureEffect({root,sources,goal,release,signal,browser,capture}){
  if(!['target','escape','motion','search'].includes(goal.kind))return {verified:false,met:false,summary:'缺少可复现的目标，需人工核验'};
  const files=assets(root,sources,release),issues=[];
  const limit=AbortSignal.any([signal,AbortSignal.timeout(30000)]);
  limit.throwIfAborted();
  const client=browser??await createRequire(import.meta.url)(browserModule()).chromium.launch({channel:'msedge',headless:true,timeout:10000});
  const samples=[];
  let ctx,stopping;
  const stop=()=>{if(ctx)stopping=ctx.close().catch(e=>issues.push(e.message))};
  limit.addEventListener('abort',stop,{once:true});
  try{
    for(const width of goal.kind==='motion'||goal.kind==='search'?[1440]:[1440,390]){
      limit.throwIfAborted();
      ctx=await client.newContext({viewport:{width,height:width===390?765:900},locale:'zh-CN',acceptDownloads:false,serviceWorkers:'block',reducedMotion:'no-preference'});
      limit.throwIfAborted();
      const page=await loadProbe(ctx,files,goal,issues);
      const result=await sample(page,goal,width);
      samples.push(result);
      if(capture)await capture(width,await page.screenshot({timeout:5000}));
      await ctx.close();ctx=undefined;
      if(issues.length)throw Error(issues[0]);
    }
    limit.throwIfAborted();
    return {verified:true,met:samples.every(r=>r.pass),summary:summary(goal,samples),samples};
  }finally{
    limit.removeEventListener('abort',stop);
    try{if(stopping)await stopping;else if(ctx)await ctx.close()}
    finally{if(!browser)await client.close()}
  }
}
