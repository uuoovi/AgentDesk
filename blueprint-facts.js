// Data-only projection of a single, already loaded Agent Desk task.
(function(root){
  'use strict';
  const agents=new Set(['codex','antigravity','workbuddy']);
  const rows=value=>Array.isArray(value)?value:[];
  const natural=n=>Number.isSafeInteger(n)&&n>=0;
  const time=value=>{
    if(natural(value))return value;
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return null;
    const n=Date.parse(value);
    return natural(n)?n:null;
  };
  const labels={
    queued:'已排队',pending:'等待执行',running:'执行中',permission:'等待授权',waiting:'等待补充',
    pausing:'正在暂停',paused:'已暂停',blocked:'受阻',failed:'执行失败',stopped:'已停止',
    ready:'已提交，待合并',saved:'已暂存，待核对',reviewed:'已核对，无需修改',merged:'已合并',
    accepted:'人工验收通过',ended:'执行结束，未验收',review:'等待复核',unknown:'证据不足'
  };
  const eventLabels={tool:'调用工具',result:'收到工具回执',toolError:'工具失败',plan:'收到执行计划',
    permission:'收到权限回执',warning:'收到提示',usage:'收到用量回执',moduleReceipt:'文件已接收并回读',
    progress:'收到进度回执',inputs:'读取资料',artifacts:'成果回读'};
  const toolLabels={command_execution:'执行命令',run_command:'执行命令',file_change:'文件变更',
    web_search:'联网检索',Read:'读取文件',Write:'写入文件',Edit:'编辑文件',WebSearch:'联网检索',WebFetch:'读取网页'};
  const toolTypes=new Set(['tool','result','toolError']);
  const secret=/(?:\b(?:sk-|gh[pousr]_|github_pat_|eyJ|AKIA|xox[baprs]-)[\w.-]{8,}|(?:authorization|bearer|basic|password|passwd|api[_-]?key|secret|token|session[_-]?id|cookie|credential|private[_-]?key|密码|令牌|密钥|口令)["'\s:=]+[\S]|BEGIN [A-Z ]*PRIVATE KEY|(?:https?|file):\/\/|[a-z]:[\\/]|[\\/]{2}|[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069])/iu;
  const identifier=s=>typeof s==='string'&&s.length<=160&&/^[\p{L}\p{N}_.:+-]+$/u.test(s)&&!secret.test(s)?s:null;
  function title(s){
    if(typeof s!=='string'||s.length>1024||secret.test(s)||/[<>]/.test(s)||
       /(?:^|\s)(?:~?\/|~\\)|(?:reasoning|thinking|思考过程|内部思考)\s*[:：]/iu.test(s))return '';
    const value=s.trim();
    return value.length>90?value.slice(0,89)+'…':value;
  }
  function pathName(s){
    if(typeof s!=='string'||!s||s.length>256||secret.test(s)||/[:*?"<>|]/.test(s))return null;
    const value=s.replaceAll('\\','/');
    if(value.split('/').some(part=>!part||part.startsWith('.')||/[. ]$/.test(part)||
      /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)||
      /^(?:~|node_modules|(?:credentials?|secrets?)(?:\.json)?|auth\.json|id_(?:rsa|ed25519|ecdsa|dsa)|.*\.(?:pem|pfx|p12|kdbx|key))$/i.test(part)))return null;
    return value;
  }
  function fileList(values,warn){
    const files=new Set();
    for(const raw of rows(values)){
      const file=pathName(raw);
      if(!file)warn('部分路径敏感或无法核实，已省略。');
      else files.add(file);
    }
    return [...files];
  }
  function memberMap(values,warn){
    const map=new Map();
    for(const m of rows(values)){
      if(!agents.has(m?.agent)){warn('有无法识别的成员。');continue}
      if(map.has(m.agent)){
        map.set(m.agent,null);warn('同一成员存在多份分工记录，无法唯一定位。');
      }else map.set(m.agent,m);
    }
    return map;
  }
  // Same receipt semantics as measureTeam: only separately reconciled nested usage is additive.
  function receipt(run){
    let total=run.usage?.total;
    const nested=run.nestedUsage;
    const known=natural(total);
    const counted=nested?.included===true&&natural(nested.count)&&natural(nested.total);
    const partial=!!run.partialLedger||!!nested&&!counted||natural(run.meterTotal)&&run.meterTotal!==total;
    if(known&&counted)total+=nested.total;
    const workbuddy=run.agent==='workbuddy';
    const credits=workbuddy&&Number.isFinite(run.credits)&&run.credits>=0?run.credits:null;
    const meter={credits,creditsKnown:Number(credits!==null),creditsMissing:Number(workbuddy&&credits===null)};
    if(!natural(total))return {...meter,total:null,known:0,missing:1,calls:1,complete:false};
    return {...meter,total,known:1,missing:0,calls:1,complete:!partial};
  }
  function usage(runs){
    let total=0,known=0,credits=0,creditsKnown=0,creditsMissing=0;
    for(const {usage:u} of runs){
      total+=u.total??0;known+=u.known;
      credits+=u.credits??0;creditsKnown+=u.creditsKnown;creditsMissing+=u.creditsMissing;
    }
    return {total:known&&natural(total)?total:null,known,missing:runs.length-known,calls:runs.length,
      credits:creditsKnown&&Number.isFinite(credits)?credits:null,creditsKnown,creditsMissing,
      complete:!!runs.length&&natural(total)&&runs.every(r=>r.usage.complete)};
  }
  function span(runs){
    const valid=runs.filter(r=>r.elapsed!=null).sort((a,b)=>a.started-b.started);
    let end=0,elapsed=0;
    for(const r of valid){
      const stop=r.started+r.elapsed;
      elapsed+=Math.max(0,stop-Math.max(r.started,end));end=Math.max(end,stop);
    }
    const full=valid.length>0&&valid.length===runs.length;
    return {started:valid[0]?.started??runs.find(r=>r.started!=null)?.started??null,
      ended:full&&runs.every(r=>r.ended!=null)?end:null,elapsed:full?elapsed:null};
  }
  function action(type,tool,failed,chars){
    const name=Object.hasOwn(toolLabels,tool)?toolLabels[tool]:tool||'工具';
    if(failed)return name+'失败';
    if(type==='tool')return '调用 '+name;
    if(type==='result')return '已收到'+name+'回执';
    if(type==='progress'&&natural(chars))return '已接收 '+chars.toLocaleString('zh-CN')+' 字符';
    return eventLabels[type];
  }
  const commandTool=/^(?:command_execution|run_command|powershell|bash|terminal|shell|execute_command)$/i;
  const publicTool=/^(?:Read|Write|Edit|MultiEdit|Glob|Grep|LS|WebSearch|WebFetch|TodoWrite|file_change|web_search|mcp_tool_call|dynamic_tool_call|image_generation(?:_call)?|view_file|list_dir|grep_search|write_to_file|replace_file_content|read_file|edit_file|search_files|apply_patch|工具)$/i;
  const compareTime=(a,b)=>(a.at??Infinity)-(b.at??Infinity)||a.runIndex-b.runIndex||(a.eventIndex??0)-(b.eventIndex??0);
  const matches=(e,s)=>(e.taskId==null||e.taskId===s.taskId)&&(e.agent==null||e.agent===s.agent)&&
    (e.runId==null||e.runId===s.runId)&&(e.runIndex==null||e.runIndex===s.runIndex)&&
    (e.roundStart==null||e.roundStart===s.roundStart);
  // Never expose an arbitrary command or parse output as a command. Recognize only a small
  // auditable subset of the checkRecorder forms, with public paths and no arbitrary arguments.
  function commandOf(input){
    if(typeof input!=='string'||input.length>2000)return null;
    let text=input.trim();
    if(text.startsWith('{')){
      try{
        const obj=JSON.parse(text);
        text=obj?.CommandLine??obj?.command;
        if(typeof text!=='string')return null;
      }catch(error){
        if(error instanceof SyntaxError)return null;
        throw error;
      }
    }
    text=text.trim().replace(/^(?:"[^"\r\n]*[\\/](?:pwsh|powershell)\.exe"|(?:pwsh|powershell)(?:\.exe)?) +(?:-NoProfile +)?-(?:Command|c) +/i,'')
      .replace(/^(?:bash|sh) +-l?c +/i,'').replace(/^(['"])(.*)\1$/,'$2').trim()
      .replace(/^&? *"[^"\r\n]*[\\/](node|python|npm|pnpm|yarn)(?:\.exe|\.cmd)?" +/i,'$1 ');
    if(!text||text.length>260||secret.test(text)||/[;&|$<>@%#=!]/.test(text))return null;
    text=text.replaceAll('\\','/').replace(/ +/g,' ');
    if(/^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)? (?:run(?:-script)? )?(?:test|build|check|lint|typecheck|verify|e2e|compile|validate)(?:[:_-](?:unit|ci|dev|production|integration|e2e|smoke|ui|types|all))?|(?:cargo|go|dotnet|gradle|mvn) (?:build|test|check|verify)|make(?: (?:test|check|all))?|(?:npx )?(?:tsc(?: --noEmit)?|vitest run)|go test \.\/\.\.\.)$/i.test(text))return text;
    const match=/^((?:node|bun|deno)(?:\.exe)? (?:--test|--check|test|check)|python(?:3)? -m (?:pytest|unittest|compileall)|(?:npx )?(?:jest|vitest|pytest|eslint|playwright test)|(?:node|python3?|pwsh -file))(?: (.+))?$/i.exec(text);
    if(!match)return null;
    const script=/^(?:node|python3?|pwsh -file)$/i.test(match[1]);
    if(!match[2])return script?null:text;
    const path=match[2].replace(/^(['"])(.*)\1$/,'$2');
    if(!/^(?:\.\/)?[\p{L}\p{N}_][\p{L}\p{N}_.\/-]*\.(?:[mc]?js|tsx?|jsx|py|ps1|m[ct]s)$/iu.test(path)||!pathName(path.replace(/^\.\//,'')))return null;
    if(script&&!/(?:test|spec|check|verify|smoke|validat|qa|build)/i.test(path))return null;
    return match[1]+' '+path;
  }
  function readEvents(run,source,at,omitted,warn){
    const events=[],checks=[],pending=new Map(),returned=new Map(),seenChecks=new Set();
    let incomplete=false,reported=null;
    const gap=message=>{incomplete=true;warn(message)};
    const start=time(run.started),finish=time(run.ended),seenRequests=new Set();
    function observed(e){
      if(!matches(e,source)){gap('部分记录的任务、成员或调用标识不匹配，已隔离。');return undefined}
      const stamp=time(e.at);
      if(stamp===null||start!==null&&stamp<start||finish!==null&&stamp>finish){
        gap('部分回执缺少可靠时间，无法按时间重放。');
        return at===null?null:undefined;
      }
      return at===null||stamp<=at?stamp:undefined;
    }
    for(const [eventIndex,e] of rows(run.events).entries()){
      if(!e||typeof e.type!=='string'||!Object.hasOwn(eventLabels,e.type))continue;
      const stamp=observed(e);
      if(stamp===undefined)continue;
      const name=toolTypes.has(e.type)?identifier(e.tool):null;
      const tool=name&&(commandTool.test(name)||publicTool.test(name))?name:null;
      const exitCode=['toolError','result'].includes(e.type)&&Number.isSafeInteger(e.exitCode)?e.exitCode:null;
      const failed=e.type==='toolError'||e.type==='result'&&exitCode!==null&&exitCode!==0;
      const id=JSON.stringify([source.taskId,source.roundStart,source.runIndex,eventIndex+omitted]);
      if(e.type==='usage'&&natural(e.usage?.total)&&stamp!==null&&(!reported||reported.at<=stamp)){
        reported={at:stamp,total:e.usage.total};
      }
      let pairedIndex=null,command=null;
      if(toolTypes.has(e.type)){
        const hasRef=natural(e.ref)||typeof e.ref==='string'&&e.ref.trim().length>0&&e.ref.length<=256;
        const key=name&&hasRef?JSON.stringify([name,e.ref]):null;
        if(e.type==='tool'){
          command=commandTool.test(tool)?commandOf(e.detail):null;
          if(key){
            if(stamp!==null&&typeof e.detail==='string'&&e.detail.length<=2000){
              const request=JSON.stringify([key,stamp,e.detail]);
              if(seenRequests.has(request))continue;
              seenRequests.add(request);
            }
            if(pending.has(key)){
              const prev=pending.get(key);
              if(prev&&typeof e.detail==='string'&&prev.detail===e.detail)continue;
              pending.set(key,null);
              gap('同一工具标识对应多个未结束请求，未推测命令。');
            }else pending.set(key,{eventIndex,command,detail:e.detail,at:stamp});
            returned.delete(key);
          }
        }else if(key){
          const signature=JSON.stringify([e.type,exitCode]);
          if(returned.get(key)===signature)continue;
          if(returned.has(key))gap('同一工具标识有不同回执，已分别保留。');
          const prior=pending.get(key);
          if(prior&&!(stamp!==null&&prior.at!==null&&stamp<prior.at)){
            pairedIndex=prior.eventIndex;command=prior.command;
          }else gap('部分工具回执没有可唯一对应的请求。');
          pending.delete(key);returned.set(key,signature);
        }else gap('部分工具回执没有可唯一对应的请求。');
      }
      events.push({...source,id,eventIndex,at:stamp,type:e.type,tool,failed,exitCode,pairedIndex,command,
        label:action(e.type,tool,failed,e.moduleChars)});
    }
    for(const c of rows(run.checks)){
      if(!c||typeof c!=='object')continue;
      const stamp=observed(c);
      if(stamp===undefined)continue;
      const command=commandOf(c.command),exitCode=Number.isSafeInteger(c.exitCode)?c.exitCode:null;
      if(!command)gap('部分复测命令包含未支持或敏感的内容，已隐藏。');
      const key=JSON.stringify([stamp,command,exitCode]);
      if(command&&stamp!==null&&seenChecks.has(key))continue;
      seenChecks.add(key);
      checks.push({agent:source.agent,runId:source.runId,runIndex:source.runIndex,at:stamp,command,exitCode});
    }
    return {events,checks,incomplete,reported};
  }
  function callRecord(run,source,now,warn,at){
    const started=time(run.started),finish=time(run.ended);
    if(at!==null&&started!==null&&started>at)return null;
    const ended=finish!==null&&(started===null||finish>=started)&&(at===null||finish<=at)?finish:null;
    const omitted=natural(run.omitted)?run.omitted:0;
    const read=readEvents(run,source,at,omitted,warn);
    if(at!==null&&started===null&&ended===null&&!read.events.length&&!read.checks.length)return null;
    let status=['running','done','failed','stopped','rejected'].includes(run.status)?run.status:'unknown';
    let used=receipt(run);
    if(at!==null){
      if(ended===null)status=started!==null&&(finish>at||status==='running')?'running':'unknown';
      // A ledger or a later reconciliation has no known historical arrival time.
      const finalUsage=ended!==null&&!run.usageSource&&natural(run.usage?.total)?run.usage:read.reported;
      used=receipt({agent:run.agent,usage:finalUsage});
    }
    const stop=status==='running'?(at===null?now:Math.min(now,at)):ended;
    const elapsed=started!=null&&stop!=null&&stop>=started?stop-started:null;
    const incomplete=!source.runId||elapsed===null||status==='unknown'||omitted>0||read.incomplete;
    return {record:{id:source.runId,index:source.runIndex,agent:source.agent,role:title(run.role),started,ended,
      status,elapsed,usage:used,omitted,incomplete},events:read.events,checks:read.checks};
  }
  function mark(range,value){
    const ms=time(value);
    if(ms===null)return;
    if(range.start===null||range.start>ms)range.start=ms;
    if(range.end===null||range.end<ms)range.end=ms;
  }
  // Navigation may include later times, never later outcomes. Do not infer a boundary
  // from evidenceStart, message timestamps, assistant roles or changes of speaker.
  function roundIndex(task,all,taskId,now,idCounts,warn){
    const currentStart=task?.roundStart??0;
    const snapshots=new Map(),rounds=[];
    if(!taskId||!natural(currentStart)||currentStart>all.length)return {rounds,snapshots};
    const boundaries=new Set([0,currentStart]),candidates=new Map();
    for(let i=0;i<all.length;i++){
      const r=all[i],id=identifier(r?.id);
      if(id)idCounts.set(id,(idCounts.get(id)||0)+1);
      if(i<currentStart&&r?.roundStart===i&&(r.taskId==null||r.taskId===taskId))boundaries.add(i);
    }
    const badSnapshot=()=>warn('部分轮次快照与完整调用编号不符，未采用其成果和验证。');
    for(const s of rows(task.blueprintRounds)){
      const start=s?.roundStart;
      if(!natural(start)||start>currentStart||start>=all.length){badSnapshot();continue}
      if(candidates.has(start)){candidates.set(start,null);badSnapshot();continue}
      candidates.set(start,s);
    }
    // Work backwards: the end of a snapshot must already be established independently.
    // This rejects prefixes, overlapping records and unverified guesses about missing calls.
    const entries=[...candidates].sort(([a],[b])=>b-a);
    for(const [start,s] of entries){
      if(!s)continue;
      const ids=rows(s.runIds),end=start+ids.length;
      if(!ids.length||end>all.length||(s.taskId!=null&&s.taskId!==taskId)||
         (start===currentStart?end!==all.length:end>currentStart||!boundaries.has(end))||
         !ids.every((id,j)=>{
           const r=all[start+j];
           return !!identifier(id)&&idCounts.get(id)===1&&id===r?.id&&
             (r.taskId==null||r.taskId===taskId)&&(r.roundStart==null||r.roundStart===start)&&
             (j===0||!boundaries.has(start+j));
         })){badSnapshot();continue}
      snapshots.set(start,s);boundaries.add(start);
    }
    const starts=[...boundaries].sort((a,b)=>a-b);
    for(let k=0;k<starts.length;k++){
      const roundStart=starts[k],endIndex=starts[k+1]??all.length,current=roundStart===currentStart;
      const snap=snapshots.get(roundStart);
      const range={start:null,end:null};
      let marked=true;
      for(let i=roundStart;i<endIndex;i++){
        const r=all[i];
        if(!r||(r.taskId!=null&&r.taskId!==taskId)){marked=false;continue}
        if(r.roundStart!==roundStart)marked=false;
        mark(range,r.started);mark(range,r.ended);
        if(current&&r.status==='running'&&task.status==='running')mark(range,now);
        if(time(r.started)===null||time(r.ended)===null&&r.status!=='running'){
          for(const e of rows(r.events))if(e&&Object.hasOwn(eventLabels,e.type))mark(range,e.at);
          for(const c of rows(r.checks))mark(range,c?.at);
        }
      }
      const source=current?task:snap;
      const first=range.start;
      const relevant=value=>{
        const n=time(value);
        if(n!==null&&(!roundStart||first===null||n>=first))mark(range,n);
      };
      if(snap){mark(range,snap.started);mark(range,snap.ended);mark(range,snap.mergedAt)}
      if(current&&task.status==='running'&&endIndex>roundStart)mark(range,now);
      if(source&&endIndex>roundStart){
        relevant(source.finishedAt);relevant(source.verification?.started);relevant(source.verification?.ended);
        if(current)relevant(task.flow?.acceptedAt);
        for(const m of rows(source.modules)){
          relevant(m?.started);relevant(m?.ended);relevant(m?.submittedAt);
          relevant(m?.reviewedAt);relevant(m?.reusedAt);relevant(m?.mergedAt);
        }
      }
      const complete=current||!!snap||marked;
      const label=current?(roundStart===endIndex?'当前状态（无新调用）':'当前轮'):complete?'历史轮次 · 第 '+(roundStart+1)+' 次调用起':'较早调用（轮次不详）';
      rounds.push({roundStart,endIndex,current,label,...range,complete});
    }
    return {rounds,snapshots};
  }
  const visibleTime=(value,at)=>{
    const n=time(value);
    return n!==null&&(at===null||n<=at)?n:null;
  };
  function inScope(item,task,round,idCounts){
    if(!item||typeof item!=='object'||item.taskId!=null&&item.taskId!==task.id||
       item.roundStart!=null&&item.roundStart!==round.roundStart)return false;
    if(item.runId==null&&item.runIndex==null)return true;
    if(item.runId!=null&&idCounts.get(item.runId)!==1)return false;
    const i=item.runIndex??rows(task.runs).findIndex(r=>r?.id===item.runId);
    if(!natural(i)||i<round.roundStart||i>=round.endIndex)return false;
    const r=task.runs[i];
    return !!r&&agents.has(r.agent)&&(item.runId==null||r.id===item.runId)&&
      (item.agent==null||r.agent===item.agent)&&matches(r,{
        taskId:task.id,roundStart:round.roundStart,runId:r.id,runIndex:i,agent:r.agent
      });
  }
  function contextOf(task,round,snap,at,idCounts,warn){
    const live=round.current;
    const src=live?task:snap;
    if(!src)return {at,roundStart:round.roundStart};
    const emptyRound=round.roundStart>0&&round.roundStart===round.endIndex;
    const first=round.roundStart>0?round.start:null;
    const scoped=value=>{
      const n=visibleTime(value,at);
      return n!==null&&(first===null||n>=first)?n:null;
    };
    const started=visibleTime(snap?.started,at);
    const finish=live?(time(task.finishedAt)??(snap?.status===task.status?time(snap?.ended):null)):time(snap?.ended);
    const ended=scoped(finish);
    const status=at===null||ended!==null?src.status:round.start!==null&&at<round.start?'queued':'unknown';
    const allowed=item=>{
      if(inScope(item,task,round,idCounts))return true;
      warn('部分分工、验收或复测记录与本任务调用不符，已隔离。');return false;
    };
    const modules=rows(src.modules??snap?.modules).filter(allowed);
    const specs=live&&Array.isArray(task.moduleSpecs)?task.moduleSpecs.filter(allowed):modules.map(m=>({
      agent:m?.agent,title:m?.title,files:m?.plannedFiles
    }));
    const v=src.verification??snap?.verification;
    const reversed=time(v?.started)!==null&&time(v?.ended)!==null&&time(v.ended)<time(v.started);
    if(reversed)warn('检查的起止时间矛盾，未采用该结论。');
    const verificationSeen=v&&allowed(v)&&!emptyRound&&!reversed&&(first===null||time(v.ended)>=first||time(v.started)>=first);
    const verified=verificationSeen&&(at===null||scoped(v.ended)!==null);
    const checking=verificationSeen&&at!==null&&scoped(v.started)!==null&&!verified;
    let acceptedAt=live&&!emptyRound&&task.flow&&allowed(task.flow)?scoped(task.flow.acceptedAt):null;
    if(acceptedAt!==null&&finish!==null&&acceptedAt<finish){
      acceptedAt=null;warn('验收记录早于本轮完成，未作为本轮验收依据。');
    }
    if(emptyRound&&(modules.length||src.verification))warn('当前尝试没有新调用，未重复计入之前的提交或检查。');
    if(at!==null&&!round.complete)warn('早期记录缺少完整轮次信息，时间线仅供核对。');
    return {status,started,ended,at,first,agents:live?task.agents:[],moduleSpecs:specs,modules:emptyRound?[]:modules,
      acceptedAt,verification:verified?v:checking?{started:scoped(v.started)}:null,
      pausing:live&&at===null&&task.pausing===true,waitingFor:live&&at===null&&task.waitingFor&&allowed(task.waitingFor)?task.waitingFor:null,
      mergedAt:scoped(snap?.mergedAt),mergedFiles:live&&at===null?task.mergedFiles:null,
      snapshot:!!snap,current:live,roundStart:round.roundStart};
  }
  function moduleEvidence(agent,context,spec,member,runs,warn){
    const at=context.at??null,raw=member?.status;
    const planned=spec?.files??member?.plannedFiles??(['pending','queued','running'].includes(raw)?member.files:[]);
    const plannedFiles=fileList(planned,warn);
    const base={plannedFiles,actualFiles:[],submitted:false,merged:false,reused:false,submittedAt:null,
      mergedAt:null,reusedAt:null,reviewedAt:null,state:null};
    if(!member)return base;
    const moduleRuns=runs.filter(r=>['并行开发','单模块开发','单模块追改'].includes(r.role));
    const start=time(member.started),files=rows(member.files);
    const hasFiles=files.some(f=>typeof f==='string'&&f.trim().length>0);
    const hasCall=moduleRuns.length>0;
    const actual=member.reused===true?time(member.reusedAt):time(member.submittedAt);
    const finish=time(member.mergedAt)??(hasFiles&&raw==='done'?context.mergedAt:null)??null;
    const reviewed=time(member.reviewedAt);
    const terminal=['ready','done','saved','reviewed'].includes(raw);
    const floor=moduleRuns.reduce((n,r)=>Math.max(n,r.ended??r.started??0),start??0);
    if(context.roundStart>0&&!context.snapshot&&terminal&&(
      !hasCall&&!member.reused&&at===null||
      context.first!==null&&(finish??reviewed??actual??time(member.ended))!==null&&
        (finish??reviewed??actual??time(member.ended))<context.first&&!member.reused)){
      warn('部分模块缺少本轮调用依据，未沿用历史成果。');return base;
    }
    const active=moduleRuns.some(r=>r.status==='running');
    const conflict=actual!==null&&actual<floor||reviewed!==null&&reviewed<floor||
      finish!==null&&(!hasFiles||finish<floor||finish<(actual??0))||
      hasCall&&member.reused===true;
    if(conflict){
      warn('模块时间、调用或修改记录不一致，未采用冲突结论。');return base;
    }
    const submittedAt=member.reused?null:visibleTime(actual,at);
    const reviewedAt=visibleTime(reviewed,at);
    const reusedAt=member.reused===true?visibleTime(actual,at):null;
    const reused=member.reused===true&&(at===null||reusedAt!==null);
    const mergedAt=raw==='done'?visibleTime(finish,at):null;
    const merged=hasFiles&&(at===null?raw==='done':mergedAt!==null);
    const closed=context.snapshot&&context.ended!=null;
    const saved=raw==='saved'&&(at===null||closed);
    const check=context.verification;
    const disqualified=raw==='blocked'&&check?.passed===false&&rows(check.issues).some(i=>files.includes(i?.path));
    const blocked=raw==='blocked'&&(at===null||closed||disqualified||submittedAt===null&&visibleTime(member.ended,at)!==null);
    const submitted=!saved&&!blocked&&hasFiles&&(merged||(at===null?raw==='ready':submittedAt!==null||reusedAt!==null));
    let state=raw;
    if(at!==null){
      if((raw==='done'&&time(member.mergedAt)===null&&!context.snapshot)||
         (['done','ready'].includes(raw)&&time(member.submittedAt)===null&&time(member.reusedAt)===null)||
         (raw==='reviewed'&&time(member.reviewedAt)===null&&time(member.reusedAt)===null)){
        warn('部分状态没有公开的发生时间，回放中不推测提交、核对或合并时刻。');
      }
      state=blocked?'blocked':saved?'saved':merged?'done':submitted?'ready':reviewedAt!==null||reused&&!hasFiles?'reviewed':
        visibleTime(member.ended,at)!==null&&['failed','stopped'].includes(raw)?raw:null;
    }
    if((state==='done'||state==='ready')&&!submitted){
      state=null;warn('模块缺少可核实的实际修改记录。');
    }
    if(active&&(submitted||state==='reviewed')){
      warn('进行中的调用与模块结论冲突，未确认该成员的提交。');return base;
    }
    const actualFiles=submitted||state==='saved'||blocked&&submittedAt!==null?fileList(files,warn):[];
    return {state,plannedFiles,actualFiles,submitted,merged,reused,submittedAt,reviewedAt,reusedAt,mergedAt};
  }
  function memberStatus(agent,context,state,last,permission){
    if(permission)return 'permission';
    if(['waiting','blocked'].includes(context.status)&&context.waitingFor?.agent===agent)return context.status;
    if(last?.status==='running'&&context.pausing)return 'pausing';
    if(last?.status==='running'&&context.status==='paused')return 'paused';
    if(last?.status==='running'&&context.status==='running')return 'running';
    if(['ready','saved','reviewed','blocked','failed','stopped','paused'].includes(state))return state;
    if(state==='done')return 'merged';
    if(last?.status==='failed'||last?.status==='rejected')return 'failed';
    if(last?.status==='stopped')return 'stopped';
    if(last?.status==='done')return 'ended';
    if(state==='running'&&context.status==='running')return context.pausing?'pausing':'running';
    if(['queued','pending'].includes(state)||['running','queued'].includes(context.status))return 'pending';
    if(context.status==='paused')return 'paused';
    return 'unknown';
  }
  function projectMember(agent,context,spec,member,calls,permission,warn){
    const runs=calls.map(c=>c.record);
    const latest=calls.findLast(c=>c.record.status==='running')??calls.at(-1);
    const last=latest?.record;
    const events=calls.flatMap(c=>c.events).sort(compareTime);
    const {state,...evidence}=moduleEvidence(agent,context,spec,member,runs,warn);
    const status=memberStatus(agent,context,state,last,permission);
    const role=last?.role||'';
    const label=evidence.reused&&status==='ready'?'已复用，待合并':labels[status];
    const recent=events.findLast(e=>e.runIndex===last?.index&&e.at!==null)??latest?.events.at(-1);
    const currentAction=status==='running'?(recent?.label??'等待答复')+(recent?.failed?'，仍在运行':''):label;
    return {id:agent,agent,title:title(spec?.title)||title(member?.title)||role||'任务成员',role,status,label,
      action:currentAction,...evidence,awaitingPermission:permission,
      runId:last?.id??null,runIndex:last?.index??null,runs,events,...span(runs),usage:usage(runs),
      tools:events.filter(e=>toolTypes.has(e.type)),failures:events.filter(e=>e.failed),
      checks:calls.flatMap(c=>c.checks).sort(compareTime),omitted:runs.reduce((n,r)=>n+r.omitted,0),incomplete:runs.some(r=>r.incomplete)};
  }
  const sha256=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)?s:null;
  function verification(v,warn){
    let passed=typeof v?.passed==='boolean'?v.passed:null;
    const kind=v?.type==='syntax'?'语法复核':v?.type==='local'?'本机初检':'检查';
    const details=[];
    for(const d of rows(v?.details)){
      const path=pathName(d?.path);
      if(!path){warn('部分复核路径敏感或无效，已省略。');continue}
      const known=typeof d.type==='string'&&/^(?:node --check|非空文本|JSON 语法|ES 模块语法|JS 语法|HTML 标记(?:及 \d{1,6} 处本地脚本或样式引用)?)$/.test(d.type);
      details.push({path,type:known?d.type:'检查',digest:sha256(d.digest),
        exitCode:Number.isSafeInteger(d.exitCode)?d.exitCode:null});
    }
    const issues=fileList(rows(v?.issues).map(i=>i?.path),warn);
    if(passed===true&&(rows(v.issues).length||details.some(d=>d.exitCode!==null&&d.exitCode!==0))){
      passed=null;warn('检查结论与失败明细不一致，未记为通过。');
    }
    return {passed,started:time(v?.started),ended:time(v?.ended),details,issues,
      summary:passed===null?'未记录检查结论':kind+(passed?'通过':'未通过')};
  }
  // A digest identifies a recorded file, never the current contents of a local path.
  // Only the verified merge snapshot establishes the author of that exact revision.
  function versionsOf(task,round,snap,members,result,events,at,warn){
    if(!round||round.roundStart===round.endIndex)return [];
    const versions=new Map(),authors=new Map();
    for(const m of members){
      if(!m.merged)continue;
      for(const path of m.actualFiles)authors.set(path,authors.has(path)?null:m.agent);
    }
    function put(source,item,stamp,agent=null,event=null){
      const path=pathName(item?.path),digest=sha256(item?.digest);
      if(!path||!digest){
        warn('部分文件缺少有效的相对路径或版本指纹，已省略。');return;
      }
      const key=source+'\n'+path+(event?'\n'+event.id:'');
      if(versions.has(key)){
        const prior=versions.get(key);
        if(!prior||prior.digest!==digest||prior.agent!==agent||prior.at!==stamp){
          versions.set(key,null);warn('同一来源的文件版本冲突，未采信冲突记录。');
        }
        return;
      }
      const version={path,digest,agent,at:stamp,source};
      if(event)Object.assign(version,{reportedBy:event.agent,runId:event.runId,runIndex:event.runIndex,eventIndex:event.eventIndex});
      versions.set(key,version);
    }
    if(result.merged){
      for(const v of rows(snap?.versions)){
        const stamp=time(v?.at);
        if(at!==null&&stamp!==null&&stamp>at)continue;
        if(v?.source!=='merge'||stamp===null||!agents.has(v.agent)||
           authors.get(pathName(v.path))!==v.agent||stamp<(result.mergedAt??round.start??0)||
           v.taskId!=null&&v.taskId!==task.id||v.roundStart!=null&&v.roundStart!==round.roundStart){
          warn('部分合并版本缺少匹配的成员、时间或路径，未采用。');continue;
        }
        put('merge',v,stamp,v.agent);
      }
    }
    for(const d of result.verification.details){
      if(d.digest)put('verification',d,result.verification.ended);
    }
    for(const event of events){
      if(event.type!=='artifacts'||event.at===null)continue;
      // A public read-back is scoped to this invocation. The reporting client is
      // not evidence that it alone authored a file in a shared workspace.
      const raw=task.runs[event.runIndex].events[event.eventIndex];
      for(const file of rows(raw.files)){
        if(!file||file.bundle||!matches(file,event)){
          warn('文件回读的来源无法对应到该调用，已省略。');continue;
        }
        put('receipt',file,event.at,null,event);
      }
    }
    if(round.current&&at===null){
      const supported=new Set();
      for(const v of versions.values())if(v)supported.add(v.path+'\n'+v.digest);
      function manifest(source,file){
        if(round.roundStart>0&&!supported.has(pathName(file?.path)+'\n'+sha256(file?.digest))){
          warn('部分留存清单缺少本轮版本依据，未当作本轮文件。');return;
        }
        put(source,file,null);
      }
      for(const file of rows(task.artifacts)){
        if(file?.bundle===true){
          for(const part of rows(file.parts))manifest('bundle',part);
        }else if(file?.path&&file?.digest)manifest('artifact',file);
      }
      for(const part of rows(task.focused?.parts))manifest('focused',part);
    }
    return [...versions.values()].filter(Boolean).sort((a,b)=>(a.at??Infinity)-(b.at??Infinity));
  }
  // The broker compares normalized Windows names and treats a file/directory prefix as a clash.
  function conflictingAuthors(members){
    const paths=new Map(),conflicts=new Set();
    const compare=(agent,path)=>{
      const prior=paths.get(path);
      if(prior&&prior!==agent){conflicts.add(agent);conflicts.add(prior)}
    };
    for(const m of members){
      for(const file of m.actualFiles){
        const key=file.normalize('NFC').toLowerCase();
        compare(m.agent,key);paths.set(key,m.agent);
      }
    }
    for(const [path,agent] of paths){
      for(let i=path.indexOf('/');i>0;i=path.indexOf('/',i+1))compare(agent,path.slice(0,i));
    }
    return conflicts;
  }
  function resultOf(context,members,owners,conflict,warn){
    const modules=members.filter(m=>owners.has(m.agent));
    const required=modules.filter(m=>m.status!=='reviewed');
    const submitted=modules.filter(m=>m.submitted).length;
    const merged=!conflict&&required.length>0&&required.every(m=>m.merged);
    const acceptedAt=context.acceptedAt??null;
    const mergedAt=merged&&required.every(m=>m.mergedAt!==null)?Math.max(...required.map(m=>m.mergedAt)):null;
    const accepted=acceptedAt!==null;
    const check=verification(context.verification,warn);
    const files=merged?fileList(modules.flatMap(m=>m.actualFiles),warn):[];
    if(merged&&Array.isArray(context.mergedFiles)){
      const names=new Set(fileList(context.mergedFiles,warn));
      if(files.length!==names.size||files.some(f=>!names.has(f)))warn('合并清单与成员修改记录不一致，已按成员证据列出。');
    }
    const label=conflict?'文件归属冲突，合并未确认':accepted?'人工验收通过':merged?'已合并':check.passed===false?'检查未通过':
      required.length&&submitted===required.length?'待合并':submitted?'部分已提交':modules.length?'尚无合并记录':'尚无验收记录';
    return {merged,mergedAt,accepted,acceptedAt,files,submitted,expected:required.length,verification:check,conflict,label};
  }
  function stageOf(t,members,result){
    if(['blocked','failed','stopped','paused'].includes(t.status))return t.status;
    if(members.some(m=>m.awaitingPermission))return 'permission';
    if(t.status==='waiting')return 'waiting';
    if(t.pausing)return 'pausing';
    if(t.status==='review')return 'review';
    if(result.conflict)return 'unknown';
    if(result.accepted)return 'accepted';
    if(t.status==='queued')return 'queued';
    if(t.status==='running'&&members.some(m=>m.status==='running'))return 'running';
    if(result.merged)return 'merged';
    if(members.some(m=>m.status==='blocked'))return 'blocked';
    if(result.expected&&result.submitted===result.expected)return 'ready';
    if(t.status==='running')return 'running';
    if(t.status==='done')return 'ended';
    return 'unknown';
  }
  function build(task,options={}){
    const now=natural(options.now)?options.now:Date.now();
    const taskId=identifier(task?.id)??'';
    const all=taskId?rows(task.runs):[];
    const warnings=new Set(),warn=s=>warnings.add(s);
    if(!taskId)warn('任务编号缺失或无效。');
    const idCounts=new Map(),groups=new Map(),records=[],events=[],checks=[];
    const {rounds,snapshots}=roundIndex(task,all,taskId,now,idCounts,warn);
    const requested=options.roundStart??task?.roundStart??0;
    const replay=options.at!=null,at=natural(options.at)?options.at:null;
    const roundStart=natural(requested)?requested:0;
    const round=natural(requested)&&(!replay||at!==null)?rounds.find(r=>r.roundStart===roundStart):undefined;
    const current=round?.current===true;
    if(!round)warn('轮次或时间点缺少依据，未显示其他记录。');
    else if(!round.complete)warn('较早调用缺少轮次边界，只显示可核对的原始调用。');
    const snap=round?snapshots.get(roundStart):null;
    const context=round?contextOf(task,round,snap,at,idCounts,warn):{};
    const specs=memberMap(context.moduleSpecs,warn),modules=memberMap(context.modules,warn);
    const owners=new Set([...specs.keys(),...modules.keys()]);
    for(const id of [...rows(context.agents),...owners])if(agents.has(id))groups.set(id,[]);
    for(let index=roundStart;round&&index<round.endIndex;index++){
      const raw=all[index],agent=raw?.agent;
      if(!agents.has(agent)){warn('有无法识别的调用记录。');continue}
      const key=identifier(raw.id);
      const runId=idCounts.get(key)===1?key:null;
      const source={taskId,roundStart,agent,runId,runIndex:index};
      if(!matches(raw,source)){
        modules.delete(agent);
        warn('有调用与本任务或轮次标识不符，已隔离。');continue;
      }
      const call=callRecord(raw,source,now,warn,at);
      if(!call)continue;
      if(!runId)warn('调用编号缺失或重复，不能直接跳转。');
      records.push(call.record);
      if(!groups.has(agent))groups.set(agent,[]);
      groups.get(agent).push(call);
      for(const event of call.events)events.push(event);
      for(const check of call.checks)checks.push(check);
    }
    events.sort(compareTime);checks.sort(compareTime);
    if(replay&&records.some(r=>r.status==='running')&&(!context.status||context.status==='unknown')){
      context.status='running';
    }
    const pending=new Set();
    if(current&&!replay&&['running','waiting'].includes(context.status)){
      for(const p of rows(options.pendingPermissions)){
        if(p?.taskId===taskId&&time(p.expiresAt)>now&&(p.status==null||['pending','waiting'].includes(p.status))&&
           inScope(p,task,round,idCounts))pending.add(p.agent);
      }
      if(context.status==='waiting'&&context.waitingFor?.kind==='authorization')pending.add(context.waitingFor.agent);
    }
    const members=[...groups].map(([id,calls])=>projectMember(id,context,specs.get(id),modules.get(id),calls,pending.has(id),warn));
    const conflicts=conflictingAuthors(members);
    if(conflicts.size){
      warn('实际文件归属冲突，无法核实统一合并。');
      for(const m of members){
        if(!conflicts.has(m.agent)||!m.merged)continue;
        m.merged=false;m.mergedAt=null;
        if(m.status==='merged'){m.status='unknown';m.label=labels.unknown;m.action='文件归属冲突'}
      }
    }
    const result=resultOf(context,members,owners,conflicts.size>0,warn);
    const stage=stageOf(context,members,result);
    if(round&&!current&&!snap&&records.some(r=>['并行开发','单模块开发','单模块追改'].includes(r.role))){
      warn('本轮未留存可核对的模块快照，无法还原分工与合并结论。');
    }
    const versions=versionsOf(task,round,snap,members,result,events,at,warn);
    const omitted=records.reduce((n,r)=>n+r.omitted,0);
    const omittedRounds=taskId&&natural(task.blueprintRoundsOmitted)?task.blueprintRoundsOmitted:0;
    if(omittedRounds)warn('已省略 '+omittedRounds+' 轮成果快照，原调用另行核对。');
    if(omitted)warn('已省略 '+omitted+' 条早期回执，时间线不完整。');
    if(records.some(r=>r.incomplete))warn('部分调用缺少编号、时间或完整回执。');
    const range={start:round?.start??null,end:round?.end??null};
    return {taskId,roundStart,rounds,members,events,stage,label:labels[stage],result,
      warnings:[...warnings],range,at,replay,current,incomplete:warnings.size>0,omitted,omittedRounds,
      usage:usage(records),checks,versions};
  }
  const api=Object.freeze({build});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.DeskBlueprintFacts=api;
})(globalThis);
