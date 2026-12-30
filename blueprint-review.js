import {unsafeNote,hiddenNote} from './blueprint-note-guard.js';
import {make,box,identified,button,title,note} from './blueprint-parts.js';
const brands={codex:'Codex',antigravity:'Antigravity',workbuddy:'WorkBuddy'};
const who=id=>brands[id]||id||'未指定';
function proof(s,r){
  const owner=s.owners.find(o=>o.agent===r.agent);
  if(!owner||(r.file&&!owner.files.includes(r.file)))return;
  return s.evidence.find(e=>e.id===r.evidence&&(!e.agent||e.agent===r.agent)&&(!e.path||e.path===r.file));
}
export function rowState(s,r){
  const check=proof(s,r);
  if(check?.state==='fail')return '检查失败';
  if(!r.agent)return '未覆盖';
  if(!r.file)return '文件未关联 · 未验证';
  if(check?.state==='pass')return '检查通过 · 待人工核对';
  return '未验证';
}
export function composeDraft(s){
  const items=s.rows.map((r,i)=>{
    const raw=s.requirements[i]?.text??r.text;
    const text=unsafeNote(raw)?hiddenNote:raw;
    return (i+1)+'. '+text+'\n   '+[who(r.agent),r.file||'无关联文件',proof(s,r)?.label||'无关联证据',rowState(s,r)].join(' · ');
  });
  const failures=s.evidence.filter(e=>e.state==='fail');
  const retests=s.evidence.filter(e=>e.state!=='fail'&&e.label.includes(' · 复测 '));
  const pending=s.rows.flatMap((r,i)=>proof(s,r)?.state==='pass'?[]:[i+1]);
  return ['# 本机交接稿','任务 '+s.id+' · 版本 '+s.revision+' · 本轮起点 '+s.roundStart,
    s.result+' · '+s.verification,'','## 需求与证据',...items,'','## 分工与文件',
    ...s.owners.map(o=>who(o.agent)+' · '+o.title+' · '+o.label+'\n计划 '+(o.planned.join('、')||'未记录')+'\n实际 '+(o.files.join('、')||'未记录')),
    '','## 检查与失败',s.verification,...failures.slice(0,30).map(e=>'- '+e.label),
    failures.length>30?'其余 '+(failures.length-30)+' 条失败见本轮记录。':failures.length?'历史失败需对照复测记录。':'当前可见记录未列出失败。',
    ...retests.slice(-12).map(e=>'- '+e.label),retests.length>12?'仅列最近 12 条非失败复测记录。':'',
    s.incomplete?'部分历史缺失或存在警告。':'','## 遗留与下一步',
    pending.length?'第 '+pending.join('、')+' 项需补充证据或复测。':'逐项检查与原需求是否相符。',
    '请人工核对全部需求。确认交接稿不会改变任务验收状态。']
    .join('\n').split('\n').map(line=>unsafeNote(line)?hiddenNote:line).join('\n');
}

const sessions=new WeakMap();
const control=(id,label,run)=>identified(id,button(label,run,'br-button'));
const field=(label,input)=>{const n=make('label','br-field');n.append(make('span','',label),input);return n};
function choose(cls,label,items,value,change){
  const input=make('select',cls);
  for(const [id,text] of [['','未关联'],...items]){
    const option=make('option','',text);option.value=id;input.append(option);
  }
  input.value=value;input.onchange=()=>change(input.value);
  return field(label,input);
}
async function copyText(text){
  let timer;
  try{
    await Promise.race([navigator.clipboard.writeText(text),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('复制超时，请检查剪贴板。')),5000);
    })]);
  }finally{clearTimeout(timer)}
}
const same=(s,t)=>s&&t&&s.id===t.id&&(s.revision??0)===(t.revision??0)&&(s.roundStart??0)===(t.roundStart??0);
export function reviewScreen(ctx){
  const handoff=ctx.mode==='handoff',task=ctx.task;
  const root=identified(handoff?'bp-handoff':'bp-review',box('br-page',note('正在读取本机记录…')));
  const key=JSON.stringify([task.id,task.revision??0,task.roundStart??0]);
  let session=sessions.get(ctx);
  if(session?.key!==key){
    let recovery;
    if(session?.data?.id===task.id){
      recovery=session.recovery;
      if(session.dirty){
        const old=session.data;
        const lines=[old.draft,...old.rows.filter(r=>r.key.startsWith('extra-')).map(r=>r.text)].filter(Boolean);
        if(lines.length)recovery=lines.map(line=>unsafeNote(line)?hiddenNote:line).join('\n');
      }
    }
    session={key,recovery};sessions.set(ctx,session);
  }
  const visible=()=>sessions.get(ctx)===session&&session.paint&&same(task,ctx.latest());
  const current=()=>visible()&&same(session.data,task)&&ctx.full?.roundStart===session.data.roundStart&&
    ctx.full.current!==false&&(ctx.full.taskId===undefined||ctx.full.taskId===task.id);
  const fail=e=>{
    const message=e.message||String(e);
    if(visible())ctx.error(message);
    else{
      session.problem=message;
      console.warn('离开的需求核对页操作未完成，未更改当前视图。',e.name);
    }
  };
  const refresh=()=>{if(sessions.get(ctx)===session)session.paint?.()};
  ctx.disposeView=()=>{if(session.paint===paint)session.paint=null};
  session.paint=paint;
  if(session.data)paint();
  else if(!session.loading){
    session.loading=true;
    api('blueprint-notes/'+encodeURIComponent(task.id)).then(data=>{
      if(!same(data,task))throw Error('任务版本已变化，请返回进展重新打开。');
      session.data=data;refresh();
    }).catch(error=>{
      session.problem=error.message;refresh();
    }).finally(()=>{session.loading=false});
  }
  return root;

  function paint(){
    const s=session.data;
    if(!s||!current()){
      root.replaceChildren(note(session.problem||'任务或轮次已变化，暂不可编辑。'),control('br-return','返回进展',()=>ctx.change('live')));
      return;
    }
    const status=make('p','bp-sub');status.setAttribute('role','status');
    const editing=make('fieldset','br-body');
    editing.disabled=!!(session.writing||s.readOnly);
    const save=control('br-save','保存到本机',()=>submit('save'));
    const confirm=control('br-confirm','确认交接稿',()=>submit('confirm'));
    const copy=control('br-copy','复制交接稿',async()=>{
      if(!current()||session.dirty||!s.confirmedAt||session.writing)return fail(Error('请保存并确认当前交接稿。'));
      if(session.copying)return;
      session.copying=true;sync();
      try{
        const latest=await api('blueprint-notes/'+encodeURIComponent(task.id));
        if(session.paint!==paint||!current()||session.dirty||session.writing||s!==session.data)return;
        if(!same(latest,task)||latest.version!==s.version||latest.confirmedAt!==s.confirmedAt||
           latest.stale||latest.needsReview||latest.draft!==s.draft||unsafeNote(s.draft)){
          session.outdated=true;
          throw Error('已确认的交接稿已变化或失效，请重新打开核对。');
        }
        await copyText(s.draft);
        if(session.paint===paint&&!session.dirty)status.textContent='已复制到剪贴板。';
      }catch(error){fail(error)}
      finally{session.copying=false;session.enableCopy?.()}
    });
    session.enableCopy=()=>{copy.disabled=!!(session.dirty||!s.confirmedAt||s.needsReview||session.outdated||session.writing||session.copying)};
    function sync(){
      save.disabled=!session.dirty;
      confirm.disabled=!!(session.dirty||s.confirmedAt||s.needsReview||!s.draft.trim());
      session.enableCopy();
      status.textContent=session.writing?'正在保存…':session.dirty?'修改尚未保存，关闭蓝图后会丢失。':s.confirmedAt?'交接稿已确认 · '+new Date(s.confirmedAt).toLocaleString('zh-CN'):s.version&&!s.stale?'本机记录已同步':'尚未保存';
    }
    function dirty(){session.dirty=true;sync()}
    async function submit(action){
      if(s.readOnly||session.writing||!current())return fail(Error('任务已变化或暂不可写。'));
      session.writing=true;editing.disabled=true;sync();
      try{
        const {id,revision,roundStart,version,rows,draft}=s;
        const saved=await api('blueprint-notes',{id,revision,roundStart,version,action,...(action==='clear'?{}:{rows,draft})});
        if(!same(saved,task))throw Error('保存返回的版本不匹配。');
        session.data=saved;session.dirty=false;session.problem=null;session.outdated=false;
        if(action==='clear')session.recovery=null;
      }catch(error){fail(error)}
      finally{session.writing=false;refresh();if(session.paint===paint)root.querySelector?.('button:not(:disabled)')?.focus({preventScroll:true})}
    }
    function guard(label,action){
      const group=box('br-actions');
      const first=control(label==='清空记录'?'br-clear':'br-generate',label,()=>{
        if(label!=='清空记录'&&!s.draft){action();return}
        const cancel=button('取消',()=>{group.replaceChildren(first);first.focus()});
        const yes=button(label==='清空记录'?'确认清空需求关联和交接稿':'替换现有交接稿',()=>{
          group.replaceChildren(first);first.focus();return action();
        });
        group.replaceChildren(yes,cancel);cancel.focus();
      });
      group.append(first);return group;
    }
    root.replaceChildren(title(handoff?'交接稿':'需求核对'),note(handoff?'仅保存在本机。确认文稿不会验收任务，也不会自动发送。':'按原始需求与验收条件逐项关联。文件检查通过后，仍须人工核对实际效果。'));
    if(session.problem)root.append(note(session.problem));
    if(s.needsReview)root.append(note('需求或证据已更改，请重新生成或编辑交接稿，保存后再确认。'));
    if(session.recovery){
      const details=make('details','br-previous');
      details.append(make('summary','','找回上一版本未保存的文本'),make('p','br-goal',session.recovery));
      root.append(details);
    }
    if(s.stale)root.append(note('版本或证据已变化，未沿用旧证据。保存新版将替换旧记录。'));
    if(s.previous?.draft||s.previous?.extras?.length){
      const details=make('details','br-previous');
      details.append(make('summary','','查看旧版交接稿 · 版本 '+s.previous.revision),make('p','br-goal',s.previous.draft),
        ...(s.previous.extras??[]).map(text=>make('p','br-goal','旧补充需求 · '+text)));
      root.append(details);
    }
    if(s.readOnly)root.append(note('任务运行中或已归档，当前只读。'));
    if(s.incomplete)root.append(note('部分历史缺失或存在警告，请查看本轮记录。'));
    root.append(make('strong','',s.result+' · '+s.verification),status,editing);
    if(handoff){
      const draft=identified('br-draft',make('textarea','br-text'));
      draft.value=s.draft;draft.maxLength=32000;draft.rows=16;
      draft.oninput=()=>{s.draft=draft.value;dirty()};
      editing.append(guard('生成交接稿',()=>{
        const value=composeDraft(s);
        if(value.length>draft.maxLength)return fail(Error('内容超出 32000 字符，请手动整理。'));
        draft.value=s.draft=value;dirty();draft.focus();
      }),field('交接稿正文',draft));
    }else{
      const rows=box('br-list');
      function renderRows(){
        rows.replaceChildren();
        for(const [i,r] of s.rows.entries()){
          const item=box('br-row'),req=s.requirements[i];
          item.append(title((i+1)+' · '+(req?(req.key.startsWith('goal-')?'原始需求':'验收条件'):'补充需求'),3));
          if(req)item.append(make('p','br-goal',req.text));
          else{
            const input=make('input','br-extra');input.value=r.text;input.maxLength=500;
            input.oninput=()=>{r.text=input.value;dirty()};
            item.append(field('需求内容',input),button('移除此项',()=>{s.rows.splice(i,1);dirty();renderRows();add.focus()}));
          }
          const controls=box('br-fields'),out=box('br-actions');
          function select(){
            const owner=s.owners.find(o=>o.agent===r.agent);
            const options=owner?s.evidence.filter(e=>(!e.agent||e.agent===r.agent)&&(!e.path||e.path===r.file)):[];
            const update=(cls,changes)=>{Object.assign(r,changes);dirty();select();controls.querySelector('.'+cls).focus({preventScroll:true})};
            controls.replaceChildren(
              choose('br-agent','负责人',s.owners.map(o=>[o.agent,who(o.agent)]),r.agent,agent=>update('br-agent',{agent,file:'',evidence:''})),
              choose('br-file','实际文件',(owner?.files??[]).map(p=>[p,p]),r.file,file=>update('br-file',{file,evidence:''})),
              choose('br-evidence','验证证据',options.map(e=>[e.id,e.label]),r.evidence,evidence=>update('br-evidence',{evidence})));
            out.replaceChildren(make('strong',proof(s,r)?.state==='fail'?'bp-alert':'',rowState(s,r)));
            if(owner?.files.includes(r.file)&&ctx.canAdjust?.(r.agent,r.file)&&!s.readOnly){
              out.append(button('单人追改',()=>{
                if(!current()||!ctx.canAdjust(r.agent,r.file))return fail(Error('请重新核对文件版本和权限。'));
                ctx.adjust({agent:r.agent,file:r.file,prompt:''});
              },'br-adjust'));
            }
          }
          select();item.append(controls,out);rows.append(item);
        }
        add.disabled=s.rows.length>=s.requirements.length+24;
      }
      const add=control('br-add','补充需求',()=>{
        s.rows.push({key:'extra-'+crypto.randomUUID(),text:'',agent:'',file:'',evidence:''});
        dirty();renderRows();rows.lastChild.querySelector('input').focus();
      });
      renderRows();editing.append(rows,add);
    }
    const actions=box('br-actions',save);
    if(handoff)actions.append(confirm);
    actions.append(guard('清空记录',()=>submit('clear')));
    editing.append(actions);
    const nav=box('br-actions',control('br-next',handoff?'需求核对':'交接稿',()=>ctx.change(handoff?'review':'handoff')));
    if(handoff)nav.append(copy);
    root.append(nav);sync();
  }
}
