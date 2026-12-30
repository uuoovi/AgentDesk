import {make,box,identified,title,button,clockText,readableTime,agentName,logo,status,note,receiptRow,fileList} from './blueprint-parts.js';
import {mountTracks} from './blueprint-tracks.js';

function elapsedText(ms){
  return clockLabel(ms)+'.'+String(ms%1000).padStart(3,'0');
}
export function roundControls(ctx){
  const {rounds,roundStart}=ctx.full;
  const label=make('label','bp-round-line','轮次');
  const select=identified('bp-round',make('select'));
  for(const r of rounds){
    const text=r.current?r.label:r.complete?'从第 '+(r.roundStart+1)+' 次调用起':'较早调用（轮次不详）';
    select.add(new Option(text,String(r.roundStart)));
  }
  select.value=String(roundStart);select.disabled=rounds.length<2;
  select.onchange=()=>ctx.switchRound(Number(select.value));
  label.append(select);
  const back=identified('bp-realtime',button('返回实时',()=>ctx.change('live'),'bp-link'));
  return box('bp-rounds',label,back);
}
function verificationBox(facts){
  const v=facts.result.verification;
  const section=box('bp-evidence',title('检查与验收',3));
  section.append(note(v.summary+' · '+(facts.result.accepted?'人工验收通过':'未记录人工验收')));
  for(const d of v.details)section.append(make('p','bp-sub',d.path+' · '+d.type+(d.exitCode===null?'':' · 退出码 '+d.exitCode)));
  if(v.issues.length)section.append(make('p','bp-alert','仍有问题 · '+v.issues.join('、')));
  return section;
}
const receipt=(ctx,e)=>receiptRow(ctx,{...e,label:agentName(e)+' · '+e.label});
const isRetest=(full,c)=>!!(c.command&&c.runId&&c.at!==null&&full.events.some(e=>
  e.failed&&e.command===c.command&&e.runId===c.runId&&e.runIndex===c.runIndex&&e.agent===c.agent&&
  e.at!==null&&e.at<c.at));
const checkRow=(ctx,c)=>receipt(ctx,{...c,failed:c.exitCode!==null&&c.exitCode!==0,label:isRetest(ctx.full,c)?'同一命令复测':'检查记录'});
function moments(full){
  const points=[];
  const add=(at,id,label)=>{if(at!=null&&at>=full.range.start&&at<=full.range.end)points.push({at,id,label})};
  for(const m of full.members){
    if(m.submitted)add(m.submittedAt,'submit-'+m.agent,agentName(m)+' 提交');
    if(m.reused)add(m.reusedAt,'reuse-'+m.agent,agentName(m)+' 复用');
    add(m.reviewedAt,'review-'+m.agent,agentName(m)+' 已核对');
  }
  add(full.result.mergedAt,'merge','本机合并');
  add(full.result.acceptedAt,'accept','人工验收');
  return points.sort((a,b)=>a.at-b.at);
}
function frameReceipts(ctx,selected,previous){
  const facts=ctx.facts;
  const list=previous||identified('bp-replay-receipts',box('bp-evidence',title('此刻及之前的记录',3)));
  const rows=[...facts.events.map(event=>({event,at:event.at})),...facts.checks.map(check=>({check,at:check.at}))]
    .sort((a,b)=>b.at-a.at);
  const pinned=selected&&rows.find(item=>selected.check?
    item.check&&item.check.runIndex===selected.runIndex&&item.check.runId===selected.runId&&item.at===selected.at&&
      item.check.command===selected.command&&item.check.exitCode===selected.exitCode:
    item.event&&item.event.id===selected.id&&item.event.runId===selected.runId);
  if(pinned){rows.splice(rows.indexOf(pinned),1);rows.unshift(pinned)}
  // Only the six visible entries are eligible for reuse. Keys are scoped to
  // this frozen view and include source identity, failure details and content.
  const unused=Array.from(list.children).slice(1),next=[];
  function take(key,create){
    const index=unused.findIndex(row=>row.receiptKey===key);
    const n=index<0?create():unused.splice(index,1)[0];
    n.receiptKey=key;next.push(n);
    return n;
  }
  if(!rows.length)take('empty',()=>note('尚无可定位的回执。'));
  for(const r of rows.slice(0,6)){
    const n=take(JSON.stringify(r),()=>r.event?receipt(ctx,r.event):checkRow(ctx,r.check));
    n.classList.toggle('bp-selected-event',r===pinned);
    if(r!==pinned&&n.hasAttribute('tabindex'))n.removeAttribute('tabindex');
  }
  if(rows.length>6)take('more',()=>note('这里只显示最近六条。点成员可核对更多工具记录。'));
  const focused=list.contains(document.activeElement)?document.activeElement:null;
  for(const stale of unused)stale.remove();
  for(const [i,n] of next.entries()){
    const old=list.children[i+1];
    if(n!==old)list.insertBefore(n,old||null);
  }
  if(focused&&list.contains(focused)&&document.activeElement!==focused)focused.focus({preventScroll:true});
  return list;
}
export function replayScreen(ctx,overview){
  const {full}=ctx,{start,end}=full.range;
  const base=identified('bp-replay',box('bp-replay'));
  const frame=identified('bp-frame',box('bp-frame'));
  const intro=box('bp-replay-intro',title('本机回放'),make('span','bp-sub','只读 · 不发起调用'));
  base.append(intro);
  if(start===null||end===null||end<start){
    base.append(note('这一轮没有可靠的时间范围。可切换轮次，或在成果对比查看保留的记录。'));
    return base;
  }
  const slider=identified('bp-range',make('input','bp-range'));
  slider.type='range';slider.min='0';slider.max=String(end-start);slider.step='1';
  slider.setAttribute('aria-label','回放时间');
  const time=identified('bp-time',make('span'));time.setAttribute('aria-hidden','true');
  const play=identified('bp-play',button('播放',toggle,'bp-play'));
  play.setAttribute('aria-pressed','false');play.disabled=start===end;
  const speed=identified('bp-rate',make('select','bp-rate'));
  speed.setAttribute('aria-label','回放速度');
  for(const n of [.5,1,2,4])speed.add(new Option(n+'×',String(n)));
  let rate=ctx.rate??1;speed.value=String(rate);
  const toolbar=box('bp-scrubber',play,speed,slider,time);
  const marks=box('bp-marks');
  const points=moments(full);
  const errors=full.events.filter(e=>e.failed&&e.at!==null);
  const checks=full.checks.filter(e=>e.at!==null);
  for(const point of points){
    const b=button(point.label,()=>jump(point.at,undefined,point.id.split('-')[1]||'local'),'bp-point');
    b.dataset.mark=point.id;b.title=elapsedText(point.at-start);
    marks.append(b);
  }
  let pinned;
  function jumpList(items,id,label,isCheck){
    if(!items.length)return;
    const b=identified(id,button(label,()=>{
      // 一个时刻可能有多条命令。按实际选中记录推进，保留同毫秒的下一条。
      const index=pinned&&!!pinned.check===isCheck?items.findIndex(e=>
        e.at===ctx.at&&e.runIndex===pinned.runIndex&&e.runId===pinned.runId&&
        (isCheck?e.command===pinned.command&&e.exitCode===pinned.exitCode:e.id===pinned.id)):-1;
      const next=index>=0?items[(index+1)%items.length]:items.find(e=>e.at>=ctx.at)??items[0];
      jump(next.at,{...next,check:isCheck});
      const row=frame.querySelector('.bp-selected-event');
      if(row){row.tabIndex=-1;row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'})}
    },isCheck?'bp-point':'bp-point bp-error-point'));
    marks.append(b);
  }
  jumpList(errors,'bp-to-failure','定位失败'+(errors.length>1?' · '+errors.length:''),false);
  jumpList(checks,'bp-to-check',(checks.every(c=>isRetest(full,c))?'查看复测':'查看检查')+(checks.length>1?' · '+checks.length:''),true);
  let highlighted;
  const tracks=mountTracks({full,highlight:agent=>{highlighted=agent},seek:(when,record)=>jump(when,record,highlighted)});
  base.append(toolbar,tracks.root);
  if(marks.childElementCount)base.append(marks);
  const missing=full.members.some(m=>m.submitted&&!m.reused&&m.submittedAt===null)||full.result.merged&&full.result.mergedAt===null;
  if(missing)base.append(note('旧记录缺少提交或合并时间。相应结果只在成果快照中显示。'));
  base.append(frame);
  const life=new AbortController();
  let timer=null,from=0,wall=0,displayed=null,view=null;
  const log=box('bp-frame-log');
  let records,extras;
  const frozenTask=ctx.task;
  function paint(when,selected){
    pinned=selected;
    ctx.at=Math.max(start,Math.min(end,Math.floor(when)));
    // 同一冻结视图、同一毫秒可以复用投影。下方仍处理不同的选中记录与轨道。
    if(!view||ctx.task!==frozenTask||ctx.facts.at!==ctx.at||ctx.facts.roundStart!==full.roundStart){
      ctx.facts=globalThis.DeskBlueprintFacts.build(ctx.task,{roundStart:full.roundStart,at:ctx.at});
      slider.value=String(ctx.at-start);
      tracks.update(ctx.at);
      const progress=elapsedText(ctx.at-start)+' / '+elapsedText(end-start);
      time.textContent=progress;slider.setAttribute('aria-valuetext',progress);
      for(const b of marks.querySelectorAll('[data-mark]')){
        const active=points.some(p=>p.id===b.dataset.mark&&p.at===ctx.at);
        if(active&&!b.hasAttribute('aria-current'))b.setAttribute('aria-current','step');
        else if(!active&&b.hasAttribute('aria-current'))b.removeAttribute('aria-current');
      }
    }
    // Ticks between receipts only change the clock. Preserve hit targets and focus.
    const f=ctx.facts;
    const key=JSON.stringify([f.stage,f.result,f.warnings,f.events.length,f.checks.length,selected?.at,
      selected?.id,selected?.agent,selected?.check,selected?.runId,selected?.runIndex,selected?.command,selected?.exitCode,
      f.members.map(m=>[m.id,m.status,m.action,m.submitted,m.reused,m.failures.length,m.elapsed===null])]);
    if(key===displayed){
      for(const n of frame.querySelectorAll('.bp-duration')){
        const member=f.members.find(m=>m.agent===n.closest('[data-person]').dataset.person);
        const label=member.elapsed===null?'':readableTime(member.elapsed);
        if(n.textContent!==label)n.textContent=label;
      }
      ctx.replayChanged(selected,true);return;
    }
    displayed=key;
    const focus=frame.contains(document.activeElement)?document.activeElement:null;
    if(!view){view=overview(ctx);frame.append(view,log)}
    else ctx.updateOverview(ctx,view);
    records=frameReceipts(ctx,selected,records);
    if(!records.parentNode)log.append(records);
    const stamp=JSON.stringify([f.warnings,f.result.verification,f.result.accepted]);
    if(extras!==stamp){
      extras=stamp;
      for(const item of [...log.children])if(item!==records)item.remove();
      if(f.warnings.length)log.prepend(...f.warnings.map(note));
      if(f.result.verification.passed!==null)log.append(verificationBox(f));
    }
    if(focus&&!focus.isConnected)slider.focus({preventScroll:true});
    ctx.replayChanged(selected,false);
  }
  function pause(){
    clearTimeout(timer);timer=null;
    const label=ctx.at===end?'重播':'播放';
    if(play.textContent!==label)play.textContent=label;
    if(play.getAttribute('aria-pressed')!=='false')play.setAttribute('aria-pressed','false');
  }
  function jump(when,selected,agent){
    pause();ctx.cursorAgent=selected?.agent??agent;paint(when,selected);pause();
  }
  function tick(){
    if(life.signal.aborted||document.hidden){pause();return}
    const when=from+(performance.now()-wall)*rate;
    paint(when);
    if(when>=end){pause();return}
    timer=setTimeout(tick,100);
  }
  function toggle(){
    if(timer!==null){pause();return}
    from=ctx.at===end?start:ctx.at;wall=performance.now();
    ctx.cursorAgent=null;
    play.textContent='暂停';play.setAttribute('aria-pressed','true');
    tick();
  }
  slider.oninput=()=>jump(start+Number(slider.value));
  speed.onchange=()=>{
    const now=performance.now();
    if(timer!==null){from+=(now-wall)*rate;wall=now;paint(from);if(from>=end)pause()}
    rate=ctx.rate=Number(speed.value);
  };
  frame.addEventListener('pointerdown',pause,{signal:life.signal});
  frame.addEventListener('focusin',pause,{signal:life.signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()},{signal:life.signal});
  ctx.disposeView=()=>{tracks.destroy();life.abort();pause()};
  jump(ctx.at??start);
  return base;
}

const sourceLabels={merge:'合并回读',verification:'复测记录',receipt:'文件回执',bundle:'交付清单',artifact:'文件记录',focused:'追改范围'};
function versionList(ctx){
  const versions=ctx.full.versions;
  const group=identified('bp-versions',box('bp-evidence',title('留存版本',3)));
  if(!versions.length){group.append(note('本轮没有可核对的文件指纹。'));return group}
  group.append(note('这些 SHA-256 指纹来自当时的记录。无法据此恢复旧文件，当前文件是否相同需要另行核对。'));
  const byPath=new Map();
  for(const v of versions){
    if(!byPath.has(v.path))byPath.set(v.path,[]);
    byPath.get(v.path).push(v);
  }
  for(const [path,records] of byPath){
    const diff=new Set(records.map(v=>v.digest)).size>1;
    const row=box('bp-version',make('strong','',path));
    if(diff)row.append(make('span','bp-alert','记录的版本不同'));
    else if(records.length>1)row.append(make('span','bp-sub','各次指纹一致'));
    for(const v of records){
      const label=[sourceLabels[v.source]||'来源未记录',v.agent?agentName(v):v.reportedBy?names[v.reportedBy]+' 回读':'',v.at===null?'':clockText(v.at)].filter(Boolean).join(' · ');
      const d=make('details');
      d.append(make('summary','',label+' · '+v.digest.slice(0,12)+'…'),make('code','bp-code',v.digest));
      row.append(d);
    }
    group.append(row);
  }
  return group;
}
export function compareScreen(ctx){
  const f=ctx.full;
  const base=identified('bp-compare',box('bp-compare'));
  base.append(box('bp-replay-intro',title('成员成果'),make('span','bp-sub',f.result.label)));
  const members=box('bp-comparison');
  for(const m of f.members){
    const head=box('bp-member-head',logo(m),make('strong','',agentName(m)),status(m.label,m.status));
    const column=box('bp-compare-member',head,make('p','bp-job',m.title));
    column.dataset.compare=column.dataset.agent=m.agent;
    if(m.reused)column.append(note('沿用已保存的成果'));
    column.append(title('计划负责',3),fileList(m.plannedFiles,'未指定'),
      title('实际修改',3),fileList(m.actualFiles,'暂无证据'));
    members.append(column);
  }
  if(f.members.length)base.append(members);
  else base.append(note('没有记录成员分工。'));
  if(f.result.conflict)base.append(make('p','bp-alert','文件归属冲突，无法确认合并。'));
  const failures=f.events.filter(e=>e.failed);
  const proof=box('bp-evidence',title('失败与检查记录',3));
  const items=[...failures.map(event=>({event,at:event.at})),...f.checks.map(check=>({check,at:check.at}))]
    .sort((a,b)=>(a.at??Infinity)-(b.at??Infinity));
  if(!items.length)proof.append(note('本轮没有可核对的失败或复测。'));
  else{
    if(failures.length)proof.append(note('失败记录会保留。一次检查通过仅代表这次检查的结果。'));
    let shown=0;
    const more=button('查看更多记录',add,'bp-link');
    function add(){
      const rows=items.slice(shown,shown+20);
      for(const item of rows)proof.insertBefore(item.event?receipt(ctx,item.event):checkRow(ctx,item.check),more);
      shown+=rows.length;if(shown===items.length)more.remove();
    }
    proof.append(more);add();
  }
  base.append(proof,verificationBox(f),versionList(ctx));
  for(const warning of f.warnings)base.append(note(warning));
  return base;
}
