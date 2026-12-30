import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {prepareInputs} from './intake.mjs';
function onePage(text){
 const content='BT /F1 14 Tf 40 160 Td ('+text+') Tj ET';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 250] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream'];
 let data='%PDF-1.7\n';const offsets=[];
 for(const [i,obj] of objects.entries()){offsets.push(data.length);data+=i+1+' 0 obj\n'+obj+'\nendobj\n'}
 const xref=data.length;
 data+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
  'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(data);
}
const read=bytes=>prepareInputs([{name:'校历.pdf',bytes}],{baseDir:mkdtempSync(join(tmpdir(),'desk-pdf-'))});
test('PDF 子进程异常退出和截断的回执不能被误认为空文档',async()=>{
 const {decodePdf}=await import('./pdf-process.mjs');
 const budget={pdfPages:3,previews:1};
 assert.throws(()=>decodePdf({status:-1073741819,stdout:Buffer.alloc(0)},budget),/进程.*-1073741819/);
 assert.throws(()=>decodePdf({status:0,stdout:Buffer.from('bad')},budget),/回执/);
 assert.throws(()=>decodePdf({error:Object.assign(new Error('模拟超时'),{code:'ETIMEDOUT'})},budget),/超时/);
 assert.throws(()=>decodePdf({status:0,stdout:Buffer.from('{"text":"","scanned":4,"pages":10,"previews":[]}')},budget),/超出/);
 assert.deepEqual(budget,{pdfPages:3,previews:1});
});
test('同轮多份 PDF 预览页数共享预算，文档与页面不串用',async t=>{
 const baseDir=mkdtempSync(join(tmpdir(),'desk-pdf-multi-'));
 const input=await prepareInputs(['','ABC123','',''].map((text,i)=>({name:'例子'+i+'.pdf',bytes:onePage(text)})),{baseDir});
 t.after(input.cleanup);
 assert.equal(input.files.filter(f=>f.mime==='image/png').length,2,JSON.stringify(input.warnings));
 assert.equal(input.files.filter(f=>f.name.endsWith('.pdf')).length,4);
 assert.match(input.summary,/ABC123/);assert.equal(input.usableCount,4);
});
test('PDF 文本层经本地解析送入摘要，文件字节不变',async t=>{
 const data=onePage('CAMPUS BUILD 372');const input=await read(data);t.after(input.cleanup);
 assert.match(input.summary,/CAMPUS BUILD 372/,JSON.stringify(input.warnings));assert.deepEqual(input.files[0].bytes,data);
 assert.equal(input.warnings.length,0);
});
test('PDF 有误、无文本、包含密钥都须明确说明，不能盲传',async t=>{
 for(const bytes of [Buffer.from('%PDF-1.7\nbroken'),onePage(''),onePage('password=do-not-share-this')]){
   const input=await read(bytes);t.after(input.cleanup);
   assert.ok(input.warnings.length);assert.doesNotMatch(input.summary,/do-not-share/);
   if(bytes.includes('do-not-share'))assert.equal(input.files.length,0);
   if(bytes.includes('() Tj')){
     assert.ok(input.files.some(f=>f.mime==='image/png'&&f.bytes.length>100),JSON.stringify(input.warnings));
   }
 }
});
