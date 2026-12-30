// Keep only public events. Never persist raw prompts, thinking blocks or raw transport frames.
export function safeText(value,limit=1600){
  const text=typeof value==='string'?value:JSON.stringify(value??'');
  return text.replace(/(127\.0\.0\.1:\d+\/)[a-f0-9]{48}/gi,'$1[已隐藏]')
    .replace(/\b(?:proxy-)?authorization["'\s:=]+(?:Bearer|Basic|Token)\s+[^"'\s,;]+/gi,'Authorization [已隐藏]')
    .replace(/(authorization|bearer|api[_-]?key|access[_-]?token|password|cookie)["'\s:=]+[^,\s"']+/gi,'$1 [已隐藏]')
    .replace(/\b(?:sk-|ghp_|gho_|eyJ)[\w.-]{16,}/g,'[已隐藏]').slice(0,limit);
}
export function publicText(text){
  return safeText(text,40000).replace(/^.*\bAGENT_(?:DONE|WAIT|MORE|HELP|BLOCKED|TEAM|EDIT|INSPECT|PASS|FIX)\b.*$/gm,'').trim();
}
export function tokens(u,agent){
  if(!u||!Number.isFinite(u.input_tokens)||!Number.isFinite(u.output_tokens))return;
  const cache=u.cached_input_tokens??u.cache_read_tokens??u.cache_read_input_tokens??0;
  const write=u.cache_creation_input_tokens??0;
  // agy CLI reports uncached input separately. Codex and CodeBuddy include hits in input.
  const input=u.input_tokens+(agent==='antigravity'?cache+write:0);
  const total=agent==='antigravity'?input+u.output_tokens:u.total_tokens??input+u.output_tokens;
  return {input,output:u.output_tokens,cache,write,total,reasoning:u.reasoning_output_tokens??u.thinking_tokens};
}
// Record only a successful result for the same tool call. Output alone is not
// proof of a check. Keep these small receipts when old progress events roll off.
export function checkRecorder(run){
  const pending=new Map();
  return event=>{
    if(!/^(?:command_execution|run_command|powershell|bash|terminal|shell|execute_command)$/i.test(event.tool)||event.ref==null)return;
    const key=event.tool+'\n'+event.ref;
    if(event.type==='tool'){
      pending.delete(key); // A reused reference must never inherit a different command.
      let command=String(event.detail||'').trim();
      if(command.startsWith('{')){
        try{const obj=JSON.parse(command);command=String(obj.CommandLine??obj.command??'').trim()}
        catch(error){if(error instanceof SyntaxError)return;throw error}
      }
      // Unwrap the shell used by Codex on Windows. Avoid matching phrases
      // inside Write-Output, heredocs, source code or comments.
      command=command.replace(/^(?:"[^"]*[\\/](?:pwsh|powershell)\.exe"|(?:pwsh|powershell)(?:\.exe)?)\s+(?:-NoProfile\s+)?-(?:Command|c)\s+/i,'')
        .replace(/^(?:bash|sh)\s+-[l]?c\s+/i,'').replace(/^(['"])(.*)\1$/s,'$2').trim();
      command=command.replace(/^(?:(?:Set-Location|cd)\s+[^;&|\n]+(?:;|&&)\s*)+/i,'')
        .replace(/^&\s+/,'').replace(/^(?:"[^"]*[\\/](node|python|npm|pnpm|yarn)(?:\.exe|\.cmd)?"|[^\s"']*[\\/](node|python|npm|pnpm|yarn)(?:\.exe|\.cmd)?)\s+/i,(_,a,b)=>(a||b)+' ');
      if(/[;\n\r|&]/.test(command.replace(/;$/,''))){
        // A batch's exit status cannot prove its earlier checks succeeded.
        // A leading, literal "node --check file.js" only suggests which new
        // artifacts we may syntax-check ourselves, never a shell command to replay.
        const targets=[];
        for(const line of command.split(/\r?\n/,13)){
          const found=/^node(?:\.exe)?[ \t]+--check[ \t]+(?:\.[\\/])?([\p{L}\d_][\p{L}\d_./\\-]*\.[cm]?js)[ \t]*$/iu.exec(line.replaceAll('\\\\','\\'));
          if(!found||found[1].length>240||found[1].split(/[\\/]/).some(v=>!v||v==='.'||v==='..'))break;
          targets.push(found[1].replaceAll('\\','/'));
        }
        if(targets.length){
          if(pending.size>=256)pending.delete(pending.keys().next().value);
          pending.set(key,{targets});
        }
        return;
      }
      if(!/^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run(?:-script)?\s+)?(?:test|build|check|lint|typecheck|verify|e2e|compile|validate)(?:[:_-][\w-]+)?|(?:npx\s+)?(?:jest|vitest|pytest|tsc|eslint|playwright\s+test)|(?:node|bun|deno)\s+(?:--test|--check|test|check)|python[\d.]*\s+-m\s+(?:pytest|unittest|compileall)|(?:node|python[\d.]*|pwsh\s+-file)\s+['"]?(?!-)[^\s;&|]*(?:test|spec|check|verify|smoke|validat|qa|build)[^\s;&|]*\.(?:[mc]?js|ts|py|ps1)['"]?|(?:cargo|go|dotnet|gradle|mvn)\s+(?:build|test|check|verify)|make(?:\s+(?:test|check|all))?|cmake\s+--build)(?=\s|;?$)/i.test(command))return;
      if(pending.size>=256)pending.delete(pending.keys().next().value);
      pending.set(key,safeText(command,340));
      return;
    }
    if(!['result','toolError'].includes(event.type))return;
    const command=pending.get(key);pending.delete(key);
    if(!command||event.type!=='result'||(event.exitCode!==undefined&&event.exitCode!==0))return;
    if(command.targets){
      if(event.exitCode===0)run.syntaxTargets=[...new Set([...(run.syntaxTargets||[]),...command.targets])].slice(-24);
      return;
    }
    run.checks=[...(run.checks||[]).slice(-11),{command,exitCode:event.exitCode,detail:safeText(event.detail??'',480),at:Date.now()}];
  };
}
export function streamReader(agent,emit){
  const meta={},names=new Map(),seen=new Set();
  function tool(id,name,input){
    if(id&&seen.has(id))return;
    if(id){seen.add(id);names.set(id,name)}
    emit({type:'tool',tool:name,ref:id,detail:safeText(input)});
  }
  function result(id,data,failed,exitCode){
    if(failed)meta.lastToolError=safeText(data,400);
    emit({type:failed?'toolError':'result',ref:id,tool:names.get(id)||'工具',detail:safeText(data),...(exitCode!==undefined?{exitCode}:{})});
  }
  function usage(u){const v=tokens(u,agent);if(v){meta.usage=v;emit({type:'usage',usage:v})}}
  function text(s){if(s)emit({type:'text',detail:safeText(s,4000)})}
  function consume(e){
    if(agent==='codex'){
      const i=e.item;
      if(e.thread_id)meta.sessionId=e.thread_id;
      if(e.type==='turn.completed'){usage(e.usage);meta.completed=true}
      if(e.type==='turn.failed')meta.error=safeText(e.error?.message);
      if(!i)return;
      const done=e.type==='item.completed';
      if(i.type==='agent_message'&&done){meta.text=i.text;text(i.text)}
      if(i.type==='todo_list')emit({type:'plan',detail:safeText(i.items)});
      if(i.type==='reasoning'&&typeof i.summary==='string')emit({type:'summary',detail:safeText(i.summary)});
      if(['command_execution','file_change','web_search','mcp_tool_call','dynamic_tool_call','image_generation','image_generation_call'].includes(i.type)){
        tool(i.id,i.tool||i.type,i.command??i.changes??i.query??i.arguments);
        if(done){
          const failed=Boolean(i.error)||['failed','cancelled','canceled','denied','declined','incomplete'].includes(i.status)||
            (i.type==='command_execution'&&i.exit_code!==0);
          if(i.type.startsWith('image_generation')&&!failed)meta.imageTool=true;
          const detail=i.type.startsWith('image_generation')?i.error||i.status||'图片工具响应已收到':i.aggregated_output||i.result||i.error||i.changes||i.status||'已结束';
          result(i.id,detail,failed,i.exit_code);
        }
      }
    }else if(agent==='antigravity'){
      const s=e.step_update,r=e.result;
      if(e.conversation_id)meta.sessionId=e.conversation_id;
      if(s?.step_type==='agent_response')text(s.text_delta);
      if(s?.step_type==='tool'){
        const id=String(s.step_index),info=s.tool_info||{};
        tool(id,info.name||s.tool_name||'工具',info.parameters);
        if(['DONE','ERROR'].includes(s.state))result(id,info.output,s.state==='ERROR');
      }
      if(e.event==='result'&&r){
        meta.sessionId=r.conversation_id||meta.sessionId;meta.text=r.response;meta.completed=r.status==='SUCCESS';
        if(!meta.completed)meta.error=safeText(r.error||r.status);
        usage(r.usage);meta.turns=r.num_turns;
      }
    }else{
      if(e.session_id)meta.sessionId=e.session_id;
      if(e.type==='assistant'||(e.type==='message'&&e.role==='assistant')){
        const name=e.providerData?.model??e.message?.model??e.model;
        if(typeof name==='string'&&name.trim())meta.model=safeText(name.trim(),180);
      }
      if(e.type==='stream_event'&&e.event?.delta?.type==='text_delta'){meta.stream=true;text(e.event.delta.text)}
      if(['assistant','user'].includes(e.type)&&Array.isArray(e.message?.content))for(const b of e.message.content){
        if(b.type==='tool_use')tool(b.id,b.name,b.input?.command??b.input?.file_path??b.input);
        if(b.type==='tool_result')result(b.tool_use_id,b.content,b.is_error);
        if(e.type==='assistant'&&b.type==='text'&&!meta.stream)text(b.text);
      }
      if(e.type==='result'){
        if(!meta.model&&typeof e.model==='string'&&e.model.trim())meta.model=safeText(e.model.trim(),180);
        meta.completed=!e.is_error;meta.text=e.result;meta.turns=e.num_turns;
        if(e.is_error)meta.error=safeText(e.result);
        if(e.permission_denials?.length)meta.denied=e.permission_denials.map(d=>d.tool_name).join('、');
        if(e.permission_denials?.length)emit({type:'permission',detail:'权限不足 · '+e.permission_denials.map(d=>d.tool_name).join('、')});
        usage(e.usage);
      }
    }
  }
  return {meta,consume};
}
export function classify(error){
  const s=String(error);
  if(/runtime provisioning|refusing helper fallback|provisioning service/i.test(s))return '运行时不可用 · Windows 沙箱未能启动，仍可使用协作台内置的资料读取';
  if(/approval request failed|approval denied|审批失败/i.test(s))return '等待授权 · 客户端审批未通过，请确认项目范围及原生沙箱状态';
  if(/model[_ -]?(?:not.found|unavailable|not.supported)|(?:invalid|unknown|unsupported) model|model[^\n]{0,95}?(?:not available|disabled|not allowed|not accessible|not authorized|not permitted)|模型.{0,60}(?:不支持|不可用|无权|未开通|无权限|不存在)/i.test(s))return '模型不可用 · 请核对模型 ID 和账号支持范围，或切换其他模型';
  if(/unauth|sign.in|login|authenticat|未登录|登录失效/i.test(s))return '未登录 · 在官方 CLI 登录后继续';
  if(/quota|rate.limit|429|insufficient.credit|额度不足/i.test(s))return '额度不足 · 请核对官方窗口或积分';
  if(/permission|denied|sandbox|授权|权限/i.test(s))return '等待授权 · 检查项目范围或客户端权限';
  if(/network|connection|timed out|socket|ENOTFOUND|超时/i.test(s))return '网络异常或超时 · 检查连接后继续';
  if(/model|effort|模型/i.test(s))return '模型或推理档位不可用 · 请重新检测';
  return '执行失败 · 请检查 CLI 版本与运行日志';
}
