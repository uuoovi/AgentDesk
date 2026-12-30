import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {projectName} from './meter-codex.mjs';

const count=n=>Number.isSafeInteger(n)&&n>=0?n:0;
const stampOf = value => {
  if (typeof value === 'number') return value < 1e11 ? value * 1000 : value;
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) return stampOf(Number(value));
  const parsed = Date.parse(value);
  return parsed;
};
export async function* workbuddyEvents(path, diagnostics){
  const stream=createReadStream(path,{signal:AbortSignal.timeout(120_000)});
  const lines=createInterface({input:stream,crlfDelay:Infinity});
  const pending=new Map();
  try{
    for await(const line of lines){
      if (!/"(?:rawUsage|usage)"/.test(line)) continue;
      let row;
      try { row = JSON.parse(line); } catch (error) {
        if (!diagnostics) throw error;
        diagnostics.invalid = (diagnostics.invalid ?? 0) + 1;
        continue;
      }
      if(!['message','function_call'].includes(row.type)||row.role==='user')continue;
      const p=row.providerData||{},raw=p.rawUsage||{},u=row.message?.usage||p.usage;
      const input=count(u?.input_tokens??u?.inputTokens??raw.prompt_tokens??raw.input_tokens??raw.inputTokens);
      const output=count(u?.output_tokens??u?.outputTokens??raw.completion_tokens??raw.output_tokens??raw.outputTokens);
      const stamp=stampOf(row.timestamp);
      const messageId=p.messageId||p.traceId||row.id;
      if(!row.sessionId||!Number.isFinite(new Date(stamp).getTime())||!messageId)continue;
      const key = JSON.stringify([row.sessionId,messageId]);
      const old = pending.get(key);
      if(!input&&!output&&!Number.isFinite(raw.credit))continue;
      // Keep input inclusive until settlement, then split it once.
      pending.set(key,{
        id:row.sessionId, stamp:old?.stamp ?? stamp, project:projectName(row.cwd)||old?.project||'',
        model:p.model||row.message?.model||old?.model||'未知模型',
        input:Math.max(input,old?.input??0), output:Math.max(output,old?.output??0),
        cache:Math.max(old?.cache??0,count(u?.cache_read_input_tokens??u?.cacheReadInputTokens??raw.prompt_cache_hit_tokens??raw.cached_tokens)),
        write:Math.max(old?.write??0,count(u?.cache_creation_input_tokens??u?.cacheCreationInputTokens??raw.cache_creation_input_tokens)),
        reasoning:Math.max(old?.reasoning??0,count(raw.completion_thinking_tokens??u?.reasoning_output_tokens??u?.reasoningOutputTokens)),
        credit:Number.isFinite(raw.credit)?raw.credit:old?.credit??null,
      });
    }
    for (const {input,output,cache,write,reasoning,...event} of pending.values()) {
      if(!input&&!output)continue;
      const hit=Math.min(input,cache),created=Math.min(input-hit,write);
      yield {...event,amounts:[input-hit-created,hit,created,output],reasoning:Math.min(output,reasoning)};
    }
  }finally{lines.close();stream.destroy()}
}
