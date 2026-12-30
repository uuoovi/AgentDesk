import {spawnSync} from 'node:child_process';
import {writeFileSync,unlinkSync} from 'node:fs';
import {join,basename} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {attachmentLimit,zipFolder} from './attachment-zip.mjs';

const zipEnd=Buffer.from([80,75,5,6]);
export function archiveKind(name,bytes){
  if(/\.(?:tar(?:\.(?:gz|xz|bz2|zst))?|tgz|tbz2?|txz|tzst|7z|cab)$/i.test(name))return 'archive';
  // The signature alone is not an archive. A main record has to follow it.
  if(/\.rar$/i.test(name)&&bytes.length>=16&&bytes.subarray(0,6).toString('hex')==='526172211a07'
      &&(bytes[6]===0||bytes[6]===1&&bytes[7]===0))return 'archive';
  if(/\.gz$/i.test(name))return 'gzip';
}

// Ask Windows libarchive to repackage to an uncompressed ZIP stream, never to
// extract paths. Only the validated entries from inspectZip can reach disk.
export function toZip(kind,name,bytes,directory,index,remaining){
  if(!remaining)throw Error('解包工作区容量已满。');
  const limit=Math.min(remaining,Math.max(1024*1024,bytes.length*300));
  if(kind==='gzip'){
    const data=gunzipSync(bytes,{maxOutputLength:limit});
    return zipFolder([{path:basename(name).slice(0,-3),data}],value=>value);
  }
  if(process.platform!=='win32'||!process.env.SystemRoot)throw Error('此压缩格式需要 Windows 自带的 tar.exe。');
  const input='source-'+index+'.archive';
  const full=join(directory,input);
  writeFileSync(full,bytes,{flag:'wx',mode:0o600});
  try{
    const command=join(process.env.SystemRoot,'System32','tar.exe');
    const result=spawnSync(command,['-cf','-','--format=zip','--options','zip:compression=store','@'+input],{
      windowsHide:true,shell:false,timeout:8500,stdio:['ignore','pipe','pipe'],cwd:directory,
      maxBuffer:Math.min(attachmentLimit+10240,limit+2*1024*1024),
      env:{SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot}
    });
    if(result.error)throw Error('本机解压失败，可能超时或超出容量限制 · '+(result.error.code||result.error.message),{cause:result.error});
    if(result.status!==0||result.stderr.length)throw Error('系统未能完整读取压缩包。请检查格式及加密状态，或转换成普通 ZIP 后再试。');
    const raw=result.stdout;
    // stdout from bsdtar is block padded. Remove only this known, zero-filled tail.
    const end=raw.lastIndexOf(zipEnd);
    if(end<0||end+22>raw.length||raw.length-end-22>10240||raw.readUInt16LE(end+20)!==0||raw.subarray(end+22).some(n=>n))throw Error('系统返回的压缩包边界无效。');
    if(end+22>limit+2*1024*1024)throw Error('压缩包膨胀超过上限。');
    return raw.subarray(0,end+22);
  }finally{unlinkSync(full)}
}
