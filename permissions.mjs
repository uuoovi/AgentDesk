import { randomUUID } from 'node:crypto';
import { safeText } from './events.mjs';
import {execFile,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const runner=fileURLToPath(new URL('./AgentRun.exe',import.meta.url));
export function spawnClient(file,args,options){
  return process.platform==='win32'?spawn(runner,[file,...args],options):spawn(file,args,options);
}

// On Windows the wrapper owns a non-inheritable kill-on-close job. Terminate
// only our own child handle, never a name or an enumerated system-wide PID.
export function stopClient(child){
  if(!child.pid||child.exitCode!==null||child.signalCode!==null)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    function finish(error){
      clearTimeout(timer);
      child.removeListener('exit',exited);child.removeListener('error',finish);
      if(error)reject(error);else resolve();
    }
    const exited=()=>finish();
    const timer=setTimeout(()=>finish(Error('等待客户端停止超时，请核对运行记录。')),5000);
    child.once('exit',exited);child.once('error',finish);
    if(!child.kill()&&child.exitCode===null&&child.signalCode===null)finish(Error('未能停止本次客户端，请核对运行记录。'));
  });
}

// Decisions live only in this server instance. The caller executes its own tool,
// never a command supplied by the browser. No approval persists into a retry.
export function reviewable(value){
  return typeof value==='string' && value.length<=4096 && value.trim().length>0 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(value) &&
    safeText(value,4096)===value;
}
export function createInbox(ttl=180000){
  const pending=new Map();
  const list=()=>[...pending.values()].map(({item})=>({...item}));
  async function request({taskId,agent,workspace,action,kind},signal,onDenied){
    const reject=reason=>{onDenied?.(reason);return false};
    if(!taskId||!workspace||!agent||!signal)return reject('授权缺少任务或项目范围。');
    if(signal.aborted)return reject('本次操作已取消。');
    if(!reviewable(action))return reject('授权内容无法安全完整展示，未放行。');
    if(pending.size>=12)return reject('授权队列已满，请处理已有请求后再试。');
    const item=Object.freeze({id:randomUUID(),taskId,agent,workspace,kind,action,expiresAt:Date.now()+ttl});
    const decision=await new Promise(resolve=>{
      const cancel=()=>finish(false,'本次操作已取消。');
      const timer=setTimeout(()=>finish(false,'授权超时，未自动允许。'),ttl);
      function finish(allowed,reason){
        if(!pending.delete(item.id))return;
        clearTimeout(timer);signal.removeEventListener('abort',cancel);
        if(signal.aborted)return resolve('本次操作已取消。');
        if(Date.now()>=item.expiresAt)return resolve('授权超时，未自动允许。');
        resolve(allowed===true?null:reason||'用户拒绝了这次操作。');
      }
      pending.set(item.id,{item,finish});
      signal.addEventListener('abort',cancel,{once:true});
    });
    return decision===null?true:reject(decision);
  }
  function resolve({id,taskId,allow}={}){
    const row=pending.get(id);
    if(!row||row.item.taskId!==taskId||typeof allow!=='boolean')throw Error('授权已失效或与当前任务不匹配，请刷新。');
    if(Date.now()>=row.item.expiresAt){row.finish(false);throw Error('授权超时，本次未放行。')}
    row.finish(allow);
    return {ok:true};
  }
  return {request,list,resolve,close(){for(const row of pending.values())row.finish(false,'授权服务已关闭，操作已取消。')}};
}

// Probe the official sandbox with the same permission profile. Never turn an
// authorization refusal into a different policy, and never replay a paid turn.
export async function chooseCodexSandbox(probe,writable,emit){
  const profile=writable===true?':workspace':':read-only';
  const primary=await probe('default',profile);
  if(primary.ok)return;
  if(!/app runtime provisioning service is unavailable/i.test(primary.reason)||
     /\b(?:forbidden|blocked|denied|disallowed|administrator)\b/i.test(primary.reason)){
    emit({type:'warning',detail:'未能确认默认沙箱，保留客户端权限策略。'+safeText(primary.reason,260)});
    return;
  }
  const verified=await probe('mxc',profile);
  if(verified.ok){
    emit({type:'progress',detail:'已通过 Windows MXC 沙箱自检 · '+(writable===true?'工作区写入与原生审批':'只读')});
    return 'mxc';
  }
  emit({type:'warning',detail:'Windows 默认运行时不可用，MXC 自检未通过。保留原权限，可使用协作台受控文件工具。'+safeText(verified.reason,240)});
}
const sandboxCache=new Map();
export async function detectCodexSandbox(file,cwd,env,writable,signal,emit){
  if(process.platform!=='win32')return;
  const key=JSON.stringify([file,cwd,writable===true]);
  const saved=sandboxCache.get(key);
  if(saved?.expires>Date.now()){
    if(saved.mode==='mxc')emit({type:'progress',detail:'Windows MXC 沙箱 · '+(writable===true?'工作区写入与原生审批':'只读')});
    return saved.mode;
  }
  const probe=(mode,profile)=>new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const marker='DESK_OK_'+randomUUID();
    const args=[...(mode==='mxc'?['-c','windows.sandbox=mxc']:[]),'sandbox','--include-managed-config','--permission-profile',profile,
      '--',join(env.SystemRoot||'C:\\Windows','System32','cmd.exe'),'/d','/c','echo',marker];
    execFile(file,args,{windowsHide:true,cwd,env,signal,timeout:8000,maxBuffer:65536},(error,out,err)=>{
      if(signal.aborted){reject(signal.reason);return}
      resolve({ok:!error&&out.trim()===marker,reason:err?.trim()||error?.code?.toString()||'未收到有效回显'});
    });
  });
  let verified=true;
  const mode=await chooseCodexSandbox(probe,writable,e=>{if(e.type==='warning')verified=false;emit(e)});
  if(verified){
    if(sandboxCache.size>=48)sandboxCache.delete(sandboxCache.keys().next().value);
    sandboxCache.set(key,{mode,expires:Date.now()+300000});
  }
  return mode;
}
