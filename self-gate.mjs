import {mkdtempSync,readFileSync,lstatSync,realpathSync,writeFileSync,cpSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {codeFiles,checkRelease,folder} from './self-dev.mjs';

const run=promisify(execFile);
const nodeTests='test.mjs upgrade-test.mjs intake-test.mjs backend-next-test.mjs history-test.mjs meter-next-test.mjs desk-integration-test.mjs pdf-input-test.mjs efficiency-test.mjs module-output-test.mjs mcp-cancel-test.mjs archive-input-test.mjs dashboard-calc-test.mjs ledger-test.mjs routing-test.mjs team-insights-test.mjs permissions-test.mjs access-test.mjs self-dev-test.mjs studio-test.mjs blueprint-facts-test.mjs blueprint-review-test.mjs blueprint-review-boundary-test.mjs blueprint-notes-api-test.mjs blueprint-tracks-test.mjs'.split(' ');
const browserTests=['chat-ui-test.mjs','team-flow-test.mjs','studio-ui-test.mjs'];
const fixed='connection-rings-ui-test.mjs codex-icon-ui-test.mjs stream-ui-test.mjs blueprint-note-guard.js blueprint-tracks-ui-test.mjs blueprint-review-ui-test.mjs blueprint-tracks.css blueprint-tracks.js blueprint-review.css blueprint-review.js blueprint-notes.mjs blueprint-parts.js blueprint-history.js blueprint-records.mjs blueprint-facts.js blueprint.js blueprint.css blueprint-ui-test.mjs AgentRun.exe archive-input.mjs attachment-zip.mjs attachments.mjs gravity-attachments.mjs intake.mjs material-privacy.mjs mcp.mjs module-output.mjs module-store.mjs pdf-extract.mjs pdf-process.mjs permissions.mjs project-edits.mjs providers.mjs self-dev.mjs self-plan.mjs self-effect.mjs self-gate.mjs self-install.mjs server.mjs meter-rates.json'.split(' ');
export function browserModule(){
  const require=createRequire(import.meta.url);
  for(const spec of [process.env.AGENT_DESK_PLAYWRIGHT,join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright'),'playwright']){
    if(!spec||spec!=='playwright'&&!existsSync(spec))continue;
    try{return require.resolve(spec)}
    catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error}
  }
  throw Error('自我开发必须通过浏览器回归，请先安装 Playwright 和 Edge。没有派发任务。');
}
async function suite(cwd,files,signal,playwright){
  const ui=!!playwright;
  const args=['--test','--test-reporter=tap','--test-concurrency=3','--test-timeout=45000',...files];
  const env={};
  for(const k of ['SystemRoot','WINDIR','PATH','PATHEXT','ProgramFiles','ProgramFiles(x86)','ProgramData','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','COMSPEC','OS','NUMBER_OF_PROCESSORS'])if(process.env[k])env[k]=process.env[k];
  if(ui)env.AGENT_DESK_PLAYWRIGHT=playwright;
  let output;
  try{
    ({stdout:output}=await run(process.execPath,args,{cwd,env,signal,windowsHide:true,timeout:ui?240000:160000,maxBuffer:4*1024*1024}));
  }catch(error){
    signal.throwIfAborted();
    const failure=error.stdout?.match(/^\s*not ok [^\r\n]+/m)?.[0]?.trim();
    throw Error((ui?'浏览器':'后端')+'回归失败 · '+(failure?.slice(0,200)||error.code||'超时或中断'),{cause:error});
  }
  const metric=k=>Number(output.match(new RegExp('^# '+k+' (\\d+)\\s*$','m'))?.[1]);
  const pass=metric('pass');
  if(!Number.isSafeInteger(pass)||pass<(ui?135:423)||pass!==metric('tests')||
      ['fail','cancelled','skipped','todo'].some(k=>metric(k)!==0))throw Error('回归用例缺失、跳过或未通过，拒绝安装。');
  return pass;
}
export async function gate(root,release,signal,phase){
  const browser=browserModule();
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'agent-desk-accept-'));
  const pinned=new Map();
  try{
    checkRelease(root,release);
    for(const name of [...codeFiles,...fixed,...nodeTests,...browserTests]){
      const source=join(root,name),info=lstatSync(source);
      if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1)throw Error('验收文件不安全 · '+name);
      const bytes=readFileSync(source);
      pinned.set(name,bytes);
      writeFileSync(join(dir,name),release.changes.find(c=>c.name===name)?.after??bytes,{flag:'wx'});
    }
    for(const name of ['icons','vendor']){
      const src=folder(join(root,name));
      cpSync(src,join(dir,name),{recursive:true,errorOnExist:true,force:false,filter:path=>{
        const info=lstatSync(path);
        if(info.isSymbolicLink()||!info.isDirectory()&&(!info.isFile()||info.nlink!==1))throw Error('验收资源包含链接。');
        return true;
      }});
    }
    phase('隔离验收 · 运行后端回归');
    const node=await suite(dir,nodeTests,signal);
    phase('隔离验收 · '+node+' 项后端检查通过，正在验证 Edge 界面');
    const ui=await suite(dir,browserTests,signal,browser);
    signal.throwIfAborted();
    for(const [name,before] of pinned){
      const actual=readFileSync(join(dir,name));
      if(!actual.equals(Buffer.from(release.changes.find(c=>c.name===name)?.after??before))||
         !before.equals(readFileSync(join(root,name))))throw Error('测试期间文件改变，拒绝发布 · '+name);
    }
    checkRelease(root,release);
    return node+' 项后端和 '+ui+' 项 Edge 用例通过，已核对 '+release.changes.length+' 个改动文件';
  }finally{
    folder(dir);
    rmSync(dir,{recursive:true,force:false,maxRetries:3});
  }
}
