import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { projectName } from './meter-codex.mjs';

// Both the compact snapshot and the per-file SQLite cache depend on the full
// parsers, including helpers that aren't present in a function's toString().
export function meterVersion() {
  const hash = createHash('sha256');
  for (const name of ['meter-rates.json', 'meter-codex.mjs', 'meter-astral.mjs', 'meter-workbuddy.mjs', 'meter-worker.mjs']) {
    hash.update(readFileSync(new URL(name, import.meta.url)));
  }
  return hash.update(Intl.DateTimeFormat().resolvedOptions().timeZone || String(new Date().getTimezoneOffset())).digest('hex');
}

function localDate(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

// Keep client receipts separate from uniquely attributed, independently metered sessions.
function linkSessions(snapshot, direct, claims, byId, projects) {
  const ledger = Object.assign(Object.create(null), direct);
  const nested = new Map(), byRun = new Map();
  const parents = snapshot.sessionParents ?? {};
  for (const child of Object.keys(parents)) {
    if (!child.startsWith('codex:') || child in direct || !byId.has(child)) continue;
    let key = child;
    const seen = new Set();
    while (!(key in direct) && key?.startsWith('codex:') && !seen.has(key) && seen.size < 64) {
      seen.add(key);
      key = typeof parents[key] === 'string' ? parents[key] : undefined;
    }
    if (!key?.startsWith('codex:') || !direct[key]?.task || !byId.has(key)) continue;
    ledger[child] = { ...direct[key], role: '内部子助手' };
    const sum = nested.get(key) ?? {count:0,total:0,cache:0};
    const usage = byId.get(child);
    sum.count++; sum.total += usage.total; sum.cache += usage.cache;
    nested.set(key, sum);
  }
  // Older failed patch submissions could lose the session ID. Never infer from a
  // normal project, date alone, an incomplete index or a shared workspace.
  if (snapshot.sources?.agy?.state === 'ok' && claims?.length) {
    const unique = new Map();
    for (const claim of claims) {
      const root = projectName(claim.project);
      if (!/[\\/]agent-desk-modules-[a-z0-9]{6}[\\/]antigravity$/i.test(root)) continue;
      unique.set(root, unique.has(root) ? null : claim);
    }
    for (const [root, claim] of unique) {
      const key = projects.get(root);
      if (!claim || !key || key in ledger || !['并行开发','单模块开发'].includes(claim.role) || claim.status !== 'failed') continue;
      const times = snapshot.sessionTimes?.[key];
      if (!Array.isArray(times) || times.length !== 2 || !times.every(Number.isFinite) ||
          !(claim.started <= times[0] && times[0] <= times[1] && times[1] <= claim.ended)) continue;
      ledger[key] = {task:claim.task, role:claim.role, status:claim.status};
      byRun.set(claim.run, {key, root});
    }
  }
  return {ledger,nested,byRun};
}
export function createRunReconciler(){
  let cached,byId,projects,lastDirect,lastClaims,linked;
  function index(snapshot,direct,claims) {
    if(cached!==snapshot){
      byId=new Map();
      projects=new Map();
      const roots=new Map();
      for(const row of snapshot.rows){
        const key=row[4];
        if(!key)continue;
        if(row[1]==='agy' && key.startsWith('agy:')){
          const previous=roots.get(key);
          roots.set(key, previous===undefined||previous===row[3]?row[3]:null);
          projects.set(row[3],projects.has(row[3])&&projects.get(row[3])!==key?null:key);
        }
        const value=byId.get(key)??{input:0,output:0,cache:0,write:0,reasoning:0,total:0};
        const input=row[5]+row[6]+row[7];
        value.input+=input;value.cache+=row[6];value.write+=row[7];value.output+=row[8];
        value.reasoning+=row[9];value.total+=input+row[8];
        if(Number.isFinite(row[15]))value.credits=(value.credits??0)+row[15];
        byId.set(key,value);
      }
      for(const [root,key] of projects)if(!key||roots.get(key)!==root)projects.delete(root);
      cached=snapshot;
      linked=null;
    }
    if(!linked||direct!==lastDirect||claims!==lastClaims){
      linked=linkSessions(snapshot,direct,claims,byId,projects);
      lastDirect=direct;lastClaims=claims;
    }
    return linked;
  }
  function read(task,snapshot,direct,claims){
    if(!task?.runs?.length||!snapshot?.rows)return task;
    const {ledger,nested,byRun}=index(snapshot,direct,claims);
    let tokens=0;
    const runs=task.runs.map(r=>{
      const source=r.agent==='antigravity'?'agy':r.agent;
      const match=!r.sessionId&&source==='agy'&&task.selfDev&&r.status==='failed'&&byRun.get(r.id);
      const recovered=match&&match.root===projectName(r.workspace)&&match.root===projectName(task.moduleWorkspaces?.antigravity);
      const key=recovered?match.key:source+':'+r.sessionId;
      const amount=(r.sessionId||recovered)&&r.status!=='running'&&ledger[key]?.task===task.id&&byId.get(key);
      const item={...r};
      if(amount){
        const {credits,...usage}=amount;
        if(r.agent==='workbuddy'&&Number.isFinite(credits))item.credits=credits;
        if(Number.isFinite(r.usage?.total))item.meterTotal=usage.total;
        else{item.usage=usage;item.usageSource=recovered?'workspaceLedger':'ledger'}
        if(snapshot.sources?.[source]?.state==='partial')item.partialLedger=true;
        const extra=nested.get(key);
        if(extra){
          const included=item.usage.total===usage.total;
          item.nestedUsage={...extra,included};
          if(included)tokens+=extra.total;
        }
      }
      tokens+=item.usage?.total||0;
      return item;
    });
    return {...task,tokens,runs};
  }
  read.ledger=(snapshot,direct,claims)=>snapshot?.rows?index(snapshot,direct,claims).ledger:direct;
  return read;
}

export function usageTotals(snapshot, days = 30, source = 'codex') {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1);
  const from = localDate(start);
  const to = localDate(today);
  const total = { tokens: 0, cost: 0, unpriced: 0, cache: 0, input: 0, from, to };
  for (const row of snapshot.rows ?? []) {
    if (row[1] !== source || row[0] < from || row[0] > to) continue;
    const input = row[5] + row[6] + row[7];
    total.input += input;
    total.cache += row[6];
    total.tokens += input + row[8];
    total.cost += row[10];
    if(Number.isFinite(row[15]))total.credits=(total.credits??0)+row[15];
    total.unpriced += row[11];
  }
  return total;
}

export function createUsageIndex(state, roots) {
  const file = join(state, 'meter-snapshot.json');
  let data = null;
  let progress = { running: false, error: null };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (saved?.version !== meterVersion() || !Array.isArray(saved.rows) || !Number.isFinite(Date.parse(saved.scannedAt))
        || !saved.sources || !Array.isArray(saved.pricing?.plans)
        || !saved.rows.every(row => Array.isArray(row) && row.length >= 15 && row.slice(0,5).every(x => typeof x === 'string')
          && row.slice(5,14).every(Number.isFinite) && Array.isArray(row[14]))) {
      progress.error = '旧版或损坏的用量快照需要重新扫描。';
    } else data = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') progress.error = '本地快照读取失败 · ' + (error.code || error.name);
  }
  let worker;
  let summaryCache;
  let closed = false;
  function fail(message) {
    progress = { ...progress, running: false, stale: Boolean(data), error: message + (data ? ' 当前显示上次快照。' : '') };
  }
  function refresh() {
    if (worker || closed) return false;
    progress = { running: true, error: null, filesDone: 0, filesTotal: 0 };
    try {
      worker = new Worker(new URL('./meter-worker.mjs', import.meta.url), { workerData: { database: join(state, 'meter.sqlite'), roots } });
    } catch (error) {
      fail('用量扫描无法启动 · ' + (error.name || error.code));
      return false;
    }
    const current = worker;
    const timeout = setTimeout(() => {
      if (worker !== current || !progress.running) return;
      fail('用量扫描超时，请重试。');
      current.terminate().catch(error => fail('扫描终止失败 · ' + (error.code || error.name)));
    }, 15 * 60_000);
    timeout.unref();
    worker.on('message', (event) => {
      if (closed || !progress.running || worker !== current) return;
      if (event.type === 'progress') progress = { ...progress, filesDone: event.filesDone, filesTotal: event.filesTotal };
      if (event.type === 'error') fail('用量索引未能更新 · ' + event.error);
      if (event.type === 'snapshot') {
        data = event.snapshot;
        summaryCache = undefined;
        progress = { running: false, error: null };
        try { writeFileSync(`${file}.pending`, JSON.stringify(data)); renameSync(`${file}.pending`, file); }
        catch (e) {progress.error='用量已更新，快照保存失败 · '+e.code;}
      }
    });
    worker.on('error', error => { if (progress.running) fail('用量索引未能更新 · ' + (error.code || error.name)); });
    worker.on('exit', () => {
      clearTimeout(timeout);
      worker = null;
      if (progress.running) fail(closed ? '扫描已关闭。' : '扫描提前结束。');
    });
    return true;
  }
  function summary() {
    if (!data) return { state: progress.error ? 'error' : 'scanning', error: progress.error };
    const to = localDate(new Date());
    if (summaryCache?.to !== to) {
      const start = new Date();
      start.setDate(start.getDate() - 29);
      const from = localDate(start);
      // One pass over the snapshot instead of one pass per source.
      const totals = new Map(['codex','agy','workbuddy'].map(id => [id,
        { tokens: 0, cost: 0, unpriced: 0, cache: 0, input: 0, from, to }]));
      for (const row of data.rows ?? []) {
        const total = totals.get(row[1]);
        if (!total || row[0] < from || row[0] > to) continue;
        const input = row[5] + row[6] + row[7];
        total.input += input;
        total.cache += row[6];
        total.tokens += input + row[8];
        total.cost += row[10];
        if (Number.isFinite(row[15])) total.credits = (total.credits ?? 0) + row[15];
        total.unpriced += row[11];
      }
      const bySource = Object.fromEntries(totals);
      summaryCache = { ...bySource.codex, bySource };
    }
    return { state: 'ready', scanning: progress.running, scannedAt: data.scannedAt, sources: data.sources,
      stale: Boolean(progress.stale || progress.running), error: progress.error, ...summaryCache };
  }
  return { refresh, data: () => ({ snapshot: data, scannedAt: data?.scannedAt, progress }),
    summary,
    close: () => { closed = true; return worker?.terminate(); },
  };
}
