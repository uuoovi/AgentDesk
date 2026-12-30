import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAgent } from './broker.mjs';

const source = process.argv[2];
if (!isAgent(source)) {
  console.error('Usage: node mcp.mjs codex|workbuddy|antigravity');
  process.exit(2);
}

const directory = dirname(fileURLToPath(import.meta.url));
const versions = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const tool = {
  name: 'ask_peer',
  description: 'Collaborate with a peer through the local Agent Desk. Use it for a useful independent review, alternative ideas, relevant findings, or a clearly scoped subtask. Keep the same task_id throughout the task and send only the relevant information. The local collaboration setting and per-task limit apply.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['task_id', 'target', 'question', 'reason'],
    properties: {
      members: {type:'array',uniqueItems:true,minItems:2,maxItems:3,items:{type:'string',enum:['codex','workbuddy','antigravity']},description:'Explicit task scope. Defaults to source and target.'},
      task_id: { type: 'string', minLength: 1, maxLength: 120 },
      target: { type: 'string', enum: ['codex', 'workbuddy', 'antigravity'].filter((id) => id !== source) },
      question: { type: 'string', minLength: 1, maxLength: 4000 },
      reason: { type: 'string', minLength: 1, maxLength: 240 },
    },
  },
};

const inFlight=new Map();
async function callPeer(args,signal) {
  if (process.env.AGENT_DESK_MANAGED_PROVIDER === '1') throw new Error('请通过当前协作任务提交求助，避免创建独立任务并重复计费。');
  const path = process.env.AGENT_DESK_ADDRESS_FILE ?? join(directory, '.local', 'address');
  const address = (await readFile(path, {encoding:'ascii',signal})).trim();
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9]{48}\/$/.test(address)) throw new Error('本机协作台地址无效。');
  const response = await fetch(`${address}api/native-consult`, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', 'X-Agent-Desk': 'local' },
    body: JSON.stringify({ source, members:args?.members, taskId: args?.task_id, target: args?.target, question: args?.question, reason: args?.reason }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '本机协作台未接受求助。');
  return { content: [{ type: 'text', text: result.reply ?? '求助已停止。' }] };
}

async function handle(message) {
  if(message?.jsonrpc==='2.0'&&message.method==='notifications/cancelled'){
    inFlight.get(message.params?.requestId)?.abort(new Error('原客户端已取消请求。'));
    return;
  }
  if (!Object.hasOwn(message ?? {}, 'id')) return;
  const send = (response) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...response })}\n`);
  if (message.jsonrpc !== '2.0') return send({ error: { code: -32600, message: 'Invalid Request' } });
  if (message.method === 'initialize') {
    const version = message.params?.protocolVersion;
    return send({ result: { protocolVersion: versions.has(version) ? version : '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'agent-desk', version: '2.1.0' } } });
  }
  if (message.method === 'ping') return send({ result: {} });
  if (message.method === 'tools/list') return send({ result: { tools: [tool] } });
  if (message.method === 'tools/call' && message.params?.name === tool.name) {
    if(inFlight.has(message.id))return send({error:{code:-32600,message:'请求编号正在使用'}});
    const ctrl=new AbortController();
    const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(125000)]);
    inFlight.set(message.id,ctrl);
    try {
      const result=await callPeer(message.params.arguments,signal);
      if(!ctrl.signal.aborted)return send({result});
    }
    catch (error) {
      if(ctrl.signal.aborted)return;
      const text = signal.aborted?'等待协作请求超时，已停止本次求助。':error.code === 'ENOENT' || error instanceof TypeError ? '请先打开本机 Agent 协作台。' : error.message;
      return send({ result: { isError: true, content: [{ type: 'text', text }] } });
    }finally{inFlight.delete(message.id)}
    return;
  }
  send({ error: { code: -32601, message: 'Method not found' } });
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  let message;
  try { message = JSON.parse(line); }
  catch { process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n'); return; }
  void handle(message).catch(error=>console.error('处理本机请求失败',error.code||error.name));
}).on('close',()=>{
  for(const ctrl of inFlight.values())ctrl.abort(new Error('原客户端已断开。'));
});
