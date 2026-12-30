import {workbuddyEvents} from './meter-workbuddy.mjs';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { meterVersion } from './usage.mjs';
import { parentPort, workerData } from 'node:worker_threads';
import { codexEvents } from './meter-codex.mjs';
import { gravityEvents } from './meter-astral.mjs';

const lists = JSON.parse(readFileSync(new URL('meter-rates.json', import.meta.url), 'utf8'));
const densePrices = /^(gpt-6\.(?:3-astra|2-(?:astra|sol)|1-(?:sol|terra))|gpt-6-(?:astra|sol|luna))$/;
const noPrices = [null, null, null, null];
const dirs = ['antigravity', 'antigravity2', 'antigravity-ide', 'antigravity-cli', 'antigravity-acp'];

export function meteringDay(stamp) {
  const date = new Date(stamp);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function modelKey(label) {
  let name = label.toLowerCase().trim().replaceAll(' ', '-').replace(/^(?:codex|openai|anthropic|google|gemini|vertex_ai)\//, '')
    .replace(/^(gpt-6(?:\.\d+)?-astra|gemini-4-neon)((?:-\d{4}-\d{2}-\d{2}|-\d{8})?)-(?:ultra|max)$/,'$1$2')
    .replace(/(?:-(?:\d{4}-\d{2}-\d{2}|\d{8}|extra-low|extra-high|xhigh|medium|high|low|thinking|trial))+$/, '');
  if (name.startsWith('claude-')) name = name.replace(/(?<=\d)\.(?=\d(?:-|$))/g, '-');
  if (/^gemini-(?:4-|3\.8-flash)/.test(name)) name = name.replaceAll('-tiered', '');
  if (name.startsWith('gemini-4-')) name = name.replace(/-preview$/, '');
  return name;
}

export function planFor(label, recorded, day, input) {
  let model = modelKey(label);
  if (model === 'gpt-5-codex') model = 'gpt-5';
  if (model === 'gpt-5.6') model = 'gpt-5.6-sol';
  let rates = Object.hasOwn(lists.RATES, model) ? lists.RATES[model] : null;
  let cutover = null;
  if (['gemini-4-argon', 'gemini-4-carbon'].includes(model)) {
    cutover = '2026-12-01';
    rates = day < cutover ? [2, .1, null, 10] : [4, .2, null, 20];
  } else if (['gemini-3.8-flash', 'gemini-3.8-flash-n'].includes(model)) {
    cutover = '2027-01-01';
    rates = day < cutover ? [.75, .075, null, 3.75] : [1.5, .15, null, 7.5];
  }
  const threshold = densePrices.test(model) ? 272_000 : Object.hasOwn(lists.GEMINI_LONG, model) ? 200_000 : null;
  const longContext = threshold !== null && input > threshold;
  if (rates && longContext && threshold === 272_000) rates = rates.map((value, i) => value === null ? null : value * (i === 3 ? 1.5 : 2));
  if (rates && longContext && threshold === 200_000) rates = lists.GEMINI_LONG[model];
  return { recordedModel: recorded || label, model: rates ? model : null, rates: rates ?? noPrices, threshold, longContext,
    effectiveFrom: cutover && day >= cutover ? cutover : null, effectiveBefore: cutover && day < cutover ? cutover : null };
}

function contents(directory) {
  try { return readdirSync(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

function discover(source, root, pricingVersion) {
  const found = new Map();
  function add(path, name, rank) {
    const stats = statSync(path);
    const wal = source === 'agy' ? statSync(`${path}-wal`, { throwIfNoEntry: false }) : undefined;
    const key = name.replace(/(?:\.jsonl)?\.zst$|\.jsonl$|\.db$/, '');
    const old = found.get(key);
    if (!old || rank > old.rank || (rank === old.rank && stats.mtimeMs >= old.time)) {
      found.set(key, { key, path, rank, time: stats.mtimeMs, version: JSON.stringify([pricingVersion, path, stats.size, stats.mtimeMs, wal?.size, wal?.mtimeMs]) });
    }
  }
  function walk(directory, rank) {
    for (const entry of contents(directory)) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path, rank);
      else if (entry.isFile() && /^rollout-.+\.jsonl(?:\.zst)?$/i.test(entry.name)) add(path, entry.name, rank + Number(!entry.name.endsWith('.zst')));
    }
  }
  if(source==='workbuddy'){
    for (const dir of contents(join(root, 'projects'))) {
      if (!dir.isDirectory()) continue;
      const folder = join(root, 'projects', dir.name);
      for (const entry of contents(folder)) {
        if (entry.isFile() && entry.name.endsWith('.jsonl')) add(join(folder, entry.name), join(dir.name, entry.name), 1);
      }
    }
  } else if (source === 'codex') {
    walk(join(root, 'archived_sessions'), 0);
    walk(join(root, 'sessions'), 2);
  } else for (const kind of dirs) {
    const directory = join(root, kind, 'conversations');
    for (const entry of contents(directory)) if (entry.isFile() && entry.name.endsWith('.db')) add(join(directory, entry.name), entry.name, 0);
  }
  return found;
}

function merge(event, group, source) {
  const day = meteringDay(event.stamp);
  const model = /^(?:gemini-|codex\/gpt-)/i.test(event.model) ? modelKey(event.model) : event.model;
  const dims = [day, source, model, event.project || '未识别项目', `${source}:${event.id}`];
  const original = event.recorded || event.model;
  const rate = source==='workbuddy'?{recordedModel:original,model:null,rates:noPrices}:planFor(event.model, original, day, event.amounts.slice(0, 3).reduce((sum, n) => sum + n, 0));
  const key = JSON.stringify([dims, rate]);
  let row = group.get(key);
  if (!row) { row = { dims, rate, values: Array(9).fill(0) }; group.set(key, row); }
  if (source === 'codex' && event.parentId) row.parentKey = 'codex:' + event.parentId;
  if (source === 'agy') {
    if (event.approximate) row.times = null;
    else if (row.times !== null) row.times = row.times
      ? [Math.min(event.stamp, row.times[0]), Math.max(event.stamp, row.times[1])] : [event.stamp, event.stamp];
  }
  event.amounts.forEach((count, index) => {
    row.values[index] += count;
    const price = rate.rates[index];
    if (price === null) row.values[6] += count;
    else row.values[5] += count * price / 1e6;
    if (event.approximate) row.values[8] += count;
  });
  row.values[4] += event.reasoning;
  row.values[7]++;
  if(Number.isFinite(event.credit))row.credits=(row.credits??0)+event.credit;
}

async function indexFile(source, reader, path, database, diagnostics) {
  const collect = async (location) => {
    const group = new Map();
    for await (const event of reader(location, diagnostics)) merge(source === 'agy' ? { ...event, id: basename(path, '.db') } : event, group, source);
    return [...group.values()];
  };
  try { return await collect(path); }
  catch (error) {
    if (source !== 'agy' || !/unable to open database file|locked|disk I\/O/i.test(error.message)) throw error;
    const local = mkdtempSync(join(dirname(database), 'meter-wal-'));
    const candidate = join(local, 'snapshot.db');
    const suffixes = ['', '-wal'];
    const fingerprint = () => suffixes.map((suffix) => {
      const stat = statSync(path + suffix, { throwIfNoEntry: false });
      return stat ? `${stat.size}:${stat.mtimeMs}` : '';
    }).join('|');
    try {
      const before = fingerprint();
      for (const suffix of suffixes) {
        if (statSync(path + suffix, { throwIfNoEntry: false })) copyFileSync(path + suffix, candidate + suffix);
      }
      if (before !== fingerprint()) throw error;
      return await collect(candidate);
    } finally {
      for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(candidate + suffix); } catch (e) {if(e.code!=='ENOENT')console.warn('清理会话快照失败',e.code)} }
      try { rmdirSync(local); } catch (e) {console.warn('清理快照目录失败',e.code)}
    }
  }
}

async function sessionTitles(codexRoot, gravityRoot, whitelist) {
  const titles = Object.create(null);
  try {
    for (const line of (await readFile(join(codexRoot, 'session_index.jsonl'), 'utf8')).split('\n')) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (typeof row?.thread_name === 'string' && whitelist.has(`codex:${row.id}`)) titles[`codex:${row.id}`] = row.thread_name.slice(0, 200);
    }
  } catch { /* Local index is optional. */ }
  for (const kind of dirs) {
    const directory = join(gravityRoot, kind, 'annotations');
    try {
      for (const entry of contents(directory)) {
        const id = `agy:${basename(entry.name, '.pbtxt')}`;
        if (!entry.isFile() || !entry.name.endsWith('.pbtxt') || !whitelist.has(id)) continue;
        const path = join(directory, entry.name);
        if (statSync(path).size > 64_000) continue;
        const line = /^\s*title:\s*("(?:[^"\\]|\\.)*")/m.exec(await readFile(path, 'utf8'));
        if (line) { try { titles[id] = JSON.parse(line[1]).slice(0, 200); } catch { /* Invalid annotation. */ } }
      }
    } catch { /* Annotations are optional. */ }
  }
  return titles;
}

export async function scanUsage(database, roots = {}) {
  const version = meterVersion();
  const home = process.env.USERPROFILE || homedir();
  const isolated = Object.keys(roots).length > 0;
  const rootFor = (source, fallback) => roots[source] ?? (isolated ? join(dirname(database), 'isolated-' + source) : fallback);
  const codexRoot = rootFor('codex', process.env.CODEX_HOME || join(home, '.codex'));
  const gravityRoot = rootFor('agy', process.env.GEMINI_CLI_HOME || join(home, '.gemini'));
  const wbRoot = rootFor('workbuddy', join(home,'.codebuddy'));
  const db = new DatabaseSync(database, { timeout: 3000 });
  const scannedAt = new Date().toISOString();
  const sources = {};
  let filesDone = 0;
  let filesTotal = 0;
  try {
    db.exec('CREATE TABLE IF NOT EXISTS usage_files_v1 (source TEXT, id TEXT, version TEXT, rows TEXT, PRIMARY KEY(source,id))');
    const select = db.prepare('SELECT version, rows FROM usage_files_v1 WHERE source=? AND id=?');
    const save = db.prepare('INSERT INTO usage_files_v1(source,id,version,rows) VALUES(?,?,?,?) ON CONFLICT(source,id) DO UPDATE SET version=excluded.version, rows=excluded.rows');
    const remove = db.prepare('DELETE FROM usage_files_v1 WHERE source=? AND id=?');
    const studies = [];
    for (const [source, path, reader] of [['codex', codexRoot, codexEvents], ['agy', gravityRoot, gravityEvents],['workbuddy',wbRoot,workbuddyEvents]]) {
      const report = sources[source] = { state: 'ok', files: 0, read: 0, cached: 0, rebuilt: 0, errors: 0, scannedAt };
      try {
        if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) report.state = 'missing';
        const files = report.state === 'missing' ? new Map() : discover(source, path, version);
        report.files = files.size;
        filesTotal += files.size;
        studies.push({ source, reader, report, files });
      } catch (error) { report.state = 'unreadable'; report.errors++; report.reason = error.code || error.name; }
    }
    const plans = [];
    const planByKey = new Map();
    const rows = new Map();
    const sessionParents = Object.create(null), sessionTimes = Object.create(null);
    function collect(entries) {
      for (const { dims, rate, values, credits, parentKey, times } of entries) {
        const session = dims[4];
        if (dims[1] === 'codex' && parentKey && /^codex:[a-zA-Z0-9_-]{1,100}$/.test(parentKey)) {
          sessionParents[session] = session in sessionParents && sessionParents[session] !== parentKey ? null : parentKey;
        }
        if (dims[1] === 'agy') {
          const previous = sessionTimes[session];
          sessionTimes[session] = previous === null || !Array.isArray(times) || times.length !== 2 ||
            !times.every(Number.isFinite) || times[0] > times[1] ? null :
            previous ? [Math.min(times[0], previous[0]), Math.max(times[1], previous[1])] : times;
        }
        const signature = JSON.stringify(rate);
        if (!planByKey.has(signature)) { planByKey.set(signature, plans.length); plans.push(rate); }
        const key = JSON.stringify(dims);
        if (!rows.has(key)) rows.set(key, [...dims, ...Array(9).fill(0), []]);
        const row = rows.get(key);
        values.forEach((value, index) => { row[5 + index] += value; });
        if (Number.isFinite(credits)) row[15] = (row[15] ?? 0) + credits;
        row[14].push([planByKey.get(signature), ...values.slice(0, 4)]);
      }
    }
    parentPort?.postMessage({ type: 'progress', filesDone, filesTotal });
    db.exec('BEGIN');
    for (const { source, reader, report, files } of studies) {
      for (const { id } of db.prepare('SELECT id FROM usage_files_v1 WHERE source=?').all(source)) {
        if (!files.has(id) && report.state === 'ok') remove.run(source, id);
      }
      for (const { key, path, version } of files.values()) {
        const cached = select.get(source, key);
        let entries;
        if (cached?.version === version) {
          try {
            const parsed = JSON.parse(cached.rows);
            if (!Array.isArray(parsed) || !parsed.every(item => Array.isArray(item?.dims) && item.dims.length === 5
              && item.dims[1] === source && Array.isArray(item.rate?.rates) && item.rate.rates.length === 4
              && Array.isArray(item.values) && item.values.length === 9 && item.values.every(Number.isFinite))) {
              throw new Error('缓存结构无效');
            }
            entries = parsed;
            report.cached++;
          } catch (error) {
            report.rebuilt++;
            report.rebuildReason = error.name;
          }
        }
        if (!entries) {
          const diagnostics = { invalid: 0 };
          try {
            entries = await indexFile(source, reader, path, database, diagnostics);
          } catch (error) {
            report.errors++;
            report.reason = error.code || error.name;
          }
          if (diagnostics.invalid) {
            report.errors += diagnostics.invalid;
            report.reason = '日志格式不完整';
          }
          if (entries && !diagnostics.invalid) save.run(source, key, version, JSON.stringify(entries));
          else if (cached) remove.run(source, key);
        }
        // Only rows validated in this scan can contribute, even if a root is offline.
        if (entries) { collect(entries); report.read++; }
        if (report.errors) report.state = 'partial';
        filesDone++;
        if (filesDone % 8 === 0 || filesDone === filesTotal) parentPort?.postMessage({ type: 'progress', filesDone, filesTotal });
      }
    }
    db.exec('COMMIT');
    const list = [...rows.values()];
    return { version, scannedAt, today: meteringDay(Date.now()), sources, rows: list, sessionParents, sessionTimes,
      titles: await sessionTitles(codexRoot, gravityRoot, new Set(list.map((row) => row[4]))),
      pricing: { plans, sources: lists.PRICE_SOURCES, checkedAt: lists.PRICE_CHECKED_AT } };
  } finally { db.close(); }
}

if (parentPort) {
  try { parentPort.postMessage({ type: 'snapshot', snapshot: await scanUsage(workerData.database, workerData.roots) }); }
  catch (error) { parentPort.postMessage({ type: 'error', error: error.code || error.name }); }
}
