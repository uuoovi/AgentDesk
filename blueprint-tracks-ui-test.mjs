// Import beside blueprint-ui-test.mjs in the existing Edge suite.
// All tasks here are synthetic, including the 44 ms separation derived from D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blueprintSession,historyExample,projectSnapshot} from './blueprint-ui-test.mjs';

const root='#bp-replay .bp-tracks';
const ruler=root+' .bp-track-ruler';
const point=(lane,kind)=>root+' .bp-track-point[data-lane="'+lane+'"][data-kind="'+kind+'"]';
const selected='#bp-replay-receipts .bp-selected-event';
const time=async page=>Number(await page.inputValue('#bp-range'));
const maxTime=async page=>Number(await page.getAttribute('#bp-range','max'));
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));

async function open(fixture,t,task,options={}){
  const fx=await fixture(t,options),{page,wait,click}=fx;
  const {forbidden}=await blueprintSession(fx,task);
  t.after(()=>{
    assert.deepEqual(forbidden,[],'回放不应访问派发、授权或返工接口');
    assert.equal(fx.calls.length,0,'不能为回放再次调用助手');
  });
  if(options.reduce)await page.emulateMedia({reducedMotion:'reduce'});
  if(options.dark)await page.selectOption('#desk-theme','starlight');
  await click('#blueprint-toggle');await click('#bp-nav-replay');await wait(ruler);
  await wait(root+' .bp-track-point');
  await page.locator(ruler).hover();
  await paint(page);
  return fx;
}
async function assertClock(page,expected){
  assert.equal(await time(page),expected);
  assert.equal(await page.getAttribute(ruler,'aria-valuenow'),String(expected));
  const error=await page.locator(root).evaluate(el=>{
    const line=el.querySelector('.bp-track-head').getBoundingClientRect();
    const s=el.querySelector('.bp-track-ruler'),r=s.getBoundingClientRect();
    const ratio=Number(s.getAttribute('aria-valuenow'))/Math.max(1,Number(s.getAttribute('aria-valuemax')));
    return Math.abs(line.left+line.width/2-(r.left+ratio*r.width));
  });
  assert.ok(error<=1,'播放头与精细滑块错位 '+error+' px');
}
async function geometry(page){
  const board=page.locator(root+' .bp-track-board');
  await board.scrollIntoViewIfNeeded();await paint(page);
  const summary=await board.evaluate(board=>{
    const errors=[],container=board.closest('.bp-tracks'),ruler=board.querySelector('.bp-track-ruler').getBoundingClientRect();
    const lanes=[...board.querySelectorAll('.bp-track-row')];
    const measure=n=>n.getBoundingClientRect();
    if(container.scrollWidth>container.clientWidth+1)errors.push('时间轴横向溢出');
    for(const row of lanes){
      const id=row.dataset.track,area=measure(row.querySelector('.bp-track-lane')),caption=row.querySelector('.bp-track-name');
      if(Math.abs(area.left-ruler.left)>.5||Math.abs(area.right-ruler.right)>.5)errors.push(id+' 刻度未对齐');
      if(caption.scrollWidth>caption.clientWidth+1)errors.push(id+' 名称被截断');
      const buttons=[...row.querySelectorAll('.bp-track-point')].sort((a,b)=>measure(a).x-measure(b).x);
      let edge=area.left;
      for(const b of buttons){
        const r=measure(b),x=r.x+r.width/2,y=r.y+r.height/2;
        if(r.left<edge-.5||r.right>area.right+.5||r.height<23.5||r.width<23.5)errors.push([id,b.dataset.kind,'点击区重叠或过小']);
        if(document.elementFromPoint(x,y)?.closest('button')!==b)errors.push([id,b.dataset.kind,'按钮被遮挡']);
        const visible=b.innerText.trim(),name=b.getAttribute('aria-label')||visible;
        if(!name||!name.includes(visible))errors.push([id,b.dataset.kind,'按钮名称不匹配']);
        edge=r.right;
      }
      if(buttons.length>24)errors.push(id+' 节点超出上限');
    }
    const times=[...board.querySelectorAll('.bp-track-tick')].map(measure);
    if(times.some((r,i)=>i&&r.left<times[i-1].right))errors.push('刻度文字相互覆盖');
    return {errors,lanes:lanes.map(l=>l.dataset.track),height:measure(container).height,width:measure(container).width};
  });
  assert.deepEqual(summary.errors,[]);
  assert.deepEqual(summary.lanes,['codex','antigravity','workbuddy','local']);
  assert.ok(summary.height>=150&&summary.height<=185,JSON.stringify(summary));
  return summary;
}
function fortyFour(){
  const task=historyExample({id:'tracks-close'}),record=task.blueprintRounds[1];
  const merge=record.mergedAt,at=merge-44;
  for(const m of [task.modules[0],record.modules[0]])Object.assign(m,{submittedAt:at,ended:at+1});
  for(const v of [task.verification,record.verification])Object.assign(v,{started:at+5,ended:merge-10});
  return task;
}
function simultaneous(){
  const task=historyExample({id:'tracks-twins'}),r=task.runs[1];
  const [request,failure]=r.events;
  r.events.splice(1,0,{...request,ref:'second-check',at:request.at+100,detail:'npm run lint'});
  r.events.splice(3,0,{...failure,ref:'second-check',exitCode:7});
  r.checks.push({...r.checks[0],command:'npm run lint'});
  return task;
}

export function registerTrackTests(fixture){
  test('协作蓝图 · 多轨 · 鼠标按住越过播放头，释放到边界，失焦后不能继续跟随',{timeout:30000},async t=>{
    const {page}=await open(fixture,t,projectSnapshot({id:'tracks-drag'}));
    const rect=await page.locator(ruler).boundingBox(),max=await maxTime(page);
    assert.ok(rect&&max>0);
    const x=ratio=>rect.x+rect.width*ratio,y=rect.y+rect.height/2;
    const focus=page.locator('#bp-range');
    await focus.focus();
    const prior=await page.locator(root+' .bp-track-point').first().elementHandle();
    await page.mouse.move(x(.17),y);await page.mouse.down();
    try{
      await page.mouse.move(x(.65),y+95,{steps:6});
      await page.waitForFunction(limit=>Number(document.getElementById('bp-range').value)>limit,max*.6);
      const midway=await time(page);
      assert.ok(midway>max*.63&&midway<max*.67);
      await assertClock(page,midway);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'bp-range');
      await page.mouse.move(rect.x+rect.width+6,y+32);
    }finally{await page.mouse.up()}
    await paint(page);await assertClock(page,max);
    assert.ok(await prior.evaluate(n=>n.isConnected),'拖动期间重建了节点');
    await page.mouse.move(x(.3),y);await page.mouse.down();
    let stopped;
    try{
      await page.mouse.move(x(.4),y,{steps:3});await paint(page);
      stopped=await time(page);assert.ok(stopped>max*.38&&stopped<max*.42);
      // Explicitly induce the window blur event while the real pointer is held.
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await page.mouse.move(x(.85),y,{steps:3});
    }finally{await page.mouse.up()}
    await paint(page);await assertClock(page,stopped);
  });

  test('协作蓝图 · 多轨 · 悬停与实际命中区稳定，最后提交距本机合并 44 毫秒仍能分开操作',{timeout:30000},async t=>{
    const task=fortyFour(),{page,click}=await open(fixture,t,task);
    await geometry(page);
    const submit=page.locator(point('codex','submit')),merge=page.locator(point('local','merge'));
    const a=Number(await submit.getAttribute('data-at')),b=Number(await merge.getAttribute('data-at'));
    assert.equal(b-a,44);
    const before=await submit.boundingBox();
    await submit.hover();await paint(page);
    const after=await submit.boundingBox();
    for(const k of ['x','y','width','height'])assert.ok(Math.abs(before[k]-after[k])<1,'悬停时点击区位移 '+k);
    await click(point('workbuddy','submit'));await assertClock(page,40506);
    assert.equal(await page.locator('#bp-map [data-branch][data-lit=true]').count(),1);
    await submit.click();await assertClock(page,94056);
    assert.match(await page.innerText('#bp-result'),/待合并/);
    assert.doesNotMatch(await page.innerText('#bp-result'),/已合并/);
    await merge.click();await assertClock(page,94100);
    assert.match(await page.innerText('#bp-result'),/已合并/);
    await page.locator(ruler).focus();await page.keyboard.press('ArrowLeft');
    await assertClock(page,94099);
    assert.doesNotMatch(await page.innerText('#bp-result'),/已合并/);
    await page.keyboard.press('ArrowRight');await assertClock(page,94100);
    assert.match(await page.innerText('#bp-result'),/已合并/);
  });

  test('协作蓝图 · 多轨 · 点击工具失败及同一命令复测可追到本轮原始调用，切轮次销毁旧节点',{timeout:30000},async t=>{
    const task=historyExample({id:'tracks-round'}),{page,click,wait}=await open(fixture,t,task);
    await click(point('codex','failure'));await assertClock(page,14400);await wait(selected);
    assert.match(await page.innerText(selected),/node --test tests\/logic\.js/);
    assert.match(await page.innerText(selected),/退出码 1/);
    assert.equal(await page.getAttribute(selected+' [data-source-run]','data-source-run'),task.runs[1].id);
    const marker=page.locator(point('codex','retest'));
    await marker.click();await assertClock(page,53000);await wait(selected);
    assert.match(await page.innerText(selected),/同一命令复测/);assert.match(await page.innerText(selected),/退出码 0/);
    assert.doesNotMatch(await page.innerText('#bp-frame'),/已修复|验收通过|禁止在蓝图出现/);
    const old=await marker.elementHandle();
    await page.selectOption('#bp-round','0');await wait(point('codex','failure'));
    assert.equal(await old.evaluate(n=>n.isConnected),false);
    assert.equal(await page.locator(root+' .bp-track-row').count(),2);
    assert.equal(await page.locator(root+' .bp-track-point[data-kind=submit]').count(),0);
    assert.equal(await page.locator(point('local','merge')).count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'bp-round');
    await click(point('codex','failure'));await assertClock(page,4500);
    assert.match(await page.innerText(selected),/npm test/);assert.match(await page.innerText(selected),/退出码 4/);
    assert.doesNotMatch(await page.innerText('#bp-frame'),/tests\/logic|页面交互|数据与文档|已合并/);
    // An already detached button must not be able to move either the new timeline or old callbacks.
    await old.evaluate(n=>n.click());await assertClock(page,4500);
    await page.selectOption('#bp-round','1');await wait(point('workbuddy','submit'));
    await assertClock(page,0);assert.equal(await page.locator(selected).count(),0);
    await click('#bp-realtime');assert.equal(await page.locator(root).count(),0);
  });

  test('协作蓝图 · 多轨 · 同毫秒两条失败和两条复测命令能分别选中，不能串到第一条',{timeout:30000},async t=>{
    const task=simultaneous(),{page,click}=await open(fixture,t,task);
    await click(root+' .bp-track-toggle');
    const category=root+' .bp-track-category';
    for(const [group,kind,ms] of [['failed','failure',14400],['checks','retest',53000]]){
      await page.selectOption(category,group);
      const buttons=page.locator(root+' .bp-track-item[data-kind="'+kind+'"]');
      assert.equal(await buttons.count(),2);
      for(const i of [0,1,0]){
        const item=buttons.nth(i);
        await item.click();await assertClock(page,ms);
        const text=await page.innerText(selected);
        assert.match(text,i?/npm run lint/:/node --test tests\/logic\.js/);
        assert.doesNotMatch(text,i?/node --test tests\/logic\.js/:/npm run lint/);
        assert.match(text,kind==='retest'?/退出码 0/:i?/退出码 7/:/退出码 1/);
        assert.equal(await item.evaluate(n=>n===document.activeElement),true);
      }
    }
    await click(root+' .bp-track-toggle');
    assert.equal(await page.locator(root+' .bp-track-list').isVisible(),false);
  });

  test('协作蓝图 · 多轨 · 390 暗色与 290 容器下四轨不缩放，键盘定位和减效保持',{timeout:30000},async t=>{
    const task=fortyFour(),{page}=await open(fixture,t,task,{width:390,height:764,dark:true,reduce:true});
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.deskScheme),'dark');
    await geometry(page);
    assert.equal(await page.locator('#blueprint-panel').evaluate(n=>n.scrollWidth-n.clientWidth),0);
    const timeline=page.locator(root),axis=page.locator(ruler);
    await axis.focus();await page.keyboard.press('Home');await assertClock(page,0);
    await page.keyboard.press('Shift+ArrowRight');await assertClock(page,1000);
    await page.keyboard.press('ArrowRight');await assertClock(page,1001);
    await page.keyboard.press('ArrowLeft');await assertClock(page,1000);
    await page.keyboard.press('End');await assertClock(page,94600);
    const mark=page.locator(point('codex','submit'));
    await mark.focus();
    await timeline.evaluate(n=>n.style.maxWidth='290px');
    await paint(page);
    const narrow=await geometry(page);
    assert.ok(narrow.width<=291&&narrow.width>=270,JSON.stringify(narrow));
    assert.equal(await mark.evaluate(n=>n===document.activeElement),true);
    await page.keyboard.press('Enter');await assertClock(page,94056);
    assert.equal(await mark.evaluate(n=>n===document.activeElement),true);
    assert.match(await page.innerText('#bp-result'),/待合并/);
    await page.keyboard.press('Home');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.lane),'codex');
    await page.keyboard.press('End');
    assert.equal(await mark.evaluate(n=>n===document.activeElement),true);
    await page.locator(point('local','merge')).press('Enter');await assertClock(page,94100);
    assert.match(await page.innerText('#bp-result'),/已合并/);
    await page.locator(root+' .bp-track-toggle').press('Enter');
    assert.equal(await page.locator(root+' .bp-track-list').isVisible(),true);
    assert.equal(await timeline.evaluate(n=>n.scrollWidth-n.clientWidth),0);
    assert.equal(await timeline.evaluate(n=>n.getAnimations({subtree:true}).filter(a=>a.playState==='running').length),0);
    await page.locator(root+' .bp-track-toggle').press('Enter');
    await timeline.evaluate(n=>n.style.removeProperty('max-width'));
    await paint(page);await assertClock(page,94100);
  });

  test('协作蓝图 · 多轨 · 150 条公开事件不会挤掉失败和提交，可通过分页查到末条',{timeout:30000},async t=>{
    const task=historyExample({id:'tracks-dense'}),run=task.runs[1],origin=run.started-1000;
    run.events=run.events.filter(e=>e.type!=='reasoning');
    for(let i=0;i<147;i++)run.events.push({type:'progress',at:origin+27000+i*400,moduleChars:50+i});
    assert.equal(run.events.length,150);
    const {page,click}=await open(fixture,t,task,{width:390,height:764,reduce:true});
    await geometry(page);
    assert.equal(await page.locator(point('codex','failure')).count(),1);
    assert.equal(await page.locator(point('codex','submit')).count(),1);
    assert.ok(await page.locator(root+' .bp-track-point').count()<=96);
    await click(root+' .bp-track-toggle');
    await page.selectOption(root+' .bp-track-who','codex');
    await page.selectOption(root+' .bp-track-category','events');
    const next=page.locator(root+' .bp-track-next'),list=page.locator(root+' .bp-track-item');
    const all=[];
    for(let i=0;i<15;i++){
      assert.equal(await list.count(),10);
      all.push(...await list.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.at))));
      if(i<14)await next.click();
    }
    assert.deepEqual(all,run.events.map(e=>e.at));
    assert.equal(await next.getAttribute('aria-disabled'),'true');
    await list.last().click();await assertClock(page,85400);
    assert.equal(await page.getAttribute(selected+' [data-source-run]','data-source-run'),run.id);
    assert.equal(await page.getAttribute(selected+' [data-event-index]','data-event-index'),'149');
  });
}
