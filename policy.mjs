import {codexModelKey,modelAllowed} from './capabilities.mjs';
export function category(prompt) {
  if(/开发|编程|代码|工程|debug|构建|测试|修复|脚本|应用|网页/i.test(prompt))return '工程';
  if(/设计|排版|海报|图标|界面|视觉|UI\b/i.test(prompt))return '设计';
  if(/排查|诊断|本机|网络故障/.test(prompt))return '诊断';
  if(/调研|搜索|检索|联网|资料|查找|调查/.test(prompt))return '检索';
  if(/文件|生成|保存|写入|修改/.test(prompt))return '文件';
  return '问答';
}
export function choose(input,allowed,history,info,enabled){
  const kind=category(input.prompt);
  const strategy=input.strategy||'balanced';
  if(!['balanced','quality','economy'].includes(strategy))throw new Error('无效调度策略');
  const factors={codex:/工程|文件|诊断/,antigravity:/设计|检索/,workbuddy:/问答|检索/};
  const hasUI=/设计|视觉|界面|图表|排版|UI\b/i.test(input.prompt);
  const complex=input.goal==='project'||/多模块|独立复核|跨端联调|前后端联调|并行开发|分工协作|多人协作/.test(input.prompt);
  const requested=mentions(input.prompt);
  checkMentions(input.prompt,allowed);
  let modelHint='';
  const valid=allowed.filter(a=>{
    const model=a==='codex'?codexModelKey(input.config?.models?.[a]):input.config?.models?.[a],catalog=info[a]?.models;
    const explain=a==='workbuddy'&&(allowed.length===1||requested.includes(a));
    if(model&&(!modelAllowed(a,model,catalog,info[a])||(info[a]?.status==='模型不可用'&&info[a].failedModel===model))){
      if(explain)modelHint=info[a]?.failedModel===model?'所选 WorkBuddy 模型上次被拒绝，请换模型或重新检测。':'此 WorkBuddy 模型不在允许列表。请在 CLI 用 /model list 核对后重新检测，或使用官方默认。';
      return false;
    }
    const levels=catalog&&Object.hasOwn(catalog,model)?catalog[model]:undefined;
    if(input.config?.efforts?.[a]&&levels&&!levels.includes(input.config.efforts[a])){
      if(explain)modelHint='WorkBuddy 当前模型未声明所选推理强度。请改用官方默认档位或选择已支持的档位。';
      return false;
    }
    return !['未登录','网络异常','未安装','额度不足','执行失败'].includes(info[a]?.status);
  });
  const scores=valid.map(a=>{
    const sample=history.filter(t=>t.kind===kind&&t.agents[0]===a&&['failed','blocked','done'].includes(t.status));
    const avg=k=>sample.reduce((s,x)=>s+(x[k]||0),0)/Math.max(1,sample.length);
    const rate=(1+sample.filter(x=>x.status==='done').length)/(2+sample.length);
    const windows=(info[a]?.windows||[]).filter(x=>!x.reset||Date.parse(x.reset)>Date.now());
    const model=input.config?.models?.[a];
    const related=a==='antigravity'&&model?windows.filter(w=>/^gemini/.test(model)?/Gemini/.test(w.group):/Claude/.test(w.group)):windows;
    const min=Math.min(100,...related.map(w=>w.remaining));
    const weight=strategy==='economy'?2:strategy==='quality'?0.25:1;
    let score=Number(factors[a].test(kind))*5+rate*2+Number(info[a]?.status==='可用');
    if(hasUI&&a==='antigravity')score+=kind==='工程'?1.5:3;
    if(a==='codex'&&complex)score+=1;
    const observed=info[a]?.tools||[];
    if(observed.some(tool=>kind==='检索'?/search|fetch|browse/i.test(tool):/write|edit|command|powershell|read/i.test(tool)))score+=0.3;
    if(kind==='检索'&&a==='workbuddy'&&!input.network)score-=4;
    if(min<10)score-=weight*(min===0?10:2);
    score-=weight*(Math.min(1,avg('elapsed')/300000)+Math.min(1,avg('tokens')/100000));
    return {a,score,eligible:min>0};
  }).filter(x=>x.eligible).sort((a,b)=>b.score-a.score);
  if(!scores.length)throw new Error('范围内没有可用助手，'+(modelHint||'请检测客户端并检查额度。'));
  if(input.goal==='project'&&!input.deskReview&&!requested.length){
    scores.sort((x,y)=>Number(input.config?.access?.[x.a]==='read')-Number(input.config?.access?.[y.a]==='read'));
  }
  if(requested.length){
    if(requested.some(a=>!scores.some(x=>x.a===a)))throw Error('点名的助手暂不可用，'+(modelHint||'请核对登录、模型、强度和剩余额度。'));
    if(requested.length>1&&!enabled)throw Error('点名多位助手需要打开自动协作。');
    if(requested.length>1&&!input.deskReview&&input.goal==='answer')throw Error('直接回答只能点名一位助手。');
    return {kind,strategy,reviewOnly:false,agents:requested,reason:'按点名顺序执行，仅使用 '+requested.join('、')+'。'};
  }
  if(input.deskReview){
    const multiple=strategy==='quality'||/多(?:个|种|方)?(?:角度|视角|方面|助手|人)|不同(?:的)?(?:角度|视角|方面)|三个|三位|三方|三人|分工|协同|团队|并行|一起|分别|交叉复核|各自|multiple perspectives|in parallel/i.test(input.prompt);
    const n=enabled&&strategy!=='economy'&&multiple?Math.min(scores.length,1+(input.config?.maxAuto??2)):1;
    return {kind,strategy,agents:scores.slice(0,n).map(x=>x.a),reviewOnly:true,reason:(n===1?'单人核对，减少重复调用。':'')+'只读评估协作台，按角色提供源码节选，本机汇总。'};
  }
  const reviewOnly=complex&&input.goal==='project'&&strategy==='balanced'&&!/多模块|跨端|前后端|独立设计|并行开发/.test(input.prompt);
  const count=Math.min(scores.length,!enabled||!complex||input.goal==='answer'?1:strategy==='economy'?1:reviewOnly?2:strategy==='quality'||hasUI&&kind==='工程'?3:2);
  return {kind,strategy,reviewOnly:reviewOnly&&count>1,agents:scores.slice(0,count).map(x=>x.a),reason:kind+' · '+(count===1?'优先单人完成':reviewOnly?'主助手先实施，另一位只负责验收，节省重复规划':'安排互补分工')+'，综合能力、可用性、额度和同类任务记录估计'};
}
export function mentions(text){
  return [...new Set(Array.from(text.matchAll(/(?<![\w.+-])@(codex|workbuddy|antigravity|反重力)(?![a-z0-9_])/gi),
     ([,name])=>name==='反重力'?'antigravity':name.toLowerCase()))];
}
export function checkMentions(text,roster){
  if(mentions(text).some(name=>!roster.includes(name)))throw new Error('@ 点名超出本次成员范围。请调整成员或另建任务。');
}
export function inside(current,agent){
  return current.agents.includes(agent)&&(!current.allowed||current.allowed.includes(agent));
}
