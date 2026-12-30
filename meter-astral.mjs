import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nameless, projectName } from './meter-codex.mjs';

const ids = new Map(Object.entries({
  246:'gemini-2.5-pro',312:'gemini-2.5-flash',313:'gemini-2.5-flash-thinking',329:'gemini-2.5-flash-thinking',330:'gemini-2.5-flash-lite',
  281:'claude-sonnet-4',282:'claude-sonnet-4',290:'claude-opus-4',291:'claude-opus-4',333:'claude-sonnet-4-5',334:'claude-sonnet-4-5',
  340:'claude-haiku-4-5',341:'claude-haiku-4-5',342:'gpt-oss-120b',1402:'claude-opus-5-5',1417:'gemini-4-argon',1418:'gemini-4-argon',1419:'gemini-4-argon',
  1050:'gemini-3.1-flash-lite',1026:'claude-opus-4-6',1035:'claude-sonnet-4-6',1036:'gemini-3.1-pro',1037:'gemini-3.1-pro',1016:'gemini-3.1-pro',
  1018:'gemini-3-flash-preview',1084:'gemini-3-flash-preview',1047:'gemini-3-flash-preview',1132:'gemini-3.5-flash-high',1133:'gemini-3.5-flash-high',
  1187:'gemini-3.5-flash-extra-low',1020:'gemini-3.5-flash-medium',
}).map(([key, value]) => [Number(key), value]));
for (const [start, version] of [[1318,'3.8'],[1298,'3.7'],[1071,'3.6']]) {
  ['high', 'medium', 'low'].forEach((effort, index) => ids.set(start + index, `gemini-${version}-flash-${effort}`));
}

function wire(buffer) {
  let offset = 0;
  return { get remaining() { return buffer.length - offset; }, integer() {
    let value = 0;
    for (let shift = 0; shift < 70 && offset < buffer.length; shift += 7) {
      const byte = buffer[offset++];
      value += (byte & 127) * (2 ** shift);
      if (byte < 128) return value;
    }
    throw new Error('Protobuf 整数截断');
  }, bytes(size) {
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > buffer.length) throw new Error('Protobuf 字段截断');
    const value = buffer.subarray(offset, offset + size);
    offset += size;
    return value;
  } };
}

const empty = new Uint8Array();
function message(blob = empty) {
  const stream = wire(blob);
  const data = new Map();
  while (stream.remaining) {
    const tag = stream.integer();
    const key = Math.floor(tag / 8);
    const type = tag % 8;
    if (!key || ![0, 1, 2, 5].includes(type)) throw new Error('未知 protobuf 字段');
    const value = type === 0 ? stream.integer() : stream.bytes(type === 2 ? stream.integer() : type === 1 ? 8 : 4);
    if (!data.has(key)) data.set(key, []);
    if (type === 0 || type === 2) data.get(key).push(value);
  }
  return {
    all: (key) => data.get(key) ?? [],
    num: (key) => (data.get(key) ?? []).find(Number.isSafeInteger) ?? 0,
    blob: (key) => (data.get(key) ?? []).find((entry) => entry instanceof Uint8Array) ?? empty,
  };
}

const nested = (parent, field) => message(parent.blob(field));
const str = (parent, field) => Buffer.from(parent.blob(field)).toString('utf8').trim();
function moment(record) {
  const seconds = record.num(1);
  return seconds > 1_000_000_000 && seconds < 4_200_000_000 ? seconds * 1000 + record.num(2) / 1e6 : 0;
}

function modelFor(name, id) {
  const label = name.toLowerCase().trim();
  const placeholder = /^model_placeholder_m(\d+)$/.exec(label);
  if (placeholder) return modelFor('', 1000 + Number(placeholder[1]));
  if (!label) return ids.get(id) ?? (id ? `模型 ID ${id}` : nameless);
  const normalized = label.replace(/\s*\((extra high|xhigh|high|medium|low)\)$/, '-$1').replace(/\s*\([^)]*\)$/, '').replaceAll(' ', '-');
  return ({ 'gemini-pro-default':'gemini-3.1-pro', 'gemini-pro-agent':'gemini-3.1-pro', 'gemini-3-flash-agent':'gemini-3.5-flash-high',
    model_openai_gpt_oss_120b_medium:'gpt-oss-120b' })[normalized] ?? normalized;
}

const rank = (model) => model === nameless ? 0 : /^(模型 ID |model_)/.test(model) ? 1 : 2;
function option(blob) {
  if (!blob.length) return null;
  const values = message(blob);
  return { counts: [1, 2, 3, 4, 5, 9, 10].map(values.num), identifiers: [7, 11, 12].map((field) => [field, str(values, field)])
    .filter(([, value]) => value).map(([field, value]) => `${field}:${value}`) };
}

function candidates(parent, mainField, retryField, model, original, id, stamp, fallback) {
  const main = option(parent.blob(mainField));
  const retries = parent.all(retryField).filter((blob) => blob instanceof Uint8Array).map((blob) => option(message(blob).blob(2))).filter(Boolean);
  if (main) {
    const index = retries.findIndex((item) => item.counts.every((value, i) => value === main.counts[i]) && item.identifiers.every((key) => main.identifiers.includes(key)));
    if (index >= 0) retries.splice(index, 1);
  }
  return [main, ...retries].flatMap((entry, index) => {
    if (!entry || !entry.counts.slice(1).some(Boolean)) return [];
    const [modelId, input, output, write, cache, reasoning, visible] = entry.counts;
    let selected = modelId ? modelFor('', modelId) : model;
    if ((id === modelId && rank(model) > rank(selected)) || !rank(selected)) selected = model;
    const shown = Math.max(visible, output - reasoning);
    const thought = Math.max(reasoning, output - shown);
    return [{ amounts: [input, cache, write, shown], reasoning: thought, stamp, model: selected,
      recorded: (selected === model && original) || (modelId ? `模型 ID ${modelId}` : ''),
      keys: entry.identifiers.length ? entry.identifiers : index === 0 ? fallback : [] }];
  });
}

function combine(items) {
  const unique = new Set();
  const byKey = new Map();
  for (const item of items) {
    const overlap = [...new Set(item.keys.map((key) => byKey.get(key)).filter(Boolean))];
    const merged = [...overlap, item].reduce((best, other) => rank(other.model) > rank(best.model) ? other : best);
    const entries = [...overlap, item];
    const record = { ...merged,
      amounts: item.amounts.map((_, index) => Math.max(...entries.map((entry) => entry.amounts[index]))),
      reasoning: Math.max(...entries.map((entry) => entry.reasoning)),
      stamp: Math.min(...entries.map((entry) => entry.stamp || Infinity)),
      keys: [...new Set(entries.flatMap((entry) => entry.keys))],
    };
    for (const replaced of overlap) unique.delete(replaced);
    for (const key of record.keys) byKey.set(key, record);
    unique.add(record);
  }
  return unique;
}

function linkedSteps(row) {
  return row.all(2).flatMap((value) => {
    if (typeof value === 'number') return [value];
    const stream = wire(value);
    const numbers = [];
    while (stream.remaining) numbers.push(stream.integer());
    return numbers;
  });
}

export function* gravityEvents(path) {
  const location = pathToFileURL(path);
  if (!existsSync(`${path}-wal`)) location.searchParams.set('immutable', '1');
  const db = new DatabaseSync(location, { readOnly: true, timeout: 2000 });
  try {
    db.exec('PRAGMA query_only=ON; BEGIN');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => name));
    if (!tables.has('gen_metadata')) return;
    const root = message(tables.has('trajectory_metadata_blob') ? db.prepare('SELECT data FROM trajectory_metadata_blob LIMIT 1').get()?.data : undefined);
    const project = projectName(str(nested(root, 1), 1)) || projectName(str(root, 7));
    const fallback = moment(nested(root, 2)) || statSync(path).mtimeMs;
    const prepared = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx').all().map(({ idx, data }) => {
      const packet = message(data);
      const row = nested(packet, 1);
      const id = row.num(3);
      const label = str(row, 19);
      const display = str(row, 21);
      const model = label.toLowerCase() === 'gemini-flash-worker-agy' && display.toLowerCase() === 'gemini 4 hydrogen (orchestrator)' ? 'gemini-4-hydrogen'
        : label.toLowerCase() === 'gemini-pro-orchestrator-g1-pro' && display.toLowerCase() === 'orchestrator (argon)' ? 'gemini-4-argon'
          : modelFor(label || display, id);
      return { idx, row, id, label: label || display, model, stamp: moment(nested(nested(row, 9), 4)), linked: linkedSteps(packet) };
    });
    // Only an explicit step link can carry a generation's model to a step.
    // Conflicting links are ambiguous, even when one model appeared last.
    const linkedModels = new Map();
    for (const { model, linked } of prepared) {
      if (!rank(model)) continue;
      for (const step of linked) {
        if (!linkedModels.has(step)) linkedModels.set(step,model);
        else if (linkedModels.get(step) !== model) linkedModels.set(step,nameless);
      }
    }
    const results = [];
    if (tables.has('steps')) for (const { idx, metadata } of db.prepare('SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx').iterate()) {
      const row = message(metadata);
      const flags = nested(row, 24);
      const label = str(flags, 12) || str(flags, 8);
      const id = flags.num(1);
      results.push(...candidates(row, 9, 28, label || id ? modelFor(label, id) : linkedModels.get(idx) ?? nameless, label, id,
        moment(nested(row, 8)) || moment(nested(row, 1)), [`step:${idx}`]));
    }
    for (const { idx, row, id, label, model, stamp, linked } of prepared) {
      results.push(...candidates(row, 4, 17, model, label, id, stamp, linked.length ? linked.map((step) => `step:${step}`) : [`record:${idx}`]));
    }
    for (const event of combine(results)) {
      event.amounts[3] += event.reasoning;
      const approximate = !Number.isFinite(event.stamp) || !event.stamp;
      yield { ...event, approximate, stamp: approximate ? fallback : event.stamp, project, id: basename(path, '.db') };
    }
  } finally { db.close(); }
}
