// Register in studio-ui-test.mjs. The shared fixture provides a real isolated server and mock execute.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

async function synthetic({agent,cwd,options}){
  if(!options.parallelMember)return '仅用于任务隔离验证。\nAGENT_DONE';
  if(agent==='codex'){
    writeFileSync(join(cwd,'engine.js'),'window.DeskLogic={};');
    return '完成。\nAGENT_DONE';
  }
  const files=agent==='workbuddy'?{'storage.js':'window.DeskStore={};','README.md':'离线使用'}:
    {'index.html':'<title>预约</title><script src="app.js"></script>','style.css':'body{color:black}','app.js':'window.ready=true;'};
  return Object.entries(files).map(([name,text])=>'AGENT_FILE '+name+'\n'+text+'\nAGENT_END_FILE').join('\n')+'\n完成。\nAGENT_DONE';
}
const goal='从零写离线校园预约网页';
async function project(fx){
  const {page,click,wait,direct,calls}=fx;
  if(!await page.locator('#hub-flows').isVisible())await click('#toggle-sidebar');
  await click('#hub-flows');await click('[data-use="builtin-web"]');
  await page.fill('#flow-goal',goal);await click('#flow-start');await wait('#module-fix');
  const {tasks}=await direct('state');
  assert.equal(tasks.length,1);
  const job=await direct('task/'+tasks[0].id);
  assert.equal(job.status,'done');assert.equal(job.mergedFiles.length,6);
  assert.deepEqual(calls.map(c=>c.agent).sort(),['antigravity','codex','workbuddy']);
  return job;
}
async function open({page,click,wait},mode='review'){
  await page.locator('#blueprint-toggle').press('Enter');
  await wait('#bp-overview');await click('#bp-nav-'+mode);
  await wait(mode==='review'?'#br-add':'#br-draft');
}
async function persisted(page,action,trigger){
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/blueprint-notes')&&r.request().method()==='POST'&&
      r.request().postDataJSON().action===action,{timeout:8000}),trigger()
  ]);
  assert.equal(response.status(),200);
  const saved=await response.json();
  await page.waitForFunction(()=>document.querySelector('.br-body:enabled #br-save:disabled')!==null);
  return saved;
}
function checkWrites(fx,start,expected){
  const writes=fx.requests.slice(start).filter(r=>r.method==='POST').map(r=>r.path);
  assert.deepEqual(writes,Array(expected).fill('api/blueprint-notes'));
}
async function bounds(page){
  assert.deepEqual(await page.locator('#blueprint-panel').evaluate(panel=>{
    const bad=[],rect=panel.getBoundingClientRect();
    for(const n of [panel,...panel.querySelectorAll('.br-page,.br-row,.br-field,button,input,select,textarea')]){
      if(!n.clientWidth)continue;
      const r=n.getBoundingClientRect();
      if(r.left<rect.left-1||r.right>rect.right+1||
         (!n.matches('input,textarea,select')&&n.scrollWidth>n.clientWidth+1))bad.push(n.id||n.className);
    }
    return bad;
  }),[]);
}

export function registerReviewTests(fixture){
  test('协作蓝图 · 需求核对关联实际成果、补充、保存与确认交接稿，不代替验收，不自动派发',{timeout:46000},async t=>{
    const fx=await fixture(t,{run:synthetic}),{page,click,wait,direct,calls,requests}=fx;
    const job=await project(fx),start=requests.length;
    const read=()=>direct('blueprint-notes/'+job.id);
    const initial=await read();
    assert.equal(initial.version,null);
    await page.evaluate(()=>{
      // Never write to the user's actual clipboard.
      globalThis.__reviewCopies=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(text){globalThis.__reviewCopies.push(text)}}});
    });
    await open(fx);
    const rows=page.locator('#bp-review .br-row'),first=rows.first();
    assert.equal(await rows.count(),job.flow.criteria.length+1);
    assert.equal(await first.locator('.br-goal').textContent(),goal);
    assert.match(await first.innerText(),/未覆盖/);
    await first.locator('.br-agent').selectOption('codex');
    assert.deepEqual(await first.locator('.br-file option').allTextContents(),['未关联','engine.js']);
    await first.locator('.br-file').selectOption('engine.js');
    assert.match(await first.innerText(),/未验证/);
    const proof=initial.evidence.find(e=>e.path==='engine.js'&&e.state==='pass');assert.ok(proof);
    await first.locator('.br-evidence').selectOption(proof.id);
    assert.match(await first.innerText(),/检查通过.*待人工核对/);
    await page.getByRole('button',{name:'补充需求',exact:true}).press('Enter');
    const extra='用键盘可撤销预约';
    assert.equal(await page.locator('.br-extra').evaluate(n=>n===document.activeElement),true);
    await page.fill('.br-extra',extra);await bounds(page);
    await click('#bp-nav-handoff');await wait('#br-generate');
    await click('#br-generate');
    const draft=await page.inputValue('#br-draft');
    for(const value of [goal,extra,'engine.js','storage.js','index.html','待人工核对'])assert.ok(draft.includes(value),value);
    const edited=draft+'\n人工复核备注。';
    await page.fill('#br-draft',edited);
    assert.ok(await page.isDisabled('#br-confirm'));assert.ok(await page.isDisabled('#br-copy'));
    await click('#bp-nav-review');
    assert.equal(await first.locator('.br-evidence').inputValue(),proof.id);
    assert.equal(await page.inputValue('.br-extra'),extra);
    await click('#bp-nav-handoff');assert.equal(await page.inputValue('#br-draft'),edited);
    checkWrites(fx,start,0);assert.equal((await read()).version,null);
    const saved=await persisted(page,'save',()=>click('#br-save'));
    assert.equal(saved.draft,edited);assert.equal(saved.rows.at(-1).text,extra);
    assert.equal(saved.rows[0].evidence,proof.id);assert.equal(saved.confirmedAt,null);
    const confirmed=await persisted(page,'confirm',()=>click('#br-confirm'));
    assert.ok(confirmed.confirmedAt);assert.equal(await page.isDisabled('#br-copy'),false);
    assert.deepEqual(await page.evaluate(()=>globalThis.__reviewCopies),[]);
    await page.getByRole('button',{name:'复制交接稿',exact:true}).press('Enter');
    await page.waitForFunction(()=>globalThis.__reviewCopies.length>0);
    assert.deepEqual(await page.evaluate(()=>globalThis.__reviewCopies),[edited]);
    await page.fill('#br-draft',edited+'改动');
    assert.ok(await page.isDisabled('#br-copy'));assert.ok(await page.isDisabled('#br-confirm'));
    await click('#br-clear');await page.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal((await read()).draft,edited);
    await click('#br-clear');
    const cleared=await persisted(page,'clear',()=>page.getByRole('button',{name:'确认清空需求关联和交接稿',exact:true}).click());
    assert.equal(cleared.draft,'');assert.equal(cleared.confirmedAt,null);
    assert.deepEqual(cleared.rows,initial.rows);
    await click('#bp-nav-review');assert.equal(await page.locator('.br-extra').count(),0);
    assert.equal(await first.locator('.br-agent').inputValue(),'');
    assert.deepEqual(await direct('task/'+job.id),job);assert.ok(!job.flow.acceptedAt);
    assert.equal(calls.length,3);checkWrites(fx,start,3);assert.equal(await page.textContent('#bp-error'),'');
  });

  test('协作蓝图 · 需求及交接稿在 390 暗色长文下可用，键盘切页、任务隔离、无额外写入',{timeout:46000},async t=>{
    const fx=await fixture(t,{run:synthetic,width:390,height:764}),{page,click,wait,direct,calls,requests}=fx;
    await page.emulateMedia({reducedMotion:'reduce'});
    const a=await project(fx);
    const b=await direct('tasks',{agents:['workbuddy'],prompt:'列出四季',goal:'answer',participation:'solo'});
    const until=Date.now()+7000;
    while((await direct('task/'+b.id)).status!=='done'){
      if(Date.now()>until)throw Error('隔离任务未完成');
      await pause(30,null,{signal:t.signal});
    }
    const start=requests.length;
    await page.selectOption('#desk-theme','starlight');
    assert.equal(await page.locator('html').getAttribute('data-desk-scheme'),'dark');
    await open(fx);
    const long='只在任务甲的需求中显示'+'长内容'.repeat(150);
    await click('#br-add');await page.fill('.br-extra',long);await bounds(page);
    await page.locator('#bp-nav-handoff').press('Enter');await wait('#br-draft');
    await click('#br-generate');assert.ok((await page.inputValue('#br-draft')).includes(long));
    await page.fill('#br-draft','甲的私有备注'+long.repeat(25));await bounds(page);
    assert.match(await page.innerText('#bp-handoff'),/未保存/);
    assert.equal(await page.locator('#bp-handoff').evaluate(n=>n.getAnimations({subtree:true}).filter(a=>a.playState==='running').length),0);
    const saved=await persisted(page,'save',()=>click('#br-save'));
    assert.equal(saved.id,a.id);
    async function switchTo(id){
      if(!await page.locator('#history').isVisible())await click('#toggle-sidebar');
      await click('#history [data-task="'+id+'"]');
      await page.waitForFunction(id=>active===id&&chatState.scrollId===id&&taskDetails.get(id)?.status==='done'&&
        document.querySelector('#blueprint-panel').hidden&&!document.querySelector('#blueprint-toggle').hidden,id);
      await open(fx,'handoff');await bounds(page);
    }
    await switchTo(b.id);
    assert.equal(await page.inputValue('#br-draft'),'');
    await click('#br-generate');assert.doesNotMatch(await page.inputValue('#br-draft'),/私有备注|任务甲/);
    await switchTo(a.id);
    assert.equal(await page.inputValue('#br-draft'),saved.draft);
    assert.equal((await direct('blueprint-notes/'+b.id)).version,null);
    assert.equal(calls.length,4);checkWrites(fx,start,1);
  });
}

export function registerScopedFixTests(fixture){
  test('协作蓝图 · 单人追改只向原负责人发送所选文件和追改要求，保留聊天草稿和附件',{timeout:44000},async t=>{
    const run=async call=>call.options.focused?
      'AGENT_PATCH app.js\nwindow.ready=true;\nAGENT_WITH\nwindow.ready=42;\nAGENT_END_PATCH\n局部更新。\nAGENT_DONE':synthetic(call);
    const fx=await fixture(t,{run}),{page,click,wait,calls,direct,requests}=fx;
    const job=await project(fx);
    const conversation='聊天草稿不应外带',filename='聊天附件不能派发.txt',fix='只改 app.js 的预约按钮提示';
    await page.fill('#prompt',conversation);
    await page.locator('#attachment-picker').setInputFiles({name:filename,mimeType:'text/plain',buffer:Buffer.from('该附件只属于原对话')});
    await page.waitForFunction(()=>draftFiles.length===1);
    await click('#blueprint-toggle');await wait('#bp-overview');
    assert.ok(await page.locator('#bp-preview').isVisible(),'已回读的交付才允许预览');
    await click('#bp-preview');await wait('#delivery-index');await click('[data-delivery-file="index.html"]');
    await wait('#delivery-code');assert.equal(await page.locator('#delivery-code script').count(),0);
    assert.match(await page.textContent('#delivery-code'),/script src=/);
    await click('#hub-close');await click('#blueprint-toggle');await wait('#bp-overview');
    await click('[data-person=antigravity]');await wait('#bp-detail');
    await click('#bp-detail [data-file="app.js"]');await wait('#fix-start');
    assert.equal(await page.inputValue('#fix-owner'),'antigravity');
    assert.equal(await page.locator('#fix-owner option').count(),1);
    assert.equal(await page.inputValue('#fix-goal'),'');assert.ok(await page.isDisabled('#fix-start'));
    assert.equal(await page.locator('#fix-all').count(),0);
    assert.equal(await page.locator('#fix-files input:checked').count(),1);
    assert.deepEqual(await page.locator('#fix-files label:has(:checked)').allTextContents(),['app.js']);
    assert.doesNotMatch(await page.innerText('#hub-body'),/聊天附件|聊天草稿/);
    assert.match(await page.innerText('#hub-body'),/额度/);
    await click('#hub-close');
    assert.equal(await page.inputValue('#prompt'),conversation);assert.equal(calls.length,3);
    await open(fx);
    const first=page.locator('.br-row').first();
    await first.locator('.br-agent').selectOption('antigravity');
    await first.locator('.br-file').selectOption('app.js');
    await click('#br-save');await page.waitForFunction(()=>document.querySelector('.br-body:enabled #br-save:disabled'));
    await first.locator('.br-adjust').click();await wait('#fix-start');
    await page.fill('#fix-goal',fix);
    const incoming=page.waitForRequest('**/api/module-fix');
    await click('#fix-start');
    const body=(await incoming).postDataJSON();
    assert.equal(body.id,job.id);assert.equal(body.revision,job.revision);assert.equal(body.agent,'antigravity');
    assert.equal(body.prompt,fix);assert.deepEqual(body.files,['app.js']);assert.deepEqual(body.attachments,[]);
    await page.waitForFunction(()=>el('flow-strip')?.textContent.includes('追改')&&taskDetails.get(active)?.status==='done');
    assert.equal(calls.length,4);assert.equal(calls.at(-1).agent,'antigravity');
    assert.equal(requests.filter(r=>r.path==='api/module-fix').length,1);
    assert.equal(requests.filter(r=>r.path==='api/follow-up').length,0);
    assert.doesNotMatch(calls.at(-1).prompt,/聊天附件|聊天草稿|该附件只属于/);
    assert.equal((await direct('task/'+job.id)).flow.nextId,await page.evaluate(()=>active));
    await click('#history [data-task="'+job.id+'"]');
    await page.waitForFunction(id=>active===id,job.id);assert.equal(await page.inputValue('#prompt'),conversation);
    assert.equal(await page.evaluate(()=>draftFiles[0]?.file.name),filename);
    await click('#blueprint-toggle');await click('[data-person=antigravity]');
    assert.equal(await page.locator('.bp-fix').count(),0,'已交接的来源不能再走单模块入口');
  });
  test('协作蓝图 · 旧版本或只读权限不能绕过原有的单人追改确认',{timeout:40000},async t=>{
    const fx=await fixture(t,{run:synthetic}),{page,click,wait,calls,requests}=fx;
    await project(fx);
    await click('#blueprint-toggle');await wait('#bp-overview');
    await page.evaluate(()=>{agentAccess.antigravity='read'});
    await click('[data-person=antigravity]');
    assert.equal(await page.locator('.bp-fix').count(),0);
    await page.evaluate(()=>{agentAccess.antigravity='workspace'});
    await click('[data-person=codex]');await click('[data-person=antigravity]');
    await click('#bp-detail [data-file="app.js"]');await wait('#fix-start');await page.fill('#fix-goal','修复按钮');
    await page.evaluate(()=>{taskDetails.get(active).revision+=1});
    await click('#fix-start');
    await wait('#hub-error');assert.match(await page.innerText('#hub-error'),/版本|变化/);
    assert.equal(calls.length,3);assert.equal(requests.filter(r=>r.path==='api/module-fix').length,0);
  });
}

