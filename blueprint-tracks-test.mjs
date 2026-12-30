import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountTracks,projectTracks,layoutLane,scaleTicks,seekTime} from './blueprint-tracks.js';

// D1 · manually transcribed public millisecond positions from qa/d1-public.json.
// Only the tested events are included here. No original text, local projects or network.
const zero=1770000000000;
function d1(){
  const times=[
    ['codex',0,228376,228395,[170443,195211,204722]],
    ['antigravity',13,225067,225091,[]],
    ['workbuddy',23,92485,92509,[]]
  ];
  const members=times.map(([agent,start,end,submit,failed],index)=>{
    const id='run-'+index;
    const events=failed.map((t,j)=>({taskId:'d1',roundStart:0,agent,id:agent+'-'+j,runId:id,runIndex:index,
      eventIndex:j,type:'toolError',at:zero+t,failed:true,label:'工具失败'}));
    return {id:agent,agent,submitted:true,submittedAt:zero+submit,merged:true,mergedAt:zero+228439,
      events,checks:[],runs:[{id,agent,index,status:'done',started:zero+start,ended:zero+end,elapsed:end-start}]};
  });
  return {taskId:'d1',roundStart:0,range:{start:zero,end:zero+228461},members,
    result:{merged:true,mergedAt:zero+228439,verification:{passed:null,started:null,ended:null}},
    events:members.flatMap(m=>m.events),checks:[]};
}
const find=(p,id)=>p.lanes.find(l=>l.id===id);
const kinds=(p,id,kind)=>find(p,id).points.filter(point=>point.kind===kind);
test('D1 脱敏样本，三条独立执行区间和一条本机轨，最后提交与合并差 44 ms',()=>{
  const full=d1(),original=structuredClone(full),p=projectTracks(full);
  assert.deepEqual(p.lanes.map(l=>l.id),['codex','antigravity','workbuddy','local']);
  assert.deepEqual(p.lanes.map(l=>l.intervals.map(i=>[i.start-zero,i.end-zero])),[
    [[0,228376]],[[13,225067]],[[23,92485]],[]]);
  assert.deepEqual(p.points.filter(e=>e.kind==='submit').map(e=>[e.lane,e.at-zero]),
    [['workbuddy',92509],['antigravity',225091],['codex',228395]]);
  const submit=kinds(p,'codex','submit')[0],merge=kinds(p,'local','merge')[0];
  assert.equal(merge.at-submit.at,44);
  assert.equal(kinds(p,'codex','failure').length,3);
  assert.equal(kinds(p,'workbuddy','failure').length,0);
  for(const width of [150,193,290,670,875]){
    const codex=layoutLane(find(p,'codex').points,width,p);
    const local=layoutLane(find(p,'local').points,width,p);
    assert.ok(codex.some(b=>b.point===submit));assert.ok(local.some(b=>b.point===merge));
  }
  assert.deepEqual(full,original);
});
test('无证据不推断提交、合并、授权等待、重试、节省时间或缺失终点',()=>{
  const full=d1(),m=full.members[0];
  m.submittedAt=null;m.ended=zero+225000;m.status='waiting';m.runs[0].status='stopped';m.runs[0].ended=null;
  full.result.mergedAt=null;
  full.events.push({...full.events[0],id:'perm',type:'permission',at:zero+199000,failed:false,label:'收到权限回执'});
  const p=projectTracks(full),c=find(p,'codex');
  assert.equal(c.intervals.length,0);assert.ok(!c.points.some(e=>['submit','waiting','retry','end'].includes(e.kind)));
  assert.equal(kinds(p,'local','merge').length,0);
  assert.equal(kinds(p,'codex','permission').length,1);assert.doesNotMatch(JSON.stringify(p),/节省|提速|补发/);
});
test('同一人分开的执行区间不会填补空闲，运行中的区间仅画至可核对的已用时间',()=>{
  const full=d1();const m=full.members[0];const r=m.runs[0];
  m.runs=[{...r,started:zero,ended:zero+2000,elapsed:2000},
    {...r,id:'again',index:5,started:zero+2400,ended:zero+2500,elapsed:100},
    {...r,id:'ongoing',index:6,status:'running',started:zero+3000,ended:null,elapsed:500}];
  const c=find(projectTracks(full),'codex');
  assert.deepEqual(c.intervals.map(i=>[i.start-zero,i.end-zero,!!i.open]),[[0,2000,false],[2400,2500,false],[3000,3500,true]]);
  assert.ok(!c.points.some(e=>e.kind==='retry'));
});
test('复用、核对、检查、合并、验收各取独立证据，检查未通过不能变成验收',()=>{
  const f=d1(),[c,a,w]=f.members;
  a.reused=true;a.reusedAt=zero+140;a.runs=[];a.submittedAt=null;
  w.reviewedAt=zero+93000;w.submitted=false;w.submittedAt=null;
  f.result.verification={started:zero+228400,ended:zero+228420,passed:false};
  const p=projectTracks(f);
  assert.equal(kinds(p,'antigravity','submit').length,0);assert.equal(kinds(p,'antigravity','reuse')[0].at,zero+140);
  assert.equal(kinds(p,'workbuddy','review')[0].at,zero+93000);
  assert.deepEqual(find(p,'local').intervals.map(i=>[i.start-zero,i.end-zero]),[[228400,228420]]);
  assert.equal(kinds(p,'local','verification')[0].failed,true);
  assert.equal(kinds(p,'local','accept').length,0);
  f.result.accepted=true;f.result.acceptedAt=zero+228455;
  assert.equal(kinds(projectTracks(f),'local','accept')[0].at,zero+228455);
  f.result.conflict=true;assert.equal(kinds(projectTracks(f),'local','merge').length,0);
  assert.equal(c.runs.length,1);
});
test('同调用同命令的早先失败才标记复测，定位回传原 Entry 或 check，其他来源不得串入',()=>{
  const f=d1(),failure=f.events[0];failure.command='npm test';failure.exitCode=2;
  const c={agent:'codex',at:zero+175000,runId:'run-0',runIndex:0,command:'npm test',exitCode:0};
  f.checks=[c,{...c,at:failure.at},{...c,at:c.at+1,command:'npm run build'},
    {...c,at:c.at+2,runId:'run-1',runIndex:1,agent:'antigravity'}];
  f.events.push({...failure,agent:'workbuddy',taskId:'other'},{...failure,roundStart:3,id:'different'},
    {...failure,runIndex:1,id:'mismatched'},{...failure});
  const p=projectTracks(f);
  assert.equal(kinds(p,'codex','failure').length,3);
  assert.strictEqual(kinds(p,'codex','failure')[0].selected,failure);
  assert.equal(kinds(p,'workbuddy','failure').length,0);
  assert.deepEqual(kinds(p,'codex','retest').map(q=>q.selected),[{...c,check:true}]);
  assert.equal(kinds(p,'codex','check').length,2);assert.equal(kinds(p,'antigravity','check').length,1);
  assert.ok(!('check' in c));assert.equal(kinds(p,'codex','submit')[0].selected,undefined);
});
test('缺时间、非公开事件、错误范围和未知成员不生成伪节点，单时刻与绝对零点可定位',()=>{
  const f=d1();f.members.push({agent:'unknown',runs:[]});
  f.events.push(...['summary','thinking','text','reasoning','bogus'].map(type=>({...f.events[0],type,id:type,label:'NOT_PUBLIC'})),
    {...f.events[0],at:null,id:'untimed'},{...f.events[0],at:zero-1,id:'outside'});
  const p=projectTracks(f);
  assert.equal(p.lanes.length,4);assert.equal(kinds(p,'codex','failure').length,3);assert.doesNotMatch(JSON.stringify(p),/NOT_PUBLIC/);
  for(const range of [{start:null,end:10},{start:10,end:9},{start:0,end:Infinity}]){
    const invalid=projectTracks({...f,range});assert.equal(invalid.valid,false);assert.equal(invalid.points.length,0);
  }
  const instant=projectTracks({range:{start:0,end:0},members:[],result:{merged:true,mergedAt:0}});
  assert.ok(instant.valid);assert.equal(instant.points.length,1);assert.equal(instant.points[0].at,0);
});
test('密集点在可用宽度内留出独立点击区，失败和提交优先可见，所有点仍保留在索引中',()=>{
  const f=d1(),e=f.events[0];
  f.events.push(...Array.from({length:1200},(_,i)=>({...e,id:'progress-'+i,type:'progress',at:zero+i*190,failed:false})));
  const p=projectTracks(f),lane=find(p,'codex');
  assert.equal(lane.points.filter(p=>p.kind==='progress').length,1200);
  for(const width of [128,168,192,244,290,390,716,900,2010]){
    const drawn=layoutLane(lane.points,width,p);
    assert.ok(drawn.length<=24);assert.ok(drawn.some(b=>b.point.kind==='failure'));assert.ok(drawn.some(b=>b.point.kind==='submit'));
    let end=0;
    for(const b of drawn){
      assert.ok(b.left>=end&&b.width>=24&&b.left+b.width<=width);
      assert.ok(b.x>=b.left&&b.x<=b.left+b.width);
      end=b.left+b.width;
    }
  }
});
test('共用标尺可定位首尾和毫秒，坐标超界钳制，窄轨刻度不重叠',()=>{
  const p=projectTracks(d1());
  assert.equal(seekTime(-10,135,160,p),zero);assert.equal(seekTime(215,135,160,p),zero+114231);
  assert.equal(seekTime(330,135,160,p),zero+228461);assert.equal(seekTime(220,135,0,p),null);
  for(const width of [125,175,290,390,840]){
    const ticks=scaleTicks(p,width);
    assert.equal(ticks[0].at,zero);assert.equal(ticks.at(-1).at,zero+228461);
    for(let i=1;i<ticks.length;i++)assert.ok(ticks[i].at>ticks[i-1].at&&ticks[i].x-ticks[i-1].x>=40);
    assert.equal(new Set(ticks.map(t=>t.label)).size,ticks.length);
  }
  const one=projectTracks({range:{start:0,end:0}});
  assert.equal(seekTime(10,0,40,one),0);assert.equal(scaleTicks(one,200).length,1);
  const close=scaleTicks({start:0,end:44},320);assert.notEqual(close[0].label,close.at(-1).label);
});

// Narrow DOM fixture for the component boundary. Browser layout, actual focus
// rendering, motion and the native pointer pipeline belong to the host's QA.
function dom(t,width=680){
  const old=new Map(),observers=new Set(),frames=new Map();
  let nextFrame=0;
  function install(key,value){
    old.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{writable:true,configurable:true,value});
  }
  const doc=new EventTarget(),win=new EventTarget();
  doc.hidden=false;doc.activeElement=null;
  class Element extends EventTarget{
    constructor(tag){
      super();this.tagName=tag.toUpperCase();this.className='';this.children=[];this.parentNode=null;
      this.style={setProperty(name,value){this[name]=String(value)},getPropertyValue(name){return this[name]??''}};
      this.dataset={};this.attributes=new Map();this.hidden=false;this.value='';this.text='';this.pointers=new Set();
    }
    set textContent(v){this.text=String(v);this.replaceChildren()}
    get textContent(){return this.text+this.children.map(child=>child.textContent).join('')}
    setAttribute(k,v){this.attributes.set(k,String(v))}
    getAttribute(k){return this.attributes.get(k)??null}
    removeAttribute(k){this.attributes.delete(k)}
    append(...children){
      for(const child of children){
        if(typeof child==='string')throw Error('fixture only accepts elements');
        child.parentNode=this;this.children.push(child);
      }
    }
    replaceChildren(...children){
      for(const child of this.children){
        if(child.contains(doc.activeElement))doc.activeElement=null;
        child.parentNode=null;
      }
      this.children=[];this.append(...children);
    }
    contains(n){for(let e=n;e;e=e.parentNode)if(e===this)return true;return false}
    closest(sel){
      for(let e=this;e;e=e.parentNode){
        if(sel.split(',').map(s=>s.trim()).some(s=>s.startsWith('.')?
          e.className.split(/\s+/).includes(s.slice(1)):e.tagName===s.toUpperCase()))return e;
      }
      return null;
    }
    getBoundingClientRect(){return {left:110,width,right:110+width}}
    focus(){doc.activeElement=this}
    setPointerCapture(id){this.pointers.add(id)}
    hasPointerCapture(id){return this.pointers.has(id)}
    releasePointerCapture(id){this.pointers.delete(id)}
  }
  doc.createElement=tag=>new Element(tag);
  class Observer{
    constructor(fn){this.fn=fn}
    observe(el){this.el=el;observers.add(this)}
    disconnect(){observers.delete(this)}
  }
  win.requestAnimationFrame=fn=>{const id=++nextFrame;frames.set(id,fn);return id};
  win.cancelAnimationFrame=id=>frames.delete(id);
  win.ResizeObserver=Observer;
  install('document',doc);install('window',win);install('ResizeObserver',Observer);
  t.after(()=>{for(const [key,d] of old){if(d)Object.defineProperty(globalThis,key,d);else delete globalThis[key]}});
  function fire(target,type,fields={}){
    const e=new Event(type,{bubbles:true,cancelable:true});
    Object.defineProperty(e,'target',{value:target});
    for(const [key,value] of Object.entries(fields))Object.defineProperty(e,key,{value});
    for(let n=target;n;n=n.parentNode)n.dispatchEvent(e);
    return e;
  }
  return {doc,win,fire,resize(n=width){
    width=n;for(const o of observers)o.fn([{target:o.el,contentRect:{width}}]);
  },frame(){for(const [id,fn] of [...frames]){frames.delete(id);fn(0)}},
    key:(n,key,more)=>fire(n,'keydown',{key,...more}),
    pointer:(n,type,clientX,extra)=>fire(n,type,{clientX,pointerId:7,isPrimary:true,button:0,...extra})};
}
function descendants(n){
  return [n,...n.children.flatMap(descendants)];
}
const matching=(n,c)=>descendants(n).filter(x=>x.className.split(/\s+/).includes(c));
function one(n,c){
  const matches=matching(n,c);
  assert.equal(matches.length,1,'should expose one '+c);
  return matches[0];
}
function mounted(t,width=680,full=d1()){
  const ui=dom(t,width),seeks=[];
  const tracks=mountTracks({full,seek:(...args)=>seeks.push(args)});
  ui.resize();t.after(()=>tracks.destroy());
  return {...ui,...tracks,seeks,full};
}
test('挂载四轨，播放头跟随绝对时间而不重建按钮、回调或抢走焦点',t=>{
  const {root,update,doc,seeks}=mounted(t,172);
  const ruler=one(root,'bp-track-ruler'),head=one(root,'bp-track-head');
  assert.equal(ruler.getAttribute('role'),'slider');assert.equal(ruler.tabIndex,0);
  assert.deepEqual(matching(root,'bp-track-row').map(n=>n.dataset.track),['codex','antigravity','workbuddy','local']);
  const buttons=matching(root,'bp-track-point');
  assert.ok(buttons.some(n=>n.dataset.kind==='submit'&&Number(n.dataset.at)===zero+228395));
  assert.ok(buttons.some(n=>n.dataset.kind==='merge'&&Number(n.dataset.at)===zero+228439));
  buttons[0].focus();
  for(const ms of [1000,228395,228439,228461,0,56850])update(zero+ms);
  assert.equal(ruler.getAttribute('aria-valuenow'),'56850');
  assert.match(ruler.getAttribute('aria-valuetext'),/00:56\.850/);
  const after=matching(root,'bp-track-point');
  assert.ok(buttons.length===after.length&&buttons.every((b,i)=>b===after[i]));
  assert.strictEqual(one(root,'bp-track-head'),head);assert.strictEqual(doc.activeElement,buttons[0]);
  update(zero-50);assert.equal(ruler.getAttribute('aria-valuenow'),'0');
  update(zero+888888);assert.equal(ruler.getAttribute('aria-valuenow'),'228461');
  assert.deepEqual(seeks,[]);
});
test('按钮按各自的毫秒和来源精确跳转，名称包含可见文字，不能外发原始工具输入',t=>{
  const full=d1();full.events[0].detail='NEVER_SHOW_RAW';
  const {root,fire,seeks}=mounted(t,680,full);
  const points=matching(root,'bp-track-point');
  for(const b of descendants(root).filter(n=>n.tagName==='BUTTON')){
    const visible=b.textContent.trim(),name=b.getAttribute('aria-label')||visible;
    assert.ok(name&&name.includes(visible));
    assert.equal(b.type,'button');
  }
  for(const at of [228395,228439,170443]){
    const b=points.find(n=>Number(n.dataset.at)===zero+at);assert.ok(b);
    fire(b,'click',{detail:0});
  }
  assert.deepEqual(seeks,[[zero+228395],[zero+228439],[zero+170443,full.events[0]]]);
  assert.strictEqual(seeks[2][1],full.events[0]);assert.doesNotMatch(root.textContent,/NEVER_SHOW_RAW/);
});
test('拖动按住后保留焦点和节点、合并连续移动、松手精确收尾，忽略其他指针和右键',t=>{
  const {root,pointer,doc,frame,seeks}=mounted(t,200);
  const ruler=one(root,'bp-track-ruler'),lane=matching(root,'bp-track-lane')[2];
  const before=matching(root,'bp-track-point')[0];before.focus();
  pointer(ruler,'pointerdown',110,{button:2});pointer(ruler,'pointerdown',110,{isPrimary:false});assert.equal(seeks.length,0);
  assert.ok(pointer(lane,'pointerdown',110).defaultPrevented);
  pointer(lane,'pointermove',125);pointer(lane,'pointermove',166);pointer(lane,'pointermove',210);
  pointer(lane,'pointerup',220,{pointerId:3});frame();
  assert.deepEqual(seeks,[[zero],[zero+114231]]);
  pointer(lane,'pointermove',175);pointer(lane,'pointerup',330);frame();
  assert.deepEqual(seeks,[[zero],[zero+114231],[zero+228461]]);
  assert.strictEqual(doc.activeElement,before);
  assert.strictEqual(before,matching(root,'bp-track-point')[0]);
  pointer(lane,'pointermove',110);frame();assert.equal(seeks.length,3);
});
test('滑轨键盘可在前后 1 毫秒、精确事件及首尾之间移动，按钮组可用方向键浏览',t=>{
  const {root,seeks,key,update,doc}=mounted(t);
  const ruler=one(root,'bp-track-ruler');ruler.focus();update(zero+228395);
  key(ruler,'ArrowRight',{shiftKey:true});key(ruler,'ArrowLeft');key(ruler,'ArrowRight');
  key(ruler,'ArrowLeft',{shiftKey:true});key(ruler,'Home');key(ruler,'End');
  assert.deepEqual(seeks.map(s=>s[0]-zero),[228439,228438,228439,228395,0,228461]);
  assert.equal(key(ruler,'Tab').defaultPrevented,false);
  assert.equal(key(ruler,'ArrowLeft',{altKey:true}).defaultPrevented,false);
  const buttons=matching(matching(root,'bp-track-row')[0],'bp-track-point');
  assert.equal(buttons.filter(b=>b.tabIndex===0).length,1);
  buttons[0].focus();key(buttons[0],'ArrowRight');assert.strictEqual(doc.activeElement,buttons[1]);
  key(buttons[1],'End');assert.strictEqual(doc.activeElement,buttons.at(-1));
  assert.equal(seeks.length,6);
});
test('拥挤事件分页并可按成员查找，检查选择带 check 标识，列表关闭不影响回放节点',t=>{
  const f=d1(),e=f.events[0];
  e.command='npm test';
  const check={agent:'codex',runId:'run-0',runIndex:0,at:zero+170444,command:'npm test',exitCode:0};
  f.checks.push(check);
  f.events.push(...Array.from({length:1200},(_,i)=>({...e,id:'i'+i,type:'progress',at:zero+i*190,failed:false})));
  const {root,seeks,fire,doc}=mounted(t,172,f);
  const toggle=one(root,'bp-track-toggle'),list=one(root,'bp-track-list');
  assert.ok(list.hidden);assert.ok(descendants(root).length<220);
  fire(toggle,'click');assert.ok(!list.hidden);assert.equal(toggle.getAttribute('aria-expanded'),'true');
  const first=matching(list,'bp-track-item');
  assert.ok(first.length>0&&first.length<=12);
  fire(one(list,'bp-track-next'),'click');
  assert.notEqual(first[0].dataset.at,matching(list,'bp-track-item')[0].dataset.at);
  const who=one(list,'bp-track-who');who.value='workbuddy';fire(who,'change');
  assert.ok(matching(list,'bp-track-item').every(b=>b.dataset.lane==='workbuddy'));
  who.value='';fire(who,'change');
  const category=one(list,'bp-track-category');category.value='checks';fire(category,'change');
  const row=matching(list,'bp-track-item').find(b=>b.dataset.kind==='retest');
  assert.ok(row);row.focus();fire(row,'click');
  assert.deepEqual(seeks,[[check.at,{...check,check:true}]]);assert.strictEqual(doc.activeElement,row);
  assert.ok(descendants(root).length<260);
  fire(toggle,'click');assert.ok(list.hidden);
});
test('隐藏、失焦和销毁中止拖动，销毁后无输入、尺寸和动画回调',t=>{
  const {root,doc,win,frame,fire,pointer,key,seeks,destroy,resize,update}=mounted(t,300);
  const ruler=one(root,'bp-track-ruler');
  pointer(ruler,'pointerdown',110);pointer(ruler,'pointermove',350);
  doc.hidden=true;fire(doc,'visibilitychange');frame();pointer(ruler,'pointerup',410);
  assert.deepEqual(seeks,[[zero]]);
  doc.hidden=false;fire(doc,'visibilitychange');
  pointer(ruler,'pointerdown',410);pointer(ruler,'pointermove',165);fire(win,'blur');frame();
  assert.deepEqual(seeks,[[zero],[zero+228461]]);
  pointer(ruler,'pointerdown',260);pointer(ruler,'pointermove',130);
  const count=seeks.length,at=ruler.getAttribute('aria-valuenow'),first=matching(root,'bp-track-point')[0];
  destroy();destroy();resize(128);frame();update(zero);
  key(ruler,'Home');fire(first,'click');pointer(ruler,'pointerup',110);pointer(ruler,'pointerdown',410);frame();
  assert.equal(seeks.length,count);assert.strictEqual(matching(root,'bp-track-point')[0],first);
  assert.equal(ruler.getAttribute('aria-valuenow'),at);
});
test('宽窄切换不在拖动中途换指针目标，释放后窄轨保留同一关键帧焦点',t=>{
  const {root,pointer,resize,doc}=mounted(t,690);
  const ruler=one(root,'bp-track-ruler'),m=matching(root,'bp-track-point').find(b=>b.dataset.kind==='merge');
  m.focus();pointer(ruler,'pointerdown',150);resize(128);
  assert.strictEqual(matching(root,'bp-track-point').find(b=>b.dataset.kind==='merge'),m);
  pointer(ruler,'pointerup',175);
  assert.equal(doc.activeElement.dataset.kind,'merge');assert.equal(doc.activeElement.dataset.at,String(zero+228439));
});
test('无范围只显示缺失提示，不抛造假时刻。零时长只保留同一时刻的选择',t=>{
  const {root,destroy,seeks}=mounted(t,130,{range:{start:null,end:null}});
  assert.match(root.textContent,/时间/);assert.equal(matching(root,'bp-track-point').length,0);
  destroy();assert.deepEqual(seeks,[]);
  const zeroView=mountTracks({full:{range:{start:0,end:0},result:{merged:true,mergedAt:0}},seek:at=>seeks.push(at)});
  assert.equal(one(zeroView.root,'bp-track-ruler').getAttribute('aria-disabled'),'true');
  zeroView.destroy();assert.deepEqual(seeks,[]);
});

test('从节点按住拖动不会在松手时再次跳回旧点，取消后不会遗留捕获',t=>{
  const {root,pointer,frame,fire,seeks}=mounted(t,200);
  const b=matching(root,'bp-track-point').find(n=>n.dataset.kind==='merge');
  pointer(b,'pointerdown',309);pointer(b,'pointermove',304);pointer(b,'pointermove',210);frame();
  pointer(b,'pointerup',110);fire(b,'click',{detail:1});
  assert.deepEqual(seeks,[[zero+114231],[zero]]);
  pointer(b,'pointerdown',309);pointer(b,'pointermove',200);pointer(b,'pointercancel',200);frame();
  assert.equal(seeks.length,2);
  pointer(b,'pointerdown',309);pointer(b,'pointerup',309);fire(b,'click',{detail:1});
  assert.deepEqual(seeks.at(-1),[zero+228439]);
});
test('按下节点后发生 ResizeObserver 回调再松开，同一次自然点击仍然到达原始毫秒',t=>{
  const {root,pointer,resize,fire,frame,seeks}=mounted(t,690);
  const b=matching(root,'bp-track-point').find(n=>n.dataset.kind==='merge');
  pointer(b,'pointerdown',798);resize(170);pointer(b,'pointerup',798);
  fire(b,'click',{detail:1});frame();
  assert.deepEqual(seeks,[[zero+228439]]);
});
test('同毫秒两条不同命令可从列表分别选择，退出码和调用身份互不覆盖',t=>{
  const full=d1(),first={...full.events[0],command:'npm test',exitCode:3},other={...first,id:'second',command:'cargo check',eventIndex:10,exitCode:8};
  full.events=[first,other];
  const {root,fire,seeks}=mounted(t,210,full);
  fire(one(root,'bp-track-toggle'),'click');
  const type=one(root,'bp-track-category');type.value='failed';fire(type,'change');
  const list=matching(root,'bp-track-item');
  assert.equal(list.length,2);assert.match(list[0].textContent,/退出码 3/);assert.match(list[1].textContent,/退出码 8/);
  fire(list[0],'click');fire(list[1],'click');
  assert.strictEqual(seeks[0][1],first);assert.strictEqual(seeks[1][1],other);
  assert.equal(seeks[0][0],seeks[1][0]);
});
test('频繁改变可用宽度再恢复，播放头和按键定位仍以原始毫秒为准',t=>{
  const {root,doc,resize,seeks,update,key}=mounted(t,782);
  const ruler=one(root,'bp-track-ruler');
  ruler.focus();update(zero+228395);
  for(const w of [128,600,220,188,725,230,146,599,180])resize(w);
  assert.strictEqual(doc.activeElement,ruler);
  assert.equal(ruler.getAttribute('aria-valuenow'),'228395');
  key(ruler,'ArrowRight',{shiftKey:true});
  assert.deepEqual(seeks,[[zero+228439]]);
});
