import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBroker, readReply } from './broker.mjs';
import { decodeReply } from './providers.mjs';
import { usageTotals } from './usage.mjs';
import { planFor } from './meter-worker.mjs';

test('6.3 Astra aliases retain their recorded names and switch tiers above 272k input', () => {
  for (const name of ['gpt-6.3-astra', 'codex/gpt-6.3-astra']) {
    const short = planFor(name, name, '2026-12-20', 272000);
    assert.equal(short.model, 'gpt-6.3-astra');
    assert.equal(short.recordedModel, name);
    assert.deepEqual(short.rates, [8, 0.4, 10, 40]);
    assert.deepEqual(planFor(name, name, '2026-12-20', 272001).rates, [16, 0.8, 20, 60]);
  }
});
import { applyProjectEdit } from './project-edits.mjs';
import { taskInputs } from './task-inputs.mjs';
import { attachmentStore } from './attachments.mjs';

test('one project request splits work, repairs a failed review and verifies the saved result', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'desk-project-'));
  let edits = 0;
  const broker = createBroker(':memory:', async (agent, prompt) => {
    if (agent === 'codex') {
      edits++;
      if (edits === 1) assert.match(prompt, /核对数量/);
      if (edits === 2) assert.match(prompt, /缺少总数/);
      return 'AGENT_EDIT ' + JSON.stringify({ path: 'report.txt', before: edits === 1 ? null : '草稿', after: edits === 1 ? '草稿' : '总数 42', final: true });
    }
    if (prompt.includes('独立验收')) return prompt.includes('总数 42') ? '核对通过\nAGENT_PASS' : '缺少总数\nAGENT_FIX';
    return '核对数量，合计四十二';
  }, () => true, undefined, true, (path) => path);
  try {
    broker.configure({ enabled: true, maxAuto: null });
    const t = broker.start({ mode: 'project', workspace, prompt: '交付报告', agents: ['codex','workbuddy','antigravity'] });
    await broker.wait(t.id);
    const result = broker.task(t.id);
    assert.equal(result.status, 'done');
    assert.equal(edits, 2);
    assert.equal(readFileSync(join(workspace, 'report.txt'), 'utf8'), '总数 42');
    assert.equal(result.messages.filter(m => m.kind === 'user').length, 0);
  } finally { broker.close(); }
});

const ask = (target = 'workbuddy') => `稍候\nAGENT_HELP {"target":"${target}","reason":"复核","question":"核对结论"}`;

test('WorkBuddy tool call placeholders are errors rather than specialist results', () => {
  const response = JSON.stringify([{ type: 'result', result: '我先检查。<tool_calls:6124c78e><tool_call:6124c78e>Bash</tool_call:6124c78e></tool_calls:6124c78e>' }]);
  assert.throws(() => decodeReply('workbuddy', response), /未执行/);
});

test('team skips routine WorkBuddy decisions, stops progress-only loops and keeps real approval requests', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push(agent);
    if (agent === 'workbuddy') return 'AGENT_WAIT {"question":"请决定按钮文案"}';
    if (prompt.includes('需要私有输入')) return agent === 'codex'
      ? 'AGENT_WAIT {"kind":"missing_input","question":"请提供尚未上传的预算表。","reason":"预算数字只在该表内，现有附件没有这份表。"}'
      : 'AGENT_BLOCKED {"question":"当前找不到预算表。"}';
    return `只汇报计划。\nAGENT_MORE {"question":"第 ${calls.length} 次计划"}`;
  }, () => true, undefined, true);
  const roster = ['workbuddy', 'codex', 'antigravity'];
  try {
    broker.configure({ enabled: true, maxAuto: 9 });
    const stuck = broker.start({ mode: 'team', agents: roster, prompt: '修复项目' });
    await broker.wait(stuck.id);
    assert.deepEqual(calls, ['workbuddy', 'codex', 'codex', 'antigravity', 'antigravity']);
    assert.equal(broker.task(stuck.id).status, 'blocked');
    assert.equal(broker.task(stuck.id).messages.some(({ kind }) => kind === 'needsInfo'), false);
    const real = broker.start({ mode: 'team', agents: roster, prompt: '需要私有输入' });
    await broker.wait(real.id);
    assert.equal(broker.task(real.id).status, 'waiting');
    assert.equal(broker.task(real.id).waitingFor.agent, 'codex');
  } finally { broker.close(); }
});

test('a specialist reporting only a plan is not consulted again under a renamed brief', async () => {
  let specialistCalls = 0;
  let leadCalls = 0;
  const broker = createBroker(':memory:', async (agent, prompt) => {
    if (agent === 'workbuddy') { specialistCalls++; return '我先核对目录，然后给出结论。'; }
    leadCalls++;
    if (leadCalls > 1) assert.match(prompt, /没有可验收结果/);
    return `AGENT_TEAM ${JSON.stringify({ jobs: [{ target: 'workbuddy', title: '核对目录', question: `第 ${leadCalls} 种说法`, acceptance: '列出实际入口文件' }] })}`;
  }, () => true, undefined, true);
  try {
    broker.configure({ enabled: true, maxAuto: null });
    const task = broker.start({ mode: 'team', agents: ['codex', 'workbuddy'], prompt: '核对项目目录' });
    await broker.wait(task.id);
    assert.equal(specialistCalls, 1);
    assert.equal(broker.task(task.id).status, 'blocked');
    assert.equal(broker.task(task.id).used, 1);
  } finally { broker.close(); }
});

test('attachments preserve arbitrary file bytes and pack folder contents with their relative paths', () => {
  const store = attachmentStore(mkdtempSync(join(tmpdir(), 'desk-drop-')));
  const archive = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0xff]);
  const [file, folder] = store.accept([
    { name: '压缩资料.rar', data: archive.toString('base64') },
    { name: '目录.zip', entries: [{ path: '目录/子目录/说明.txt', data: '5L2g5aW9' }, { path: '目录/空目录/' }] },
  ]);
  assert.deepEqual(store.get(file.id), archive);
  assert.equal(folder.mime, 'application/zip');
  assert.equal(store.get(folder.id).readUInt32LE(0), 0x04034b50);
  assert.ok(store.get(folder.id).includes(Buffer.from('目录/子目录/说明.txt')));
  assert.throws(() => store.accept([{ name: '目录.zip', entries: [{ path: '../outside', data: '' }] }]), /路径/);
});

test('only a valid request on the final line can delegate', () => {
  assert.equal(readReply(`${ask()}\n正文`).help, null);
  assert.equal(readReply('正文\nAGENT_HELP garbage').help, null);
  assert.deepEqual(readReply(ask()).help, { target: 'workbuddy', reason: '复核', question: '核对结论' });
  assert.equal(readReply('实际完成。\n```text\nAGENT_DONE\n```').completed, true);
});

test('an unfinished team lead hands off automatically and the backup can read the named materials and deliver', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'desk-recovery-project-'));
  const material = mkdtempSync(join(tmpdir(), 'desk-recovery-material-'));
  writeFileSync(join(workspace, 'version.txt'), '旧版本');
  writeFileSync(join(material, 'update.txt'), '新版来自指定资料');
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push(agent);
    if (agent === 'antigravity') return '我正在核对工作区和新版目录。';
    assert.match(prompt, /version\.txt/);
    if (!prompt.includes('新版来自指定资料')) return 'AGENT_INSPECT {"root":"source-1","path":"update.txt"}';
    return `AGENT_EDIT ${JSON.stringify({ path: 'version.txt', before: '旧版本', after: '新版来自指定资料', final: true })}`;
  }, () => true, undefined, true, (value) => value);
  try {
    broker.configure({ enabled: true, maxAuto: 30 });
    const task = broker.start({ mode: 'team', agents: ['antigravity', 'codex', 'workbuddy'], workspace, prompt: `用 "${material}" 更新版本。` });
    await broker.wait(task.id);
    assert.deepEqual(calls, ['antigravity', 'codex', 'codex']);
    assert.equal(broker.task(task.id).status, 'done');
    assert.equal(readFileSync(join(workspace, 'version.txt'), 'utf8'), '新版来自指定资料');
  } finally { broker.close(); }
});

test('only user-named sources can be read, and an explicitly named file does not grant sibling access', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'desk-recovery-scope-'));
  const named = join(workspace, 'named.txt');
  writeFileSync(named, 'named source');
  writeFileSync(join(workspace, 'other.txt'), 'private sibling');
  const inputs = taskInputs({ prompt: `Read "${named}"`, messages: [{ kind: 'answer', text: `"${workspace}"` }] });
  assert.equal(inputs.inspect({ root: 'source-1', path: '.' }), 'named source');
  assert.throws(() => inputs.inspect({ root: 'source-1', path: 'other.txt' }), /指定的文件/);
  assert.throws(() => inputs.inspect({ root: 'source-2', path: 'other.txt' }), /已授权/);
  const project = taskInputs({ prompt: 'Read project', workspace, messages: [] });
  assert.throws(() => project.inspect({ root: 'project', path: '../other.txt' }), /相对路径/);
});

test('team mode sends only assigned briefs to concurrent read-only specialists and the lead receives both results', async () => {
  let release;
  let bothStarted;
  const both = new Promise((resolve) => { bothStarted = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt, _signal, _files, workspace, writable) => {
    calls.push({ agent, prompt, workspace, writable });
    if (agent === 'codex') {
      if (prompt.includes('结论甲') && prompt.includes('结论乙')) {
        assert.match(prompt, /上一批已经实际启动/);
        return '已整理并核对两份结果。\nAGENT_DONE';
      }
      return 'AGENT_TEAM {"jobs":[{"target":"workbuddy","title":"核对条件","question":"说明甲","acceptance":"给明确的核对结果"},{"target":"antigravity","title":"评估交互","question":"说明乙","acceptance":"给一条建议"}]}';
    }
    if (calls.length === 3) bothStarted();
    await gate;
    return agent === 'workbuddy' ? '结论甲' : '结论乙';
  }, () => true, undefined, true, (value) => value);
  let task;
  try {
    broker.configure({ enabled: true, maxAuto: 2 });
    task = broker.start({ mode: 'team', agents: ['codex', 'workbuddy', 'antigravity'], prompt: '私密主任务，仅供统筹', workspace: '项目' });
    let timer;
    try { await Promise.race([both, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('两名专员没有并行启动')), 600); })]); }
    finally { clearTimeout(timer); }
    assert.deepEqual(new Set(broker.task(task.id).activeMembers), new Set(['workbuddy', 'antigravity']));
    assert.ok(calls.slice(1).every((call) => call.writable === false && !call.prompt.includes('私密主任务')));
    assert.match(calls.find(({ agent }) => agent === 'workbuddy').prompt, /说明甲/);
    release();
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).status, 'done');
    assert.equal(broker.task(task.id).used, 2);
    assert.deepEqual(calls.map(({ agent }) => agent), ['codex', 'workbuddy', 'antigravity', 'codex']);
  } finally { release(); if (task) await broker.wait(task.id); broker.close(); }
});

test('live user messages supersede an in-flight completion without spawning a second task', async () => {
  let release;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const calls = [];
  const broker = createBroker(':memory:', async (_agent, prompt) => {
    calls.push(prompt);
    if (calls.length === 1) { entered(); await new Promise((resolve) => { release = resolve; }); }
    return '完成。\nAGENT_DONE';
  }, () => true);
  try {
    const task = broker.start({ prompt: '开始测试', agents: ['codex'] });
    await started;
    broker.continueTask({ id: task.id, prompt: '新的要求', agents: ['codex'] });
    release();
    await broker.wait(task.id);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /新的要求/);
    assert.deepEqual(broker.list().map(({ id, status }) => [id, status]), [[task.id, 'done']]);
  } finally { release?.(); await Promise.all(broker.list().map(({ id }) => broker.wait(id))); broker.close(); }
});

test('a blocked specialist hands the same task to the next specialist before asking the user', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push(agent);
    if (agent === 'antigravity') return 'AGENT_BLOCKED {"question":"我不能写入所选项目"}';
    assert.match(prompt, /不能写入所选项目/);
    return '完成并验证。\nAGENT_DONE';
  }, () => true, undefined, true);
  try {
    broker.configure({ enabled: true, maxAuto: null });
    const task = broker.start({ prompt: '修复项目', agents: ['antigravity', 'codex'] });
    await broker.wait(task.id);
    assert.deepEqual(calls, ['antigravity', 'codex']);
    assert.equal(broker.task(task.id).status, 'done');
    assert.equal(broker.task(task.id).stageCount, 1);
  } finally { broker.close(); }
});

test('pause holds a running task and stores supplements until explicit resume', async () => {
  let release;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const inputs = [];
  const broker = createBroker(':memory:', async (_agent, prompt) => {
    inputs.push(prompt);
    if (inputs.length === 1) { entered(); await new Promise((resolve) => { release = resolve; }); }
    return '完成。\nAGENT_DONE';
  }, () => true);
  try {
    const task = broker.start({ prompt: '暂停测试', agents: ['codex'] });
    await started;
    assert.equal(broker.pause(task.id), true);
    release();
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).status, 'paused');
    broker.continueTask({ id: task.id, prompt: '暂停时补充' });
    assert.equal(broker.task(task.id).status, 'paused');
    assert.equal(inputs.length, 1);
    broker.resume(task.id);
    await broker.wait(task.id);
    assert.match(inputs[1], /暂停时补充/);
    assert.equal(broker.task(task.id).status, 'done');
  } finally { release?.(); await Promise.all(broker.list().map(({ id }) => broker.wait(id))); broker.close(); }
});

test('a scoped file edit checks the original text and only completes after read-back', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-edit-test-'));
  const file = join(directory, 'answer.txt');
  writeFileSync(file, '2\n');
  assert.throws(() => applyProjectEdit(directory, { path: '../outside.txt', before: null, after: '4' }), /相对路径/);
  assert.throws(() => applyProjectEdit(directory, { path: 'answer.txt', before: '3\n', after: '4\n' }), /原文不匹配/);
  assert.equal(readFileSync(file, 'utf8'), '2\n');
  const command = JSON.stringify({ path: 'answer.txt', before: '2\n', after: '4\n', final: true });
  const broker = createBroker(':memory:', async () => `AGENT_EDIT ${command}`, () => true, undefined, true, (path) => path);
  try {
    const task = broker.start({ prompt: '写入并核对', agents: ['codex'], workspace: directory });
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).messages.at(-1).kind, 'editReceipt');
    assert.equal(readFileSync(file, 'utf8'), '4\n');
    assert.equal(broker.task(task.id).status, 'done');
  } finally { broker.close(); }
});

test('a failed native handoff stays failed in history and reports its error to the caller', async () => {
  let attempt = 0;
  const broker = createBroker(':memory:', async () => {
    if (++attempt === 1) throw new Error('连接中断');
    return '重试成功';
  }, () => true);
  try {
    broker.configure({ enabled: true, maxAuto: 2 });
    const input = { source: 'codex', target: 'workbuddy', taskId: 'native-failure', question: '核对状态' };
    await assert.rejects(broker.nativeConsult(input), /连接中断/);
    assert.equal(broker.task('mcp:codex:native-failure').status, 'failed');
    assert.deepEqual(await broker.nativeConsult(input), { reply: '重试成功', used: 2 });
    assert.deepEqual(broker.list().map(({ status }) => status), ['done']);
  } finally { broker.close(); }
});

test('a request for user input pauses a task and continues with the same task and attachments', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt, _signal, files) => {
    calls.push({ agent, prompt, files });
    if (calls.length === 1) return '已完成初查。\nAGENT_WAIT {"question":"请补充截图"}';
    return '已找到原因。';
  }, () => true, (input) => input ?? []);
  try {
    const task = broker.start({ prompt: '查问题', agents: ['codex', 'workbuddy'] });
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).status, 'waiting');
    assert.equal(broker.task(task.id).waitingFor.question, '请补充截图');
    assert.equal(calls.length, 1);
    broker.continueTask({ id: task.id, agents: ['codex'], attachments: [{ name: '截图.png' }] });
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).status, 'done');
    assert.equal(calls[1].files[0].name, '截图.png');
  } finally { broker.close(); }
});

test('a task is capped at two dispatches including failures and new tasks have fresh limits', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push([agent, prompt]);
    if (agent === 'workbuddy') {
      if (calls.filter(([id]) => id === 'workbuddy').length % 2 === 0) throw new Error('试运行失败');
      return '一条复核结论';
    }
    return ask().replace('核对结论','核对结论'+calls.length);
  }, () => true);
  broker.configure({ enabled: true, maxAuto: 2 });
  for (let index = 0; index < 4; index++) {
    const task = broker.start({ prompt: '审阅', mode:'assist', agents: ['codex','workbuddy'] });
    await broker.wait(task.id);
    assert.equal(broker.task(task.id).used, 2);
    assert.equal(broker.task(task.id).status, 'done');
  }
  assert.equal(calls.filter(([agent]) => agent === 'workbuddy').length, 8);
  broker.close();
});

test('manual rounds work with automatic consultations off', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push([agent, prompt]);
    return agent === 'codex' ? ask() : '已收到';
  }, () => true);
  const task = broker.start({ prompt: '原始问题', agents: ['codex', 'antigravity'] });
  await broker.wait(task.id);
  assert.deepEqual(calls.map(([agent]) => agent), ['codex', 'antigravity']);
  assert.match(calls[1][1], /稍候/);
  assert.equal(broker.task(task.id).used, 0);
  broker.close();
});

test('cancel during a dispatched request stops the original agent from resuming', async () => {
  let launchedPeer;
  const entered = new Promise((resolve) => { launchedPeer = resolve; });
  const calls = [];
  const broker = createBroker(':memory:', async (agent, _prompt, signal) => {
    calls.push(agent);
    if (agent === 'codex') return ask();
    return await new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      launchedPeer();
    });
  }, () => true);
  broker.configure({ enabled: true, maxAuto: 2 });
  const task = broker.start({ prompt: '停止测试', mode:'assist', agents: ['codex','workbuddy'] });
  await entered;
  assert.equal(broker.stop(task.id), true);
  await broker.wait(task.id);
  assert.equal(broker.task(task.id).used, 1);
  assert.equal(broker.task(task.id).status, 'stopped');
  assert.deepEqual(calls, ['codex', 'workbuddy']);
  broker.close();
});

test('disabling auto prevents the next dispatch and excludes manual context from a narrow question', async () => {
  const peers = [];
  let broker;
  broker = createBroker(':memory:', async (agent, prompt) => {
    if (agent === 'codex') return ask();
    peers.push(prompt);
    broker.configure({ enabled: false, maxAuto: 2 });
    return '通过';
  }, () => true);
  broker.configure({ enabled: true, maxAuto: 2 });
  const task = broker.start({ prompt: '只在原任务的资料', mode:'assist', agents: ['codex','workbuddy'] });
  await broker.wait(task.id);
  assert.equal(broker.task(task.id).used, 1);
  assert.equal(peers.length, 1);
  assert.doesNotMatch(peers[0], /只在原任务的资料/);
  broker.close();
});

test('decode provider final replies without leaking trace events', () => {
  const line = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '完成' } });
  assert.equal(decodeReply('codex', `${line}\n{"type":"turn.completed"}`), '完成');
  assert.equal(decodeReply('workbuddy', '{"type":"result","result":"完成"}'), '完成');
  assert.equal(decodeReply('antigravity', JSON.stringify({ status: 'SUCCESS', response: '完成\n' })), '完成');
  assert.throws(() => decodeReply('workbuddy', ''), /CLI 已登录/);
});

test('WorkBuddy CLI JSON arrays expose only the final result', () => {
  const trace = [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '输入' }] },
    { type: 'reasoning', rawContent: [{ type: 'reasoning_text', text: '内部过程' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '中间回复' }] }];
  assert.equal(decodeReply('workbuddy', JSON.stringify([...trace, { type: 'result', subtype: 'success', is_error: false, result: '最终答复' }])), '最终答复');
  assert.throws(() => decodeReply('workbuddy', JSON.stringify([...trace, { type: 'result', is_error: true, result: '失败' }])), /WorkBuddy 请求失败/);
  assert.throws(() => decodeReply('workbuddy', JSON.stringify(trace)), /未返回可读答复/);
});

test('model metadata comes from the matching provider response', async () => {
  const work = [{ type: 'message', role: 'user', providerData: { model: 'misleading' } },
    { type: 'message', role: 'assistant', providerData: { model: 'hy4-flash-free' } },
    { type: 'result', result: '完成' }];
  assert.deepEqual(decodeReply('workbuddy', JSON.stringify(work), { metadata: true }), { text: '完成', model: 'hy4-flash-free' });
  const service = createBroker(':memory:', async () => ({ text: '完成', model: 'hy4-flash-free' }), () => true);
  try {
    const task = service.start({ agents: ['workbuddy'], prompt: '确认模型' });
    await service.wait(task.id);
    assert.equal(service.task(task.id).messages.at(-1).model, 'hy4-flash-free');
  } finally { service.close(); }
});

test('all three agents can receive, forward and integrate a nested consultation', async () => {
  const ids = ['codex', 'workbuddy', 'antigravity'];
  for (const source of ids) {
    for (const middle of ids.filter((agent) => agent !== source)) {
      const last = ids.find((agent) => agent !== source && agent !== middle);
      const calls = [];
      const broker = createBroker(':memory:', async (agent, prompt) => {
        calls.push(agent);
        if (agent === last) return '第三位的复核结论';
        if (agent === middle) {
          if (prompt.includes('第三位的复核结论')) return '已整合第三位的结论';
          return prompt.includes('AGENT_HELP') ? ask(last) : '无法继续接力';
        }
        return prompt.includes('已整合第三位的结论') ? '主助手完成' : ask(middle);
      }, () => true);
      broker.configure({ enabled: true, maxAuto: 2 });
      const result = await broker.nativeConsult({ source, target: middle, question: '核对结论', members:ids, taskId: 'three-agents' });
      assert.deepEqual(calls, [middle, last, middle]);
      assert.deepEqual(result, { reply: '已整合第三位的结论', used: 2 });
      calls.length = 0;
      const task = broker.start({ agents: [source,middle,last], mode:'assist', prompt: '协作台接力测试' });
      await broker.wait(task.id);
      assert.deepEqual(calls, [source, middle, last, middle, source]);
      assert.equal(broker.task(task.id).messages.at(-1).text, '主助手完成');
      broker.close();
    }
  }
});

test('a nested consultation may return to its source without repeating an edge indefinitely', async () => {
  const calls = [];
  const broker = createBroker(':memory:', async (agent, prompt) => {
    calls.push(agent);
    if (!prompt.includes('AGENT_HELP') || prompt.includes('已处理')) return '已处理';
    return ask(agent === 'workbuddy' ? 'codex' : 'workbuddy');
  }, () => true);
  broker.configure({ enabled: true, maxAuto: null });
  const result = await broker.nativeConsult({ source: 'codex', target: 'workbuddy', question: '检查回访', taskId: 'cycle' });
  assert.deepEqual(calls, ['workbuddy', 'codex', 'workbuddy']);
  assert.deepEqual(result, { reply: '已处理', used: 2 });
  broker.close();
});

test('queue skips unstarted consultations when automatic help is switched off', async () => {
  let hold, markRunning;
  const entered = new Promise((resolve) => { markRunning = resolve; });
  const broker = createBroker(':memory:', async (agent, prompt) => {
    if (agent === 'workbuddy') return new Promise((resolve) => { hold = resolve; markRunning(); });
    return prompt.includes('AGENT_HELP') ? ask() : '已完成';
  }, () => true);
  broker.configure({ enabled: true, maxAuto: 2 });
  const first = broker.start({ prompt: '工作中', agents: ['workbuddy'] });
  await entered;
  const next = broker.start({ prompt: '等待咨询', mode:'assist', agents: ['codex','workbuddy'] });
  for (let count = 0; count < 100 && !broker.task(next.id).messages.some((message) => message.kind === 'queued'); count++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(broker.task(next.id).messages.some((message) => message.kind === 'queued'));
  broker.configure({ enabled: false, maxAuto: 2 });
  hold('已完成');
  await Promise.all([broker.wait(first.id), broker.wait(next.id)]);
  assert.equal(broker.task(next.id).used, 0);
  assert.ok(broker.task(next.id).messages.some((message) => message.kind === 'notSent'));
  broker.close();
});

test('continuing the same task preserves its previous consultation count', async () => {
  const broker = createBroker(':memory:', async (agent, prompt) => agent === 'codex' && prompt.includes('AGENT_HELP') ? ask() : '完成', () => true);
  broker.configure({ enabled: true, maxAuto: 1 });
  const original = broker.start({ prompt: '初始任务', mode:'assist', agents: ['codex','workbuddy'] });
  await broker.wait(original.id);
  assert.equal(broker.task(original.id).used, 1);
  const followup = broker.continueTask({ id: original.id, prompt: '还有一个问题', agents: ['codex'] });
  await broker.wait(followup.id);
  assert.equal(followup.id, original.id);
  assert.equal(broker.task(followup.id).used, 1);
  broker.close();
});

test('no-limit mode continues past the previous default, until the lead has finished', async () => {
  let dispatched = 0;
  const broker = createBroker(':memory:', async (agent) => {
    if (agent === 'workbuddy') { dispatched++; return '复核完成'; }
    return dispatched < 24 ? ask().replace('核对结论','独立核对项目'+dispatched) : '任务完成';
  }, () => true);
  broker.configure({ enabled: true, maxAuto: null });
  const task = broker.start({ prompt: '不限次数测试', mode:'assist', agents: ['codex','workbuddy'] });
  await broker.wait(task.id);
  assert.equal(broker.task(task.id).used, 24);
  broker.close();
});

test('headlines derive from the same Codex token and API cost columns as the full usage page', () => {
  const day = usageTotals({ rows: [] }).to;
  const total = usageTotals({ rows: [[day, 'codex', '', '', '', 2, 3, 4, 5, 6, 0.25, 1], [day, 'agy', '', '', '', 100, 0, 0, 0, 0, 0, 0]] });
  assert.deepEqual({ tokens: total.tokens, input: total.input, cache: total.cache, cost: total.cost, unpriced: total.unpriced },
    { tokens: 14, input: 9, cache: 3, cost: 0.25, unpriced: 1 });
});
