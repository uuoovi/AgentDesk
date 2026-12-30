const make=(tag,cls='',text='')=>node(tag,text,cls);
const box=(cls,...children)=>{const n=make('div',cls);n.append(...children);return n};
const identified=(id,n)=>{n.id=id;return n};
const title=(value,level=2)=>make('h'+level,'',value);
function button(label,run,cls=''){
  const b=make('button',cls,label);b.type='button';b.onclick=run;return b;
}
const readableTime=ms=>ms==null?'未记录':teamTime(ms);
const clockText=at=>at==null?'时间未知':new Date(at).toLocaleTimeString('zh-CN',{hour12:false});
const usageText=u=>u.total===null?'未记录':u.total.toLocaleString('zh-CN')+' Token'+(u.complete?'':'（部分）');
const agentName=m=>names[m.agent]||'成员';
function logo(m){
  const img=make('img','bp-logo');img.alt='';img.src='icons/'+m.agent+'.png';return img;
}
function status(value,key){
  const badge=make('span','bp-state',value);badge.dataset.state=key;return badge;
}
function brief(s,n=120){
  return s.length>n?s.slice(0,n-1)+'…':s;
}
function note(s){return make('p','bp-note',s)}
function fileList(files,empty){
  const list=make('ul','bp-files');
  for(const path of files)list.append(make('li','',path));
  if(!list.childElementCount)list.append(make('li','bp-sub',empty));
  return list;
}
function fileGroup(id,label,files,empty){
  return identified(id,box('bp-file-group',title(label,3),fileList(files,empty)));
}
function receiptLink(ctx,source,label='原始记录'){
  if(!source.runId)return make('span','bp-sub','来源未完整保留');
  const offset=ctx.task.runs[source.runIndex]?.omitted||0;
  const b=button(label,()=>ctx.locate(source,offset),'bp-link');
  b.dataset.sourceRun=source.runId;
  if(source.id)b.dataset.sourceId=source.id;
  if(Number.isInteger(source.eventIndex))b.dataset.eventIndex=String(source.eventIndex);
  return b;
}
function receiptRow(ctx,e){
  const text=e.label+(e.exitCode!=null?' · 退出码 '+e.exitCode:e.failed?' · 退出码未记录':'');
  const message=box('bp-message',make('span',e.failed?'bp-alert':'',text));
  if(e.command)message.append(make('code','bp-code',e.command));
  return box('bp-receipt',make('time','bp-sub',clockText(e.at)),message,receiptLink(ctx,e));
}
export {make,box,identified,title,button,readableTime,clockText,usageText,agentName,logo,status,brief,note,fileList,fileGroup,receiptLink,receiptRow};
