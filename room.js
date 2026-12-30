const el = (id) => document.getElementById(id);
const names = { codex: 'Codex', workbuddy: 'WorkBuddy', antigravity: 'Antigravity' };
const labels = { queued: '排队中', running: '进行中', paused: '已暂停', waiting: '等你补充', blocked: '暂时受阻', review: '待确认', done: '已完成', failed: '未完成', stopped: '已停止' };
let selected = ['codex'];
let providers = {};
let agentAccess={},editingAccess,accessSaving=false;
const accessLabels={off:'停用',read:'只读',workspace:'项目执行'};
const accessHints={off:'不接收新调用，也不参与自动分工。',read:'只读分析与核对资料，不能写入项目。',workspace:'任务授权后可改项目文件、运行工具。'};
function availableAgent(id){return !!providers[id]&&agentAccess[id]!=='off'}
function canExecute(id){return availableAgent(id)&&agentAccess[id]!=='read'}
function normalizedAccess(access){
  return Object.fromEntries(Object.keys(names).map(id=>[id,access?.[id]??'workspace']));
}
function applyAccess(value){
  const next=normalizedAccess(value);
  if(JSON.stringify(agentAccess)===JSON.stringify(next))return;
  agentAccess=next;
  const btn=el('access-button');
  btn.disabled=false;
  el('access-fallback').disabled=false;
  const limited=Object.keys(names).filter(id=>agentAccess[id]!=='workspace');
  btn.classList.toggle('limited',!!limited.length);
  btn.dataset.restrictedCount=String(limited.length);
  btn.title=limited.length?'已限制 · '+limited.map(id=>names[id]+' '+accessLabels[agentAccess[id]]).join(' / '):'单独调整每位助手的访问权限';
  selected=selected.filter(availableAgent);
  if(!selected.length&&modeValue()!=='team')selected=Object.keys(names).filter(availableAgent).slice(0,1);
  signature=undefined;
  roster();
  if(typeof renderPresence==='function'&&el('presence'))renderPresence(latestObservedTask);
}
function openAccess(){
  if(el('access-button').disabled||el('access-dialog').open)return;
  editingAccess={...agentAccess};
  el('access-error').hidden=true;
  const syncDialogState=()=>{
    const values=Object.keys(names).map(id=>el('access-'+id)?.value);
    for(const presetBtn of el('access-dialog').querySelectorAll('[data-access-preset]')){
      presetBtn.setAttribute('aria-pressed',String(values.every(v=>v===presetBtn.dataset.accessPreset)));
    }
    const reset=el('reset-access');
    if(reset)reset.hidden=Object.keys(names).every(id=>el('access-'+id)?.value===editingAccess[id]);
  };
  const rows=Object.entries(names).map(([id,label])=>{
    const row=node('div','','access-row');
    const icon=node('img');icon.src='icons/'+id+'.png';icon.alt='';
    const name=node('label',label);name.htmlFor='access-'+id;
    const hint=node('small',accessHints[agentAccess[id]]);hint.id='access-hint-'+id;
    const select=node('select');select.id=name.htmlFor;select.dataset.accessAgent=id;
    select.setAttribute('aria-describedby',hint.id);
    for(const [key,text] of Object.entries(accessLabels))select.add(new Option(text,key));
    select.value=agentAccess[id];
    select.onchange=()=>{hint.textContent=accessHints[select.value];row.dataset.level=select.value;syncDialogState()};
    row.dataset.level=agentAccess[id];
    row.append(icon,name,select,hint);
    return row;
  });
  el('access-list').replaceChildren(...rows);
  for(const presetBtn of el('access-dialog').querySelectorAll('[data-access-preset]')){
    presetBtn.onclick=()=>{
      for(const id of Object.keys(names)){
        const sel=el('access-'+id);
        if(sel&&sel.value!==presetBtn.dataset.accessPreset){
          sel.value=presetBtn.dataset.accessPreset;
          sel.dispatchEvent(new Event('change'));
        }
      }
      syncDialogState();
    };
  }
  const reset=el('reset-access');
  if(reset){
    reset.onclick=()=>{
      for(const id of Object.keys(names)){
        const sel=el('access-'+id);
        if(sel&&sel.value!==editingAccess[id]){
          sel.value=editingAccess[id];
          sel.dispatchEvent(new Event('change'));
        }
      }
      syncDialogState();
    };
  }
  syncDialogState();
  el('access-dialog').showModal();
}
el('access-button').onclick=el('access-fallback').onclick=openAccess;
el('close-access').onclick=el('cancel-access').onclick=()=>el('access-dialog').close();
el('access-dialog').addEventListener('cancel',event=>{if(accessSaving)event.preventDefault()});
el('save-access').onclick=async()=>{
  if(accessSaving)return;
  const controls=el('access-dialog').querySelectorAll('select,button');
  const access=Object.fromEntries(Object.keys(names).map(id=>[id,el('access-'+id).value]));
  if(JSON.stringify(access)===JSON.stringify(editingAccess)){el('access-dialog').close();return}
  accessSaving=true;
  el('access-error').hidden=true;
  for(const control of controls)control.disabled=true;
  try{
    if(settingsBusy&&!await settingsQueue)throw Error('请先核对前一项尚未保存的设置。');
    const response=await api('access',{access,expectedAccess:editingAccess});
    if(!response.access)throw Error('未收到权限保存结果，请重新打开核对。');
    applyAccess(response.access);
    el('access-dialog').close();
    notice('助手权限已保存。');
  }catch(error){
    el('access-error').textContent=error.message;
    el('access-error').hidden=false;
  }finally{
    for(const control of controls)control.disabled=false;
    accessSaving=false;
    refresh();
  }
};
let modelCatalog = {};
let savedModels = {};
let savedEfforts = {};
let modelMatrixKey = '';
const effortShort = { low: '低', medium: '中', high: '高', xhigh: '超高', max: '极限', ultra: '极致', minimal: '极简', none: '无' };
let active = null;
let signature;
let updating = false;
let refreshRequested = false;
let refreshTimer;
let usageTimer;
let usageUpdating = false;
let recentTasks = [];
const taskDetails = new Map();
let settingsBusy = false;
let settingsRevision = 0;
let settingsQueue = Promise.resolve(true);
let previousRoute;
let lastScan,lastCapacity;let routeDigest;
let flightFrame = 0;
let receiveTimer = 0;
let activeStatus;
let submitting;
const drafts = new Map();
const workspaces = new Map();
let pickerTask;
let hudSelectedAgent = null;
let hudReportKey;
let latestObservedTask = null;
let draftFiles = [];
const readingDrops = new Set();
const maxPromptLength = 48000;
const maxAttachmentSize = 64 * 1024 * 1024;
const agentOrder = Object.keys(names);
const routeLabels = { queued: '排队等待', handoff: '已发出 · 等回信', peer: '回信已收到', peerError: '转交失败', notSent: '已取消' };
function routeLabel(event){
  if(!event.target&&event.specialist){
    if(event.kind==='peer')return '模块已交付';
    if(event.kind==='peerError')return '模块未交付';
  }
  return event.kind==='handoff'&&event.reason==='任务接力'?'已交接执行':routeLabels[event.kind];
}
function routeMembers(event){
  const from=names[event.author]||'协作台';
  return names[event.target]?from+' → '+names[event.target]:from;
}
const tokenFormat = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 });
const usdFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

const ROOM_THEME_KEY = 'agent-desk:room-theme-v2';
const USAGE_THEME_KEY = 'agent-desk:usage-theme';
const VALID_THEMES = new Set(['lake', 'classic', 'flowers', 'garden', 'daylight', 'ribbon', 'starlight']);

function syncDeskTheme(theme, pushToDashboard = false) {
  const next = VALID_THEMES.has(theme) ? theme : 'lake';
  const isDark = next === 'starlight';
  document.documentElement.setAttribute('data-desk-theme', next);
  document.documentElement.setAttribute('data-desk-scheme', isDark ? 'dark' : 'light');
  const picker = el('desk-theme');
  if (picker && picker.value !== next) picker.value = next;
  if (pushToDashboard) {
    try { window.localStorage.setItem(ROOM_THEME_KEY, next); } catch (error) {console.warn('本地偏好暂不可用',error.name)}
    const usageTarget = isDark ? 'dark' : 'light';
    try { window.localStorage.setItem(USAGE_THEME_KEY, usageTarget); } catch (error) {console.warn('本地偏好暂不可用',error.name)}
    const usageSelect = document.querySelector('#usage-workspace [data-theme-filter]');
    if (usageSelect && usageSelect.value !== usageTarget) {
      usageSelect.value = usageTarget;
      usageSelect.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const ws = el('usage-workspace');
      if (ws && ws.getAttribute('data-usage-theme') !== usageTarget) ws.setAttribute('data-usage-theme', usageTarget);
    }
  }
}

function initThemeSync() {
  let initial = 'lake';
  try {
    const saved = window.localStorage.getItem(ROOM_THEME_KEY);
    if (VALID_THEMES.has(saved)) initial = saved;
  } catch (error) {console.warn('本地偏好暂不可用',error.name)}
  syncDeskTheme(initial, false);
  const picker = el('desk-theme');
  if (picker) {
    picker.addEventListener('change', () => syncDeskTheme(picker.value, true));
  }
}

let historyVersion='';
const pendingDispatch=new Map();
const pendingKey='desk.dispatch.v1';
let hydratedDispatch=false,warnedDispatch=false;
function rememberDispatch(load){
  try{
    if(load){
      if(hydratedDispatch)return;
      hydratedDispatch=true;
      const stored=JSON.parse(sessionStorage.getItem(pendingKey)||'[]');
      if(!Array.isArray(stored))throw Error('请求记录格式损坏');
      for(const pair of stored.slice(-32)){
        if(!Array.isArray(pair)||typeof pair[0]!=='string'||pair[0].length>220||typeof pair[1]!=='string'||!/^[a-f0-9-]{36}$/i.test(pair[1]))throw Error('无效的请求记录');
        pendingDispatch.set(...pair);
      }
    }else if(pendingDispatch.size)sessionStorage.setItem(pendingKey,JSON.stringify([...pendingDispatch]));
    else sessionStorage.removeItem(pendingKey);
  }catch(error){
    console.warn('请求核对记录不可用',error.name);
    if(!warnedDispatch){warnedDispatch=true;notice('临时存储不可用。若中途刷新，请先检查任务中心再发送。')}
  }
}
async function api(route, data, signal, wait=false) {
  const options = {signal:AbortSignal.timeout(route==='detect'?85000:route.startsWith('self-')?42000:30000),headers: { 'X-Agent-Desk': 'local' } };
  if(signal)options.signal=AbortSignal.any([signal,options.signal]);
  if(wait&&route==='state'&&historyVersion)options.headers['X-Desk-Wait']='1';
  if(route==='state'&&historyVersion)Object.assign(options.headers,{'X-History-Version':historyVersion,'X-Desk-Delta':'1'});
  if (data !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const dispatch=data!==undefined&&['tasks','follow-up','resume','self-development','flow-run','flow-next','module-fix','model-check'].includes(route);
  let requestKey;
  if(dispatch){
    const bodyHash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(options.body));
    requestKey=route+'-'+Array.from(new Uint8Array(bodyHash)).join('.');
    rememberDispatch(true);
    options.headers['X-Desk-Request']=pendingDispatch.get(requestKey)??crypto.randomUUID();
    pendingDispatch.set(requestKey,options.headers['X-Desk-Request']);
    if(pendingDispatch.size>32)pendingDispatch.delete(pendingDispatch.keys().next().value);
    rememberDispatch(false);
  }
  let response,result;
  try{
    response=await fetch('api/'+route,options);
    result=await response.json();
  }catch(error){
    if(dispatch)throw Error('未收到派发回执。请先检查任务中心。当前窗口提交相同内容将核对原请求。'+error.message,{cause:error});
    throw error;
  }
  if(requestKey&&pendingDispatch.get(requestKey)===options.headers['X-Desk-Request']&&response.status<500){
    pendingDispatch.delete(requestKey);rememberDispatch(false);
  }
  if (!response.ok) throw new Error(result.error ?? '请求失败。');
  return result;
}

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

let noticeTimer = 0;
function notice(message = '') {
  clearTimeout(noticeTimer);
  const box = el('notice');
  box.textContent = message;
  if (!message) {
    delete box.dataset.tone;
    return;
  }
  const positive = /^(?:助手权限已保存|已复制|已保存|已追加提示词|对话已恢复|已移到回收站|检测结束|本次使用官方默认档位|已准备转交)/.test(message);
  const pending = /^正在/.test(message);
  box.dataset.tone = positive ? 'success' : pending ? 'info' : 'warn';
  if (positive) {
    noticeTimer = setTimeout(() => {
      if (box.textContent === message) {
        box.textContent = '';
        delete box.dataset.tone;
      }
    }, 4800);
  }
}
let selfPending=false,selfReady=false;
let selfReuseFrom=null;
function selfError(message=''){
  el('self-error').textContent=message;
  el('self-error').hidden=!message;
}
let selfPlan=null,selfScan=null,selfRetryFrom;
const chosenSelfAgents=()=>Array.from(el('self-members').querySelectorAll('input:checked'),n=>n.value);
function selfInput(){
  const prompt=el('self-request').value.trim(),agents=chosenSelfAgents();
  return {prompt,...(selfReuseFrom?{reuseFrom:selfReuseFrom}:agents.length?{agents}:{}),...(selfRetryFrom?{retryFrom:selfRetryFrom}:{})};
}
function selfFormState(){
  const canStart=!!selfReuseFrom||selfPlan?.decision==='ready';
  el('self-consent').disabled=!canStart||selfPending;
  el('self-authorize').hidden=!canStart;
  el('self-confirm').hidden=!canStart;
  el('self-confirm').disabled=!canStart||selfPending||!el('self-consent').checked||!el('self-request').value.trim();
  el('self-preview').hidden=canStart;
  el('self-preview').disabled=!!selfScan||selfPending||!el('self-request').value.trim();
  el('self-members').disabled=selfPending;
  el('self-request').readOnly=!!selfReuseFrom||selfPending;
}
function clearSelfReview(){
  selfScan?.abort();selfScan=null;
  selfPlan=null;selfRetryFrom=undefined;
  el('self-consent').checked=false;
  el('self-prior').hidden=true;
  el('self-try-again').hidden=true;
  el('self-scope').textContent='先在本机查已有实现，不调用助手。小改动默认只选一位，征求建议只做诊断。';
  delete el('self-scope').dataset.decision;
  el('self-preview').textContent='本机预检';
  el('self-consent-text').textContent='我同意运行生成的代码。确认实际效果并通过回归后，自动备份、更新和重启。启动失败会回退程序。';
  selfError();
}
function displaySelfReview(plan){
  selfPlan=plan;
  const ready=plan.decision==='ready',billable=plan.billable||plan.agents||[];
  const namesUsed=billable.map(a=>names[a]||a).join('、');
  const lines=[ready?'预计 '+plan.calls+' 次调用'+(namesUsed?' · '+namesUsed:''):'本机检查 · 0 次调用',plan.summary];
  if(ready){
    const files=plan.files||[];
    if(files.length)lines.push('修改范围 · '+files.slice(0,5).join('、')+(files.length>5?' 等 '+files.length+' 个文件':''));
    const hints=[...(plan.refs||[]),...(plan.specs||[])];
    if(hints.length)lines.push('本机定位 · '+hints.slice(0,5).join('、'));
    if(!plan.autoInstall)el('self-consent-text').textContent='我同意使用所列助手额度生成独立副本。需要人工验收，不会自动安装。';
    el('self-confirm').textContent=plan.autoInstall?'开始开发':'生成独立副本';
  }
  const prior=el('self-prior');
  prior.hidden=!plan.previousId;
  prior.onclick=()=>{if(plan.previousId){el('self-dialog').close();showShelf('current');select(plan.previousId)}};
  el('self-try-again').hidden=!(plan.retryAllowed&&plan.previousId);
  el('self-consent').checked=false;
  const scope=el('self-scope');scope.textContent=lines.join('\n');scope.dataset.decision=plan.decision;
  el('self-preview').textContent='重新检查';
  selfFormState();
}
async function previewSelf(retryFrom){
  if(selfPending||selfScan||selfReuseFrom||!el('self-request').value.trim())return;
  clearSelfReview();selfRetryFrom=retryFrom;
  const scan=selfScan=new AbortController();
  selfFormState();el('self-scope').textContent='正在核对源码和运行效果… 当前 0 次调用';
  try{
    if(settingsBusy&&!await settingsQueue)throw Error('设置未保存，请重试。');
    const review=await api('self-preview',selfInput(),scan.signal);
    if(selfScan===scan&&el('self-dialog').open)displaySelfReview(review);
  }catch(e){
    if(!scan.signal.aborted){el('self-scope').textContent='检查未完成，没有派发。';selfError(e.message)}
  }finally{if(selfScan===scan){selfScan=null;selfFormState()}}
}
el('self-preview').onclick=()=>previewSelf();
el('self-try-again').onclick=()=>previewSelf(selfPlan?.previousId);
el('self-dialog').onclose=()=>{if(!el('self-dialog').open){selfScan?.abort();selfScan=null}};
function openSelfDialog(source=null){
  if(selfPending||submitting||el('self-start').disabled)return;
  const dialog=el('self-dialog');
  const missing=source?.agents.filter(id=>!source.selfReusable.includes(id));
  selfReuseFrom=source?.id??null;
  clearSelfReview();
  el('self-members').hidden=!!source;
  for(const input of el('self-members').querySelectorAll('input'))input.checked=false;
  el('self-request').readOnly=!!source;
  el('self-request').value=source?source.prompt:el('prompt').value.slice(0,6000);
  el('self-title').textContent=source?'复用暂存的模块':'自我开发';
  if(source)el('self-scope').textContent=
    (missing.length?'仅调用 '+missing.map(id=>names[id]).join('、')+'，计入对应额度。':'仅重新验收，不调用助手。')+
    '复用 '+source.selfReusable.map(id=>names[id]).join('、')+' 的结果。源码、需求或模型不一致时停止。';
  el('self-confirm').textContent=!source?'开始自我开发':missing.length?'确认补做':'确认重新验收';
  el('self-consent').checked=false;
  selfError();selfFormState();dialog.showModal();
  if(draftFiles.length)selfError('自我开发只使用文字需求。请先移除或另存附件，避免重启时丢失。');
  else if(!source&&el('prompt').value.length>6000)selfError('当前草稿超过 6000 字，仅载入前 6000 字。请确认范围。');
}
el('self-start').onclick=()=>openSelfDialog();
el('self-close').onclick=el('self-cancel').onclick=()=>{if(!selfPending)el('self-dialog').close()};
el('self-dialog').oncancel=e=>{if(selfPending)e.preventDefault()};
el('self-form').oninput=e=>{
  if(e.target.id==='self-request'||el('self-members').contains(e.target))clearSelfReview();
  selfFormState();
};
el('self-form').onsubmit=async e=>{
  e.preventDefault();
  if(!selfReuseFrom&&selfPlan?.decision!=='ready'||selfPending||!el('self-consent').checked)return;
  const prompt=el('self-request').value.trim();
  if(!prompt)return;
  if(draftFiles.length||chatState.inputs.size)return selfError('请先处理未发送的附件。');
  if([...drafts.values()].some(d=>d?.files?.length))return selfError('其他对话仍有未发送的附件，请先保存或移除。');
  selfPending=true;selfFormState();selfError();
  try{
    if(settingsBusy&&!await settingsQueue)throw Error('设置未保存，请重试。');
    const job=await api('self-development',{...selfInput(),confirm:true,...(selfPlan?.planId?{planId:selfPlan.planId}:{})});
    if(job.decision){selfReuseFrom=null;displaySelfReview(job);return}
    chatState.change++;cacheChatTask(job);
    el('self-dialog').close();
    if(!active&&el('prompt').value.trim()===prompt){el('prompt').value='';persistChatText(null,'')}
    showShelf('current');select(job.id);
  }catch(error){selfError(error.message)}
  finally{selfPending=false;selfFormState()}
};
async function selfStatus(state){
  const selfState=state.selfUpdate||{};
  el('self-start').disabled=!!selfState.busy;
  el('self-retry').disabled=!!selfState.busy;
  const button=el('self-result'),receipt=selfState.last;
  button.hidden=!selfState.installing&&!selfState.probe&&(!receipt||!!active&&active!==receipt.id);
  if(!button.hidden){
    button.textContent=selfState.probe?'正在验证重启后的窗口…':selfState.installing?'正在备份，将自动重启…':'自我开发 · '+receipt.message;
    button.dataset.error=String(!!receipt&&!receipt.ok);
    button.onclick=()=>{if(receipt&&recentTasks.some(t=>t.id===receipt.id))select(receipt.id)};
  }
  if(selfState.probe&&!selfReady&&window.chrome?.webview&&document.querySelectorAll('#connections [data-agent]').length===3&&
    window.DOMPurify&&window.marked&&window.hljs&&el('prompt')&&el('send')&&el('self-confirm')){
    await api('self-ready',{});selfReady=true;
  }
}

// Request details are untrusted text, scoped to one live local tool call.
function renderApproval(items=[],tasks=[]){
  const old=el('desk-approval');
  const pending=items.filter(p=>p.expiresAt>Date.now());
  const p=pending[0];
  if(!p){old?.remove();return}
  if(old?.dataset.id===p.id)return;
  old?.remove();
  const card=node('section');card.id='desk-approval';card.dataset.id=p.id;
  card.dataset.task=p.taskId;card.dataset.agent=p.agent;
  card.setAttribute('role','region');card.setAttribute('aria-label','待确认的本机操作');
  const title=node('strong',(names[p.agent]||p.agent)+' 请求单次授权'+(pending.length>1?' · 共 '+pending.length+' 条':''));
  title.setAttribute('role','alert');
  const current=tasks.find(t=>t.id===p.taskId);
  const context=node('p',[(current?.title||current?.prompt||'').slice(0,68),p.workspace].filter(Boolean).join('\n'));
  const command=node('pre',p.action);command.tabIndex=0;
  const detail=node('p','请核对操作及路径。'+new Date(p.expiresAt).toLocaleTimeString('zh-CN',{hour12:false})+' 前未确认将拒绝。');
  const actions=node('div'),deny=node('button','拒绝'),allow=node('button','仅允许这一次');
  async function decide(value){
    if(deny.disabled||!card.isConnected)return;
    deny.disabled=allow.disabled=true;
    try{
      await api('permission',{id:p.id,taskId:p.taskId,allow:value});
      card.remove();
    }catch(error){
      detail.textContent=error.message;deny.disabled=allow.disabled=false;
    }finally{void refresh()}
  }
  deny.type=allow.type='button';
  deny.addEventListener('click',()=>decide(false));
  allow.addEventListener('click',()=>decide(true));
  actions.append(deny,allow);card.append(title,context,command,detail,actions);
  document.body.append(card);deskMotion.appear(card,4,180);
}

function updatePromptCounter() {
  const input = el('prompt');
  const counter = el('prompt-count');
  if (!input) return;
  const len = input.value.length;
  if (counter) {
    counter.textContent = `${len.toLocaleString('zh-CN')} / ${maxPromptLength.toLocaleString('zh-CN')} 字`;
    counter.classList.toggle('near-limit', len >= maxPromptLength * 0.85);
  }
}

function syncComposerState() {
  const sendingHere = submitting?.id === active;
  const pending=readingDrops.has(active)||chatState.inputs.has(active);
  el('prompt').readOnly = sendingHere;
  for(const id of ['add-attachment','add-folder','set-workspace','unset-workspace','import-prompt','more-attachments']){
    el(id).disabled=sendingHere;
  }
  el('composer').setAttribute('aria-busy',String(sendingHere||pending));
  const issue=validateDraft();
  el('policy-note').textContent=issue;
  el('apply-defaults').hidden=active!==null||!issue.includes('旧档位');
  el('send').disabled=Boolean(issue||submitting||pending||(!active&&!selected.length));
  el('send').title=sendingHere?'正在发送…':issue||'Enter 发送，Shift + Enter 换行';
}

function syncWorkspace(task) {
  const path = task?.workspace || workspaces.get(active);
  const label = el('workspace-label');
  label.hidden = !path;
  label.textContent = path || '';
  label.title = path || '';
  el('workspace-chip').hidden=!path;
  el('unset-workspace').hidden=Boolean(task?.workspace);
  el('set-workspace').hidden = Boolean(task?.workspace);
  el('set-workspace').querySelector('span').textContent=path?'更换项目文件夹':'选项目文件夹';
  validateSource();
}

function roster() {
  const team=modeValue()==='team';
  const smart=modeValue()==='smart';
  el('policy').hidden=Boolean(active);
  el('welcome').hidden=Boolean(active);
  el('strategy-wrap').hidden=!smart;
  el('team-option').hidden=!team;
  if(!team)el('team-mode').checked=false;
  syncParallel();
  validateSource();
  const choices = Object.entries(names).map(([id, label]) => {
    const order = selected.indexOf(id);
    const button = node('button',label);
    if(team&&order>=0)button.append(node('small',order===0?'主助手':'专员'));
    button.title=providers[id]?(order>=0?'已选择 ':'选择 ')+label+' · '+(savedModels[id]||'官方默认'):label+' 未安装';
    const level=agentAccess[id]||'workspace';
    if(level==='off')button.title=label+' 已停用，可在助手权限中开启';
    else if(providers[id])button.title+=' · '+accessLabels[level];
    if(level!=='workspace')button.append(node('small',accessLabels[level],'access-badge'));
    button.type = 'button';
    button.dataset.agent = id;
    const logo = node('img');
    logo.src = 'icons/' + id + '.png';
    logo.alt = '';
    button.prepend(logo);
    button.disabled = !availableAgent(id);
    button.setAttribute('aria-pressed', String(order >= 0));
    return button;
  });
  el('roster').replaceChildren(...choices);
  syncComposerState();
  updateSelection();
}
function updateSelection(){
  const team=modeValue()==='team',smart=modeValue()==='smart';
  const suffix=el('goal').value==='project'?' · '+(team?(el('parallel').checked&&el('local-check').checked?'本机初检':'独立验收及必要返修'):'验证并交付'):'';
  el('network').parentElement.hidden=!!active||reviewDraft()||!selected.includes('workbuddy');
  el('selection').textContent=active?'沿用当前对话的助手和模型':!selected.length?'请选择助手':smart?'候选 · '+selected.map(id=>names[id]).join('、')+(el('auto').checked?'，按需组队':'，自动协作已关，仅选一人')+suffix:team?names[selected[0]]+' 统筹 · '+(el('parallel').checked?'并行开发':el('team-mode').checked?'主助手按需派活':'系统分工')+suffix:names[selected[0]]+' · '+(savedModels[selected[0]]||'官方默认')+(el('goal').value==='answer'?' · 只读':suffix);
  if(!active&&!reviewDraft()&&el('goal').value==='project'&&!workspaces.has(null))el('selection').textContent+=' · 自动新建项目目录';
  if(!active&&reviewDraft())el('selection').textContent='只读评估 · 各自核对源码，本机汇总';
  else if(!active&&selected.length===1&&agentAccess[selected[0]]==='read')el('selection').textContent=names[selected[0]]+' · 只读权限';

}

function select(id) {
  resetChatSurface(id);
  if (active !== id) {
    draftDefault.clear();el('job-line').hidden=true;
    commitChatDraft();
    const next = drafts.get(id);
    el('prompt').value = next?.text ?? readChatText(id);
    draftFiles = next?.files ?? [];
    activeStatus = undefined;
  }
  active = id;
  fillHistory(recentTasks);
  el('experiment-banner').hidden=true;
  deskHub.reset();
  el('room-workspace').classList.toggle('reading', Boolean(id));
  const prefs=document.querySelector('.prefs');
  (id?el('inspector-prefs'):document.querySelector('#composer .compose-modes')).append(prefs);
  el('delivery').hidden = true;
  el('team-option').hidden = Boolean(id);
  roster();
  renderDraftFiles();
  updatePromptCounter();
  syncComposerState();
  syncWorkspace(taskDetails.get(id));
  signature = undefined;
  previousRoute = undefined;
  routeDigest = undefined;
  notice(drafts.get(id)?.error);
  el('composer').hidden = Boolean(id);
  el('taskActions').hidden = true;
  el('execution').replaceChildren(); el('transcript').replaceChildren();
  if (!id) {
    el('task-progress').hidden = true;
    activeStatus = undefined;
    el('heading').textContent='想一起做点什么？';
    el('subtitle').textContent='选择助手，写下目标，或从一个工作流开始。';
    el('budget').hidden = true;
    el('send').firstChild.nodeValue = '发送任务 ';
    el('send').setAttribute('aria-label','发送任务');
    el('roster').hidden = false;
    el('prompt').placeholder = '输入任务，拖入文件或粘贴截图…';
    updateChatText();
    visualizeRoute(null);
    el('prompt').focus();
  } else if (taskDetails.has(id)) {
    showTask(taskDetails.get(id));
  } else {
    visualizeRoute(null);
  }
  refresh();
}

function showTask(task) {
  if(task.id!==active)return;
  // 主动回执和轮询共用版本判断，避免较早发出的请求撤掉刚显示的定稿。
  task=cacheChatTask(task);
  const next = JSON.stringify([task.id,task.revision??0,task.title,task.status,task.archived,task.inputSummary,task.artifacts,task.modules,el('desk-approval')?.dataset.id]);
  if(next===signature){
    if(task.status==='running'){renderLiveDetail(task);tickModules(task.id)}
    if(task.status==='running'&&el('team-insights').open)renderTeamInsights(task);
    visualizeRoute(task);return;
  }
  const stick=bottomGap()<80&&!selectedPreview();
  const currentView=chatState.scrollId===task.id;
  const ending=currentView&&!el('live-reply-text').hidden&&!['running','queued'].includes(task.status);
  const trackingModules=currentView&&task.modules?.length&&!el('module-activity').hidden;
  const handingIn=trackingModules&&task.modules.some((m,index)=>['ready','done','saved','reviewed'].includes(m.status)&&
    el('modules').children[index]?.dataset.state!==m.status);
  const readingTop=ending||trackingModules?el('thread-scroll').scrollTop:null;
  const previewAnchor=ending?capturePreview(task):null;
  let finalizedReply=null;
  signature=next;
  const running=['queued','running'].includes(task.status);
  activeStatus=task.status;
  el('composer').hidden = !!task.modelCheck||!!task.selfDev||!!(task.selfBranch&&task.status!=='paused')||task.id.startsWith('mcp:')||!!task.archived||!!task.flow?.nextId||!!task.flow?.acceptedAt;
  deskHub.renderTask(task);
  el('experiment-banner').hidden=!task.selfBranch||!!task.archived;
  el('experiment-hint').textContent=task.experiment?'独立实验 · 只影响实验目录，不会安装。':'此分支来自旧源码。实验将另建副本，使用所选助手的额度，不自动安装。';
  el('fork-latest').disabled=running;
  el('fork-latest').onclick=()=>{
    if(el('self-start').disabled){notice('正在自我开发，请稍后再试。');return}
    openSelfDialog();
    if(el('self-dialog').open){
      const goal=[task.prompt,...(task.messages??[]).filter(m=>m.kind==='user'&&m.text!==task.prompt).map(m=>m.text),el('prompt').value.trim()].filter(Boolean).join('\n');
      el('self-request').value=goal.slice(0,6000);
      if(goal.length>6000)selfError('需求超过 6000 字，已截取前段，请核对后再授权。');
      selfFormState();
    }
  };
  el('archive-banner').hidden=!task.archived;
  el('roster').hidden = true;
  el('send').firstChild.nodeValue = running || task.status === 'waiting' || task.status === 'paused' ? '发送补充 ' : '继续追问 ';
  el('send').setAttribute('aria-label',el('send').firstChild.nodeValue.trim());
  el('prompt').placeholder = running ? '补充文字、图片或文件，当前操作结束后处理…' : '继续追问，或添加材料…';
  if(task.deskReview)el('prompt').placeholder=running?'本轮完成后可单人追问…':'只读追问，默认询问 '+names[task.agents[0]]+'，也可 @ 一位成员…';
  el('selection').textContent=task.agents.map(id=>names[id]).join(' · ')+'  /  '+({answer:'只读',project:'项目交付',execute:'执行任务'}[task.goal]||'当前对话');
  syncComposerState();
  syncWorkspace(task);
  el('delivery').hidden = !(task.autonomous && task.status === 'done' && task.workspace);
  el('delivery').querySelector('strong').textContent=task.selfDev?'自我开发 · 隔离副本':task.reviewPassed?'已通过独立验收':task.localCheck?'已通过本机初检 · 业务功能待验证':'项目交付目录';
  el('delivery-path').textContent = task.workspace || '';
  el('open-delivery').hidden=!window.chrome?.webview||!/^[a-f0-9-]{36}$/i.test(task.id);
  el('heading').textContent = '协作记录';
  const teamLabel = task.selfDev?'自我开发 · '+task.agents.map(id=>names[id]).join('、'):task.deskReview?'只读评估 · '+task.agents.map(id=>names[id]).join('、'):task.mode === 'team' ? `主助手 ${names[task.agents[0]]} · 专员 ${task.agents.slice(1).map((id) => names[id]).join('、')}` : task.agents.map((id) => names[id]).join(' → ');
  el('subtitle').textContent = `${teamLabel} · ${labels[task.status]}`
    + (running&&runningAgents(task).length>1?' · '+runningAgents(task).length+' 位同时执行':'');
  el('budget').hidden = false;
  const limit = task.limit??'不限';
  el('budget').textContent = `自动协作 ${task.used} / ${limit}${task.stageCount ? ` · 交接 ${task.stageCount}` : ''}`;
  if(task.selfDev)el('budget').textContent='客户端调用 '+(task.runs?.length??0)+' 次 · 协作名额 '+task.used+' / '+limit;
  el('stop').hidden = !running;
  el('pause').hidden = !!task.modelCheck||!!task.selfDev||!running || task.id.startsWith('mcp:');
  el('pause').disabled = Boolean(task.pausing);
  const resumable = !task.modelCheck&&!task.selfDev&&!task.archived&&['paused', 'blocked', 'review', 'failed', 'stopped'].includes(task.status) && !task.id.startsWith('mcp:');
  el('resume').hidden = !resumable;
  const progress = el('task-progress');
  const waiting = task.status === 'waiting'&&!task.archived;
  const recoverable=!!(task.selfDev&&!task.archived&&!task.selfRetryId&&task.selfReusable?.length&&['blocked','failed','stopped'].includes(task.status));
  const retry=el('self-retry');
  retry.hidden=!recoverable;
  retry.onclick=recoverable?()=>openSelfDialog(task):null;
  if(recoverable){
    const count=task.agents.filter(a=>!task.selfReusable.includes(a)).length;
    retry.textContent=count?'补做 '+count+' 个模块':'重新验收 · 0 次调用';
  }
  progress.hidden = !running && !waiting && !resumable && !recoverable;
  progress.dataset.status = task.status;
  progress.toggleAttribute('data-pausing',!!task.pausing);
  const members=runningAgents(task);
  progress.dataset.agent=members.length===1?members[0]:'';
  const liveNames=members.map(id=>names[id]).join('、');
  el('task-progress-title').textContent=!running?labels[task.status]:!members.length?(task.phase||'准备执行'):
    task.deskReview?(task.reviewQuestion?'评估追问 · ':'只读评估 · ')+liveNames:
    members.length>1?liveNames+(task.runs.filter(r=>r.status==='running').every(r=>r.role==='专员')?' 正在处理子任务':' 正在并行处理'):
    task.phase?task.phase+' · '+liveNames:liveNames+' 正在处理';
  el('task-progress-detail').textContent = task.pausing ? '当前操作结束后会暂停。' : waiting || resumable ? task.waitingFor?.question || (task.status === 'paused' ? '可以从当前记录接着执行。' : waiting ? '请查看助手提出的具体问题。' : '还有工作未交付，可以从当前记录继续执行。')
    : task.status === 'queued' ? '任务已排队，即将开始。' : '助手正在处理这项任务，进展会更新在这里。';
  if(recoverable)el('task-progress-detail').textContent='已保留 '+task.selfReusable.length+' 位的成果，确认后新建任务并重新验收。';
  if(task.selfBranch&&resumable)el('task-progress-detail').textContent='确认独立实验后才会派发。要更新正式版，请选择从最新版本新建。';
  el('focus-follow-up').hidden = !!task.modelCheck||!!task.selfDev||!!task.deskReview || (!waiting && !running) || task.id.startsWith('mcp:');
  el('focus-follow-up').textContent = running ? '现在补充' : '去补充';
  el('retry-in-place').hidden = !resumable;
  el('retry-in-place').textContent=task.extraNeeded?'追加 '+task.extraNeeded+' 次并继续':task.savedModules?.length?'只重试缺项':task.mergedRevision?'重新验证':'继续执行';
  if(task.selfBranch&&resumable)el('retry-in-place').textContent='独立实验…';
  el('subtitle').textContent+=' · '+stamp(task.createdAt)+(task.finishedAt?' → '+stamp(task.finishedAt).slice(-8):'')+(task.elapsed?' · '+elapsed(task.elapsed):'');
  const manual=el('manual');
  manual.hidden=!resumable&&!waiting;
  if(!manual.hidden)manual.replaceChildren(new Option('转交到新任务…',''),...agentOrder.filter(a=>availableAgent(a)&&a!==task.agents[0]).map(a=>new Option(names[a],a)));
  execution(task);
  deskBlueprint.update(task);
  const expanded = new Set([...el('transcript').querySelectorAll('details[open]')].map(({ dataset }) => dataset.index));
  const entries = [{ kind: 'user', at:task.createdAt, text: task.prompt, attachments: task.attachments, origin:-1 },
    ...task.messages.map((m,origin)=>({...m,origin})).filter(({kind})=>kind!=='queued')];
  const transcript=el('transcript');
  const group=el('module-activity');
  const articles=Array.from(transcript.children).filter(child=>child!==group);
  // A receipt can wrap the cost line. Keep the rows pinned on the next
  // status refresh too. Resume following on a new message at the bottom.
  const anchor=ending||handingIn||!stick||articles.length===entries.length?readingTop:null;
  for(const [index,message] of entries.entries()){
    const key=JSON.stringify(message);
    if(articles[index]?.chatKey===key)continue;
    const title = message.systemReport?'协作台 · '+message.systemReport:message.kind === 'user' ? '你'
      : message.kind === 'handoff' ? routeMembers(message)+' · '+(message.reason||'转交')
        : ['notice', 'notSent'].includes(message.kind) ? '协作提示'
          : message.kind === 'needsInfo' ? `${names[message.author]} · 请求补充`
            : message.kind === 'blocked' ? `${names[message.author]} · 说明阻塞` : names[message.author];
    const handoff = message.kind === 'handoff';
    const article = node(handoff ? 'details' : 'article', '', `message ${message.kind}`);
    article.chatKey=key;
    if (message.author) article.dataset.author = message.author;
    if (message.target) article.dataset.target = message.target;
    if (handoff) {
      article.dataset.index = index;
      article.open = expanded.has(String(index));
    }
    const author = node(handoff ? 'summary' : 'strong', title);
    if (['answer', 'peer'].includes(message.kind)&&!message.systemReport) {
      const badge = node('span', message.model || '型号未记录', 'message-model');
      badge.title = message.model || '这条回复没有可核实的模型记录';
      const icon=node('img');icon.alt='';icon.src='icons/'+message.author+'.png';icon.className='author-icon';
      if(names[message.author])author.prepend(icon);
      author.append(badge);
    }
    article.id='msg-'+index;article.append(author);
    if(message.at)article.append(node('time',stamp(message.at)));
    const divider=task.parallel&&message.origin===-1?message.text.indexOf('\n\n模块分工\n'):-1;
    if(task.flow&&message.origin===-1){
      article.append(node('p',task.flow.intent));
      if(task.flow.decisions?.length)article.append(node('p','本次决定 · '+task.flow.decisions.at(-1),'task-acceptance'));
      const info=node('details','','assignment-details');
      info.append(node('summary','查看本次阶段内容'),node('p',message.text));article.append(info);
    }else if(divider>0){
      article.append(node('p',message.text.slice(0,divider)));
      const plan=node('details','','assignment-details');
      plan.append(node('summary','查看本次模块分工与接口约定'),node('p',message.text.slice(divider+7)));
      article.append(plan);
    }else article.append(['answer','peer'].includes(message.kind)?markdown(message.text):node('p',message.kind==='user'?message.text:readable(message.text)));
    if (message.acceptance) article.append(node('p', `验收要求 · ${message.acceptance}`, 'task-acceptance'));
    const attached=handoff?message.forwardedFiles:message.attachments;
    if (attached?.length) {
      const list = node('ul', '', 'attachment-list');
      for (const file of attached) {
        const row = node('li');
        const button = node('button', file.name, 'attachment-link');
        button.type = 'button';
        button.title = `下载 ${file.name}`;
        button.addEventListener('click', () => downloadAttachment(file));
        row.append(button);
        list.append(row);
      }
      article.append(list);
    }
    if (['answer', 'peer'].includes(message.kind) && message.author && !message.systemReport && !task.id.startsWith('mcp:')) {
      const targets = agentOrder.filter((id) => id !== message.author && availableAgent(id));
      if (targets.length) {
        const bar = node('div', '', 'message-handoff-bar');
        bar.append(node('span', '一键转交', 'handoff-bar-label'));
        for (const targetId of targets) {
          const btn = node('button', `→ ${names[targetId]}`, 'handoff-quick-btn');
          btn.type = 'button';
          btn.title = `提炼 ${names[message.author]} 的结论并转交给 ${names[targetId]} 继续处理`;
          btn.addEventListener('click', () => quickHandoff(message.author, targetId, message.text));
          bar.append(btn);
        }
        article.append(bar);
      }
    }
    chatMessageActions(article,task,message,message.origin);
    if(articles[index])articles[index].replaceWith(article);
    else transcript.append(article);
    articles[index]=article;
    if(currentView&&index>0){
      if(message.kind==='answer'&&!el('live-reply-text').hidden){
        if(previewAnchor&&!message.systemReport&&message.author===previewAnchor.agent)finalizedReply=article.querySelector('.markdown');
        for(const action of article.querySelectorAll('.message-handoff-bar,.chat-message-actions,.message-model,time'))deskMotion.fade(action,175);
      }else if(['user','answer','handoff','blocked','needsInfo'].includes(message.kind))deskMotion.appear(article,4,200);
    }
  }
  while(articles.length>entries.length)articles.pop().remove();
  positionModuleGroup(task,entries,articles,group,transcript);
  displayChatTask(task,stick,anchor,ending);
  if(finalizedReply)settlePreview(previewAnchor,finalizedReply);
  visualizeRoute(task);
}

function handoffDraft(task,fromId,toId,rawText){
  const parts=['原始目标\n'+(task?.prompt||'请继续以下工作。')];
  const updates=(task?.messages||[]).filter(m=>m.kind==='user'&&m.text).map(m=>m.text);
  if(updates.length)parts.push('用户补充\n'+updates.join('\n'));
  const reply=rawText||(task?.messages||[]).findLast(m=>['answer','peer'].includes(m.kind)&&!m.systemReport&&m.author===fromId)?.text;
  if(reply)parts.push(names[fromId]+' 已有回复\n'+reply.trim());
  const issue=task?.waitingFor?.question||(task?.messages||[]).findLast(m=>['blocked','error','needsInfo'].includes(m.kind))?.text;
  if(issue&&['waiting','blocked','stopped','failed','review'].includes(task?.status))parts.push('上次受阻\n'+issue);
  parts.push('请 '+names[toId]+' 接手，按照更新后的目标完成任务。');
  // Mentions inside a quoted assignment are historical, not new dispatches.
  return parts.join('\n\n').replace(/(?<![\w.+-])@(codex|workbuddy|antigravity|反重力)(?![a-z0-9_])/gi,'＠$1');
}
async function quickHandoff(fromId,toId,rawText){
  const origin=active,previous=taskDetails.get(origin);
  if(!previous||!availableAgent(toId)){notice('无法转交，请重新打开来源会话并检查客户端与助手权限。');return;}
  const hasDraft=!!(drafts.get(null)?.text||drafts.get(null)?.files?.length||readChatText(null)||workspaces.has(null));
  if(hasDraft&&!(await confirmChatAction('handoff',previous)))return;
  if(active!==origin)return;
  const text=handoffDraft(previous,fromId,toId,rawText);
  if((drafts.get(null)?.text||readChatText(null)||'').length+text.length+2>maxPromptLength){
    notice('转交资料和草稿合计超过 48,000 字，请复制所需片段后转交。');return;
  }
  showPage('room');select(null);
  if(imageGeneration())toggleImageMode(false);
  el('participation').value='solo';el('goal').value=previous.goal==='answer'?'answer':previous.goal==='project'?'project':'execute';
  if(!hasDraft&&previous.workspace){workspaces.set(null,previous.workspace);syncWorkspace();}
  const originals=[...(previous.attachments??[]),...(previous.messages??[]).flatMap(m=>m.kind==='user'?m.attachments??[]:[])];
  const seen=new Set(draftFiles.map(({file})=>file.reference?.attachmentId));
  let bytes=draftFiles.reduce((n,{file})=>n+file.size,0);
  const added=[],omitted=[];
  for(const item of originals.reverse()){
    if(!item.id||seen.has(item.id))continue;
    seen.add(item.id);
    if(draftFiles.length+added.length>=4||bytes+item.size>maxAttachmentSize){omitted.push(item.name);continue;}
    bytes+=item.size;
    added.unshift({file:{name:item.name,size:item.size,reference:{sourceTask:origin,attachmentId:item.id}}});
  }
  draftFiles.push(...added);renderDraftFiles();
  selected=[toId];roster();addChatText(text);
  notice('已准备转交给 '+names[toId]+'。'+(added.length?'已带入 '+added.length+' 个附件。':'')+
    (omitted.length?'超出 4 件或 64 MB，未带入 '+omitted.join('、')+'。':'')+'请核对草稿、附件和项目后发送。');
}

function updateAdapterStrip() {
  const strip = el('adapter-strip');
  if (strip) {
    strip.replaceChildren(...agentOrder.map((id) => {
      const online = Boolean(providers[id]);
      const chip = node('span', names[id], `adapter-chip${online ? ' online' : ''}`);
      chip.title = `${names[id]} 官方 CLI · ${online ? statusOf(id,latestObservedTask) : '未检测到 CLI'}`;
      return chip;
    }));
  }
  const onlineEl = el('relay-online');
  if (onlineEl) {
    const count = agentOrder.filter((id) => providers[id]).length;
    onlineEl.textContent = `${count} / ${agentOrder.length}`;
  }
}

function updateRelayMetrics(task) {
  const savedEl = el('relay-saved');
  if (!savedEl) return;
  const currentHandoffs=task?.messages?.filter(message=>message.kind==='handoff').length??0;
  const label=savedEl.previousElementSibling;
  const calls=task?.runs;
  label.textContent=Array.isArray(calls)?'会话调用':task?'会话派发':'历史派发';
  const number=task?calls?.length??task.stageCount??currentHandoffs:recentTasks.reduce((sum,t)=>sum+(Number(t.stageCount)||0),0);
  savedEl.textContent=number+' 次';
  savedEl.title=Array.isArray(calls)?'本对话累计客户端调用，包含主助手和重试。客户端内部回合另计。':'按已记录的协作派发统计，包含重试。';
}

function renderHudDrawer() {
  const drawer = el('hud-drawer');
  if (!drawer || !hudSelectedAgent) return;
  const agentId = hudSelectedAgent;
  const task = latestObservedTask;
  const online = Boolean(providers[agentId]);
  const effectiveLimit = task?.limit??'不限';
  const key = JSON.stringify([agentId, online, task?.id, task?.revision, effectiveLimit,pastActivity,connections[agentId],pastActivity?recentTasks.map(t=>[t.id,t.title,t.status,t.updatedAt]):null]);
  if (key === hudReportKey) return;
  const selection=window.getSelection();if(selection&&!selection.isCollapsed&&drawer.contains(selection.anchorNode))return;
  const sameTask = drawer.dataset.task === task?.id && drawer.dataset.agent === agentId;
  hudReportKey = key;
  drawer.dataset.agent = agentId;
  drawer.dataset.task = task?.id ?? '';
  const isRunning=runningAgents(task).includes(agentId);
  const touched = Boolean(task && (task.runs?.some(r=>r.agent===agentId) || task.messages.some(m => m.author === agentId&&['answer','peer','peerError','error'].includes(m.kind))));

  el('hud-drawer-name').textContent = names[agentId] ?? agentId;
  const badge = el('hud-drawer-badge');
  if (!online) {
    badge.textContent = '未连接';
    badge.dataset.state = 'offline';
  } else if (isRunning) {
    badge.textContent = '正在处理';
    badge.dataset.state = 'running';
  } else if(connections[agentId]?.status&&connections[agentId].status!=='可用'){
    badge.textContent=connections[agentId].status;
    badge.dataset.state='offline';
  } else if (touched && ['done', 'paused', 'waiting', 'blocked', 'failed', 'stopped', 'review'].includes(task.status)) {
    badge.textContent = labels[task.status];
    badge.dataset.state = task.status;
  } else {
    badge.textContent = task?.agents?.includes(agentId)&&!touched?'未调用':connections[agentId]?.status==='可用'?'在线待命':'已安装 · 待检测';
    badge.dataset.state = 'ready';
  }

  const titleEl = el('hud-drawer-task-title');
  const stateEl = el('hud-drawer-task-state');
  const metaEl = el('hud-drawer-task-meta');
  if (task) {
    titleEl.textContent = chatTitle(task);
    titleEl.title = task.prompt || '';
    stateEl.textContent = labels[task.status] ?? task.status;
    stateEl.dataset.status = task.status;
    const chain = task.agents.map((id) => names[id] ?? id).join(' → ');
    metaEl.textContent = `${chain} · 自动协作 ${task.used}/${effectiveLimit}${task.stageCount ? ` · 交接 ${task.stageCount}` : ''}`;
  } else {
    titleEl.textContent = '暂无任务记录';
    stateEl.textContent = '待命';
    stateEl.dataset.status = 'idle';
    metaEl.textContent = '点击下方按钮展开完整协作台派发任务';
  }

  const feed = el('hud-drawer-feed');
  const previousTop = feed.scrollTop;
  const followLatest = !sameTask || feed.scrollHeight - feed.clientHeight - previousTop < 24;
  const items = [];
  if (task) {
    if (task.agents.includes(agentId) && task.prompt) {
      items.push({ kind: 'user', title: '任务指令', text: task.prompt });
    }
    let index=0;for (const msg of task.messages) {
      if (msg.kind === 'queued') continue;index++;
      if (msg.kind === 'user' && touched) {
        items.push({index, kind: 'user', title: '用户补充', text: msg.text });
        continue;
      }
      if (msg.author !== agentId && msg.target !== agentId) continue;
      const title = msg.systemReport?'协作台 · '+msg.systemReport:msg.kind === 'handoff'
        ? routeMembers(msg)+' · '+(msg.reason||'转交')
        : msg.kind === 'peer'
          ? routeMembers(msg)+' · '+routeLabel(msg)
          : ['notice', 'notSent', 'error', 'peerError'].includes(msg.kind)
            ? `${names[msg.author] ?? '系统'} · 提示`
            : names[msg.author] ?? agentId;
      items.push({ index,kind: msg.kind, title:stamp(msg.at)+' '+title, text: msg.text });
    }
  }
  if(!touched&&!isRunning)badge.textContent=statusOf(agentId,task);
  displayDrawer(feed,task,agentId,items);
  feed.scrollTop = !sameTask?0:followLatest ? feed.scrollHeight : previousTop;
}

function openHudDrawer(agentId) {
  pastActivity=false;hudSelectedAgent = agentId;
  const drawer = el('hud-drawer');
  if (drawer) drawer.hidden = false;
  document.body.classList.add('hud-drawer-open');
  for (const item of el('connections').children) {
    item.classList.toggle('selected', item.dataset.agent === agentId);
  }
  renderHudDrawer();
  window.chrome?.webview?.postMessage('hud-drawer-open');
}

function closeHudDrawer() {
  hudSelectedAgent = null;
  hudReportKey = undefined;
  const drawer = el('hud-drawer');
  if (drawer) drawer.hidden = true;
  document.body.classList.remove('hud-drawer-open');
  for (const item of el('connections').children) {
    item.classList.remove('selected');
  }
  window.chrome?.webview?.postMessage('hud-drawer-close');
}

function stopPaperPlane() {
  if (flightFrame) {
    cancelAnimationFrame(flightFrame);
    flightFrame = 0;
  }
  if (receiveTimer) {
    clearTimeout(receiveTimer);
    receiveTimer = 0;
  }
  const plane = el('plane');
  const trail = el('hud-trail');
  const mail = el('hud-mail');
  if (plane) {
    plane.hidden = true;
    plane.classList.remove('flying');
    plane.style.transform = '';
    plane.style.opacity = '';
  }
  if (trail) {
    trail.hidden = true;
    trail.style.opacity = '';
  }
  if (mail) mail.hidden = true;
  for (const item of el('connections')?.children ?? []) item.classList.remove('receiving');
}

function launchPaperPlane(fromId, toId) {
  stopPaperPlane();
  if (!fromId || !toId || fromId === toId) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const map = el('agent-map');
  const plane = el('plane');
  const trail = el('hud-trail');
  const trailPath = el('hud-trail-path');
  const fromNode = el('connections')?.querySelector(`.agent-node[data-agent="${fromId}"]`);
  const toNode = el('connections')?.querySelector(`.agent-node[data-agent="${toId}"]`);
  if (!map || !plane || !fromNode || !toNode) return;

  const mapRect = map.getBoundingClientRect();
  if (mapRect.width < 10 || mapRect.height < 10) return;
  const fromRect = (fromNode.querySelector('b') || fromNode).getBoundingClientRect();
  const toRect = (toNode.querySelector('b') || toNode).getBoundingClientRect();
  const fx = fromRect.left - mapRect.left + fromRect.width / 2;
  const fy = fromRect.top - mapRect.top + fromRect.height / 2;
  const tx = toRect.left - mapRect.left + toRect.width / 2;
  const ty = toRect.top - mapRect.top + toRect.height / 2;

  const compact = document.body.classList.contains('compact');
  let sx, sy, ex, ey, cx, cy, duration;
  if (compact) {
    const capsuleRect = (el('hud-capsule') || map).getBoundingClientRect();
    const minX = Math.max(12, capsuleRect.left - mapRect.left + 12);
    sx = fx - 14;
    sy = fy;
    ex = tx - 14;
    ey = ty;
    const span = Math.abs(ey - sy);
    cx = Math.max(minX, Math.min(sx, ex) - (span > 120 ? 24 : 18));
    cy = (sy + ey) / 2;
    duration = span > 120 ? 1040 : 880;
  } else {
    sx = fx;
    sy = fy - 12;
    ex = tx;
    ey = ty - 12;
    const span = Math.abs(ex - sx);
    const arc = Math.min(36, Math.max(22, span * 0.24));
    cx = (sx + ex) / 2;
    cy = Math.max(8, Math.min(sy, ey) - arc);
    duration = span > 140 ? 1020 : 880;
  }

  if (trail && trailPath) {
    trail.setAttribute('viewBox', `0 0 ${Math.round(mapRect.width)} ${Math.round(mapRect.height)}`);
    trailPath.setAttribute('d', `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`);
    trail.style.opacity = '0';
    trail.hidden = false;
  }

  plane.hidden = false;
  plane.classList.add('flying');
  let received = false;
  const start = performance.now();

  const step = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const u = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    const inv = 1 - u;
    const x = inv * inv * sx + 2 * inv * u * cx + u * u * ex;
    const y = inv * inv * sy + 2 * inv * u * cy + u * u * ey;
    const dx = 2 * inv * (cx - sx) + 2 * u * (ex - cx);
    const dy = 2 * inv * (cy - sy) + 2 * u * (ey - cy);
    const angle = Math.atan2(dy, dx) * (180 / Math.PI);
    const flipY = !compact && dx < 0 ? -1 : 1;

    const fadeIn = Math.min(1, p / 0.14);
    const fadeOut = p > 0.8 ? Math.max(0, (1 - p) / 0.2) : 1;
    const opacity = fadeIn * fadeOut;
    const scale = (0.64 + 0.36 * fadeIn) * (p > 0.8 ? 0.58 + 0.42 * fadeOut : 1 + Math.sin(p * Math.PI) * 0.08);

    plane.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${angle.toFixed(2)}deg) scale(${scale.toFixed(3)}, ${(scale * flipY).toFixed(3)})`;
    plane.style.opacity = opacity.toFixed(3);

    if (trail && trailPath) {
      const trailAlpha = Math.min(1, p / 0.2) * (p > 0.76 ? Math.max(0, (1 - p) / 0.24) : 1);
      trail.style.opacity = trailAlpha.toFixed(3);
      trailPath.style.strokeDashoffset = (-(p * 26)).toFixed(1);
    }

    if (p >= 0.82 && !received) {
      received = true;
      toNode.classList.remove('receiving');
      void toNode.offsetWidth;
      toNode.classList.add('receiving');
      receiveTimer = setTimeout(() => toNode.classList.remove('receiving'), 560);
    }

    if (p < 1) {
      flightFrame = requestAnimationFrame(step);
    } else {
      flightFrame = 0;
      plane.hidden = true;
      plane.classList.remove('flying');
      if (trail) trail.hidden = true;
    }
  };

  flightFrame = requestAnimationFrame(step);
}

// Call immediately after runningAgents(task) in visualizeRoute, before its digest
// can skip a same-revision public preview or approval change.
function syncConnectionRings(task){
  const blocked=task?.status==='blocked'?
    task.activeAgent||task.messages?.at(-1)?.author||(task.agents?.length===1?task.agents[0]:null):null;
  for(const item of el('connections').children){
    const id=item.dataset.agent;
    const run=task?.status==='running'?task.runs?.findLast(r=>r.agent===id&&r.status==='running'):null;
    let phase='';
    if(task&&needsDecision(task,id))phase='permission';
    else if(blocked===id)phase='blocked';
    else if(run){
      const event=run.events?.at(-1);
      if(task.pausing)phase='paused';
      else if(event?.type==='toolError')phase='tool-error';
      else if(event?.type==='progress'&&Number.isSafeInteger(event.moduleChars)&&event.moduleChars>0)phase='reply';
      else if(task.goal!=='project'&&!run.delivery&&event?.type!=='tool'&&typeof run.preview==='string'&&
        !/\bAGENT_(?:FILE|PATCH|EDIT|BEGIN|END|TEAM|HELP)/.test(run.preview)&&readable(run.preview))phase='reply';
    }
    if((item.dataset.ringPhase||'')===phase)continue;
    if(phase){
      item.dataset.ringPhase=phase;
      item.setAttribute('aria-description',({permission:'等待授权',blocked:'受阻',paused:'准备暂停',
        'tool-error':'最近一次工具执行失败',reply:'正在输出'})[phase]);
    }else{
      delete item.dataset.ringPhase;item.removeAttribute('aria-description');
    }
  }
}

function visualizeRoute(task) {
  latestObservedTask = task ?? null;
  updateAdapterStrip();
  updateRelayMetrics(task);
  renderPresence(task);if (hudSelectedAgent) renderHudDrawer();
  const history = (task?.messages ?? []).filter(({ kind }) => Object.hasOwn(routeLabels, kind));
  const last = history.at(-1);
  const inProgress=runningAgents(task);
  syncConnectionRings(task);
  const digest = JSON.stringify([task?.id,task?.status,task?.activeAgent,inProgress,task?.runs?.map(r=>r.status),last?.transfer,last?.kind,history.length,providers]);
  if (digest === routeDigest) return;
  routeDigest = digest;
  const ringCircumference = 150.8;
  const totalRecent = Math.max(1, recentTasks.length);
  const lastMsg = task?.messages?.at(-1);
  const attentionAgent = task && ['waiting', 'blocked', 'review'].includes(task.status)
    ? (task.activeAgent || lastMsg?.author || task.agents?.[0] || null)
    : null;
  for (const item of el('connections').children) {
    const id = item.dataset.agent;
    const online = Boolean(providers[id]);
    const isRunning=inProgress.includes(id);
    const isAttention = Boolean(attentionAgent === id);
    const replied = Boolean(task && task.messages.some((m) => m.author === id && ['answer','reply','peer'].includes(m.kind)));
    const participated = replied || Boolean(task?.runs?.some(r=>r.agent===id&&r.status==='done'));
    const result=task?.messages?.findLast(m=>m.author===id&&['answer','peer','peerError','error'].includes(m.kind)&&!m.systemReport);
    const latest=task?.runs?.findLast(r=>r.agent===id);
    const hasError=latest?['failed','rejected'].includes(latest.status):!!result&&['peerError','error'].includes(result.kind);
    const isDone = Boolean(task && ((task.status === 'done' && participated) || (replied && !isAttention && !isRunning && !hasError)));
    const isActive = id === task?.activeAgent || id === last?.target;
    item.classList.toggle('active', isRunning);

    let ringState = 'offline';
    let ratio = 0;
    if (!online||!isRunning&&connections[id]?.status&&connections[id].status!=='可用') {
      ringState = 'offline';
      ratio = 0;
    } else if (isRunning) {
      ringState = 'running';
      ratio = 0.58;
    } else if (isAttention) {
      ringState = 'warn';
      ratio = 0.72;
    } else if (hasError) {
      ringState = 'error';
      ratio = 0.36;
    } else if (isDone) {
      ringState = 'done';
      ratio = 1;
    } else {
      ringState = 'idle';
      const recentCount = recentTasks.filter((t) => Array.isArray(t.agents) && t.agents.includes(id)).length;
      ratio = recentCount ? Math.min(0.48, 0.16 + (recentCount / totalRecent) * 0.32) : 0.14;
    }
    item.dataset.ring = ringState;
    const arc = item.querySelector('.ring-arc');
    if (arc) {
      const filled = +(ringCircumference * ratio).toFixed(1);
      const gap = +(ringCircumference - filled).toFixed(1);
      arc.setAttribute('stroke-dasharray', `${filled} ${gap}`);
    }
    if (isActive && !isRunning) item.classList.add('spotlight');
    else item.classList.remove('spotlight');
  }
  el('route-status').textContent = inProgress.length>1?inProgress.length+' 位同时执行'
    :inProgress.length===1?names[inProgress[0]]+' 正在处理'
    :task?.deskReview&&task.status==='done'?'评估已汇总'
    :task?.parallel&&task.status==='done'?'模块已合并 · '+(task.localCheck?'本机初检通过':'已交付')
    :task&&!['running','queued'].includes(task.status)?labels[task.status]
    :last?routeMembers(last)+' · '+routeLabel(last):task?labels[task.status]:'等待新的任务';
  if (['waiting', 'blocked', 'review'].includes(task?.status)) el('route-status').textContent = labels[task.status];
  const eventMarks = { queued: '◇', handoff: '➤', peer: '✓', peerError: '!', notSent: '×' };
  const timeline = history.slice(-6).reverse().map((event) => {
    const item = node('li');
    item.dataset.stage = event.kind;
    const label = node('strong');
    const symbol = node('span', `${eventMarks[event.kind]} `);
    symbol.setAttribute('aria-hidden', 'true');
    label.append(symbol,document.createTextNode(routeLabel(event)+' · '+routeMembers(event)));
    item.append(label);
    if (event.reason) item.append(node('span', event.reason));
    return item;
  });
  el('activity').replaceChildren(...timeline);
  const key = last ? `${last.transfer}:${last.kind}` : '';
  if (key === previousRoute) return;
  previousRoute = key;
  const showFlight=Boolean(last?.kind==='handoff'&&last.at&&Date.now()-Date.parse(last.at)<3000&&task?.status==='running');
  if (!showFlight) {
    stopPaperPlane();
    return;
  }
  launchPaperPlane(last.author, last.target);
}

async function refreshUsage() {
  clearTimeout(usageTimer);
  if (usageUpdating || document.hidden || !el('usage-workspace').hidden || document.body.classList.contains('compact')) return;
  usageUpdating = true;
  try {
    const usage = await api('usage-summary');
    if (usage.state !== 'ready') {
      el('usage-summary').replaceChildren();
      el('usage-status').textContent = usage.state === 'error' || usage.error ? '扫描失败，可在用量分析中重试。' : '正在读取本机会话记录';
      return;
    }
    el('usage-summary').replaceChildren(...agentOrder.map(id=>{
      const src=id==='antigravity'?'agy':id,d=usage.bySource?.[src];
      const state=usage.sources?.[src]?.state;
      const absent=state&&!['ok','partial'].includes(state);
      const b=node('button');b.append(node('span',names[id]+(state==='partial'?' · 部分':'')),node('strong',absent?'来源不可用':d?.tokens!=null?tokenFormat.format(d.tokens)+' Token':'无记录'));
      b.onclick=()=>{showPage('usage');document.querySelector('[data-usage-source="'+src+'"]').click()};return b;
    }));
    el('usage-status').textContent=usage.error?'扫描异常 · 当前为旧快照':usage.stale||usage.scanning?'当前为旧快照 · 可在用量分析中刷新':'本机记录 · 选择助手查看明细';
  } catch { el('usage-status').textContent = '用量摘要暂时不可用'; }
  finally {
    usageUpdating = false;
    usageTimer = setTimeout(refreshUsage, 60_000);
  }
}

async function readTask(summary) {
  const cached = taskDetails.get(summary.id);
  if(cached&&summary.revision!=null&&(cached.revision??0)>=summary.revision)return cached;
  const result = await api(`task/${encodeURIComponent(summary.id)}`);
  if(result.id!==summary.id)throw new Error('对话编号不匹配，请重新选择。');
  return cacheChatTask(result);
}

function updateModelSummary() {
  const summary = el('model-summary');
  const config = el('model-config');
  const parts = [];
  for (const id of agentOrder) {
    const m = savedModels[id];
    const e = savedEfforts[id];
    if (m || e) {
      parts.push(`${names[id]}: ${m || '默认'}${e ? ` · ${effortShort[e] ?? e}` : ''}`);
    }
  }
  const text = parts.length ? parts.join('  /  ') : '跟随官方默认';
  if (summary) summary.textContent = text;
  if (config) {
    config.dataset.customized = String(parts.length > 0);
    const trigger = config.querySelector('summary');
    if (trigger) trigger.title = `模型与推理能力 · ${text}`;
  }
}

function renderModelMatrix() {
  const container = el('model-matrix');
  if (!container) return;
  const key = JSON.stringify([providers, modelCatalog, capabilities, savedModels, savedEfforts]);
  if (key !== modelMatrixKey) {
    modelMatrixKey = key;
    const cards = agentOrder.map((id) => {
      const catalog = [...new Set((modelCatalog[id] ?? []).map((s) => String(s || '').trim()).filter(Boolean))];
      const currentModel = savedModels[id] ?? '';
      const card = node('div', '', `model-card${providers[id] ? '' : ' offline'}`);
      card.dataset.agent = id;
      const head = node('div', '', 'model-card-head');
      const icon = node('img');
      icon.src = `icons/${id}.png`;
      icon.alt = '';
      head.append(icon, node('strong', names[id]));
      if (!providers[id]) head.append(node('span', '未连接', 'model-card-state'));
      else if (catalog.length) head.append(node('span', `${catalog.length} 个模型`, 'model-count'));

      const applyAgentModel = (rawValue) => {
        const nextModel = String(rawValue ?? '').trim();
        if(nextModel===currentModel){modelInput.value=currentModel;return}
        // Replacing the focused card fires change synchronously in WebView2.
        modelInput.removeEventListener('change',commitInput);
        modelInput.value=nextModel;
        savedModels = { ...savedModels, [id]: nextModel };
        const nextKey = id === 'codex' && nextModel ? nextModel.replace(/^codex\//, '') : nextModel;
        const nextLevels = capabilities[id]?.[nextKey] ?? [];
        if (savedEfforts[id] && !nextLevels.includes(savedEfforts[id])) {
          savedEfforts = { ...savedEfforts, [id]: '' };
        }
        renderModelMatrix();
        updateModelSummary();
        saveSettings(true);
      };

      const listId = `model-list-${id}`;
      const datalist = node('datalist');
      datalist.id = listId;
      for (const slug of catalog) {
        const opt = node('option');
        opt.value = slug;
        datalist.append(opt);
      }

      const inputWrap = node('div', '', 'model-input-wrap');
      const modelInput = node('input', '', 'model-input');
      modelInput.type = 'text';
      modelInput.setAttribute('list', listId);
      modelInput.dataset.agent = id;
      modelInput.placeholder = '官方默认（可点选或输入）';
      modelInput.setAttribute('aria-label', `${names[id]} 模型`);
      modelInput.disabled = !providers[id];
      modelInput.value = currentModel;
      // A change on blur would remove the clicked button before its click fires.
      card.addEventListener('pointerdown',event=>{
        if(event.button===0&&document.activeElement===modelInput&&event.target.closest('.model-option,.model-clear'))event.preventDefault();
      });
      const commitInput=()=>applyAgentModel(modelInput.value);
      modelInput.addEventListener('change',commitInput);
      modelInput.addEventListener('keydown', (event) => {
        if (!event.isComposing && event.key === 'Enter') {
          event.preventDefault();
          if (modelInput.value.trim() !== currentModel) applyAgentModel(modelInput.value);
        }
      });

      const clearBtn = node('button', '×', 'model-clear');
      clearBtn.type = 'button';
      clearBtn.hidden = !currentModel;
      clearBtn.disabled = !providers[id];
      clearBtn.title = '恢复官方默认模型';
      clearBtn.setAttribute('aria-label', `恢复 ${names[id]} 官方默认模型`);
      clearBtn.addEventListener('click', () => applyAgentModel(''));
      inputWrap.append(modelInput, clearBtn);

      const optionsBox = node('div', '', 'model-options');
      optionsBox.setAttribute('role', 'group');
      optionsBox.setAttribute('aria-label', `${names[id]} 可选模型`);
      if (providers[id]) {
        const choices = [['', '官方默认'], ...catalog.map((slug) => [slug, slug])];
        if (currentModel && !catalog.includes(currentModel)) choices.push([currentModel, `${currentModel} · 自定义`]);
        for (const [val, label] of choices) {
          const btn = node('button', label, 'model-option');
          btn.type = 'button';
          btn.title = val || '跟随客户端官方默认模型';
          btn.setAttribute('aria-pressed', String(currentModel === val));
          btn.addEventListener('click', () => {
            applyAgentModel(val);
          });
          optionsBox.append(btn);
        }
      } else {
        optionsBox.hidden = true;
      }

      const effortSelect = node('select', '', 'effort-select');
      effortSelect.dataset.agent = id;
      effortSelect.setAttribute('aria-label', `${names[id]} 推理强度`);
      effortSelect.disabled = !providers[id];
      const levels = confirmedEfforts(id);
      if (savedEfforts[id] && !levels.includes(savedEfforts[id])) {
        const old = new Option('旧档位 ' + savedEfforts[id] + ' · 不可用', savedEfforts[id]);
        old.disabled = true;
        effortSelect.append(old);
      }
      for (const [val, text] of [['', '官方默认'], ...levels.map((v) => [v, v + ' · ' + (effortShort[v] || v)])]) {
        const opt = node('option', text);
        opt.value = val;
        effortSelect.append(opt);
      }
      effortSelect.value = savedEfforts[id] ?? '';
      effortSelect.addEventListener('change', () => {
        savedEfforts = { ...savedEfforts, [id]: effortSelect.value };
        updateModelSummary();
        saveSettings(true);
      });

      const capHint = node('small',
        !providers[id] ? '未检测到本机客户端'
          : levels.length ? `已确认 ${levels.length} 档推理：${levels.join(' / ')}`
            : currentModel ? '该模型暂无额外推理档位 · 跟随默认'
              : catalog.length === 1 ? '客户端仅报告 1 个模型，可手动输入其他模型名或重新检测'
                : catalog.length > 1 ? `已发现 ${catalog.length} 个模型，点击上方标签直接切换`
                  : '暂未获取到模型列表，可手动输入或重新检测',
        'model-cap-hint');

      card.append(head, inputWrap, datalist, optionsBox, effortSelect, capHint);
      return card;
    });
    container.replaceChildren(...cards);
  } else if (!container.contains(document.activeElement)) {
    for (const input of container.querySelectorAll('.model-input')) {
      const next = savedModels[input.dataset.agent] ?? '';
      if (input.value !== next) input.value = next;
    }
    for (const selectEl of container.querySelectorAll('.effort-select')) {
      const next = savedEfforts[selectEl.dataset.agent] ?? '';
      if (selectEl.value !== next) selectEl.value = next;
    }
  }
  updateModelSummary();
}

let receiptPoll;
async function refresh(paced=false) {
  clearTimeout(refreshTimer);
  if (document.hidden) return;
  if (updating) { refreshRequested = true;receiptPoll?.abort();return; }
  updating = true;
  const poll=receiptPoll=paced===true?new AbortController():null;
  let listen=false;
  try {
    const edit=settingsRevision,change=chatState.change;
    const state = await api('state',undefined,poll?.signal,!!poll);
    if(receiptPoll===poll)receiptPoll=null;
    listen=state.canWait===true;
    if(change!==chatState.change){refreshRequested=true;return;}
    if(!state.tasks&&Array.isArray(state.delta)){
      const changes=new Map(state.delta.map(t=>[t.id,t]));
      const rows=recentTasks.filter(t=>!changes.has(t.id));
      for(const t of changes.values()){
        if(t.removed){taskDetails.delete(t.id);continue}
        rows.push(t);
      }
      state.tasks=rows.sort((a,b)=>{
        const x=a.updatedAt||a.createdAt,y=b.updatedAt||b.createdAt;
        return x===y?(a.id===b.id?0:a.id<b.id?-1:1):x>y?-1:1;
      });
    }
    if(!state.tasks&&state.historyVersion===historyVersion)state.tasks=recentTasks;
    if(!Array.isArray(state.tasks))throw Error('本地历史未返回，请刷新后重试。');
    historyVersion=state.historyVersion||'';
    recentTasks = state.tasks;connections=state.connections||{};
    renderApproval(state.pendingPermissions,state.tasks);
    deskBlueprint.permissions(state.pendingPermissions);
    el('workbuddy-login').hidden=!state.providers.workbuddy||connections.workbuddy?.status==='可用';
    if(lastScan!==state.scannedAt||lastCapacity!==JSON.stringify(connections)){
      if(lastScan!==state.scannedAt){taskDetails.clear();signature=undefined;hudReportKey=undefined}
      lastScan=state.scannedAt;lastCapacity=JSON.stringify(connections);document.dispatchEvent(new Event('agent-desk:meter-change'));
    }capabilities=state.capabilities||{};document.documentElement.dataset.deskVersion=state.version;
    const current = active;
    if (!settingsBusy && edit===settingsRevision && document.activeElement !== el('limit')) {
      const changed = el('auto').checked !== state.settings.enabled;
      el('auto').checked = state.settings.enabled;
      if (changed && !active) prepareProject();
      el('limit').value = state.settings.maxAuto ?? '';
      if (!el('model-matrix')?.contains(document.activeElement)) {
        savedModels = state.settings.models ?? {};
        savedEfforts = state.settings.efforts ?? {};
      }
    }
    if (state.catalog) modelCatalog = state.catalog;
    if (JSON.stringify(providers) !== JSON.stringify(state.providers)) {
      const initial = !Object.keys(providers).length;
      providers = state.providers;
      selected = selected.filter((id) => availableAgent(id));
      if (!selected.length) selected = Object.keys(names).filter((id) => availableAgent(id)).slice(0, 1);
      if (initial) prepareProject();
      else roster();
      const ringSvg = '<svg class="node-ring" viewBox="0 0 56 56" fill="none"><circle class="ring-track" cx="28" cy="28" r="24" stroke-width="2.6"/><circle class="ring-arc" cx="28" cy="28" r="24" stroke-width="2.8" stroke-linecap="round" stroke-dasharray="56 96"/></svg>';
      el('connections').replaceChildren(...Object.entries(names).map(([id, label]) => {
        const agent = node('div', '', `agent-node${providers[id] ? ' ready' : ''}`);
        agent.dataset.agent = id;agent.tabIndex=0;agent.setAttribute('role','button');agent.setAttribute('aria-label',label+' 详情');
        agent.title = `${label} · ${providers[id] ? '已安装，点击检测详情' : '未找到 CLI'}`;
        const mark = node('b');
        mark.setAttribute('aria-hidden', 'true');
        mark.innerHTML = ringSvg;
        const img = node('img', '', 'agent-icon');
        img.src = `icons/${id}.png`;
        img.alt = '';
        img.draggable = false;
        mark.append(img);
        agent.append(mark, node('span', label));
        return agent;
      }));
    }
    if(!accessSaving&&!settingsBusy&&edit===settingsRevision)applyAccess(state.settings.access);
    renderModelMatrix();syncComposerState();renderPresence(latestObservedTask);renderHomeQuota();
    deskHub.sync(state);
    el('usage').disabled = !state.dashboard;
    const history = el('history');
    const historyKey = JSON.stringify([active,historyVersion||state.tasks.map(t=>[t.id,t.title,t.pinned,t.archived,t.prompt,t.agents,t.workspace,t.status,t.updatedAt,t.finishedAt])]);
    if (history.dataset.key !== historyKey) {
      history.dataset.key = historyKey;
      fillHistory(state.tasks);
    }
    const compact = document.body.classList.contains('compact');
    const live=recentTasks.find(t=>!t.archived&&['running','queued'].includes(t.status))??recentTasks.find(t=>!t.archived);
    const summary = current && !compact ? recentTasks.find(({ id }) => id === current) ?? { id: current } : live;
    const observed = summary ? await readTask(summary) : null;
    if (change===chatState.change && current === active && compact === document.body.classList.contains('compact')) {
      if (observed && current && !compact) showTask(observed);
      if (compact || !current) visualizeRoute(observed);
      await selfStatus(state);
    }
  } catch (error) { if(!poll?.signal.aborted)notice(error.message);listen=false; }
  finally {
    updating = false;receiptPoll=null;
    const busy = recentTasks.some(({ status }) => status === 'running' || status === 'queued');
    const follow=listen&&busy&&active&&activeStatus==='running'&&!document.body.classList.contains('compact')&&
      !el('room-workspace').hidden&&!el('live-reply').hidden&&!refreshRequested;
    if (!document.hidden) refreshTimer = setTimeout(follow?()=>refresh(true):refresh, refreshRequested?0:follow?125:busy?1000:Object.values(connections).some(c=>c?.status==='检测中')?1500:5000);
    refreshRequested = false;
  }
}

function saveSettings(showFeedback=false){
  if(!el('limit').checkValidity()){
    el('limit').reportValidity();return Promise.resolve(false);
  }
  const version=++settingsRevision;
  const data={enabled:el('auto').checked,maxAuto:el('limit').value?Number(el('limit').value):null,
    models:{...savedModels},efforts:{...savedEfforts}};
  settingsBusy=true;draftDefault.clear();
  settingsQueue=settingsQueue.then(async()=>{
    try{
      const result=await api('settings',data);
      if(version===settingsRevision){
        savedModels=result.models||{};savedEfforts=result.efforts||{};
        updateModelSummary();signature=undefined;
        if(!active)roster();
        el('model-error').hidden=true;
        if(showFeedback===true)notice('已保存模型与推理配置，新任务生效。');
      }
      return true;
    }catch(error){
      if(version===settingsRevision){
        const message='保存配置失败 · '+error.message;
        notice(message);
        if(showFeedback){
          const alert=el('model-error');
          alert.textContent=message;alert.hidden=false;
          if(el('model-config').open)alert.scrollIntoView({block:'nearest'});
        }
      }
      else console.warn('早期设置写入失败',error.message);
      return false;
    }finally{
      if(version===settingsRevision){settingsBusy=false;refresh();}
    }
  });
  return settingsQueue;
}

function prepareProject() {
  if(modeValue()==='solo') selected=selected.slice(0,1);
  roster();
}
el('auto').addEventListener('change', () => { if (!active) prepareProject(); saveSettings(); });
el('limit').addEventListener('change', saveSettings);
function newTask() {
  if(!showPage('room'))return;
  select(null);el('prompt').focus();
  prepareProject();
}
el('new').addEventListener('click', newTask);
el('another').addEventListener('click', newTask);
el('roster').addEventListener('click', (event) => {
  const id = event.target.closest('button')?.dataset.agent;
  if (!id) return;
  selected = modeValue()==='solo'?[id]:selected.includes(id) ? selected.filter((agent) => agent !== id) : [...selected, id];
  roster();
  const targetBtn = el('roster').querySelector(`[data-agent="${id}"]`);
  targetBtn.focus();
  if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && targetBtn.animate) {
    targetBtn.animate(
      [{ transform: 'scale(0.95)' }, { transform: 'scale(1.03)' }, { transform: 'scale(1)' }],
      { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }
});
el('team-mode').addEventListener('change', roster);
function mentionedAgents(value){
  return Array.from(value.matchAll(/(?<![\w.+-])@(codex|workbuddy|antigravity|反重力)(?![a-z0-9_])/gi),
    ([,match])=>match==='反重力'?'antigravity':match.toLowerCase());
}
el('prompt').addEventListener('input',()=>{
  if(!active){syncComposerState();updateSelection();}
  if(active||modeValue()!=='team')return;
  const mentions=mentionedAgents(el('prompt').value);
  const order=[...new Set([...mentions.filter(a=>selected.includes(a)),...selected])];
  if(order.join()!==selected.join()){selected=order;roster()}
});
function renderDraftFiles() {
  validateSource();
  const list = el('draft-attachments');
  list.hidden = !draftFiles.length;
  const previous=new Set(Array.from(list.children,row=>row.draftFile));
  list.replaceChildren(...draftFiles.map(({ file, preview }, index) => {
    const row = node('li');
    row.draftFile=file;
    if (preview) {
      const image = node('img');
      image.src = preview;
      image.alt = '';
      row.append(image);
    }
    const remove = node('button', '×');
    remove.type = 'button';
    remove.disabled = submitting?.id === active;
    remove.setAttribute('aria-label', `移除 ${file.name}`);
    remove.addEventListener('click', () => {
      draftFiles.splice(index, 1);
      if (preview) URL.revokeObjectURL(preview);
      renderDraftFiles();
    });
    row.append(node('span', file.name),remove);
    row.title=file.name+' · '+(file.size/1024).toFixed(1)+' KB'+(file.entries?' · 文件夹副本，将自动展开':'');
    return row;
  }));
  for(const item of list.children)if(!previous.has(item.draftFile))deskMotion.appear(item,3,150);
}

function addDraftFiles(files, id = active) {
  if (submitting?.id === id) return;
  const draft = id === active ? { files: draftFiles } : drafts.get(id) ?? { text: '', files: [] };
  let error = '';
  for (const file of files) {
    if (draft.files.length >= 4 || draft.files.reduce((total, entry) => total + entry.file.size, file.size) > maxAttachmentSize) {
      error = '每条消息最多 4 个附件，合计不超过 64 MB。';
      continue;
    }
    const preview = /^image\/(png|jpeg)$/.test(file.type) ? URL.createObjectURL(file) : null;
    draft.files.push({ file, preview });
  }
  if (id === active) { notice(error); renderDraftFiles(); }
  else drafts.set(id, { ...draft, error });
}

function folderAttachment(name, entries) {
  const size = entries.reduce((sum, { file, path }) => sum + (file?.size ?? 0) + 76 + 2 * new TextEncoder().encode(path).length, 22);
  if (entries.length > 2000 || size > maxAttachmentSize) throw new Error('每个文件夹最多包含 2000 个文件和子目录，打包后不超过 64 MB。');
  return { name: `${name}.zip`, entries, size };
}

async function readDroppedFolder(root) {
  const entries = [];
  let bytes = 0;
  async function visit(entry, path) {
    if (entries.length >= 2000) throw new Error('文件夹最多可包含 2000 个文件和子目录。');
    if (entry.isFile) {
      const file = await readLocalFile(new Promise((resolve,reject)=>entry.file(resolve,reject)));
      bytes += file.size;
      if (bytes > maxAttachmentSize) throw new Error('文件夹超过 64 MB。');
      entries.push({ path, file });
      return;
    }
    entries.push({ path: `${path}/` });
    const reader = entry.createReader();
    for (;;) {
      const batch = await readLocalFile(new Promise((resolve,reject)=>reader.readEntries(resolve,reject)));
      if (!batch.length) break;
      for (const child of batch) await visit(child, `${path}/${child.name}`);
    }
  }
  await visit(root, root.name);
  return folderAttachment(root.name, entries);
}

function releaseDraftFiles(files) {
  for (const { preview } of files.splice(0)) if (preview) URL.revokeObjectURL(preview);
}

async function encodeAttachment(file) {
  if (file.reference) return file.reference;
  if (file.entries) {
    const entries = [];
    for (const entry of file.entries) entries.push({ path: entry.path, data: entry.file ? (await encodeAttachment(entry.file)).data : undefined });
    return { name: file.name, entries };
  }
  if (!file.size) return { name: file.name, data: '' };
  const data = await readLocalFile(new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.onerror = () => reject(new Error(`无法读取附件 ${file.name}。`));
    reader.onabort=()=>reject(new Error('已取消读取 '+file.name));
    reader.readAsDataURL(file);
  }));
  return { name: file.name, data };
}

async function downloadAttachment(file) {
  try {
    const response = await fetch(`api/attachment/${encodeURIComponent(file.id)}`, { signal:AbortSignal.timeout(30000),headers: { 'X-Agent-Desk': 'local' } });
    if (!response.ok) throw new Error('附件不存在或无法读取。');
    const url = URL.createObjectURL(await response.blob());
    const link = node('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { notice(error.message); }
}

el('focus-follow-up').addEventListener('click', () => el('prompt').focus());
el('open-delivery').onclick=()=>{
  if(active&&window.chrome?.webview)window.chrome.webview.postMessage('open-project:'+active);
};
el('copy-delivery').addEventListener('click', async () => {
  const path = el('delivery-path');
  try { await navigator.clipboard.writeText(path.textContent); notice('已复制交付目录。'); }
  catch {
    const range = document.createRange();
    range.selectNodeContents(path);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    notice('已选中交付路径，按 Ctrl+C 复制。');
  }
});
el('retry-in-place').addEventListener('click', () => el('resume').click());
el('import-prompt')?.addEventListener('click', () => el('prompt-picker')?.click());
el('prompt-picker').addEventListener('change',async event=>{
  const file=event.target.files?.[0],id=active;
  event.target.value='';
  if(!file||chatState.inputs.has(id))return;
  if(file.size>4*maxPromptLength){notice('提示词文件过大，请先缩短到 48,000 字以内。');return;}
  chatState.inputs.add(id);syncComposerState();
  try{
    const value=(await readLocalFile(file.text(),'读取提示词超时。')).trim();
    if(!value)throw new Error('文件内容为空。');
    addChatText(value,id);
    if(id===active)notice('已追加提示词 '+file.name+'。');
  }catch(error){
    if(id===active)notice(error.message);
    else drafts.set(id,{text:'',files:[],...drafts.get(id),error:error.message});
  }finally{chatState.inputs.delete(id);syncComposerState();}
});
function readLocalFile(operation,message='读取本机文件超时。'){
  let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),30000);});
  return Promise.race([operation,deadline]).finally(()=>clearTimeout(timer));
}
el('add-attachment').addEventListener('click', () => el('attachment-picker').click());
el('add-folder').addEventListener('click', () => el('folder-picker').click());
el('attachment-picker').addEventListener('change', (event) => {
  addDraftFiles(event.target.files);
  event.target.value = '';
});
el('folder-picker').addEventListener('change', ({ target }) => {
  const files = [...target.files];
  target.value = '';
  if (!files.length) return;
  try {
    addDraftFiles([folderAttachment(files[0].webkitRelativePath.split('/')[0], files.map((file) => ({ file, path: file.webkitRelativePath })))]);
  } catch (error) { notice(error.message); }
});
const room = el('room-workspace');
for (const eventName of ['dragenter', 'dragover']) document.addEventListener(eventName, (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  const accept = room.contains(event.target) && !el('composer').hidden && submitting?.id !== active && !readingDrops.has(active);
  event.dataTransfer.dropEffect = accept ? 'copy' : 'none';
  room.classList.toggle('file-drop-active', accept);
});
document.addEventListener('dragleave', ({ relatedTarget }) => {
  if (!room.contains(relatedTarget)) room.classList.remove('file-drop-active');
});
document.addEventListener('drop', async (event) => {
  room.classList.remove('file-drop-active');
  const transfer = event.dataTransfer;
  if (!transfer.types.includes('Files')) return;
  event.preventDefault();
  if (!room.contains(event.target) || el('composer').hidden || submitting?.id === active || readingDrops.has(active)) return;
  const id = active;
  const items = [...transfer.items].filter((item) => item.kind === 'file').map((item) => {
    const entry = item.webkitGetAsEntry?.();
    return entry?.isDirectory ? entry : item.getAsFile();
  }).filter(Boolean);
  const dropped = items.length ? items : [...transfer.files];
  if (!dropped.length) { notice('拖入的项目没有可读取的文件。请先在来源应用中下载。'); return; }
  readingDrops.add(id);
  syncComposerState();
  notice('正在读取拖入的附件…');
  try {
    const files = [];
    const failures = [];
    for (const entry of dropped.slice(0, 4)) {
      try { files.push(entry.isDirectory ? await readDroppedFolder(entry) : entry); }
      catch (error) { failures.push(`${entry.name}：${error.message || '无法读取文件夹'}`); }
    }
    addDraftFiles(files, id);
    if(dropped.length>4)failures.push('每条消息最多 4 个附件。');
    if(failures.length){
      if(active===id)notice(failures.join('；'));
      else{
        const draft=drafts.get(id)??{text:readChatText(id),files:[]};
        draft.error=[draft.error,...failures].filter(Boolean).join('；');drafts.set(id,draft);
      }
    }
  } finally {
    readingDrops.delete(id);
    syncComposerState();
  }
});
el('prompt').addEventListener('paste', (event) => {
  if (!event.clipboardData?.files.length) return;
  if (!event.clipboardData.getData('text/plain')) event.preventDefault();
  addDraftFiles(event.clipboardData.files);
});
el('composer').addEventListener('submit', async (event) => {
  event.preventDefault();
  if(submitting||readingDrops.has(active)||chatState.inputs.has(active))return;
  if(!el('limit').checkValidity()){el('limit').reportValidity();return;}
  if(validateDraft()){notice(validateDraft());return;}
  if(validateSource()){el('source-project').focus();return;}
  let prompt=el('prompt').value.trim();
  if(!active&&!prompt&&(modeValue()==='team'||imageGeneration())){
    notice(imageGeneration()?'请描述需要生成的画面。':'请先填写团队的任务目标。');el('prompt').focus();return;
  }
  if(!active&&!prompt&&workspaces.has(null)){
    prompt='请只读检查所选项目，简述项目结构、构建入口与下一步建议。';
    el('goal').value='answer';roster();
    if(validateDraft()){notice('请先填写团队的任务目标。');return;}
  }
  const parallel=!active&&el('parallel').checked;
  const {parallelPlan,modules,suffix=''}=parallel?parallelPrompt():{};
  if(prompt)prompt+=suffix;
  if(prompt.length>maxPromptLength){notice('任务与模块分工合计超过 48,000 字，请缩短。');return;}
  if (!prompt && !draftFiles.length && !(active && workspaces.has(active))) { notice('请输入任务内容或添加附件。'); return; }
  if(active&&deskHub.adjust(taskDetails.get(active)))return;
  const matches=mentionedAgents(prompt);
  if(!active&&matches.some(a=>!selected.includes(a))){notice('@ 点名超出成员范围，请先调整上方成员。');return}
  const agents=active?undefined:[...selected];
  const id = active;
  const files = draftFiles;
  const delegate=!id&&el('team-mode').checked;
  const data={prompt,agents,workspace:workspaces.get(id),participation:modeValue(),goal:el('goal').value,
    generation:!id&&imageGeneration()?'image':undefined,
    strategy:el('strategy').value,delegate,parallel,parallelPlan,modules,localCheck:parallel&&el('local-check').checked,network:!id&&selected.includes('workbuddy')&&el('network').checked,
    defaultEffort:[...draftDefault].filter(a=>agents?.includes(a))};
  if(!id&&reviewDraft()){data.network=false;data.delegate=false;}
  commitChatDraft();
  const restoreInput=[el('send'),el('prompt')].includes(document.activeElement);
  submitting = { id };
  deskMotion.play(el('send'),[{transform:'scale(.91)'},{transform:'scale(1)'}],145);
  notice();
  syncComposerState();
  renderDraftFiles();
  try {
    const settings=settingsBusy?settingsQueue:null;
    data.attachments=await Promise.all(files.map(({file})=>encodeAttachment(file)));
    if(settings&&!await settings)throw new Error('设置未能保存，任务尚未发送。请核对后重试。');
    const task = id ? await api('follow-up', { id, ...data }) : await api('tasks', data);
    chatState.change++;cacheChatTask(task);
    releaseDraftFiles(files);
    drafts.delete(id);
    workspaces.delete(id);
    persistChatText(id,'');
    if(!id){
      el('parallel').checked=false;el('parallel-plan').value='';el('local-check').checked=false;
      el('module-scope').open=false;setModuleFiles({});
      if(imageGeneration())toggleImageMode(false);
    }
    if(pickerTask===id)pickerTask=undefined;
    if (active === id) {
      const origin=!id?document.querySelector('#composer .compose-box').getBoundingClientRect():null;
      const focus=restoreInput&&[el('send'),el('prompt'),document.body,document.documentElement].includes(document.activeElement);
      el('prompt').value = '';
      updatePromptCounter();
      if(!id){showShelf('current');select(task.id);deskMotion.sendFrom(origin,task.agents);}
      else{
        updateChatText();syncWorkspace(task);showTask(task);refresh();
        el('thread-scroll').scrollTop=el('thread-scroll').scrollHeight;
        if(task.alreadyRunning)notice('任务仍在运行，已保留当前进度，没有重复调用助手。');
      }
      if(focus&&!el('composer').hidden)el('prompt').focus({preventScroll:true});
    } else refresh();
  } catch (error) {
    if (active === id) notice(error.message);
    else {
      const draft = drafts.get(id);
      if(draft)draft.error=error.message;
      else drafts.set(id,{text:prompt,files,error:error.message});
    }
  } finally {
    submitting = undefined;
    syncComposerState();
    renderDraftFiles();
  }
});
el('set-workspace').addEventListener('click', () => {
  pickerTask = active;
  if (window.chrome?.webview) window.chrome.webview.postMessage('pick-workspace');
  else notice('可拖入文件夹或 ZIP 副本，若要使用本机项目路径，请在 AgentDesk.exe 中选择。');
});
window.setAgentDeskWorkspace = (path) => {
  if(deskHub.folder(path))return;
  if(pickerTask===undefined||submitting?.id===pickerTask)return;
  if(path)workspaces.set(pickerTask,path);
  if(pickerTask===active){
    syncWorkspace(taskDetails.get(active));notice();
    if(!active)roster();
    el('prompt').focus();
  }
  pickerTask=undefined;
};
for (const action of ['pause', 'resume']) el(action).addEventListener('click', async () => {
  const id = active;
  if(!id||chatState.pending.has(id))return;
  chatState.pending.add(id);
  try {
    const current=taskDetails.get(id);
    const extra=action==='resume'?current?.extraNeeded:undefined;
    if(extra&&(!await confirmChatAction('extend',current)||id!==active))return;
    const experiment=action==='resume'&&current?.selfBranch===true;
    if(experiment&&(!await confirmChatAction('experiment',current)||active!==id))return;
    const result = await api(action, { id,extra,...(experiment?{experiment:true,revision:current.revision}:{}) });
    if(action==='resume'){
      if(result.id!==id)throw Error('恢复时收到不一致的对话编号，请刷新。');
      chatState.change++;
      const latest=cacheChatTask(result);
      if(active===id)showTask(latest);
    }
    refresh();
  } catch (error) { notice(error.message); }
  finally{chatState.pending.delete(id);}
});
el('stop').addEventListener('click', async () => {
  try { await api('stop', { id: active }); refresh(); }
  catch (error) { notice(error.message); }
});
el('usage').addEventListener('click', () => {
  showPage('usage');
});
function showPage(page) {
  if(!deskHub.exit(page))return false;
  if(page==='usage')document.dispatchEvent(new Event('agent-desk:usage-open'));
  else refreshUsage();
  return true;
}
for (const button of document.querySelectorAll('[data-page]')) button.addEventListener('click', () => showPage(button.dataset.page));

const commandDialog = el('commands');
const commandSearch = el('command-search');
const commandResults = el('command-results');
function openUsageControl(selector) {
  showPage('usage');
  document.querySelector(selector).click();
}

function openForAgent(agent) {
  showPage('room');select(null);
  el('participation').value='solo';selected=[agent];
  roster();el('prompt').focus();
}

const deskExamples=[
  ['codex','编程与调试','检查当前工程的构建脚本，列出可以复现的问题和修复建议。'],
  ['antigravity','视觉与交互','为课程表设计一套清晰的移动端布局，说明字号、颜色与交互。'],
  ['workbuddy','中文资料整理','把我提供的课堂笔记整理成知识提纲和五道自测题。']
];
function useDeskExample(id,text){
  showPage('room');
  if(active)select(null);
  if(el('prompt').value.trim()){
    notice('已保留当前草稿，清空后可再载入示例。');
    el('prompt').focus();return;
  }
  el('participation').value='solo';
  selected=availableAgent(id)?[id]:agentOrder.filter(a=>availableAgent(a)).slice(0,1);
  if(!availableAgent(id))notice(names[id]+' 不可用或已停用，请确认已选助手。');
  el('goal').value='answer';roster();addChatText(text);
}

function renderCommands() {
  const query = commandSearch.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const commands = [
    ['新建任务', '协作', () => { showPage('room'); select(null); }],
    ['任务中心','协作',()=>deskHub.open('tasks')],
    ['工作流','协作',()=>deskHub.open('flows')],
    ['交付物','协作',()=>deskHub.open('files')],
    ['模型记录','设置',()=>deskHub.open('models')],
    ['助手权限','设置',openAccess],
    ...Object.keys(names).filter((id) => availableAgent(id)).map((id) => [`新任务 · ${names[id]}`, '协作', () => openForAgent(id)]),
    ['并行实测 · 同题对比与四份作品','离线报告',()=>window.chrome.webview.postMessage('open-comparison'),Boolean(window.chrome?.webview)],
    ['打开用量分析', '用量', () => showPage('usage')],
    ['刷新用量数据', '用量', () => openUsageControl('[data-usage-refresh]')],
    ['导出当前用量 CSV', '用量', () => openUsageControl('[data-usage-export-csv]'), el('usage-workspace').dataset.meterReady === 'true'],
    ...deskExamples.map(([id,label,text])=>['示例 · '+label,names[id],()=>useDeskExample(id,text)]),
  ];
  const source=taskDetails.get(active);
  if (source&&!source.archived&&!active.startsWith('mcp:')&&['done','paused','failed','stopped','waiting','blocked','review'].includes(activeStatus)) {
    const owner=source.agents[0];
    commands.push(['继续当前任务 · '+(source.agents.length>1?'原团队':names[owner]),'续聊',()=>{showPage('room');el('prompt').focus()}]);
    for(const id of agentOrder.filter(a=>availableAgent(a)&&a!==owner)){
      commands.push(['转交到新对话 · '+names[id],'准备草稿',()=>quickHandoff(owner,id)]);
    }
  }
  const items = [...commands.filter(([, , , enabled]) => enabled !== false), ...recentTasks.map((task) => [chatTitle(task),
    `${task.archived?'归档':'历史'} · ${labels[task.status] ?? ''}`, () => { showPage('room');showShelf(task.archived?'archive':'current');select(task.id); },true,task.prompt])];
  const buttons = items.filter(([title,type,,,prompt])=>query.every(word=>[title,type,prompt].join(' ').toLocaleLowerCase().includes(word)))
    .slice(0, query.length ? 24 : commands.length + 4).map(([title, type, action]) => {
      const button = node('button', '', 'command-option');
      button.type = 'button';
      button.append(node('span', title), node('small', type));
      button.addEventListener('click', () => { commandDialog.close(); action(); });
      return button;
    });
  commandResults.replaceChildren(...(buttons.length ? buttons : [node('p', '找不到匹配的操作或任务。', 'command-empty')]));
}

function openCommands() {
  if (commandDialog.open || document.body.classList.contains('compact')) return;
  commandSearch.value = '';
  renderCommands();
  commandDialog.showModal();
  commandSearch.focus();
}

el('open-commands').addEventListener('click', openCommands);
el('close-commands').addEventListener('click', () => commandDialog.close());
commandSearch.addEventListener('input', renderCommands);
commandDialog.addEventListener('keydown', (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  const options = [...commandResults.querySelectorAll('button')];
  if (!options.length) return;
  const index = options.indexOf(document.activeElement);
  if (event.key === 'Enter' && event.target === commandSearch) {
    event.preventDefault();
    options[0].click();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? Math.min(index + 1, options.length - 1) : index - 1;
    (options[next] ?? commandSearch).focus();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.isComposing || !event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
  if (document.body.classList.contains('compact')) return;
  event.preventDefault();
  if (commandDialog.open) commandDialog.close();
  else openCommands();
});

el('monitor').addEventListener('click', () => window.chrome?.webview?.postMessage('monitor'));
el('hud-expand')?.addEventListener('click', (event) => {
  event.stopPropagation();
  window.chrome?.webview?.postMessage('monitor');
});
el('hud-open-full')?.addEventListener('click', () => {
  window.chrome?.webview?.postMessage('monitor');
});
el('hud-drawer-close')?.addEventListener('click', () => closeHudDrawer());
el('connections')?.addEventListener('click', (event) => {
  const agent = event.target.closest('.agent-node')?.dataset.agent;
  if (!agent) return;
  if (hudSelectedAgent === agent) closeHudDrawer();
  else openHudDrawer(agent);
});
el('hud-capsule')?.addEventListener('dblclick', (event) => {
  if (!document.body.classList.contains('compact') || event.target.closest('button') || event.target.closest('.agent-node')) return;
  window.chrome?.webview?.postMessage('monitor');
});
el('hud-capsule')?.addEventListener('pointerdown', (event) => {
  if (!document.body.classList.contains('compact') || event.button !== 0 || event.target.closest('button') || event.target.closest('.agent-node')) return;
  window.chrome?.webview?.postMessage('drag');
});
el('hud-drawer')?.addEventListener('pointerdown', (event) => {
  if (!document.body.classList.contains('compact') || event.button !== 0) return;
  if (event.target.closest('.hud-drawer-head') && !event.target.closest('button')) {
    window.chrome?.webview?.postMessage('drag');
  }
});
window.setAgentDeskMonitor = (on) => {
  stopPaperPlane();
  if(on){
    closeChatPanels();el('model-config').open=false;
    for(const d of document.querySelectorAll('dialog[open]'))d.close('cancel');
    for(const p of document.querySelectorAll(':popover-open'))p.hidePopover();
  }
  if (!on) {
    hudSelectedAgent = null;
    hudReportKey = undefined;
    const drawer = el('hud-drawer');
    if (drawer) drawer.hidden = true;
    document.body.classList.remove('hud-drawer-open');
    for (const item of el('connections').children) item.classList.remove('selected');
  }
  document.documentElement.classList.toggle('compact-root', on);
  document.body.classList.toggle('compact', on);
  if(on)document.querySelector('.route-panel').prepend(el('agent-map'));
  else el('connection-slot').append(el('agent-map'));
  el('monitor').setAttribute('aria-pressed', String(on));
  el('monitor').textContent = on ? '展开' : '悬浮';
  refresh();
  if(!on){
    if(chatState.jump&&active===chatState.jump.id)signature=undefined;
    refreshUsage();
  }
};
el('workbuddy-login').addEventListener('click', () => {
  if (window.chrome?.webview) window.chrome.webview.postMessage('workbuddy-login');
  else notice('请在 AgentDesk.exe 的窗口中连接 WorkBuddy CLI。');
});

initThemeSync();initWorkspace();initChat();
roster();
document.addEventListener('visibilitychange', () => {
  clearTimeout(refreshTimer);
  clearTimeout(usageTimer);
  if (document.hidden) {receiptPoll?.abort();return}
  refresh();
  refreshUsage();
});
refresh();
refreshUsage();
