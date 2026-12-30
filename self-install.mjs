import {fork,spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,writeFileSync,readFileSync,lstatSync} from 'node:fs';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {folder,installFiles,checkRelease} from './self-dev.mjs';

const entry=fileURLToPath(import.meta.url),root=dirname(entry),state=join(root,'.local');
const exe=join(root,'AgentDesk.exe'),isolated=process.argv.includes('--isolated-smoke');
const forkOptions={cwd:root,windowsHide:true,detached:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']};
const flags=isolated?['--isolated-smoke']:[];
function receive(peer,type,timeout=30000){
  return new Promise((ok,no)=>{
    const timer=setTimeout(()=>fail(Error('更新握手超时 · '+type)),timeout);
    function clear(){
      clearTimeout(timer);peer.off('message',message);peer.off('exit',exit);peer.off('disconnect',exit);peer.off('error',fail);
    }
    function fail(error){clear();no(error)}
    function exit(){fail(Error('更新进程提前退出 · '+type))}
    function message(data){
      if(data?.type==='error')return fail(Error(data.detail));
      if(data?.type===type){clear();ok(data)}
    }
    peer.on('message',message);peer.once('exit',exit);peer.once('disconnect',exit);peer.once('error',fail);
  });
}
function historyHash(id){
  const db=new DatabaseSync(join(state,'room.sqlite'),{readOnly:true,timeout:5000});
  try{
    const row=JSON.parse(db.prepare('SELECT data FROM tasks WHERE id=?').get(id)?.data??'null');
    if(!row?.selfDev||row.status!=='review')throw Error('找不到已验收的原任务。');
    if(db.prepare("SELECT count(*) n FROM tasks WHERE json_extract(data,'$.status') IN ('queued','running')").get().n)
      throw Error('检测到活动任务，取消更新。');
    const hash=createHash('sha256');
    for(const table of ['tasks','prefs'])for(const item of db.prepare('SELECT * FROM '+table+' ORDER BY id').iterate())hash.update(JSON.stringify(item));
    return hash.digest('hex');
  }finally{db.close()}
}
async function checkpoint(save){
  for(const file of ['room.sqlite','meter.sqlite']){
    const db=new DatabaseSync(join(state,file),{readOnly:true,timeout:5000});
    const dest=join(save,file);
    try{await backup(db,dest)}finally{db.close()}
    const copy=new DatabaseSync(dest,{readOnly:true,timeout:5000});
    try{if(copy.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('备份完整性检查失败。')}
    finally{copy.close()}
  }
}
async function closeDesktop(){
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const script="$ErrorActionPreference='Stop'; $all=@(Get-Process -Name AgentDesk -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:DESK_EXE}); if($all.Count -gt 1){throw 'Window conflict'}; if($all.Count -eq 1){$p=$all[0];if(!$p.CloseMainWindow() -or !$p.WaitForExit(16000)){throw 'Desktop did not close normally'}}";
  await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',script],{cwd:root,windowsHide:true,env:{...process.env,DESK_EXE:exe},timeout:23000});
}
async function stopChild(child){
  if(child&&child.exitCode===null&&child.signalCode===null&&child.pid){
    const finished=once(child,'exit',{signal:AbortSignal.timeout(9000)});
    child.kill();
    await finished;
  }
}
async function startDesktop(id,ok,message,expected){
  const service=fork(join(root,'server.mjs'),['--check-update',...flags],forkOptions);
  let app;
  try{
    await receive(service,'service',25000);
    const ready=receive(service,'ui',45000);
    app=spawn(exe,flags,{cwd:root,detached:true,windowsHide:isolated,stdio:'ignore'});
    await Promise.race([ready,once(app,'exit').then(()=>{throw Error('桌面窗口提前退出。')})]);
    if(expected&&historyHash(id)!==expected)throw Error('会话或偏好发生变化。');
    const confirmed=receive(service,'committed',12000);
    service.send({type:'commit',id,ok,message});
    await confirmed;
    service.disconnect();service.unref();app.unref();
    return true;
  }catch(error){
    try{await stopChild(app)}finally{await stopChild(service)}
    throw error;
  }
}
export async function handoff(id,release,shutdown){
  checkRelease(root,release);
  const child=fork(entry,['--apply',...flags],forkOptions);
  try{
    await receive(child,'online',15000);
    const waiting=receive(child,'prepared',35000);
    child.send({type:'plan',id,release});
    await waiting;
    await shutdown();
    child.send({type:'closed'},error=>{
      if(error){console.error('更新进程未确认关闭',error.message);process.exit(1)}
      process.exit(0);
    });
  }catch(error){
    if(child.connected)child.disconnect();
    throw error;
  }
}
async function apply(){
  const incoming=receive(process,'plan');
  process.send({type:'online'});
  const {id,release}=await incoming;
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无效更新任务。');
  folder(state);checkRelease(root,release);
  const expected=historyHash(id);
  const save=mkdtempSync(join(state,'self-backup-'));
  const status=message=>writeFileSync(join(save,'update.txt'),message,{flush:true});
  status('准备更新 · '+id);
  const info=lstatSync(exe);
  if(!info.isFile()||info.isSymbolicLink())throw Error('桌面启动器不可用。');
  await closeDesktop();
  const closed=receive(process,'closed',45000);
  process.send({type:'prepared'});
  await closed;
  try{
    if(historyHash(id)!==expected)throw Error('窗口关闭期间会话已改变。');
    await checkpoint(save);
    await installFiles(root,join(save,'source'),release,()=>startDesktop(id,true,
      '已更新 '+release.changes.length+' 个文件，重启及会话核验通过。',expected));
  }catch(error){
    const detail=error.message.slice(0,400);
    try{
      if(detail.includes('回退未完成'))throw error;
      await startDesktop(id,false,'未更新 · '+detail,null);
    }finally{status('更新失败 · '+detail)}
    return;
  }
  status('更新成功 · '+id);
}
if(process.argv[1]&&resolve(process.argv[1])===entry&&process.argv.includes('--apply')&&process.send){
  try{await apply()}
  catch(error){
    if(process.connected)process.send({type:'error',detail:error.message.slice(0,400)});
    else writeFileSync(join(state,'self-install-error.txt'),new Date().toISOString()+' '+error.message.slice(0,400));
    process.exitCode=1;
  }
}
