import {test} from 'node:test';
import assert from 'node:assert/strict';
import {choose, checkMentions} from './policy.mjs';
import {sourceMissing,taskInputs} from './task-inputs.mjs';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {quickCheck} from './module-store.mjs';
const members=['codex','antigravity','workbuddy'];
const plan=(prompt,options={},info={},enabled=true)=>choose({prompt,goal:'execute',...options},members,[],info,enabled);
test('长素材和“完整翻译”不自动增加付费同事，明确多模块仍按目标协作',()=>{
  for(const prompt of ['把下文完整翻译成英文','总结这篇文章\n'+('参考材料'.repeat(200)),'从 CSV 中提取全部行并整理'])assert.equal(plan(prompt).agents.length,1);
  assert.equal(plan('开发前后端多模块应用',{goal:'project',strategy:'quality'}).agents.length,3);
});
test('智能调度尊重明确点名及范围，无效额度和关闭协作时不自选替身',()=>{
  assert.deepEqual(plan('@WorkBuddy 查一下这段代码',{goal:'answer'}).agents,['workbuddy']);
  assert.deepEqual(plan('@反重力 设计，@Codex 实现。',{goal:'project'}).agents,['antigravity','codex']);
  assert.throws(()=>plan('@codex 阅读代码',{}, {codex:{windows:[{remaining:0}]}}),/点名|额度/);
  assert.throws(()=>plan('@codex @workbuddy 拆分',{}, {},false),/开启|打开/);
  assert.throws(()=>plan('@codex @workbuddy 问答',{goal:'answer'}),/一位|单人/);
  assert.doesNotThrow(()=>checkMentions('邮件发给 team@codex.org',['workbuddy']));
  assert.throws(()=>checkMentions('交给@反重力',['workbuddy']),/范围/);
});
test('只有明确的真实路径能作为工程审查材料，报告无权限、缺失和网络目录',()=>{
 const root=mkdtempSync(join(tmpdir(),'desk-ready 项目-'));
 const check=prompt=>sourceMissing({prompt:'检查当前工程\n'+prompt});
 assert.equal(check('项目目录：'+root),false);
 assert.equal(check('路径：'+join(root,'不存在')),true);
 assert.equal(check('在 '+root+' 内'),true);
 assert.equal(check('\\\\远程主机\\目录'),true);
 assert.equal(check('“'+root+'”'),false);
 assert.equal(sourceMissing({prompt:'如何检查构建脚本？'}),false);
 assert.equal(sourceMissing({prompt:'修复当前代码\n'+String.fromCharCode(96).repeat(3)+'const a=2;'+String.fromCharCode(96).repeat(3)}),false);
});
test('内置读取允许 auth 业务代码，排除凭据、密钥文件及凭据目录内文本',()=>{
 const root=mkdtempSync(join(tmpdir(),'desk-auth-'));
 mkdirSync(join(root,'auth'));mkdirSync(join(root,'credentials'));
 for(const path of ['auth/access.ts','auth.json','cookies.txt','service-account.json','credentials/data.txt','client.ppk','id_ecdsa'])writeFileSync(join(root,path),'example');
 const access=taskInputs({messages:[],workspace:root});
 const read=path=>access.inspect({root:'project',path});
 assert.equal(read('auth/access.ts'),'example');
 for(const file of ['auth.json','cookies.txt','service-account.json','credentials/data.txt','client.ppk','id_ecdsa'])assert.throws(()=>read(file),/凭据/);
});
test('HTML 合并前能发现缺少的本地脚本及样式，同时识别相对目录、原文件、注释、远端和查询参数',async()=>{
 const html='<html><head><!-- <script src="wrong.js"></script> --><link href="../base.css?t=2" rel="stylesheet"></head><body><script src="./应用.js"></script><script src="https://example.invalid/path.js"></script></body></html>';
 const edits=[{path:'ui/index.html',after:html},{path:'ui/应用.js',after:'const value=1'}];
 const check=(e,sources=[])=>quickCheck(e,new AbortController().signal,new Map(sources.map(p=>[p,Buffer.from('a')])));
 const missing=await check(edits);assert.equal(missing.passed,false);assert.match(missing.summary,/base\.css/);
 const complete=await check(edits,['base.css']);assert.equal(complete.passed,true,complete.summary);
 const script=await check(edits.slice(0,1),['base.css']);assert.equal(script.passed,false);assert.match(script.summary,/应用\.js/);
 const loose=await check([{path:'index.html',after:'<script>let snippet=\x27<script src="x.js">\x27</script>'}]);assert.equal(loose.passed,true);
});
