import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {prepareInputs} from './intake.mjs';
const tar=join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe');
test('截断的 RAR 头只作二进制附件保留，不计为可读项目',async()=>{
 const {state}=fixture(),bytes=Buffer.from('526172211a0700ff','hex');
 const out=await prepareInputs([{name:'截断.rar',bytes}],{baseDir:join(state,'inputs')});
 try{
   assert.deepEqual(out.files[0]?.bytes,bytes);
   assert.equal(out.usableCount,0);
   assert.match(out.warnings.join(' '),/截断\.rar.*未自动解包/);
   assert.equal(existsSync(join(out.root,'截断.rar')),false);
 }finally{await out.cleanup()}
});
function fixture(){
  const state=mkdtempSync(join(tmpdir(),'desk-archive-'));
  const root=join(state,'示例 工程');mkdirSync(root);
  writeFileSync(join(root,'构建.txt'),'BUILD-143');
  writeFileSync(join(root,'package.json'),'{"scripts":{"build":"node build.js"}}');
  writeFileSync(join(root,'.env'),'PRIVATE=hidden');
  return {state,root};
}
for(const ext of ['tar','tar.gz','7z']) test(ext+' 以中文名、安全副本和正确顶层根目录接入',async()=>{
 const {state}=fixture();
 const name='项目.'+ext;
 execFileSync(tar,[ext==='tar.gz'?'-czf':'-cf',name,...(ext==='7z'?['--format=7zip']:[]),'示例 工程'],{cwd:state,windowsHide:true,timeout:6000});
 const result=await prepareInputs([{name,bytes:readFileSync(join(state,name))}],{baseDir:join(state,'inputs')});
 try{
   assert.equal(readFileSync(join(result.root,'构建.txt'),'utf8'),'BUILD-143');
   assert.match(result.summary,/build\.js/);assert.equal(existsSync(join(result.root,'.env')),false);
   assert.doesNotMatch(result.summary,/PRIVATE/);
   assert.ok(result.warnings.some(w=>w.includes('排除')));assert.equal(result.files.length,0);
 }finally{await result.cleanup()}
});
test('单个 gzip 文本文件可读取，损坏压缩文件只保留原始历史附件',async()=>{
 const {state}=fixture();
 const bytes=gzipSync('真实日志\n42');
 const out=await prepareInputs([{name:'日志.log.gz',bytes},{name:'断裂.tar.gz',bytes:bytes.subarray(0,9)}],{baseDir:join(state,'inputs')});
 try{
  assert.match(out.summary,/真实日志/);assert.match(out.warnings.join(' '),/断裂/);
  assert.ok(!readdirSync(out.root).includes('断裂.tar.gz'));
 }finally{await out.cleanup()}
});
test('登录相关源代码不会因目录叫 auth 被当成凭据，实际敏感文件仍排除',async()=>{
 const {state}=fixture();
 const {zipFolder}=await import('./attachment-zip.mjs');
 const bytes=zipFolder([{path:'src/auth/login.ts',data:'export const loggedIn=false;'},
  {path:'src/auth.json',data:'{"secret":"not-a-real-secret"}'},{path:'src/auth/pass.pem',data:'private'},
  {path:'src/auth.ts',data:'export const account = "guest";'}],v=>Buffer.from(v));
 const out=await prepareInputs([{name:'code.zip',bytes}],{baseDir:join(state,'inputs')});
 try{
  assert.equal(existsSync(join(out.root,'auth','login.ts')),true);
  assert.equal(existsSync(join(out.root,'auth.ts')),true);
  assert.equal(existsSync(join(out.root,'auth.json')),false);assert.equal(existsSync(join(out.root,'auth','pass.pem')),false);
 }finally{await out.cleanup()}
});
