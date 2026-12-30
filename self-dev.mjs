import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {applyProjectEdit} from './project-edits.mjs';

// Only existing product sources cross the workspace boundary. No directory scan.
export const modules=[
  {agent:'codex',title:'调度与业务逻辑',files:'broker.mjs policy.mjs studio.mjs capabilities.mjs desk-review.mjs events.mjs artifacts.mjs task-inputs.mjs reply-model.mjs source-guard.js'.split(' ')},
  {agent:'antigravity',title:'界面、布局与交互',files:'index.html room.js room.css hub.js hub.css chat-ui.js chat-ui.css workspace.js workspace.css team-insights.js studio.css shell.css'.split(' ')},
  {agent:'workbuddy',title:'数据、用量与操作说明',files:'usage.mjs history.mjs meter-worker.mjs meter-codex.mjs meter-astral.mjs meter-workbuddy.mjs dashboard.html dashboard.css dashboard.js README.md'.split(' ')}
].map(m=>({...m,brief:'自我开发 · '+m.title+'。仅实现需求涉及的部分。保持现有 API、权限、历史及更新入口兼容，不修改测试或更新链路。其他成员同时开发，不依赖未约定的新接口。若本模块无需修改，说明核查的文件和原因，最后两行分别写 AGENT_NO_CHANGE 和 AGENT_DONE。'}));
export const codeFiles=modules.flatMap(m=>m.files);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function folder(path){
  const s=lstatSync(path);
  if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(path).toLowerCase()!==path.toLowerCase())throw Error('副本目录包含链接或位置已改变。');
  return path;
}
function read(root,name){
  const file=join(folder(root),name),info=lstatSync(file);
  if(!info.isFile()||info.nlink!==1||info.isSymbolicLink()||info.size>131072)throw Error('源码必须为 128 KB 内的普通文件，禁止链接 · '+name);
  const bytes=readFileSync(file);
  if(bytes.includes(0)||!new TextDecoder('utf8',{fatal:true}).decode(bytes).trim())throw Error('无效文本 · '+name);
  return bytes;
}
export function sourceSnapshot(root){
  return new Map(codeFiles.map(name=>[name,read(root,name)]));
}
export function buildSource(root,workspace,base=sourceSnapshot(root)){
  verifyBase(root,base);
  for(const name of codeFiles)writeFileSync(join(folder(workspace),name),base.get(name),{flag:'wx'});
  return base;
}
export function verifyBase(root,base){
  for(const name of codeFiles)if(!read(root,name).equals(base.get(name)))throw Error('正式版本发生变化，停止更新 · '+name);
}
export function makeRelease(root,workspace,base,files){
  verifyBase(root,base);
  if(!files.length)throw Error('未发现源码变化，取消更新。');
  if(files.some(f=>!codeFiles.includes(f))||new Set(files).size!==files.length)throw Error('更新超出源码范围。');
  const changes=[],hashes={};
  for(const name of codeFiles){
    const before=base.get(name),after=read(workspace,name);
    hashes[name]=digest(before);
    if(!after.equals(before)){
      if(!files.includes(name))throw Error('检测到未声明的修改 · '+name);
      changes.push({name,after:after.toString('utf8'),hash:digest(after)});
    }
  }
  if(files.length!==changes.length)throw Error('合并清单和源码变化不一致。');
  return {changes,hashes};
}
export function checkRelease(root,{changes,hashes}){
  if(!changes.length||changes.length>codeFiles.length||new Set(changes.map(c=>c.name)).size!==changes.length)throw Error('更新清单无效。');
  for(const name of codeFiles)if(digest(read(root,name))!==hashes[name])throw Error('待更新的文件已改变 · '+name);
  for(const c of changes)if(!codeFiles.includes(c.name)||typeof c.after!=='string'||!c.after.trim()||digest(c.after)!==c.hash)throw Error('更新内容未经验证。');
}
export async function installFiles(root,backup,release,boot){
  checkRelease(root,release);
  mkdirSync(backup);folder(backup);
  const steps=release.changes.map(c=>{
    const prior=read(root,c.name);
    writeFileSync(join(backup,c.name),prior,{flag:'wx',flush:true});
    if(digest(read(backup,c.name))!==release.hashes[c.name])throw Error('备份核对失败 · '+c.name);
    return {path:c.name,before:prior.toString('utf8'),after:c.after};
  });
  writeFileSync(join(backup,'manifest.json'),JSON.stringify({hashes:release.hashes,files:release.changes.map(({name,hash})=>({name,hash}))}),{flag:'wx',flush:true});
  const applied=[];
  try{
    for(const edit of steps){
      applied.push(edit);
      applyProjectEdit(root,edit);
    }
    for(const c of release.changes)if(digest(read(root,c.name))!==c.hash)throw Error('安装后核对失败 · '+c.name);
    if(await boot()!==true)throw Error('新版没有通过启动检查');
  }catch(error){
    const problems=[];
    for(const edit of applied.reverse()){
      try{
        if(read(root,edit.path).equals(Buffer.from(edit.before)))continue;
        applyProjectEdit(root,{path:edit.path,before:edit.after,after:edit.before});
      }catch(problem){problems.push(edit.path+' '+problem.message)}
    }
    if(problems.length)throw Error('回退未完成，保留备份 · '+problems.join(' / ')+' · '+error.message,{cause:error});
    throw Error('程序已回退 · '+error.message,{cause:error});
  }
}
export const patchPrompt=[
  '读取当前副本中与你分工相关的源码，使用 Read 或 read_file。只提交局部修改，不要调用写入或终端工具。由协作台验证唯一原文并应用。不要复述整个文件。',
  '回复格式如下，每处替换使用一个独立块，可以提交多个块。标记独占一行，不使用 Markdown 围栏。',
  'AGENT_PATCH 相对文件名','逐字复制唯一的原文片段，保留缩进','AGENT_WITH','替换后的代码','AGENT_END_PATCH',
  '所有块之后写核对说明，最后一行 AGENT_DONE。如果本模块确实无需改动，请说明原因并以 AGENT_NO_CHANGE 和 AGENT_DONE 两行结束。'
].join('\n');
export function acceptPatches(raw,files,baseline,workspace){
  if(!raw||raw.length>500000)throw Error('局部替换内容长度无效。');
  if(!/^AGENT_PATCH /m.test(raw))return null;
  const lines=raw.trim().replaceAll('\r\n','\n').split('\n'),notes=[],next=new Map();
  if(lines.pop()!=='AGENT_DONE')throw Error('提交不完整，未发现结束标记。');
  let blocks=0;
  for(let i=0;i<lines.length;i++){
    if(!lines[i].startsWith('AGENT_PATCH ')){
      if(/^\s*AGENT_/.test(lines[i]))throw Error('意外的替换标记。');
      notes.push(lines[i]); continue;
    }
    const path=lines[i].slice(12).trim();
    if(!files.includes(path)||!baseline.has(path)||++blocks>64)throw Error('替换越界或块数过多。');
    const separator=lines.indexOf('AGENT_WITH',i+1),end=lines.indexOf('AGENT_END_PATCH',i+1);
    if(separator<=i+1||end<=separator||lines.slice(i+1,end).some((x,k)=>i+1+k!==separator&&/^AGENT_/.test(x)))throw Error('替换块不完整。');
    const current=next.get(path)??baseline.get(path).toString('utf8'),nl=current.includes('\r\n')?'\r\n':'\n';
    const from=lines.slice(i+1,separator).join(nl),to=lines.slice(separator+1,end).join(nl);
    if(!from.trim()||current.indexOf(from)===-1||current.indexOf(from)!==current.lastIndexOf(from))throw Error('原文不是唯一匹配 · '+path);
    next.set(path,current.replace(from,()=>to));i=end;
  }
  for(const [path,after] of next)applyProjectEdit(workspace,{path,before:baseline.get(path).toString('utf8'),after});
  return {files:[...next.keys()],text:notes.join('\n')+'\nAGENT_DONE'};
}
