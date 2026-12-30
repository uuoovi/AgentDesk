import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { basename, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const nameless = '未知模型';
export function projectName(value) {
  if (typeof value !== 'string' || value.includes('\0')) return '';
  try {
    const path = value.startsWith('file:') ? fileURLToPath(value) : value;
    return /^(?:[a-z]:[\\/]|\\\\|\/)/i.test(path) ? normalize(path).toLowerCase().slice(0, 1024) : '';
  } catch { return ''; }
}

const n = (value) => Number.isSafeInteger(value) && value > 0 ? value : 0;
const parseCounts = (value = {}) => [n(value.input_tokens), n(value.cached_input_tokens) || n(value.cache_read_input_tokens),
  n(value.cache_write_input_tokens), n(value.output_tokens), n(value.reasoning_output_tokens)];
const eq = (a, b) => Boolean(a && b && a.every((value, i) => value === b[i]));
const modelName = (value, fallback) => typeof value === 'string' && /^[\p{L}\d_. ()/:-]{1,100}$/u.test(value.trim()) ? value.trim() : fallback;

function metered(stamp, model, project, id, counts) {
  const [inbound, read, written, outbound, reasoning] = counts;
  const cache = Math.min(inbound, read);
  const write = Math.min(inbound - cache, written);
  return { stamp, model, recorded: model, project, id, amounts: [inbound - cache - write, cache, write, Math.max(outbound, reasoning)], reasoning };
}

// A response, a compaction and a token_count can all describe one call.
// Full cumulative counters are stronger evidence than coincident per-call sizes.
// Match one-to-one, retaining independent responses even if their sizes coincide.
function* reconcile(responses, messages) {
  const byId = new Map(), byTotal = new Map(), byAmount = new Map(), withoutTotal = new Map();
  function add(map, key, item) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  function take(map, key) {
    const list = map.get(key);
    while (list?.length) {
      const item = list.pop();
      if (!item.paired) return item;
    }
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i];
    if (item.response) add(byId, item.response, item);
    else {
      if (item.total) add(byTotal, item.total, item);
      else add(withoutTotal, item.amount, item);
      add(byAmount, item.amount, item);
    }
  }
  function pair(record, message) {
    if (!message) return;
    record.paired = message.paired = true;
    // A response-specific model supersedes the earlier turn_context model.
    if (record.explicit || message.event.model === nameless) {
      message.event.model = message.event.recorded = record.event.model;
    }
    if (!message.event.project) message.event.project = record.event.project;
  }
  for (const [id, record] of responses) pair(record, take(byId,id));
  for (const record of responses.values()) {
    if (!record.paired && record.total) pair(record, take(byTotal, record.total));
  }
  for (const record of responses.values()) {
    if (!record.paired) pair(record, take(record.total ? withoutTotal : byAmount, record.amount));
  }
  for (const item of messages) yield item.event;
  for (const record of responses.values()) if (!record.paired) yield record.event;
}

export async function* codexEvents(path, metadata) {
  let id = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i.exec(basename(path))?.[0] ?? basename(path);
  let project = '';
  let model = nameless;
  let forked = 0;
  let identitySeen = false, parentId;
  let previous;
  const totals = new Set();
  const responses = new Map();
  const messages = [];
  const file = createReadStream(path, {signal:AbortSignal.timeout(120_000)});
  const stream = /\.zst$/i.test(path) ? file.pipe(createZstdDecompress()) : file;
  if (stream !== file) file.on('error', (error) => stream.destroy(error));
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!/"(?:session_meta|turn_context|token_count|compacted|token_usage_record)"/.test(line)) continue;
      let record;
      try { record = JSON.parse(line); } catch (error) {
        if (!metadata) throw error;
        metadata.invalid = (metadata.invalid ?? 0) + 1;
        continue;
      }
      const meta = record?.payload;
      if (!meta || typeof meta !== 'object') continue;
      if (record.type === 'session_meta') {
        // Forks can embed older session_meta records. The opening session owns this file.
        if (identitySeen) continue;
        identitySeen = true;
        const parent = meta.source?.subagent?.thread_spawn?.parent_thread_id;
        if (typeof parent === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(parent) && meta.id && parent !== meta.id &&
            (!meta.forked_from_id || meta.forked_from_id === parent)) parentId = parent;
        project = projectName(meta.cwd) || project;
        id = String(meta.id || id).slice(0, 100);
        if (meta.forked_from_id) forked = Date.parse(meta.timestamp) || Date.parse(record.timestamp) || 0;
        continue;
      }
      if (record.type === 'turn_context') {
        model = modelName(meta.model, model);
        if (metadata && typeof meta.effort==='string' && /^[a-z]{2,16}$/.test(meta.effort)) metadata.actualEffort=meta.effort;
        project = projectName(meta.cwd) || project;
        continue;
      }
      const stamp = Date.parse(record.timestamp);
      if (!Number.isFinite(stamp)) continue;
      const isCount = record.type === 'event_msg' && meta.type === 'token_count' && meta.info;
      if (stamp < forked) {
        if (isCount && meta.info.total_token_usage) previous = parseCounts(meta.info.total_token_usage);
        continue;
      }
      if (record.type === 'token_usage_record' || record.type === 'compacted') {
        const compacted = record.type === 'compacted';
        const entry = compacted ? meta.latest_token_usage_record : meta;
        const response = entry?.response_id;
        if (typeof response !== 'string' || !response || (compacted && response !== meta.compaction_response_id)) continue;
        const old = responses.get(response);
        if (old && (!old.compacted || compacted)) continue;
        const amounts = parseCounts(entry.usage ?? {});
        if (!amounts.some(Boolean)) continue;
        const total = parseCounts(entry.thread_token_usage ?? {});
        const explicit = modelName(entry.model, '');
        responses.set(response, { compacted, explicit, amount: amounts.join(','), total: total.some(Boolean) ? total.join(',') : null,
          event: metered(stamp, explicit || model, project, id, amounts) });
      } else if (isCount) {
        const info = meta.info;
        const cumulative = info.total_token_usage;
        if (!info.last_token_usage && !cumulative) continue;
        const total = parseCounts(cumulative ?? {});
        const key = record.timestamp + ':' + total.join(',');
        if (cumulative && (eq(total, previous) || totals.has(key))) continue;
        const amounts = info.last_token_usage ? parseCounts(info.last_token_usage)
          : previous && total.every((value, i) => value >= previous[i]) ? total.map((value, i) => value - previous[i]) : total;
        if (cumulative) {
          previous = total;
          totals.add(key);
        }
        if (amounts.some(Boolean)) messages.push({
          response: info.response_id || meta.response_id, amount: amounts.join(','), total: cumulative ? total.join(',') : null,
          event: metered(stamp, modelName(info.model || meta.model, model), project, id, amounts),
        });
      }
    }
    for (const event of reconcile(responses, messages)) yield parentId ? {...event, parentId} : event;
  } finally { lines.close(); stream.destroy(); file.destroy(); }
}
