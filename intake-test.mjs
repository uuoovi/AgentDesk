import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { deflateRawSync, crc32 } from 'node:zlib';
import { attachmentStore } from './attachments.mjs';
import { zipFolder, zipNames } from './attachment-zip.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareInputs } from './intake.mjs';

test('prepareInputs reports an unreadable ZIP without forwarding it', async t => {
  const state = mkdtempSync(join(tmpdir(), 'desk-intake-'));
  t.after(() => rmSync(state, {recursive:true, force:true}));
  const archiveDir = join(state, 'attachments');
  mkdirSync(archiveDir);
  const zip = Buffer.from('not-a-zip');
  writeFileSync(join(archiveDir,'project.zip'), zip);
  const result = await prepareInputs([{path:join(archiveDir,'project.zip'),name:'project.zip',mime:'application/zip',size:zip.length,bytes:zip}], {workspace:join(state,'project')});
  assert.ok(result.root);
  assert.ok(result.warnings.some(x=>/ZIP|压缩/.test(x)));
  assert.equal(result.files.length, 0);
  assert.deepEqual(readdirSync(result.root), []);
  await result.cleanup();
});

test('prepareInputs returns text summary without exposing secret contents', async t => {
  const state = mkdtempSync(join(tmpdir(), 'desk-intake-'));
  t.after(() => rmSync(state, {recursive:true, force:true}));
  const dir = join(state, 'attachments'); mkdirSync(dir);
  writeFileSync(join(dir,'README.md'),'hello project');
  writeFileSync(join(dir,'.env'),'API_KEY=secret-value');
  const result = await prepareInputs([{path:join(dir,'README.md'),name:'README.md',mime:'text/plain',size:13,bytes:Buffer.from('hello project')}], {workspace:join(state,'project')});
  assert.ok(result.root && result.root.startsWith(join(state,'input-materials')));
  assert.match(result.summary,/README.md/);
  assert.doesNotMatch(result.summary,/secret-value/);
  assert.match(result.summary,/hello project/);
  assert.notEqual(result.files[0].path,join(dir,'README.md'));
  await result.cleanup();
});

const encode = s => Buffer.from(s).toString('base64');
const zip = entries => zipFolder(entries, value => Buffer.from(value));
function fixture(t) {
  const state = mkdtempSync(join(tmpdir(), 'desk-intake-'));
  t.after(() => rmSync(state, {recursive:true, force:true}));
  const store = attachmentStore(state);
  const load = items => store.load(store.accept(items));
  const baseDir = join(state, 'controlled');
  return { state, store, baseDir, load };
}

test('ZIP directory records, Chinese names, root selection and script details are actually readable', async t => {
  const { store, load, baseDir } = fixture(t);
  const items = load([{ name: '工程.zip', entries: [
    { path:'工程/' }, { path:'工程/src/' }, { path:'工程/空目录/' },
    { path:'工程/package.json', data:encode('{"scripts":{"build":"vite build","test":"node --test"}}') },
    { path:'工程/src/main.js', data:encode('export const message = "项目已就绪";') },
    { path:'工程/README.md', data:encode('使用前安装依赖') },
  ]}]);
  const [a,b] = await Promise.all([prepareInputs(items,{baseDir}),prepareInputs(items,{baseDir})]);
  assert.deepEqual(a.warnings, []);
  assert.equal(a.root,b.root);
  assert.ok(a.root.startsWith(baseDir));
  assert.ok(existsSync(join(a.root,'空目录')));
  assert.match(readFileSync(join(a.root,'src','main.js'),'utf8'),/项目已就绪/);
  assert.match(a.summary,/vite build/);
  assert.match(a.summary,/使用前安装依赖/);
  assert.match(a.summary,/项目已就绪/);
  assert.ok(a.summary.length<=10000);
  assert.ok(zipNames(a.files[0].bytes).includes('工程/src/main.js'));
  assert.notEqual(a.files[0].path, items[0].path);
  await a.cleanup(); await a.cleanup();
  assert.ok(existsSync(b.root));
  await b.cleanup();
  assert.ok(!existsSync(b.root));
  assert.deepEqual(store.get(items[0].id), items[0].bytes);
});

test('folder packaging rejects Windows aliases, path conflicts and directory payloads', t => {
  const { store } = fixture(t);
  for (const path of ['CON.txt','aux ','file:stream','d/..','prn.ini','name.','LPT¹.log','bad?name']) {
    assert.throws(()=>store.accept([{name:'x.zip', entries:[{path,data:''}]}]),/路径/);
  }
  for (const entries of [[{path:'x',data:''},{path:'x/run',data:''}],[{path:'x/',data:'QQ=='}]]) {
    assert.throws(()=>store.accept([{name:'x.zip',entries}]),/路径|目录/);
  }
});

test('secret files and inline credentials are excluded from all prepared outputs', async t => {
  const {load,baseDir} = fixture(t);
  const items = load([{ name:'separate.zip', entries:[
    {path:'p/.env.local',data:encode('TOKEN=hidden-one')},
    {path:'p/server.key',data:encode('hidden-two')},
    {path:'p/config.json',data:encode('{"api_key":"hidden-three"}')},
    {path:'p/README.md',data:encode('safe README')},
  ]},{name:'auth.txt',data:encode('Bearer hidden-four-abcdefghijk12345678')},
  {name:'.env',data:encode('hidden-five')}]);
  const prepared=await prepareInputs(items,{baseDir});
  const tree=readdirSync(prepared.root,{recursive:true,withFileTypes:true}).filter(e=>e.isFile());
  assert.equal(tree.length,1);
  assert.match(prepared.summary,/safe README/);
  assert.doesNotMatch(JSON.stringify([prepared.summary,prepared.warnings]),/hidden-/);
  assert.ok(prepared.files.every(f=>!f.bytes.includes('hidden-')));
  await prepared.cleanup();
});

test('same display names preserve both attachments and mixed archives', async t => {
  const {load,baseDir} = fixture(t);
  const items=load([{name:'材料.txt',data:encode('第一份')},{name:'材料.txt',data:encode('第二份')},
    {name:'工程.zip',entries:[{path:'工程/入口.py',data:encode('print("入口")')}]},
    {name:'项目.rar',data:encode('Rar!')}]);
  const out=await prepareInputs(items,{baseDir});
  assert.equal(new Set(out.files.map(f=>f.path)).size,4);
  assert.match(out.summary,/第一份/); assert.match(out.summary,/第二份/);
  assert.match(out.summary,/入口/);
  assert.match(out.warnings.join(' '),/rar.*(?:不支持|未自动)/i);
  assert.deepEqual(out.files.at(-1).bytes,items.at(-1).bytes);
  await out.cleanup();
});

test('unsafe directories and malformed ZIP records cannot leave partially extracted files', async t => {
  const {load,baseDir} = fixture(t);
  const original = zip([{path:'foo',data:'ok'},{path:'bar',data:'also'}]);
  const c = original.readUInt32LE(original.length-6)+49;
  const l = original.readUInt32LE(c+42);
  const rename = (b,s) => { b.write(s,c+46); b.write(s,l+30); };
  for (const [description,modify] of [
    ['reserved',b=>rename(b,'NUL')],['traversal',b=>rename(b,'../')],
    ['duplicate',b=>rename(b,'FOO')],['symlink',b=>b.writeUInt32LE(0xa0000000,c+38)],
    ['encryption',b=>b.writeUInt16LE(1,c+8)],['crc',b=>b[l+33]^=1],
    ['local header',b=>b[l]=0],['local path mismatch',b=>b[l+30]=88],
    ['extra field',b=>b.writeUInt16LE(65535,l+28)],
    ['central length',b=>b.writeUInt32LE(1,b.length-10)],
    ['oversize',b=>b.writeUInt32LE(0x4ffffff,c+24)],
  ]) {
    const b=Buffer.from(original); modify(b);
    const out=await prepareInputs(load([{name:'a.zip',data:encode(b)}]),{baseDir});
    assert.ok(out.warnings.length,description);
    assert.equal(out.files.length,0,description);
    assert.deepEqual(readdirSync(out.root),[],description);
    await out.cleanup();
  }
});

function deflated(name, data, statedSize=data.length, encodingFlag=0x800) {
  const packed=deflateRawSync(data);
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4);
  local.writeUInt16LE(encodingFlag,6); local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc32(data),14); local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(statedSize,22); local.writeUInt16LE(name.length,26);
  const central=Buffer.alloc(46); central.writeUInt32LE(0x02014b50);
  local.copy(central,6,4,30);
  const end=Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8); end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+name.length,12);
  end.writeUInt32LE(local.length+name.length+packed.length,16);
  return Buffer.concat([local,name,packed,central,name,end]);
}

test('DEFLATE handles Chinese legacy encoding and limits expansion to declared size', async t => {
  const {load,baseDir}=fixture(t);
  const data=Buffer.from('d6d0cec4','hex');
  const archive=deflated(Buffer.concat([data,Buffer.from('.txt')]),data,data.length,0);
  assert.deepEqual(zipNames(archive),['中文.txt']);
  const out=await prepareInputs(load([{name:'中文.zip',data:encode(archive)}]),{baseDir});
  assert.deepEqual(readFileSync(join(out.root,'中文.txt')),data);
  assert.match(out.summary,/中文.txt[^]*中文/);
  await out.cleanup();
  const bad=deflated(Buffer.from('bad'),Buffer.alloc(512*1024),7);
  const limited=await prepareInputs(load([{name:'压缩.zip',data:encode(bad)}]),{baseDir});
  assert.equal(limited.files.length,0);
  assert.ok(limited.warnings.length>0);
  await limited.cleanup();
});

test('Office excerpts read visible XML text and exclude metadata or formulas', async t => {
  const {load,baseDir}=fixture(t);
  const out=await prepareInputs(load([
    {name:'资料.docx',data:encode(zip([{path:'word/document.xml',data:'<w:p><w:t>甲 &amp; 乙</w:t></w:p>'},{path:'word/settings.xml',data:'<s>not-shared</s>'}]))},
    {name:'演示.pptx',data:encode(zip([{path:'ppt/slides/slide1.xml',data:'<a:p><a:t>开场内容</a:t></a:p>'}]))},
    {name:'报表.xlsx',data:encode(zip([{path:'xl/sharedStrings.xml',data:'<sst><si><t>月份</t></si></sst>'},{path:'xl/worksheets/sheet1.xml',data:'<row><c t="s"><v>0</v></c><c><f>not-shared</f><v>2026</v></c></row>'}]))}
  ]),{baseDir});
  for (const match of [/甲 & 乙/,/开场内容/,/月份/,/2026/]) assert.match(out.summary,match);
  assert.doesNotMatch(out.summary,/not-shared/);
  await out.cleanup();
});

test('GIF and WebP images retain their MIME and original bytes', async t => {
  const {load,baseDir}=fixture(t);
  const items=load([{name:'a.gif',data:'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='},
    {name:'b.webp',data:'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'}]);
  const out=await prepareInputs(items,{baseDir});
  assert.deepEqual(out.files.map(i=>i.mime),['image/gif','image/webp']);
  assert.deepEqual(out.files.map(i=>i.bytes),items.map(i=>i.bytes));
  await out.cleanup();
});

test('cancellation never leaves a partial intake directory', async t => {
  const {load,baseDir}=fixture(t);
  const items=load([{name:'ok.txt',data:encode('ok')}]);
  await assert.rejects(prepareInputs(items,{baseDir,signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.ok(!existsSync(baseDir)||!readdirSync(baseDir).length);
});
