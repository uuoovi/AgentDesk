import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

// Only reachable inside the disposable PDF process. No document scripting,
// document links, automatic actions, external font URLs or network resources.
const directory=fileURLToPath(new URL('./vendor/cmaps/',import.meta.url));
const require=createRequire(new URL('./vendor/pdf.min.mjs',import.meta.url));
export async function pdfText(bytes,budget) {
 if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw Error('找不到 PDF 文件头。');
 if(bytes.length>24*1024*1024||budget.pdfPages<1)throw Error('PDF 超过单份 24 MB 或本轮 80 页的提取范围。');
 const pdf=await import('./vendor/pdf.min.mjs');
 pdf.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',new URL('./vendor/',import.meta.url)).href;
 const job=pdf.getDocument({data:Uint8Array.from(bytes),isEvalSupported:false,enableXfa:false,
   disableFontFace:true,useSystemFonts:false,disableAutoFetch:true,disableRange:true,disableStream:true,
   cMapUrl:directory.replaceAll('\\','/').replace(/\/?$/,'/'),cMapPacked:true,verbosity:0,
   stopAtErrors:true,useWasm:false,maxImageSize:20e6,disableWasm:true});
 const lines=[],previews=[];
 try{
   const doc=await job.promise;
   let pageNo=0,length=0;
   while(pageNo<doc.numPages&&budget.pdfPages>0&&length<65536){
     budget.pdfPages--;
     const page=await doc.getPage(++pageNo);
     try{
       const content=await page.getTextContent({includeMarkedContent:false});
       const line=content.items.map(x=>x.str?(x.str+(x.hasEOL?'\n':' ')):'').join('').trim();
       if(line){
         lines.push('第 '+pageNo+' 页\n'+line.slice(0,65536-length));length+=line.length;
       }else if(budget.previews>0&&pageNo<=2){
         const {createCanvas}=require('@napi-rs/canvas');
         const bounds=page.getViewport({scale:1});
         const scale=Math.min(2,1300/Math.max(bounds.width,bounds.height));
         const viewport=page.getViewport({scale});
         if(!(viewport.width>=1&&viewport.width<=1301&&viewport.height>=1&&viewport.height<=1301))throw Error('PDF 页面尺寸异常。');
         const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
         await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
         const bytes=canvas.toBuffer('image/png');
         if(bytes.length<5*1024*1024){previews.push({pageNo,bytes});budget.previews--}
       }
     }finally{page.cleanup()}
   }
   return {text:lines.join('\n'),previews,scanned:pageNo,pages:doc.numPages,partial:pageNo<doc.numPages||length>65536};
 }catch(error){
   if(error.name==='PasswordException')throw Error('PDF 已加密，请提供有访问权限的未加密副本。');
   throw Error('PDF 无法解析 · '+String(error.message).slice(0,160),{cause:error});
 }finally{await job.destroy()}
}
