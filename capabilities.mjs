import { spawn, execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { promisify, stripVTControlCharacters } from 'node:util';

const cli = promisify(execFile);
const opts = { windowsHide:true, timeout:30000, maxBuffer:1024*1024,
  env:{...process.env, DISABLE_AUTOUPDATER:'1',CODEBUDDY_SKIP_GIT_BASH_CHECK:'1',AGENT_DESK_MANAGED_PROVIDER:'1'} };
const effortToken = /^[a-z][a-z0-9_-]{0,31}$/;
export const parseEfforts = xs => [...new Set((Array.isArray(xs)?xs:[])
  .map(x=>typeof x==='string'?x.trim():(x?.effort ?? x?.reasoningEffort ?? x?.value ?? ''))
  .filter(x=>typeof x==='string'&&effortToken.test(x)))];
export const codexModelKey=id=>typeof id==='string'?id.replace(/^codex\//,''):id;
const workbuddyPath=()=>join(homedir(),'.codebuddy','models.json');
// Only accept IDs that can round-trip through the broker's model setting.
function workbuddyId(value){
  const id=typeof value==='string'?value.trim():'';
  return /^[a-zA-Z0-9_][a-zA-Z0-9 ._:/()-]{0,119}$/.test(id)&&!Object.hasOwn(Object.prototype,id)?id:'';
}
function workbuddyHelp(raw){
  const help=stripVTControlCharacters(raw).trim();
  const options=help.split(/\r?\n(?=[ \t]*-(?:-|\w\b))/);
  const model=options.find(s=>/^\s*(?:-\w,\s*)?--model(?=\s|=|$)/.test(s));
  // Some CLI versions print only the supported list. Never take choices from another flag.
  const section=model??(/^(?:Currently\s+supported|当前支持)/i.test(help)?options[0]:'');
  const match=/(?:Currently\s+supported(?:\s+models)?|当前支持(?:的模型)?)\s*[:：]\s*[(（]((?:[^()（）]|\([^()]*\))*)[)）]/i.exec(section)
    ?? /\(choices:\s*([^()]*)\)/i.exec(section);
  if(!match)return null;
  const ids=match[1].split(/[,，|]/).map(s=>workbuddyId(s.trim().replace(/^(['"])(.*)\1$/,'$2'))).filter(Boolean);
  return !ids.length&&match[1].trim()?null:ids;
}
function parseWorkbuddyConfig(raw){
  const config=JSON.parse(raw.replace(/^\uFEFF/,''));
  if(!config||typeof config!=='object'||Array.isArray(config)||
     (config.models!=null&&typeof config.models!=='object')||
     (config.availableModels!=null&&!Array.isArray(config.availableModels))){
    throw new TypeError('WorkBuddy 模型配置格式无效');
  }
  return config;
}
export function workbuddyOptions(config,advertised=[]){
  const local=new Map(),disabled=new Set();
  for(const item of Object.values(config.models??{})){
    const id=workbuddyId(typeof item==='string'&&Array.isArray(config.models)?item:item?.id);
    const slug=workbuddyId(item?.slug);
    if(!id&&!slug)continue;
    if(item.enabled===false||item.disabled===true||item.hidden===true||['hide','hidden'].includes(item.visibility)){
      disabled.add(id).add(slug);
      continue;
    }
    const efforts=parseEfforts(item.supported_reasoning_levels||item.reasoning?.supportedEfforts||item.supportedReasoningEfforts);
    local.set(slug||id,efforts);
    if(id&&slug&&(advertised.includes(id)||config.availableModels?.includes(id)))local.set(id,efforts);
  }
  // availableModels may reference built-ins without a corresponding local model definition.
  const visible=config.availableModels;
  const ids=Array.isArray(visible)&&visible.length?visible.map(workbuddyId):[...advertised,...local.keys()];
  const models=Object.fromEntries(ids.filter(id=>id&&!disabled.has(id)).map(id=>[id,local.get(id)??[]]));
  const filtered=Array.isArray(visible)&&visible.length>0;
  const features={};
  for(const item of Object.values(config.models??{})){
    if(!item||typeof item!=='object')continue;
    for(const key of [workbuddyId(item.id),workbuddyId(item.slug)]){
      if(!key||!Object.hasOwn(models,key))continue;
      const info={};
      if(typeof item.supportsImages==='boolean')info.images=item.supportsImages;
      if(typeof item.supportsToolCall==='boolean')info.tools=item.supportsToolCall;
      features[key]=info;
    }
  }
  return {models,features,filtered,advertisedCount:advertised.length,manualModels:!filtered&&!disabled.size};
}
export function modelAllowed(agent,value,catalog={},info={}){
  if(value===undefined||value==='')return true;
  if(typeof value!=='string'||!value.trim()||value!==value.trim()||value.startsWith('-')||value.length>120||
     !/^[a-zA-Z0-9 ._:/()-]+$/.test(value)||Object.hasOwn(Object.prototype,value))return false;
  const id=agent==='codex'?codexModelKey(value):value;
  if(!id||id.startsWith('-'))return false;
  if(Object.hasOwn(catalog,id))return true;
  if(agent==='workbuddy'){
    if(!workbuddyId(value)||info.filtered||info.manualModels===false)return false;
    return info.manualModels===true||!Object.keys(catalog).length;
  }
  return !Object.keys(catalog).length;
}
function cacheWarning(id,error){
  if(error.code!=='ENOENT')console.warn(id,'模型缓存不可用',error.code||error.name);
}
export function localCatalog() {
  const result = {codex:{},workbuddy:{},antigravity:{}};
  try {
    const dir=process.env.CODEX_HOME||join(homedir(),'.codex');
    const models=JSON.parse(readFileSync(join(dir,'models_cache.json'),'utf8')).models;
    for(const m of Object.values(models)){
      const name=codexModelKey(m.slug||m.id);
      if(name && m.visibility!=='hide' && m.enabled!==false)result.codex[name]=parseEfforts(m.supported_reasoning_levels||m.reasoning?.supportedEfforts||m.supportedReasoningEfforts);
    }
  } catch(error) { cacheWarning('codex',error); }
  try {
    result.workbuddy=workbuddyOptions(parseWorkbuddyConfig(readFileSync(workbuddyPath(),'utf8'))).models;
  } catch(error) { cacheWarning('workbuddy',error); }
  return result;
}
export function parseAgy(raw){
  const out={};
  for(const line of raw.split(/\r?\n/)){
    const m=/^([a-z0-9.-]+)\t/i.exec(line.trim());
    if(!m)continue;
    const [,name,tier]=/^(.+)-(minimal|low|medium|high|xhigh|max|ultra)$/.exec(m[1])||[null,m[1]];
    out[name]??=[];
    if(tier&&!out[name].includes(tier))out[name].push(tier);
  }
  return out;
}
export function codexRead(exe){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,['app-server','--listen','stdio://'],{...opts,stdio:'pipe'});
    const lines=createInterface({input:child.stdout});
    const calls=new Map();let id=0;
    child.stderr.resume();
    const fail=e=>{for(const c of calls.values())c.reject(e);calls.clear();reject(e)};
    const timer=setTimeout(()=>{fail(new Error('timeout'));child.kill()},30000);
    child.on('error',fail);child.stdin.on('error',fail);
    child.on('close',()=>{if(calls.size)fail(new Error('app-server closed'))});
    const send=o=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n');
    function rpc(method,params){return new Promise((resolve,reject)=>{calls.set(++id,{resolve,reject});send({id,method,params})})}
    lines.on('line',line=>{
      let msg;try{msg=JSON.parse(line)}catch(error){fail(error);return}
      const c=calls.get(msg.id);if(!c)return;
      calls.delete(msg.id);if(msg.error)c.reject(new Error(msg.error.message));else c.resolve(msg.result);
    });
    (async()=>{
      await rpc('initialize',{clientInfo:{name:'agent_desk',title:'Agent Desk',version:'2.1.0'},capabilities:{experimentalApi:true}});
      send({method:'initialized'});
      const [model,quota]=await Promise.allSettled([rpc('model/list',{limit:100}),rpc('account/rateLimits/read',{})]);
      const models={};const windows=[];
      for(const m of model.value?.data||[])if(!m.hidden&&(m.id||m.slug))models[codexModelKey(m.id||m.slug)]=parseEfforts(m.supportedReasoningEfforts||m.supported_reasoning_levels||m.reasoning?.supportedEfforts);
      for(const [group,x] of Object.entries(quota.value?.rateLimitsByLimitId||{codex:quota.value?.rateLimits})){
        for(const w of [x?.primary,x?.secondary])if(Number.isFinite(w?.usedPercent))windows.push({group,window:w.windowDurationMins===10080?'周':w.windowDurationMins? w.windowDurationMins/60+'h':'窗口',remaining:Math.max(0,Math.min(100,100-w.usedPercent)),reset:w.resetsAt?new Date(w.resetsAt*1000).toISOString():null});
      }
      resolve({models,windows,status:windows.length?'可用':/login|auth|sign in/i.test(quota.reason?.message)?'未登录':'部分能力受限'});
    })().catch(fail).finally(()=>{clearTimeout(timer);lines.close();child.stdin.end();child.kill()});
  });
}
export function createCapabilities(resolveProvider) {
  const models=localCatalog(),info={},inflight=new Map();
  let lastWorkbuddyHelp=[];
  async function check(id){
    const file=resolveProvider(id);
    const current=info[id]={status:file?'检测中':'未安装',windows:[],at:Date.now()};
    if(!file)return;
    const run=async(...args)=>(await cli(file,args,opts)).stdout.trim();
    try {
      current.version=(await run('--version')).split(/\r?\n/).at(-1).slice(0,64);
      if(id==='codex'){
        const r=await codexRead(file);
        if(Object.keys(r.models).length)models[id]=r.models;
        current.windows=r.windows;current.status=r.status;
      }else if(id==='antigravity'){
        const [catalog,quota]=await Promise.allSettled([run('models'),run('usage','--json')]);
        if(catalog.value)models[id]=parseAgy(catalog.value);
        if(quota.status==='rejected')throw quota.reason;
        const res=JSON.parse(quota.value);
        for(const g of res.command?.data?.groups||[])for(const b of g.buckets||[])if(Number.isFinite(b.remaining_fraction))
          current.windows.push({group:g.name,window:b.window,remaining:b.remaining_fraction*100,reset:b.reset_time||null});
        current.status=current.windows.length?'可用':/login|auth/i.test(res.error)?'未登录':'部分能力受限';
      }else{
        const {stdout,stderr=''}=await cli(file,['--help'],opts);
        const advertised=workbuddyHelp(stdout+'\n'+stderr);
        let config={};
        try {
          const raw=await readFile(workbuddyPath(),{encoding:'utf8',signal:AbortSignal.timeout(3000)});
          config=parseWorkbuddyConfig(raw);
        } catch(error) {
          if(error.code!=='ENOENT'){
            cacheWarning(id,error);
            current.status='部分能力受限';
            current.manualModels=false;
            current.reason='无法读取 WorkBuddy 模型配置，已保留上次列表。请检查 models.json 后重新检测。';
            current.at=Date.now();
            return;
          }
        }
        if(advertised!==null)lastWorkbuddyHelp=advertised;
        const {models:choices,...details}=workbuddyOptions(config,lastWorkbuddyHelp);
        models[id]=choices;
        Object.assign(current,details);
        const count=Object.keys(models[id]).length;
        current.status=advertised===null?'部分能力受限':'已安装 · 待实测';
        const source=advertised===null?'本次未识别 CLI 模型列表，候选可能不完整或已过期。':
          config.availableModels?.length?'已按 models.json 的 availableModels 筛选，CLI 声明 '+lastWorkbuddyHelp.length+' 个。':'';
        const tip=count>1?'账号可用性以实际调用为准。':'请在 WorkBuddy CLI 中用 /model list 核对。';
        current.reason=source+'候选模型 '+count+' 个。'+tip+'CLI 无可靠余额查询，积分按本机结算记录。请在 WorkBuddy 账户中心核实。';
      }
    }catch(e){
      current.status=/auth|login|sign.in|未登录/i.test(e.message)?'未登录':/network|connect|socket|timeout|ENOTFOUND/i.test(e.message)?'网络异常':'部分能力受限';
      current.reason=e.killed?'查询超时，稍后重新检测':'请核对客户端版本、登录与网络后重新检测';
    }
    current.at=Date.now();
  }
  function refresh(ids=Object.keys(models),force=false){
    return Promise.all(ids.map(id=>{
      if(inflight.has(id))return inflight.get(id);
      if(!force&&Date.now()-(info[id]?.at||0)<300000)return;
      const p=check(id).finally(()=>inflight.delete(id));inflight.set(id,p);return p;
    }));
  }
  return {models,info,refresh,catalog:()=>Object.fromEntries(Object.entries(models).map(([k,v])=>[k,Object.keys(v)]))};
}
