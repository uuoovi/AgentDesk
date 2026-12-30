import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { serve, root } from './server.mjs';
import { zipNames } from './attachment-zip.mjs';

const stateDir = mkdtempSync(join(tmpdir(), 'agent-desk-flow-'));
const projectDir=mkdtempSync(join(tmpdir(),'agent-desk-project-'));
const droppedFolder = join(stateDir, '微信资料文件夹');
const droppedArchive = join(stateDir, '微信资料.rar');
const archiveBytes = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0, 0xff]);
mkdirSync(join(droppedFolder, '子目录'), { recursive: true });
writeFileSync(join(droppedFolder, '子目录', '说明.txt'), '文件夹内容');
writeFileSync(droppedArchive, archiveBytes);
const calls = [];
let releaseTeam;
const teamGate = new Promise((resolve) => { releaseTeam = resolve; });
let releaseWaiting;
const waitingGate = new Promise((resolve) => { releaseWaiting = resolve; });
let retryCalls = 0;
const desk = await serve({ state: stateDir, port: 0, usageRoots: { codex: join(stateDir, 'codex'), agy: join(stateDir, 'agy') }, status: () => ({ codex: true, workbuddy: true, antigravity: true }),
  execute: async (agent, prompt, _signal, _cwd, attachments) => {
    calls.push({ agent, prompt });
    if (prompt.includes('双选验收')) {
      if (agent !== 'codex') return '复核一致。\nAGENT_PASS';
      if (prompt.includes('专员结论正确')) return '主助手已经落实专员建议。\nAGENT_DONE';
      assert.match(prompt, /AGENT_TEAM/);
      return 'AGENT_TEAM {"jobs":[{"target":"workbuddy","title":"计算检查","question":"双选专员题","acceptance":"给结论"}]}';
    }
    if (prompt.includes('双选专员题')) return '专员结论正确';
    if (prompt.includes('一次输入交付项目')) {
      if (agent === 'codex') return 'AGENT_EDIT {"path":"result.txt","before":null,"after":"verified","final":true}';
      return prompt.includes('独立验收') ? '内容与目标一致。\nAGENT_PASS' : '交付文件应包含 verified。';
    }
    if (prompt.includes('拖放附件验收')) {
      assert.deepEqual(attachments.find(({ name }) => name.endsWith('.rar'))?.bytes, archiveBytes);
      assert.ok(zipNames(attachments.find(({ name }) => name.endsWith('.zip')).bytes).includes('微信资料文件夹/子目录/说明.txt'));
      return '拖放附件内容已验证。\nAGENT_DONE';
    }
    if (prompt.includes('原任务继续验收')) {
      return ++retryCalls === 1 ? '我正在查看资料。' : '已核对全部资料。\nAGENT_DONE';
    }
    if (prompt.includes('团队分工验收')) {
      if (prompt.includes('调研结果甲') && prompt.includes('调研结果乙')) return '已整合两份专员报告。\nAGENT_DONE';
      return '我会并行派出两项复核。\nAGENT_TEAM {"jobs":[{"target":"workbuddy","title":"约束核对","question":"专员题甲","acceptance":"给简短结论"},{"target":"antigravity","title":"交互复核","question":"专员题乙","acceptance":"给一条改进建议"}]}';
    }
    if (prompt.includes('专员题甲') || prompt.includes('专员题乙')) {
      await teamGate;
      return agent === 'workbuddy' ? '调研结果甲' : '调研结果乙';
    }
    if (prompt.includes('等待附件验收')) {
      assert.equal(_cwd, realpathSync(projectDir));
      if (attachments.length) {
        assert.ok(attachments.some((file) => file.mime === 'image/png'));
        assert.ok(attachments.some((file) => file.bytes.toString('utf8') === '附件文本验收'));
        return '收到图片和文件。\nAGENT_DONE';
      }
      await waitingGate;
      return '还需要确认。\nAGENT_WAIT {"question":"请补充截图和说明文件。"}';
    }
    if (agent === 'codex' && prompt.includes('AGENT_HELP')) return '我先请另一位复核。\nAGENT_HELP {"target":"workbuddy","reason":"核对假设","question":"请复核接口约束"}';
    return { text: `${agent} 已完成。\nAGENT_DONE`, model: agent === 'workbuddy' ? 'hy4-flash-free' : undefined };
  } });

const headers = { 'Content-Type': 'application/json', 'X-Agent-Desk': 'local' };
const post = (route, data) => fetch(`${desk.url}api/${route}`, { method: 'POST', headers, body: JSON.stringify(data) });
const mcp = spawn(process.execPath, [join(root, 'mcp.mjs'), 'antigravity'], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, AGENT_DESK_ADDRESS_FILE: join(stateDir, 'address') } });
const replies = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
let serial = 0;
async function rpc(method, params) {
  const id = ++serial;
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const received = JSON.parse((await replies.next()).value);
  assert.equal(received.id, id);
  return received.result;
}

let browser;
try {
  assert.equal((await fetch(desk.url)).status, 200);
  assert.equal((await fetch(`${desk.url}api/state`)).status, 403);
  const hostile = await fetch(`${desk.url}api/settings`, { method: 'POST', headers: { ...headers, Origin: 'https://example.invalid' }, body: '{}' });
  assert.equal(hostile.status, 403);
  const rejected=await post('tasks',{agents:['workbuddy'],workspace:stateDir,goal:'execute',prompt:'检查来源'});
  assert.equal(rejected.status,400);
  assert.match((await rejected.json()).error,/私有数据/);
  assert.equal(calls.length,0);
  assert.equal((await rpc('initialize', { protocolVersion: '2025-11-25' })).serverInfo.name, 'agent-desk');
  assert.equal((await rpc('tools/list')).tools[0].name, 'ask_peer');

  const args = { name: 'ask_peer', arguments: { task_id: 'check', target: 'workbuddy', reason: '测试', question: '确认转交' } };
  assert.equal((await rpc('tools/call', args)).isError, true);
  assert.equal((await post('settings', { enabled: true, maxAuto: 1 })).status, 200);
  assert.match((await rpc('tools/call', args)).content[0].text, /workbuddy 已完成/);
  assert.equal((await rpc('tools/call', args)).isError, true);
  assert.equal(calls.length, 1);

  if (process.env.AGENT_DESK_PLAYWRIGHT) {
    const { chromium } = createRequire(import.meta.url)(process.env.AGENT_DESK_PLAYWRIGHT);
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    page.setDefaultTimeout(6500);const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(desk.url);
    // Persistent navigation keeps the chat area separate from the foldable inspector.
    await page.locator('#toggle-inspector[aria-expanded="false"]').click();
    await page.locator('#toggle-inspector[aria-expanded="true"]').waitFor();
    await page.locator('.inspector').waitFor();
    await page.locator('#activity').getByText(/回信已收到 · WorkBuddy → (Antigravity|反重力)/).waitFor({ timeout: 6000 });
    await page.getByRole('switch', { name: '自动协作' }).waitFor();
    assert.equal(await page.locator('#participation').inputValue(),'solo');
    assert.equal(await page.locator('#roster [aria-pressed=true]').count(),1);
    await page.locator('#participation').selectOption('team');await page.locator('#goal').selectOption('project');
    for(const a of ['workbuddy','antigravity'])await page.locator('#roster [data-agent='+a+']').click();
    assert.equal(await page.locator('#roster [aria-pressed="true"]').count(), 3);
    await page.locator('#prompt').fill('一次输入交付项目');
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/tasks'));
    await page.locator('#send').click();
    const project = await (await submitted).json();
    assert.equal(project.autonomous, true);
    await page.getByText(/独立验收通过。 已交付 result.txt/).first().waitFor({timeout:7000});
    assert.equal(readFileSync(join(project.workspace, 'result.txt'), 'utf8'), 'verified');
    await page.locator('#new').click();
    await page.locator('#goal').selectOption('execute');await page.locator('#roster [data-agent=workbuddy]').click();
    const countBefore=calls.length;await page.locator('#prompt').fill('@Codex @反重力 请处理这个测试任务');
    await page.getByRole('button', { name: '发送任务' }).click();
    await page.waitForFunction(()=>document.getElementById('subtitle').textContent.includes('已完成'));
    assert.deepEqual(calls.slice(countBefore).map(x=>x.agent),['antigravity','codex']);
    assert.equal(await page.locator('.message.peer[data-author=workbuddy]').count(),0);
    await page.locator('.message.peer[data-author=antigravity]').getByText('型号未记录',{exact:true}).waitFor();
    await page.locator('#transcript .handoff summary').filter({hasText:'Codex → Antigravity'}).waitFor();
    assert.match(await page.locator('#budget').textContent(), /^自动协作 1 \/ 1/);
    await page.locator('#activity').getByText('回信已收到 · Antigravity → Codex').waitFor();
    await page.getByRole('switch', { name: '自动协作' }).uncheck();
    await page.locator('#prompt').fill('@反重力 继续处理，我有补充信息');
    await page.getByRole('button', { name: '继续追问' }).click();
    await page.getByText('@反重力 继续处理，我有补充信息', { exact: true }).waitFor();
    assert.match(await page.locator('#budget').textContent(), /^自动协作 1 \/ 1/);
    assert.equal((await post('usage', {})).status, 404);
    const deferred = await post('tasks', { agents: ['codex'], prompt: '原任务继续验收' });
    assert.equal(deferred.status, 202);
    const original = await deferred.json();
    await page.locator('#history').getByRole('button', { name: /原任务继续验收/ }).click();
    await page.locator('#retry-in-place').waitFor();
    assert.equal(await page.locator('#focus-follow-up').isVisible(), false);
    await page.locator('#retry-in-place').click();
    await page.getByText('已核对全部资料。', { exact: true }).waitFor();
    const retried = await (await fetch(`${desk.url}api/task/${original.id}`, { headers })).json();
    assert.equal(retried.status, 'done');
    assert.equal(retried.messages.some(({ kind }) => kind === 'user'), false);
    await page.getByRole('button', { name: '打开完整用量分析' }).click();
    await page.locator('#usage-workspace').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#room-workspace main > .content').isVisible(), false);
    assert.equal(await page.locator('#prompt').isVisible(),false);
    assert.equal(await page.locator('#app-studio').isVisible(),false);
    assert.equal(await page.locator('.sidebar [data-page="usage"]').getAttribute('aria-current'),'page');
    assert.equal(await page.locator('.sidebar').isVisible(),true);
    await page.locator('[data-page="room"]').click();
    await page.locator('#room-workspace main > .content').waitFor();
    assert.equal(await page.locator('#usage-workspace').isVisible(),false);
    await page.locator('#prompt').dispatchEvent('keydown', { key: 'k', ctrlKey: true, isComposing: true });
    assert.equal(await page.locator('#commands').evaluate((dialog) => dialog.open), false);
    await page.keyboard.press('Control+k');
    const commands = page.getByRole('dialog', { name: '快速操作' });
    await commands.waitFor({ timeout: 2500 });
    const search = commands.getByRole('searchbox');
    await search.fill('测试任务');
    await commands.getByRole('button', { name: /请处理这个测试任务/ }).waitFor();
    await search.press('Enter');
    await commands.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '协作记录' }).waitFor();
    await page.keyboard.press('Control+k');
    await search.fill('WorkBuddy');
    await search.press('Enter');
    await page.locator('#roster [data-agent="workbuddy"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('#prompt').evaluate((input) => document.activeElement === input), true);

    // A settled task is loaded once when selected, and revisited when its revision changes.
    let detailReads = 0;
    let stateReads = 0;
    page.on('request', (request) => {
      if (request.url().includes('/api/task/')) detailReads++;
      if (request.url().endsWith('/api/state')) stateReads++;
    });
    await page.waitForTimeout(3200);
    assert.equal(detailReads, 0);
    assert.ok(stateReads <= 1, `Idle state polls: ${stateReads}`);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const hiddenStart = stateReads;
    await page.waitForTimeout(2400);
    assert.equal(stateReads, hiddenStart);
    const resumed = page.waitForRequest((request) => request.url().endsWith('/api/state'));
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await resumed;

    await page.setViewportSize({ width: 854, height: 900 });
    await page.getByRole('button', { name: '快速操作' }).click();
    if (process.env.AGENT_DESK_COMMAND_SCREENSHOT) await page.screenshot({ path: process.env.AGENT_DESK_COMMAND_SCREENSHOT });
    await search.fill('ZXQ-无匹配任务');
    await commands.getByText('找不到匹配的操作或任务。').waitFor();
    await search.fill('新建');
    await search.press('ArrowDown');
    assert.equal(await commands.getByRole('button', { name: /新建任务/ }).evaluate((button) => document.activeElement === button), true);
    await page.keyboard.press('Escape');
    await commands.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#open-commands').evaluate((button) => document.activeElement === button), true);
    assert.equal(await page.locator('.desk-nav').evaluate((header) => header.scrollWidth <= header.clientWidth), true);
    await page.locator('#prompt').fill('@WorkBuddy 等待附件验收');
    await page.getByRole('button', { name: '选项目文件夹' }).click();
    await page.evaluate((path) => window.setAgentDeskWorkspace(path), projectDir);
    await page.getByRole('button', { name: '发送任务' }).click();
    await page.locator('#task-progress').getByText('WorkBuddy 正在处理').waitFor({ timeout: 6000 });
    await page.getByRole('button', { name: '现在补充' }).click();
    await page.locator('#prompt').fill('任务运行中直接补充');
    await page.getByRole('button', { name: '发送补充' }).click();
    await page.getByText('任务运行中直接补充', { exact: true }).waitFor();
    releaseWaiting();
    await page.locator('#task-progress').getByText('请补充截图和说明文件。', { exact: true }).waitFor();
    await page.locator('#task-progress').getByText('等你补充', { exact: true }).waitFor();
    await page.getByRole('button', { name: '去补充' }).click();
    await page.locator('#prompt').evaluate((input) => {
      const data = new DataTransfer();
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (value) => value.charCodeAt(0));
      data.items.add(new File([bytes], '截图.png', { type: 'image/png' }));
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.locator('#attachment-picker').setInputFiles({ name: '说明.txt', mimeType: 'text/plain', buffer: Buffer.from('附件文本验收') });
    await page.locator('#draft-attachments img').waitFor();
    await page.getByRole('button', { name: '发送补充' }).click();
    await page.getByText('收到图片和文件。', { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('#subtitle').textContent.includes('已完成'));
    await page.getByRole('button', { name: '说明.txt', exact: true }).waitFor();
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: '说明.txt', exact: true }).click();
    assert.equal(readFileSync(await (await downloaded).path(), 'utf8'), '附件文本验收');

    await page.locator('#new').click();
    await page.locator('#prompt').fill('@WorkBuddy 上传时切换任务');
    await page.locator('#attachment-picker').setInputFiles({ name: '新任务.txt', mimeType: 'text/plain', buffer: Buffer.from('独立附件') });
    let releaseUpload;
    const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
    const queuedUpload = page.waitForRequest((request) => request.url().endsWith('/api/tasks'));
    await page.route('**/api/tasks', async (route) => { await uploadGate; await route.continue(); }, { times: 1 });
    try {
      await page.getByRole('button', { name: '发送任务' }).click();
      await queuedUpload;
      await page.locator('#history').getByRole('button', { name: /等待附件验收/ }).click();
      await page.locator('#prompt').waitFor();
      assert.equal(await page.locator('#prompt').inputValue(), '');
      assert.equal(await page.locator('#draft-attachments').isVisible(), false);
      await page.locator('#prompt').fill('另一条任务自己的草稿');
      await page.locator('#attachment-picker').setInputFiles({ name: '保留草稿.txt', mimeType: 'text/plain', buffer: Buffer.from('另一项任务的附件') });
      const uploaded = page.waitForResponse((response) => response.url().endsWith('/api/tasks'));
      releaseUpload();
      assert.equal((await uploaded).status(), 202);
      await page.locator('#history').getByRole('button', { name: /上传时切换任务/ }).waitFor();
      assert.equal(await page.locator('#prompt').inputValue(), '另一条任务自己的草稿');
      await page.locator('#draft-attachments').getByText('保留草稿.txt').waitFor();
      assert.equal(await page.locator('#history [aria-current="true"] span').innerText(), '@WorkBuddy 等待附件验收');
    } finally { releaseUpload(); }
    await page.evaluate(() => window.setAgentDeskMonitor(true));
    await page.locator('#connections [data-agent="workbuddy"]').click();
    await page.locator('#hud-drawer').waitFor();
    await page.waitForFunction(() => document.getElementById('hud-drawer-task-title').textContent === '@WorkBuddy 上传时切换任务'
      && document.getElementById('hud-drawer-task-state').dataset.status === 'done');
    await page.evaluate(() => { window.testHudFeed = document.querySelector('#hud-drawer-feed').firstChild; });
    await page.waitForTimeout(5200);
    assert.equal(await page.evaluate(() => window.testHudFeed === document.querySelector('#hud-drawer-feed').firstChild), true);
    await page.locator('#hud-drawer-close').click();
    await page.locator('#hud-drawer').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.setAgentDeskMonitor(false));
    assert.equal((await post('settings', { enabled: true, maxAuto: 2 })).status, 200);
    await page.locator('#new').click();
    await page.locator('#participation').selectOption('team');
    for(const a of ['codex','antigravity'])await page.locator('#roster [data-agent='+a+']').click();
    await page.getByLabel('主助手派活').check();
    await page.locator('#goal').selectOption('execute');
    await page.locator('#prompt').fill('@Codex @WorkBuddy @反重力 团队分工验收');
    await page.getByRole('button', { name: '发送任务' }).click();
    await page.locator('#task-progress').getByText(/WorkBuddy、(?:Antigravity|反重力) 正在处理子任务/).waitFor();
    releaseTeam();
    await page.getByText('已整合两份专员报告。', { exact: true }).waitFor();
    await page.locator('.message.peer[data-author=workbuddy]').getByText('型号未记录',{exact:true}).waitFor();
    await page.waitForFunction(() => document.querySelector('#subtitle').textContent.includes('已完成'));
    const teamHandoff = page.locator('#transcript details').filter({ hasText: '约束核对' });
    await teamHandoff.locator('summary').click();
    await teamHandoff.getByText('验收要求 · 给简短结论').waitFor();
    assert.match(await page.locator('#budget').textContent(), /^自动协作 2 \/ 2/);
    await page.locator('#new').click();
    await page.locator('#goal').selectOption('project');await page.locator('#roster [data-agent=antigravity]').click();
    assert.ok(await page.locator('#team-mode').isChecked());
    await page.locator('#team-mode').uncheck();
    await page.locator('#team-mode').check();
    assert.equal(await page.locator('#goal').inputValue(),'project');
    await page.locator('#prompt').fill('@Codex @WorkBuddy 双选验收');
    await page.locator('#send').click();
    await page.locator('#delivery').waitFor({timeout:7000});
    await page.locator('#transcript').getByText('专员结论正确', {exact:true}).first().waitFor({timeout:3000});
    assert.match(await page.locator('#budget').textContent(), /^自动协作 2 \/ 2/);
    await page.locator('#new').click();
    await page.getByLabel('主助手派活').uncheck();
    await page.locator('#participation').selectOption('solo');await page.locator('#roster [data-agent=codex]').click();await page.locator('#goal').selectOption('execute');
    await page.locator('#prompt').fill('@Codex 拖放附件验收');
    const cdp = await page.context().newCDPSession(page);
    const { x, y } = await page.locator('#prompt').boundingBox();
    const drag = { x: x + 12, y: y + 12, data: { items: [], files: [droppedArchive, droppedFolder], dragOperationsMask: 1 } };
    await cdp.send('Input.dispatchDragEvent', { ...drag, type: 'dragEnter' });
    await cdp.send('Input.dispatchDragEvent', { ...drag, type: 'dragOver' });
    await cdp.send('Input.dispatchDragEvent', { ...drag, type: 'drop' });
    await page.locator('#draft-attachments').getByText('微信资料.rar', { exact: true }).waitFor({ timeout: 5000 });
    await page.locator('#draft-attachments').getByText('微信资料文件夹.zip', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '发送任务' }).click();
    try { await page.getByText('拖放附件内容已验证。', { exact: true }).waitFor({ timeout: 7000 }); }
    catch (error) {
      throw new Error(`拖放验收失败。提示 ${await page.locator('#notice').textContent()}，记录 ${await page.locator('#transcript').textContent()}`, { cause: error });
    }
    assert.deepEqual(errors, []);
    if (process.env.AGENT_DESK_SCREENSHOT) await page.screenshot({ path: process.env.AGENT_DESK_SCREENSHOT });
  }
  const refresh = await post('usage/refresh', {});
  assert.equal(refresh.status, 202);
  assert.equal(typeof (await refresh.json()).progress.running, 'boolean');
  console.log('HTTP authorization, MCP bridge and shared per-task budget passed.' + (browser ? ' Browser room and dashboard button passed.' : ''));
} finally {
  releaseTeam();
  releaseWaiting();
  await browser?.close();
  mcp.stdin.end();
  await desk.close();
}
