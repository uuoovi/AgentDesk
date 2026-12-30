import { safeText } from './events.mjs';
import { createInterface } from 'node:readline';
import { reviewable, spawnClient, stopClient } from './permissions.mjs';

export function chooseMode(session,writable){
  const modes=new Set((session.modes?.availableModes??[]).map(x=>x.id));
  const mode=(writable===true?['auto','accept-edits']:['plan']).find(id=>modes.has(id));
  if(!mode)throw Error(writable===true?'当前客户端未声明可用的审查模式。':'当前客户端未声明只读计划模式，已停止请求。');
  return mode;
}

export async function decidePermission(params,sessionId,writable,requestPermission,onDenied){
  const cancel=reason=>{onDenied?.(reason);return {outcome:'cancelled'}};
  if(!sessionId||params?.sessionId!==sessionId)return cancel('授权与当前会话不匹配。');
  if(writable!==true)return cancel('本次为只读任务，不能批准额外操作。');
  if(typeof requestPermission!=='function'||!Array.isArray(params.options))return cancel('本次请求没有可用的单次授权入口。');
  const once=kind=>params.options.filter(o=>o?.kind===kind&&typeof o.optionId==='string'&&o.optionId.length>0);
  const allow=once('allow_once'),reject=once('reject_once');
  if(allow.length!==1||params.options.filter(o=>o?.optionId===allow[0].optionId).length!==1)return cancel('客户端没有提供唯一的单次允许选项。');
  const {rawInput,kind}=params.toolCall??{};
  if(!rawInput||typeof rawInput!=='object'||Array.isArray(rawInput)||!Object.keys(rawInput).length)return cancel('缺少明确的工具参数，未放行。');
  let action;
  if(kind==='execute'){
    const command=rawInput.CommandLine??rawInput.command;
    if(!reviewable(command))return cancel('命令无法安全完整展示，未放行。');
    const rest=Object.fromEntries(Object.entries(rawInput).filter(([k])=>!['WaitMsBeforeAsync','toolSummary',rawInput.CommandLine!=null?'CommandLine':'command'].includes(k)));
    action=command+(Object.keys(rest).length?'\n\n其他参数\n'+JSON.stringify(rest,null,2):'');
  }else if(['read','edit','move','delete','search','fetch'].includes(kind)){
    action=JSON.stringify(rawInput,null,2);
  }
  if(!reviewable(action))return cancel('操作类型不支持或内容无法安全完整展示。');
  const approved=await requestPermission({action,kind});
  const selected=approved===true?allow:reject;
  if(selected.length!==1||params.options.filter(o=>o?.optionId===selected[0].optionId).length!==1)return cancel('没有唯一可用的单次授权选项。');
  return {outcome:'selected',optionId:selected[0].optionId};
}


export function toolEvent(update){
  const ref=update.toolCallId;
  const executing=update.kind==='execute';
  const raw=update.rawOutput;
  const code=raw?.exit_code??raw?.exitCode;
  const exitCode=Number.isInteger(code)?code:undefined;
  const failed=['failed','cancelled','canceled','denied'].includes(update.status)||(exitCode!==undefined&&exitCode!==0);
  const type=failed?'toolError':update.status==='completed'?'result':'tool';
  if(!executing)return {type,ref,tool:safeText(update.title||update.kind||'工具',320),detail:update.status};
  const command=update.rawInput?.CommandLine??update.rawInput?.command;
  const detail=type==='tool'?(typeof command==='string'?command:'等待命令详情'):
    (typeof raw?.output==='string'?raw.output:raw?.error??update.status);
  return {type,ref,tool:'run_command',detail:safeText(detail,1400),...(exitCode!==undefined?{exitCode}:{})};
}

// Separate inactivity from total runtime. A heartbeat alone cannot extend a job.
export function acpDeadline(parent,idleMs,maxMs){
  parent.throwIfAborted();
  const stop=new AbortController(),signal=AbortSignal.any([parent,stop.signal]);
  let idle,closed=false;
  const total=setTimeout(()=>stop.abort(Error('ACP 已达到本轮总时限，可在本任务继续。')),maxMs);
  function reset(){
    clearTimeout(idle);
    idle=setTimeout(()=>stop.abort(Error('ACP 无新增操作或答复，已超时。可在本任务继续。')),idleMs);
  }
  function close(){
    closed=true;
    clearTimeout(idle);clearTimeout(total);
    signal.removeEventListener('abort',close);
  }
  function note(event){
    if(!closed&&(['tool','result','toolError','permission'].includes(event.type)||
       event.type==='progress'&&event.moduleBytes>0||
       event.type==='text'&&event.detail?.trim()))reset();
  }
  reset();
  signal.addEventListener('abort',close,{once:true});
  return {signal,note,close};
}

export async function gravityAttachmentReply(executable, cwd, prompt, images, signal, env, writable = false, {model,effort,requestPermission,fileSubmission=false,onEvent=()=>{}}={}) {
  signal.throwIfAborted();
  const child=spawnClient(executable,['acp','--sandbox'],{cwd,env,windowsHide:true,stdio:'pipe'});
  const closed=new Promise(resolve=>child.once('close',resolve));
  let diagnostics='';
  child.stderr.setEncoding('utf8').on('data',chunk=>{diagnostics=(diagnostics+chunk).slice(-800)});
  const lines = createInterface({ input: child.stdout });
  const requests = new Map();
  let next = 0;
  const text = [];
  const submit=writable===true&&fileSubmission===true;
  let bytes=0,chars=0,lastProgress=0;
  const life=new AbortController();
  const scope=AbortSignal.any([life.signal,signal]);
  let denied='',sessionId,failure;
  const fail = (error) => {
    failure??=error; life.abort();
    for (const { reject } of requests.values()) reject(error);
    requests.clear();
  };
  let stopping;
  const terminate=()=>stopping??=stopClient(child);
  const abort=()=>{
    // Request job cancellation synchronously. The same promise is awaited below.
    terminate();
    fail(signal.reason);
  };
  signal.addEventListener('abort',abort,{once:true});
  child.on('error', fail);
  child.on('close',code=>fail(new Error('反重力会话提前结束，退出码 '+code+(diagnostics?' · '+safeText(diagnostics,350):''))));
  child.stdin.on('error', fail);
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const call = (method, params) => new Promise((resolve, reject) => {
    if(failure)return reject(failure);
    const id = ++next;
    requests.set(id, { resolve, reject });
    send({ id, method, params });
  });
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch (error) { fail(error);return; }
    if (message.method === 'session/update') {
      const update = message.params?.update;
      if(update?.sessionUpdate==='agent_message_chunk'&&update.content?.type==='text'){
        const chunk=update.content.text;
        if(typeof chunk!=='string')return fail(Error('反重力返回了无效的文本片段。'));
        if(!submit){text.push(chunk);onEvent({type:'text',detail:chunk});return}
        bytes+=Buffer.byteLength(chunk);
        if(bytes>2*1024*1024)return fail(Error('单轮模块交付内容过长，请拆分模块。'));
        text.push(chunk);chars+=chunk.length;
        if(chunk.trim()&&Date.now()-lastProgress>=2000){
          lastProgress=Date.now();
          onEvent({type:'progress',moduleBytes:bytes,moduleChars:chars,detail:'正在接收模块代码 · 已收到 '+chars.toLocaleString('zh-CN')+' 字符'});
        }
      }
      if(['tool_call','tool_call_update'].includes(update?.sessionUpdate))onEvent(toolEvent(update));
    } else if (message.method && message.id !== undefined) {
      if (message.method === 'session/request_permission') {
        let reason='';
        const note=message=>{reason||=message};
        const ask=requestPermission?async descriptor=>{
          onEvent({type:'permission',detail:'等待本机单次确认 · '+descriptor.kind});
          return requestPermission(descriptor,scope,note);
        }:undefined;
        void decidePermission(message.params,sessionId,writable,ask,note).then(outcome=>{
          if(scope.aborted)return;
          const ok=outcome.outcome==='selected'&&message.params.options.some(o=>o.kind==='allow_once'&&o.optionId===outcome.optionId);
          if(!ok)denied=reason||'本次操作未获授权。';
          onEvent({type:'permission',detail:ok?'已允许本次操作':denied});
          send({id:message.id,result:{outcome}});
        }).catch(fail);
      }
      else send({ id: message.id, error: { code: -32601, message: 'Unsupported operation' } });
    } else if (requests.has(message.id)) {
      const { resolve, reject } = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) reject(new Error(`反重力会话请求失败：${safeText(message.error.message)}`));
      else resolve(message.result);
    }
  });
  try {
    const initialize = await call('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (images.length && !initialize?.agentCapabilities?.promptCapabilities?.image) throw new Error('反重力的当前客户端未声明支持图片。');
    const session = await call('session/new', { cwd, mcpServers: [] });
    sessionId=session.sessionId;
    // ACP advertises both supported values and the selected value per session.
    const applied=await configureAcp(session,call,{model,effort});
    const mode=chooseMode(session,writable);
    if(session.modes.currentModeId!==mode)await call('session/set_mode',{sessionId,modeId:mode});
    onEvent({type:'progress',detail:'原生沙箱 · '+(mode==='auto'?'自动审查':mode==='plan'?'只读计划':'编辑确认')});
    const result=await call('session/prompt', { sessionId: session.sessionId, prompt: [{ type: 'text', text: prompt },
      ...images.map(({ mime, bytes }) => ({ type: 'image', mimeType: mime, data: bytes.toString('base64') }))] });
    signal.throwIfAborted();
    const answer=text.join('').trim();
    if(denied)throw Object.assign(Error('未获授权 · '+denied),{code:'DESK_ACCESS_DENIED'});
    if (!answer) throw new Error('反重力没有返回可读答复。');
    if(result.stopReason!=='end_turn')throw new Error('ACP 未完成：'+result.stopReason);
    const framed=submit&&/^\s*AGENT_(?:PATCH|FILE|WITH|END_PATCH|END_FILE)\b/m.test(answer);
    return {text:framed?'已收到模块内容，待校验。':safeText(answer,40000),
      ...(submit?{moduleResponse:answer}:{}),sessionId:session.sessionId,finished:true,...applied};
  } catch(error){
    life.abort();
    try{await terminate()}
    catch(cleanup){throw Object.assign(new Error(error.message+' · '+cleanup.message,{cause:error}),{sessionId})}
    if(denied&&!signal.aborted&&error.code!=='DESK_ACCESS_DENIED')throw Object.assign(Error('未获授权 · '+denied,{cause:error}),{code:'DESK_ACCESS_DENIED',sessionId});
    throw Object.assign(error,{sessionId});
  } finally {
    signal.removeEventListener('abort',abort);
    life.abort();
    lines.close();
    child.stdin.end();
    if(!stopping&&child.exitCode===null&&child.signalCode===null)await terminate();
    let timer;
    try{
      await Promise.race([closed,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Object.assign(Error('等待反重力释放工作副本超时。'),{sessionId})),5000);
      })]);
    }finally{clearTimeout(timer)}
  }
}

export async function configureAcp(session,call,{model,effort}){
  let config=session.configOptions??[];
  const field=id=>config.find(o=>o.id===id);
  for(const [configId,value] of [['model',model],['thought_level',effort]]){
    if(!value||field(configId)?.currentValue===value)continue;
    if(!field(configId)?.options?.some(o=>o.value===value))
      throw new Error('附件会话不支持 '+configId+' = '+value+'，请检查模型或改用官方默认。');
    const updated=await call('session/set_config_option',{sessionId:session.sessionId,configId,value});
    config=updated?.configOptions??[];
    if(field(configId)?.currentValue!==value)throw new Error('附件会话未确认 '+configId+' 设置，已停止发送。');
  }
  const selected=field('model')?.currentValue;
  if(model&&selected!==model)throw new Error('附件模型与请求不一致，已停止发送。');
  return {model:selected,actualEffort:field('thought_level')?.currentValue};
}
