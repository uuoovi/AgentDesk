import {createHash} from 'node:crypto';
import {Script} from 'node:vm';
import {extname,posix,basename,dirname,isAbsolute,join} from 'node:path';
import {lstatSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {safeText} from './events.mjs';
import {readArtifact} from './artifacts.mjs';

export function copyWorkspace(baseline, destination) {
  const parent=realpathSync(dirname(destination));
  if(!isAbsolute(destination)||join(parent,basename(destination)).toLowerCase()!==destination.toLowerCase())throw Error('副本目录位置异常。');
  mkdirSync(destination,{mode:0o700});
  const own=lstatSync(destination,{bigint:true});
  try{
    for(const [path,bytes] of baseline){
      if(!path||isAbsolute(path)||path.includes(':')||path.split(/[\\/]/).some(p=>!p||p==='..'||p==='.'))throw Error('无效副本路径。');
      const file=join(destination,path);
      mkdirSync(dirname(file),{recursive:true});
      if(realpathSync(dirname(file)).toLowerCase()!==dirname(file).toLowerCase())throw Error('副本路径发生变化。');
      writeFileSync(file,bytes,{flag:'wx',mode:0o600});
    }
  }catch(error){
    const dir=lstatSync(destination,{throwIfNoEntry:false,bigint:true});
    if(dir?.isDirectory()&&!dir.isSymbolicLink()&&dir.ino===own.ino&&dir.dev===own.dev&&realpathSync(destination).toLowerCase()===destination.toLowerCase()){
      try{rmSync(destination,{recursive:true,maxRetries:2})}
      catch(clean){throw new AggregateError([error,clean],'复制失败且无法移除不完整副本。')}
    }
    throw error;
  }
}

// A source tree and its user-supplied contract are one revision. Local source
// material stays on disk. Only accepted, unmerged text changes are checkpointed.
export function revisionKey(task,baseline) {
 const h=createHash('sha256');
 h.update(JSON.stringify([task.workspace,task.prompt,task.moduleSpecs,task.agents,task.config?.models,task.config?.efforts,
   task.network,task.attachments?.map(f=>f.id),task.messages.filter(m=>m.kind==='user').map(m=>[m.text,m.attachments?.map(f=>f.id)])]));
 for(const path of [...baseline.keys()].sort()){
   const b=baseline.get(path);h.update(JSON.stringify([path,b.length]));h.update(b);
 }
 return h.digest('hex');
}
export function checkFocusVersion(focus,baseline){
  if(!focus)return;
  if(!focus.parts?.length||focus.parts.some(p=>!baseline.has(p.path)||createHash('sha256').update(baseline.get(p.path)).digest('hex')!==p.digest))
    throw Error('交付版本已变化。停止追改，请核对项目当前内容。');
}
export function revisedScope(focus,edits){
  const hashes=new Map(edits.map(e=>[e.path,createHash('sha256').update(e.after,'utf8').digest('hex')]));
  return focus.parts.map(p=>hashes.has(p.path)?{path:p.path,digest:hashes.get(p.path)}:p);
}
export function createModuleStore(db) {
 db.exec('CREATE TABLE IF NOT EXISTS pending_modules(task TEXT NOT NULL, agent TEXT NOT NULL, etag TEXT NOT NULL, changes TEXT NOT NULL, PRIMARY KEY(task,agent))');
 const read=db.prepare('SELECT changes FROM pending_modules WHERE task=? AND agent=? AND etag=?');
 const put=db.prepare('INSERT OR REPLACE INTO pending_modules(task,agent,etag,changes) VALUES (?,?,?,?)');
 const drop=db.prepare('DELETE FROM pending_modules WHERE task=?');
 const overview=db.prepare('SELECT agent FROM pending_modules WHERE task=? ORDER BY agent');
 return {
   store(id,agent,etag,changes){
     const data=JSON.stringify(changes.map(({path,after})=>({path,after})));
     if(Buffer.byteLength(data)>16*1024*1024)throw Error('模块文本超过安全暂存上限，请拆分项目。');
     put.run(id,agent,etag,data);
   },
   restore(id,agent,etag){
     const row=read.get(id,agent,etag);
     return row?JSON.parse(row.changes):null;
   },
   list:id=>overview.all(id).map(x=>x.agent),
   // Recover display and review state after interruption, never the right to install.
   files(id,agent){
     const row=db.prepare('SELECT changes FROM pending_modules WHERE task=? AND agent=?').get(id,agent);
     if(!row)return null;
     const edits=JSON.parse(row.changes);
     if(!Array.isArray(edits)||edits.some(e=>typeof e?.path!=='string'||typeof e.after!=='string'))throw Error('暂存的模块文件损坏。');
     return edits.map(e=>e.path);
   },
   clear:id=>drop.run(id),
   remove:(id,agent)=>db.prepare('DELETE FROM pending_modules WHERE task=? AND agent=?').run(id,agent),
   artifact(id,agent,index){
     const row=db.prepare('SELECT changes FROM pending_modules WHERE task=? AND agent=?').get(id,agent);
     const edit=row&&JSON.parse(row.changes)[index];
     if(!edit||typeof edit.after!=='string')throw Error('没有可恢复的模块文件。');
     return edit;
   }
 };
}

// Syntax only, no project scripts, hooks, dependencies or build commands run.
async function moduleSyntax(text,signal,type='module'){
 await new Promise((ok,no)=>{
   const child=execFile(process.execPath,['--check','--input-type='+type],{timeout:6000,maxBuffer:4000,windowsHide:true,signal,
    env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH}},(error,stdout,stderr)=>{
      if(error)no(Error(String(stderr||error.message).split('\n').find(s=>s.trimStart().startsWith('SyntaxError:'))||'语法检查失败 · '+(error.code??error.message)));
      else ok();
   });
   child.stdin.on('error',no);child.stdin.end(text);
 });
}

// Re-read through the existing digest/format/path checks. Feed code on stdin to
// the bundled Node parser. Never run any snippet, dependency or user shell.
export async function verifyBatchScripts(task,files,signal){
  const run=task.runs?.at(-1);
  if(!run||run.status!=='done'||run.workspace!==task.workspace||run.access!=='workspace'||
     !run.syntaxTargets?.length||!files.length||files.length>12||task.parallel||task.agents.length!==1)return;
  const paths=new Set(run.syntaxTargets);
  if(!files.every(f=>f.digest&&paths.has(f.path.replaceAll('\\','/'))&&/\.[cm]?js$/i.test(f.path)&&f.size<=2*1024*1024))return;
  const details=[],started=Date.now(),limit=AbortSignal.any([signal,AbortSignal.timeout(16000)]);
  try{
    for(const file of files){
      limit.throwIfAborted();
      const {data}=readArtifact(task,file.id),text=data.toString('utf8');
      if(!text.trim()||text.includes('\0'))throw Error('空白或无效的脚本文件。');
      const module=/\.mjs$/i.test(file.path)||/\.js$/i.test(file.path)&&/(?:^|\n)\s*(?:export\s|import\s)/.test(text);
      await moduleSyntax(text,limit,module?'module':'commonjs');
      details.push({path:file.path,digest:file.digest,type:'node --check',exitCode:0});
    }
    limit.throwIfAborted();
    for(const file of files)readArtifact(task,file.id);
  }catch(error){
    signal.throwIfAborted();
    return {type:'syntax',started,ended:Date.now(),passed:false,details,summary:'本机独立语法复核未通过。'+safeText(error.message,180)};
  }
  return {type:'syntax',started,ended:Date.now(),passed:true,details,
    summary:'已对 '+details.length+' 个变更脚本独立运行 node --check，语法通过。未运行项目或做功能验收，未额外调用助手。'};
}
// Only definite static references to local JS/CSS in the actual source tree.
// Do not request remote URLs, evaluate inline code or resolve arbitrary paths on disk.
function checkLocalAssets(path,source,names){
 const page=source.replace(/<!--[\s\S]*?-->/g,'').replace(/(<(?:script|style|textarea|title)\b[^>]*>)[\s\S]*?<\/(?:script|style|textarea|title)\s*>/gi,'$1');
 if(/<base\b[^>]*\bhref\s*=/i.test(page))return 0;
 const missing=[];
 let verified=0;
 for(const [,tag,tail] of page.matchAll(/<(script|link)\b([^>]*)>/gi)){
   const attr=Object.fromEntries(Array.from(tail.matchAll(/\s+([^\s="'<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g),
      ([,key,a,b,c])=>[key.toLowerCase(),a??b??c]));
   const script=tag.toLowerCase()==='script';
   if(!script&&!/\bstylesheet\b/i.test(attr.rel||''))continue;
   const ref=(script?attr.src:attr.href)?.trim().split(/[?#]/,1)[0];
   if(!ref||/^(?:[a-z]+:|\/)|[{}$%]|&\w+;/i.test(ref)||!/\.(?:[cm]?js|css)$/i.test(ref))continue;
   const dest=posix.join(posix.dirname(path),ref.replaceAll('\\','/'));
   if(!names.has(dest.normalize('NFC')))missing.push(ref);
   else verified++;
 }
 if(missing.length)throw Error('缺少本地脚本或样式 '+missing.slice(0,4).join('、'));
 return verified;
}
export async function quickCheck(edits,signal,baseline=new Map()){
 const issues=[],details=[];
 const names=new Set([...baseline.keys(),...edits.map(e=>e.path)].map(s=>s.normalize('NFC')));
 for(const {path,after} of edits){
   signal.throwIfAborted();
   try{
     if(!after.trim()||after.includes('\0'))throw Error('空文本或二进制内容');
     const ext=extname(path).toLowerCase();
     let type='非空文本';
     if(ext==='.json'){JSON.parse(after);type='JSON 语法'}
     else if(ext==='.mjs'||ext==='.js'&&/(?:^|\n)\s*(?:export\s|import\s)/.test(after)){
       await moduleSyntax(after,signal);type='ES 模块语法';
     }else if(ext==='.js'||ext==='.cjs'){new Script(after,{filename:path,displayErrors:false});type='JS 语法'}
     else if(/\.html?$/i.test(path)){
       if(!/<[a-z][^>]*>/i.test(after))throw Error('没有有效的 HTML 标记');
       const count=checkLocalAssets(path,after,names);
       type='HTML 标记'+(count?'及 '+count+' 处本地脚本或样式引用':'');
     }
     details.push({path,type});
   }catch(error){issues.push({path,error:safeText(error.message,180)})}
 }
 const passed=issues.length===0&&details.length>0;
 return {type:'local',passed,details,issues,summary:passed?'本机结构检查通过，共 '+details.length+' 个文件。已核对交付范围、冲突和可识别的 JS、JSON 语法。未运行工程，也未做独立功能验收。':'本机结构或语法检查未通过。'+issues.map(e=>e.path+' · '+e.error).join(' / ').slice(0,450)};
}
