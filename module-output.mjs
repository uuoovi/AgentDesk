import {applyProjectEdit} from './project-edits.mjs';
import {patchPrompt} from './self-dev.mjs';

export function modulePrompt(current,member,submission,agentName){
  const {title}=member;
  const patches=current.selfDev||current.experiment||current.focused;
  const scope=member.files.length?'本模块仅可修改：'+JSON.stringify(member.files):'遵守分工中的模块边界，禁止修改其他模块文件。';
  return '你是 '+agentName+'，分工模式。你负责【'+title+'】。\n'+member.brief+'\n'+scope+
    '\n只在当前隔离副本工作，不要读取或修改其他工作区。无需等待队友，不要再派发给子助手或其他模型。先定位所需文件与行号，只读相关段落，避免反复读取整份源码。禁止修改公共输入、凭据、删文件或提交测试脚手架。\n任务及共享接口：\n'+
    current.prompt+'\n'+current.messages.filter(m=>m.kind==='user'&&m.text!==current.prompt).map(m=>m.text).join('\n').slice(-8000)+'\n'+
    (submission?(patches?(current.selfCheck?.goal.kind==='target'?patchPrompt.replace('读取当前副本中与你分工相关的源码，使用 Read 或 read_file。','优先使用本机已核实的原文片段，缺少上下文时再用 Read 或 read_file 限定行号。'):patchPrompt):moduleInstructions(member.files)):(current.focused?'只实际修改选定文件。不得删文件、改其他文件或改变依赖。':patches?'若确实需要改动，请实际修改所分配的源码。无需修改时遵守前述双行结束格式。副本仅含部分源码，以协作台的实际验收结果为准。':'必须实际写入模块并验证。')+'回报产物、执行过的验证和局限。完成时最后一行写 AGENT_DONE；阻塞写 AGENT_BLOCKED {"question":"说明原因"}。');
}
export function checkSelfScope(current,roster,settings){
  const multi=roster.length>1;
  if(!current.workspace||current.goal!=='project'||current.delegate||!current.localCheck||
    current.participation!==(multi?'team':'solo')||!!current.parallel!==multi||
    multi&&(!settings.enabled||!current.config.enabled)||!roster.length||roster.length>3||
    current.moduleSpecs?.length!==roster.length||current.moduleSpecs.some((m,i)=>m.agent!==roster[i]||!m.files.length)||
    roster.some(a=>settings.access[a]!=='workspace'||current.config.access[a]!=='workspace'))
    throw Error('自我开发分工、权限或授权已变化，停止执行。');
}

// These frames are valid only in an isolated, explicitly assigned text module.
// A normal chat response can never create a file.
export function moduleInstructions(files) {
  return [
    '本次用协作台的文件提交功能直接交付。协作台负责原样写入独立副本、逐文件回读，再统一检查。你必须亲自编写所分配的所有完整文件。',
    '仅用内置 read_file 或 Read 读取必要的公共输入，不要调用终端、命令、写入工具或另建脚本。不需要等待授权、提交计划或征求确认。按接口自行静态核对，注明未运行的验证。',
    '在同一条最终回复中按顺序提交每个文件。第一行是 AGENT_FILE 加一个空格和准确的相对路径，下一行起直接给文件原文，结尾单独一行 AGENT_END_FILE。不要用 Markdown 代码围栏包裹文件。每个文件各一段，不得省略内容。',
    '所有文件提交后简述核对范围，最后一行 AGENT_DONE。若遇真实阻塞，仅用 AGENT_BLOCKED {"question":"说明原因"}。以下是必须出现的每个文件起始行：',
    ...files.map(f=>'AGENT_FILE '+f),
  ].join('\n');
}
export function receiveModule(text,files,baseline,workspace) {
  if(!files.length||!/^ *AGENT_(?:FILE|END_FILE)\b/m.test(text))return null;
  if(Buffer.byteLength(text)>2*1024*1024)throw Error('单轮模块交付内容过长，请拆分模块。');
  const outstanding=new Set(files);
  const edits=[],notes=[];
  let path=null,body=[];
  for(const line of text.split(/\r?\n/)){
    if(/^\s*AGENT_FILE\b/.test(line)){
      const name=line.trim().slice('AGENT_FILE'.length).trim();
      if(path||!outstanding.delete(name))throw Error('模块文件名越界、重复或文件边界不完整。');
      path=name;body=[];continue;
    }
    if(line.trim()==='AGENT_END_FILE'){
      if(!path||!body.join('').trim())throw Error('模块文件空白或缺少起始行。');
      const prior=baseline.get(path);
      const before=prior?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(prior):null;
      const after=body.join('\n')+'\n';
      if(Buffer.byteLength(after)>128*1024||after.includes('\0'))throw Error('提交文件需为 128 KB 以内的文本。');
      edits.push({path,before,after});
      path=null;continue;
    }
    (path?body:notes).push(line);
  }
  if(path||outstanding.size||notes.at(-1)?.trim()==='AGENT_END_FILE')throw Error('模块提交不完整，请检查文件清单和结尾标记。');
  if(notes.some(x=>/^\s*AGENT_(?!DONE\b)/.test(x)))throw Error('不能混合提交代码和未完成的操作请求。');
  if(notes.filter(x=>x.trim()).at(-1)?.trim()!=='AGENT_DONE')throw Error('模块缺少完成标记，不能确认是否被截断。');
  for(const edit of edits)applyProjectEdit(workspace,edit);
  return {text:notes.join('\n').trim(),files:edits.map(x=>x.path)};
}
