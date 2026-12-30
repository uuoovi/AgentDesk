// Only synthetic replies. Clipboard events use an in-memory DataTransfer.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
const timings={timeout:30000};

export function registerStreamTests(fixture){
 test('流式阅读 · 新增即显、旧段不重播、增量节点有界、后台和减效停动',timings,async t=>{
  const {page,calls}=await fixture(t);
  const data=await page.evaluate(()=>{
    const r={agent:'codex',status:'running',events:[],id:'rapid'};
    const task={id:'read-test',agents:['codex'],goal:'answer',status:'running',runs:[r]};
    const d=el('live-reply-text');
    const push=v=>{r.preview=v;placeLiveReply(task);return d.textContent===v};
    placeLiveReply(task);
    const first=push('最初的段落'),old=d.querySelector('[data-stream-tail]'),motion=old.getAnimations()[0];
    const immediate=push('最初的段落\n\n第二段\n\n第三段');
    const latest=d.querySelector('[data-stream-tail]'),anim=latest.getAnimations()[0];
    const timing=anim?.effect.getTiming().duration;
    const previous=old.isConnected&&motion===old.getAnimations()[0];
    push(r.preview);const same=d.querySelector('[data-stream-tail]')===latest;
    let exact=true;
    for(let i=0;i<450;i++)exact=push(r.preview+(i%5?'甲':'🌿'))&&exact;
    const nodes=d.querySelectorAll('*').length;
    const oldKept=old.isConnected;
    const clean=push('换一条新的答复')&&!d.contains(old);
    const rollback=push('换一条')&&push('换一条补充');
    const emoji=push('👩')&&push('👩\u200d💻')&&push('👩\u200d💻e\u0301')&&
      ![...d.querySelectorAll('span')].some(s=>s.textContent.startsWith('\u200d'));
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    push('放到后台\n\n仍可读取');
    const paused=d.getAnimations({subtree:true}).filter(a=>a.playState==='running').length;
    delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
    const inert=push('<img src=x>')&&!d.querySelector('img');
    task.id='another';r.preview='新会话';placeLiveReply(task);
    return {first,immediate,timing,previous,same,exact,nodes,oldKept,clean,rollback,emoji,paused,inert,
      switched:d.textContent==='新会话'&&!d.querySelector('[data-stream-tail]').getAnimations().length};
  });
  t.diagnostic(JSON.stringify(data));
  for(const k of ['first','immediate','previous','same','exact','oldKept','clean','rollback','emoji','inert','switched'])assert.ok(data[k],k);
  assert.ok(data.timing>=350&&data.timing<=440);assert.equal(data.paused,0);assert.ok(data.nodes<=24);
  await page.emulateMedia({reducedMotion:'reduce'});
  const visible=await page.evaluate(()=>{
    const d=el('live-reply-text');
    appendPreview(d,d.textContent+'涟漪',true);
    return [d.textContent,d.getAnimations({subtree:true}).filter(a=>a.playState==='running').length];
  });
  assert.deepEqual(visible,['新会话涟漪',0]);assert.equal(calls.length,0);
 });

 test('流式阅读 · 跨段复制原始换行，4000 字窗口平移保留方向与选中内容，任务切换清理',timings,async t=>{
  const {page,calls}=await fixture(t);
  const data=await page.evaluate(()=>{
    const d=el('live-reply-text'),r={agent:'codex',status:'running',events:[],id:'roll'};
    const task={id:'roll-test',agents:['codex'],goal:'answer',status:'running',runs:[r]};
    const push=v=>{r.preview=v;placeLiveReply(task);if(d.textContent!==v)throw Error('增量正文不一致')};
    const prefix=Array.from({length:720},(_,i)=>'段'+i+'。').join('');
    const text=(prefix+'启动\n\n保留🪴\n\n结束\n\n'+'后'.repeat(1280)).slice(-4000);
    push(text);
    const lines=d.querySelectorAll('.stream-paragraph');
    const first=lines[0].firstChild.firstChild,third=lines[2].firstChild.firstChild;
    const sel=getSelection();sel.setBaseAndExtent(third,2,first,first.length-2);
    const clip=()=>{
      const data=new DataTransfer(),event=new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true});
      d.dispatchEvent(event);return event.defaultPrevented?data.getData('text/plain'):sel.toString();
    };
    const before=clip(),raw=sel.getRangeAt(0).toString();
    push(text.slice(50)+'增'.repeat(50));
    const after=clip(),direction=sel.anchorNode===sel.getRangeAt(0).endContainer;
    const newTail=d.querySelector('[data-stream-tail]')?.textContent;
    task.id='second';push('另一轮');
    return {before,raw,after,direction,newTail,selection:getSelection().toString()};
  });
  assert.equal(data.raw,'启动\n\n保留🪴\n\n结束');assert.equal(data.before,data.raw);
  assert.equal(data.after,data.raw);assert.equal(data.direction,true);assert.equal(data.newTail,'增'.repeat(50));
  assert.equal(data.selection,'');assert.equal(calls.length,0);
 });

 test('流式阅读 · 预览滚动裁切只移除退出窗口的前缀，未变的段落和文本节点不重建',timings,async t=>{
  const {page}=await fixture(t);
  const result=await page.evaluate(()=>{
    const d=el('live-reply-text');
    const text=Array.from({length:140},(_,i)=>'第 '+i+' 段，核对预约场地交接时间和操作要求，补充记录核实。').join('\n\n').slice(-4000);
    const r={id:'roll',agent:'codex',preview:text,status:'running',events:[]};
    const task={id:'window',agents:['codex'],goal:'answer',runs:[r],status:'running'};
    placeLiveReply(task);
    const keep=d.querySelectorAll('.stream-paragraph')[64],origin=keep.firstChild.firstChild;
    let current=text,exact=true;
    for(let i=0;i<40;i++){
      current=(current+'\n\n第 '+i+' 段新记录。').slice(-4000).trim();r.preview=current;placeLiveReply(task);
      exact&&=d.textContent===current;
    }
    const retained=keep.isConnected&&origin.isConnected;
    const tail=d.querySelector('[data-stream-tail]')?.textContent;
    return {exact,retained,tail};
  });
  assert.deepEqual(result,{exact:true,retained:true,tail:'第 39 段新记录。'});
 });

 for(const follow of [false,true])test('流式阅读 · 无选区长文定稿'+(follow?'跟随末尾':'保留上滚阅读位置'),timings,async t=>{
  const gate=Promise.withResolvers();
  const answer=Array.from({length:150},(_,i)=>'预约窗口 '+i+' 号，先确认开放时间，再核对候补登记顺序和能否自动转正。').join('\n\n');
  const {page,wait,click}=await fixture(t,{run:async({options},signal)=>{
    options.onEvent({type:'text',detail:answer});
    await Promise.race([gate.promise,pause(16000,null,{signal,ref:false}).then(()=>{throw Error('预览等待超时')})]);
    return {text:answer+'\nAGENT_DONE',finished:true};
  }});
  const locate=live=>page.evaluate(({live,follow})=>{
    const root=live?el('live-reply-text'):document.querySelector('#transcript .answer .markdown');
    const scroll=el('thread-scroll');
    const line=[...root.querySelectorAll('.stream-paragraph,p')].find(p=>p.textContent.startsWith('预约窗口 85 号'));
    if(!line)throw Error('未发现阅读段落');
    if(live&&!follow)scroll.scrollTop+=line.getBoundingClientRect().top-scroll.getBoundingClientRect().top-9;
    return {top:line.getBoundingClientRect().top,gap:bottomGap()};
  },{live,follow});
  let before;
  try{
    await page.fill('#prompt','长文阅读位置');await page.selectOption('#goal','answer');await click('#send');
    await wait('#live-reply-text:not([hidden])');await page.waitForFunction(()=>bottomGap()<3);
    before=await locate(true);
  }finally{gate.resolve()}
  await wait('#transcript .answer .chat-message-actions');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const after=await locate(false);t.diagnostic(JSON.stringify({before,after}));
  if(follow){assert.ok(before.gap<3);assert.ok(after.gap<3)}
  else{assert.ok(before.gap>300);assert.ok(Math.abs(after.top-before.top)<=2)}
 });

 for(const width of [1440,390])test('流式阅读 · '+width+' 像素长文上滚后定稿，Markdown 与高亮代码读点及选区沿用',timings,async t=>{
  const gate=Promise.withResolvers();
  const answer=Array.from({length:98},(_,i)=>i===73?
    '\x60\x60\x60js\nconst display = "定稿读点73";\nconsole.log(display);\n\x60\x60\x60':
    '### 章节 '+i+'\n\n**第 '+i+' 项** 预约说明。先核对每个时段，再依次查看下一项的变化。\n\n这里是示例项目 '+i+' 的记录。').join('\n\n');
  const {page,wait,click,calls,shot}=await fixture(t,{width,height:810,run:async({options},signal)=>{
    options.onEvent({type:'text',detail:answer});
    await Promise.race([gate.promise,pause(16000,null,{signal,ref:false}).then(()=>{throw Error('预览等待超时')})]);
    return {text:answer+'\nAGENT_DONE',finished:true};
  }});
  const locate=live=>page.evaluate(live=>{
    const root=live?el('live-reply-text'):document.querySelector('#transcript .answer .markdown');
    const word='定稿读点73',walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),scroll=el('thread-scroll');
    for(let n=walk.nextNode();n;n=walk.nextNode()){
      const i=n.data.indexOf(word);if(i<0)continue;
      const range=new Range();range.setStart(n,i);range.setEnd(n,i+word.length);
      if(live){
        scroll.scrollTop+=range.getBoundingClientRect().top-scroll.getBoundingClientRect().top-85;
        getSelection().setBaseAndExtent(n,i+word.length,n,i);
      }
      return {y:range.getBoundingClientRect().top,selected:getSelection().toString(),gap:bottomGap(),
        outside:scroll.scrollWidth-scroll.clientWidth,backward:getSelection().anchorOffset>getSelection().focusOffset};
    }
    throw Error('锚点缺失');
  },live);
  let before;
  try{
    if(width===390)await page.selectOption('#desk-theme','starlight');
    await page.fill('#prompt','演示分段阅读');await page.selectOption('#goal','answer');await click('#send');
    await wait('#live-reply-text:not([hidden])');
    assert.equal(await page.textContent('#live-reply-text'),answer.slice(-4000).trim());
    await page.waitForFunction(()=>bottomGap()<3);
    before=await locate(true);assert.ok(before.gap>200);
    await shot('read-'+width+'-before');
  }finally{gate.resolve()}
  await wait('#transcript .answer .markdown pre code');await wait('#transcript .answer .chat-message-actions');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const after=await locate(false);t.diagnostic(JSON.stringify({before,after}));
  await shot('read-'+width+'-after');
  assert.equal(before.selected,'定稿读点73');assert.equal(after.selected,before.selected);
  assert.ok(after.backward);assert.ok(Math.abs(after.y-before.y)<=2);assert.ok(after.outside<=1);
  assert.equal(await page.locator('#transcript .answer .markdown').evaluate(e=>e.getAnimations().length),0);
  assert.equal(await page.locator('#live-reply-text').textContent(),'');
  await page.evaluate(()=>getSelection().removeAllRanges());
  await click('#latest');await page.waitForFunction(()=>bottomGap()<3);
  assert.equal(calls.length,1);
 });
}
