// All times are absolute integer milliseconds. No clock, dispatch or file access.
const people={codex:'Codex',antigravity:'Antigravity',workbuddy:'WorkBuddy'};
const publicEvents={
  plan:'执行计划',tool:'调用工具',result:'工具回执',toolError:'工具失败',moduleReceipt:'文件回读',
  progress:'进度回执',inputs:'读取资料',artifacts:'成果回读',usage:'用量回执',warning:'收到提示',
  permission:'权限回执',waiting:'等待',retry:'重试'
};
const chip={submit:'提交',reuse:'复用',review:'核对',merge:'合并',accept:'验收',
  check:'检查',retest:'复测',verification:'检查',waiting:'等待',retry:'重试'};
const priority={merge:100,submit:99,reuse:98,review:97,accept:96,failure:95,callFailure:94,
  retest:91,verification:90,check:86,retry:81,waiting:80,stop:76,permission:74,moduleReceipt:65,
  artifacts:64,warning:59,start:43,end:42,verifyStart:40,result:30,tool:28,progress:12};
const items=value=>Array.isArray(value)?value:[];
const ms=n=>Number.isSafeInteger(n)&&n>=0;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const byTime=(a,b)=>a.at-b.at;
const within=(at,r)=>ms(at)&&at>=r.start&&at<=r.end;
const fraction=(at,r)=>r.end===r.start?0:clamp((at-r.start)/(r.end-r.start),0,1);
const maxMarks=24;
const signature=e=>e.runId&&ms(e.runIndex)&&e.command?
  JSON.stringify([e.agent,e.runId,e.runIndex,e.command]):null;

// Preserve evidence from the selected round. A tool return, a submitted module,
// a successful check and a local merge are four independent observations.
export function projectTracks(full){
  const {start,end}=full?.range??{};
  const view={start,end,valid:ms(start)&&ms(end)&&end>=start,lanes:[],points:[]};
  if(!view.valid)return view;
  const lanes=new Map(),calls=new Map();
  function lane(id,name){
    const row={id,name,intervals:[],points:[]};
    lanes.set(id,row);view.lanes.push(row);return row;
  }
  function point(row,at,kind,label,failed=false,selected){
    if(!within(at,view))return;
    const p={at,kind,label,failed,lane:row.id,name:row.name,selected};
    row.points.push(p);view.points.push(p);
  }
  function interval(row,a,b,open=false){
    if(!ms(a)||!ms(b)||b<=a||b<=start||a>=end)return;
    row.intervals.push({start:Math.max(a,start),end:Math.min(b,end),open});
  }
  for(const m of items(full.members)){
    const id=m?.agent;
    if(typeof id!=='string'||!Object.hasOwn(people,id)||lanes.has(id))continue;
    const row=lane(id,people[id]);
    for(const r of items(m.runs)){
      if(!r||r.agent!==id||!ms(r.index))continue;
      calls.set(r.index,r);
      const open=r.status==='running'&&r.ended==null&&ms(r.started)&&ms(r.elapsed);
      interval(row,r.started,open?r.started+r.elapsed:r.ended,open);
      point(row,r.started,'start','开始执行');
      if(r.status==='failed'||r.status==='rejected')point(row,r.ended,'callFailure',r.status==='failed'?'调用失败':'调用被拒',true);
      else if(r.status==='stopped')point(row,r.ended,'stop','调用停止');
      else if(r.status==='done')point(row,r.ended,'end','执行结束');
    }
    if(m.reused)point(row,m.reusedAt,'reuse','复用已有成果');
    else if(m.submitted)point(row,m.submittedAt,'submit','提交');
    point(row,m.reviewedAt,'review','已核对，无需修改');
  }
  const local=lane('local','检查与合并'),result=full.result??{},v=result.verification;
  if(v){
    interval(local,v.started,v.ended);
    point(local,v.started,'verifyStart','开始检查');
    if(!ms(v.started)||v.ended>=v.started){
      point(local,v.ended,'verification',v.passed===false?'检查未通过':v.passed===true?'检查通过':'检查结束，结果未知',v.passed===false);
    }
  }
  if(result.merged&&!result.conflict)point(local,result.mergedAt,'merge','本机合并');
  if(result.accepted)point(local,result.acceptedAt,'accept','人工验收');
  const source=e=>{
    const run=calls.get(e?.runIndex);
    return run&&run.agent===e.agent&&(e.runId==null||e.runId===run.id)&&
      (e.taskId==null||e.taskId===full.taskId)&&(e.roundStart==null||e.roundStart===full.roundStart)&&
      within(e.at,view);
  };
  const earliestFailure=new Map(),seen=new Set();
  for(const e of items(full.events)){
    if(!source(e)||!Object.hasOwn(publicEvents,e.type))continue;
    if(e.id&&seen.has(e.id))continue;
    if(e.id)seen.add(e.id);
    const failed=e.failed===true||e.type==='toolError';
    const key=failed&&signature(e);
    if(key)earliestFailure.set(key,Math.min(e.at,earliestFailure.get(key)??Infinity));
    point(lanes.get(e.agent),e.at,failed?'failure':e.type,failed?'工具失败':publicEvents[e.type],failed,e);
  }
  for(const c of items(full.checks)){
    if(!source(c))continue;
    const key=signature(c);
    const retest=key&&earliestFailure.get(key)<c.at;
    const failed=Number.isSafeInteger(c.exitCode)&&c.exitCode!==0;
    point(lanes.get(c.agent),c.at,retest?'retest':'check',retest?'同一命令复测':'检查记录',failed,{...c,check:true});
  }
  for(const row of view.lanes)row.points.sort(byTime);
  view.points.sort(byTime);
  return view;
}

export function seekTime(clientX,left,width,range){
  if(!Number.isFinite(clientX)||!Number.isFinite(left)||!Number.isFinite(width)||width<=0||
     !ms(range?.start)||!ms(range?.end)||range.end<range.start)return null;
  const ratio=clamp((clientX-left)/width,0,1);
  return range.start+Math.round(ratio*(range.end-range.start));
}

function elapsed(value,precise=true){
  const seconds=Math.floor(value/1000);
  const whole=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  return precise?whole+'.'+String(value%1000).padStart(3,'0'):whole;
}
const tickSteps=[1,2,5,10,20,50,100,200,250,500,1000,2000,5000,10000,15000,30000,60000,120000,300000,600000,900000,1800000,3600000];
export function scaleTicks(range,width){
  const {start,end}=range;
  const duration=end-start;
  if(!ms(start)||!ms(end)||duration<0||!(width>0)||!Number.isFinite(width))return [];
  const step=tickSteps.find(n=>n>=duration/Math.max(1,Math.min(12,width/76)))??Math.ceil(duration/6);
  const precise=duration!==0&&step<1000;
  const tick=delta=>({at:start+delta,x:fraction(start+delta,range)*width,label:elapsed(delta,precise)});
  const ticks=[tick(0)];
  if(!duration)return ticks;
  const edge=Math.max(56,elapsed(duration,precise).length*8+24);
  for(let t=step;t<duration;t+=step){
    const next=tick(t);
    if(next.x>=edge&&width-next.x>=edge&&next.label!==ticks.at(-1).label)ticks.push(next);
  }
  ticks.push(tick(duration));
  return ticks;
}

// Fit independent hit targets inside a lane. Never shift the evidence time to
// make room: x is the true time, left is only the hit box. Overflow stays in the list.
export function layoutLane(points,width,range){
  if(!Number.isFinite(width)||width<24)return [];
  const result=[];
  const rank=p=>priority[p.kind]??10;
  const candidates=points.slice().sort((a,b)=>rank(b)-rank(a)||byTime(a,b));
  for(const point of candidates){
    if(result.length===maxMarks)break;
    const x=width*fraction(point.at,range);
    const slot=result.findIndex(b=>b.x>x);
    const index=slot<0?result.length:slot;
    const prev=result[index-1],next=result[index];
    const lo=prev?prev.left+prev.width+2:0,hi=next?next.left-2:width;
    const size=Object.hasOwn(chip,point.kind)?(width<155?28:width<250?32:38):24;
    if(x<lo||x>hi||hi-lo<size)continue;
    result.splice(index,0,{point,x,left:clamp(x-size/2,lo,hi-size),width:size});
  }
  return result;
}
const px=n=>n+'px';
const pct=n=>n*100+'%';
function element(tag,name,text){
  const n=document.createElement(tag);
  n.className='bp-track-'+name;
  if(text!=null)n.textContent=text;
  if(tag==='button')n.type='button';
  return n;
}
function options(name,label,values){
  const select=element('select',name);
  select.setAttribute('aria-label',label);
  for(const [value,text] of values){
    const choice=element('option','option',text);
    choice.value=value;select.append(choice);
  }
  return select;
}
const checks=new Set(['check','retest','verification','verifyStart']);
const milestones=new Set(['submit','reuse','review','merge','accept']);
function pointText(p){
  const code=p.selected?.exitCode;
  return p.label+(Number.isSafeInteger(code)?' · 退出码 '+code:'');
}
function annotate(b,p,targets){
  b.dataset.kind=p.kind;b.dataset.at=String(p.at);b.dataset.lane=p.lane;
  if(p.failed)b.dataset.failed='true';
  targets.set(b,p);
}

// Keep the full, ordered index in memory. Only one page of buttons exists at a time.
function addIndex(root,toggle,view,targets,signal){
  const list=element('div','list'),body=element('div','items'),filters=element('div','filters');
  const who=options('who','按轨道筛选',[['','所有轨道'],...view.lanes.map(l=>[l.id,l.name])]);
  const category=options('category','按节点类型筛选',[
    ['','全部节点'],['failed','失败记录'],['milestones','提交与合并'],['checks','检查与复测'],['events','公开回执']
  ]);
  const previous=element('button','prev','上一页'),next=element('button','next','下一页');
  const count=element('span','page'),pager=element('div','pager');
  count.setAttribute('aria-live','polite');
  filters.append(who,category);pager.append(previous,count,next);list.append(filters,body,pager);
  list.hidden=true;root.append(list);toggle.setAttribute('aria-expanded','false');
  let subset=view.points,page=0;
  const limit=10;
  function draw(){
    const start=page*limit;
    const shown=subset.slice(start,start+limit);
    const nodes=shown.map(p=>{
      const b=element('button','item');
      annotate(b,p,targets);
      if(p.lane!=='local')b.dataset.agent=p.lane;
      b.append(element('time','time',elapsed(p.at-view.start)),element('span','person',p.name),element('span','event',pointText(p)));
      return b;
    });
    if(!nodes.length)nodes.push(element('span','empty','没有符合条件的节点'));
    body.replaceChildren(...nodes);body.scrollTop=0;
    count.textContent=subset.length?(start+1)+'–'+(start+shown.length)+' / '+subset.length:'0 / 0';
    previous.setAttribute('aria-disabled',String(page===0));
    next.setAttribute('aria-disabled',String(start+limit>=subset.length));
  }
  function filter(){
    page=0;
    subset=view.points.filter(p=>{
      if(who.value&&p.lane!==who.value)return false;
      switch(category.value){
        case 'failed':return p.failed;
        case 'milestones':return milestones.has(p.kind);
        case 'checks':return checks.has(p.kind);
        case 'events':return !!p.selected&&!p.selected.check;
        default:return true;
      }
    });
    draw();
  }
  toggle.addEventListener('click',()=>{
    list.hidden=!list.hidden;toggle.setAttribute('aria-expanded',String(!list.hidden));
    if(!list.hidden)draw();
  },{signal});
  filters.addEventListener('change',filter,{signal});
  previous.addEventListener('click',()=>{if(page>0){page--;draw()}},{signal});
  next.addEventListener('click',()=>{if((page+1)*limit<subset.length){page++;draw()}},{signal});
}
function addRow(board,lane,range){
  const row=element('div','row'),track=element('div','lane'),marks=element('div','marks');
  track.append(element('i','bed'));
  row.dataset.track=lane.id;
  if(lane.id!=='local')row.dataset.agent=lane.id;
  row.setAttribute('role','group');row.setAttribute('aria-label',lane.name);
  const label=element('span','name',lane.name);
  label.title=lane.name+' · '+(lane.points.length?lane.points.length+' 个节点':'暂无带时间的记录');
  // Omit excess bars instead of joining disjoint intervals. All starts and
  // recorded ends remain reachable through the paginated index.
  for(const interval of lane.intervals.slice(0,maxMarks)){
    const segment=element('i','interval');
    segment.style.left=pct(fraction(interval.start,range));
    segment.style.width=pct(fraction(interval.end,range)-fraction(interval.start,range));
    if(interval.open)segment.dataset.open='true';
    track.append(segment);
  }
  if(!lane.points.length&&!lane.intervals.length){
    track.append(element('span','unknown','无时刻记录'));
  }
  track.append(marks);row.append(label,track);board.append(row);
  return {lane,marks,buttons:[]};
}
function drawLane(row,width,range,targets){
  const active=document.activeElement;
  const previous=row.buttons;
  const focus=previous.indexOf(active);
  const chosen=targets.get(focus<0?previous.find(b=>b.tabIndex===0):active);
  const retained=new Map(previous.map(b=>[targets.get(b),b]));
  const slots=layoutLane(row.lane.points,width,range);
  let nearest=0;
  row.buttons=slots.map(({point:p,x,left,width:size},i)=>{
    if(chosen&&Math.abs(p.at-chosen.at)<Math.abs(slots[nearest].point.at-chosen.at))nearest=i;
    let b=retained.get(p);
    if(!b){
      const caption=chip[p.kind]??'';
      b=element('button','point',caption);
      annotate(b,p,targets);
      if(caption){b.dataset.chip='true';b.append(element('i','pin'))}
      const info=[p.name,pointText(p),elapsed(p.at-range.start)].join(' · ');
      b.title=info;
      b.setAttribute('aria-label',caption&&!info.includes(caption)?caption+' · '+info:info);
    }
    b.style.left=px(left);
    if(b.style.width!==px(size))b.style.width=px(size);
    b.style.setProperty('--bt-pin',px(x-left));
    return b;
  });
  const changed=previous.length!==row.buttons.length||previous.some((b,i)=>b!==row.buttons[i]);
  if(changed)row.marks.replaceChildren(...row.buttons);
  for(const [i,b] of row.buttons.entries()){
    const tab=i===nearest?0:-1;
    if(b.tabIndex!==tab)b.tabIndex=tab;
  }
  if(focus>=0&&row.buttons.length&&document.activeElement!==row.buttons[nearest]){
    row.buttons[nearest].focus({preventScroll:true});
  }
}
function drawScale(ruler,lines,range,width){
  const ticks=scaleTicks(range,width);
  const labels=ruler.children,rules=lines.children;
  if(labels.length===ticks.length&&rules.length===ticks.length){
    for(const [i,{x,label}] of ticks.entries()){
      if(labels[i].textContent!==label)labels[i].textContent=label;
      labels[i].style.left=px(x);rules[i].style.left=px(x);
    }
    return;
  }
  ruler.replaceChildren(...ticks.map(({x,label},i)=>{
    const n=element('span','tick',label);n.style.left=px(x);
    if(i===0)n.dataset.edge='start';
    else if(i===ticks.length-1)n.dataset.edge='end';
    n.setAttribute('aria-hidden','true');return n;
  }));
  lines.replaceChildren(...ticks.map(({x})=>{
    const n=element('i','line');n.style.left=px(x);return n;
  }));
}
function navigatePoint(e,rows){
  const row=rows.find(r=>r.buttons.includes(e.target));
  if(!row)return;
  const index=row.buttons.indexOf(e.target);
  let next;
  switch(e.key){
    case 'ArrowLeft':next=index-1;break;
    case 'ArrowRight':next=index+1;break;
    case 'Home':next=0;break;
    case 'End':next=row.buttons.length-1;break;
    default:return;
  }
  e.preventDefault();
  for(const b of row.buttons)b.tabIndex=-1;
  const target=row.buttons[clamp(next,0,row.buttons.length-1)];
  target.tabIndex=0;target.focus({preventScroll:true});
}
function navigateTime(e,view,at,move){
  const {start,end,points}=view;
  const page=Math.max(1,Math.round((end-start)/10));
  let next;
  switch(e.key){
    case 'Home':next=start;break;
    case 'End':next=end;break;
    case 'ArrowUp':case 'ArrowRight':next=e.shiftKey?(points.find(p=>p.at>at)?.at??end):at+1;break;
    case 'ArrowDown':case 'ArrowLeft':next=e.shiftKey?(points.findLast(p=>p.at<at)?.at??start):at-1;break;
    case 'PageUp':next=at+page;break;
    case 'PageDown':next=at-page;break;
    default:return;
  }
  e.preventDefault();
  if(start!==end)move(clamp(next,start,end));
}

export function mountTracks({full,seek,highlight}){
  if(typeof seek!=='function')throw new TypeError('时间轴需要跳转回调');
  const view=projectTracks(full);
  const root=document.createElement('section');
  root.className='bp-tracks';root.setAttribute('aria-label','协作时间轴');
  if(!view.valid){
    root.append(element('span','empty','没有可核实的时间范围'));
    return {root,update(){return false},destroy(){return false}};
  }
  const {start,end}=view;
  const life=new AbortController(),{signal}=life,targets=new WeakMap();
  const board=element('div','board'),top=element('div','top');
  const toggle=element('button','toggle','节点 · '+view.points.length);
  const ruler=element('div','ruler'),grid=element('div','grid'),lines=element('div','lines'),head=element('i','head');
  grid.setAttribute('aria-hidden','true');
  ruler.setAttribute('role','slider');ruler.setAttribute('aria-label','多轨回放时间');
  ruler.setAttribute('aria-valuemin','0');ruler.setAttribute('aria-valuemax',String(end-start));
  ruler.setAttribute('aria-disabled',String(start===end));ruler.tabIndex=start===end?-1:0;
  ruler.title='拖动定位 · 方向键微调 1 毫秒 · Shift 加方向键跳到相邻节点';
  ruler.setAttribute('aria-description',ruler.title);
  top.append(toggle,ruler);board.append(top);root.append(board);
  const rows=view.lanes.map(l=>addRow(board,l,view));
  grid.append(lines,head);board.append(grid);
  addIndex(root,toggle,view,targets,signal);

  let at=start,painted=null,lastWidth=0,pendingWidth=0,drag=null,frame=null,redraw=null,ignoreClick=null;
  function update(when){
    if(signal.aborted||!Number.isFinite(when))return;
    at=clamp(Math.round(when),start,end);
    if(at===painted||document.hidden)return;
    head.style.left=pct(fraction(at,view));
    ruler.setAttribute('aria-valuenow',String(at-start));
    ruler.setAttribute('aria-valuetext',elapsed(at-start)+' / '+elapsed(end-start));
    painted=at;
  }
  function move(when,selected,lane){
    if(signal.aborted||document.hidden||!within(when,view))return;
    highlight?.(lane);
    update(when);
    if(selected)seek(when,selected);else seek(when);
  }
  function resize(width){
    if(signal.aborted||!(width>0))return;
    if(drag||redraw!==null||document.hidden){pendingWidth=width;return}
    if(Math.abs(width-lastWidth)<0.5)return;
    lastWidth=width;
    drawScale(ruler,lines,view,width);
    for(const row of rows)drawLane(row,width,view,targets);
  }
  const observer=new ResizeObserver(([entry])=>resize(entry.contentRect.width));
  observer.observe(ruler);
  function flushWidth(){
    redraw=null;
    if(!signal.aborted&&pendingWidth&&!document.hidden&&!drag){
      const width=pendingWidth;pendingWidth=0;resize(width);
    }
  }
  function release(afterClick=false){
    if(frame!==null){window.cancelAnimationFrame(frame);frame=null}
    const previous=drag;drag=null;
    if(previous?.target.hasPointerCapture(previous.id))previous.target.releasePointerCapture(previous.id);
    if(redraw!==null){window.cancelAnimationFrame(redraw);redraw=null}
    // A normal button click arrives after pointerup. Do not detach that
    // button while the browser is still delivering the user's activation.
    if(afterClick===true&&pendingWidth&&!signal.aborted&&!document.hidden)redraw=window.requestAnimationFrame(flushWidth);
    else flushWidth();
  }
  function dragTo(x){
    const next=seekTime(x,drag.left,drag.width,view);
    if(next!==null&&next!==drag.last){drag.last=next;move(next,undefined,drag.lane)}
  }
  board.addEventListener('pointerdown',e=>{
    if(document.hidden||drag||e.isPrimary===false||e.button!==0||start===end)return;
    const area=e.target.closest('.bp-track-ruler,.bp-track-lane');
    if(!area)return;
    const button=e.target.closest('button'),target=button??area;
    const {left,width}=ruler.getBoundingClientRect();
    if(width<=0)return;
    e.preventDefault();
    target.setPointerCapture(e.pointerId);
    ignoreClick=null;
    drag={id:e.pointerId,target,button,left,width,origin:e.clientX,x:e.clientX,moved:false,last:null};
    if(highlight)drag.lane=area.closest('.bp-track-row')?.dataset.track;
    if(!button)dragTo(e.clientX);
  },{signal});
  board.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(drag.button&&!drag.moved&&Math.abs(e.clientX-drag.origin)<4)return;
    drag.moved=true;drag.x=e.clientX;
    if(frame===null)frame=window.requestAnimationFrame(()=>{
      frame=null;
      if(drag)dragTo(drag.x);
    });
  },{signal});
  board.addEventListener('pointerup',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const moved=drag.moved||Math.abs(e.clientX-drag.origin)>=4;
    const clicking=!!drag.button&&!moved;
    if(drag.button&&moved)ignoreClick=drag.button;
    try{
      if(!drag.button||moved)dragTo(e.clientX);
    }finally{release(clicking)}
  },{signal});
  function cancel(e){
    if(drag&&e.pointerId===drag.id)release();
  }
  board.addEventListener('pointercancel',cancel,{signal});
  board.addEventListener('lostpointercapture',cancel,{signal});
  window.addEventListener('blur',release,{signal});
  document.addEventListener('visibilitychange',()=>{
    release();
    if(!document.hidden)update(at);
  },{signal});
  root.addEventListener('click',e=>{
    const b=e.target.closest('button');
    const point=targets.get(b);
    if(!point)return;
    if(b===ignoreClick&&e.detail){ignoreClick=null;return}
    move(point.at,point.selected,point.lane);
  },{signal});
  board.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||document.hidden)return;
    if(e.target===ruler)navigateTime(e,view,at,move);
    else navigatePoint(e,rows);
  },{signal});
  function destroy(){
    if(signal.aborted)return;
    life.abort();observer.disconnect();release();
  }
  update(start);
  return {root,update,destroy};
}
