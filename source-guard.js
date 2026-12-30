// Shared by the composer and the loopback API. This only detects missing
// material. It never grants a path supplied in ordinary chat text write access.
const projectSources=(()=>{
  const picture=file=>/^image\//.test(file?.mime||file?.type||'')||/\.(?:png|webp|gif|jpe?g|avif|heic|bmp|tiff?)$/i.test(file?.name||file?.attachmentId||'');
  const archive=file=>file?.mime==='application/zip'||Array.isArray(file?.entries)||/\.(?:zip|tar|tar\.(?:gz|xz|bz2|zst)|tgz|tbz2?|txz|tzst|7z|cab|rar)$/i.test(file?.name||'');
  function projectArchive(files){
    const archives=files.filter(archive);
    return archives.length===1&&files.every(f=>f===archives[0]||picture(f))?archives[0]:undefined;
  }
  // Scope only suggestions about this application. A project, attachment or
  // implementation request must never silently turn into a product assessment.
  function deskReview({prompt='',attachments=[],parallel,generation}={}){
    if(typeof prompt!=='string'||parallel||generation||!Array.isArray(attachments)||attachments.length||prompt.length>1800)return false;
    if(!/(?:这[个款套]?|当前|现有|本)(?:的)?(?:[Aa]gent\s*)?协作台|\bagent[\s-]?desk\b/i.test(prompt))return false;
    const intent=/(?:看看|看下|评估|审视|分析|诊断|审查|点评|建议|哪里|哪些|有什么|有什么问题|有何|怎么|如何|怎样|review|evaluate)/i;
    const subject=/改进|优化|体验|问题|建议|缺陷|不足|风险|角度|评估|分析|审查|点评|review|evaluate/i;
    const action=/(?:直接|实际|马上|顺便|帮我|开始|动手|请|并|再|然后|一起|进行|给我)(?:去|做|把它|把|来|继续|执行)?(?:优化|改|修|做|写|实现|更新|重构|调整|测试|跑|提交|部署)|修改|写入|修复|实现|重构|部署|执行|运行|打包|安装|开发|生成|创建|生图|新增|重写|添加|加个|改掉|改好|修好|[a-z]:[\\/]|https?:\/\/|\x60{3}|\b(?:implement|build|fix|deploy|write|change)\b/i;
    return intent.test(prompt)&&subject.test(prompt)&&!action.test(prompt);
  }
  function needsWorkspace(input){
    const {prompt,workspace,goal,attachments=[],generation}=input;
    if(deskReview(input))return false;
    if(workspace||!prompt||goal==='answer'||generation==='image'||!Array.isArray(attachments)||
       attachments.some(f=>!picture(f))||/\x60{3}[\s\S]+\x60{3}/.test(prompt))return false;
    if(/只(?:看|分析|评估|给|需建议)|不(?:要|用|需要)(?:改|修|写|动)|无需(?:改|修|写)|仅(?:看|分析|给)|如何|怎样|怎么(?:改|做|修)|从零|从头|新建|新做|全新项目|from scratch|suggestions? only/i.test(prompt))return false;
    const edit=/(?:优化|改(?:造|进|写|版)|重构|美化|修改|修复|调试|更新|调整|升级|补上|实现|fix\b|refactor\b|redesign\b|implement\b|update\b)/i;
    const subject=/(?:这个|这套|现有|当前|我的|已有|我们|本地|本机|这份|该)(?:的)?(?:项目|工程|源码|代码库?|仓库|前端|后端|应用|网站|网页|协[作助]台|软件|客户端|系统)|(?:协[作助]台|agent[\s-]?desk)(?:的)?(?:前端|后端|首页|界面|源码)|(?:current|existing|this|my)\s+(?:codebase|app|website|repo(?:sitory)?|project|frontend)\b/i;
    return edit.test(prompt)&&subject.test(prompt);
  }
  return {archive,picture,projectArchive,needsWorkspace,deskReview};
})();
if(typeof module==='object'&&module.exports)module.exports=projectSources;
