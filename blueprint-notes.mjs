import {createHash,randomUUID} from 'node:crypto';
import facts from './blueprint-facts.js';
import {secretValue,privatePath} from './material-privacy.mjs';
import {sourceIntent} from './task-inputs.mjs';
import {unsafeNote,hiddenNote} from './blueprint-note-guard.js';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sensitive=value=>unsafeNote(value)||secretValue.test(value);
const safe=value=>sensitive(value)?hiddenNote:value;
const validPath=p=>!privatePath(p)&&!sensitive(p);
function catalog(task){
  const full=facts.build(task),v=full.result.verification;
  const requirements=[];
  const goal=sourceIntent(task);
  const lines=typeof goal==='string'?goal.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):[];
  // Once a sensitive block opens, its following lines may contain an unlabelled secret.
  let goals=lines.length?lines:[hiddenNote];
  if(lines.length>24)goals=[safe(goal)];
  else if(sensitive(goal))goals=[...lines.slice(0,Math.max(0,lines.findIndex(sensitive))),hiddenNote];
  for(const [i,text] of goals.entries())requirements.push({key:'goal-'+i,text});
  for(const [i,text] of (task.flow?.criteria??[]).entries())requirements.push({key:'criterion-'+i,text:safe(text)});
  const owners=full.members.map(m=>({agent:m.agent,title:safe(m.title),label:m.label,
    files:full.result.conflict?[]:m.actualFiles.filter(validPath),planned:m.plannedFiles.filter(validPath)}));
  const records=new Map();
  function add(source,agent,path,label,state){
    const id=digest([task.id,task.revision??0,task.roundStart??0,source,agent,path,label,state]);
    records.set(id,{id,agent,path,label,state});
  }
  for(const d of v.details){
    if(!validPath(d.path))continue;
    const local=task.verification?.type==='local'&&d.type!=='检查'&&d.type!=='node --check';
    const state=d.exitCode!==null&&d.exitCode!==0?'fail':v.passed===true&&(d.exitCode===0||local)?'pass':'unknown';
    add(['local',v.ended,d.digest],'',d.path,d.type+' · '+d.path+(d.exitCode===null?'':' · 退出码 '+d.exitCode),state);
  }
  for(const path of v.issues)if(validPath(path))add(['issue',v.ended],'',path,'检查发现问题 · '+path,'fail');
  for(const c of full.checks){
    const stamp=c.at!==null&&Number.isFinite(new Date(c.at).getTime())?new Date(c.at).toISOString():'时间未知';
    const label=c.agent+' · 复测 '+(c.command?safe(c.command):'命令未公开')+' · '+(c.exitCode===null?'退出码未知':'退出码 '+c.exitCode)
      +' · 调用 '+(c.runIndex+1)+' · '+stamp;
    add(['check',c.runId,c.at,c.runIndex],c.agent,'',label,c.exitCode!==null&&c.exitCode!==0?'fail':'unknown');
  }
  for(const e of full.events){
    if(!e.failed&&e.exitCode==null)continue;
    const fail=e.failed||e.exitCode!==0;
    const label=e.agent+' · '+(fail?'失败':'命令结束')+(e.exitCode==null?'':' · 退出码 '+e.exitCode)+' · '+(e.runIndex+1)+'/'+(e.eventIndex+1);
    add(['event',e.runId,e.id,e.at],e.agent,'',label,fail?'fail':'unknown');
  }
  // Bind the very first write too, even if both windows have version=null.
  const scope=digest([task.id,task.revision??0,task.roundStart??0,requirements,owners,[...records.keys()],full.result.label,v.summary]);
  for(const req of requirements)req.key+='-'+scope;
  return {requirements,owners,evidence:[...records.values()],result:full.result.label,verification:v.summary,
    incomplete:!!(full.omitted||full.omittedRounds||full.warnings.length)};
}

function normalize(s,rows,draft){
  if(typeof draft!=='string'||draft.length>32000)throw Error('交接稿长度最多 32000 字符。');
  if(!Array.isArray(rows)||rows.length<s.requirements.length||rows.length>s.requirements.length+24)throw Error('补充需求最多 24 条。');
  const keys=new Set(),links=rows.map((r,i)=>{
    const requirement=s.requirements[i];
    if(!r||typeof r!=='object')throw Error('需求格式无效。');
    const {key,agent,file,evidence}=r;
    if(typeof key!=='string'||keys.has(key)||(requirement?key!==requirement.key:!/^extra-[\da-z-]{1,48}$/i.test(key)))throw Error('需求编号已变化。');
    keys.add(key);
    const text=requirement?'':r.text;
    if(!requirement&&(typeof text!=='string'||!text.trim()||text.length>500))throw Error('请填写 1–500 字的补充需求。');
    if(typeof agent!=='string'||typeof file!=='string'||typeof evidence!=='string')throw Error('关联格式无效。');
    const owner=s.owners.find(o=>o.agent===agent);
    if(agent&&!owner)throw Error('负责人不在本轮。');
    if(file&&!owner?.files.includes(file))throw Error('文件归属不匹配。');
    const item=s.evidence.find(e=>e.id===evidence);
    if(evidence&&(!item||!owner||(item.agent&&item.agent!==agent)||(item.path&&item.path!==file)))throw Error('证据不属于所选成员或文件。');
    if(sensitive(text))throw Error('请移除敏感内容。');
    return {key,text,agent,file,evidence};
  });
  if(sensitive(draft))throw Error('请移除敏感内容。');
  const needsReview=!!draft&&draft===s.draft&&(s.needsReview||JSON.stringify(s.rows)!==JSON.stringify(links));
  const body={rows:links,draft,needsReview};
  if(Buffer.byteLength(JSON.stringify(body))>131072)throw Error('本机记录超出 128 KiB。');
  return body;
}

export function createBlueprintNotes({db,task,busy}){
  function read(id){
    if(typeof id!=='string'||!id)throw Error('任务不可用。');
    const job=task(id);
    if(!job||job.id!==id||job.deletedAt||job.cleanupPending)throw Error('任务不可用。');
    const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blueprint_notes'").get();
    const record=exists&&db.prepare('SELECT * FROM blueprint_notes WHERE id=?').get(id);
    const revision=job.revision??0,roundStart=job.roundStart??0,info=catalog(job);
    let stored=null;
    if(record?.body){
      try{stored=JSON.parse(record.body)}
      catch(error){throw Error('本机交接记录无法解析，请检查本机数据库。',{cause:error})}
    }
    // Never revive old bindings after evidence was removed, even if the revision is unchanged.
    const stale=!!stored&&(record.revision!==revision||record.roundStart!==roundStart||
      !Array.isArray(stored.rows)||sensitive(stored.draft)||
      info.requirements.some((req,i)=>req.key!==stored.rows[i]?.key)||
      stored.rows.some(r=>sensitive(r?.text)||sensitive(r?.file)));
    const body=stale?null:stored;
    const result={id,revision,roundStart,version:record?.version??null,stale,...info,
      previous:stale?{revision:record.revision,roundStart:record.roundStart,draft:safe(stored.draft),
        extras:Array.isArray(stored.rows)?stored.rows.filter(r=>r?.key?.startsWith('extra-')).map(r=>safe(r.text)):[]}:null,
      needsReview:body?.needsReview===true,
      readOnly:!!(job.archived||busy(id)||['queued','running'].includes(job.status)),
      rows:body?.rows??info.requirements.map(({key})=>({key,text:'',agent:'',file:'',evidence:''})),
      draft:body?.draft??'',confirmedAt:body?record.confirmedAt:null};
    if(body)normalize(result,result.rows,result.draft);
    return result;
  }
  function write(input){
    db.exec('BEGIN IMMEDIATE');
    try{
      const s=read(input.id);
      if(s.readOnly)throw Error('任务运行中或已归档，当前只读。');
      if(input.revision!==s.revision||input.roundStart!==s.roundStart)throw Error('任务版本已变化，请重新打开。');
      if(input.version!==s.version)throw Error('保存冲突，请重新打开后核对。');
      if(!['clear','confirm','save'].includes(input.action))throw Error('未知操作。');
      const body=input.action==='clear'?null:JSON.stringify(normalize(s,input.rows,input.draft));
      const confirm=input.action==='confirm';
      if(confirm&&s.needsReview)throw Error('关联已变化，请重新生成或编辑交接稿并保存。');
      if(confirm&&(!s.draft.trim()||body!==JSON.stringify({rows:s.rows,draft:s.draft,needsReview:false})))throw Error('请先保存交接稿。');
      db.exec('CREATE TABLE IF NOT EXISTS blueprint_notes(id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, revision INTEGER NOT NULL, roundStart INTEGER NOT NULL, version TEXT NOT NULL, body TEXT, confirmedAt TEXT); CREATE TRIGGER IF NOT EXISTS blueprint_notes_purge AFTER DELETE ON tasks BEGIN DELETE FROM blueprint_notes WHERE id=OLD.id; END;');
      db.prepare('INSERT INTO blueprint_notes VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,roundStart=excluded.roundStart,version=excluded.version,body=excluded.body,confirmedAt=excluded.confirmedAt')
        .run(s.id,s.revision,s.roundStart,randomUUID(),body,confirm?new Date().toISOString():null);
      const result=read(s.id);
      db.exec('COMMIT');
      return result;
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {read,write};
}
