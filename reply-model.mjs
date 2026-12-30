import { homedir } from 'node:os';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { codexEvents, nameless } from './meter-codex.mjs';
import { gravityEvents } from './meter-astral.mjs';

const gravityStores = ['antigravity-cli', 'antigravity', 'antigravity2', 'antigravity-ide', 'antigravity-acp'];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export async function recordedReplyModel(agent, id, started = new Date(), metadata) {
  if (typeof id !== 'string' || !uuid.test(id)) return undefined;
  if (agent === 'codex') {
    const root = process.env.CODEX_HOME || join(homedir(), '.codex');
    for (const offset of [0, -1, 1]) {
      const date = new Date(started);
      date.setDate(date.getDate() + offset);
      const stamp = [String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')];
      const directory = join(root, 'sessions', ...stamp);
      const entries = await readdir(directory).catch(error=>{if(error.code!=='ENOENT')console.warn('会话索引不可访问',error.code);return []});
      const file = entries.find((name) => name.endsWith(`-${id}.jsonl`)) ?? entries.find((name) => name.endsWith(`-${id}.jsonl.zst`));
      if (file) return modelLabels(codexEvents(join(directory, file),metadata));
    }
  } else if (agent === 'antigravity') {
    const root = process.env.GEMINI_CLI_HOME || join(homedir(), '.gemini');
    for (const store of gravityStores) {
      const found = await modelLabels(gravityEvents(join(root, store, 'conversations', `${id}.db`)));
      if (found) return found;
    }
  }
}

async function modelLabels(events) {
  const names = new Set();
  try {
    for await (const { model } of events) {
      if (model && model !== nameless && !/^模型 ID /u.test(model)) names.add(model);
    }
  } catch (error) { if(error.code!=='ENOENT')console.warn('模型元数据不可用',error.code||error.name);return undefined; }
  return names.size ? [...names].join(' / ') : undefined;
}
