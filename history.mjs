import {randomUUID} from 'node:crypto';
import {sourceIntent} from './task-inputs.mjs';

export function assertVisible(current) {
  if(current?.deletedAt)throw new Error('这条对话在回收站，请先恢复。');
  if(current?.archived)throw new Error('这条对话已归档，取消归档后可继续。');
}

const fields = ['createdAt','updatedAt','finishedAt','status','title','pinned','archived','deletedAt',
  'agents','used','limit','stageCount','workspace','kind','elapsed','tokens','revision','branchOf',
  'goal','participation','parallel','owner','cleanupPending'];
function attachmentIds(current) {
  return [...(current.attachments||[]),...(current.messages||[]).flatMap(m=>m.attachments||[])].map(a=>a.id);
}
function branch(current,index) {
  const messages=current.messages||[];
  const last=index===undefined?messages.length-1:index;
  if(!Number.isInteger(last)||last< -1||last>=messages.length)throw new Error('找不到分支起点，请刷新对话。');
  // Copy only the input contract. Evidence, spending, pending commands and generated files belong to the old run.
  const result={};
  for(const key of ['prompt','attachments','agents','allowed','owner','workspace','mode','explicitTeam',
    'deskReview','reviewRoot','parallel','parallelPlan','focused','localCheck','moduleSpecs','participation','config','goal','autonomous','delegate','system',
    'network','kind','plan','leadOnly','limit','generation'])if(current[key]!==undefined)result[key]=current[key];
  if(current.flow||current.sourceIntent!==undefined)result.sourceIntent=sourceIntent(current);
  if(current.modules)result.modules=current.modules.map(({agent,title,brief,files})=>({agent,title,brief,files,status:'pending'}));
  if(current.id.startsWith('mcp:'))Object.assign(result,{goal:'answer',leadOnly:true,mode:undefined,autonomous:false});
  return {...result,id:randomUUID(),createdAt:new Date().toISOString(),branchOf:current.id,branchIndex:last,
    ...(current.selfDev||current.selfBranch?{selfBranch:true}:{}),
    title:('分支 · '+(current.title||current.prompt||'新对话')).slice(0,100),
    status:'paused',used:0,tokens:0,runs:[],activeAgent:null,messages:messages.slice(0,last+1)};
}
// Only frozen summary objects are reused by the history index. No complete HTTP
// response, connection details or mutable settings are kept. Changed rows get
// new object identities, so their prior bytes can be garbage-collected.
const shelfBytes=new WeakMap();
const closeList=Buffer.from(']'),closeState=Buffer.from(']}');
export function encodeShelf(rows,header){
  if(rows.length<256)return Buffer.from(JSON.stringify(header?{...header,tasks:rows}:rows));
  const parts=[Buffer.from(header?JSON.stringify({...header,tasks:[]}).slice(0,-2):'[')];
  for(const row of rows){
    let bytes=shelfBytes.get(row);
    if(!bytes){
      bytes=Buffer.from(','+JSON.stringify(row));
      if(Object.isFrozen(row))shelfBytes.set(row,bytes);
    }
    parts.push(parts.length===1?bytes.subarray(1):bytes);
  }
  parts.push(header?closeState:closeList);
  return Buffer.concat(parts);
}

// The main table remains the only source of truth. This connection-local queue
// participates in SQLite rollbacks and vanishes on close, including on downgrade.
const summaries=new WeakMap();
function summaryIndex(db){
  if(summaries.has(db))return summaries.get(db);
  db.exec(`
    CREATE TEMP TABLE desk_dirty(id TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TEMP TRIGGER desk_insert AFTER INSERT ON main.tasks BEGIN
      INSERT INTO desk_dirty SELECT new.id WHERE NOT EXISTS(SELECT 1 FROM desk_dirty WHERE id=new.id);
    END;
    CREATE TEMP TRIGGER desk_update AFTER UPDATE ON main.tasks BEGIN
      INSERT INTO desk_dirty SELECT old.id WHERE NOT EXISTS(SELECT 1 FROM desk_dirty WHERE id=old.id);
      INSERT INTO desk_dirty SELECT new.id WHERE NOT EXISTS(SELECT 1 FROM desk_dirty WHERE id=new.id);
    END;
    CREATE TEMP TRIGGER desk_delete AFTER DELETE ON main.tasks BEGIN
      INSERT INTO desk_dirty SELECT old.id WHERE NOT EXISTS(SELECT 1 FROM desk_dirty WHERE id=old.id);
    END;`);
  const projection="SELECT json_object('id',id,'prompt',substr(coalesce(json_extract(data,'$.flow.intent'),json_extract(data,'$.prompt')),1,180),"+
    fields.map(k=>"'"+k+"',json_extract(data,'$."+k+"')").join(',')+
    ",'artifactCount',coalesce(json_array_length(data,'$.artifacts'),0),'flowName',json_extract(data,'$.flow.name'),"+
    "'workflow',CASE WHEN json_extract(data,'$.flow.index') IS NOT NULL THEN json_object("+
      "'step',json_extract(data,'$.flow.index')+1,'count',json_array_length(data,'$.flow.stages'),"+
      "'stage',json_extract(data,'$.flow.stages['||json_extract(data,'$.flow.index')||'].title'),"+
      "'state',CASE WHEN json_extract(data,'$.flow.acceptedAt') IS NOT NULL THEN 'accepted' "+
      "WHEN json_extract(data,'$.flow.nextId') IS NOT NULL THEN 'sent' "+
      "WHEN json_extract(data,'$.status')<>'done' THEN 'open' "+
      "WHEN json_extract(data,'$.flow.index')+1<json_array_length(data,'$.flow.stages') THEN 'handoff' ELSE 'review' END) END,"+
    "'phase',json_extract(data,'$.phase'),'selfBranch',json_extract(data,'$.selfBranch')) AS summary FROM tasks";
  const all=db.prepare(projection),one=db.prepare(projection+' WHERE id=?');
  const changed=db.prepare('SELECT id FROM desk_dirty'),clean=db.prepare('DELETE FROM desk_dirty');
  const generation=db.prepare('PRAGMA data_version');
  const decode=({summary})=>{
    const row=JSON.parse(summary);
    if(!row.workflow)delete row.workflow;else Object.freeze(row.workflow);
    for(const k of ['pinned','archived','parallel','selfBranch'])row[k]=Boolean(row[k]);
    row.revision??=0;
    if(Array.isArray(row.agents))Object.freeze(row.agents);
    return Object.freeze(row);
  };
  function compare(a,b){
    const x=a.updatedAt??a.createdAt??'',y=b.updatedAt??b.createdAt??'';
    return x===y?(a.id===b.id?0:a.id<b.id?-1:1):x<y?1:-1;
  }
  let ordered=[],version;
  const rows=new Map();
  function refresh(){
    const next=generation.get().data_version;
    if(next!==version){
      const full=all.all().map(decode).sort(compare);
      rows.clear();for(const row of full)rows.set(row.id,row);
      ordered=full;version=next;clean.run();return;
    }
    const dirty=changed.all();
    if(!dirty.length)return;
    for(const {id} of dirty){
      const value=one.get(id);
      if(value)rows.set(id,decode(value));else rows.delete(id);
    }
    ordered=[...rows.values()].sort(compare);clean.run();
  }
  const index={
    list(trash){
      if(db.isTransaction)return all.all().map(decode).filter(x=>trash||!x.deletedAt).sort(compare);
      refresh();
      return trash?ordered.slice():ordered.filter(x=>!x.deletedAt);
    },
    lookup(ids){
      refresh();
      return ids.map(id=>{const item=rows.get(id);return !item||item.deletedAt?{id,removed:true}:item});
    }
  };
  summaries.set(db,index);
  return index;
}
export function createHistory({db,task,save,isBusy,onPurge}) {
  const {list,lookup}=summaryIndex(db);
  function purge(current){
    if(!current.deletedAt)throw new Error('只能彻底删除回收站中的对话。');
    const left=current.flow?.previousId&&task(current.flow.previousId);
    const right=current.flow?.nextId&&task(current.flow.nextId);
    const previous=left?.flow?.nextId===current.id?left:null;
    const next=right?.flow?.previousId===current.id?right:null;
    if([previous,next].some(row=>row&&(isBusy(row.id)||['running','queued'].includes(row.status))))
      throw Error('相邻阶段仍在运行，请等待本阶段的交接完成后再彻底删除。');
    const orphan=new Set(attachmentIds(current));
    if(orphan.size){
      for(const row of db.prepare('SELECT data FROM tasks WHERE id<>?').iterate(current.id)){
        for(const id of attachmentIds(JSON.parse(row.data)))orphan.delete(id);
        if(!orphan.size)break;
      }
    }
    current.cleanupPending=true;
    save(current);
    try{onPurge?.([...orphan],current.id)}
    catch(error){throw new Error('独占附件清理未完成，对话已保留在回收站。请解除占用后重试彻底删除。'+error.message,{cause:error})}
    // Preserve the retained stages as a navigable chain without copying the purged row.
    db.exec('BEGIN IMMEDIATE');
    try{
      if(previous){
        if(next)previous.flow.nextId=next.id;else delete previous.flow.nextId;
        save(previous);
      }
      if(next){
        if(previous)next.flow.previousId=previous.id;else delete next.flow.previousId;
        save(next);
      }
      db.prepare('DELETE FROM tasks WHERE id=?').run(current.id);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    return {removed:true};
  }
  function action({id,action,title,index}={}) {
    if(typeof id!=='string'||!id.trim())throw new Error('缺少对话编号。');
    const current=task(id);
    if(!current)throw new Error('对话不存在或已被删除。');
    if(isBusy(id)||['running','queued'].includes(current.status))throw new Error('请等待运行结束或先停止任务。');
    if(current.deletedAt&&!['restore','purge'].includes(action))throw new Error('请先从回收站恢复对话。');
    if(current.cleanupPending&&action!=='purge')throw Error('对话附件已开始清理，请重试彻底删除。');
    switch(action){
      case 'rename':
        if(typeof title!=='string'||!title.trim()||title.trim().length>100||/[\x00-\x1f]/.test(title.trim()))throw new Error('标题须为 1–100 个字符的单行文本。');
        current.title=title.trim();break;
      case 'pin':case 'unpin':current.pinned=action==='pin';break;
      case 'archive':case 'unarchive':current.archived=action==='archive';break;
      case 'delete':current.deletedAt=new Date().toISOString();break;
      case 'restore':
        if(!current.deletedAt)throw new Error('这条对话不在回收站。');
        delete current.deletedAt;current.archived=false;break;
      case 'purge':return purge(current);
      case 'branch':{
        const result=branch(current,index);
        save(result);return result;
      }
      default:throw new Error('无法识别对话操作。');
    }
    save(current);return current;
  }
  return {list,lookup,action};
}
