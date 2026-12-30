// Lazy room view. Every interaction is local unless the user leaves for an existing workflow.
import {make,box,identified,title,button,readableTime,clockText,usageText,agentName,logo,status,brief,note,fileList,fileGroup,receiptLink,receiptRow} from './blueprint-parts.js';
import {roundControls,replayScreen,compareScreen} from './blueprint-history.js';
import {reviewScreen} from './blueprint-review.js';
function branches(members,outbound){
  const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
  const root=svg('svg');root.setAttribute('aria-hidden','true');
  root.setAttribute('viewBox','0 0 600 58');
  root.setAttribute('preserveAspectRatio','none');root.classList.add('bp-links');
  const width=600/members.length;
  for(const [i,m] of members.entries()){
    const x=width*(i+.5),start=outbound?x:300,end=outbound?300:x;
    const path=svg('path');path.setAttribute('vector-effect','non-scaling-stroke');
    const gradient=svg('linearGradient');
    gradient.id='bp-'+(outbound?'out-':'in-')+m.agent;
    gradient.setAttribute('gradientUnits','userSpaceOnUse');
    gradient.setAttribute('x1',0);gradient.setAttribute('x2',0);
    gradient.setAttribute('y1',outbound?58:0);gradient.setAttribute('y2',outbound?0:58);
    gradient.dataset.agent=m.agent;
    const source=svg('stop'),destination=svg('stop');
    source.setAttribute('offset',0);destination.setAttribute('offset',1);
    source.style.stopColor=outbound?'var(--bp-mix)':'var(--bp-origin)';
    destination.style.stopColor='var(--bp-hue)';
    gradient.append(source,destination);root.append(gradient);
    path.style.setProperty('--bp-flow','url(#'+gradient.id+')');
    path.setAttribute('d','M'+start+' 0 V4 C'+start+' 44 '+end+' 14 '+end+' 54 V58');
    path.dataset.agent=m.agent;
    if(outbound)path.dataset.branch=m.agent;
    path.dataset.lit=String(outbound?m.submitted&&!m.reused:!!m.events.length);
    root.append(path);
  }
  return root;
}
function label(n,text){if(n.textContent!==text)n.textContent=text}
function card(m,show){
  const b=button('',()=>show(m.agent),'bp-member');
  b.dataset.person=b.dataset.agent=m.agent;
  b.setAttribute('aria-pressed','false');
  const wave=memberWave(),tick=make('span','bp-tick');tick.append(chatIcon('check'));
  const signal=box('bp-signal',wave,tick);signal.setAttribute('aria-hidden','true');
  const head=box('bp-member-head',logo(m),make('strong','',agentName(m)),signal);
  const file=box('bp-file-line',chatIcon('text'),make('span'));
  const tail=box('bp-member-tail',status('',''),make('span','bp-sub bp-duration'));
  const line=box('bp-message-line',make('span','bp-action'),make('span','bp-alert'));
  const dot=make('span','bp-dot');dot.setAttribute('aria-hidden','true');
  const tint=make('span','bp-tint');tint.setAttribute('aria-hidden','true');
  const rim=make('span','bp-rim');rim.setAttribute('aria-hidden','true');
  b.append(dot,rim,tint,head,make('span','bp-job'),line,file,tail);
  b.addEventListener('pointerenter',e=>{
    if(e.pointerType==='touch'||document.documentElement.hasAttribute('data-motion-paused'))return;
    const box=b.getBoundingClientRect(),x=e.clientX-box.x;
    const from=x<box.width/2?-5:5;
    deskMotion.play(tint,[{transform:'translateX('+from+'px) scaleX(.93)',opacity:.55},
      {transform:'translateX(0) scaleX(1)',opacity:1}],245);
  });
  return b;
}
function setData(node,key,value){
  const text=String(value);
  if(node.dataset[key]!==text)node.dataset[key]=text;
}
function fillCard(b,m,live){
  const submitted=m.submitted&&!m.reused;
  const newest=m.events.findLast(e=>e.runId===m.runId);
  const pulse=live&&m.status==='running'&&!submitted?(newest?.type==='tool'?'tool':'waiting'):'still';
  const wave=b.querySelector('.member-wave');
  setData(b,'submitted',submitted);
  setData(b,'status',m.status);
  if(b.dataset.pulse!==pulse){
    b.dataset.pulse=pulse;
    if(pulse!=='still')tuneWave(wave,pulse);
  }
  label(b.querySelector('.bp-job'),brief(m.title,42));
  const hint=m.reused?'沿用已有成果':m.actualFiles.length?'已记录 '+m.actualFiles.length+' 个文件':
    m.plannedFiles.length?'已指定 '+m.plannedFiles.length+' 个文件':m.role||'暂无文件记录';
  const action=m.action===m.label?hint:m.action;
  const word=b.querySelector('.bp-action');label(word,action);
  deskMotion.signal(b,word,pulse!=='still',!newest||newest.type==='tool');
  const icon={permission:'lock',blocked:'alert',failed:'alert',paused:'pause',pausing:'pause',waiting:'pause'}[m.status];
  const signal=b.querySelector('.bp-signal'),current=signal.querySelector('.bp-hold');
  if(icon!==current?.dataset.icon){
    current?.remove();
    if(icon){
      const symbol=make('span','bp-hold');symbol.dataset.icon=icon;
      symbol.append(chatIcon(icon));signal.append(symbol);
    }
  }
  const alert=b.querySelector('.bp-alert');
  if(alert.hidden!==!m.failures.length)alert.hidden=!m.failures.length;
  label(alert,m.failures.length?m.failures.length+' 次失败':'');
  const file=b.querySelector('.bp-file-line');
  const actual=!!m.actualFiles.length,files=actual?m.actualFiles:m.plannedFiles;
  if(file.hidden!==!files.length)file.hidden=!files.length;
  setData(file,'actual',actual);
  const first=files[0]||'';
  const filename=first.length>28?first.slice(0,13)+'…'+first.slice(-12):first;
  label(file.lastChild,files.length?((m.reused?'复用':actual?'实际':'计划')+' · '+filename+(files.length>1?'  +'+(files.length-1):'')):'');
  const tooltip=files.slice(0,6).join('\n');
  if(file.title!==tooltip)file.title=tooltip;
  const state=b.querySelector('.bp-state');setData(state,'state',m.status);
  label(state,m.label);label(b.querySelector('.bp-duration'),m.elapsed===null?'':readableTime(m.elapsed));
}
function resultBox(ctx,facts,parallel){
  const r=facts.result;
  const label=r.merged?'已合并':r.accepted?'验收记录':parallel?'合并进展':'执行结果';
  const n=identified('bp-result',box('bp-result'));
  n.dataset.merged=String(r.merged);
  if(r.merged)n.append(make('span','bp-finish-line'));
  const summary=[];
  if(r.merged)summary.push(r.files.length?r.files.length+' 个文件':'文件清单未记录');
  else if(parallel){
    const reused=facts.members.filter(m=>m.reused&&m.submitted).length;
    if(r.expected)summary.push('已提交 '+(r.submitted-reused)+' 份');
    if(reused)summary.push('复用 '+reused+' 份');
    const running=facts.members.filter(m=>m.status==='running').length;
    if(running)summary.push(running+' 人执行中');
    else if(!r.submitted||r.submitted===r.expected)summary.push(r.label);
    else summary.push(facts.label);
  }else if(!r.accepted)summary.push(facts.label);
  if(r.verification.passed!==null)summary.push(r.verification.summary);
  if(r.accepted)summary.push('人工验收通过');
  else if(r.merged)summary.push('尚未人工验收');
  const glyph=chatIcon(r.merged?'box':'layers');
  n.append(box('bp-endpoint',glyph,make('strong','',label)),make('div','bp-description',summary.join('  ·  ')));
  if(r.files.length){
    const list=make('details','bp-all-files');
    list.append(make('summary','','查看文件'),fileList(r.files,''));n.append(list);
  }
  if(ctx.mode==='live'&&r.merged){
    const actions=box('bp-result-actions',button('需求核对',()=>ctx.change('review'),'bp-link'));
    const bundle=deskHub.bundleOf(ctx.task);
    if(bundle?.id&&bundle.parts?.length)actions.prepend(identified('bp-preview',button('预览交付文件',()=>{
      if(!deskHub.previewBundle(ctx.task))ctx.error('当前文件或版本已变化，请重新打开蓝图核对。');
    },'bp-link')));
    n.append(actions);
  }
  return n;
}
function isParallel(ctx){
  const {facts:f,task}=ctx;
  return !!f.result.expected||!!(f.current&&(task.parallel||task.focused||task.selfDev)&&task.moduleSpecs?.length);
}
function updateOverview(ctx,view){
  const {facts:f,task}=ctx;
  const map=view.querySelector('#bp-map'),people=map.querySelector('#bp-people');
  const parallel=isParallel(ctx),top=map.querySelector('.bp-task');
  label(top.querySelector('strong'),brief(task.title||'当前任务',56));
  const state=top.querySelector('.bp-state');setData(state,'state',f.stage);label(state,f.label);
  const goal=f.current&&!f.replay?(task.prompt||'').replace(/\s+/g,' ').trim():'';
  const desc=top.querySelector('.bp-goal');
  const hideGoal=!goal||goal===task.title;
  if(desc.hidden!==hideGoal)desc.hidden=hideGoal;
  label(desc,brief(goal,96));
  const signature=JSON.stringify([parallel,...f.members.map(m=>m.agent)]);
  if(people.dataset.signature!==signature){
    people.dataset.signature=signature;
    people.dataset.count=String(f.members.length);
    for(const item of people.children)deskMotion.release(item);
    people.replaceChildren(...f.members.map(m=>card(m,ctx.inspect)));
    if(!f.members.length)people.append(note('还没有可以核对的成员记录。'));
    const links=parallel&&f.members.length;
    people.previousElementSibling.replaceWith(links?branches(f.members,false):make('div','bp-independent','成员记录'));
    people.nextElementSibling.replaceWith(links?branches(f.members,true):make('div','bp-space'));
  }
  for(const [index,m] of f.members.entries()){
    fillCard(people.children[index],m,ctx.mode==='live');
    for(const path of map.querySelectorAll('path[data-agent="'+m.agent+'"]')){
      setData(path,'lit',path.hasAttribute('data-branch')?m.submitted&&!m.reused:!!m.events.length);
    }
  }
  const end=map.lastElementChild;
  const resultKey=JSON.stringify([parallel,f.result,f.label,deskHub.bundleOf(task)?.id,f.members.map(m=>[m.status,m.reused,m.submitted])]);
  if(view.resultKey!==resultKey){
    view.resultKey=resultKey;
    const result=resultBox(ctx,f,parallel);
    const dot=make('span','bp-dot');dot.setAttribute('aria-hidden','true');result.prepend(dot);
    const list=result.querySelector('.bp-all-files'),old=end.querySelector('.bp-all-files');
    if(list&&old&&list.textContent===old.textContent)list.replaceWith(old);
    end.replaceWith(result);
  }
}
function overview(ctx){
  const page=identified('bp-overview',box('bp-overview'));
  const map=identified('bp-map',box('bp-map'));
  const top=box('bp-task',make('span','bp-dot'),box('bp-task-line',make('strong'),status('','')),make('p','bp-goal'));
  const people=identified('bp-people',box('bp-people'));
  map.append(make('span','bp-rail'),top,box('bp-links'),people,box('bp-links'),box('bp-result'));
  if(ctx.mode==='live'){
    const viewport=identified('bp-viewport',box('bp-viewport',map));
    page.append(canvasTools(ctx,viewport,map),viewport);
  }else page.append(map);
  updateOverview(ctx,page);
  return page;
}
function canvasTools(ctx,viewport,map){
  const tools=box('bp-tools');
  const less=identified('bp-zoom-out',button('缩小',()=>zoom(-1),'bp-zoom'));
  const more=identified('bp-zoom-in',button('放大',()=>zoom(1),'bp-zoom'));
  const value=make('span','bp-scale','100%');
  const fit=identified('bp-fit',button('适应窗口',()=>zoom(0),'bp-zoom'));
  const expand=identified('bp-expand',button('展开画布',ctx.expand,'bp-zoom'));
  less.title='缩小画布';more.title='放大画布';
  tools.append(less,value,more,fit,expand);
  const levels=[.85,1,1.15,1.3,1.5,1.75,2];let index=1,drag;
  function zoom(direction,anchor=viewport.clientWidth/2){
    const rel=(viewport.scrollLeft+anchor)/Math.max(1,viewport.scrollWidth);
    index=direction?Math.max(0,Math.min(levels.length-1,index+direction)):1;
    const pct=Math.round(levels[index]*100)+'%';
    value.textContent=pct;
    map.style.zoom=String(levels[index]);
    map.style.width=pct;map.style.marginInline='auto';
    viewport.dataset.zoomed=String(index>1);
    viewport.scrollLeft=direction?rel*viewport.scrollWidth-anchor:0;
    if(!direction)viewport.scrollTop=0;
    less.disabled=index===0;more.disabled=index===levels.length-1;
  }
  viewport.addEventListener('wheel',e=>{
    if(!(e.ctrlKey||e.metaKey)||!e.deltaY||!tools.offsetWidth)return;
    e.preventDefault();zoom(-Math.sign(e.deltaY),e.clientX-viewport.getBoundingClientRect().left);
  },{passive:false});
  viewport.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||viewport.dataset.zoomed!=='true'||!tools.offsetWidth||
       e.target.closest('button,details,p,strong,.bp-task,.bp-result'))return;
    viewport.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX+viewport.scrollLeft,y:e.clientY+viewport.scrollTop};
    viewport.dataset.dragging='true';
  };
  viewport.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    viewport.scrollLeft=drag.x-e.clientX;viewport.scrollTop=drag.y-e.clientY;
  };
  viewport.onlostpointercapture=()=>{drag=null;delete viewport.dataset.dragging};
  return tools;
}
function mostRecent(m){
  const action=m.events.at(-1);
  return action?'最近回执 · '+action.label+'  '+clockText(action.at):m.action;
}
function detail(ctx,m){
  const base=identified('bp-detail',box('bp-detail'));
  base.dataset.agent=m.agent;
  const back=identified('bp-back',button('返回总览',ctx.returnToMap,'bp-back'));
  const head=box('bp-member-head',logo(m),title(agentName(m)),status(m.label,m.status));
  head.dataset.agent=m.agent;
  const facts=box('bp-stats');
  for(const [k,v] of [['调用耗时',readableTime(m.elapsed)],['已报告用量',usageText(m.usage)],['工具失败',m.failures.length+' 次']]){
    facts.append(box('bp-stat',make('span','bp-sub',k),make('strong',k==='调用耗时'?'bp-clock':'',v)));
  }
  const latest=mostRecent(m);
  const work=box('bp-work',make('strong','',m.title),make('p','bp-sub',latest));
  if(m.runId)work.append(receiptLink(ctx,m,'查看本次调用'));
  if(m.reused)work.append(note('已复用先前产物，本轮没有为这份产物再次调用助手。'));
  base.append(back,head,work,facts);
  if(m.usage.missing)base.append(note('有 '+m.usage.missing+' 次调用未提供完整用量。'));
  if(m.omitted)base.append(note('已有 '+m.omitted+' 条较早事件被省略，以下只列保留的记录。'));
  const files=box('bp-file-pair',fileGroup('bp-plan-files','计划负责',m.plannedFiles,'未指定文件'),
    fileGroup('bp-actual-files','实际修改',m.actualFiles,'暂无可核对的修改'));
  base.append(files);
  const adjustable=m.actualFiles.filter(file=>ctx.canAdjust(m.agent,file));
  if(adjustable.length){
    const list=box('bp-fix-list',title('单模块追改',3));
    for(const file of adjustable){
      const start=button('追改 '+file,()=>ctx.adjust({agent:m.agent,file,prompt:''}),'bp-link bp-fix');
      start.dataset.file=file;list.append(start);
    }
    base.append(list);
  }
  const receipts=box('bp-receipts',title('工具记录',3));
  const rows=m.tools.slice().reverse();
  if(!rows.length)receipts.append(note('未记录工具调用。'));
  else{
    if(m.failures.length)receipts.append(note('保留失败记录。后续有回复也需要核对复测结果。'));
    const visible=rows.slice(0,ctx.limit);
    for(const e of visible)receipts.append(receiptRow(ctx,e));
    if(rows.length>visible.length)receipts.append(identified('bp-more',button('再看较早的记录',ctx.more,'bp-link')));
  }
  base.append(receipts);
  if(m.checks.length){
    const extra=box('bp-receipts',title('检查记录',3));
    for(const e of m.checks.slice(-ctx.limit).reverse())extra.append(receiptRow(ctx,{...e,label:'检查',failed:e.exitCode!==null&&e.exitCode!==0}));
    base.append(extra);
  }
  return base;
}
function locate(ctx,source,offset){
  const task=ctx.latest();
  const {runId,runIndex,eventIndex}=source;
  const changed=()=>ctx.error('原始记录已经变化或不完整，请回到当前任务重新核对。');
  if(!task||task.id!==active||task.id!==ctx.facts.taskId||source.taskId&&source.taskId!==task.id||
     !runId||task.runs?.[runIndex]?.id!==runId||task.runs[runIndex].agent!==source.agent||
     task.runs.filter(r=>r.id===runId).length!==1||el('execution').dataset.id!==task.id)return changed();
  const call=el('run-'+runId);
  if(!call||!el('execution').contains(call))return changed();
  let target=call;
  if(Number.isInteger(eventIndex)){
    const run=task.runs[runIndex],raw=run.events[eventIndex];
    const steps=call.querySelector('.steps');
    target=steps?.children[eventIndex];
    const key=JSON.stringify([task.id,source.roundStart,runIndex,eventIndex+(run.omitted||0)]);
    if(!raw||!target||source.id!==key||offset!==(run.omitted||0)||steps.dataset.offset!==String(offset)||raw.type!==source.type||
       !matchesPublicEvent(target,raw))return changed();
  }
  ctx.close(false);
  inspectMember(runId);
  if(target!==call){
    target.open=true;
    target.querySelector('summary').focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  }
}
function focusKey(root){
  const focus=document.activeElement;
  if(!root.contains(focus))return null;
  const {person,sourceRun,eventIndex,sourceId,file}=focus.dataset;
  if(focus.id)return n=>n.id===focus.id;
  if(person)return n=>n.dataset.person===person;
  if(sourceRun)return n=>n.dataset.sourceRun===sourceRun&&n.dataset.eventIndex===eventIndex&&n.dataset.sourceId===sourceId;
  if(file)return n=>n.dataset.file===file;
  if(focus.tagName==='SUMMARY')return n=>n.tagName==='SUMMARY'&&n.textContent===focus.textContent;
  return null;
}
// Only new public receipts and state transitions move the corresponding branch.
// Navigating to an existing record or scrubbing a snapshot is deliberately quiet.
function animateChanges(page,before,after){
  if(!before||before.taskId!==after.taskId||after.replay||before.replay)return;
  const sameRound=before.roundStart===after.roundStart;
  function trace(path,submit,assign=false){
    if(!path||!path.getClientRects().length||getComputedStyle(path).visibility!=='visible')return;
    // The short travelling stroke is a one-shot response. Keep the evidence
    // underneath it visible and remove the temporary backing path on cancellation too.
    const r=path.getBoundingClientRect(),len=r.width+r.height;
    const segment=assign?len:Math.min(len*.32,72),dash=segment+' '+(len*2+segment);
    const frames=[{strokeDasharray:dash,strokeDashoffset:segment,strokeWidth:2.25,opacity:.12},
      {strokeDasharray:dash,strokeDashoffset:-len*.26,strokeWidth:4,opacity:1,offset:.46},
      {strokeDasharray:dash,strokeDashoffset:assign?0:-len,strokeWidth:2,opacity:assign?1:.25}];
    const beam=deskMotion.play(path,frames,submit?740:540,'cubic-bezier(.29,.015,.29,1)');
    if(!beam||assign)return;
    const backing=path.cloneNode(false);
    for(const key of ['agent','branch','selected'])delete backing.dataset[key];
    path.before(backing);
    beam.addEventListener('finish',()=>backing.remove(),{once:true});
    beam.addEventListener('cancel',()=>backing.remove(),{once:true});
  }
  for(const m of after.members){
    const old=sameRound&&before.members.find(p=>p.agent===m.agent);
    const b=page.querySelector('[data-person="'+m.agent+'"]');
    const into=page.querySelector('path[data-agent="'+m.agent+'"]:not([data-branch])');
    const out=page.querySelector('path[data-branch="'+m.agent+'"]');
    if(!sameRound){
      // 同一组成员可沿用现有节点。上一轮的反馈到此为止。
      deskMotion.stop(into);deskMotion.stop(out);
      for(const name of ['.bp-tick','.bp-state','.bp-message-line','.bp-file-line'])deskMotion.stop(b.querySelector(name));
    }
    if(m.reused)continue;
    const dispatched=m.status==='running'&&m.runId&&m.runId!==old?.runId;
    if(!old){
      if(dispatched)trace(into,false,true);
      continue;
    }
    const seen=new Set(old.events.map(e=>e.id+'|'+e.runId));
    const fresh=m.events.filter(e=>e.at!==null&&!seen.has(e.id+'|'+e.runId));
    if(!old.submitted&&m.submitted){
      trace(out,true);
      deskMotion.play(b.querySelector('.bp-tick'),[{opacity:0,transform:'scale(.42)'},{opacity:1,transform:'scale(1.1)',offset:.72},{opacity:1,transform:'scale(1)'}],340);
      deskMotion.appear(b.querySelector('.bp-state'),3,230);
    }else if(fresh.length&&!m.submitted){
      trace(into,false);
      deskMotion.appear(b.querySelector('.bp-message-line'),2,230);
      if(fresh.some(e=>e.type==='result'&&e.tool==='file_change'&&!e.failed)){
        deskMotion.play(b.querySelector('.bp-file-line'),[{backgroundColor:'var(--hub-soft)'},{backgroundColor:'transparent'}],760);
      }
    }else if(dispatched)trace(into,false,true);
  }
  if(sameRound&&!before.result.merged&&after.result.merged)deskMotion.appear(page.querySelector('#bp-result'),6,380);
}
function restoreFocus(area,find,fallback){
  if(!find)return;
  const matching=[...area.querySelectorAll('button,summary,[tabindex]')].find(find);
  (matching||fallback)?.focus({preventScroll:true});
}
export function mount(root,{close,latest}){
  let person=null,overviewTop=0,last=null,pane=null,board=null,detailsKey=null;
  const lifetime=new AbortController(),capture={capture:true,signal:lifetime.signal};
  const ctx={latest,close,limit:12,inspect,returnToMap,mode:'live',change,switchRound,expand,
    locate:(source,offset)=>locate(ctx,source,offset),updateOverview,
    canAdjust(agent,file){
      const t=latest();
      return !!(t&&t.id===active&&t.id===ctx.task?.id&&t.revision===ctx.task.revision&&
        ['live','review'].includes(ctx.mode)&&ctx.full.current&&
        ctx.full.members.some(m=>m.agent===agent&&m.actualFiles.includes(file))&&
        !ctx.full.result.conflict&&deskHub.canAdjust(t,agent,file));
    },
    adjust(suggestion){
      if(!ctx.canAdjust(suggestion.agent,suggestion.file)||!deskHub.adjust(latest(),suggestion))
        ctx.error('任务、文件版本或权限已经变化，请重新核对。');
    },
    more(){ctx.limit+=24;refreshDetails()},
    error(message){
      if(lifetime.signal.aborted)return;
      ctx.problem=message;
      const error=root.querySelector('#bp-error');
      if(error){label(error,message);if(message)error.scrollIntoView({block:'nearest'})}
    },
    replayChanged(selected,clockOnly){
      if(!pane?.isConnected)return;
      const cursor=ctx.cursorAgent;
      if(!clockOnly||board.dataset.cursor!==(cursor||'')){
        setData(board,'cursor',cursor||'');
        for(const b of board.querySelectorAll('[data-person]'))setData(b,'cursor',cursor===b.dataset.person);
        const end=board.querySelector('#bp-result');
        if(end)setData(end,'cursor',cursor==='local');
      }
      if(!person)return;
      const changed=!!cursor&&cursor!=='local'&&cursor!==person;
      if(changed){person=cursor;ctx.limit=12;clockOnly=false}
      if(!clockOnly)refreshDetails(changed);
      else syncClock();
    }};
  // Retain a pointer target through native click dispatch, even across a burst of updates.
  let press=null,queued=null,previousPermissions;
  function flush(){
    const next=queued;queued=press=null;
    if(next&&!lifetime.signal.aborted)update(...next);
  }
  root.addEventListener('pointerdown',e=>{
    if(e.isPrimary&&e.button===0&&e.target.closest('button,summary,input,select'))press=e.pointerId;
  },capture);
  document.addEventListener('pointerup',e=>{
    if(e.pointerId===press)requestAnimationFrame(()=>{if(press===e.pointerId)flush()});
  },capture);
  document.addEventListener('pointercancel',e=>{if(e.pointerId===press)flush()},capture);
  window.addEventListener('blur',flush,{signal:lifetime.signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()},capture);
  function project(task,roundStart){
    ctx.task=task;
    ctx.full=globalThis.DeskBlueprintFacts.build(task,{roundStart,pendingPermissions:ctx.mode==='live'?previousPermissions:[]});
    ctx.facts=ctx.full;
  }
  function switchRound(start){
    person=null;ctx.at=null;
    project(ctx.task,start);render();
    el('bp-round')?.focus({preventScroll:true});
  }
  function change(mode){
    if(mode===ctx.mode&&!person)return;
    const freeze=['compare','replay'].includes(mode)&&['compare','replay'].includes(ctx.mode);
    const round=freeze?ctx.full.roundStart:undefined;
    person=null;ctx.at=null;ctx.mode=mode;ctx.limit=12;
    project(freeze?ctx.task:latest(),round);
    render();el('bp-nav-'+mode).focus({preventScroll:true});
  }
  function back(){
    if(person){returnToMap();return true}
    if(root.hasAttribute('data-expanded')){expand();return true}
    if(ctx.mode!=='live'){change('live');return true}
    return false;
  }
  function expand(){
    const expanded=root.toggleAttribute('data-expanded');
    const b=el('bp-expand');
    if(b){b.textContent=expanded?'收起画布':'展开画布';b.setAttribute('aria-pressed',String(expanded))}
  }
  function inspect(agent){
    const opening=!person;
    if(opening)overviewTop=root.scrollTop;
    person=agent;ctx.limit=12;ctx.error('');refreshDetails(true);
    if(opening&&!board.offsetWidth)root.scrollTop=0;
    el('bp-back').focus({preventScroll:true});deskMotion.appear(pane,3,200);
  }
  function returnToMap(){
    const previous=person,restore=!board.offsetWidth;
    person=null;ctx.error('');refreshDetails();
    if(restore)root.scrollTop=overviewTop;
    const card=[...root.querySelectorAll('[data-person]')].find(b=>b.dataset.person===previous);
    (card||el('bp-range')||el('bp-heading')).focus({preventScroll:true});
  }
  function syncClock(){
    const clock=pane?.querySelector('.bp-clock');
    if(clock)label(clock,readableTime(ctx.facts.members.find(m=>m.agent===person)?.elapsed));
  }
  // Cached markup belongs to this view's member button only. A new view or
  // member list drops the keys. Never retain an expanded history as a cache.
  const defaultDetails=new WeakMap();
  function refreshDetails(reset=false){
    if(!pane)return;
    let card;
    const m=person&&ctx.facts.members.find(m=>m.agent===person);
    // Only rendered rows are candidates for reuse. Include the true source
    // offsets, not just the number of events or the latest display timestamp.
    const key=person&&JSON.stringify([ctx.facts.taskId,ctx.facts.roundStart,person,ctx.limit,
      m?.title,m?.runId,m?.runIndex,m?.label,m?.status,m?.reused,m?.omitted,m?.usage,
      m?.runs.map(r=>[r.id,r.index,r.omitted]),m?.tools.length,m?.tools.slice(-ctx.limit),
      m?.checks.slice(-ctx.limit),m?.plannedFiles,m?.actualFiles,
      m?.actualFiles.map(f=>ctx.canAdjust(m.agent,f)),m?.failures.length]);
    const replace=!!person&&key!==detailsKey;
    const retain=replace&&!reset&&!pane.hidden;
    const find=replace&&!pane.hidden?focusKey(pane):null,top=retain?pane.scrollTop:0;
    for(const b of board.querySelectorAll('[data-person]')){
      const selected=b.dataset.person===person;
      if(selected)card=b;
      if(b.getAttribute('aria-pressed')!==String(selected))b.setAttribute('aria-pressed',String(selected));
    }
    for(const path of board.querySelectorAll('path[data-agent]'))setData(path,'selected',path.dataset.agent===person);
    if(pane.hidden!==!person)pane.hidden=!person;
    if(!person){
      if(pane.firstChild)pane.replaceChildren();
      detailsKey=null;return;
    }
    if(replace){
      const cached=card&&ctx.limit===12&&defaultDetails.get(card);
      let updated=cached?.key===key?cached.node:null;
      if(!updated){
        updated=m?detail(ctx,m):identified('bp-detail',box('bp-detail',
          identified('bp-back',button('返回总览',returnToMap,'bp-back')),title(names[person]),note('当前时刻还没有保留这位成员的记录。')));
        if(m&&card&&ctx.limit===12)defaultDetails.set(card,{key,node:updated});
      }
      pane.replaceChildren(updated);detailsKey=key;
    }
    if(m){
      const latest=pane.querySelector('.bp-work')?.querySelector('.bp-sub');
      if(latest)label(latest,mostRecent(m));
      syncClock();
    }
    if(replace||reset)pane.scrollTop=top;
    if(find)restoreFocus(pane,find,el('bp-back'));
  }
  function warnings(){
    const group=board.querySelector('#bp-warnings');
    const signature=JSON.stringify(ctx.facts.warnings);
    if(group&&group.signature!==signature){group.signature=signature;group.replaceChildren(...ctx.facts.warnings.map(note))}
  }
  function render(){
    ctx.cursorAgent=null;
    const from=root.querySelector('.bp-nav [aria-current]');
    for(const item of root.querySelectorAll('[data-person]'))deskMotion.release(item);
    ctx.disposeView?.();ctx.disposeView=null;pane=board=null;detailsKey=null;ctx.problem='';
    const heading=identified('bp-heading',title('协作蓝图',1));heading.tabIndex=-1;
    const nav=make('nav','bp-nav');nav.setAttribute('aria-label','蓝图视图');
    for(const [key,value] of [['live','进展'],['replay','回放'],['compare','成果对比'],['review','需求核对'],['handoff','交接稿']]){
      const b=identified('bp-nav-'+key,button(value,()=>change(key)));
      if(key===ctx.mode)b.setAttribute('aria-current','page');
      nav.append(b);
    }
    const header=box('bp-header',heading,nav);
    const error=identified('bp-error',make('p','bp-alert'));error.setAttribute('role','alert');
    const page=box('bp-page',header,error);page.dataset.mode=ctx.mode;
    if(['review','handoff'].includes(ctx.mode))page.append(reviewScreen(ctx));
    else if(ctx.mode==='compare')page.append(roundControls(ctx),compareScreen(ctx));
    else{
      board=identified('bp-board',box('bp-board'));
      if(ctx.mode==='replay')board.append(roundControls(ctx),replayScreen(ctx,overview));
      else{
        board.append(overview(ctx),identified('bp-warnings',box('bp-warnings')));warnings();
      }
      pane=identified('bp-inspector',make('aside','bp-inspector'));
      pane.ariaLabel='成员详情';pane.hidden=true;
      page.append(box('bp-layout',board,pane));
    }
    if(ctx.mode!=='live')root.removeAttribute('data-expanded');
    const chosen=nav.querySelector('[aria-current]');
    const shift=from&&chosen&&from.id!==chosen.id?{x:from.offsetLeft,y:from.offsetTop,width:from.offsetWidth}:null;
    root.replaceChildren(page);root.scrollTop=0;
    if(shift&&chosen.offsetWidth){
      const glide=make('span','bp-glide');glide.setAttribute('aria-hidden','true');chosen.append(glide);
      const dx=shift.x-chosen.offsetLeft,dy=shift.y-chosen.offsetTop;
      const motion=deskMotion.play(glide,[{transform:'translate('+dx+'px,'+dy+'px) scaleX('+(shift.width/chosen.offsetWidth)+')'},
        {transform:'translate('+(dx*.18)+'px,'+(dy*.18)+'px) scale(1.075,.97)',offset:.48},
        {transform:'translate(0,0) scale(.985,1.01)',offset:.8},{transform:'none'}],290,'cubic-bezier(.24,.62,.3,1)');
      if(!motion)glide.remove();
      else{
        motion.addEventListener('finish',()=>glide.remove(),{once:true});
        motion.addEventListener('cancel',()=>glide.remove(),{once:true});
      }
    }
    if(!last)heading.focus({preventScroll:true});
    else deskMotion.appear(page.lastElementChild,3,150);
    last=ctx.facts;
  }
  function update(task,pendingPermissions){
    if(press!==null){queued=[task,pendingPermissions];return}
    if(task===ctx.task&&previousPermissions===pendingPermissions)return;
    previousPermissions=pendingPermissions;
    // Frozen views only re-read the live task on explicit navigation.
    if(ctx.mode!=='live')return;
    project(task);
    if(!last){render();return}
    if(last.roundStart!==ctx.facts.roundStart){
      person=null;ctx.limit=12;ctx.error('');
    }
    const find=focusKey(board);
    updateOverview(ctx,board.querySelector('#bp-overview'));
    warnings();refreshDetails();
    if(find&&!board.contains(document.activeElement))restoreFocus(board,find,el('bp-heading'));
    animateChanges(board,last,ctx.facts);last=ctx.facts;
  }
  return {update,back,destroy(){
    for(const item of root.querySelectorAll('[data-person]'))deskMotion.release(item);
    lifetime.abort();ctx.disposeView?.();root.removeAttribute('data-expanded');
    press=queued=last=pane=board=null;ctx.task=ctx.full=ctx.facts=null;
  }};
}
