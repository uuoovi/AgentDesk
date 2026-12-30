// Extra round evidence lives inside its task. Never copy prompts, file contents,
// error text, commands or event bodies into this compact history.
import {createHash} from 'node:crypto';
import {privatePath,secretValue} from './material-privacy.mjs';
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
const identifier=v=>typeof v==='string'&&/^[\w.-]{1,96}$/.test(v)&&!secretValue.test(v);
const cleanTitle=value=>typeof value==='string'&&!secretValue.test(value)&&
  !/[<>\\/:=\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)?value.slice(0,90):'';
const publicPath=p=>typeof p==='string'&&p.length<=256&&!privatePath(p)&&
  !/[:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(p)&&
  p.split(/[\\/]/).every(part=>part&&!part.startsWith('.')&&!/[. ]$/.test(part));
const paths=items=>Array.isArray(items)?items.filter(publicPath):[];
const copyTime=(out,src,key)=>{if(validTime(src[key]))out[key]=src[key]};
const safeState=s=>typeof s==='string'&&/^[a-z]{2,16}$/.test(s)?s:'unknown';

export function recordMerge(members,edits,at){
  // Called only after applyProjectEdit verified each write by reading it back.
  const owners=new Map(),versions=[];
  for(const m of members){
    if(!m.files.length)continue;
    m.status='done';m.mergedAt=at;
    for(const path of m.files)owners.set(path,m.agent);
  }
  for(const {path,after} of edits){
    if(!owners.has(path)||!publicPath(path))continue;
    versions.push({path,digest:createHash('sha256').update(after,'utf8').digest('hex'),
      agent:owners.get(path),at,source:'merge'});
  }
  return {mergedAt:at,versions};
}
export function saveBlueprintRound(task,started,ended,merged){
  const start=task.roundStart,calls=task.runs?.slice(start)??[];
  if(!calls.length)return;
  const omit=()=>{task.blueprintRoundsOmitted=(task.blueprintRoundsOmitted??0)+1};
  if(!validTime(start)||!identifier(task.id)||!validTime(started)||!validTime(ended)||ended<started||
    calls.some(r=>r.roundStart!==start||!identifier(r.id))||
    new Set(calls.map(r=>r.id)).size!==calls.length){omit();return}
  const snapshot={taskId:task.id,roundStart:start,runIds:calls.map(r=>r.id),started,ended,
    status:safeState(task.status),modules:[],versions:[]};
  for(const m of task.modules){
    const spec=task.moduleSpecs?.find(s=>s.agent===m.agent);
    const changed=validTime(m.submittedAt)||m.reused===true&&validTime(m.reusedAt);
    const member={agent:m.agent,status:safeState(m.status),title:cleanTitle(spec?.title),
      plannedFiles:paths(spec?.files),files:changed?paths(m.files):[]};
    if(m.reused===true)member.reused=true;
    for(const key of ['started','ended','submittedAt','mergedAt','reviewedAt','reusedAt'])copyTime(member,m,key);
    snapshot.modules.push(member);
  }
  if(merged){
    snapshot.mergedAt=merged.mergedAt;
    snapshot.versions=merged.versions.map(({path,digest,agent,at,source})=>({path,digest,agent,at,source}));
  }
  const check=task.verification;
  if(typeof check?.passed==='boolean'&&check.started>=started&&check.ended>=check.started&&check.ended<=ended)
    snapshot.verification={passed:check.passed,started:check.started,ended:check.ended};
  const keep=Array.isArray(task.blueprintRounds)?task.blueprintRounds.filter(s=>s.roundStart!==start):[];
  if(Buffer.byteLength(JSON.stringify([snapshot]))>96*1024){omit();return}
  keep.push(snapshot);
  while(keep.length>12||Buffer.byteLength(JSON.stringify(keep))>96*1024){keep.shift();omit()}
  task.blueprintRounds=keep;
}
