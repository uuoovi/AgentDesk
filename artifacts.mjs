import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fstatSync,openSync,readFileSync,lstatSync,realpathSync,readdirSync} from 'node:fs';
import {relative,resolve,isAbsolute,extname,basename,join} from 'node:path';
import {zipFolder,attachmentLimit} from './attachment-zip.mjs';
import {privatePath,secretValue} from './material-privacy.mjs';
import {isUtf8} from 'node:buffer';
import {homedir} from 'node:os';

const formats=new Map(Object.entries({
 '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif',
 '.pdf':'application/pdf','.csv':'text/csv','.md':'text/markdown','.txt':'text/plain',
 '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 '.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 '.zip':'application/zip','.html':'application/octet-stream'
}));
const limit=32*1024*1024;
for(const ext of ['.js','.mjs','.cjs','.ts','.tsx','.jsx','.py','.vue','.json','.css','.scss','.yaml','.yml','.sql','.xml','.svg','.htm','.svelte','.toml','.go','.rs','.java','.c','.h','.cpp','.cs'])formats.set(ext,'application/octet-stream');
const inspectText=(path,data)=>/\.(?:[cm]?js|tsx?|jsx|py|vue|json|s?css|ya?ml|sql|xml|svg|html?|svelte|toml|go|rs|java|c|h|cpp|cs|txt|csv|md)$/i.test(path)&&isUtf8(data)&&secretValue.test(data.toString('utf8'));
const digest=buffer=>createHash('sha256').update(buffer).digest('hex');
const controlled=name=>!name.startsWith('.')&&!/^(?:node_modules|vendor|__pycache__|credentials?|secrets?|passwords?|tokens?)(?:\.|$)/i.test(name);
export function verifiedFormat(name,data){
 const type=formats.get(extname(name).toLowerCase());
 if(!type||!data.length||data.length>limit)return;
 if(type==='image/png'){
   if(data.length<45||data.toString('hex',0,8)!=='89504e470d0a1a0a'||data.toString('ascii',12,16)!=='IHDR'||
     data.readUInt32BE(16)*data.readUInt32BE(20)<1||data.readUInt32BE(16)*data.readUInt32BE(20)>120e6||
     data.toString('ascii',data.length-8,data.length-4)!=='IEND'||!data.includes(Buffer.from('IDAT')))return;
 }
 if(type==='image/jpeg'&&(data.length<32||data.toString('hex',0,3)!=='ffd8ff'||data.toString('hex',data.length-2)!=='ffd9'))return;
 if(type==='image/webp'&&(data.length<30||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,15)!=='WEBPVP8'||data.readUInt32LE(4)+8!==data.length))return;
 if(type==='image/gif'&&(data.length<20||!/^GIF8[79]a/.test(data.toString('ascii',0,6))||data.at(-1)!==59))return;
 if(type==='application/pdf'&&data.toString('ascii',0,5)!=='%PDF-')return;
 if(/openxmlformats|application\/zip/.test(type)&&data.toString('ascii',0,2)!=='PK')return;
 return type;
}

function readSafe(root,path){
 if(typeof path!=='string'||isAbsolute(path)||path.includes(':')||privatePath(path)||path.split(/[\\/]/).some(p=>!p||!controlled(p)))throw Error('无效交付文件名。');
 let target=realpathSync(root);
 if(relative(resolve(root),target)!=='')throw Error('项目根目录已被替换。');
 const start=target;
 for(const name of path.split(/[\\/]/)){
   target=join(target,name);
   if(lstatSync(target).isSymbolicLink())throw Error('交付文件不能通过链接读取。');
 }
 const rel=relative(start,realpathSync(target));
 if(isAbsolute(rel)||rel.split(/[\\/]/)[0]==='..')throw Error('路径不在项目内。');
 const info=lstatSync(target);
 if(!info.isFile()||info.nlink>1||info.size>limit)throw Error('交付文件必须为不超过 32 MB 的普通文件。');
 const fd=openSync(target,'r');
 try{
   const actual=fstatSync(fd);
   if(info.dev!==actual.dev||info.ino!==actual.ino||info.size!==actual.size)throw Error('交付文件已被替换。');
   return readFileSync(fd);
 }finally{closeSync(fd)}
}

export function watchOutputs(workspace,{imagesOnly=false,warn=()=>{}}={}){
 const before=new Map();
 const originalImages=new Set(),unverified=new Set();
 let remaining=96*1024*1024;
 function scan(visit){
   let count=0;
   const walk=(dir,depth)=>{
     if(depth>6)return;
     for(const item of readdirSync(dir,{withFileTypes:true})){
       if(++count>4000)return;
       if(!controlled(item.name)||item.isSymbolicLink())continue;
       const target=join(dir,item.name);
       if(item.isDirectory()){walk(target,depth+1);continue}
       const type=formats.get(extname(item.name).toLowerCase());
       if(!item.isFile()||!type||(imagesOnly&&!type.startsWith('image/')))continue;
       const info=lstatSync(target,{throwIfNoEntry:false});
       if(!info?.isFile()||info.nlink!==1||info.size>limit)continue;
       visit(relative(workspace,target).replaceAll('\\','/'),[info.size,info.mtimeMs,info.ino].join(':'));
     }
   };
   walk(workspace,0);
   if(count>4000)warn('项目较大，交付预览仅检查前 4000 个目录项。');
 }
 scan((path,state)=>{
   before.set(path,state);
   if(!imagesOnly)return;
   try{
     if(Number(state.split(':')[0])>remaining){unverified.add(path);return}
     const bytes=readSafe(workspace,path);remaining-=bytes.length;
     originalImages.add(digest(bytes));
   }catch(error){unverified.add(path);warn('本轮跳过无法核实旧版本的图片 · '+(error.code||error.message))}
 });
 if(unverified.size)warn('有 '+unverified.size+' 份已有图片无法逐份核对，本轮不会把这些路径当作生图成果。');
 return taskId=>{
    const files=[];let sum=0,skipped=0;
    scan((path,state)=>{
      if(before.get(path)===state||unverified.has(path))return;
      if(files.length>=12||sum>=attachmentLimit){skipped++;return}
      try{
        const data=readSafe(workspace,path),mime=verifiedFormat(path,data);
        if(!mime){warn('已跳过格式不符的文件 '+path);return}
        if(imagesOnly&&originalImages.has(digest(data))){warn('跳过与已有图片内容相同的文件。');return}
        if(sum+data.length>attachmentLimit){skipped++;return}
        if(inspectText(path,data)){warn('已跳过疑似包含凭据的文本。');return}
        sum+=data.length;
        const id=randomUUID();
        files.push({id,name:basename(path),path,size:data.length,mime,digest:digest(data),url:'api/artifact/'+encodeURIComponent(taskId)+'/'+id});
      }catch(error){warn('预览文件不可读取 · '+(error.code||error.message))}
    });
    if(skipped)warn('超出交付预览范围，另有 '+skipped+' 份候选文件，请到项目目录核对。');
    return files;
 };
}

// Match only an exact image of this real CLI session. Never enumerate neighbouring sessions.
export function verifyImageOrigin(files,sessionId,started,warn,home=process.env.CODEX_HOME||join(homedir(),'.codex')){
 if(typeof sessionId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sessionId)||!Number.isFinite(started))return 0;
 const images=files.filter(f=>f.mime?.startsWith('image/'));
 if(!images.length||!isAbsolute(home)||/^[\\/]{2}/.test(home))return 0;
 try{
   const base=join(home,'generated_images'),root=join(base,sessionId);
   for(const p of [base,root]){
     const stat=lstatSync(p,{throwIfNoEntry:false});
     if(!stat?.isDirectory()||stat.isSymbolicLink())return 0;
   }
   let count=0,budget=attachmentLimit;
   for(const entry of readdirSync(root,{withFileTypes:true}).slice(0,40)){
     if(!entry.isFile()||!/\.(?:png|webp|jpe?g)$/i.test(entry.name))continue;
     const info=lstatSync(join(root,entry.name));
     if(info.mtimeMs<started-1000||info.mtimeMs>Date.now()+1000||info.size>budget||!images.some(x=>x.size===info.size))continue;
     const bytes=readSafe(root,entry.name);budget-=bytes.length;
     const hash=digest(bytes);
     for(const f of images)if(f.digest===hash&&!f.origin){f.origin='codex-session';count++}
   }
   return count;
 }catch(error){warn('已取得图片，未能核对本会话生图原件 · '+(error.code||error.message));return 0}
}

// A bundle is a reference to an exact set of files, never a recursive directory download.
export function changeBundle(task,entries,warn){
 if(!task.workspace||!entries.length)return;
 let size=22;
 const parts=[];
 for(const entry of entries){
   try{
     const bytes=readSafe(task.workspace,entry.path);
     if(inspectText(entry.path,bytes))throw Error('文件可能包含凭据');
     const hash=digest(bytes);
     if(entry.digest&&hash!==entry.digest)throw Error('已改变');
     size+=bytes.length+76+Buffer.byteLength(entry.path)*2;
     if(size>attachmentLimit||parts.length>=2000){warn('本次改动超过打包上限，请打开项目目录获取完整结果。');return}
     parts.push({path:entry.path,digest:hash});
   }catch(error){warn('更改文件无法打包 · '+(error.code||error.message));return}
 }
 const id=randomUUID(),name='本轮改动-'+parts.length+'个文件.zip';
 return {id,name,parts,bundle:true,mime:'application/zip',size,url:'api/artifact/'+encodeURIComponent(task.id)+'/'+id};
}

function readPart(root,part){
  const bytes=readSafe(root,part.path);
  if(digest(bytes)!==part.digest)throw Error('项目文件已更改，请打开项目查看最新版本。');
  if(inspectText(part.path,bytes))throw Error('文件可能包含凭据，无法提供。');
  return bytes;
}

// The client may only request numeric positions in an existing delivery receipt.
export function deliveryPart(task,id,position){
  const entry=task?.artifacts?.find(x=>x.id===id);
  if(!entry||!task.workspace||task.deletedAt)throw Error('找不到交付记录。');
  const parts=entry.bundle?entry.parts:[entry];
  if(!parts?.length)throw Error('交付文件清单为空。');
  if(position===undefined)return {name:entry.name,files:parts.map((part,index)=>({
    index,path:entry.bundle?part.path:entry.name,digest:part.digest
  }))};
  if(!/^(?:0|[1-9]\d{0,3})$/.test(position)||!parts[Number(position)])throw Error('无效的交付文件编号。');
  const part=parts[Number(position)];
  const data=entry.bundle?readPart(task.workspace,part):readArtifact(task,id).data;
  const mime=verifiedFormat(part.path,data);
  return {name:basename(part.path),data,mime:mime?.startsWith('image/')?mime:'application/octet-stream'};
}

export function readArtifact(task,id){
 const item=task?.artifacts?.find(x=>x.id===id);
 if(!item||!task.workspace||task.deletedAt)throw Error('找不到交付记录。');
 if(item.bundle){
    const data=zipFolder(item.parts.map(p=>({path:p.path,data:p})),part=>readPart(task.workspace,part));
    if(item.size!==data.length)throw Error('项目压缩包校验失败。');
    return {item,data};
 }
 const data=readSafe(task.workspace,item.path);
 if(digest(data)!==item.digest||verifiedFormat(item.path,data)!==item.mime)throw Error('文件已更改，请打开项目查看最新版本。');
 return {item,data};
}
