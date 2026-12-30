'use strict';

// The intervals describe adapter invocations. A running client can also be
// waiting for tools or the network. Report concurrency, never inferred savings.
function runningAgents(task){
  if(!task||task.status!=='running')return [];
  return [...new Set((task.runs??[]).filter(r=>r.status==='running').map(r=>r.agent))];
}

function measureTeam(runs,now=Date.now()){
  const groups=new Map(),edges=[];
  const token=n=>Number.isSafeInteger(n)&&n>=0;
  let total=null,cache=0,receipts=0,credits=null,failed=0,failedReceipts=0,failedCost=null,untimed=0,partial=false;
  let nestedCount=0,nestedTotal=0;
  for(const r of runs){
    const row=groups.get(r.agent)??{agent:r.agent,segments:[],calls:0,total:null,receipts:0};
    groups.set(r.agent,row);row.calls++;
    const bad=r.status==='failed'||r.status==='stopped'||r.status==='rejected';
    if(bad)failed++;
    const end=r.status==='running'?now:r.ended;
    if(Number.isFinite(r.started)&&Number.isFinite(end)&&end>=r.started){
      row.segments.push({start:r.started,end,status:r.status,role:r.role,id:r.id});
      edges.push([r.started,r.agent,1],[end,r.agent,-1]);
    }else untimed++;
    const u=r.usage;
    if(token(u?.total)){
      const extra=r.nestedUsage;
      const included=extra?.included===true&&token(extra.total)&&token(extra.count);
      if(included){nestedCount+=extra.count;nestedTotal+=extra.total}
      else if(extra)partial=true;
      const amount=u.total+(included?extra.total:0);
      total=(total??0)+amount;receipts++;
      row.total=(row.total??0)+amount;row.receipts++;
      if(bad){failedCost=(failedCost??0)+amount;failedReceipts++}
      if(cache!==null)cache=token(u.cache)&&u.cache<=u.total&&(!included||token(extra.cache)&&extra.cache<=extra.total)?
        cache+u.cache+(included?extra.cache:0):null;
    }
    if(r.agent==='workbuddy'&&Number.isFinite(r.credits)&&r.credits>=0)credits=(credits??0)+r.credits;
    if(r.partialLedger||Number.isFinite(r.meterTotal)&&u&&r.meterTotal!==u.total)partial=true;
  }
  if(!receipts)cache=null;
  edges.sort((a,b)=>a[0]-b[0]);
  const live=new Map();
  let active=0,peak=0,shared=0,triple=0;
  const start=edges[0]?.[0]??0;
  let last=start;
  for(const [time,agent,delta] of edges){
    const amount=time-last;
    if(amount>0){
      peak=Math.max(peak,live.size);
      if(live.size>0)active+=amount;
      if(live.size>=2)shared+=amount;
      if(live.size>=3)triple+=amount;
    }
    const count=(live.get(agent)||0)+delta;
    if(count)live.set(agent,count);else live.delete(agent);
    last=time;
  }
  return {rows:[...groups.values()],start,duration:last-start,active,shared,triple,peak,untimed,
    nestedCount,nestedTotal,receipts,total,cache,noncache:cache===null?null:total-cache,credits,failed,failedCost,failedReceipts,partial};
}

function teamTime(ms){
  if(ms<1000)return Math.round(ms)+' 毫秒';
  const seconds=Math.round(ms/100)/10;
  return seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+Math.round(seconds%60*10)/10+' 秒';
}
function renderTeamInsights(t){
  const panel=el('team-insights'),jump=el('jump-team'),cost=el('team-cost'),calls=t.runs||[];
  panel.hidden=jump.hidden=cost.hidden=!(calls.length&&(t.agents?.length>1||calls.length>1));
  if(panel.hidden)return;
  const result=measureTeam(calls),f=n=>n===null?'未记录':n.toLocaleString('zh-CN');
  const round=el('team-round');
  const start=t.roundStart??(t.deskReview?t.evidenceStart:undefined);
  const since=Number.isSafeInteger(start)&&start>0&&start<=calls.length?start:0;
  round.hidden=!since;
  if(since){
    const runs=calls.slice(since),recent=measureTeam(runs);
    const simultaneous=recent.triple?'三人同时 '+teamTime(recent.triple):recent.shared?'多人同时 '+teamTime(recent.shared):'未观察到重叠';
    const metered=recent.receipts?f(recent.total)+' Token'+(recent.receipts<runs.length?'（部分）':''):'用量待回传';
    round.textContent=['本轮 '+runs.length+' 次调用',metered,recent.peak?simultaneous:'',recent.credits!==null?'WorkBuddy '+recent.credits.toFixed(2)+' 积分':''].filter(Boolean).join(' · ');
  }
  const overlap=result.triple?'三人同时 '+teamTime(result.triple):result.shared?'多人同时 '+teamTime(result.shared):'未观察到重叠';
  cost.textContent=[since?'本轮 '+(calls.length-since)+' 次调用':'',(since?'累计 ':'')+calls.length+' 次调用',t.elapsed?'执行耗时 '+teamTime(t.elapsed):'',
    t.selfDev?(t.selfResult?.ok?'验收后已更新':t.status==='running'?'开发与验收中':t.status==='review'?'等待发布确认':t.verification?.passed?'本机初检通过 · 未发布':'未完成验收'):
    t.localCheck?(t.status==='running'?'合并后进行本机初检':'本机初检 · 未复核业务功能'):t.reviewPassed?'复核通过':t.parallel?'严格验收':''].filter(Boolean).join('　');
  const peak=!result.peak?'运行时段待记录':t.agents.length>1?overlap:'累计运行 '+teamTime(result.active);
  el('team-caption').textContent=(since?'整段对话 · ':'')+'调用时段与消耗 · '+peak;
  const chart=el('team-lines');
  const ns='http://www.w3.org/2000/svg';
  const parts=result.rows.map(row=>{
    const line=node('div','','team-line');
    const label=node('strong',names[row.agent]||'未记录');
    const track=document.createElementNS(ns,'svg');
    track.classList.add('team-track');
    track.setAttribute('viewBox','0 0 1000 12');track.setAttribute('preserveAspectRatio','none');
    track.setAttribute('aria-label',label.textContent+' · '+row.calls+' 次调用');
    for(const s of row.segments){
      const title=document.createElementNS(ns,'title');
      title.textContent=[s.role||'执行',stamp(s.start),teamTime(s.end-s.start),s.status==='rejected'?'未采纳':labels[s.status]||s.status].join(' · ');
      const mark=document.createElementNS(ns,'rect');
      mark.setAttribute('x',String((s.start-result.start)*1000/Math.max(result.duration,1)));
      mark.setAttribute('width',String((s.end-s.start)*1000/Math.max(result.duration,1)));
      mark.setAttribute('y','1');mark.setAttribute('height','10');mark.setAttribute('rx','4');
      mark.setAttribute('data-status',s.status);mark.append(title);track.append(mark);
    }
    const sum=node('small',row.calls+' 次 · '+(row.receipts?f(row.total)+' Token'+(row.receipts<row.calls?'（部分）':''):'用量未记录'));
    line.append(label,track,sum);return line;
  });
  chart.replaceChildren(...parts);
  const spend=[result.receipts?'已记录 '+f(result.total)+' Token':'暂无 Token 回执',
    '覆盖 '+result.receipts+'/'+calls.length+' 次','缓存读取 '+f(result.cache),'扣除缓存读取后 '+f(result.noncache)];
  if(result.nestedCount)spend.push('含客户端内部子助手 '+result.nestedCount+' 个，共 '+f(result.nestedTotal)+' Token');
  if(result.credits!==null)spend.push('WorkBuddy 已记 '+result.credits.toFixed(2)+' 积分');
  el('team-tokens').textContent=spend.join(' · ');
  const loss=el('team-loss');loss.hidden=!result.failed;
  if(!loss.hidden)loss.textContent=(calls.some(r=>r.status==='rejected')?'失败或停止、未采纳合计 ':'失败或停止 ')+result.failed+' 次 · '+
    (result.failedReceipts?f(result.failedCost)+' Token 已计入上方':'消耗未返回')+
    (result.failedReceipts<result.failed?' · 有 '+(result.failed-result.failedReceipts)+' 次用量未知':'');
  el('team-footnote').textContent=[result.partial?'部分回执与账本有差异或索引不全，详见执行记录。':'',
    result.untimed?result.untimed+' 次缺少完整时间，未画入时间轴。':'',
    result.duration?'图示跨度 '+teamTime(result.duration)+'，包含等待。红色为失败、停止或未采纳。':'',
    '重叠表示客户端同时运行。Token 不能换算为订阅百分比。'].filter(Boolean).join(' ');
}

// Only the public adapter timeline is replayed. The aggregate conversation and
// billing details outside this section always describe the complete task.
let moduleView=null;
// A module run belongs to the message that started it. Keep subsequent receipts below it.
function positionModuleGroup(t,entries,articles,group,transcript){
  if(!t.modules?.length){
    if(group.parentElement===transcript)el('live-reply').after(group);
    return;
  }
  const round=t.runs?.slice(t.roundStart||0);
  const first=round?.find(r=>['并行开发','单模块开发','单模块追改'].includes(r.role)&&Number.isFinite(r.started));
  let index=-1;
  if(first)index=entries.findIndex((e,i)=>i>0&&e.kind!=='user'&&
    (typeof e.at==='number'?e.at:Date.parse(e.at))>=first.started);
  if(index<0&&!['running','queued'].includes(t.status)&&entries.at(-1)?.kind==='answer')index=entries.length-1;
  const next=index<0?null:articles[index];
  // In particular, do not remove and reattach focused controls on each poll.
  if(group.parentElement!==transcript||group.nextElementSibling!==next)transcript.insertBefore(group,next);
  group.setAttribute('aria-live','off');
}
// Branches represent independent contributions to the same local merge.
// A tool or transport receipt is not a module submission.
function drawMergeMap(map,members){
  map.replaceChildren();
  const add=(parent,tag,attrs)=>{
    const el=document.createElementNS(map.namespaceURI,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    parent.append(el);return el;
  };
  for(const [i,{m}] of members.entries()){
    const y=5+22*i/(members.length-1);
    const branch=add(map,'g',{'data-branch':m.agent});
    const d='M5 '+y+' H20 C37 '+y+' 39 16 56 16 H72';
    add(branch,'path',{d,class:'merge-track'});
    add(branch,'circle',{cx:5,cy:y,r:3.1,class:'merge-port'});
    add(branch,'path',{d,class:'merge-delivery',pathLength:100,'stroke-dasharray':'17 120'});
  }
  const joint=add(map,'g',{class:'merge-joint'});
  add(joint,'circle',{cx:80,cy:16,r:8});
  add(joint,'path',{d:'m76 16 2.6 2.8 5.4-5.7',class:'merge-check',pathLength:100});
}
function paintMerge(members,task,replay){
  const flow=el('merge-flow'),map=el('merge-map'),caption=el('merge-caption');
  if(replay||members.length<2){
    if(!flow.hidden)flow.hidden=true;
    flow.viewKey=null;
    return;
  }
  const key=JSON.stringify([task.id,task.roundStart,members.map(x=>x.m.agent)]);
  const fresh=flow.viewKey!==key;
  if(fresh){
    flow.hidden=false;flow.viewKey=key;
    drawMergeMap(map,members);
  }
  let ready=0,merged=0,reviewed=0,blocked=false,saved=false,paused=false;
  const files=new Set();
  for(const [i,{m,last}] of members.entries()){
    const branch=map.children[i],before=branch.dataset.state;
    const state=last?.status==='running'?'running':m.status;
    if(state==='ready')ready++;
    if(state==='reviewed')reviewed++;
    if(state==='done'){
      merged++;
      for(const file of m.files??[])files.add(file);
    }
    if(state==='saved')saved=true;
    if(['blocked','stopped','failed','interrupted'].includes(state))blocked=true;
    if(state==='paused')paused=true;
    if(before===state)continue;
    branch.dataset.state=state;
    if(!fresh&&!m.reused&&(state==='ready'||state==='done'&&before!=='ready')){
      const trail=branch.querySelector('.merge-delivery');
      deskMotion.play(trail,[{strokeDashoffset:'17px',opacity:0},{opacity:1,offset:.18},
        {opacity:1,offset:.72},{strokeDashoffset:'-100px',opacity:0}],620,'cubic-bezier(.36,.08,.22,1)');
      deskMotion.appear(branch.querySelector('.merge-port'),-2,310);
    }
  }
  const total=members.length;
  const stage=blocked?'blocked':saved?'saved':paused?'paused':reviewed===total?'reviewed':
    merged+reviewed===total?'done':ready+merged+reviewed===total?'ready':'running';
  const text={blocked:'未合并',saved:'已暂存',paused:'已暂停',reviewed:'无需合并',
    done:files.size?files.size+' 个文件已合并':'已合并',ready:'等待本机合并',
    running:(ready+merged)+' / '+(total-reviewed)+' 已提交'}[stage];
  const changed=flow.dataset.stage!==stage;
  if(changed)flow.dataset.stage=stage;
  if(caption.textContent!==text){
    caption.textContent=text;
    if(!fresh)deskMotion.appear(caption,3,270);
  }
  if(!fresh&&changed&&stage==='done'){
    const core=map.querySelector('.merge-joint');
    deskMotion.play(core,[{transform:'scale(.82)'},{transform:'scale(1.18)',offset:.65},{transform:'scale(1)'}],510);
    deskMotion.play(core.querySelector('.merge-check'),[{strokeDashoffset:'100px'},{strokeDashoffset:'0px'}],430);
  }
}
function memberPulse(row,from,to,enabled){
  if(!enabled||from===to||!['receipt','ready','written','done','saved','tool','permission','blocked','stream','retry'].includes(to))return;
  const dot=row.querySelector('.member-signal');
  const halo=row.querySelector('.member-halo');
  const delivered=['ready','done','saved'].includes(to);
  // The notification belongs to this member, including the last row.
  deskMotion.play(halo,[{opacity:0,transform:'scale(.87)'},{opacity:.64,offset:.28,transform:'scale(.98)'},{opacity:0,transform:'scale(1.32)'}],delivered?690:430);
  deskMotion.play(dot,[{opacity:0,transform:'scale(.5)'},{opacity:.8,offset:.34,transform:'scale(1)'},{opacity:0,transform:'scale(.76)'}],380);
  if(delivered)deskMotion.appear(row.querySelector('.member-ack'),3,340);
}
function resetModuleReplay(){
  moduleView=null;
  el('merge-flow').hidden=true;el('merge-flow').viewKey=null;
  el('replay-button').setAttribute('aria-pressed','false');
  el('replay-controls').hidden=true;
  el('replay-note').hidden=true;
  for(const row of el('modules').children)deskMotion.release(row);
  el('modules').replaceChildren();
}
function clockLabel(ms){
  const seconds=Math.max(0,Math.floor(ms/1000));
  return [Math.floor(seconds/60),seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function tickModules(id){
  if(moduleView?.task.id!==id||moduleView.replay)return;
  const now=Date.now();
  for(const timer of el('modules').querySelectorAll('[data-timer]')){
    const label=clockLabel(now-Number(timer.dataset.timer));
    if(timer.textContent!==label)timer.textContent=label;
  }
}
function renderModuleActivity(t){
  const section=el('module-activity');
  section.hidden=el('modules').hidden=!t.modules?.length;
  if(section.hidden){if(moduleView)resetModuleReplay();return}
  const runs=(t.runs||[]).slice(t.roundStart||0).filter(r=>['并行开发','单模块开发','单模块追改'].includes(r.role));
  const valid=runs.filter(r=>Number.isFinite(r.started)&&Number.isFinite(r.ended)&&r.ended>=r.started);
  const span=measureTeam(valid);
  const allow=span.duration>0&&!['running','queued'].includes(t.status);
  const replay=!!(allow&&moduleView?.replay&&moduleView.task.id===t.id&&moduleView.task.roundStart===t.roundStart);
  moduleView={task:t,runs,valid,span,replay};
  const toggle=el('replay-button'),slider=el('replay-offset');
  toggle.hidden=!allow;
  slider.max=String(span.duration);
  if(!replay)slider.value='0';
  toggle.onclick=()=>{
    moduleView.replay=!moduleView.replay;
    paintModules();
    if(moduleView.replay)slider.focus({preventScroll:true});
  };
  slider.oninput=paintModules;
  paintModules();
}
function memberAt(m,view,when){
  const all=(view.replay?view.valid:view.runs).filter(r=>r.agent===m.agent);
  if(!view.replay)return {m,last:m.reused?null:all.at(-1)};
  const spec=view.task.moduleSpecs?.find(s=>s.agent===m.agent);
  const before={agent:m.agent,title:spec?.title||m.title,files:spec?.files||[]};
  const last=all.findLast(r=>r.started<=when);
  if(!last)return {m:{...before,status:all.length?'pending':'absent'}};
  const events=(last.events||[]).filter(e=>Number.isFinite(e.at)&&e.at<=when);
  if(when>=last.ended)return {m:{...before,status:last.status==='done'?'returned':'interrupted'},last:{...last,events}};
  return {m:{...before,status:'running'},last:{started:last.started,delivery:last.delivery,status:'running',events,omitted:last.omitted}};
}
function inspectMember(id){
  const card=document.getElementById('run-'+id);
  if(!card){notice('这条回执已不在当前对话中。');return}
  el('run-log').open=card.open=true;
  card.querySelector('summary').focus({preventScroll:true});
  card.scrollIntoView({block:'center'});
}
function memberActivity(t,m,last,replay){
  if(last?.status!=='running')return m.status;
  if(!replay&&needsDecision(t,m.agent))return 'permission';
  if(!replay&&t.pausing)return 'pausing';
  const event=last.events?.at(-1);
  if(!event||event.type==='inputs')return 'waiting';
  if(event.type==='toolError')return 'retry';
  if(event.type==='moduleReceipt')return 'receipt';
  if(event.type==='result'&&event.tool==='file_change')return 'written';
  if(event.type==='progress'&&Number.isSafeInteger(event.moduleChars))return 'stream';
  if(event.type==='tool')return 'tool';
  return 'working';
}
function updateMemberLine(row,action,activity,when,last,animate){
  const line=row.querySelector('.member-action'),clock=row.querySelector('.member-time');
  memberPulse(row,row.dataset.activity,activity,animate);
  if(row.dataset.activity!==activity){
    row.dataset.activity=activity;
    tuneWave(row.querySelector('.member-wave'),activity);
  }
  if(line.textContent!==action){
    line.textContent=action;
    line.classList.toggle('module-error',activity==='retry');
    if(animate)deskMotion.fade(line,155);
  }
  deskMotion.signal(row,line,animate&&last?.status==='running',['waiting','tool'].includes(activity));
  if(clock&&last){
    const now=clockLabel((last.ended||when)-last.started);
    if(clock.textContent!==now)clock.textContent=now;
  }
}
function paintModules(){
  const view=moduleView;
  if(!view)return;
  const {task:t,replay,span}=view,offset=Number(el('replay-offset').value);
  const when=replay?span.start+offset:Date.now();
  const members=t.modules.map(m=>memberAt(m,view,when));
  paintMerge(members,t,replay);
  const live=members.filter(x=>x.last?.status==='running'&&(replay||!needsDecision(t,x.m.agent)&&!t.pausing)).length;
  const waiting=!replay&&members.some(x=>needsDecision(t,x.m.agent));
  const done=members.filter(x=>['done','reviewed'].includes(x.m.status)).length;
  const toggle=el('replay-button');
  toggle.textContent=replay?'退出回看':'回看执行';
  toggle.setAttribute('aria-pressed',String(replay));
  el('replay-controls').hidden=el('replay-note').hidden=!replay;
  if(replay){
    el('replay-clock').textContent=clockLabel(offset);
    el('replay-end').textContent=clockLabel(span.duration);
    el('replay-offset').setAttribute('aria-valuetext',teamTime(offset)+'，共 '+teamTime(span.duration));
    const incomplete=view.runs.length!==view.valid.length||view.valid.some(r=>r.omitted||r.events?.some(e=>!Number.isFinite(e.at)));
    el('replay-note').textContent='仅回看本轮公开回执，运行时间包含等待。'+(incomplete?'部分时间或早期回执缺失。':'');
  }
  const progress=!replay&&t.pausing?'准备暂停':live?live+' 位助手正在执行'+(waiting?'  ·  有操作待授权':''):waiting?'等待授权':replay?'暂无运行中的助手':
    t.status==='running'?'正在核对模块':done===members.length?'模块交付完成':done+' / '+members.length+' 个模块完成';
  const overview=el('module-overview'),label=(replay?'执行回看  ·  ':'')+progress;
  if(overview.textContent!==label){overview.textContent=label;if(!replay)deskMotion.fade(overview)}
  const states={pending:'准备中',absent:'本轮无记录',returned:'本次调用结束',interrupted:'本次调用未完成',reviewed:'已核对，无需修改',ready:'待合并',saved:'已暂存',done:'已合并',blocked:'未交付'};
  const root=el('modules');
  const focus=root.contains(document.activeElement)?document.activeElement.dataset.inspectRun:null;
  const existing=new Map(Array.from(root.children,row=>[row.dataset.member,row]));
  for(const [index,{m,last}] of members.entries()){
    const previous=existing.get(m.agent);
    existing.delete(m.agent);
    const isRunning=last?.status==='running';
    const activity=memberActivity(t,m,last,replay);
    const state=(m.reused?'已复用 · ':'')+(states[m.status]||labels[m.status]||'准备中');
    const action=activity==='permission'?'等待授权':activity==='pausing'?'准备暂停':
      isRunning?(last.omitted&&!last.events?.length?'早期回执已省略':publicAction(last)):state;
    const layout=JSON.stringify([t.id,replay,m.title,m.status,m.files,m.error,m.reused,last?.id,last?.started,
      last?.ended,last?.status,last?.delivery,t.savedModules?.includes(m.agent),isRunning?null:
      [last?.moduleFiles?.length,last?.events?.some(e=>e.type==='moduleReceipt'),last?.usage,last?.nestedUsage]]);
    if(previous&&previous.memberLayout===layout){
      if(root.children[index]!==previous)root.insertBefore(previous,root.children[index]||null);
      updateMemberLine(previous,action,activity,when,last,!replay);
      continue;
    }
    const row=previous||node('div');
    const former=previous?.dataset.activity;
    row.memberLayout=layout;row.dataset.member=m.agent;row.dataset.activity=activity;
    if(previous&&!m.reused&&!replay&&former!==activity&&['ready','saved','done'].includes(m.status))row.dataset.transition='handed';
    else delete row.dataset.transition;
    row.dataset.state=isRunning?'running':m.status;
    let mark=row.querySelector('.member-mark');
    if(!mark){
      const icon=node('img');icon.alt='';icon.src='icons/'+m.agent+'.png';
      mark=node('span','','member-mark');
      const pulse=node('span','','member-signal');pulse.setAttribute('aria-hidden','true');
      const halo=node('span','','member-halo');halo.setAttribute('aria-hidden','true');
      mark.append(icon,pulse,halo);row.append(mark);
    }
    // Preserve the focused or pressed link while this same run changes state.
    const href=last&&!replay&&last.id?'#run-'+encodeURIComponent(last.id):null;
    const link=href&&row.querySelector('.member-tools [data-inspect-run]');
    const keep=link&&link.getAttribute('href')===href?link:null;
    const aside=keep?.parentElement||node('div','','member-tools');
    for(const child of [...row.children])if(child!==mark&&child!==aside)child.remove();
    if(keep)aside.querySelector('.member-time')?.remove();
    row.removeAttribute('title');
    const head=node('div','','member-head'),body=node('div','','member-body');
    head.append(node('strong',names[m.agent]||m.agent),node('span',m.title||'模块开发','member-title'));
    const wave=memberWave(),indicator=node('span','','member-indicator');
    indicator.append(wave);
    if(!replay&&!isRunning){
      const ack=m.status==='ready'?'已提交':'';
      if(ack)indicator.append(node('span',ack,'member-ack'));
      else indicator.hidden=true;
    }
    head.append(indicator);
    const line=node('span',action,'member-action');
    if(activity==='retry')line.classList.add('module-error');
    body.append(line);
    if(m.files?.length){
      body.classList.add('with-paths');
      const list=node('span',m.files.slice(0,3).join(' · ')+(m.files.length>3?' 等 '+m.files.length+' 项':''),'member-paths');
      list.title=m.files.join('\n');body.append(list);
    }
    if(last&&Number.isFinite(last.started)&&(isRunning||replay)){
      const time=node('span',clockLabel((last.ended||when)-last.started),'member-time');
      if(!replay&&isRunning)time.dataset.timer=last.started;
      aside.prepend(time);
    }
    if(href&&!keep){
      const inspect=node('a');inspect.href=href;inspect.dataset.inspectRun=m.agent;
      inspect.title='查看 '+(names[m.agent]||m.agent)+' 的执行记录';inspect.setAttribute('aria-label',inspect.title);
      inspect.append(chatIcon('down'));inspect.onclick=e=>{e.preventDefault();inspectMember(last.id)};
      aside.append(inspect);
    }
    if(keep)aside.before(head,body);
    else row.append(head,body,aside);
    if(!replay&&!isRunning){
      const delivered=['saved','ready','done'].includes(m.status);
      const count=m.files?.length||0;
      const receipt=last?.moduleFiles?.length||last?.events?.some(e=>e.type==='moduleReceipt');
      const method=m.reused?'本次未调用':m.status==='reviewed'?'无需写入':receipt?'补丁回读':
        delivered?'直接修改':last?.delivery==='submission'||t.selfDev&&m.agent!=='codex'?'补丁提交':
        last?.delivery==='workspace'||m.agent==='codex'?'直接修改':'模块开发';
      const summary=[method];
      if(delivered)summary.push('已交付 '+count+' 个文件');
      else if(m.status!=='reviewed'){
        summary.push('尚无交付');
        if(count)summary.push('范围 '+count+' 个文件');
      }
      if(last?.ended&&!m.reused)summary.push(elapsed(last.ended-last.started));
      if(last?.usage?.total!=null&&!m.reused)summary.push((last.usage.total+(last.nestedUsage?.included?last.nestedUsage.total:0)).toLocaleString('zh-CN')+' Token');
      body.append(node('small',summary.join(' · '),'member-receipt'));
      if(m.error)body.append(node('small',m.error,'module-error'));
      if(t.savedModules?.includes(m.agent)&&m.status==='saved')for(const [index,path] of (m.files||[]).entries()){
        const button=node('button','另存 '+path);button.type='button';
        button.onclick=()=>downloadArtifact({url:'api/module/'+encodeURIComponent(t.id)+'/'+m.agent+'/'+index,name:path.split('/').at(-1)});
        body.append(button);
      }
      row.title=(delivered?'交付文件':'允许范围')+'\n'+(m.files||[]).join('\n');
    }
    if(root.children[index]!==row)root.insertBefore(row,root.children[index]||null);
    deskMotion.signal(row,line,isRunning&&!replay,['waiting','tool'].includes(activity));
    if(isRunning&&!replay)tuneWave(wave,activity);
    if(!replay&&previous){
      memberPulse(row,former,activity,!m.reused);
      if(former!==activity){
        deskMotion.fade(line,170);
        deskMotion.fade(body.querySelector('.member-receipt'),200);
      }
    }else if(!replay&&!previous&&isRunning)deskMotion.appear(row,3,185);
  }
  for(const stale of existing.values()){deskMotion.release(stale);stale.remove()}
  if(focus&&!root.contains(document.activeElement)){
    for(const b of root.querySelectorAll('[data-inspect-run]'))if(b.dataset.inspectRun===focus)b.focus({preventScroll:true});
  }
}
