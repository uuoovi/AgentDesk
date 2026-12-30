import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runProvider, providerStatus } from './providers.mjs';

const statuses = providerStatus();
const working = mkdtempSync(join(tmpdir(), 'agent-desk-check-'));
const target = process.argv.slice(2);
await Promise.all(target.map(async (agent) => {
  try {
    if (!statuses[agent]) throw new Error('未找到 CLI');
    const answer = await runProvider(agent, '这是连接测试，不要使用任何工具。只回复：连接成功', AbortSignal.timeout(45_000), working);
    console.log(`${agent}: ${answer.includes('连接成功') ? '已收到真实测试回复' : '有回复，但内容与预期不同'}`);
  } catch (error) {
    console.error(`${agent}: ${error.message}`);
    process.exitCode = 1;
  }
}));
