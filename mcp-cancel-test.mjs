import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';

for(const method of ['cancel','disconnect','duplicate']){
 test('MCP '+method+' 不会让后台客户端继续计费或重复调用',{timeout:6000},async t=>{
  const receive=Promise.withResolvers(),closed=Promise.withResolvers();
  let count=0;
  const server=createServer((req,res)=>{
    count++;req.resume();
    req.once('end',()=>receive.resolve());
    res.once('close',()=>closed.resolve(res.writableEnded));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const file=join(mkdtempSync(join(tmpdir(),'desk-cancel-')),'address');
  writeFileSync(file,'http://127.0.0.1:'+server.address().port+'/'+'a'.repeat(48)+'/');
  const child=spawn(process.execPath,[fileURLToPath(new URL('./mcp.mjs',import.meta.url)),'codex'],{
    env:{...process.env,AGENT_DESK_ADDRESS_FILE:file,AGENT_DESK_MANAGED_PROVIDER:'0'},windowsHide:true,stdio:['pipe','pipe','inherit']
  });
  const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  t.after(()=>{child.stdin.end();if(child.exitCode===null)child.kill();server.closeAllConnections();server.close()});
  const send=data=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n');
  const start={id:5,method:'tools/call',params:{name:'ask_peer',arguments:{task_id:'mock',target:'workbuddy',reason:'核对',question:'示例'}}};
  send(start);await receive.promise;
  if(method==='duplicate'){
   send(start);
   const msg=JSON.parse((await reader.next()).value);
   assert.equal(msg.error.code,-32600);assert.equal(count,1);
  }
  if(method==='disconnect')child.stdin.end();
  else send({method:'notifications/cancelled',params:{requestId:5,reason:'用户取消'}});
  assert.equal(await closed.promise,false);
  if(method!=='disconnect'){
    send({id:6,method:'ping'});
    assert.equal(JSON.parse((await reader.next()).value).id,6);
  }
 });
}
