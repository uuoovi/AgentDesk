import {spawnSync} from 'node:child_process';
import {isMainThread} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {pdfText} from './pdf-extract.mjs';

// PDF.js loads a native canvas binding. Never load that binding in a worker
// belonging to the long-lived HTTP service. Each parser gets only one input.
const parser=fileURLToPath(import.meta.url);
const maxBytes=24*1024*1024;
export function decodePdf(result,budget){
  if(result.error)throw Error(result.error.code==='ETIMEDOUT'?'PDF 解析超时。':'PDF 解析进程启动或通信失败 · '+(result.error.code||result.error.message),{cause:result.error});
  if(result.status!==0)throw Error('PDF 解析进程异常退出 · '+(result.status??result.signal??'未知')+'。其他材料不受影响。');
  let data;
  try{data=JSON.parse(result.stdout.toString('utf8'))}
  catch(error){throw Error('PDF 解析回执不完整。',{cause:error})}
  if(data?.error)throw Error(String(data.error).slice(0,220));
  if(!data||typeof data.text!=='string'||data.text.length>70000||!Array.isArray(data.previews)
    ||!Number.isInteger(data.scanned)||!Number.isInteger(data.pages)||data.scanned<0
    ||data.scanned>budget.pdfPages||data.scanned>data.pages||data.previews.length>budget.previews)throw Error('PDF 回执不合法或超出本轮提取范围。');
  const previews=data.previews.map(({pageNo,bytes})=>{
    if(!Number.isInteger(pageNo)||pageNo<1||pageNo>data.scanned||typeof bytes!=='string')throw Error('PDF 预览回执不合法。');
    const png=Buffer.from(bytes,'base64');
    if(png.length>5242880||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('PDF 预览回执不是有效的 PNG。');
    return {pageNo,bytes:png};
  });
  budget.pdfPages-=data.scanned;
  budget.previews-=previews.length;
  return {...data,previews};
}
export function readPdfIsolated(bytes,budget){
  if(isMainThread)throw Error('仅允许从附件解析线程调用 PDF 解析进程。');
  if(bytes.length>maxBytes||budget.pdfPages<1)throw Error('PDF 超过单份 24 MB 或本轮 80 页的提取范围。');
  const env=Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const result=spawnSync(process.execPath,['--max-old-space-size=224',parser,'--pdf-stdin',String(budget.pdfPages),String(budget.previews)],{
    input:bytes,env,windowsHide:true,shell:false,timeout:11000,maxBuffer:16*1024*1024,stdio:['pipe','pipe','pipe']
  });
  return decodePdf(result,budget);
}
if(isMainThread&&process.argv[1]===parser&&process.argv[2]==='--pdf-stdin'){
  const budget={pdfPages:Number(process.argv[3]),previews:Number(process.argv[4])};
  try{
    if(!Number.isInteger(budget.pdfPages)||budget.pdfPages<1||budget.pdfPages>80||
       !Number.isInteger(budget.previews)||budget.previews<0||budget.previews>2)throw Error('PDF 配额无效。');
    const data=await pdfText(readFileSync(0),budget);
    process.stdout.write(JSON.stringify({...data,previews:data.previews.map(x=>({...x,bytes:x.bytes.toString('base64')}))}));
  }catch(error){
    process.stdout.write(JSON.stringify({error:error.message||'PDF 解析失败。'}));
  }
}
