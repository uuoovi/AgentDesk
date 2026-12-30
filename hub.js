// Local project views. All strings from tasks, model receipts and user templates are text nodes.
const deskHub=(()=>{
  const titles={tasks:'任务看板',flows:'工作流',files:'交付物',models:'模型中心'};
  const desc={
    tasks:'在同一处跟进协作进度，优先处理需要你确认的任务。',
    flows:'先定分工，再逐步确认。保存的流程可重复使用，每次运行保留独立快照。',
    files:'按原任务找回交付文件。读取时检查原件，改动或移走的文件会提示你核对。',
    models:'候选来自本机客户端。实际回执来自已结束的对话，移入回收站的记录不在内。'
  };
  let epoch=0,page='',locked=false,dirty=false,returnTo,pick,lastVersion,updateList;
  let releasePreview;
  function cleanupPreview(){releasePreview?.();releasePreview=undefined}
  const id=(key,item)=>{item.id=key;return item};
  const body=()=>el('hub-body'),view=()=>el('app-studio');
  const div=(cls,...children)=>{const b=node('div','',cls);b.append(...children);return b};
  const txt=s=>node('p',s,'hub-hint');
  const row=(...children)=>div('hub-row',...children);
  function button(label,fn,cls='',icon=''){
    const b=icon?chatButton(icon,label,fn,cls):node('button',label,cls);
    b.type='button';b.onclick=fn;return b;
  }
  function tag(b,attr,value){b.dataset[attr]=value;return b}
  function field(title,control){const label=node('label','','hub-field');label.append(node('span',title),control);return label}
  function input(key,value='',hint='',limit=0,multi=false){
    const control=id(key,node(multi?'textarea':'input'));
    control.value=value;control.placeholder=hint;if(limit)control.maxLength=limit;
    if(multi)control.rows=3;
    return control;
  }
  function choices(values,selected,label){
    const c=node('select');c.setAttribute('aria-label',label);
    for(const [value,name] of Object.entries(values))c.add(new Option(name,value));
    c.value=selected;return c;
  }
  function error(e){
    const area=el('hub-error');area.textContent=e?.message??String(e);area.hidden=false;
    area.scrollIntoView({block:'nearest'});
  }
  function status(message){
    const area=el('hub-status');area.textContent=message;area.hidden=!message;
  }
  function leave(){
    if(locked)return false;
    if(dirty&&!window.confirm('尚有未保存的修改。要放弃修改吗？'))return false;
    dirty=false;return true;
  }
  function display(key){
    if(key!=='room')deskBlueprint.close();
    closeChatPanels();
    if(hudSelectedAgent)closeHudDrawer();
    const room=el('room-workspace');
    const previous=room.dataset.view;
    room.dataset.view=key;
    document.querySelector('main > .content').hidden=key!=='room';
    el('usage-workspace').hidden=key!=='usage';
    view().hidden=!titles[key];
    if(previous&&previous!==key&&key!=='room')deskMotion.appear(key==='usage'?el('usage-workspace'):view(),5,245);
    el('view-location').hidden=key==='room';
    el('view-location').textContent=titles[key]||'用量分析';
    for(const b of document.querySelectorAll('.sidebar [data-hub],.sidebar [data-page]')){
      if((b.dataset.hub||b.dataset.page)===key)b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
  }
  function exit(key='room'){
    if(page&&!leave())return false;
    close(key);return true;
  }
  function close(key='room'){
    ++epoch;dirty=false;page='';updateList=null;cleanupPreview();
    display(key);body().replaceChildren();el('hub-actions').replaceChildren();
    if(key==='room'&&returnTo?.isConnected)returnTo.focus({preventScroll:true});
    returnTo=undefined;
  }
  function screen(key,title=titles[key],hint=desc[key]){
    ++epoch;dirty=false;updateList=null;page=key;cleanupPreview();
    el('hub-title').textContent=title;el('hub-description').textContent=hint;
    el('hub-error').hidden=true;status('');body().replaceChildren();el('hub-actions').replaceChildren();
    if(view().hidden){returnTo=document.activeElement;el('model-config').open=false}
    display(key);
    el('hub-scroll').scrollTop=0;el('hub-title').focus({preventScroll:true});
    return epoch;
  }
  async function guarded(fn){
    if(locked)return;
    const n=epoch;locked=true;el('hub-error').hidden=true;status('正在处理…');
    const panel=body();panel.inert=true;view().setAttribute('aria-busy','true');
    try{await fn()}
    catch(e){if(n===epoch&&!view().hidden)error(e);else notice(e.message)}
    finally{locked=false;panel.inert=false;view().removeAttribute('aria-busy');if(n===epoch)status('')}
  }
  async function open(key,task,preset){
    if(!leave())return;
    const generation=screen(key);
    try{
      if(key==='tasks'){tasks();return}
      status('正在读取本地记录…');
      const data=await api({flows:'flows',files:'deliveries',models:'model-evidence'}[key]);
      if(generation!==epoch)return;
      status('');
      if(key==='flows'&&preset){
        const selected=data.find(f=>f.id===preset&&!f.deletedAt);
        if(!selected)throw Error('这个流程已移除，请选择其他流程。');
        reviewStage(selected);
      }else if(key==='flows')flows(data);
      else if(key==='files')deliveries(data);
      else models(data,task);
    }catch(e){
      if(generation!==epoch)return;
      status('');error(e);body().append(button('重新读取',()=>open(key,task,preset),'','restore'));
    }
  }
  function jump(task){
    closeChatPanels();showPage('room');showShelf(task.archived?'archive':'current');
    select(task.id);
    if(task.messages)showTask(cacheChatTask(task));
    void refresh();
  }
  async function visit(key){
    const n=epoch,was=active;
    try{
      const t=await api('task/'+encodeURIComponent(key));
      if(n!==epoch||was!==active)return;
      close();jump(t);
    }catch(e){if(!view().hidden&&n===epoch)error(e);else notice(e.message)}
  }
  function commit(t){
    ++chatState.change;cacheChatTask(t);close();jump(t);
    if(t.alreadySubmitted)notice('找到这次提交的原任务，没有重复派发。');
  }
  function queryBox(placeholder){
    const q=input('hub-search','',placeholder,250);q.type='search';q.setAttribute('aria-label',placeholder);
    return q;
  }
  function pages(items,render,empty){
    const list=el('hub-list');list.replaceChildren();
    if(!items.length){list.append(div('hub-empty',node('strong',empty),txt('可以更换筛选条件或清空搜索。')));return}
    let cursor=0;
    const more=button('加载更多',()=>populate(true),'hub-more','down');
    function populate(focus){
      more.remove();
      const start=cursor;
      const next=items.slice(cursor,cursor+40);
      list.append(...next.map(render));cursor+=next.length;
      if(cursor<items.length)list.append(more);
      if(focus)list.children[start]?.querySelector('button')?.focus();
    }
    populate(false);
  }
  const flowStatus={handoff:'待交接',review:'待验收',sent:'已交接',accepted:'已验收'};
  const attention=t=>!t.archived&&(['handoff','review'].includes(t.workflow?.state)||['review','waiting','blocked','failed','paused'].includes(t.status));
  const lane=t=>t.archived?'done':running(t)?'live':['blocked','paused','failed'].includes(t.status)?'blocked':attention(t)?'todo':'done';
  const stateOf=t=>t.archived?'已归档':flowStatus[t.workflow?.state]||labels[t.status]||'其他';
  let boardMode=true;
  const running=t=>['running','queued'].includes(t.status);
  const time=t=>t?stamp(t):'';
  const filter=(q,value)=>q.value.trim().toLocaleLowerCase().split(/\s+/).every(s=>value.toLocaleLowerCase().includes(s));
  function tasks(){
    const search=queryBox('搜索任务、工作流或助手');
    const filters=div('hub-tabs'),list=id('hub-list',div('hub-list'));
    body().append(div('hub-toolbar',filters,search),list);
    let mode='all';
    const options={all:['全部',t=>!t.archived],needs:['待处理',attention],active:['进行中',t=>!t.archived&&running(t)],workflow:['工作流',t=>!t.archived&&!!t.flowName],ended:['已完成',t=>!t.archived&&t.status==='done'&&!attention(t)],archive:['归档',t=>t.archived]};
    const board=id('hub-board-view',button('看板',()=>{boardMode=true;paint()},'hub-quiet','board'));
    const rows=id('hub-list-view',button('列表',()=>{boardMode=false;paint()},'hub-quiet','layers'));
    el('hub-actions').append(div('hub-tabs',board,rows));
    const tabs=Object.entries(options).map(([key,[label]])=>{
      const b=button(label,()=>{mode=key;paint()});filters.append(b);
      return {b,key,label};
    });
    function card(t){
      const state=stateOf(t),w=t.workflow;
      const badge=tag(node('span',state,'hub-pill'),'tone',t.archived?'':running(t)?'live':attention(t)?'warn':t.status==='done'?'ok':'');
      const lead=tag(button('',()=>visit(t.id),boardMode?'hub-card-button':'hub-task'),'openTask',t.id);
      const stage=w?w.step+'/'+w.count+' '+w.stage:t.phase;
      const title=chatTitle(t),people=(t.agents||[]).map(a=>names[a]).join(' · ');
      const info=[t.flowName,stage,t.artifactCount?t.artifactCount+' 件交付':''].filter(Boolean).join(' · ');
      lead.title=title+'\n'+[people,info].filter(Boolean).join('\n');
      const updated=node('time',time(t.updatedAt||t.createdAt));
      if(boardMode){
        lead.append(div('hub-card-top',badge,chatIcon('arrow')),node('strong',title),
          node('small',info||'独立对话'),node('span',people,'hub-assignees'),updated);
        return lead;
      }
      lead.append(badge,div('hub-text',node('strong',title),node('small',[people,info].filter(Boolean).join(' · '))),updated,chatIcon('arrow'));
      return div('hub-task-row',lead);
    }
    function columns(items){
      list.replaceChildren();
      const buckets={todo:[],live:[],blocked:[],done:[]};
      for(const t of items)buckets[lane(t)].push(t);
      for(const [key,title] of Object.entries({todo:'待确认',live:'执行中',blocked:'需处理',done:'已结束'})){
        const all=buckets[key],column=tag(div('hub-column'),'lane',key);
        column.append(div('hub-lane-title',node('strong',title),node('span',String(all.length))));
        if(!all.length)column.append(txt('暂无任务'));
        let cursor=0;
        const more=button('加载更多',()=>part(true),'hub-quiet','down');
        function part(focus){
          more.remove();const added=all.slice(cursor,cursor+12).map(card);
          cursor+=added.length;column.append(...added);
          if(cursor<all.length)column.append(more);
          if(focus)added[0]?.focus();
        }
        part(false);list.append(column);
      }
    }
    function paint(){
      board.setAttribute('aria-pressed',String(boardMode));rows.setAttribute('aria-pressed',String(!boardMode));
      for(const {key,b,label} of tabs){
        const count=recentTasks.filter(options[key][1]).length;
        b.textContent=label+' '+count;b.setAttribute('aria-pressed',String(key===mode));
      }
      const items=recentTasks.filter(options[mode][1]).filter(t=>filter(search,[chatTitle(t),t.flowName,t.workflow?.stage,stateOf(t),t.phase,...(t.agents||[]).map(a=>names[a])].join(' ')));
      list.classList.toggle('hub-board',boardMode&&!!items.length);
      if(boardMode&&items.length)columns(items);
      else pages(items,card,recentTasks.length?'没有符合条件的任务':'还没有任务，从一条新对话开始');
    }
    search.oninput=paint;updateList=paint;paint();
  }
  function sync(state){
    if(page==='models'&&updateList&&!view().hidden)updateList();
    if(state.historyVersion&&lastVersion===state.historyVersion)return;
    lastVersion=state.historyVersion;
    const count=state.tasks.filter(attention).length;
    const badge=el('hub-pending');badge.hidden=!count;badge.textContent=count>99?'99+':String(count);
    if(page==='tasks'&&!view().hidden&&updateList)updateList();
  }
  function getBlob(blob,name){
    const a=node('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function inspect(f){
    const token=screen('files',f.name,'逐件核对交付时的内容。仅显示摘要匹配的原件，网页和脚本只展示源码。');
    const route='delivery/'+encodeURIComponent(f.taskId)+'/'+encodeURIComponent(f.id);
    let blobUrl,read;
    function release(){
      read?.abort();
      if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=null}
    }
    releasePreview=release;
    el('hub-actions').append(button('返回交付物',()=>open('files'),'','back'),button('原任务',()=>visit(f.taskId),'','arrow'));
    status('正在读取交付记录…');
    try{
      const data=await api(route);
      if(token!==epoch)return;
      status('');
      const index=id('delivery-index',div('hub-index')),pane=id('delivery-preview',div('hub-pane'));
      const search=queryBox('搜索文件名');
      body().append(div('hub-delivery',div('hub-file-tree',search,index),pane));
      let selected;
      async function choose(x){
        release();selected=x.index;
        for(const b of index.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.deliveryFile===x.path));
        const ctrl=read=new AbortController(),name=x.path.split(/[\\/]/).at(-1);
        const file={url:'api/'+route+'/'+x.index,name};
        pane.replaceChildren(txt('正在核对文件与交付摘要…'));
        try{
          const blob=await artifactBlob(file,AbortSignal.any([ctrl.signal,AbortSignal.timeout(30000)]));
          if(ctrl.signal.aborted||token!==epoch)return;
          const download=id('download-part',button('下载此文件',()=>guarded(async()=>{
            const fresh=await artifactBlob(file,AbortSignal.timeout(30000));
            getBlob(fresh,name);
          }),'hub-primary','download'));
          pane.replaceChildren(div('hub-toolbar',node('strong',x.path),download),txt('已匹配 · '+blob.size.toLocaleString('zh-CN')+' B · SHA-256 '+x.digest));
          if(/^image\/(?:png|jpeg|gif|webp)$/.test(blob.type)){
            const img=node('img');img.alt=name;
            img.onerror=()=>img.replaceWith(txt('图片解码失败，请下载后核对。'));
            img.src=blobUrl=URL.createObjectURL(blob);pane.append(img);
          }else if(/\.(?:[cm]?js|tsx?|jsx|py|vue|json|s?css|ya?ml|sql|xml|svg|html?|svelte|toml|go|rs|java|c|h|cpp|cs|txt|csv|md)$/i.test(name)){
            const limit=160*1024,partial=blob.size>limit;
            const bytes=await blob.slice(0,limit).arrayBuffer();
            if(ctrl.signal.aborted||token!==epoch)return;
            const content=new TextDecoder('utf-8',{fatal:true}).decode(bytes,{stream:partial});
            if(partial)pane.append(txt('预览仅展示前 160 KiB，下载可获得完整文件。'));
            pane.append(id('delivery-code',node('pre',content||'（空文件）')));
          }else pane.append(txt('此格式只提供原件下载。'));
        }catch(e){
          if(ctrl.signal.aborted||token!==epoch)return;
          if(pane.querySelector('#download-part'))pane.append(txt('无法预览此文件 · '+e.message));
          else pane.replaceChildren(txt(e.message),button('重新核对',()=>choose(x),'','restore'));
        }
      }
      function paint(){
        index.replaceChildren();
        const matches=data.files.filter(x=>filter(search,x.path));
        if(!matches.length){index.append(txt('没有匹配的文件。'));return}
        let cursor=0;
        const more=button('更多文件',()=>grow(true),'hub-quiet','down');
        function grow(focus){
          more.remove();
          const next=matches.slice(cursor,cursor+50).map(x=>{
            const b=tag(button(x.path,()=>choose(x),'hub-quiet'),'deliveryFile',x.path);
            b.setAttribute('aria-pressed',String(x.index===selected));b.title=x.path;return b;
          });
          index.append(...next);cursor+=next.length;
          if(cursor<matches.length)index.append(more);
          if(focus)next[0].focus();
        }
        grow(false);
      }
      search.oninput=paint;paint();await choose(data.files[0]);
    }catch(e){
      if(token!==epoch)return;
      status('');error(e);body().append(button('重试',()=>inspect(f),'','restore'));
    }
  }
  function deliveries(data){
    const search=queryBox('搜索文件、来源或流程');
    const kind=choices({all:'全部类型',bundle:'改动包',image:'图片',rest:'其他文件'},'all','筛选文件类型');
    const exportList=button('导出所选清单',()=>{
      const meta=selected.map(({name,size,mime,digest,updatedAt,status,bundle,parts})=>({name,size,mime,digest,updatedAt,status,bundle,parts}));
      getBlob(new Blob([JSON.stringify(meta,null,2)],{type:'application/json'}),'AgentDesk-files.json');
    },'','download');
    el('hub-actions').append(exportList);
    body().append(div('hub-toolbar',kind,search),id('hub-list',div('hub-list')));
    let selected=[];
    const paint=()=>{
      selected=data.filter(f=>(kind.value==='all'||(f.bundle?'bundle':f.mime?.startsWith('image/')?'image':'rest')===kind.value)&&filter(search,[f.title,f.flowName,f.name].join(' ')));
      exportList.disabled=!selected.length;exportList.title='仅含当前筛选的 '+selected.length+' 个文件的名称、大小和摘要，不含正文或本机路径。';
      pages(selected,f=>{
        const label=[f.bundle?f.parts+' 项改动':f.mime,Number.isFinite(f.size)?f.size.toLocaleString('zh-CN')+' B':'',time(f.updatedAt)].filter(Boolean).join(' · ');
        const download=button('下载',()=>guarded(async()=>{
          const file={...f,url:'api/artifact/'+encodeURIComponent(f.taskId)+'/'+encodeURIComponent(f.id)};
          const blob=await artifactBlob(file,AbortSignal.timeout(30000));
          getBlob(blob,file.name);
        }),'hub-primary','download');
        return div('hub-file',div('hub-text',node('strong',f.name),node('small',label),node('small',f.title)),row(tag(button('查看',()=>inspect(f),'','layers'),'inspect',f.id),button('原任务',()=>visit(f.taskId),'','arrow'),download));
      },data.length?'没找到对应的文件':'暂无可下载的交付文件');
    };
    search.oninput=kind.onchange=paint;paint();
  }
  function models(data,t){
    const roster=t?t.agents:agentOrder;
    let agent=t?roster[0]:'workbuddy';
    if(t){
      el('hub-title').textContent='切换本对话模型';
      el('hub-description').textContent='只影响此对话下一轮，推理档位恢复默认。保存不会调用助手，也不会重写历史。';
    }
    const tabs=div('hub-tabs'),block=div('hub-model-panel');
    const recheck=id('models-detect',button('重新检测',async()=>{
      if(recheck.disabled)return;
      const n=epoch;recheck.disabled=true;status('正在读取客户端声明的型号与额度…');
      try{
        await api('detect',{});await refresh();
        if(n===epoch)status('已请求客户端刷新。型号列表随检测结果自动更新。');
      }catch(e){if(n===epoch){status('');error(e)}}
      finally{recheck.disabled=false}
    },'hub-quiet','restore'));
    el('hub-actions').append(recheck);
    const groups=roster.map(a=>{
      const b=button(names[a],()=>{agent=a;paint()});
      const logo=node('img');logo.src='icons/'+a+'.png';logo.alt='';logo.dataset.agent=a;b.prepend(logo);
      tabs.append(b);return {b,a};
    });
    body().append(tabs,block);
    function paint(){
      for(const {b,a} of groups)b.setAttribute('aria-pressed',String(agent===a));
      const records=data.filter(r=>r.agent===agent);
      const byName=new Map(records.map(r=>[r.model,r]));
      const current=(t?t.config?.models:savedModels)?.[agent]??'';
      const pickType=choices({all:'全部型号',verified:'有完成记录',matched:'回执同名',trouble:'曾经失败',new:'待验证'},'all','验证状态');
      const hint=txt(''),evidence=txt('');
      const selection=input('thread-model-input',current,'留空跟随官方默认',180);
      const submit=id('thread-model-save',button(t?'应用到本对话':'应用到新任务',()=>guarded(async()=>{
        const model=selection.value.trim();
        if(t){commit(await api('task-model',{id:t.id,revision:t.revision,agent,model,confirm:true}));return}
        if(settingsBusy&&!await settingsQueue)throw Error('上次设置没有保存。请先核对。');
        const oldModels=savedModels,oldEfforts=savedEfforts;
        savedModels={...savedModels,[agent]:model};savedEfforts={...savedEfforts,[agent]:''};
        if(!await saveSettings(true)){
          savedModels=oldModels;savedEfforts=oldEfforts;renderModelMatrix();
          throw Error(el('model-error').textContent||'未能保存，请核对型号。');
        }
        renderModelMatrix();close();
      }),'hub-primary','check'));
      const line=div('hub-model-set',field((t?'后续轮次':'新任务')+' · '+names[agent],selection),button('跟随默认',()=>{selection.value='';selection.focus()}),submit);
      const search=queryBox('搜索请求或回执型号');
      const info=node('strong');
      const list=id('hub-list',div('hub-list'));
      const bar=div('hub-toolbar',info,row(pickType,search));
      const config=div('hub-model-form',line,hint);
      block.replaceChildren(config,evidence,bar,list);
      if(!t&&agent==='workbuddy'){
        const panel=div('hub-prompt');
        const check=id('model-test',button('验证这个型号…',()=>{
          const model=selection.value.trim();
          if(!model){error(Error('请先选择或填写一个 WorkBuddy 型号。'));return}
          el('hub-error').hidden=true;
          const cancel=id('check-cancel',button('取消',()=>{panel.replaceChildren(check);check.focus()}));
          const go=id('check-go',button('确认调用一次',()=>guarded(async()=>{
            if(settingsBusy&&!await settingsQueue)throw Error('设置未保存，请先核对。');
            if(selection.value.trim()!==model)throw Error('型号已变化，请重新确认。');
            commit(await api('model-check',{agent:'workbuddy',model,confirm:true}));
          }),'hub-primary','check'));
          panel.replaceChildren(id('check-prompt',div('hub-feedback',node('strong','验证 '+model+' 将消耗请求额度，可能扣取 WorkBuddy 积分。'),
            txt('仅发送一条固定短文本。使用空目录、禁用工具，不上传对话、项目或附件。结果保留在历史，不更改默认型号。'),row(cancel,go))));
          cancel.focus();
        },'','check'));
        panel.append(check);config.append(panel);
      }
      function results(){
        const catalog=modelCatalog[agent]||[],meta=connections[agent]??{};
        const candidates=[...new Set([current,...byName.keys(),...catalog].filter(Boolean))];
        if(byName.has('')||!current)candidates.unshift('');
        const base=agent==='workbuddy'?(meta.filtered?'本机配置限制可选范围。':meta.manualModels===false?'请从允许清单选择。':'可填写型号 ID。'):'';
        hint.textContent=base+(meta.status==='检测中'?'客户端检测中，结束后自动补全候选。':meta.status==='部分能力受限'?(meta.reason||'暂时只显示缓存。'):'列表来自客户端声明。选择和保存不调用模型。');
        evidence.textContent='核对请求和实际回执，型号别名或自动路由可能使二者不同。缺少回执时，无法确认实际使用的型号。';
        info.textContent=catalog.length+' 个候选  ·  '+records.filter(r=>r.done).length+' 种请求有完成记录';
        const matchStatus=r=>({all:true,verified:!!r?.done,matched:!!r?.confirmed,trouble:!!r?.failed,new:!r}[pickType.value]);
        const found=candidates.filter(key=>matchStatus(byName.get(key))&&filter(search,[key||'官方默认',byName.get(key)?.actual].join(' ')));
        pages(found,key=>{
          const r=byName.get(key);
          const latestFailed=r?.last==='failed',stopped=r?.last==='stopped';
          const badge=latestFailed?'最近失败':stopped?'最近停止':r?.done?r.actual===key&&key?'同名回执':r.actual?'有回执':'完成过':r?.failed?'有失败':r?.stopped?'已停止':'待验证';
          const stat=tag(node('span',badge,'hub-pill'),'tone',latestFailed||stopped?'warn':r?.done?'ok':'');
          const actual=[latestFailed?r.reason:'',r?.actual?'最近成功回执 '+r.actual:r?.done?'客户端未报告实际型号':'暂无完成记录'].filter(Boolean).join(' · ');
          const counts=r?'完成 '+r.done+' · 失败 '+r.failed+' · 停止 '+r.stopped+(r.different?' · 型号不同 '+r.different:''):'';
          const choose=tag(button('',()=>{selection.value=key;selection.focus()},'hub-model-row'),'receiptModel',key);
          const title=(key||'官方默认')+(key===current?' · 当前':'');
          choose.append(div('hub-text',node('strong',title),node('small',actual)),node('small',counts),stat,chatIcon('arrow'));
          return div('hub-task-row',choose);
        },'未找到候选或回执');
      }
      let signature;
      updateList=()=>{
        const c=connections[agent],next=JSON.stringify([modelCatalog[agent],c?.status,c?.reason,c?.filtered,c?.manualModels]);
        if(next===signature)return;
        signature=next;results();
      };
      search.oninput=pickType.onchange=results;updateList();
    }
    paint();
  }
  const members=s=>s.mode==='parallel'?s.modules.map(m=>m.agent):[s.agent];
  const stageType={read:'只读',project:'项目执行',parallel:'三人并行'};
  const who=s=>members(s).map(a=>names[a]).join(' + ');
  const summary=s=>s.mode==='parallel'?'三人并行 · '+s.modules.reduce((n,m)=>n+m.files.length,0)+' 个文件':names[s.agent]+' · '+(s.mode==='focus'?'单模块追改':stageType[s.mode]);
  function steps(f,active=-1){
    return div('hub-steps',...f.stages.map((s,i)=>{
      const b=div('hub-stage',node('span',String(i+1).padStart(2,'0')),div('hub-text',node('strong',s.title),node('small',summary(s))));
      if(i===active)b.classList.add('is-active');else if(active>=0&&i<active)b.classList.add('is-before');
      return b;
    }));
  }
  const ref=f=>({id:f.id,revision:f.revision});
  function flows(data,removed){
    const search=queryBox('搜索名称、阶段或助手');
    const scope=choices({active:'可用流程',mine:'我创建的',trash:'已移除'},'active','显示范围');
    const create=id('flow-new',button('新建流程',()=>editor(),'hub-primary','edit'));
    el('hub-actions').append(create);
    const grid=div('hub-grid');
    body().append(div('hub-toolbar',scope,search),grid);
    const mutation=(f,action)=>guarded(async()=>{
      const result=await api('flows',{...ref(f),action});
      const items=data.map(item=>item.id===result.id?result:item);
      screen('flows');flows(items,action==='delete'?result:null);
    });
    if(removed){
      const undo=id('flow-undo',button('撤销移除',()=>mutation(removed,'restore'),'','restore'));
      body().prepend(div('hub-feedback',node('span','已移除 '+removed.name+'，原任务不受影响。'),undo));
    }
    function paint(){
      const shown=data.filter(f=>(scope.value==='trash'?!!f.deletedAt:!f.deletedAt&&(scope.value!=='mine'||!f.builtin))&&filter(search,[f.name,...f.stages.map(s=>s.title+' '+who(s))].join(' ')));
      grid.replaceChildren();
      if(!shown.length)grid.append(div('hub-empty',node('strong','这里还没有匹配的流程'),txt('可以清空搜索，或创建一条新流程。')));
      for(const f of shown){
        const buttons=row();
        if(f.deletedAt)buttons.append(button('恢复',()=>mutation(f,'restore'),'','restore'));
        else{
          buttons.append(tag(button('使用',()=>reviewStage(f),'hub-primary','arrow'),'use',f.id));
          if(!f.builtin)buttons.append(tag(button('编辑',()=>editor(f),'','edit'),'editFlow',f.id));
          buttons.append(tag(button('复制',()=>editor(f,true),'','copy'),'copyFlow',f.id));
          if(!f.builtin)buttons.append(tag(button('移除',()=>mutation(f,'delete'),'hub-quiet','trash'),'removeFlow',f.id));
        }
        const meta=(f.builtin?'内置':'自定义')+' · '+f.stages.length+' 个阶段';
        const top=div('hub-row',chatIcon(f.stages[0].mode==='parallel'?'code':f.id==='builtin-check'?'review':f.id==='builtin-product'?'layers':'flow'),
          div('hub-text',node('h3',f.name),node('small',meta)));
        const people=div('hub-owners');
        for(const agent of new Set(f.stages.flatMap(members))){
          const icon=node('img');icon.src='icons/'+agent+'.png';icon.alt=names[agent];icon.title=names[agent];
          icon.dataset.agent=agent;people.append(icon);
        }
        top.append(people);
        const card=div('hub-flow-card',top,steps(f),buttons);
        grid.append(card);
      }
    }
    search.oninput=scope.onchange=paint;paint();
  }
  const blankStage=()=>({mode:'read',title:'',instruction:'',agent:'codex'});
  const moduleDefaults=()=>[
    {agent:'codex',title:'业务逻辑',brief:'实现业务规则与校验。',files:['engine.js']},
    {agent:'antigravity',title:'界面与交互',brief:'实现响应式页面和交互。',files:['index.html','style.css','app.js']},
    {agent:'workbuddy',title:'存储与文档',brief:'实现持久化并撰写使用说明。',files:['storage.js','README.md']}
  ];
  function editor(f,copy=false){
    screen('flows',copy?'复制工作流':f?'编辑工作流':'新建工作流','先写共同约定，再定义各阶段职责。保存本身不调用助手。');
    const stages=f?structuredClone(f.stages):[blankStage()];
    const title=input('edit-flow-name',copy?f.name.slice(0,43)+' 副本':f?.name||'','例如 需求评审与交付',48);
    const rules=input('edit-flow-rules',f?.rules||'','限制、接口和工作规范，可选',2500,true);
    const criteria=input('edit-flow-criteria',f?.criteria.join('\n')||'','每行一条，最多 12 条',3012,true);
    const list=div('hub-editor-list');
    const add=id('stage-add',button('添加阶段',()=>{if(stages.length>=8)return;stages.push(blankStage());dirty=true;paint(stages.length-1)},'','flow'));
    const save=id('flow-save',button('保存流程',()=>guarded(async()=>{
      const draft={name:title.value,rules:rules.value,criteria:criteria.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),stages:stages.map(s=>{
        const obj={title:s.title,mode:s.mode,instruction:s.instruction};
        if(s.mode==='parallel')obj.modules=s.modules;
        else obj.agent=s.agent;
        return obj;
      })};
      await api('flows',{action:'save',...(f&&!copy?ref(f):{}),draft});
      dirty=false;screen('flows');
      try{flows(await api('flows'))}
      catch(e){error('已保存。流程列表刷新失败：'+e.message);body().append(button('重新读取',()=>open('flows'),'','restore'))}
    }),'hub-primary','check'));
    el('hub-actions').append(button('返回',()=>open('flows'),'','back'),save);
    const form=div('hub-editor',field('流程名称',title),div('hub-pair',field('共同约定',rules),field('验收清单',criteria)),list,add);
    form.oninput=()=>{dirty=true};body().append(form);
    function bind(value,hint,len,cls,fn,multi=false){
      const c=input('',value,hint,len,multi);c.removeAttribute('id');c.className=cls;c.oninput=()=>fn(c.value);return c;
    }
    function paint(focus){
      add.disabled=stages.length>=8;
      list.replaceChildren(...stages.map((s,i)=>{
        const move=delta=>{stages.splice(i,1);stages.splice(i+delta,0,s);dirty=true;paint(i+delta)};
        const up=tag(button('上移',()=>move(-1),'','up'),'move','up');up.disabled=!i;
        const down=tag(button('下移',()=>move(1),'','down'),'move','down');down.disabled=i===stages.length-1;
        const remove=button('移除',()=>{stages.splice(i,1);dirty=true;paint(Math.min(i,stages.length-1))},'','trash');remove.disabled=stages.length<2;
        const line=div('hub-row',node('strong','阶段 '+(i+1)),up,down,remove);
        const name=bind(s.title,'阶段名称',50,'edit-stage-title',v=>s.title=v);
        const how=choices(stageType,s.mode,'执行方式');how.className='edit-stage-mode';
        how.onchange=()=>{s.mode=how.value;dirty=true;paint(i)};
        const head=div('hub-edit-head',field('名称',name),field('执行方式',how));
        if(s.mode!=='parallel'){
          s.agent??='codex';
          const member=choices(names,s.agent,'执行助手');member.className='edit-stage-agent';
          member.onchange=()=>{s.agent=member.value;dirty=true};head.append(field('助手',member));
        }
        const brief=bind(s.instruction,'本阶段目标及输出',1800,'edit-stage-brief',v=>s.instruction=v,true);
        const block=div('hub-edit-stage',line,head,field('阶段任务',brief));
        if(s.mode==='parallel'){
          s.modules??=moduleDefaults();
          for(const m of s.modules){
            const path=bind(m.files.join('\n'),'每行一个文件',3000,'edit-module-files',v=>m.files=v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),true);
            const label=bind(m.title,'分工',80,'edit-module-title',v=>m.title=v);
            const description=bind(m.brief,'职责与接口',1200,'edit-module-brief',v=>m.brief=v,true);
            block.append(div('hub-module',field(names[m.agent],label),field('模块职责',description),field('独占相对路径',path)));
          }
        }
        return block;
      }));
      if(focus!==undefined)list.children[focus]?.querySelector('.edit-stage-title')?.focus();
    }
    paint();
  }
  function folder(path){
    if(!pick)return false;
    const pending=pick;pick=null;
    if(path&&pending.epoch===epoch&&!view().hidden)pending.set(path);
    return true;
  }
  function workspaceChooser(path,set){
    const value=node('span',path||'未选项目','hub-path');
    const change=next=>{value.textContent=next||'未选项目';set(next);clear.hidden=!next};
    const clear=button('移除',()=>change(undefined),'','close');clear.hidden=!path;
    const browse=button('选择项目',()=>{
      if(!window.chrome?.webview)return error(Error('请在 AgentDesk.exe 中选择本机项目，也可以返回新对话添加文件夹副本。'));
      if(pickerTask!==undefined||pick)return error(Error('请先关闭已打开的项目选择窗口。'));
      pick={epoch,set:change};window.chrome.webview.postMessage('pick-workspace');
    },'','folder');
    return row(browse,value,clear);
  }
  function checklist(label,checked=false){
    const control=node('input');control.type='checkbox';control.checked=checked;
    const line=node('label','','hub-check');line.append(control,node('span',label));return {line,control};
  }
  function offer(t){
    const all=[...(t.attachments??[]),...(t.messages??[]).flatMap(m=>m.kind==='user'?m.attachments??[]:[])];
    const items=[],seen=new Set(),omitted=[];let bytes=0;
    for(const f of all.reverse()){
      if(!f.id||seen.has(f.id))continue;
      if(items.length>=4||bytes+(f.size||0)>maxAttachmentSize){omitted.unshift(f.name);continue}
      seen.add(f.id);items.unshift(f);bytes+=f.size||0;
    }
    return {items,omitted};
  }
  function reviewStage(f,t){
    const idx=t?f.index+1:0,s=f.stages[idx];
    screen('flows',s.title,(t?'下一阶段':'开始流程')+' · '+f.name+' · '+(idx+1)+' / '+f.stages.length);
    const origin=active,original=el('prompt').value,files=draftFiles,provided=files.map(d=>d.file);
    let root=t?.workspace||workspaces.get(active);
    if(t)root=t.workspace;
    const goal=input(t?'flow-decision':'flow-goal',t?'':original,t?'写下你的取舍或调整意见，可选':'你希望完成什么？',t?1600:12000,true);
    const available=t?offer(t):{items:provided,omitted:[]};
    const refs=available.items.map(file=>({file,...checklist(file.name,true)}));
    const area=div('hub-review');
    const stage=div('hub-stage-summary',node('strong',summary(s)),node('p',s.instruction));
    if(s.modules)for(const m of s.modules)stage.append(div('hub-assignment',node('strong',names[m.agent]),node('span',m.title+' · '+m.files.join('、')),txt(m.brief)));
    const warning=members(s).map(a=>names[a]+' · '+(savedModels[a]||'官方默认')+' · '+(!providers[a]?'未连接':agentAccess[a]==='off'?'已停用':s.mode==='read'?'本阶段只读':accessLabels[agentAccess[a]]||'项目执行'));
    stage.append(txt(warning.join('\n')));
    const rules=node('details','','hub-rules');rules.append(node('summary','共同约定与验收清单'),txt(f.rules||'未填写共同约定'),...f.criteria.map((a,i)=>txt((i+1)+'. '+a)));
    const share=checklist('转交本次及此前的报告节选（含对话补充）',true);
    if(t){
      const token=epoch;
      share.control.id='flow-include-reports';
      const preview=id('flow-materials',node('details','','hub-rules'));
      const content=node('pre','正在核对交接材料…');
      preview.append(node('summary','预览交接内容'),content);
      area.append(txt('保留目标「'+f.intent+'」、共同约定、用户决定与已合并的文件名。取消报告不会撤销项目目录访问。'),share.line,preview);
      const pull=async()=>{
        try{
          const data=await api('flow-materials',ref(t));
          if(token!==epoch)return;
          content.textContent=['报告节选',...data.earlier.map(r=>'第 '+r.stage+' 步 · '+r.summary+(r.notes?'\n'+r.notes:'')),
            ...data.reports.map(r=>(names[r.author]||r.author)+' · '+(r.range||'')+'\n'+r.report),
            '已有决定\n'+(data.decisions.join('\n')||'无'),'已合并文件\n'+(data.mergedFiles.join('、')||'无')].join('\n\n');
        }catch(e){
          if(token!==epoch)return;
          content.textContent=e.message;
          error('交接预览读取失败，请重新打开本阶段或检查最新任务。');
        }
      };
      void pull();
    }
    area.append(field(t?'本次决定':'任务目标',goal),t?txt('沿用项目 · '+(root||'无项目路径')):workspaceChooser(root,p=>root=p));
    if(refs.length)area.append(node('strong',t?'转交附件 · 取消勾选即可排除':'来自草稿 · 只发送勾选项'),...refs.map(r=>r.line));
    if(available.omitted.length)area.append(txt('因最多 4 件、共 64 MB，未带入 '+available.omitted.join('、')));
    area.append(stage,rules);
    const start=id(t?'flow-advance':'flow-start',button(t?'确认交接':'确认并开始',()=>guarded(async()=>{
      if(!t&&!goal.value.trim())throw Error('请先填写目标。');
      if(settingsBusy&&!await settingsQueue)throw Error('设置尚未保存，未派发。请核对。');
      const send=refs.filter(r=>r.control.checked).map(r=>r.file);
      let response;
      if(t){
        response=await api('flow-next',{...ref(t),confirm:true,decision:goal.value,includeReports:share.control.checked,attachmentIds:send.map(f=>f.id)});
      }else{
        const attachments=await Promise.all(send.map(encodeAttachment));
        response=await api('flow-run',{...ref(f),confirm:true,prompt:goal.value,workspace:root,attachments});
        // Only consume the original draft when the user submitted it unchanged and in full.
        if(active===origin&&files===draftFiles&&original===goal.value&&el('prompt').value===original&&
            send.length===files.length&&send.every((item,i)=>files[i].file===item)){
          releaseDraftFiles(files);drafts.delete(origin);persistChatText(origin,'');el('prompt').value='';
          if(root===workspaces.get(origin))workspaces.delete(origin);
        }
      }
      commit(response);
    }),'hub-primary','arrow'));
    const terms=txt('会使用 '+members(s).length+' 位助手的额度。只启动这一阶段，下一步由你决定。');
    body().append(steps(f,idx),area,div('hub-submit',terms,start));
    if(!t)el('hub-actions').append(button('返回流程',()=>open('flows'),'','back'));
  }
  function checkDelivery(t){
    const f=t.flow;screen('flows','人工验收',f.name+' · 在原任务核对交付后逐项勾选。只记录人工结论，不会再次调用助手。');
    const checks=f.criteria.map(item=>checklist(item));
    const accept=id('flow-accept',button('确认验收',()=>guarded(async()=>{
      const checked=checks.flatMap((c,i)=>c.control.checked?[i]:[]);
      commit(await api('flow-review',{...ref(t),confirm:true,checked}));
    }),'hub-primary','check'));
    accept.disabled=true;
    for(const c of checks)c.control.onchange=()=>{accept.disabled=checks.some(r=>!r.control.checked)};
    body().append(steps(f,f.index),id('flow-criteria',div('hub-review',...checks.map(r=>r.line))),row(accept));
  }
  function reset(){
    el('flow-strip').hidden=true;el('flow-strip').replaceChildren();el('thread-model').hidden=true;
  }
  function adjustable(t){
    return !!(t&&(t.parallel||t.focused)&&t.status==='done'&&!t.archived&&!t.selfDev&&!t.selfBranch&&!t.experiment&&!t.flow?.nextId&&!t.flow?.acceptedAt);
  }
  const bundleOf=t=>t.artifacts?.find(a=>a.fullScope)??t.artifacts?.find(a=>a.bundle);
  function scopedOwners(t){
    const bundle=bundleOf(t);
    return (t.focused?.owners??t.modules??[]).map(m=>({...m,
      files:(m.files??[]).filter(f=>bundle?.parts?.some(p=>p.path===f))})).filter(m=>m.files.length);
  }
  function canAdjust(t,agent,file){
    if(!adjustable(t)||t.deletedAt||t.cleanupPending||t.id!==active||!t.workspace||
       !canExecute(agent)||agentAccess[agent]!=='workspace'||taskDetails.get(t.id)?.revision!==t.revision)return false;
    const owners=scopedOwners(t).filter(m=>m.files.includes(file));
    return owners.length===1&&owners[0].agent===agent;
  }
  function previewBundle(t){
    const bundle=t&&bundleOf(t);
    if(!bundle?.id||!bundle.parts?.length||t.deletedAt||t.id!==active||
       taskDetails.get(t.id)?.revision!==t.revision||!leave())return false;
    void inspect({name:bundle.name||'本轮交付',id:bundle.id,taskId:t.id});
    return true;
  }
  function adjust(t,suggestion){
    if(!adjustable(t)||suggestion&&!canAdjust(t,suggestion.agent,suggestion.file))return false;
    if(!leave())return true;
    screen('tasks','单模块追改','指定一名原负责人和可修改文件。启动前核对交付版本，其他成员不重复运行。');
    const origin=active,files=draftFiles,original=el('prompt').value,provided=suggestion?[]:files.map(d=>d.file);
    const revision=t.revision;
    const owners=scopedOwners(t).filter(m=>!suggestion||m.agent===suggestion.agent);
    if(suggestion)owners[0].files=[suggestion.file];
    const owner=id('fix-owner',choices(Object.fromEntries(owners.map(m=>[m.agent,names[m.agent]+' · '+m.title])),owners[0]?.agent,'负责助手'));
    const goal=input('fix-goal',suggestion?suggestion.prompt:original,'说明要改什么、怎样算改好',48000,true);
    const selection=id('fix-files',div('hub-checks')),note=txt(''),team=!suggestion&&t.parallel&&!t.focused;
    const area=div('hub-review',field('追改要求',goal));
    if(suggestion)area.append(txt('本次仅处理下方文件。原对话的草稿、附件和本机交接稿留在原处。'));
    if(provided.length)area.append(txt('附带本次草稿 · '+provided.map(f=>f.name).join('、')+'。不自动带回历史附件。'));
    let checks=[];
    const chosen=()=>checks.filter(c=>c.control.checked).map(c=>c.path);
    function check(){
      const who=owner.value,enabled=who&&providers[who]&&!['off','read'].includes(agentAccess[who]);
      const count=chosen().length;
      note.textContent=!who?'没有可验证的交付包，可从现有项目新建任务。':!enabled?'请先检查 '+names[who]+' 的连接与项目执行权限。':
        goal.value.length>4200?'单模块要求不能超过 4,200 字。':'只派 '+names[who]+' · '+(savedModels[who]||'官方默认')+' · 可改 '+count+' 个文件 · 使用该助手额度';
      start.disabled=!enabled||!count||!goal.value.trim()||goal.value.length>4200;
    }
    function assign(){
      const mod=owners.find(m=>m.agent===owner.value);
      checks=(mod?.files??[]).map(path=>({path,...checklist(path,mod.files.length===1)}));
      for(const c of checks)c.control.onchange=check;
      selection.replaceChildren(...checks.map(c=>c.line));check();
    }
    function submit(all){
      if(!goal.value.trim()){error('请填写具体追改要求。');return}
      if(all&&!window.confirm('确定重新派发完整任务给三位助手？这可能重写已有模块，并消耗三位助手的额度。'))return;
      return guarded(async()=>{
        if(settingsBusy&&!await settingsQueue)throw Error('设置保存失败，未派发。');
        if(suggestion&&(all||owner.value!==suggestion.agent||chosen().length!==1||chosen()[0]!==suggestion.file||
            taskDetails.get(origin)?.revision!==revision||!canAdjust(t,suggestion.agent,suggestion.file)))
          throw Error('文件版本、归属或执行权限已经变化，请返回蓝图重新核对。');
        if(active!==origin||origin!==t.id||files!==draftFiles||!suggestion&&(provided.some((file,i)=>files[i]?.file!==file)||files.length!==provided.length))
          throw Error('当前草稿或会话已变化，请返回核对。');
        const attachments=await Promise.all(provided.map(encodeAttachment));
        const req={...ref(t),prompt:goal.value,attachments};
        const response=all?await api('follow-up',{...req,rerunTeam:true}):
          await api('module-fix',{...req,agent:owner.value,files:chosen(),confirm:true});
        if(!suggestion&&active===origin&&files===draftFiles&&original===el('prompt').value&&provided.length===files.length&&provided.every((v,i)=>v===files[i].file)){
          releaseDraftFiles(files);drafts.delete(origin);persistChatText(origin,'');el('prompt').value='';updatePromptCounter();
        }
        commit(response);
      });
    }
    const start=id('fix-start',button('仅启动此助手',()=>submit(false),'hub-primary','arrow'));
    if(owners.length)area.append(field('负责助手',owner),node('strong','可修改的文件'),selection);
    area.append(txt('沿用项目 · '+t.workspace));
    const foot=div('hub-submit',note,start);
    if(team){
      const other=node('details','','hub-rules');other.append(node('summary','需要多人重新分工？'),txt('三人会重新处理完整任务，可能覆盖已有交付。'),
        id('fix-all',button('重新调用全部三人…',()=>submit(true),'','restore')));
      area.append(other);
    }
    body().append(area,foot);owner.onchange=assign;goal.oninput=check;assign();
    if(!original||suggestion)goal.focus();return true;
  }
  function renderTask(t){
    reset();
    if(t.modelCheck){
      const strip=el('flow-strip'),run=t.runs?.at(-1);strip.hidden=false;
      const label=running(t)?'验证中':t.status==='done'?'短文本验证通过':labels[t.status]||'未确认';
      const report='请求 '+(run?.model||t.config?.models?.workbuddy||'无')+' · 回执 '+(run?.actual||'未报告')+' · '+(Number.isFinite(run?.usage?.total)?run.usage.total.toLocaleString('zh-CN')+' Token':'用量未报告');
      strip.append(node('strong',label),node('span',report),tag(button('模型记录',()=>open('models'),'','layers'),'showReceipts',''));
      return;
    }
    const f=t.flow,model=el('thread-model');
    model.hidden=running(t)||!!t.archived||!!t.parallel||!!t.focused||!!t.selfDev||!!t.selfBranch||!!t.deskReview||t.id.startsWith('mcp:')||!!f?.nextId||!!f?.acceptedAt;
    model.onclick=()=>open('models',t);
    const canFix=adjustable(t);
    if(!f&&!canFix)return;
    const strip=el('flow-strip');strip.hidden=false;
    const step=f?.stages[f.index],info=node('strong',f?f.name+' · '+(f.index+1)+' / '+f.stages.length+' '+step.title:t.focused?'追改完成':'并行交付完成');
    const controls=row();strip.append(info,controls);
    if(canFix)controls.append(id('module-fix',button('单模块追改',()=>adjust(t),'','edit')));
    if(!f)return;
    if(f.previousId)controls.append(id('flow-previous',button('上一阶段',()=>visit(f.previousId),'','back')));
    if(f.nextId)controls.append(id('flow-child',button('已交接 · 下一阶段',()=>visit(f.nextId),'hub-primary','arrow')));
    else if(f.acceptedAt){
      controls.append(node('span','人工验收通过 · '+time(f.acceptedAt)));
      if(!t.archived)controls.append(id('flow-revoke',button('撤回验收',async e=>{
        const b=e.currentTarget;b.disabled=true;
        try{
          const result=await api('flow-review',{...ref(t),reopen:true});
          ++chatState.change;cacheChatTask(result);
          if(active===t.id)showTask(result);void refresh();
        }catch(e){notice(e.message)}finally{b.disabled=false}
      },'','restore')));
    }else if(!t.archived&&t.status==='done'){
      if(f.index+1<f.stages.length)controls.append(id('flow-next',button('交给 '+who(f.stages[f.index+1]),()=>reviewStage(f,t),'hub-primary','arrow')));
      else controls.append(id('flow-review',button('核对交付',()=>checkDelivery(t),'hub-primary','check')));
    }else controls.append(node('span',t.archived?'已归档':running(t)?'本阶段进行中':'本阶段尚未完成'));
  }
  document.addEventListener('DOMContentLoaded',()=>{
    for(const b of document.querySelectorAll('button[data-hub]'))b.onclick=()=>open(b.dataset.hub);
    el('hub-close').onclick=()=>exit();
    el('quick-review').onclick=()=>open('flows',null,'builtin-check');
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||!page||e.isComposing||document.querySelector('dialog[open],:popover-open')||hudSelectedAgent)return;
      if(el('room-workspace').matches('.show-history,.show-inspector'))return;
      if(e.target.matches('input[type="search"]')&&e.target.value)return;
      e.preventDefault();exit();
    },true);
  });
  return {exit,open,sync,renderTask,adjust,canAdjust,bundleOf,previewBundle,reset,folder};
})();
