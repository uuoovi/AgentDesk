const draftDefault=new Set();
function confirmedEfforts(id){
 const model=savedModels[id];
 const key=id==='codex'&&model?model.replace(/^codex\//,''):model;
 return capabilities[id]?.[key]??[];
}
let connections={},capabilities={},pastActivity=false;
const stamp=value=>value?new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'';
const elapsed=ms=>Math.floor(ms/60000)+' 分 '+Math.floor(ms/1000%60)+' 秒';
const eventNames={tool:'调用',result:'完成',toolError:'失败',plan:'执行计划',summary:'公开摘要',permission:'授权',warning:'提示',usage:'用量',moduleReceipt:'模块回执',progress:'进度',inputs:'读取资料',artifacts:'成果回读'};
const toolNames={run_command:'执行命令',command_execution:'执行命令',file_change:'文件变更',web_search:'联网检索',Read:'读取文件',Write:'写入文件',Edit:'编辑文件',WebSearch:'联网检索',WebFetch:'读取网页'};
function readable(value){
  return (value||'').replace(/^.*\bAGENT_(?:DONE|WAIT|MORE|HELP|BLOCKED|TEAM|EDIT|INSPECT|PASS|FIX)\b.*$/gm,'').trim();
}
function markdown(value){
  const box=node('div','','markdown');
  const clean=DOMPurify.sanitize(marked.parse(readable(value),{gfm:true,breaks:true}),{
    RETURN_DOM_FRAGMENT:true,ALLOWED_TAGS:'p br em strong a pre code h1 h2 h3 h4 h5 h6 blockquote ul ol li table thead tbody tr th td del hr'.split(' '),ALLOWED_ATTR:['href','class','title']});
  box.append(clean);
  for(const a of box.querySelectorAll('a')){
    const href=a.getAttribute('href')||'';
    if(/^(?:file:|\.{1,2}\/|[A-Za-z]:[\\/])/.test(href)){const code=node('code',href);code.title=a.textContent;a.replaceWith(code);continue}
    if(!/^https?:\/\//i.test(href)||['localhost','127.0.0.1','[::1]'].includes(a.hostname)||a.username||a.password){a.replaceWith(a.textContent);continue}
    a.target='_blank';a.rel='noopener noreferrer';
  }
  for(const code of box.querySelectorAll('pre code')){
    const langMatch=/(?:^|\s)language-([\w+-]+)/.exec(code.className);
    const lang=langMatch?.[1]||'',raw=code.textContent;
    if(lang&&hljs.getLanguage(lang)&&raw.length<30000)code.innerHTML=hljs.highlight(raw,{language:lang}).value;
    const head=node('div','','code-head');
    head.append(node('span',lang||'代码','code-lang'));
    let resetTimer=0;
    const copy=node('button','复制代码','code-copy');copy.type='button';copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(raw);
        clearTimeout(resetTimer);
        copy.dataset.copied='true';
        copy.textContent='已复制';
        resetTimer=setTimeout(()=>{delete copy.dataset.copied;copy.textContent='复制代码';},1800);
      }catch(e){notice('复制未成功，请手动选择代码。')}
    };
    head.append(copy);
    code.parentNode.prepend(head);
  }
  return box;
}
function quotaGroupTitle(agentId, rawGroup) {
  const g = typeof rawGroup === 'string' ? rawGroup.trim() : '';
  if (!g || g.toLowerCase() === 'codex') return names[agentId] || g || agentId;
  return g;
}
function quotaWindowLabel(rawWindow) {
  const w = typeof rawWindow === 'string' ? rawWindow.trim() : '';
  if (!w) return '当前窗口';
  if (/^(?:周|weekly(?:\s*limit)?|7d|168h)$/i.test(w)) return 'Weekly limit';
  const hours = /^(\d+(?:\.\d+)?)h(?:\s*limit)?$/i.exec(w);
  if (hours) return hours[1] + 'h limit';
  return w;
}
function quotaWindowRank(label) {
  if (/weekly|周|7d|168h/i.test(label)) return 0;
  if (/5h/i.test(label)) return 1;
  return 2;
}
function formatQuotaPercent(remaining) {
  const clamped = Math.max(0, Math.min(100, Number(remaining)));
  return Math.abs(clamped - Math.round(clamped)) < 0.05 ? String(Math.round(clamped)) : clamped.toFixed(1);
}
function quotaRingSvg(pct) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'quota-ring');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  const track = document.createElementNS(ns, 'circle');
  track.setAttribute('class', 'quota-ring-track');
  track.setAttribute('cx', '12');
  track.setAttribute('cy', '12');
  track.setAttribute('r', '8.5');
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke-width', '2.5');
  const arc = document.createElementNS(ns, 'circle');
  const circ = 2 * Math.PI * 8.5;
  const clamped = Math.max(0, Math.min(100, Number(pct)));
  const filled = +(circ * (clamped / 100)).toFixed(2);
  arc.setAttribute('class', 'quota-ring-arc');
  arc.setAttribute('cx', '12');
  arc.setAttribute('cy', '12');
  arc.setAttribute('r', '8.5');
  arc.setAttribute('fill', 'none');
  arc.setAttribute('stroke-width', '2.5');
  arc.setAttribute('stroke-linecap', 'round');
  arc.setAttribute('stroke-dasharray', `${filled} ${circ.toFixed(2)}`);
  svg.dataset.level = clamped >= 50 ? 'good' : clamped >= 20 ? 'warn' : 'low';
  svg.append(track, arc);
  return svg;
}
function renderHomeQuota() {
  const root = el('home-quota');
  const groupsEl = el('home-quota-groups');
  const notesEl = el('home-quota-notes');
  const metaEl = el('home-quota-meta');
  if (!root || !groupsEl || !notesEl || !metaEl) return;
  const key = JSON.stringify([connections, providers]);
  if (root.dataset.key === key) return;
  root.dataset.key = key;

  const order = ['antigravity', 'codex', 'workbuddy'];
  const groups = new Map();
  const notes = [];
  let latestAt = 0;

  for (const id of order) {
    const info = connections[id];
    const installed = Boolean(providers[id]);
    if (info?.at && info.at > latestAt) latestAt = info.at;
    const validWindows = (Array.isArray(info?.windows) ? info.windows : [])
      .filter(w => w && Number.isFinite(w.remaining));
    if (validWindows.length) {
      for (const w of validWindows) {
        const title = quotaGroupTitle(id, w.group);
        const mapKey = id + '::' + title;
        let group = groups.get(mapKey);
        if (!group) {
          group = { agent: id, title, items: [] };
          groups.set(mapKey, group);
        }
        group.items.push({
          label: quotaWindowLabel(w.window),
          remaining: Math.max(0, Math.min(100, Number(w.remaining))),
          reset: w.reset || null
        });
      }
    } else if (installed || info) {
      const status = !installed ? '未安装' : info?.status || '待检测';
      const detail = info?.status === '检测中'
        ? '正在读取官方额度…'
        : info?.reason || (status === '可用' ? '暂无窗口额度数据' : status);
      notes.push({ agent: id, name: names[id] || id, status, detail });
    }
  }

  const cards = [];
  for (const group of groups.values()) {
    group.items.sort((a, b) => quotaWindowRank(a.label) - quotaWindowRank(b.label));
    const card = node('article', '', 'quota-group');
    card.dataset.agent = group.agent;
    const head = node('div', '', 'quota-group-head');
    const icon = node('img', '', 'quota-group-icon');
    icon.src = 'icons/' + group.agent + '.png';
    icon.alt = '';
    const title = node('h3', group.title);
    head.append(icon, title);
    const list = node('div', '', 'quota-rows');
    for (const item of group.items) {
      const row = node('div', '', 'quota-row');
      const left = node('div', '', 'quota-row-label');
      left.append(node('span', item.label, 'quota-window-name'));
      if (item.reset && !Number.isNaN(Date.parse(item.reset))) {
        const resetText = stamp(item.reset).slice(0, -3) + ' 重置';
        left.append(node('small', resetText, 'quota-reset'));
        row.title = item.label + ' · 剩余 ' + formatQuotaPercent(item.remaining) + '% · ' + resetText;
      } else {
        row.title = item.label + ' · 剩余 ' + formatQuotaPercent(item.remaining) + '%';
      }
      const right = node('div', '', 'quota-row-meter');
      right.append(node('span', '剩余 ' + formatQuotaPercent(item.remaining) + '%', 'quota-pct'), quotaRingSvg(item.remaining));
      row.append(left, right);
      list.append(row);
    }
    card.append(head, list);
    cards.push(card);
  }

  if (cards.length) {
    groupsEl.classList.remove('is-empty');
    groupsEl.replaceChildren(...cards);
  } else {
    groupsEl.classList.add('is-empty');
    const checking = order.some(id => connections[id]?.status === '检测中');
    const empty = node('p', checking ? '正在向本机客户端读取订阅剩余额度…' : '暂未获取到订阅窗口额度，可点击右上角刷新额度。', 'quota-empty-msg');
    groupsEl.replaceChildren(empty);
  }

  notesEl.hidden = !notes.length;
  notesEl.replaceChildren(...notes.map(item => {
    const pill = node('span', '', 'quota-note-pill');
    pill.dataset.agent = item.agent;
    pill.title = item.detail;
    const unavailable=item.status==='可用'||item.status==='已安装 · 待实测';
    pill.append(node('b', item.name), node('span', unavailable ? '客户端未返回额度' : item.status));
    return pill;
  }));

  metaEl.textContent = latestAt ? '更新于 ' + stamp(latestAt).slice(0, -3) : (cards.length ? '本机实时额度' : '按客户端实时返回展示');
}
function quotaText(id,source=connections){
  const c=source[id];
  if(!c?.windows?.length)return c?.status==='检测中'?'正在读取官方额度':'暂不可获取 · '+(c?.reason||'请重新检测或在官方客户端查看');
  return c.windows.map(w=>w.group+' · '+w.window+' 剩余 '+w.remaining.toFixed(1)+'%'+(w.reset?' · '+stamp(w.reset)+' 重置':' · 重置时间未知')).join('\n')+'\n更新于 '+stamp(c.at);
}
function usageLine(r){
  if(!r.usage)return 'Token 未记录'+(Number.isFinite(r.credits)?' · '+r.credits.toFixed(2)+' 积分':'');
  const different=Number.isFinite(r.meterTotal)&&r.meterTotal!==r.usage.total;
  return r.usage.total.toLocaleString('zh-CN')+' Token · 缓存读 '+(r.usage.cache??'未知')+' · 写 '+(r.usage.write??'未知')+
    (r.usageSource==='workspaceLedger'?' · 账本补齐（唯一隔离目录与时段匹配）':r.usageSource==='ledger'?' · 本地账本补齐':different?' · 账本 '+r.meterTotal.toLocaleString('zh-CN')+'，与回执有差异':'')+
    (r.nestedUsage?' · 内部子助手 '+r.nestedUsage.count+' 个，另有 '+r.nestedUsage.total.toLocaleString('zh-CN')+' Token（'+(r.nestedUsage.included?'已计入任务':'归属有差异，未叠加')+'）':'')+
    (r.partialLedger?' · 账本不完整':'')+(Number.isFinite(r.credits)?' · '+r.credits.toFixed(2)+' 积分':'');
}
function statusOf(id,t){
  const r=t?.runs?.findLast(r=>r.agent===id);
  if(r?.status==='running')return '处理中';
  const module=t?.modules?.find(m=>m.agent===id);
  if(module?.status==='saved')return '已暂存';
  if(module?.status==='ready')return '待合并';
  if(module?.status==='blocked'&&module.error)return '未交付';
  if(module?.status==='done'&&t.status==='done')return module.reused?'已复用':'已合并';
  if(t?.waitingFor?.agent===id)return t.waitingFor.kind==='authorization'?'未获授权':t.status==='waiting'?'等待资料':'受阻';
  if(r?.status==='stopped')return '已停止';
  if(r?.status==='rejected')return '答复未采纳';
  if(r?.error)return /未登录|等待授权|网络异常|额度不足/.exec(r.error)?.[0]||'执行失败';
  if(typeof agentAccess!=='undefined'&&agentAccess[id]==='off')return '已停用';
  return connections[id]?.status||(providers[id]?'已安装 · 待检测':'未安装');
}
function presenceTone(status){
  if(status==='处理中')return 'running';
  if(status==='未安装'||status==='已停用')return 'offline';
  if(/^(?:未交付|未获授权|受阻|执行失败|答复未采纳|未登录|额度不足|网络异常)$/.test(status))return 'error';
  if(/^(?:等待资料|待合并|已暂存|等待授权|已停止|检测中|已安装 · 待检测)$/.test(status))return 'warn';
  return 'ok';
}
function renderPresence(task){
  const accessSnapshot=typeof agentAccess!=='undefined'?agentAccess:{};
  const key=JSON.stringify([connections,task?.id,task?.status,task?.config?.models,task?.runs?.map(r=>[r.status,r.model,r.actual]),task?.modules?.map(m=>[m.status,m.reused]),providers,savedModels,accessSnapshot]);
  if(el('presence').dataset.key===key)return;
  el('presence').dataset.key=key;
  el('presence').replaceChildren(...agentOrder.map(id=>{
    const b=node('button'),r=task?.runs?.findLast(x=>x.agent===id),status=statusOf(id,task);
    b.dataset.state=presenceTone(status);
    const expected=(task?.agents?.includes(id)?task.config?.models?.[id]:savedModels[id])||'官方默认';
    const modelLine=(r?.actual&&r.actual!==expected?'上次 '+r.actual+' · 下次 '+expected:expected)+(accessSnapshot[id]==='read'?' · 只读':'');
    b.append(node('b',names[id]),node('span',status),node('small',modelLine));
    b.title=quotaText(id);b.onclick=()=>openHudDrawer(id);return b;
  }));
}
function runTitle(r){
  return names[r.agent]+' · '+r.role+(r.access==='read'?' · 只读':r.access==='workspace'?' · 项目执行':'')+' · '+(r.status==='running'?'执行中':r.status==='done'?'已返回':r.status==='stopped'?'已停止':r.status==='rejected'?'答复未采纳':r.status==='failed'?'失败':'状态未确认');
}
const publicEventSource=new WeakMap();
function matchesPublicEvent(card,event){
  const shown=publicEventSource.get(card);
  return !!shown&&['at','type','ref','tool','exitCode','detail'].every(key=>shown[key]===event[key]);
}
function eventCard(e){
  const d=node('details','','event '+e.type);
  publicEventSource.set(d,e);
  const label=[stamp(e.at).slice(-8),eventNames[e.type],toolNames[e.tool]||e.tool,e.usage?e.usage.total+' Token':''].filter(Boolean).join('  ');
  d.append(node('summary',label),node('pre',e.usage?'输入 '+e.usage.input+' · 输出 '+e.usage.output+' · 缓存读 '+e.usage.cache+' · 写 '+e.usage.write:readable(e.detail)||'客户端未提供详细输出'));
  return d;
}
function runMeta(r){
  return '请求 '+(r.model||'官方默认')+' / '+(r.effort||'默认')+'　实际 '+(r.actual||'未记录')+' / '+(r.actualEffort||'未记录')+'\n'+usageLine(r)+' · '+stamp(r.started)+' · '+elapsed((r.ended||Date.now())-r.started);
}
function needsDecision(task,agent){
  const item=el('desk-approval');
  return item?.dataset.task===task.id&&item.dataset.agent===agent;
}
// Incremental plain text only. Keep the active reply out of the Markdown parser.
const previewRuns=new WeakMap();
function clearPreview(draft){
  previewRuns.delete(draft);
  draft.replaceChildren();
}
function selectedPreview(draft=el('live-reply-text')){
  const s=window.getSelection();
  return !draft.hidden&&s?.rangeCount===1&&!s.isCollapsed&&draft.contains(s.anchorNode)&&draft.contains(s.focusNode)?s:null;
}
document.addEventListener('copy',event=>{
  if(event.defaultPrevented||!event.clipboardData||event.target?.matches?.('textarea,input,[contenteditable]'))return;
  const s=selectedPreview();
  if(!s)return;
  // Rendered block boundaries lose one line break in Selection.toString().
  const exact=s.getRangeAt(0).toString();
  if(exact){event.clipboardData.setData('text/plain',exact);event.preventDefault()}
});
function previewOffset(root,n,i){
  const range=new Range();range.selectNodeContents(root);range.setEnd(n,i);
  return range.toString().length;
}
function previewReading(draft,follow){
  const selection=selectedPreview(draft),root=el('thread-scroll');
  if(!selection&&(follow||root.scrollTop===0))return;
  const snap={text:draft.textContent};
  const viewport=root.getBoundingClientRect();
  function pin(n,i){
    if(n?.nodeType!==Node.TEXT_NODE||!draft.contains(n)||!n.length)return false;
    i=Math.min(i,n.length-1);
    const range=new Range();range.setStart(n,i);range.setEnd(n,i+1);
    const rect=range.getBoundingClientRect();
    if(!rect.height||rect.bottom<viewport.top||rect.top>=viewport.bottom)return false;
    snap.pin={index:previewOffset(draft,n,i),top:rect.top};return true;
  }
  if(selection){
    const r=selection.getRangeAt(0);
    const start=previewOffset(draft,r.startContainer,r.startOffset);
    snap.selection={start,end:start+r.toString().length,
      backward:selection.anchorNode===r.endContainer&&selection.anchorOffset===r.endOffset};
    pin(r.startContainer,r.startOffset);
  }
  if(!snap.pin&&root.scrollTop>0){
    const box=draft.getBoundingClientRect(),x=box.left+Math.min(24,box.width/4);
    const y=Math.max(box.top,viewport.top)+12;
    for(let dy=0;dy<84&&y+dy<Math.min(box.bottom,viewport.bottom);dy+=14){
      const point=document.caretPositionFromPoint?.(x,y+dy);
      if(point?pin(point.offsetNode,point.offset):false)break;
      if(!point){
        const r=document.caretRangeFromPoint?.(x,y+dy);
        if(r&&pin(r.startContainer,r.startOffset))break;
      }
    }
  }
  return snap.pin||snap.selection?snap:null;
}
function capturePreview(task){
  const box=el('live-reply'),agent=box.dataset.agent;
  if(chatState.jump?.id===task.id||!task.runs?.some(r=>r.agent===agent&&task.id+'/'+r.id===box.dataset.run))return;
  if(bottomGap()<3&&!selectedPreview())return {agent,follow:true};
  const snap=previewReading(el('live-reply-text'),false);
  if(snap)snap.agent=agent;
  return snap;
}
// Locate an unambiguous text point after Markdown wrappers, headings and code headers change.
function settlePreview(snap,target,shift=null){
  if(!snap||!target?.isConnected)return;
  if(snap.follow){
    // Small differences belong to the action bar. Follow only a genuine expansion.
    const root=el('thread-scroll');
    if(bottomGap()>80)root.scrollTop=root.scrollHeight;
    return;
  }
  const runs=[],it=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);
  let flat='';
  for(let n=it.nextNode();n;n=it.nextNode()){
    if(!n.length||n.parentElement.closest('.code-head'))continue;
    runs.push({node:n,at:flat.length});flat+=n.data;
  }
  if(!runs.length)return;
  function point(index,end=false){
    if(index<0||index>flat.length)return;
    const run=runs.find(r=>r.at+r.node.length>index-(end?1:0))||runs.at(-1);
    return [run.node,index-run.at];
  }
  const unique=(str,key)=>{
    if(!key)return -1;
    const i=str.indexOf(key);return i>=0&&str.indexOf(key,i+1)<0?i:-1;
  };
  let folded,positions;
  const fold=s=>s.replace(/[\s*_~#>\x60|]/gu,'');
  function match(index,end=false){
    if(shift!==null)return index-shift;
    if(!positions){
      positions=[];folded=fold(flat);
      for(let i=0;i<flat.length;i++)if(fold(flat[i]))positions.push(i);
    }
    const pre=fold(snap.text.slice(0,index)),post=fold(snap.text.slice(index));
    let at=unique(folded,pre+post);
    if(at>=0)at+=pre.length;
    else for(const size of [40,18,8]){
      const left=pre.slice(-size),right=post.slice(0,size);
      const around=unique(folded,left+right);
      if(around>=0){at=around+left.length;break}
      const ahead=right.length>=6?unique(folded,right):-1;
      if(ahead>=0){at=ahead;break}
      const behind=left.length>=6?unique(folded,left):-1;
      if(behind>=0){at=behind+left.length;break}
    }
    if(at<0)return -1;
    return end?(at?positions[at-1]+1:0):(positions[at]??flat.length);
  }
  let selected;
  if(snap.selection){
    const {start,end,backward}=snap.selection,excerpt=snap.text.slice(start,end);
    const direct=shift===null?unique(flat,excerpt):start-shift;
    const a=direct>=0?direct:match(start),b=direct>=0?direct+excerpt.length:match(end,true);
    if(a>=0&&b>a&&b<=flat.length&&fold(flat.slice(a,b))===fold(excerpt)){
      const from=point(a),to=point(b,true);
      if(from&&to){
        const s=getSelection();
        if(backward)s.setBaseAndExtent(...to,...from);
        else s.setBaseAndExtent(...from,...to);
        selected=a;
      }
    }
  }
  if(snap.pin){
    const i=selected!==undefined&&snap.pin.index===snap.selection.start?selected:match(snap.pin.index);
    const location=point(i);
    if(!location||i===flat.length)return;
    const [n,k]=location,range=new Range();range.setStart(n,k);range.setEnd(n,k+1);
    const rect=range.getBoundingClientRect();
    if(rect.height)el('thread-scroll').scrollTop+=rect.top-snap.pin.top;
  }
}
function previewOverlap(prev,text){
  // The broker retains at most 4000 UTF-16 units. Never bring back a discarded prefix.
  if(prev.length<3800||text.length<3800)return 0;
  const head=text.slice(0,48);
  let from=0;
  for(let tries=0;tries<32;tries++){
    from=prev.indexOf(head,from+1);
    if(from<0)break;
    if(text.startsWith(prev.slice(from)))return prev.length-from;
  }
  return 0;
}
function clipPreview(draft,count,edge){
  while(count>0){
    const line=draft[edge];
    const span=line.hidden?line:line[edge],text=span.firstChild;
    if(text.length>count){
      text.deleteData(edge==='firstElementChild'?0:text.length-count,count);
      return;
    }
    count-=text.length;deskMotion.stop(span);span.remove();
    if(span!==line&&!line.firstChild)line.remove();
  }
}
function previewParts(draft,state,value,animate){
  if(!value)return;
  const now=performance.now();
  const parts=value.split(/(\r?\n(?:[ \t]*\r?\n)+)/);
  const parent=parts.length>1?document.createDocumentFragment():draft;
  let line=draft.lastElementChild,order=0;
  for(let i=0;i<parts.length;i++){
    const part=parts[i];if(!part)continue;
    if(i%2){
      const separator=node('span',part);separator.hidden=true;parent.append(separator);line=null;continue;
    }
    if(!line||line.hidden){
      line=node('span','','stream-paragraph');parent.append(line);
    }
    const old=line.lastElementChild;
    // Coalesce rapid deltas into a short-lived run without restarting its animation.
    if(old&&((old!==line.firstElementChild&&now-state.time<55)||
      /^(?:[\uDC00-\uDFFF\u200d]|\p{Mark}|\p{Emoji_Modifier}|\p{Regional_Indicator})/u.test(part)||
      /[\u200d\uD800-\uDBFF]$/.test(old.firstChild.data))){
      old.firstChild.appendData(part);continue;
    }
    state.tail?.removeAttribute('data-stream-tail');
    const tail=node('span',part);tail.dataset.streamTail='';line.append(tail);
    state.tail=tail;state.time=now;
    if(line.childElementCount>9&&!selectedPreview(draft)){
      const stable=line.firstElementChild;
      while(line.childElementCount>6){
        const old=stable.nextElementSibling;
        stable.firstChild.appendData(old.textContent);deskMotion.stop(old);old.remove();
      }
    }
    if(animate&&i>=parts.length-11&&(state.reveals.length<6||now-state.reveals[0].time>=340)){
      if(state.reveals.length>=6)state.reveals.shift();
      state.reveals.push({time:now});
      state.pending.push([tail,order++]);
    }
  }
  if(parent!==draft)draft.append(parent);
}
function appendPreview(draft,text,animate){
  let state=previewRuns.get(draft);
  if(!state||state.first!==draft.firstChild){
    state={text:draft.textContent,tail:draft.querySelector('[data-stream-tail]'),time:0,pending:[],reveals:[]};
    previewRuns.set(draft,state);
  }
  const prev=state.text;
  if(prev===text)return;
  let snap,shift=0;
  if(!text.startsWith(prev)||(/\n[ \t]*$/.test(prev)&&/^[ \t]*\r?\n/.test(text.slice(prev.length)))){
    const overlap=previewOverlap(prev,text);
    let shared=overlap;
    if(overlap){
      shift=prev.length-overlap;
      snap=previewReading(draft,bottomGap()<80);
      clipPreview(draft,shift,'firstElementChild');
    }else{
      while(shared<prev.length&&prev[shared]===text[shared])shared++;
      if(shared&&/\s/.test(prev[shared-1]))shared=prev.slice(0,shared).trimEnd().length;
      if(shared)clipPreview(draft,prev.length-shared,'lastElementChild');
      else draft.replaceChildren();
      state.tail=draft.lastElementChild?.lastElementChild;
      if(state.tail)state.tail.dataset.streamTail='';
      state.time=0;
    }
    previewParts(draft,state,text.slice(shared),animate&&!!shared);
  }else previewParts(draft,state,text.slice(prev.length),animate);
  state.first=draft.firstChild;state.text=text;
  for(const [tail,i] of state.pending){
    const lag=10*i;
    deskMotion.play(tail,[{opacity:.44},{opacity:.48,offset:(lag+12)/(360+lag)},{opacity:1}],360+lag,'cubic-bezier(.18,.66,.28,1)');
  }
  state.pending.length=0;
  if(snap)settlePreview(snap,draft,shift);
}

function placeLiveReply(t){
  const box=el('live-reply'),progress=el('task-progress'),draft=el('live-reply-text');
  const solo=t&&['running','queued'].includes(t.status)&&!t.modules?.length&&t.agents?.length===1&&!t.modelCheck;
  const runs=solo?t.runs?.filter(r=>r.status==='running'):[];
  const r=runs?.length===1?runs[0]:null;
  const pending=solo&&!runs?.length&&(t.status==='queued'||!t.runs?.length);
  const agent=pending?t.agents[0]:r?.agent;
  if(!agent||!names[agent]){
    box.hidden=draft.hidden=true;
    deskMotion.release(el('live-sender'));
    if(draft.hasChildNodes())clearPreview(draft);
    delete box.dataset.activity;delete box.dataset.run;
    if(box.contains(progress))el('taskActions').before(progress);
    return;
  }
  const id=t.id+'/'+(r?.id||'queue'),first=box.dataset.run!==id;
  if(first){
    clearPreview(draft);box.dataset.run=id;
    if(box.dataset.agent!==agent){
      box.dataset.agent=agent;el('live-name').textContent=names[agent];el('live-avatar').src='icons/'+agent+'.png';
    }
  }
  box.hidden=false;
  if(!box.contains(progress))box.append(progress);
  const text=t.goal!=='project'&&!r?.delivery&&typeof r?.preview==='string'&&!/\bAGENT_(?:FILE|PATCH|EDIT|BEGIN|END|TEAM|HELP)/.test(r.preview)?readable(r.preview):'';
  const activeTool=r?.events?.at(-1)?.type==='tool';
  const phase=t.pausing?'paused':needsDecision(t,agent)?'permission':pending?(t.status==='queued'?'queued':'starting'):
    activeTool?'tool':text?'reply':'waiting';
  const label={queued:'已排队',starting:'准备执行',paused:'准备暂停',permission:'等待授权',tool:'正在使用工具',reply:'正在回复',waiting:'等待答复'}[phase];
  const previous=box.dataset.activity;
  if(previous!==phase){
    box.dataset.activity=phase;el('live-phase').textContent=label;
    deskMotion.signal(el('live-sender'),el('live-phase'),['queued','starting','waiting','tool'].includes(phase));
    tuneWave(el('live-wave'),phase);
    if(previous)deskMotion.fade(el('live-phase'));
  }
  if(pending&&!t.pausing)el('task-progress-detail').textContent=t.status==='queued'?'任务已接收，正在排队':'正在准备本次调用';
  draft.hidden=!text;
  appendPreview(draft,text,!first||chatState.scrollId===t.id);
}
function publicAction(r){
  const event=r.events?.at(-1);
  const tool=toolNames[event?.tool]||event?.tool;
  if(event?.type==='progress'&&Number.isSafeInteger(event.moduleChars))return '已接收 '+event.moduleChars.toLocaleString('zh-CN')+' 字符';
  if(event?.type==='toolError')return (tool||'工具')+' 失败，仍在运行';
  if(event?.type==='moduleReceipt')return '文件已提交并回读';
  if(event?.type==='result'&&event.tool==='file_change')return '已收到文件变更回执';
  if(event?.type==='tool')return '调用 '+(tool||'工具');
  if(r.preview&&!r.delivery&&!/\bAGENT_[A-Z_]+/.test(r.preview))return '正在回复';
  if(!event||event.type==='inputs')return '等待答复';
  if(event.type==='progress'&&!tool)return '已收到进度回执';
  return [eventNames[event.type],tool].filter(Boolean).join(' ')||'处理中';
}
function renderLiveDetail(t){
  if(t.status!=='running'||t.pausing)return;
  const calls=t.runs?.filter(r=>r.status==='running')??[];
  if(!calls.length)return;
  const now=Date.now();
  const status=calls.map(r=>{
    const action=needsDecision(t,r.agent)?'等待授权':publicAction(r);
    return (t.agents.length===1&&!t.modules?.length?'':names[r.agent]+' ')+action+' '+(r.started?teamTime(Math.max(0,now-r.started)):'');
  });
  const longWait=calls.some(r=>now-r.started>=90000&&['只读评估','评估追问','独立复核','专员'].includes(r.role)&&r.access==='read'&&!r.preview);
  el('task-progress-detail').textContent=status.join('　')+(longWait?' · 未自动重发，本次调用最长 8 分钟':t.autonomous&&calls.length===1?' · 下一步核对交付证据':'');
}
function execution(t){
  const root=el('execution');
  const line=el('job-line');line.hidden=false;
  const target={answer:'直接回答',execute:'执行任务',project:'项目交付'}[t.goal]||'历史任务';
  const {receipts:participants,total}=measureTeam(t.runs||[]);
  el('run-trigger').textContent='执行记录'+(t.runs?.length?' · '+t.runs.length+' 次调用':'')+(participants?(participants===t.runs?.length?' · ':' · 已知 ')+total.toLocaleString('zh-CN')+' Token':'');
  line.textContent=target+' · '+(t.owner?'负责人 '+names[t.owner]+' · ':'')+(participants?total.toLocaleString('zh-CN')+' Token（'+participants+'/'+t.runs.length+' 轮可核实） · ':'')+'最后活动 '+stamp(t.updatedAt||t.createdAt);
  renderLiveDetail(t);
  if(root.dataset.id!==t.id){root.replaceChildren();root.dataset.id=t.id}
  const runs=t.runs||[];
  for(const r of runs){
    let card=document.getElementById('run-'+r.id);
    if(!card){
      card=node('details','','run');card.id='run-'+r.id;
      card.append(node('summary'),node('p'),node('div','','steps'),node('pre','','draft'));
      root.append(card);
    }
    const stampKey=JSON.stringify([r.status,r.credits,r.meterTotal,r.usage,r.usageSource,r.partialLedger,r.nestedUsage]);
    if(card.dataset.final&&card.dataset.credits===stampKey)continue;card.dataset.credits=stampKey;
    const [head,meta,steps,draft]=card.children;
    const event=r.events.at(-1);
    head.textContent=runTitle(r)+'　'+(r.status==='running'?(event?.tool||eventNames[event?.type]||'启动客户端'):usageLine(r));
    meta.textContent=runMeta(r)+(r.error?'\n'+r.error:'')+(r.omitted?'\n较早的 '+r.omitted+' 条事件已折叠移除':'')+(!r.events.length?'\n暂未收到公开工具或用量事件':'');
    if(steps.dataset.offset!==String(r.omitted||0)){steps.replaceChildren();steps.dataset.offset=String(r.omitted||0)}
    for(const e of r.events.slice(steps.children.length))steps.append(eventCard(e));
    draft.textContent=readable(r.preview);draft.hidden=!draft.textContent;
    if(r.status!=='running')card.dataset.final='yes';
  }
  if(t.plan&&!root.querySelector('.reason'))root.prepend(node('p',t.plan.reason,'reason'));
}
function historyGroup(time){
  const day=d=>new Date(d).setHours(0,0,0,0);
  const delta=(day(Date.now())-day(time))/86400000;
  return delta===0?'今天':delta===1?'昨天':delta<7?'过去七天':'更早';
}
function fillHistory(tasks){renderShelf(tasks);}
function displayDrawer(feed,task,id,items){
  const info=connections[id],runs=task?.runs?.filter(r=>r.agent===id)||[];
  const jump=(taskId,selector)=>{
    chatState.jump=selector?{id:taskId,item:selector.slice(1)}:null;
    const compact=document.body.classList.contains('compact');
    closeHudDrawer();
    showPage('room');
    if(compact&&window.chrome?.webview)window.chrome.webview.postMessage('monitor');
    else if(compact)window.setAgentDeskMonitor(false);
    select(taskId);
  };
  const header=node('div','','agent-info');
  const tools=[...new Set(runs.flatMap(r=>r.events.map(e=>e.tool).filter(Boolean)))];
  header.append(node('strong',(info?.version||'版本待检测')+' · '+statusOf(id,task)));
  const drawerWindows=(Array.isArray(info?.windows)?info.windows:[]).filter(w=>w&&Number.isFinite(w.remaining));
  if(drawerWindows.length){
    const meterList=node('div','','drawer-quota-list');
    const grouped=new Map();
    for(const w of drawerWindows){
      const title=quotaGroupTitle(id,w.group);
      if(!grouped.has(title))grouped.set(title,[]);
      grouped.get(title).push({label:quotaWindowLabel(w.window),remaining:Math.max(0,Math.min(100,Number(w.remaining))),reset:w.reset||null});
    }
    for(const [title,list] of grouped){
      list.sort((a,b)=>quotaWindowRank(a.label)-quotaWindowRank(b.label));
      const sec=node('div','','drawer-quota-group');
      sec.append(node('b',title));
      for(const item of list){
        const row=node('div','','quota-row');
        const label=node('span',item.label,'quota-window-name');
        const right=node('div','','quota-row-meter');
        right.append(node('span','剩余 '+formatQuotaPercent(item.remaining)+'%','quota-pct'),quotaRingSvg(item.remaining));
        row.append(label,right);
        if(item.reset&&!Number.isNaN(Date.parse(item.reset)))row.title=stamp(item.reset).slice(0,-3)+' 重置';
        sec.append(row);
      }
      meterList.append(sec);
    }
    header.append(meterList);
  }else{
    header.append(node('p',quotaText(id)));
  }
  header.append(node('p','已观测工具 · '+(tools.join('、')||'暂无记录')+'\n配置 · '+(savedModels[id]||'官方默认')+' / '+(savedEfforts[id]||'默认')+'\n未公开的推理和工具活动无法展示'));
  feed.replaceChildren(header);
  el('current-activity').setAttribute('aria-pressed',String(!pastActivity));
  el('past-activity').setAttribute('aria-pressed',String(pastActivity));
  if(pastActivity){
    for(const t of recentTasks.filter(t=>t.agents.includes(id))){
      const b=node('button',stamp(t.updatedAt||t.createdAt)+' · '+labels[t.status]+'\n'+chatTitle(t),'hud-msg');
      b.onclick=()=>jump(t.id);feed.append(b);
    }
    return;
  }
  for(const r of runs){
    const block=node('article','','hud-msg');
    const b=node('button',runTitle(r)+' ↗');b.onclick=()=>jump(task.id,'#run-'+r.id);
    block.append(b,node('p',runMeta(r)),...r.events.map(eventCard));
    if(r.error)block.append(node('p',r.error));feed.append(block);
  }
  for(const entry of items){
    const card=node('article','','hud-msg '+entry.kind);
    const b=node('button',entry.title+' ↗');
    b.onclick=()=>jump(task.id,'#msg-'+(entry.index??0));
    card.append(b,['peer','answer'].includes(entry.kind)?markdown(entry.text):node('p',entry.kind==='user'?entry.text:readable(entry.text)));feed.append(card);
  }
}
function modeValue(){return el('participation').value}
function validateDraft(){
  if(active)return '';
  if(!selected.length)return '请先选择可用助手。';
  if(selected.some(id=>!availableAgent(id)))return '所选助手已停用或未连接。请调整成员或助手权限。';
  if(el('parallel').checked&&selected.some(id=>!canExecute(id)))return '并行开发需要给每位成员设置项目执行权限。';
  if(!reviewDraft()&&el('goal').value==='project'&&(modeValue()==='smart'?!selected.some(canExecute):!canExecute(selected[0])))
    return '当前主助手为只读。请选择有项目执行权限的助手，或改为直接回答。';
  if(el('parallel').checked&&selected.length!==3)return '并行开发需要三位助手，请选齐 Codex、WorkBuddy 和 Antigravity。';
  if(el('parallel').checked&&el('team-mode').checked)return '并行开发与主助手派活不能同时开启。';
  if(el('parallel').checked){
    const {error}=modulePlanDraft();
    if(error)return error;
    const min=el('local-check').checked?2:3;
    if(el('limit').value.trim()&&Number(el('limit').value)<min)return '当前方案至少需要 '+min+' 次自动协作，请检查上方次数。';
  }
  if(modeValue()==='team'&&selected.length<2)return '指定团队至少需要两位成员。';
  if(modeValue()==='team'&&!el('auto').checked)return '指定团队需要开启上方的自动协作。';
  if(!reviewDraft()&&modeValue()==='team'&&el('goal').value==='answer')return '直接回答只需一位助手，请切换为独立执行或选择执行任务。';
  const unconfirmed=selected.filter(id=>savedEfforts[id]&&!draftDefault.has(id)&&!confirmedEfforts(id).includes(savedEfforts[id]));
  if(unconfirmed.length)return '旧档位未确认支持 · '+unconfirmed.map(id=>names[id]+' '+savedEfforts[id]).join('、')+'。可仅本次使用默认档位或调整模型设置。';
  return '';
}
function initWorkspace(){
  const p=el('participation');
  el('apply-defaults').onclick=()=>{
    for(const id of selected)if(savedEfforts[id]&&!confirmedEfforts(id).includes(savedEfforts[id]))draftDefault.add(id);
    syncComposerState();notice('本次使用官方默认档位 · '+[...draftDefault].map(id=>names[id]).join('、'));
  };
  setInterval(()=>{
    if(!document.hidden&&active&&latestObservedTask?.id===active&&activeStatus==='running')execution(latestObservedTask);
  },1000);
  el('guide').hidden=chatStorage(store=>store.getItem('desk-guide-v2'))==='off';
  el('skip').onclick=()=>{el('guide').hidden=true;chatStorage(store=>store.setItem('desk-guide-v2','off'))};
  const runDetect=async(trigger)=>{
    const buttons=[el('detect'),el('refresh-quota')].filter(Boolean);
    for(const btn of buttons)btn.disabled=true;
    if(trigger===el('refresh-quota'))trigger.textContent='检测中…';
    notice('正在向官方客户端查询能力和额度…');
    try{await api('detect',{});await refresh();notice('检测结束，已同步最新模型能力与剩余额度。')}
    catch(e){notice(e.message)}finally{
      for(const btn of buttons)btn.disabled=false;
      if(el('refresh-quota'))el('refresh-quota').textContent='刷新额度';
    }
  };
  p.onchange=()=>{
    if(p.value==='solo')selected=selected.slice(0,1);
    else if(p.value==='smart')selected=agentOrder.filter(availableAgent);
    if(p.value==='team'&&el('goal').value==='answer')el('goal').value='execute';
    roster();
  };
  el('goal').onchange=roster;
  el('strategy').onchange=roster;
  el('detect').onclick=()=>runDetect(el('detect'));
  el('refresh-quota')?.addEventListener('click',()=>runDetect(el('refresh-quota')));
  for(const id of ['current-activity','past-activity'])el(id).onclick=()=>{pastActivity=id==='past-activity';hudReportKey=undefined;renderHudDrawer()};
  el('manual').onchange=()=>{
    const id=el('manual').value,task=taskDetails.get(active);
    el('manual').value='';
    if(id&&task)quickHandoff(task.agents[0],id);
  };
  el('connections').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.target.closest('[data-agent]')?.click()}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&hudSelectedAgent)closeHudDrawer()});
  renderHomeQuota();
}
