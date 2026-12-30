// Synthetic providers, a disposable on-disk room and the actual HTTP router. No npm dependencies.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {request} from 'node:http';
import {setTimeout as pause} from 'node:timers/promises';

const agents=['codex','antigravity','workbuddy'];
const ask={prompt:'列出四季的名称。',agents:['workbuddy'],goal:'answer',participation:'solo'};
const timed={timeout:30000};
function post(snapshot,action='save',changes={}){
  const {id,revision,roundStart,version,rows,draft}=snapshot;
  return {id,revision,roundStart,version,action,...(action==='clear'?{}:{rows,draft}),...changes};
}

test('蓝图本机记录 · 实际路由隔离访问，拒绝缺授权、错误来源和超长正文',timed,async t=>{
  const {api,create,read,send,calls}=await lab(t);
  const task=await create(),s=await read(task.id);
  assert.equal(s.id,task.id);assert.equal(s.version,null);assert.equal(s.readOnly,false);
  assert.equal(s.revision,task.revision);assert.equal(s.roundStart,task.roundStart??0);
  assert.equal(s.requirements[0].text,ask.prompt);
  const denied=error=>error.status===403;
  for(const headers of [{'x-agent-desk':''},{origin:'null'}]){
    await assert.rejects(api('blueprint-notes/'+s.id,undefined,headers),denied);
    await assert.rejects(api('blueprint-notes',post(s),headers),denied);
  }
  await assert.rejects(api('blueprint-notes',post(s),{'content-type':'text/plain'}),/JSON/);
  await assert.rejects(send(post(s,'save',{draft:'a'.repeat(32001)})),/长度/);
  await assert.rejects(send(post(s,'save',{draft:'password=example'})),/敏感/);
  await assert.rejects(send(post(s,'save',{revision:s.revision+1})),/版本/);
  await assert.rejects(send(post(s,'save',{roundStart:s.roundStart+1})),/版本/);
  await assert.rejects(send(post(s,'confirm')),/保存/);
  assert.deepEqual(await read(task.id),s);
  assert.equal(calls.length,1);
});

test('蓝图本机记录 · 双窗口保存只接受一份，确认后重启保留，清空阻止旧请求回写',timed,async t=>{
  const {api,create,read,send,calls,restart,inspect,state}=await lab(t);
  const task=await create(),initial=await read(task.id);
  const nonce=randomUUID(),extra='补充-'+nonce;
  const rows=[...initial.rows,{key:'extra-1',text:extra,agent:'',file:'',evidence:''}];
  const {historyVersion}=await api('state');
  const results=await Promise.allSettled(['甲','乙'].map(tag=>send(post(initial,'save',{rows,draft:tag+nonce}))));
  const winners=results.filter(r=>r.status==='fulfilled');
  assert.equal(winners.length,1);assert.match(results.find(r=>r.status==='rejected').reason.message,/冲突/);
  const winner=winners[0].value;
  assert.notEqual(winner.version,null);
  assert.equal(winner.rows.at(-1).text,extra);
  assert.ok(['甲'+nonce,'乙'+nonce].includes(winner.draft));
  assert.deepEqual(await read(task.id),winner);
  await assert.rejects(send(post(winner,'confirm',{draft:'未保存'})),/保存/);
  const confirmed=await send(post(winner,'confirm'));
  assert.ok(Number.isFinite(Date.parse(confirmed.confirmedAt)));
  assert.notEqual(confirmed.version,winner.version);
  assert.equal((await api('state')).historyVersion,historyVersion);
  assert.deepEqual(await api('task/'+task.id),task);
  await restart();
  assert.deepEqual(await read(task.id),confirmed);
  for(const route of ['state','history','usage/data','flows','deliveries','model-evidence','task/'+task.id]){
    assert.ok(!JSON.stringify(await api(route)).includes(nonce),'文稿泄漏到 '+route);
  }
  inspect(db=>{
    for(const table of ['tasks','prefs','desk_dispatch','pending_modules','desk_flows']){
      assert.ok(!JSON.stringify(db.prepare('SELECT * FROM '+table).all()).includes(nonce),table);
    }
    assert.equal(db.prepare('SELECT count(*) n FROM blueprint_notes').get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM desk_dispatch').get().n,0);
  });
  for(const name of readdirSync(state,{recursive:true}).filter(n=>/\.(?:log|jsonl?|txt)$/i.test(n))){
    assert.ok(!readFileSync(join(state,name),'utf8').includes(nonce),'泄漏到临时日志');
  }
  const edited=await send(post(confirmed,'save',{draft:'修改后'}));
  assert.equal(edited.confirmedAt,null);
  const cleared=await send(post(edited,'clear'));
  assert.equal(cleared.draft,'');assert.equal(cleared.rows.length,initial.rows.length);
  assert.equal(cleared.confirmedAt,null);assert.equal(cleared.previous,null);
  await assert.rejects(send(post(initial)),/冲突/);
  await assert.rejects(send(post(confirmed,'confirm')),/冲突/);
  await restart();assert.deepEqual(await read(task.id),cleared);
  assert.equal(calls.length,1);
});

test('蓝图本机记录 · 归档只读，移入回收站不可读写，恢复后旧稿隔离，彻删只清目标任务',timed,async t=>{
  const {api,create,read,send,calls,restart,inspect}=await lab(t);
  const a=await create(),b=await create();
  const change=action=>api('conversation',{action,id:a.id});
  const sa=await send(post(await read(a.id),'save',{draft:'内容甲'}));
  const sb=await send(post(await read(b.id),'save',{draft:'内容乙'}));
  await assert.rejects(send(post(sa,'save',{id:b.id,revision:sb.revision,roundStart:sb.roundStart})),/冲突/);
  await change('archive');
  const archived=await read(a.id);assert.equal(archived.readOnly,true);
  for(const action of ['save','clear','confirm'])await assert.rejects(send(post(archived,action)),/只读/);
  await change('unarchive');await change('delete');
  await assert.rejects(read(a.id),/不可用|回收站/);
  await assert.rejects(send(post(sa)),/不可用|回收站/);
  await change('restore');
  const back=await read(a.id);
  assert.equal(back.stale,true);assert.equal(back.previous.draft,'内容甲');
  assert.equal(back.draft,'');assert.equal(back.confirmedAt,null);
  await assert.rejects(send(post(sa,'clear')),/版本/);
  await send(post(back,'save',{draft:'恢复后新版'}));
  await change('delete');assert.equal((await change('purge')).removed,true);
  await restart();
  await assert.rejects(read(a.id),/不可用|删除/);
  inspect(db=>assert.deepEqual(db.prepare('SELECT id FROM blueprint_notes').all().map(x=>x.id),[b.id]));
  assert.deepEqual(await read(b.id),sb);
  assert.equal(calls.length,2);
});

test('蓝图本机记录 · 运行中拒绝写入，完成后解除只读',timed,async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const {api,read,send,done,calls}=await lab(t,async({signal})=>{
    started.resolve();
    await Promise.race([gate.promise,pause(6000,null,{signal,ref:false}).then(()=>{throw Error('模拟执行超时')})]);
    return '四季。\nAGENT_DONE';
  });
  const {id}=await api('tasks',ask);
  try{
    await Promise.race([started.promise,pause(5000,null,{ref:false}).then(()=>{throw Error('未进入模拟执行器')})]);
    const busy=await read(id);assert.equal(busy.readOnly,true);
    await assert.rejects(send(post(busy)),/只读/);
  }finally{gate.resolve()}
  assert.equal((await done(id)).status,'done');
  assert.equal((await read(id)).readOnly,false);assert.equal(calls.length,1);
});

test('蓝图本机记录 · 六文件真实合并与本机检查可关联，文稿不进入正式验收和下一阶段提示',timed,async t=>{
  const {api,read,send,calls,done}=await lab(t,async({agent,cwd,options})=>{
    if(!options.parallelMember)return '独立复核。\nAGENT_DONE';
    if(agent==='codex'){
      writeFileSync(join(cwd,'engine.js'),'window.DeskLogic={};');
      return '完成。\nAGENT_DONE';
    }
    const files=agent==='workbuddy'?{'storage.js':'window.DeskStore={};','README.md':'使用说明'}:
      {'index.html':'<title>预约</title><script src="app.js"></script>','style.css':'body{color:black}','app.js':'window.ready=true;'};
    return Object.entries(files).map(([path,text])=>'AGENT_FILE '+path+'\n'+text+'\nAGENT_END_FILE').join('\n')+'\n完成。\nAGENT_DONE';
  });
  await api('settings',{enabled:true,maxAuto:3});
  const f=(await api('flows')).find(x=>x.id==='builtin-web');
  const prompt='从零制作一个离线场地预约网站。';
  const job=await done((await api('flow-run',{id:f.id,revision:f.revision,confirm:true,prompt})).id);
  assert.equal(job.status,'done',job.messages.at(-1)?.text);assert.equal(job.mergedFiles.length,6);assert.equal(calls.length,3);
  const s=await read(job.id),before=await api('state');
  assert.deepEqual(s.requirements.map(x=>x.text),[prompt,...f.criteria]);
  assert.deepEqual(s.owners.flatMap(x=>x.files).sort(),[...job.mergedFiles].sort());
  const item=s.evidence.find(x=>x.path==='engine.js');
  assert.equal(item?.state,'pass');
  const rows=structuredClone(s.rows);
  Object.assign(rows[0],{agent:'codex',file:'engine.js',evidence:item.id});
  await assert.rejects(send(post(s,'save',{rows:rows.map((r,i)=>i?r:{...r,agent:'workbuddy'})})),/文件/);
  const nonce=randomUUID();
  rows.push({key:'extra-a',agent:'',file:'',evidence:'',text:'另行检查 '+nonce});
  const saved=await send(post(s,'save',{rows,draft:'本机文稿 '+nonce}));
  assert.deepEqual(saved.rows,rows);
  const confirmed=await send(post(saved,'confirm'));
  assert.ok(confirmed.confirmedAt);assert.equal(calls.length,3);
  assert.equal((await api('state')).historyVersion,before.historyVersion);
  assert.deepEqual(await api('task/'+job.id),job);assert.ok(!job.flow.acceptedAt);
  const materials=await api('flow-materials',{id:job.id,revision:job.revision});
  assert.ok(!JSON.stringify(materials).includes(nonce));
  const child=await done((await api('flow-next',{id:job.id,revision:job.revision,confirm:true})).id);
  assert.equal(child.flow.previousId,job.id);
  assert.equal(calls.length,4);
  assert.ok(!calls.some(c=>c.prompt.includes(nonce)));
  assert.ok(!JSON.stringify(child).includes(nonce));
  assert.equal((await read(child.id)).version,null);
});

// This test file is run by node --test in its own process. Do not probe real local model caches.
async function lab(t,run){
  const temp=mkdtempDisposableSync(join(tmpdir(),'desk-notes-')),state=temp.path,calls=[];
  const prior=new Map();
  let server;
  t.after(async()=>{
    try{await server?.close()}
    finally{
      for(const [key,value] of prior)if(value===undefined)delete process.env[key];else process.env[key]=value;
      temp.remove();
    }
  });
  for(const key of ['USERPROFILE','HOME','CODEX_HOME','GEMINI_CLI_HOME','ProgramFiles','TMP','TEMP','TMPDIR']){
    prior.set(key,process.env[key]);process.env[key]=state;
  }
  assert.equal(homedir(),state,'无法隔离用户目录');
  assert.equal(tmpdir(),state,'无法隔离并行模块目录');
  const {serve}=await import('./server.mjs');
  const launch=()=>serve({state,port:0,status:()=>Object.fromEntries(agents.map(a=>[a,true])),
    usageRoots:Object.fromEntries(['codex','workbuddy','agy'].map(k=>[k,join(state,'empty-'+k)])),
    execute:async(agent,prompt,signal,cwd,items,writable,options)=>{
      const path=relative(state,cwd);
      assert.ok(!isAbsolute(path)&&!path.startsWith('..'),'模拟执行器只能访问实验室目录');
      calls.push({agent,prompt});
      return run?run({agent,cwd,options,signal}):'春夏秋冬。\nAGENT_DONE';
    }});
  server=await launch();
  async function api(route,data,headers={}){
    const base=new URL(server.url);
    assert.equal(base.protocol,'http:');assert.equal(base.hostname,'127.0.0.1');
    assert.match(base.pathname,/^\/[a-f0-9]{48}\/$/);assert.ok(Number(base.port)>0);
    assert.match(route,/^[a-z0-9/-]+$/i);
    // Direct socket, no HTTP proxy or redirect following. All requests expire, including response reads.
    const signal=AbortSignal.any([t.signal,AbortSignal.timeout(8000)]);
    const response=await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:Number(base.port),path:base.pathname+'api/'+route,
        method:data===undefined?'GET':'POST',agent:false,signal,
        headers:{'x-agent-desk':'local','content-type':'application/json',...headers}},resolve);
      req.once('error',reject);req.end(data===undefined?undefined:JSON.stringify(data));
    });
    let text='';response.setEncoding('utf8');
    for await(const part of response)text+=part;
    assert.equal(response.headers['cache-control'],'no-store');
    const value=JSON.parse(text);
    if(response.statusCode<200||response.statusCode>=300){
      throw Object.assign(Error(value.error||'HTTP '+response.statusCode),{status:response.statusCode});
    }
    return value;
  }
  async function done(id){
    for(let n=0;n<240;n++){
      const result=await api('task/'+id);
      if(!['running','queued'].includes(result.status))return result;
      await pause(25,null,{signal:t.signal});
    }
    throw Error('临时任务未能在时限内结束');
  }
  function inspect(fn){
    const db=new DatabaseSync(join(state,'room.sqlite'),{readOnly:true,timeout:1500});
    try{return fn(db)}finally{db.close()}
  }
  return {state,calls,api,done,inspect,
    async restart(){await server.close();server=null;server=await launch()},
    async create(){const job=await done((await api('tasks',ask)).id);assert.equal(job.status,'done');return job},
    read:id=>api('blueprint-notes/'+id),send:data=>api('blueprint-notes',data)};
}
